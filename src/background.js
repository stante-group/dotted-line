// Service worker: holds a hand-off "job" (the PDFs plus what the agent chose) between the
// WEBForms tab and the Real Signature tab. The forms never leave the browser except into
// the agent's own Real Signature account. The only other thing that can leave is an error
// report or a day's draft count, built by src/lib/report.js, and only if the agent said yes.
//
// Jobs live in the extension's own IndexedDB, are deleted once the draft is made, and
// anything older than JOB_TTL_MS is purged on startup — contracts must not linger.

import { planDraft, madeSummary } from "./lib/auto.js";
import { DEFAULT_SETTINGS, subjectFor } from "./lib/pattern.js";
import { subjectTooLong } from "./lib/draft.js";
import { sendToTab } from "./messaging.js";
import { unzip } from "./lib/unzip.js";
import { isPdf, hasAcroForm, countPages, fromBase64, toBase64 } from "./lib/pdf.js";
import { pairEntries, zipBatches } from "./lib/webforms-api.js";
import { readPdfText } from "./lib/pdftext.js";
import { autoLayout, placedSummary, placeOutcome, toLines } from "./lib/autoplace.js";
import { errorReport, labelsReport, okReport, quietReport, sanitizeReport, tallyOk, tallyDue, contextFromDraft, draftContext, chromeMajor, REPORT_URL, REPORTS_ON, sameFailure } from "./lib/report.js";
import { WHATS_NEW } from "./whats-new.js";
import { WHATS_NEW_KEY, unseenAfterInstall } from "./lib/whats-new-note.js";
import { reviewTitle } from "./lib/review.js";
import { startsFromClick, notReady, detailsRequest, webformsHandoff, handoffMeta, samePicks } from "./lib/handoff.js";
import { selection } from "./webforms/selection.js";

const DB = "wfrs";
const STORE = "jobs";
const JOB_TTL_MS = 60 * 60 * 1000;

// Where the UI shows (2026-10-12). A side panel always narrows the page beside it, and
// WEBForms with its own right-hand menu open gets cramped; Dotted Line may not change
// WEBForms' page (PLAN.md rule 3), so it can't collapse that menu or float over it.
// So: the icon opens a POPUP over the page everywhere except Real Signature, where the
// deal / signer / template choices need room and the SIDE PANEL opens — enabled on Real
// Signature tabs only, so switching back to WEBForms never squeezes it.
import { RS, isRs } from "./lib/sites.js";
const PANEL = "src/panel/panel.html";
const POPUP = "src/panel/panel.html?popup=1";
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
chrome.sidePanel.setOptions({ enabled: false }).catch(() => {});
chrome.action.setPopup({ popup: POPUP }).catch(() => {});
// The icon is live on WEBForms and Real Signature only, greyed (disabled) everywhere else
// (Dan, 2026-10-15): on other sites the popup only said "open WEBForms", and a blue icon
// suggested it would do something there. Disabled by default; placeUi turns it on per tab.
// Settings stays in the icon's right-click menu (Options) on every site.
chrome.action.disable().catch(() => {});

// "What's new" after Chrome updates the extension (GitHub #8, src/lib/whats-new-note.js):
// the panel shows the note once. Registered at the top, as Chrome requires of a worker's
// listeners. If storage fails the note simply never shows: nothing to report, and nothing
// the agent was relying on.
chrome.runtime.onInstalled.addListener((details) => {
  const v = unseenAfterInstall(details, chrome.runtime.getManifest().version, WHATS_NEW);
  if (v) chrome.storage.local.set({ [WHATS_NEW_KEY]: v }).catch(() => {});
});
const WF = "https://pr.transactiondesk.com/";

// The Settings page's choices, as panel.js reads them. Missing or unreadable → the defaults.
async function readSettings() {
  try {
    return { ...DEFAULT_SETTINGS, ...((await chrome.storage.sync.get("settings")).settings || {}) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}
// "Start as soon as I click the Dotted Line icon" with one click off (handoff.js
// startsFromClick): on WEBForms the icon then has NO popup, so the click comes here
// (action.onClicked, startFromClick below) and can still open the side panel. Kept current
// for placeUi, which runs on every tab change and must know it without waiting.
let fromClick = false;
// Until the settings are read, a click on WEBForms reaching onClicked is itself the answer:
// placeUi gave the tab no popup, which it does only when the setting was on. A click is
// usually what wakes the worker, and it arrives before storage answers, so waiting for
// this fell back to the popup (and its extra click) nearly every time (0.4.0 review).
let settingsKnown = false;
const settingsRead = readSettings().then((s) => { fromClick = startsFromClick(s); settingsKnown = true; }, () => {});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "sync" || !changes.settings) return;
  fromClick = startsFromClick({ ...DEFAULT_SETTINGS, ...(changes.settings.newValue || {}) });
  settingsKnown = true;
  chrome.tabs.query({}).then((tabs) => tabs.forEach((t) => placeUi(t.id, t.url))).catch(() => {});
});

async function placeUi(tabId, url) {
  const u = String(url || "");
  const rs = isRs(u);
  await settingsRead;
  // Without the "tabs" permission Chrome only gives us the URL of our two sites; any other
  // tab's url is undefined, which correctly reads as "not ours".
  await (rs || u.startsWith(WF) ? chrome.action.enable(tabId) : chrome.action.disable(tabId)).catch(() => {});
  await chrome.action.setPopup({ tabId, popup: rs || (fromClick && u.startsWith(WF)) ? "" : POPUP }).catch(() => {});
  await chrome.sidePanel.setOptions(rs ? { tabId, path: PANEL, enabled: true } : { tabId, enabled: false }).catch(() => {});
}
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.url || info.status === "loading") placeUi(tabId, tab.url);
  if (info.url || info.status === "complete") madeBadge(tabId, tab.url).catch(() => {});
  if (info.status === "complete") waitingBadge(tabId, tab.url).catch(() => {});
  if (info.url) reviewLeft(tabId, info.url).catch(() => {});
});
chrome.tabs.onRemoved.addListener((tabId) => {
  forgetMade(tabId).catch(() => {});
  setReview(tabId, null).catch(() => {});
});

// What one click chose, per Real Signature tab (auto.js madeSummary): the panel shows it
// when the icon is clicked on that draft. Session storage: gone when Chrome closes, and
// never in a report. Kept while the tab is on that draft (its id in the URL).
// When one click chose for the agent, the icon gets a small amber dot, like an app's
// notification dot — informational, so not a badge (Chrome's are boxes, and read as
// alarms; Dan, 2026-10-29). The dot goes once the panel has shown the summary, or the
// agent moves on from the draft's first step (Next, or any change of address): by then
// they've looked at the page the dot is about.
const draftKey = (url) => String(url).match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0] || String(url);
// Paths from the extension's root ("/icons/…"): a relative one is read from where THIS
// script is, src/, and src/icons/ doesn't exist — the dot never showed, silently (Dan's
// test 26, 2026-10-29).
const fromRoot = (paths) => Object.fromEntries(Object.entries(paths).map(([k, v]) => [k, `/${String(v).replace(/^\//, "")}`]));
const ICON = fromRoot(chrome.runtime.getManifest().action?.default_icon || {});
const DOT_ICON = { 16: "/icons/toolbar-dot-16.png", 32: "/icons/toolbar-dot-32.png" };
const iconFailed = (e) => console.warn("Dotted Line: couldn't set the toolbar icon", e);
async function showMade(tabId, made) {
  const { madeFor = {} } = await chrome.storage.session.get("madeFor");
  await chrome.storage.session.set({ madeFor: { ...madeFor, [tabId]: { ...made, at: Date.now() } } });
  await madeBadge(tabId, null);
}
async function setMade(tabId, patch) {
  const { madeFor = {} } = await chrome.storage.session.get("madeFor");
  if (!madeFor[tabId]) return null;
  const next = { ...madeFor[tabId], ...patch };
  await chrome.storage.session.set({ madeFor: { ...madeFor, [tabId]: next } });
  return next;
}
// The manifest's icon and title again: a tab's own can't be unset, only replaced.
async function clearMadeBadge(tabId) {
  await chrome.action.setIcon({ tabId, path: ICON }).catch(iconFailed);
  await chrome.action.setTitle({ tabId, title: chrome.runtime.getManifest().action?.default_title || "Dotted Line" }).catch(() => {});
}
async function forgetMade(tabId) {
  const { madeFor = {} } = await chrome.storage.session.get("madeFor");
  if (!madeFor[tabId]) return;
  delete madeFor[tabId];
  await chrome.storage.session.set({ madeFor });
}
/** The dot's done its job: the summary stays, the dot goes. */
async function madeSeen(tabId) {
  const made = await setMade(tabId, { seen: true });
  if (made) await clearMadeBadge(tabId);
}
async function madeBadge(tabId, url) {
  const { madeFor = {} } = await chrome.storage.session.get("madeFor");
  let made = madeFor[tabId];
  if (!made) return;
  // Only once the tab has been seen ON the draft does leaving it count. Straight after the
  // switch Chrome still reports the page it came from, and judging by that threw every
  // summary away before anyone could see it (Dan's test 23, 2026-10-29).
  const here = url && String(url).includes(made.draft);
  if (here && !made.arrived) {
    made = await setMade(tabId, { arrived: String(url) });
  } else if (url && !here && made.arrived) {
    await forgetMade(tabId);
    await clearMadeBadge(tabId);
    return;
  } else if (here && String(url) !== made.arrived && !made.seen) {
    await madeSeen(tabId); // a later step of the same draft
    return;
  }
  // Lines left for the agent (a customer form naming no side) earn the dot too: nothing on
  // the draft shows a line that has no block.
  if (!(made?.guessed || made?.notes?.length) || made.seen) return;
  const chose = [!made.deal && "No deal", made.forms.some((f) => f.how === "labels" && !f.chosen) && "auto placed blocks"].filter(Boolean).join(" and ");
  await chrome.action.setIcon({ tabId, path: DOT_ICON }).catch(iconFailed);
  await chrome.action.setTitle({ tabId, title: chose ? `Dotted Line made this draft with ${chose}. Click to see what it chose.`
    : "Dotted Line left some signature lines on this draft for you to place. Click to see which." }).catch(() => {});
}
chrome.tabs.query({}).then((tabs) => tabs.forEach((t) => placeUi(t.id, t.url))).catch(() => {});

// Forms waiting on this Real Signature tab that nobody has opened the panel for. Signed
// out, the tab goes to Real's sign-in page and comes back to Real Signature's home page
// with the forms waiting and nothing on the page to say so (Dan's test 78, 2026-11-02).
// The side panel can't open by itself (Chrome wants a click), so the icon carries the
// same amber dot as a draft one click made: "look at the panel". Gone once the panel has
// shown the forms (job:forTab marks the job seen) or when the job ends.
async function waitingBadge(tabId, url) {
  if (!isRs(url)) return;
  const cutoff = Date.now() - JOB_TTL_MS;
  const j = (await allJobs()).find((x) => x.tabId === tabId && x.createdAt >= cutoff && !x.seen && !autoRunning.has(x.id));
  if (!j) return;
  await chrome.action.setIcon({ tabId, path: DOT_ICON }).catch(iconFailed);
  await chrome.action.setTitle({ tabId, title: "Your forms from WEBForms are waiting here. Click to finish the draft." }).catch(() => {});
}

// Check before you send (src/lib/review.js), from the Real Signature tab's content script:
// on Review, something missing — or the check couldn't run — and the panel may be shut (it
// closes itself on Prepare). The same amber dot as the others, "look at the panel", with a
// tooltip that says what for. A state, not a notice: it stays while the document is on
// Review with something missing, and goes when the check comes back clean, the page leaves
// Review, or the tab leaves the document. reviewFor: {tabId: documentId}, session storage.
async function setReview(tabId, id) {
  const { reviewFor = {} } = await chrome.storage.session.get("reviewFor");
  if (id) reviewFor[tabId] = id; else delete reviewFor[tabId];
  await chrome.storage.session.set({ reviewFor });
}
async function reviewBadge(tabId, msg) {
  if (tabId == null) return { ok: false };
  const bad = msg.step === "review" && (msg.error || (msg.check && !msg.check.ready));
  if (bad) {
    await setReview(tabId, msg.id);
    await chrome.action.setIcon({ tabId, path: DOT_ICON }).catch(iconFailed);
    await chrome.action.setTitle({ tabId, title: reviewTitle(msg.check, { error: !!msg.error }) }).catch(() => {});
    // A check that couldn't read the document is a broken feature, reported like any other
    // failure (the panel reports the same one when it shows it; sameFailure keeps it one).
    if (msg.error) await recordError({ error: msg.error, step: "review", ctx: null });
    return { ok: true };
  }
  const { reviewFor = {} } = await chrome.storage.session.get("reviewFor");
  if (reviewFor[tabId]) await reviewDotOff(tabId);
  return { ok: true };
}
async function reviewLeft(tabId, url) {
  const { reviewFor = {} } = await chrome.storage.session.get("reviewFor");
  if (reviewFor[tabId] && !String(url).includes(reviewFor[tabId])) await reviewDotOff(tabId);
}
// The icon back as it was — with a one-click summary's own dot, if that one is still due.
async function reviewDotOff(tabId) {
  await setReview(tabId, null);
  await clearMadeBadge(tabId);
  await madeBadge(tabId, null).catch(() => {});
}

function db() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(out instanceof IDBRequest ? out.result : out);
    t.onerror = () => reject(t.error);
  });
}

async function purgeOld() {
  const cutoff = Date.now() - JOB_TTL_MS;
  await tx("readwrite", (s) => {
    s.openCursor().onsuccess = (e) => {
      const c = e.target.result;
      if (!c) return;
      if (c.value.createdAt < cutoff) c.delete();
      c.continue();
    };
  });
}
purgeOld().catch(() => {});

// ---- error reports and draft counts (src/lib/report.js; Dan, 2026-10-26) ----
// storage.local: reporting "yes" | "no" | unset (not asked yet — nothing is sent);
// draftStats {made, failed} in this browser, always kept, never sent on its own;
// okTally, today's successful drafts; lastReport {report, at, sent, auto}, for the panel's
// "Send this error": auto is true while an automatic send is on its way, and goes back to
// false if it fails, so the button is offered instead of a claim that it went.
const VERSION = chrome.runtime.getManifest().version;
const CHROME = chromeMajor(navigator.userAgent);
// The agent's own day, YYYY-MM-DD. Built by hand rather than from a locale's date format,
// which is locale data and not a promise (outside review, 2026-10-26).
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

// One at a time: two drafts finishing together must not both read, add and write the tally.
let reportChain = Promise.resolve();
const serial = (f) => (reportChain = reportChain.then(f, f));

// The one door out. Everything goes through sanitizeReport HERE, at the last moment, so
// nothing added to a report after it was built (a stored copy, a field set later) can
// ride along (outside review, 2026-10-26).
async function post(report) {
  if (!REPORTS_ON) return false;
  const clean = sanitizeReport(report);
  if (!clean) return false;
  try {
    const r = await fetch(REPORT_URL, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(clean), credentials: "omit", signal: AbortSignal.timeout(8000) });
    return r.ok;
  } catch {
    return false; // a report that can't go is dropped, never retried into a pile
  }
}

function recordError({ error, step, ctx }) {
  return serial(async () => {
    const { draftStats = {}, reporting, lastReport } = await chrome.storage.local.get(["draftStats", "reporting", "lastReport"]);
    const stats = { made: draftStats.made || 0, failed: (draftStats.failed || 0) + 1 };
    const report = errorReport({ error, step, ctx, version: VERSION, chrome: CHROME, local: stats });
    // The same failure again within 10 minutes is one failure: the panel redraws on every
    // tab switch, and a Real Signature tab that can't load would report itself each time.
    // "Same" is every field (sameFailure), and the panel says it's a repeat (repeats) rather
    // than showing the first one's "sent" as if it were about this one.
    // A changed answer doesn't start fresh: forgetting the first report made the same
    // failure, sent by hand under "no", go again automatically after a switch to "yes" — one
    // failure, two reports (Dan's test, 2026-10-27). A repeat is never sent again. The one
    // case that sends is a first report that never went, now that the answer is yes.
    if (lastReport && Date.now() - lastReport.at < 10 * 60 * 1000 && sameFailure(lastReport.report, report)) {
      const late = reporting === "yes" && !lastReport.sent && !lastReport.auto;
      const l = { ...lastReport, repeats: (lastReport.repeats || 0) + 1, auto: lastReport.auto || late };
      // Not counted again either: the Review check re-runs on every click, and a broken
      // one would grow "failed" with each (0.4.0 audit).
      await chrome.storage.local.set({ lastReport: l });
      if (late) {
        post(l.report).then(async (ok) => {
          const { lastReport: now } = await chrome.storage.local.get("lastReport");
          if (now?.at === l.at) await chrome.storage.local.set({ lastReport: { ...now, sent: ok, auto: ok } });
        }).catch(() => {});
      }
      return { auto: !!l.auto, reporting: reporting || null, repeat: true };
    }
    const at = Date.now();
    // auto: on its way because the agent said yes. The send itself is not awaited (up to
    // 8 s), so the agent sees the error at once. If it fails, auto goes back to false and
    // the panel offers the button rather than saying it went.
    const auto = REPORTS_ON && reporting === "yes";
    await chrome.storage.local.set({ draftStats: stats, lastReport: { report, at, sent: false, auto } });
    if (auto) {
      post(report).then(async (ok) => {
        const { lastReport: l } = await chrome.storage.local.get("lastReport");
        if (l?.at === at) await chrome.storage.local.set({ lastReport: { ...l, sent: ok, auto: ok } });
      }).catch(() => {});
    }
    return { auto, reporting: reporting || null };
  });
}

function recordOk({ path, forms, labels = false, named = false, warned = false }) {
  // A draft made means the agent is busy with Dotted Line: the What's new note is seen.
  chrome.storage.local.remove(WHATS_NEW_KEY).catch(() => {});
  return serial(async () => {
    const { draftStats = {}, okTally = null, reporting } = await chrome.storage.local.get(["draftStats", "okTally", "reporting"]);
    const { tally, due } = tallyOk(okTally, { day: today(), version: VERSION, path, forms, labels, named, warned });
    await chrome.storage.local.set({ draftStats: { made: (draftStats.made || 0) + 1, failed: draftStats.failed || 0 }, okTally: tally });
    if (due && reporting === "yes") post(okReport({ chrome: CHROME, ...due })); // not awaited: see recordError
  });
}

// Forms placed from their labels that got no blocks (autoplace.js placeOutcome): the draft
// was made, so nothing showed, and only a report says which printed forms to work on next.
// Sent only with a yes, never offered as "Send this error" (the agent saw no error), and
// once a day per form and reason, so an agent using the same form all day sends one.
function recordLabels({ job, templateIds, path }) {
  return serial(async () => {
    const { reporting, labelsSent = {} } = await chrome.storage.local.get(["reporting", "labelsSent"]);
    if (!REPORTS_ON || reporting !== "yes") return;
    const day = today();
    const sent = Object.fromEntries(Object.entries(labelsSent).filter(([, d]) => d === day));
    for (const [i, f] of (job?.forms || []).entries()) {
      const code = templateIds[i] === "auto" ? f.placed?.outcome : null;
      if (!code) continue;
      const key = `${VERSION}|${f.library || "?"}|${code}`;
      if (sent[key]) continue;
      sent[key] = day;
      post(labelsReport({ code, form: f.library, title: f.typeName, path, version: VERSION, chrome: CHROME })); // not awaited: see recordError
    }
    await chrome.storage.local.set({ labelsSent: sent });
  });
}

// A failure nobody saw: a document's steps page where the content script found no step
// (steps.js), so Check before you send and auto-close have quietly stopped working. With a
// yes only, never offered as "Send this error", and once a day per version and code.
function recordQuiet(code) {
  return serial(async () => {
    const { reporting, quietSent = {} } = await chrome.storage.local.get(["reporting", "quietSent"]);
    if (!REPORTS_ON || reporting !== "yes") return;
    const day = today();
    const sent = Object.fromEntries(Object.entries(quietSent).filter(([, d]) => d === day));
    const key = `${VERSION}|${code}`;
    if (sent[key]) return;
    sent[key] = day;
    await chrome.storage.local.set({ quietSent: sent });
    post(quietReport({ code, version: VERSION, chrome: CHROME })); // not awaited: see recordError
  });
}

// A day's count goes once the day is over: on the next draft, or here when the worker starts.
function flushOk() {
  return serial(async () => {
    const { okTally = null, reporting } = await chrome.storage.local.get(["okTally", "reporting"]);
    if (!tallyDue(okTally, { day: today(), version: VERSION })) return;
    await chrome.storage.local.set({ okTally: null });
    if (reporting === "yes") post(okReport({ chrome: CHROME, ...okTally }));
  });
}
flushOk().catch(() => {});

// Messages:
//   {type: "report:error", step, error: {message, name}, ctx} → {auto, reporting}
//   {type: "report:ok", path, forms}  → counted (and a past day's count sent, with a yes)
//   {type: "report:last"}             → the last error report from the past 10 minutes, or null
//   {type: "report:send-last", at}    → sends it: the agent pressed "Send this error" under
//       the report stamped `at`. Another error since then means another report: refused,
//       so the button never sends something other than what "What's sent" showed.
//   Who may send what: the job:get/job:status pair only from a Real Signature tab (job:get
//   hands over the PDFs), everything else only from the extension's own pages. Web pages
//   can't message us at all (no externally_connectable); this keeps each message to the
//   one part of the extension that uses it (outside review, 2026-10-26).
//   {type: "job:forTab", tabId}       → that tab's job without the PDFs (for the panel)
//   {type: "job:get", id}             → the whole job (for the Real Signature content script)
//   {type: "job:done", id}            → deletes it
//   {type: "job:start", wfTabId, wfForms, meta, background, auto}
//       → the whole hand-off from the WEBForms click: opens Real Signature, downloads the
//       forms, stores the job, and (auto) makes the draft → {id, tabId, auto} or
//       {error, tabId}. Here, not in the popup: Chrome closes a popup the moment the agent
//       clicks anything else — the Real Signature tab it opened included — and the hand-off
//       died with it, silently (Dan, 2026-10-15).
//   {type: "job:status"} (from a Real Signature tab) / {type: "job:pending", tabId} (from the
//       panel) → that tab's hand-off in progress, {busy} or {error}, or null
//   {type: "job:auto", id}            → one click: makes the draft if nothing needs the
//       agent and switches to it → {done: true}; else stores why on the job, for the
//       panel → {done: false, needs}
// The tab binding is stored IN the job, not in worker memory: MV3 stops idle workers, and
// a hand-off must survive the agent pausing to sign in to Real Signature.

async function allJobs() {
  return tx("readonly", (s) => s.getAll());
}

const withoutPdfs = (j) => j && { ...j, forms: j.forms.map(({ pdfBase64, ...f }) => f) };

// One click (src/lib/auto.js). Here rather than in the popup: the popup closes as soon as
// the agent clicks anywhere else, and this must finish what it starts — a draft made but
// not marked done would be offered again by the panel on that tab.
// Anything that stops it (not signed in, a choice to make, an error) leaves the job as it
// was, for the panel to take over with the reason on top. Nothing here sends.
// One run per job at a time (outside review, 2026-10-15): a second job:auto for the same
// hand-off while one is under way would make a second draft. Only one popup sends it today,
// once, but a duplicate costs nothing to refuse. In memory: if the worker restarts mid-run,
// that run is gone anyway and the panel takes over.
const autoRunning = new Set();
async function autoCreate(id) {
  if (autoRunning.has(id)) return { done: false, busy: true };
  autoRunning.add(id);
  try { return await autoCreateOnce(id); } finally { autoRunning.delete(id); }
}
async function autoCreateOnce(id) {
  const job = await tx("readonly", (s) => s.get(id));
  if (!job?.tabId) return { done: false };
  // needs: what the panel will ask for (it says so in each section itself); autoError: a
  // failed attempt, which the panel shows on top.
  const stop = async (needs, autoError = null) => {
    await tx("readwrite", (s) => s.put({ ...job, needs, autoError }));
    return { done: false, needs };
  };
  // Seconds per step, for "Check my setup" (numbers only — nothing about the deal).
  const t0 = Date.now();
  const timings = { ...(job.timings || {}) };
  const lap = (k, since) => { timings[k] = Math.round((Date.now() - since) / 100) / 10; };
  const keep = () => chrome.storage.local.set({ lastTimings: { at: Date.now(), job: id, forms: job.forms.length, ...timings } }).catch(() => {});
  let c = null, plan = null;
  try {
    c = await sendToTab(job.tabId, { type: "rs:context" });
    lap("realSignatureReady", t0);
    if (!c?.signedIn) return { done: false }; // the panel asks them to sign in
    const { templateFor = {}, agentMode = "one" } = await chrome.storage.local.get(["templateFor", "agentMode"]);
    plan = planDraft({ job: withoutPdfs(job), c, remembered: templateFor, agentMode });
    if (!plan.ready) { await keep(); return stop(plan.needs); }
    let settings = DEFAULT_SETTINGS;
    try { settings = { ...DEFAULT_SETTINGS, ...((await chrome.storage.sync.get("settings")).settings || {}) }; } catch { /* defaults */ }
    const emailSubject = subjectFor(settings, job.titleValues || {}, job.title);
    // Over Real's 70: the panel shows the subject for the agent to shorten, rather than
    // one click rewriting it unseen.
    if (subjectTooLong(emailSubject)) { await keep(); return stop(["The signers' email subject is over 70 characters."]); }
    const t1 = Date.now();
    const r = await sendToTab(job.tabId, {
      type: "rs:create", jobId: id, title: job.title, dealId: plan.dealId,
      templateIds: plan.templateIds, counts: plan.counts, agentChoice: plan.agentChoice,
      emailSubject,
    });
    lap("draftMade", t1);
    Object.assign(timings, r.timings || {});
    await tx("readwrite", (s) => s.delete(id));
    await chrome.tabs.update(job.tabId, { url: new URL(r.url, RS).toString(), active: true });
    await showMade(job.tabId, { ...madeSummary({ plan, job: withoutPdfs(job), c }), draft: draftKey(r.url), notes: r.notes || [] });
    lap("oneClickTotal", t0);
    await keep();
    const labels = plan.templateIds.includes("auto");
    recordOk({ path: "one-click", forms: job.forms.length, labels, named: !!r.lines?.named, warned: !!r.lines?.warned }).catch(() => {});
    if (labels) recordLabels({ job: withoutPdfs(job), templateIds: plan.templateIds, path: "one-click" }).catch(() => {});
    return { done: true, packet: !!r.packet };
  } catch (e) {
    // rs:create deletes its own half-made drafts before it throws.
    const why = `Couldn't make the draft in one click: ${String(e?.message || e)}`;
    await recordError({ error: e, step: "one-click", ctx: contextFromDraft({ path: "one-click", c: c?.signedIn ? c : null,
      job: withoutPdfs(job), dealId: plan?.dealId, dealBy: plan?.dealBy, templateIds: plan?.templateIds || [],
      counts: plan?.counts, timings }) }).catch(() => {});
    // Signed out (the tab went to Real's sign-in page): like !c.signedIn above, the job is
    // left as it was. A stored "Couldn't make the draft" would still sit on top of the panel
    // after the agent signs in and comes back, when nothing is wrong any more.
    if (e?.name === "NotSignedIn") return { done: false };
    return stop([why], why);
  }
}

// From the popup the tab opens in the BACKGROUND: making it active would close the popup
// before it can open the side panel there (background = true).
async function openRealSignature(background) {
  const url = `${RS}home/draft`;
  const tab = await chrome.tabs.create({ url, active: !background });
  await placeUi(tab.id, url); // side panel enabled there before anyone opens it
  return tab.id;
}

// A hand-off under way, per Real Signature tab: {busy: text} or {error: text}. In memory —
// if the worker stops mid-way, that hand-off is gone anyway; the tab then says nothing,
// as before. Told to the tab (its notice) and to the panel as it changes.
const handoffs = new Map();
function setHandoff(tabId, status) {
  if (status) handoffs.set(tabId, status); else handoffs.delete(tabId);
  const msg = { type: "rs:handoff", tabId, ...(status || { ready: true }) };
  sendToTab(tabId, msg).catch(() => { /* still loading: it asks when it's ready */ });
  chrome.runtime.sendMessage(msg).catch(() => { /* no panel open */ });
}

async function startJob({ wfTabId, wfForms, meta, background, auto, rsTabId = null }) {
  // Real Signature loads in its tab while WEBForms makes the zip (speed, 2026-10-14).
  // rsTabId: the tab the icon click already opened (startFromClick), its panel open there.
  const tabId = rsTabId ?? await openRealSignature(background);
  setHandoff(tabId, { busy: "Getting your forms from WEBForms…" });
  try {
    const tZip = Date.now();
    // Same-named forms go in separate downloads (zipBatches); pairs are put back in pick order.
    const paired = new Map();
    for (const batch of zipBatches(wfForms)) {
      const z = await sendToTab(wfTabId, { type: "webforms:zip", forms: batch.map((f) => ({ id: f.id, name: f.name })) });
      for (const p of pairEntries(batch, await unzip(fromBase64(z.zipBase64)))) paired.set(p.form, p);
    }
    const timings = { ...(meta.timings || {}), pdfDownload: Math.round((Date.now() - tZip) / 100) / 10 };
    const forms = wfForms.map((f) => paired.get(f)).map(({ form, data }) => {
      if (!isPdf(data)) throw new Error(`"${form.name}" didn't come back as a PDF.`);
      if (hasAcroForm(data)) throw new Error(`"${form.name}" came back as a fillable PDF, not the flattened form. Not using it.`);
      // From here on a form is known by its TYPE's name (template suggestions, the buyer or
      // seller side, Real's document names); WEBForms' own name was only for the zip.
      // typeName kept apart from name: only the library's title may go in a report
      // (report.js formTitle); name falls back to WEBForms' own, which can be typed text.
      return { id: form.id, name: form.typeName || form.name, library: form.library || null,
        typeName: form.typeName || null,
        formGuid: form.formGuid, pageCount: form.pageCount ?? countPages(data),
        parties: form.parties || null, names: form.names || null, pdfBase64: toBase64(data) };
    });
    // What "Place blocks from the form's labels" would give each form, read now while the
    // PDF is here: the panel and one click decide from it whether the agent signs (an agent
    // line on the form ticks "Add the agent as a signer", as a template's agent blocks do).
    const tPlace = Date.now();
    // outcome: why it would get no blocks, for a report if it's placed this way (recordLabels).
    for (const f of forms) {
      f.placed = await readPdfText(fromBase64(f.pdfBase64)).then((pages) => {
        // The printed lines, for "One signer per copy" to find whose copy it is when the
        // names aren't in fields it reads (copies.js). They stay in this browser, in the
        // hand-off, and go with it; capped, since only a name line is ever wanted.
        f.textLines = pages.flatMap((pg) => toLines(pg.items).map((l) => l.text)).slice(0, 600);
        const s = placedSummary(autoLayout(pages).layout);
        return { ...s, outcome: placeOutcome({ pages, blocks: s.blocks }) };
      }, (error) => ({ blocks: 0, agent: false, outcome: placeOutcome({ error }) }));
    }
    timings.labels = Math.round((Date.now() - tPlace) / 100) / 10;
    await purgeOld();
    const id = crypto.randomUUID();
    await tx("readwrite", (s) => s.put({ id, createdAt: Date.now(), ...meta, timings, forms, tabId }));
    // The dot, now that the forms are saved. Real Signature's page has long finished loading
    // by here (it loads while WEBForms makes the zip), and onUpdated only looks on a load, so
    // without this the dot came only if the page loaded again (Dan, 2026-11-27).
    const dotNow = () => chrome.tabs.get(tabId).then((t) => waitingBadge(tabId, t.url)).catch(() => {});
    if (!auto) { setHandoff(tabId, null); await dotNow(); return { id, tabId }; }
    setHandoff(tabId, { busy: "Making your draft…" });
    const a = await autoCreate(id);
    // Made: the tab is on the draft already — nothing to tell it. Not made: the panel
    // takes over there, with what it needs.
    if (a.done) handoffs.delete(tabId); else { setHandoff(tabId, null); await dotNow(); }
    return { id, tabId, auto: a };
  } catch (e) {
    const error = String(e?.message || e);
    await recordError({ error: e, step: "handoff", ctx: draftContext({ path: auto ? "one-click" : "panel", forms: wfForms }) }).catch(() => {});
    setHandoff(tabId, { error });
    return { error, tabId };
  }
}

// ---- "Start as soon as I click the Dotted Line icon", one click off (issue #11) ----
// The popup can't open the side panel by itself: Chrome lets sidePanel.open run only in
// answer to a click, and a popup opened by the icon has none of its own (the popup's start
// is a click the page makes for the agent). So it ended on "Go to Real Signature", one more
// click. Here the icon click comes to the worker instead (placeUi gives WEBForms no popup),
// and the Real Signature tab and its side panel open within that click; the panel then says
// "Getting your forms from WEBForms…" (job:pending) while the worker does what the popup
// did: reads the picks, asks WEBForms about the forms, and hands over (startJob).
//
// What counts as "within the click", tried 2026-11-09 in Chrome for Testing 157 on Linux,
// with a test extension and the toolbar click made through DevTools (Extensions.triggerAction,
// which runs the same code as a real click):
//   - sidePanel.open in the click handler itself: opens.
//   - chrome.tabs.create with a CALLBACK, sidePanel.open inside that callback: opens, on a
//     tab still loading (status "loading") and in the background; the panel shows as soon
//     as the tab is switched to. This is what startFromClick does.
//   - the same with create's PROMISE (.then or await): refused ("may only be called in
//     response to a user gesture"). So is one more API call first (tabs.get, storage.get,
//     scripting.executeScript) — the click lasts exactly one callback — and so is a 1 s wait.
//   - in a popup opened by the click, sidePanel.open at load: refused, with or without a
//     tab made first (navigator.userActivation false). That is why the popup can't do this.
//   - action.onClicked still fires with openPanelOnActionClick on, on a tab whose panel is
//     disabled (WEBForms here); and action.openPopup works from the worker afterwards,
//     outside the click (giveUp below).
// Not tried, so for Dan to confirm live: a real mouse click on the icon in his own Chrome
// on Windows, and the real Real Signature and WEBForms sites (signed in and signed out).
//
// Because the picks can only be read AFTER the tab is made (one callback is all the click
// allows), a click with nothing ready (no forms ticked, unsaved, still loading) briefly makes
// a background Real Signature tab, closes it unseen, and opens the popup, which says why in
// its own words as before. Anything that goes wrong before the forms are asked for does the
// same, so the worst case is today's behaviour: the popup, and its extra click.
chrome.action.onClicked.addListener((tab) => {
  // Real Signature tabs open the side panel by themselves (openPanelOnActionClick).
  if (!String(tab?.url || "").startsWith(WF)) return;
  if (settingsKnown && !fromClick) { showPopup(tab).catch(() => {}); return; } // a stale "no popup": the popup, as before
  // A second click while the first is still reading WEBForms would make a second hand-off
  // of the same forms. In memory: a worker restart ends that first one anyway.
  if (clickStarts.has(tab.id)) return;
  startFromClick(tab);
});
const clickStarts = new Set();

// Nothing may be awaited before sidePanel.open (see above): create's callback, then open.
function startFromClick(wf) {
  clickStarts.add(wf.id);
  chrome.tabs.create({ url: `${RS}home/draft`, active: false }, (rs) => {
    if (chrome.runtime.lastError || !rs) { clickStarts.delete(wf.id); showPopup(wf).catch(() => {}); return; }
    chrome.sidePanel.setOptions({ tabId: rs.id, path: PANEL, enabled: true }).catch(() => {});
    const opened = chrome.sidePanel.open({ tabId: rs.id }).then(() => true, () => false);
    setHandoff(rs.id, { busy: "Getting your forms from WEBForms…" });
    handOverFromClick(wf, rs.id, opened).catch(() => {}).finally(() => clickStarts.delete(wf.id));
  });
}

// The popup over WEBForms instead, as when the setting is off: for a click with nothing to
// hand over, or a side panel Chrome wouldn't open. Then back to no popup, for the next click.
// Where openPopup isn't there or refuses, the popup stays set: the next click shows it.
async function showPopup(tab) {
  await chrome.action.setPopup({ tabId: tab.id, popup: POPUP }).catch(() => {});
  const shown = typeof chrome.action.openPopup === "function"
    && await chrome.action.openPopup({ windowId: tab.windowId }).then(() => true, () => false);
  if (shown) await placeUi(tab.id, tab.url);
}

async function handOverFromClick(wf, tabId, opened) {
  // Not shown to the agent yet (a background tab): closed unseen, and the popup takes over.
  const giveUp = async () => {
    handoffs.delete(tabId);
    await chrome.tabs.remove(tabId).catch(() => {});
    await showPopup(wf);
  };
  if (!(await opened)) return giveUp();
  // A failed read is left to the popup, which reads again, says so and reports it.
  const sel = await selection(wf.id).catch(() => null);
  if (notReady(sel)) return giveUp();
  // From here the agent is on Real Signature, and anything that fails shows in its panel.
  await chrome.tabs.update(tabId, { active: true }).catch(() => {});
  try {
    const tRead = Date.now();
    const d = await sendToTab(wf.id, detailsRequest(sel));
    const formDetails = Math.round((Date.now() - tRead) / 100) / 10;
    // Looked at again just before the download, as the popup's Prepare click does: never a
    // copy edited (or picks changed) while WEBForms was being asked about the forms.
    if (!samePicks(sel, await selection(wf.id))) {
      throw new Error("Your forms changed in WEBForms while they were being read. Go back to WEBForms and click the Dotted Line icon again.");
    }
    const h = webformsHandoff({ sel, d, settings: await readSettings() });
    return startJob({ wfTabId: wf.id, wfForms: h.forms, auto: false, rsTabId: tabId,
      meta: handoffMeta(h, { source: sel.source, title: h.title, formDetails }) });
  } catch (e) {
    // startJob reports its own; this is the WEBForms read before it (step "handoff", as the
    // popup reports the same read).
    const error = String(e?.message || e);
    await recordError({ error: e, step: "handoff", ctx: draftContext({ path: "panel", forms: sel.forms }) }).catch(() => {});
    setHandoff(tabId, { error });
    return { error, tabId };
  }
}

const OWN = chrome.runtime.getURL("");
const RS_TAB_ONLY = new Set(["job:get", "job:status", "made:next", "rs:step", "rs:no-step"]);
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const fromRsTab = isRs(sender.tab?.url);
  // One of Dotted Line's own pages: the panel, the popup, or Settings, which opens in a tab
  // of its own (so has a sender.tab, whose page is ours too). A content script's sender.url
  // is the website's, never ours.
  const fromOwnPage = String(sender.url || "").startsWith(OWN) && (!sender.tab || String(sender.tab.url || "").startsWith(OWN));
  if (RS_TAB_ONLY.has(msg?.type) ? !fromRsTab : !fromOwnPage) return false;
  (async () => {
    if (msg.type === "job:start") return startJob(msg);
    if (msg.type === "job:status") return handoffs.get(sender.tab?.id) || null;
    // Next on a one-click draft's first step: Real Signature may not change the address.
    if (msg.type === "made:next") return madeSeen(sender.tab?.id).then(() => ({ ok: true }));
    // The step a document is on, and on Review the check (content.js tellStep).
    if (msg.type === "rs:step") return reviewBadge(sender.tab?.id, msg);
    if (msg.type === "rs:no-step") return recordQuiet("no-step").then(() => ({ ok: true }));
    if (msg.type === "job:pending") return handoffs.get(msg.tabId) || null;
    if (msg.type === "job:forTab") {
      const cutoff = Date.now() - JOB_TTL_MS;
      const j = (await allJobs()).filter((x) => x.tabId === msg.tabId && x.createdAt >= cutoff)
        .sort((a, b) => b.createdAt - a.createdAt)[0];
      return withoutPdfs(j) || null;
    }
    // The panel has SHOWN these forms to a signed-in agent: the waiting dot has done its
    // job. Not on job:forTab — signed out, the popup opens the panel on the new tab for a
    // moment before Real sends it to sign in, and that fetch marked the forms seen, so no
    // dot came back after signing in (Dan's test 79, 2026-11-02).
    if (msg.type === "job:seen") {
      const j = await tx("readonly", (s) => s.get(msg.id));
      if (j && !j.seen) await tx("readwrite", (s) => s.put({ ...j, seen: true }));
      const { madeFor = {} } = await chrome.storage.session.get("madeFor");
      if (j && !madeFor[j.tabId]) await clearMadeBadge(j.tabId);
      return { ok: true };
    }
    if (msg.type === "job:get") {
      const j = await tx("readonly", (s) => s.get(msg.id));
      return j && j.createdAt >= Date.now() - JOB_TTL_MS ? j : null;
    }
    if (msg.type === "job:done") {
      // The panel's draft: its forms placed from their labels, reported before the job goes.
      if (msg.templateIds?.includes("auto")) {
        const j = await tx("readonly", (s) => s.get(msg.id));
        if (j) recordLabels({ job: withoutPdfs(j), templateIds: msg.templateIds, path: "panel" }).catch(() => {});
      }
      await tx("readwrite", (s) => s.delete(msg.id));
      return { ok: true };
    }
    if (msg.type === "job:auto") return autoCreate(msg.id);
    // The panel's "Put these forms away": the hand-off goes, and with it the waiting dot.
    if (msg.type === "job:discard") {
      if (typeof msg.id === "string") await tx("readwrite", (s) => s.delete(msg.id));
      if (Number.isInteger(msg.tabId)) await clearMadeBadge(msg.tabId);
      return { ok: true };
    }
    // The panel on a one-click draft: what was chosen, if the tab is still on that draft.
    // Asking for it is seeing it, so the badge goes.
    if (msg.type === "made:forTab") {
      const { madeFor = {} } = await chrome.storage.session.get("madeFor");
      const made = madeFor[msg.tabId];
      if (!made || !String(msg.url || "").includes(made.draft)) return null;
      if (!made.seen) await madeSeen(msg.tabId);
      return made;
    }
    if (msg.type === "report:error") return recordError({ error: msg.error, step: msg.step, ctx: msg.ctx });
    // Auto place on a draft uploaded in Real Signature (panel.js placeDraft). Blocks placed:
    // counted as a panel draft with labels — the daily count has no column for it, and the
    // receiver must stay compatible with every released version. None: why, as a labels
    // report, with no form code (Real Signature's upload has no library code to give).
    if (msg.type === "report:placed") {
      if (msg.added > 0) await recordOk({ path: "panel", forms: 1, labels: true, named: msg.named === true, warned: msg.warned === true });
      else if (msg.outcome) await recordLabels({ job: { forms: [{ library: null, placed: { outcome: msg.outcome } }] }, templateIds: ["auto"], path: "draft" });
      return { ok: true };
    }
    if (msg.type === "report:ok") return recordOk({ path: msg.path, forms: msg.forms, labels: msg.labels === true, named: msg.named === true, warned: msg.warned === true }).then(() => ({ ok: true }));
    if (msg.type === "report:last") {
      if (!REPORTS_ON) return null; // nothing to offer: the panel shows no report box
      const { lastReport: l } = await chrome.storage.local.get("lastReport");
      return l && Date.now() - l.at < 10 * 60 * 1000 ? l : null;
    }
    if (msg.type === "report:send-last") {
      const { lastReport: l } = await chrome.storage.local.get("lastReport");
      if (!l || l.at !== msg.at) return { sent: false, gone: true };
      if (l.sent || l.auto) return { sent: !!l.sent, auto: !!l.auto };
      const sent = await post(l.report);
      await chrome.storage.local.set({ lastReport: { ...l, sent } });
      return { sent };
    }
    return null;
  })().then(reply, (e) => reply({ error: String(e?.message || e) }));
  return true; // async reply
});
