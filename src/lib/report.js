// Error reports and draft counts for the Dotted Line team, sent only with the agent's yes
// (Dan, 2026-10-26). A 400 from Real Signature (the 70-character email subject) only
// reached us because a tester sent a screenshot; this is so the next one doesn't need one.
//
// WHAT MAY LEAVE THE BROWSER IS DECIDED HERE, AND ONLY HERE. Every field is a fixed choice
// (an enum), a number, or a short string that has to match a tight pattern. Nothing is
// passed through as text: Real's error messages can quote the value they refused (an
// address in a subject line), file names carry client names, and our own messages name
// forms and templates. sanitizeReport() rebuilds the report from scratch out of the fields
// below; anything that doesn't fit is dropped or becomes "other". test/report.test.js
// feeds it client details and fails if any come out.
//
// The receiving end (dealdates.app /api/dl-report) checks the same rules again on its own.

import { wfMatch, isOthersDeal } from "./actor.js";
import { signersWithoutEmail } from "./draft.js";

export const REPORT_URL ="https://dealdates.app/api/dl-report";

// The master switch. 0.1.1 shipped with it off while the receiving end was set up; on since
// that went live (dealdates.app/api/dl-report, 2026-10-27). Off: nothing is sent, the panel
// doesn't ask, Settings doesn't offer them, and "Send this error" never appears. Changing
// it changes the store listing's data-use answers too (store/listing.md).
export const REPORTS_ON = true;
export const SCHEMA = 1;

export const ENUMS = {
  kind: ["error", "ok"],
  // Where it failed: the WEBForms → Real Signature hand-off, loading deals and templates,
  // Finish draft in the panel, or the one-click draft. "labels": not a failed draft — a
  // form placed from its printed labels that got no blocks (autoplace.js placeOutcome).
  // "import": Real Signature refusing a template made by Import templates (Settings).
  // "on-draft": Auto place on a document the agent uploaded in Real Signature (ondraft.js).
  // "review": Check before you send (review.js) on Real's Review step, and reading which
  // step a document is on (steps.js). Its own step, not "on-draft": that one is Auto place
  // writing blocks, and a read-only check failing (or Real's step bar changing) is a
  // different fix with a different urgency. Mixed in, neither alert would say which.
  step: ["handoff", "context", "create", "one-click", "labels", "import", "on-draft", "review"],
  // What kind of failure. The receiving end alerts on some and only logs others (signed-out
  // and network are the agent's connection, not a bug).
  cls: ["signed-out", "network", "rejected", "forbidden", "not-found", "real-server", "changed-shape", "interrupted", "ours"],
  // Our own messages, by what they mean (the text itself names forms and templates).
  code: ["not-pdf", "fillable-pdf", "handoff-expired", "stale-tab", "deal-gone", "template-missing",
    "acting-no-deals", "page-count",
    // Real Signature turned down a read with a bare 400 (refusal.js): an agent's own sign-in
    // (or a TC acting for one), or a sign-in that isn't an agent's account (2026-11-10).
    "account-refused", "not-agent-account", "same-signer", "block-off-page", "zip", "duplicate-names",
    "no-forms", "refused-route", "changed-shape", "http", "unknown",
    // Chrome lost the tab mid-draft (it closed, reloaded or moved pages), not one of ours.
    "tab-gone",
    // step "labels" only: why the form got no blocks.
    "pdf-locked", "pdf-unreadable", "no-text", "fonts", "no-labels",
    // step "review" only: a document's steps page where Dotted Line found no step at all
    // (steps.js stepFromPage) — Real's step bar changed, so the check and auto-close have
    // silently stopped. The agent sees nothing wrong, so only a report can say so.
    "no-step"],
  site: ["real-signature", "webforms", "none"],
  err: ["Error", "TypeError", "RangeError", "SyntaxError", "ReferenceError", "DOMException", "NotSignedIn", "other"],
  // "draft": Auto place on a draft uploaded in Real Signature, not a WEBForms hand-off.
  path: ["one-click", "panel", "draft"],
  wf: ["same", "own-corp", "different", "unknown", "none"],
  // none-default: No deal because nothing came close (auto.js confidentDeal), not picked.
  deal: ["address", "name", "picked", "none", "none-default"],
  tpl: ["all", "some", "none"],
  // Forms placed from their labels: all, some or none of them.
  labels: ["all", "some", "none"],
  pages: ["agree", "differ", "unknown", "none"],
  forms: ["1", "2-3", "4+"],
  // A failed draft's form count can be unknown: a tab the extension can't reach never says
  // what was ticked. It used to be reported as "1", which the report didn't know (Dan's
  // test, 2026-10-28). The daily count of drafts that worked always knows, so it keeps
  // the three bands above.
  ctxForms: ["1", "2-3", "4+", "unknown"],
  signers: ["0", "1", "2", "3+"],
  // Why Real Signature refused, as one fixed word read from its error message (the message
  // itself can quote what was refused, so it never leaves). Added after an outside agent's
  // account got 400 on the deal and template lists, which work for ours, and the report
  // could say only "400" (2026-11-02). "none": Real sent no message; "status-text": only
  // the HTTP phrase ("Bad Request"); "validation": a field and rule, also in field/rule.
  reason: ["none", "status-text", "validation", "not-agent", "not-authorized", "not-found", "inactive",
    "bad-id", "missing-param", "bad-param", "malformed", "session", "rate-limit", "server", "other"],
  slow: ["none", "realSignatureReady", "pdfDownload", "upload", "readBack", "save", "packet", "draftMade",
    "formDetails", "labels"],
};

const VERSION = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/;
const CHROME = /^\d{2,3}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
// "PUT /document-templates/{id}": a method and up to 6 path words, every id blanked.
const ROUTE = /^(GET|PUT|POST|DELETE) (\/(\{id\}|[A-Za-z][A-Za-z-]{0,40})){1,6}$/;
// "defaults.signees[n].email": a schema path, no spaces, no @, no digits except [n].
const FIELD = /^[A-Za-z][A-Za-z_]{0,40}(\[n\])?(\.[A-Za-z][A-Za-z_]{0,40}(\[n\])?){0,5}$/;
const RULE = /^(size \d{1,5}-\d{1,5}|not-null|not-blank|not-empty|email|pattern|range|other)$/;
// A form's TYPE, as WEBForms' library code ("AREA0287"): which printed form, never what was
// typed on it. Anything else (a form with no code, a code shaped otherwise) is left out.
const FORM = /^[A-Z]{2,8}[0-9]{1,6}[A-Z]{0,2}$/;
// That form type's TITLE, as the WEBForms Forms library names it ("Ancillary Services"), so a
// form Dotted Line can't place can be found without a copy from the user: the code alone
// (SRAR0145) is WEBForms-internal and names nothing anyone can look up (Dan, 2026-11-14).
// The one text field in a report, so it is fenced twice. Only for an association-shaped
// code (four letters, four digits: AREA0287, SRAR0145), because a brokerage's own library
// form could be titled anything. And only letters, digits, spaces and plain punctuation,
// at most 80 characters, with no run of 5+ digits (an MLS number) and nothing shaped like a phone number; anything else
// is dropped whole, never trimmed into shape. It comes from the library's list of types,
// never from the form's own name, which WEBForms takes from what's typed on it.
const ASSOC_FORM = /^[A-Z]{4}[0-9]{4}$/;
const TITLE = /^[A-Za-z0-9][A-Za-z0-9 .,'’()&/–-]{1,79}$/;
const PHONE = /\d{3}\)?[ .-]*\d{3}[ .-]*\d{4}/;
export function formTitle(code, title) {
  if (typeof code !== "string" || !ASSOC_FORM.test(code) || typeof title !== "string") return null;
  const t = title.replace(/\s+/g, " ").trim();
  return TITLE.test(t) && !/\d{5}/.test(t) && !PHONE.test(t) ? t : null;
}

const pick = (v, list, fallback = undefined) => (list.includes(v) ? v : fallback);
const count = (n) => (Number.isInteger(n) && n >= 0 && n <= 1e6 ? n : 0);

// ---- reading an error ----

const OUR_CODES = [
  [/didn't come back as a PDF/, "not-pdf"],
  [/came back as a fillable PDF/, "fillable-pdf"],
  [/hand-off has expired/, "handoff-expired"],
  [/[Rr]eload (this|your Real Signature) tab once/, "stale-tab"],
  [/no longer in your open deals/, "deal-gone"],
  [/Pick a template \(or none\)/, "template-missing"],
  [/Couldn't find the agent you're acting for/, "acting-no-deals"],
  [/this sign-in isn't an agent's account/, "not-agent-account"],
  [/turned down every request (from this sign-in|for the agent you're acting for)/, "account-refused"],
  [/page count differs|couldn't read how many pages/, "page-count"],
  [/two roles are set to the same signer/, "same-signer"],
  [/block (is on|on) page/, "block-off-page"],
  [/two files named|Two of the picked forms are named/, "duplicate-names"],
  [/zip/i, "zip"],
  [/no forms picked/, "no-forms"],
  [/^refused:/, "refused-route"],
  [/changed shape/, "changed-shape"],
  // Chrome's own words when the Real Signature tab went away while Dotted Line was talking
  // to it: closed, reloaded, or bounced to sign-in mid-draft. A one-click error with none of
  // our codes could only say "unknown" (an outside agent, 2026-11-04).
  [/Receiving end does not exist|message (?:port|channel) closed|No tab with id|Extension context invalidated|Frame with ID \d+ (?:was removed|is showing error page)|tab was closed|This tab has left WEBForms/i, "tab-gone"],
];

// The words in the routes this extension calls (realsig-api.js, webforms-api.js). Any other
// path segment is an id — or could be a name — and is blanked.
const ROUTE_WORDS = new Set([
  "document-templates", "packet-templates", "users", "generic", "me", "keymaker", "myself", "transactions",
  "participant", "listing-transactions", "OPEN", "buyer-record", "api", "systems",
  "GetPopulatedGlobalJson", "Basic", "transactioncontacts", "index", "forms", "single",
  "formeditor", "formfields", "Transfer", "CreateDownloadRequest", "downloadmany",
  "file-url", "one-time-templates",
]);

/** "/document-templates/ec2d…" → "/document-templates/{id}". */
export function routeShape(method, path) {
  const segs = String(path).split("?")[0].split("/").filter(Boolean).slice(0, 6)
    .map((s) => (ROUTE_WORDS.has(s) ? s : "{id}"));
  const r = `${String(method).toUpperCase()} /${segs.join("/")}`;
  return ROUTE.test(r) ? r : null;
}

/** Real's validation text → {field, rule}, never the text itself. Spring's messages look
 *  like "defaults.emailSubject: size must be between 0 and 70". */
export function validationShape(why) {
  const first = String(why || "").split(/[;,]\s*(?=[A-Za-z][\w.[\]]*:\s)/)[0];
  const m = /^([A-Za-z][\w.[\]]{0,120}):\s+(.*)$/.exec(first);
  const field = m ? m[1].replace(/\[\d+\]/g, "[n]") : null;
  const text = m ? m[2] : first;
  const size = /size must be between (\d{1,5}) and (\d{1,5})/.exec(text);
  const rule = size ? `size ${size[1]}-${size[2]}`
    : /must not be null/.test(text) ? "not-null"
    : /must not be blank/.test(text) ? "not-blank"
    : /must not be empty/.test(text) ? "not-empty"
    : /well-formed email/.test(text) ? "email"
    : /must match/.test(text) ? "pattern"
    : /must be (less|greater) than/.test(text) ? "range"
    : m ? "other" : null;
  return { field: field && FIELD.test(field) ? field : null, rule };
}

// First match wins, so the narrow ones come first: "Agent not found" is about the account
// not being an agent, which is the question these exist to answer, before plain "not found".
const REASONS = [
  [/\bnot an? (real )?agent\b|\bno agent\b|\bagent\b[^.]{0,40}\b(not found|does not exist|missing|invalid)|\bparticipant\b[^.]{0,40}\b(not found|invalid|does not exist)/i, "not-agent"],
  [/inactive|deactivated|disabled|suspended|terminated|offboard/i, "inactive"],
  [/not authori[sz]ed|unauthori[sz]ed|not allowed|permission|access (is )?denied|forbidden/i, "not-authorized"],
  [/too many|rate limit|throttl/i, "rate-limit"],
  // Before "session": "Unexpected token < in JSON" is a malformed body, not a sign-in.
  [/json parse|malformed|cannot deserialize|unexpected (token|character|end)|required request body/i, "malformed"],
  [/token|expired|unauthenticated|session/i, "session"],
  [/uuid|failed to convert|type mismatch|MethodArgumentTypeMismatch|NumberFormat|invalid (id|identifier)\b/i, "bad-id"],
  [/required (request )?parameter|is not present|missing (request )?param/i, "missing-param"],
  [/no enum constant|not one of|invalid (value|parameter|status|lifecycle|enum)|unknown (value|parameter)/i, "bad-param"],
  [/not found|does not exist|no such|could not find/i, "not-found"],
  [/internal|unexpected error|exception|null ?pointer/i, "server"],
];
const STATUS_TEXT = /^(bad request|unauthorized|forbidden|not found|method not allowed|conflict|unprocessable entity|too many requests|internal server error|bad gateway|service unavailable|gateway timeout)\.?$/i;

/** Real's refusal message → one word from ENUMS.reason, never the message. */
export function reasonShape(why, { validation = false } = {}) {
  const t = String(why || "").trim();
  if (!t) return "none";
  if (validation) return "validation";
  if (STATUS_TEXT.test(t)) return "status-text";
  for (const [re, reason] of REASONS) if (re.test(t)) return reason;
  return "other";
}

/** An error (or its message, as it arrives from a content script) → the report's error
 *  fields. Classification only: nothing of the message is kept. */
export function classifyError(error) {
  const message = String(error?.message ?? error ?? "");
  const name = error?.name || "Error";
  const out = { cls: "ours", code: "unknown", site: "none", status: null, route: null, field: null, rule: null, reason: null,
    err: pick(name, ENUMS.err, "other"), partial: /half-made/.test(message) };
  for (const [re, code] of OUR_CODES) if (re.test(message)) { out.code = code; break; }

  // Real Signature / reZEN: "PUT /document-templates/{uuid} → 400: field: rule…"
  const rs = /\b(GET|PUT|POST|DELETE) (\/\S*) → (\d{3})(?:: (.*))?/.exec(message);
  // WEBForms: "WEBForms answered 500 to GET /path"
  const wf = /WEBForms answered (\d{3}) to (GET|PUT|POST|DELETE) (\/\S*)/.exec(message);
  if (rs || wf) {
    const [method, path, status, why] = rs ? [rs[1], rs[2], rs[3], rs[4]] : [wf[2], wf[3], wf[1], ""];
    out.site = rs ? "real-signature" : "webforms";
    out.status = Number(status);
    out.route = routeShape(method, path);
    // Our words in front of Real's answer (refusal.js) keep their code; the rest is "http".
    if (out.code !== "account-refused" && out.code !== "not-agent-account") out.code = "http";
    Object.assign(out, validationShape(why));
    // WEBForms' messages carry no text of Real's, so only Real Signature gets a reason.
    if (rs) out.reason = reasonShape(why, { validation: !!out.field });
    out.cls = out.status === 401 ? "signed-out" : out.status === 403 ? "forbidden" : out.status === 404 ? "not-found"
      : out.status >= 500 ? "real-server" : "rejected";
  } else if (name === "NotSignedIn" || /sign-in expired|Not signed in|Sign in to Real Signature|Open Real Signature in a tab first/i.test(message)) {
    out.cls = "signed-out";
  } else if (/Failed to fetch|NetworkError|Load failed|network error|ERR_INTERNET|ERR_NETWORK|Couldn't reach Real Signature|didn't answer in \d+ seconds/i.test(message)) {
    out.cls = "network";
  } else if (out.code === "changed-shape") {
    out.cls = "changed-shape";
  } else if (out.code === "stale-tab" || out.code === "handoff-expired" || out.code === "tab-gone") {
    out.cls = "interrupted";
  }
  return out;
}

// ---- the draft around it ----

const band = (n, bands) => bands.find(([max]) => n <= max)?.[1] ?? bands.at(-1)[1];
export const formsBand = (n) => band(n, [[1, "1"], [3, "2-3"], [Infinity, "4+"]]);
export const signersBand = (n) => band(n, [[0, "0"], [1, "1"], [2, "2"], [Infinity, "3+"]]);

/** The step that took longest, if any took over 30 s. Timings are seconds per step. */
export function slowStep(timings = {}) {
  let worst = "none", most = 30;
  for (const [k, v] of Object.entries(timings || {})) {
    if (ENUMS.slow.includes(k) && typeof v === "number" && v > most) { worst = k; most = v; }
  }
  return worst;
}

/** What the draft looked like, as categories. Everything the panel and one-click already
 *  know; nothing about the deal itself.
 *  forms: [{pageCount}], templates: the chosen template per form ({pagesCount} or null). */
export function draftContext({ path, acting = false, myDocs = false, wf = "none", dealBy = "none", othersDeal = false,
  forms = [], templates = [], labels = 0, signers = 0, noEmail = false, timings = {}, warned = false }) {
  const chosen = templates.filter(Boolean);
  const withTpl = forms.map((f, i) => (templates[i] ? [f?.pageCount, templates[i].pagesCount] : null)).filter(Boolean);
  const pages = !withTpl.length ? "none"
    : withTpl.some(([a, b]) => a && b && a !== b) ? "differ"
    : withTpl.some(([a, b]) => !a || !b) ? "unknown" : "agree";
  return {
    path, acting: !!acting, myDocs: !!myDocs, wf, deal: dealBy, othersDeal: !!othersDeal,
    tpl: !chosen.length ? "none" : chosen.length === forms.length ? "all" : "some",
    labels: !labels ? "none" : labels >= forms.length ? "all" : "some",
    pages, forms: forms.length ? formsBand(forms.length) : "unknown", signers: signersBand(signers),
    noEmail: !!noEmail, slow: slowStep(timings), warned: !!warned,
  };
}

/** draftContext from what the panel and one-click hold: c = rs:context's answer (me, deals,
 *  templates), job = the hand-off without PDFs, and the choices made. Any of them may be
 *  missing — a failure while loading has no choices yet. */
export function contextFromDraft({ path, c = null, job = null, dealId = null, dealBy = null, templateIds = [],
  counts = null, timings = {}, warned = false }) {
  const me = c?.me || null;
  const deal = (dealId && c?.deals?.find((d) => d.id === dealId)) || null;
  const n = counts || { BUYER: 0, SELLER: 0 };
  return draftContext({
    path,
    acting: !!me?.actingForAgent,
    myDocs: !!me?.myDocuments,
    wf: job ? wfMatch({ me, webformsUserName: job.webformsUserName, webformsUserEmail: job.webformsUserEmail }) : "none",
    dealBy: !deal ? (dealBy === "none" ? "none-default" : "none") : dealBy === "address" || dealBy === "name" ? dealBy : "picked",
    othersDeal: isOthersDeal(me, deal),
    forms: job?.forms || [],
    templates: (job?.forms || []).map((_, i) => (templateIds[i] && c?.templates?.find((t) => t.id === templateIds[i])) || null),
    labels: templateIds.filter((t) => t === "auto").length,
    signers: (n.BUYER || 0) + (n.SELLER || 0),
    noEmail: deal ? signersWithoutEmail(deal, n).length > 0 : false,
    timings, warned,
  });
}

// ---- the reports themselves ----

/** Rebuilds a report from the allowed fields only. Use on everything before it is sent. */
export function sanitizeReport(r) {
  if (!r || typeof r !== "object") return null;
  const kind = pick(r.kind, ENUMS.kind);
  if (!kind) return null;
  const out = { v: SCHEMA, kind,
    version: VERSION.test(r.version) ? r.version : "0.0.0",
    chrome: CHROME.test(String(r.chrome)) ? String(r.chrome) : null };
  if (kind === "ok") {
    out.day = DAY.test(r.day) ? r.day : null;
    // labels: how many of those drafts had a form placed from its labels (of either path).
    out.counts = { "one-click": count(r.counts?.["one-click"]), panel: count(r.counts?.panel), labels: count(r.counts?.labels) };
    // From 0.4.1, of those drafts: how many had a side's lines given out by the names printed
    // under them (byPrintedNames), and how many got the "name isn't one of the signers"
    // warning (strangerLines). Counts only, never the names. Left out when 0, so a day
    // without either reads exactly as before.
    for (const k of ["named", "warned"]) if (count(r.counts?.[k]) > 0) out.counts[k] = count(r.counts[k]);
    out.forms = Object.fromEntries(ENUMS.forms.map((b) => [b, count(r.forms?.[b])]));
    return out;
  }
  Object.assign(out, {
    step: pick(r.step, ENUMS.step, null),
    cls: pick(r.cls, ENUMS.cls, "ours"),
    code: pick(r.code, ENUMS.code, "unknown"),
    site: pick(r.site, ENUMS.site, "none"),
    err: pick(r.err, ENUMS.err, "other"),
    status: Number.isInteger(r.status) && r.status >= 100 && r.status <= 599 ? r.status : null,
    route: typeof r.route === "string" && ROUTE.test(r.route)
      && r.route.split(" ")[1].split("/").slice(1).every((s) => s === "{id}" || ROUTE_WORDS.has(s)) ? r.route : null,
    field: typeof r.field === "string" && FIELD.test(r.field) ? r.field : null,
    rule: typeof r.rule === "string" && RULE.test(r.rule) ? r.rule : null,
    reason: pick(r.reason, ENUMS.reason, null),
    partial: r.partial === true,
  });
  const c = r.ctx;
  if (c && typeof c === "object") {
    out.ctx = {
      path: pick(c.path, ENUMS.path, null),
      acting: c.acting === true,
      myDocs: c.myDocs === true,
      wf: pick(c.wf, ENUMS.wf, "none"),
      deal: pick(c.deal, ENUMS.deal, "none"),
      othersDeal: c.othersDeal === true,
      tpl: pick(c.tpl, ENUMS.tpl, "none"),
      labels: pick(c.labels, ENUMS.labels, "none"),
      pages: pick(c.pages, ENUMS.pages, "unknown"),
      forms: pick(c.forms, ENUMS.ctxForms, "unknown"),
      signers: pick(c.signers, ENUMS.signers, "0"),
      noEmail: c.noEmail === true,
      slow: pick(c.slow, ENUMS.slow, "none"),
      warned: c.warned === true,
      form: typeof c.form === "string" && FORM.test(c.form) ? c.form : null,
    };
    // Only beside its code, and only when it passes: an older report has none.
    const title = out.ctx.form ? formTitle(out.ctx.form, c.formTitle) : null;
    if (title) out.ctx.formTitle = title;
  }
  if (r.local && typeof r.local === "object") out.local = { made: count(r.local.made), failed: count(r.local.failed) };
  return out;
}

export function errorReport({ error, step, ctx = null, version, chrome, local = null }) {
  return sanitizeReport({ kind: "error", step, version, chrome, ctx, local, ...classifyError(error) });
}

/** A form placed from its labels that got no blocks: why (code), and which printed form
 *  (form, its library code), so it can be fixed with a blank copy of that form. The draft
 *  itself was made. path: one click or the panel. */
export function labelsReport({ code, form, title = null, path, version, chrome }) {
  return sanitizeReport({ kind: "error", step: "labels", cls: "ours", code, version, chrome,
    ctx: { path, form, formTitle: title, labels: "some" } });
}

/** A failure nobody saw (the agent's screen showed nothing wrong): Dotted Line couldn't tell
 *  which of Real Signature's steps a document is on. Sent only with a yes, at most once a
 *  day per version (background.js recordQuiet), never offered as "Send this error". */
export function quietReport({ code = "no-step", version, chrome }) {
  return sanitizeReport({ kind: "error", step: "review", cls: "changed-shape", code, site: "real-signature", version, chrome });
}

/** Two error reports are the same failure only when EVERY field matches — the error and
 *  the draft around it (deal match, forms, signers, acting…), the version and Chrome — all
 *  but the browser's running totals, which change with every error. Six error fields used
 *  to decide it, so a different draft failing the same way was taken for a repeat and not
 *  reported (Dan, 2026-10-27).
 *  Both go through sanitizeReport() again before comparing: one of them has been through
 *  chrome.storage, which hands objects back with their keys in ALPHABETICAL order, so the
 *  same report as text didn't match itself and every repeat was sent (Dan's test,
 *  2026-10-28). sanitizeReport builds its output in one fixed order. */
export function sameFailure(a, b) {
  if (!a || !b) return false;
  const x = sanitizeReport({ ...a, local: null });
  const y = sanitizeReport({ ...b, local: null });
  return !!x && !!y && JSON.stringify(x) === JSON.stringify(y);
}

/** One day's successful drafts for one version, counted in this browser. */
export function okReport({ version, chrome, day, counts, forms }) {
  return sanitizeReport({ kind: "ok", version, chrome, day, counts, forms });
}

// ---- counting successful drafts: once a day, not once a draft ----
// Per draft would say when each draft was made; a day's total says how many worked, which
// is the point. The tally lives in this browser's storage and goes when the day (or the
// version) has moved on.

const emptyTally = (day, version) => ({ day, version, counts: { "one-click": 0, panel: 0, labels: 0 }, forms: { "1": 0, "2-3": 0, "4+": 0 } });

/** Is the tally from an earlier day or another version? Then it's ready to send. */
export function tallyDue(tally, { day, version }) {
  return !!tally && (tally.day !== day || tally.version !== version)
    && (tally.counts?.["one-click"] || 0) + (tally.counts?.panel || 0) > 0;
}

/** Adds one draft. → {tally, due}: due is the previous tally when it should go now. */
export function tallyOk(tally, { day, version, path, forms, labels = false, named = false, warned = false }) {
  const due = tallyDue(tally, { day, version }) ? tally : null;
  const next = tally && tally.day === day && tally.version === version ? structuredClone(tally) : emptyTally(day, version);
  if (ENUMS.path.includes(path)) next.counts[path] += 1;
  if (labels) next.counts.labels = (next.counts.labels || 0) + 1; // a tally from before labels has none
  if (named) next.counts.named = (next.counts.named || 0) + 1;
  if (warned) next.counts.warned = (next.counts.warned || 0) + 1;
  next.forms[formsBand(forms || 1)] += 1;
  return { tally: next, due };
}

/** "Chrome/141.0.7390.54" → "141". */
export function chromeMajor(ua) {
  return /Chrome\/(\d{2,3})\./.exec(String(ua || ""))?.[1] || null;
}
