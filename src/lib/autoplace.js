// Blocks placed from the form's own printed labels, for a form the agent has no template
// for: "Signature of Seller" under a line → a signature block on that line, "Buyer's
// Initials ____ ____" in a footer → initials on every page, "Signed and dated … on ____"
// → a date. Pure: it reads where the words are (pdftext.js) and returns a layout in the
// shape layout.js applies, so the rest of the draft is built as for a template. It's a
// first guess the agent checks in Real Signature before sending — a draft, as always.
//
// Labels are Alberta's (AREA, checked on 6 forms 2026-10-29), Manitoba's (MREA, 5 forms
// 2026-10-29) and Ontario's (OREA Form 100, 2024). A province whose labels aren't here finds nothing, and nothing is placed.

import { BLOCKS } from "./docusign.js";

const SIG = BLOCKS.signHereTabs, INI = BLOCKS.initialHereTabs, DATE = BLOCKS.dateSignedTabs;
// Real Signature's time-only and date-only stamps (field types in docs/api-notes.md). The
// time blank is about 40pt on AREA forms and 30pt on MREA's; the date blank takes Date & Time's width.
const TIME = { type: "SIGNED_TIME_ONLY", w: 34, h: 21, fontSize: 11, label: "Signed Time" };
const DATE_ONLY = { type: "SIGNED_DATE_ONLY", w: 65, h: 21, fontSize: 11, label: "Signed Date" };

// ---------------------------------------------------------------- reading the page

/** Words on one baseline → lines: {text, xs (start of each character), x1, y, size}. */
export function toLines(items) {
  const rows = [];
  for (const it of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    if (!it.str) continue;
    const row = rows.find((r) => Math.abs(r.y - it.y) <= Math.max(1.5, 0.25 * it.size));
    if (row) row.items.push(it); else rows.push({ y: it.y, items: [it] });
  }
  return rows.map((r) => {
    let text = "", end = null;
    const xs = [];
    let size = 0;
    for (const it of r.items.sort((a, b) => a.x - b.x)) {
      // A gap wider than a fifth of the type size is a space the PDF didn't spell out.
      if (end !== null && it.x - end > 0.2 * it.size && !text.endsWith(" ")) { xs.push(end); text += " "; }
      it.str.split("").forEach((ch, i) => {
        const x = it.xs?.[i] ?? it.x + (it.w * i) / it.str.length;
        // The same letter again a hair to the right is fake bold, drawn twice (BCFSA's
        // Disclosure of Remuneration read "Signatuure of Licensee"). A real double letter
        // is a letter.s width along (an "l" about 0.22 of the type size; fake bold here is 0.02).
        if (!" _.".includes(ch) && text.endsWith(ch) && Math.abs(x - xs[xs.length - 1]) < 0.08 * it.size) return; // runs of _ and . are lines
        xs.push(x); text += ch;
      });
      end = it.x + it.w;
      size = Math.max(size, it.size);
    }
    return { text, xs, x1: end, y: r.y, size };
  });
}

const xAt = (line, i) => (i < line.xs.length ? line.xs[i] : line.x1);

// ---------------------------------------------------------------- lease forms

// A lease's parties are the Tenant and the Landlord (Lessee, Lessor); Real Signature has
// buyers and sellers, and the labels below are written for those. A deal is one or the
// other (Dan, 2026-10-31), so the whole form decides: a form that says Tenant or Landlord
// more often than Buyer or Seller is a lease, and on it each tenant word reads as Buyer and
// each landlord word as Seller. A purchase contract that mentions the tenants of a rented
// property says Buyer and Seller far more, so it stays a purchase contract.
const LEASE_WORDS = /\b(?:tenant|landlord|lessee|lessor)s?\b/gi;
const SALE_WORDS = /\b(?:buyer|seller|purchaser|vendor)s?\b/gi;
const AS_SALE = { tenant: "buyer", lessee: "buyer", landlord: "seller", lessor: "seller" };

// Labels only a lease has: "Signature of Tenant/Authorized Signing Officer" (AREA's
// Commercial Exclusive Tenant Representation Agreement, which otherwise says "you" and mostly
// talks about the landlord's side), "TENANT (CORPORATE NAME)" over a signing block.
const LEASE_LABEL = /\b(?:Signature|Initials) of (?:the )?(?:Tenant|Landlord)\b|\b(?:Tenant|Landlord)['’]?s? (?:Signature|Initials)\b|^\s*(?:TENANT|LANDLORD) \(/m;

/** Whether a form's pages (readPdfText) are a lease's: a lease's own signing label, or more
 *  tenant and landlord words than buyer and seller ones. From whole lines: some forms print
 *  one letter at a time. */
export function isLease(pages) {
  const text = (pages || []).flatMap((p) => toLines(p.items || []).map((l) => l.text)).join("\n");
  if (LEASE_LABEL.test(text)) return true;
  const lease = (text.match(LEASE_WORDS) || []).length, sale = (text.match(SALE_WORDS) || []).length;
  return lease > sale;
}

/** One line with its tenant and landlord words as Buyer and Seller, case kept ("TENANT'S"
 *  → "BUYER'S"). The replacement's letters share the word's width, so a match still
 *  points at the right place on the page. */
export function asSale(line) {
  let text = "", xs = [], from = 0;
  for (const m of line.text.matchAll(/\b(tenant|landlord|lessee|lessor)/gi)) {
    const word = m[0], low = AS_SALE[word.toLowerCase()];
    const out = word === word.toUpperCase() ? low.toUpperCase() : word[0] === word[0].toUpperCase() ? low[0].toUpperCase() + low.slice(1) : low;
    text += line.text.slice(from, m.index); xs.push(...line.xs.slice(from, m.index));
    const x0 = xAt(line, m.index), x1 = xAt(line, m.index + word.length);
    for (let i = 0; i < out.length; i++) xs.push(x0 + ((x1 - x0) * i) / out.length);
    text += out; from = m.index + word.length;
  }
  if (!from) return line;
  text += line.text.slice(from); xs.push(...line.xs.slice(from));
  return { ...line, text, xs };
}

/** Horizontal rules a signer writes on: stroked lines and hairline boxes, 30pt or longer. */
function rulesOf(shapes) {
  return (shapes || []).filter((s) => {
    const w = s.x2 - s.x1, h = Math.abs(s.y2 - s.y1);
    return s.rect ? h <= 2 && w >= 30 : h <= 1 && Math.abs(w) >= 30;
  }).map((s) => ({ x1: Math.min(s.x1, s.x2), x2: Math.max(s.x1, s.x2), y: Math.max(s.y1, s.y2) }));
}

/** Small boxes to put initials in (Manitoba draws them beside "Initials (Buyer)"). */
function boxesOf(shapes) {
  return (shapes || []).filter((s) => s.rect && s.x2 - s.x1 >= 12 && s.x2 - s.x1 <= 70 && s.y2 - s.y1 >= 8 && s.y2 - s.y1 <= 30);
}

/** The line a label sits under: the nearest rule just above its baseline that spans it. */
function ruleAbove(rules, x, xEnd, y, size) {
  let best = null;
  for (const r of rules) {
    const d = r.y - y;
    if (d < 0 || d > 2.2 * size + 6) continue;
    if (r.x1 > x + 4 || r.x2 < Math.min(xEnd, x + 20)) continue;
    if (!best || d < best.y - y) best = r;
  }
  return best;
}

/** Whether text[start, end) is set apart from the words either side of it by more than a
 *  couple of letters' width: a name of its own rather than a word in a phrase. */
function standsAlone(line, start, end) {
  const t = line.text;
  let p = start - 1;
  while (p >= 0 && t[p] === " ") p--;
  let n = end;
  while (n < t.length && t[n] === " ") n++;
  const gap = 2.5 * line.size;
  if (p >= 0 && xAt(line, start) - xAt(line, p) < gap) return false;
  if (n < t.length && xAt(line, n) - xAt(line, end - 1) < gap) return false;
  return true;
}

/** A line that starts just after a label, on its baseline. */
function ruleRight(rules, xEnd, y) {
  return rules.find((r) => Math.abs(r.y - y) <= 3 && r.x1 >= xEnd - 4 && r.x1 <= xEnd + 30) || null;
}

// ---------------------------------------------------------------- the labels

const ROLE = (w) => {
  const s = w.toLowerCase();
  if (/designated agent|licensee/.test(s)) return "AGENT"; // BC: "DESIGNATED AGENT'S SIGNATURE", "Signature of Licensee"
  if (/to whom disclosure/.test(s)) return "CLIENT"; // BCFSA: the person the agent disclosed to
  if (/brokerage representative|brokerage’s representative|brokerage's representative/.test(s)) {
    if (/buyer/.test(s)) return "BUYERS_AGENT";
    if (/seller/.test(s)) return "SELLERS_AGENT";
    return "AGENT";
  }
  if (/buyer(?:['’]s)?\/seller|seller(?:['’]s)?\/buyer/.test(s)) return "CLIENT"; // AREA's Notice: whichever side gives it; a lease's "Landlord/Tenant"
  if (/buyer/.test(s)) return "BUYER";
  if (/seller/.test(s)) return "SELLER";
  if (/consumer/.test(s)) return "CLIENT"; // the agent's own clients, whichever side (forClients)
  if (/^customer$/.test(s)) return "CUSTOMER"; // only on a customer form, as the side it names (formSides)
  if (/referred client/.test(s)) return "CLIENT"; // AREA's Referral Fee Consent: the agent's own client
  return null;
};

// "Signature of Seller", "Signature of Buyer", "Signature of Brokerage Representative"
// (AREA, MREA); "Buyer Signature", "Seller Signature" (AREA purchase contracts). Witness and
// non-owner spouse lines have no Real Signature role and are left for the agent.
// Case matters: a sentence ("the seller's signature") or a heading ("Date and Buyer's
// Signature") isn't a line to sign on, and neither is Manitoba's deposit receipt ("Signature
// of brokerage representative"), signed only when cash changes hands.
// AREA's Referral Fee Consent (AREA0276): "Signature of Referred Client", two side by side,
// signed by the agent's own client like the Consumer lines (found by an error report, 2026-11-03).
// AREA's customer forms: "Signature of Customer" (Commercial Tenant Customer Disclosure
// Acknowledgment), "Signature of Seller/Buyer" (Customer Acknowledgement), and "Signature of
// Real Estate Brokerage Representative" for the agent. A customer is someone the agent does
// NOT represent, on either side, so the deal can't say whose line it is: only the form's
// own title can (formSides), and with none, those lines are left for the agent (Dan, 2026-11-03).
// Ontario's "(Signature of Seller or Buyer)" confirms acceptance — whoever accepted last.
// BCFSA's Disclosure of Remuneration: "Signature of Licensee", and "Signature of
// person/persons to whom disclosure has been made" (the client). AREA's Notice (waiver or
// satisfaction of conditions): "Buyer/Seller Signature", whichever side gives notice — the
// agent's own client, as on the Consumer Relationships Guide (it read as Seller before).
const SIGNATURE_LABEL = /\bSignature of (?:the )?(Seller\/Buyer|Buyer\/Seller|Seller|Buyer|(?:Real Estate )?Brokerage Representative|Licensee|Referred Client|Customer|person\/persons to whom disclosure(?: has been made:?)?)\b(?! or\b)|\b(Buyer\/Seller|Buyer|Seller|Consumer) Signature\b/g;
// Saskatchewan (SREC purchase contract) prints them in capitals, one with a stray
// apostrophe: "BUYER' SIGNATURE_____", "SELLER'S SIGNATURE_____". Capitals are a heading
// as often as a line, so these count only with a line to sign on.
// BCREA's listing contract: "SELLER'S SIGNATURE" and "DESIGNATED AGENT'S SIGNATURE" under
// their lines. Its "MANAGING BROKER'S SIGNATURE / AUTHORIZED SIGNATORY" is the brokerage's,
// and at Real who signs it varies: left for the agent.
const SIGNATURE_CAPS = /\b(BUYER|SELLER|DESIGNATED AGENT)['’]?S?['’]? SIGNATURE(?![A-Z])/g; // its underscores follow with no space
// MREA's Listing Contract: "Seller's signature" (twice) and "Listing Brokerage's
// representative" each alone under a line, small type. Lower case, so only as the whole
// line and with a line to sign on: in a sentence it's just words.
const SIGNATURE_UNDER = /^\s*(?:(Seller|Buyer)['’]s signature|Listing (Brokerage['’]s representative))\s*$/;
// AREA's Country Residential PC Income Schedule: "Seller’s Signature      Buyer’s Signature"
// under lines. Mixed case with the possessive is also a heading ("Date and Buyer's
// Signature"), so only as a row of nothing but these labels, each with a line over it.
// SREC's Ancillary Services (Form 910, SRAR0104): "Witness        Buyer's Signature" — a
// witness beside it has no role, as everywhere (found by an error report, 2026-11-03).
const POSSESSIVE_ROW = /^(?:\s*(?:Witness|(?:Seller|Buyer)['’]s Signature))+\s*$/;
const POSSESSIVE = /\b(Seller|Buyer)['’]s Signature\b/g;
// AREA's Fee Disclosure: "Client: Initial here to show you have received a copy … ____".
const CLIENT_INITIAL_HERE = /\bClient: Initial here\b[^_]*(_{4,})/;
// "Seller's Initials ____ ____ Buyer's Initials ____ ____" (AREA page footers and schedules).
// "Seller’s/Buyer’s Initials" (AREA's Customer Acknowledgement): either side's, so the client's.
const INITIALS_RUNS = /\b(Seller['’]s\/Buyer|Buyer['’]s\/Seller|Seller|Buyer|Brokerage Representative)['’]?s? Initials\s*((?:_{4,}\s*)+)/gi;
// "Initials (Buyer)" beside a drawn box (MREA offer, page 1).
const INITIALS_BOX = /\bInitials \((Buyer|Seller|Buyer['’]s brokerage representative|Seller['’]s brokerage representative)\)/gi;
// A line that is nothing but signers' names under their lines: "Buyer Buyer", "Witness
// Seller", "Buyer Seller" (MREA offer and disclosure statement).
const BARE_ROLES = /^(?:\s*(?:Buyer|Seller|Witness|Signature|Authori[sz]ed Brokerage Representative))+\s*$/i;
// The names in such a row that sign. Saskatchewan: "WITNESS SELLER Authorized Brokerage
// Representative" (Seller's MLS Brokerage Contract) and "Witness Signature" (Agency
// Disclosure, signed by whichever client it's given to: CLIENT, as RECA's "Consumer").
// A lease's signing rows (AREA's Commercial Offer to Lease and its Addendum, after asSale):
// "Landlord/Tenant      Witness" under a line, whichever side signs, so the agent's client;
// "TENANT (CORPORATE NAME)" names the side for the "Per: ____ / Authorized Signing Officer"
// lines under it, until the next such heading. With no heading over them (the Addendum's
// "If needed for commercial transactions", the Commercial Purchase Contract notices) they
// are the client's when the client is a company (autoLayout's company); otherwise nobody
// can say whose they are, and nothing goes there.
// Only the row itself: "Landlord/Tenant (circle appropriate party)" under the Addendum's
// Notice to: line is a choice, not a signing line.
const CLIENT_ROW = /^\s*(Buyer\/Seller|Seller\/Buyer)(?:\s+Witness)?\s*$/;
const PARTY_HEADING = /^\s*(BUYER|SELLER) \((?:CORPORATE )?NAME\)/;
const SIGNING_OFFICER = /^\s*Authori[sz]ed Signing Officer(?:\(s\))?/;
// The commercial Agency Relationships guide (RECA, the D-A version): "Your signature" under
// a line, the consumer's, beside "Date".
const YOUR_SIGNATURE = /^\s*Your signature\b/;
const BARE_SIGNER = /\b(Buyer|Seller|Signature|Authori[sz]ed Brokerage Representative)\b/gi;
const bareRole = (w) => (/^signature$/i.test(w) ? "CLIENT" : ROLE(w));
// "Seller(s) Initials" under a line (Saskatchewan's Seller's MLS Brokerage Contract page
// footers): both sellers' initials on that one line, side by side.
const INITIALS_UNDER = /\b(Seller|Buyer)\(s\) Initials\b/gi;
// BCREA page footers: "INITIALS" under a box split into a cell per signer, for whoever
// signs the form (SIGNER, settled in autoLayout). Only at the foot of the page: the same
// word under boxes higher up marks a choice — "RESIDENT OF CANADA" or "NON-RESIDENT",
// "Opt Out" — that only some signers initial, and a required block would force it.
const FOOTER_INITIALS = /^\s*INITIALS\s*$/;
// BCREA's Contract of Purchase and Sale and Subject Removal name the side: "BUYER'S INITIALS"
// and "SELLER'S INITIALS" at the foot, each under its own three cells.
const FOOTER_SIDE_INITIALS = /\b(BUYER|SELLER)['’]S INITIALS\b/g;
const FOOTER_Y = 100;
// Subject Removal's second section; its signing rows are a picture just above it.
const CONVEYANCER_HEADING = /^\s*B\.\s*APPOINTMENT OF CONVEYANCER\s*$/;
// BCREA: "DATE   DATE   DATE" under lines, each signer's date under their signature.
const DATE_ROW = /^(?:\s*DATE)+\s*$/i;
// BCFSA's Disclosure of Representation in Trading Services: "Initials (optional)   Date",
// once per consumer, under one line each. Optional on paper, placed anyway (Dan,
// 2026-10-29): deleting a block in Real Signature is one click, and a template without
// them is the way to skip them every time.
const INITIALS_DATE_ROW = /^(?:\s*(?:Initials \(optional\)|Date))+\s*$/;
// "(date)" under its blank (BCFSA forms: "____ (place) on ____ (date)"): the date of the
// signature below it.
const DATE_UNDER = /\(date\)/g;
// BCREA's Disclosure of Multiple Offers Presented: "(Seller's signature)" and "(Designated
// Agent's signature)" under their lines.
const PAREN_SIGNATURE = /\((Seller|Buyer|Designated Agent)['’]s signature\)/g; // lower case: Ontario's "(Date)" rows are PAREN_ROW's
// BCREA's Unconditional Release: "SIGNATURE OF" on one line, "SELLER(S): ____" on the next.
const ROLE_AFTER_SIGNATURE_OF = /^\s*(SELLER|BUYER)\(S\):\s*$/;
// Ontario (OREA) signing rows: "(Witness) (Buyer) (Seal) (Date)" under a dotted line, and the
// acknowledgement's "(Seller) (Date) (Buyer) (Date)". Only on a row with (Witness), (Seal)
// or (Date) — "(Buyer)" in a sentence is just a word.
const PAREN_ROW = /\((?:Witness|Seal|Date)\)/;
const PAREN_ROLE = /\((Buyer|Seller|Date)\)/g;
// "INITIALS OF BUYER(S): ( )" — one oval per side in OREA page footers, shared by that
// side's signers: Buyer 1 and Buyer 2 go side by side in it. The oval is drawn with curves,
// which pdftext.js doesn't keep, so its place is measured from the label (Form 100, 2024:
// starts 3pt after the colon, 60pt wide, centred 3pt above the baseline).
const INITIALS_OVAL = /\bINITIALS OF (BUYER|SELLER)\(S\):/g;
// Where the date goes: "Signed and dated at ____ m. on ____, 20__", "SIGNED AND DATED on
// ____", "Date ____, 20__".
// Saskatchewan: "SIGNED AND SEALED by the Buyer at ____ on the ____ day of ____, 20__" (the
// "at" is a place, not a time) and "Signed at ____ (on) mm ____ dd ____ yyyy ____".
// BCREA: "SIGNED, SEALED, & DELIVERED THIS ____ DAY OF ____ YR. ____".
// BCREA: "Confirmed and signed this ___ Day of ____ Year".
// SREC's Form 910: "Dated at ____ this ____ day of ____, 20__".
// AREA's amendments: a bare "DATED at ____ .m. on ____, 20__" (no "signed" before it, no
// "day of" after), which matched nothing and got no time or date (Dan, 2026-11-17).
const DATED = /\bsigned this(?![a-z]).*?day of(?![a-z])|^\s*Dated at\b.*?\bday of\b|^\s*Dated at\b.*?\bm\.\s*on(?![a-z])|\bsigned and dated\b.*?\bon(?![a-z])|\bsigned and sealed\b.*?\bday of\b|\bsigned, sealed,? (?:&|and) delivered\b.*?\bday of\b|^\s*Signed at\b.*?\bmm(?![a-ce-z])|^\s*Signed on\b|\bsigned in the presence of a witness, and dated\b.*?\bon(?![a-z])|^\s*Date\b/i;

// A form's title, in capitals near the top of page 1, can name a side the labels don't:
// "COMMERCIAL TENANT CUSTOMER DISCLOSURE ACKNOWLEDGMENT" (customer = the tenant), "CUSTOMER
// ACKNOWLEDGEMENT" (a customer, no side: nobody can say), "AGRICULTURAL EXCLUSIVE SELLER
// REPRESENTATION AGREEMENT" (its bare "Authorized Signing Officer(s)" lines are the seller's).
const TITLE_CUSTOMER = /\b(?:(BUYER|SELLER|TENANT|LANDLORD) )?CUSTOMER (?:DISCLOSURE |STATUS )?ACKNOWLEDG/;
const TITLE_REPRESENTS = /\bEXCLUSIVE (BUYER|SELLER|TENANT|LANDLORD) REPRESENTATION AGREEMENT\b/;
const SIDE = { BUYER: "BUYER", SELLER: "SELLER", TENANT: "BUYER", LANDLORD: "SELLER" };
// CREA's national forms sign on a bare "Signed: ____", and only the title says whose it is:
// the seller declining MLS® on the REALTOR® Cooperation Disclosure and Consent Form
// (CREA0024, found by an error report, 2026-11-04), the buyer on the Certificate and Consent
// of Purchaser (individual, or a corporation's representative).
const TITLE_SIGNER = [
  [/\bCooperation Disclosure and Consent\b/i, "SELLER"],
  [/\bCertificate and Consent of Purchaser\b/i, "BUYER"],
];
const BARE_SIGNED = /^\s*Signed:/i;
// A title that names another form to say what this one belongs to ("Schedule to the
// Exclusive Seller Representation Agreement", "attached to and forms part of …", "to be used
// with the Customer Acknowledgement") is about that form, not this one.
const NAMES_ANOTHER = /(?:\b(?:schedule|addendum|appendix|amendment|attached|attachment)\s+to|\bforms?\s+(?:a\s+)?part\s+of|\b(?:used?|read)\s+(?:together\s+)?with)(?:\s+(?:the|this|that|an?|its))?\s*$/i;

/** The form's own title: the largest type in the top quarter of page 1, its lines joined.
 *  AREA prints the agreement a schedule belongs to largest and the schedule's own name under
 *  it, smaller ("EXCLUSIVE SELLER REPRESENTATION AGREEMENT" over "TENANCY SCHEDULE"), and the
 *  agreement's side is the schedule's too. Smaller lines up there can name other forms — a
 *  header, a "use with" note — and only the title says whose form it is. */
function titleOf(p) {
  const top = toLines(p.items || []).filter((l) => l.y > p.height * 0.75 && l.text.trim());
  const size = Math.max(0, ...top.map((l) => l.size));
  return top.filter((l) => l.size >= size - 0.5).map((l) => l.text.replace(/\s+/g, " ").trim()).join(" ");
}

/** The first match of re in the title that isn't a mention of another form. */
function ownMatch(re, title) {
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
  for (const m of title.matchAll(g)) if (!NAMES_ANOTHER.test(title.slice(0, m.index))) return m;
  return null;
}

/** What a form's title says about its signers: {customer: undefined (not a customer form) |
 *  "BUYER" | "SELLER" | null (a customer form naming no side), party: "BUYER" | "SELLER" | null,
 *  signer: whose a bare "Signed:" line is, "BUYER" | "SELLER" | null}. */
export function formSides(pages) {
  const p = (pages || [])[0];
  if (!p) return { party: null };
  const title = titleOf(p);
  const c = ownMatch(TITLE_CUSTOMER, title), r = ownMatch(TITLE_REPRESENTS, title);
  const signer = TITLE_SIGNER.find(([re]) => ownMatch(re, title))?.[1] ?? null;
  return { ...(c ? { customer: c[1] ? SIDE[c[1]] : null } : {}), party: r ? SIDE[r[1]] : null, signer };
}

/** The blocks one page's labels point to: [{type, role, x, y (bottom), w, h, order}]. */
export function pageBlocks(page, { lease = false, sides = { party: null }, officers = false, customerSide = null } = {}) {
  const lines = toLines(page.items || []).map((l) => (lease ? asSale(l) : l));
  // Dotted or underscored lines typed as text are signing lines too (OREA prints its lines
  // as rows of dots; CREA's certificates as dots with spaces between, ". . . .").
  const typed = lines.flatMap((l) => [...l.text.matchAll(/[._]{12,}|(?:\. ){8,}\.?/g)]
    .map((m) => ({ x1: xAt(l, m.index), x2: xAt(l, m.index + m[0].length), y: l.y })));
  const rules = [...rulesOf(page.shapes), ...typed];
  const boxes = boxesOf(page.shapes);
  const out = [];
  // A signature or date box stops short of text just above it — the row above's labels, a
  // heading — rather than covering it (Saskatchewan's Agency Disclosure: two signing rows
  // 27pt apart; Alberta's purchase contract, printed text close over the lines). Never
  // shorter than 12pt. Only text over the box itself counts, letter by letter: a row's
  // words spread across the page.
  const roomAbove = (x, w, bottom, h) => {
    let top = bottom + h;
    for (const l of lines) {
      const under = l.y - 0.25 * l.size; // the bottom of its letters, descenders included
      if (l.y <= bottom + 2 || under >= top) continue;
      if ([...l.text].some((ch, i) => ch !== " " && ch !== "_" && xAt(l, i) >= x - 2 && xAt(l, i) <= x + w)) top = under;
    }
    return Math.max(12, top - bottom - 1);
  };
  // AREA's purchase contracts end with "INFORMATION — The following is for information
  // purposes and has no effect on the contract's terms: REJECTION, I/we do not accept this
  // offer". Signing there declines the offer, so nothing goes in it, down to CONVEYANCING
  // INFORMATION, the heading that follows it, or the page's end. The residential forms'
  // "Seller: ___" lines matched nothing anyway; the commercial one's "Signature of Seller or
  // Authorized Signatory" got the seller's signature and a date under REJECTION (Dan,
  // 2026-10-31). Not "any line in capitals": a company's name typed in capitals between
  // the two signature lines ended the section early, and the second line still got one.
  let declining = false;
  const add = (spec, role, x, bottom, extra = {}) => {
    if (declining) return;
    // On a customer form the client lines are the customer's: the side its title names, or
    // nobody's. Off one, a "Customer" line belongs to nobody.
    // (A date's role is null until it's paired with its signature: those pass through.)
    // With no side named, the customers' lines are gone, so the one "SIGNED AND DATED" line
    // over them all pairs with the Brokerage Representative's line under them (assignSlots):
    // the agent's date, as on the Fee Disclosure, where it's the only line. It used to go
    // with the customers' lines, and the agent's signature had no date (Dan, 2026-11-09).
    if (role === "CUSTOMER" || (role === "CLIENT" && "customer" in sides)) {
      // No side named, but the draft's signers are all on one side (Auto place on Prepare,
      // after Edit details): the customer lines are theirs (Dan's test J7, 2026-12-07).
      role = sides.customer ?? customerSide ?? null;
      // Left for the agent, and counted so the panel can say so (Dan, 2026-11-03).
      if (!role) { if (extra.sig) out.left = (out.left || 0) + 1; return; }
    }
    const h = extra.h ?? spec.h;
    const fit = spec !== INI ? roomAbove(x, extra.w ?? spec.w, bottom, h) : h; // initials are sized already
    out.push({ spec, role, x, y: bottom, ...extra, ...(fit < h ? { h: fit } : {}) });
  };

  let party = sides.party;
  let bare = null; // the last "Signed:" signature, for the "Date:" under it
  for (const line of lines) {
    const words = line.text.trim();
    if (/^REJECTION$/.test(words) || /has no effect on the contract['’]s terms/i.test(words)) declining = true;
    else if (declining && /^CONVEYANCING\b/.test(words)) declining = false;
    const heading = PARTY_HEADING.exec(line.text);
    if (heading) party = heading[1];
    // A company client signs by its officer, on the "Per:" lines: their "Seller/Buyer" lines
    // stay blank, and Per lines with no party heading over them are the client's
    // (officers: autoLayout).
    for (const [re, role] of [[CLIENT_ROW, officers ? null : "CLIENT"], [YOUR_SIGNATURE, "CLIENT"], [SIGNING_OFFICER, party ?? (officers ? "CLIENT" : null)]]) {
      const m = re.exec(line.text);
      if (!m || !role) continue;
      const x = xAt(line, m.index), xEnd = xAt(line, m.index + m[0].length);
      const r = ruleAbove(rules, x, xEnd, line.y, line.size);
      if (!r) continue;
      add(SIG, role, r.x1 + 2, r.y + 1, { sig: true });
      const sig = out.at(-1);
      // The guide's "Date" under its own line on the same row is that signer's.
      const d = re === YOUR_SIGNATURE && /\bDate\b/.exec(line.text.slice(m[0].length));
      if (d) {
        const dx = xAt(line, m[0].length + d.index), dr = ruleAbove(rules, dx, dx + 20, line.y, line.size);
        if (dr) add(DATE, role, dr.x1 + 2, dr.y + 1, { date: true, pair: sig });
      }
    }
    const signed = sides.signer && BARE_SIGNED.exec(line.text);
    if (signed) {
      const r = ruleRight(rules, xAt(line, signed[0].length), line.y);
      if (r) { add(SIG, sides.signer, r.x1 + 2, r.y + 1, { sig: true }); bare = out.at(-1); }
    }
    // Signature labels under a line.
    for (const m of line.text.matchAll(SIGNATURE_LABEL)) {
      const role = ROLE(m[1] || m[2]);
      if (!role) continue;
      const x = xAt(line, m.index), xEnd = xAt(line, m.index + m[0].length);
      // The line can also run on from the label: "Consumer Signature ________" (RECA's
      // Consumer Relationships Guide).
      const r = ruleRight(rules, xEnd, line.y) || ruleAbove(rules, x, xEnd, line.y, line.size);
      // "person/persons to whom disclosure has been made" (BCFSA's Disclosure of
      // Remuneration) is one line for every client: two side by side when it's long enough,
      // narrower than usual if need be, and the second comes off with one client, as with
      // any spare slot. Before, only Signer 1 got a block on it (Dan's test, 2026-10-30).
      if (r && /persons/i.test(m[1] || "")) {
        const w = Math.min(SIG.w, (r.x2 - r.x1 - 8) / 2);
        if (w >= 100) {
          [0, 1].forEach((k) => add(SIG, role, r.x1 + 2 + k * (w + 4), r.y + 1, { sig: true, index: k, w }));
          continue;
        }
      }
      add(SIG, role, r ? r.x1 + 2 : x, r ? r.y + 1 : line.y + line.size + 2, { sig: true });
    }
    if (POSSESSIVE_ROW.test(line.text)) {
      for (const m of line.text.matchAll(POSSESSIVE)) {
        const x = xAt(line, m.index), xEnd = xAt(line, m.index + m[0].length);
        // Form 910 draws its lines to the right of the label ("Buyer's Signature ______"), 3.7pt
        // under the words: further down than ruleRight allows, so up to 5pt below, here only.
        const r = ruleRight(rules, xEnd, line.y)
          || rules.find((u) => u.y <= line.y && line.y - u.y <= 5 && u.x1 >= xEnd - 4 && u.x1 <= xEnd + 30)
          || ruleAbove(rules, x, xEnd, line.y, line.size);
        if (r) add(SIG, ROLE(m[1]), r.x1 + 2, r.y + 1, { sig: true });
      }
    }
    const ini = CLIENT_INITIAL_HERE.exec(line.text);
    if (ini) {
      const at = ini.index + ini[0].length - ini[1].length;
      const x = xAt(line, at), xEnd = xAt(line, at + ini[1].length);
      add(INI, "CLIENT", x + Math.max(0, (xEnd - x - INI.w) / 2), line.y - 1, { index: 0 });
    }
    const under = SIGNATURE_UNDER.exec(line.text);
    if (under) {
      const i = line.text.search(/\S/);
      const x = xAt(line, i), xEnd = line.x1;
      const r = ruleAbove(rules, x, xEnd, line.y, line.size);
      if (r) add(SIG, ROLE(under[1] || under[2]), r.x1 + 2, r.y + 1, { sig: true });
    }
    for (const m of line.text.matchAll(SIGNATURE_CAPS)) {
      const x = xAt(line, m.index), xEnd = xAt(line, m.index + m[0].length);
      const r = ruleRight(rules, xEnd, line.y) || ruleAbove(rules, x, xEnd, line.y, line.size);
      if (r) add(SIG, ROLE(m[1]), r.x1 + 2, r.y + 1, { sig: true });
    }
    // Bare role names under lines.
    if (BARE_ROLES.test(line.text)) {
      for (const m of line.text.matchAll(BARE_SIGNER)) {
        // A name on its own under its line, not part of a label: Alberta's "Buyer Signature
        // Witness Signature" is two labels (SIGNATURE_LABEL has the first, the witness has
        // no role), Saskatchewan's "Witness          Signature" two names a column apart.
        if (!standsAlone(line, m.index, m.index + m[0].length)) continue;
        const x = xAt(line, m.index), xEnd = xAt(line, m.index + m[0].length);
        const r = ruleAbove(rules, x, xEnd, line.y, line.size);
        if (!r) continue; // a name with no line over it is a heading, not a signing line
        add(SIG, bareRole(m[1]), r.x1 + 2, r.y + 1, { sig: true });
      }
    }
    // Ontario rows: a signature on the dotted line over each (Buyer) / (Seller), and the
    // date over the (Date) after it, for that same signer.
    if (PAREN_ROW.test(line.text)) {
      let last = null;
      for (const m of line.text.matchAll(PAREN_ROLE)) {
        const x = xAt(line, m.index), xEnd = xAt(line, m.index + m[0].length);
        const r = ruleAbove(rules, x, xEnd, line.y, line.size);
        const bottom = r ? r.y + 1 : line.y + line.size + 1;
        if (m[1] === "Date") {
          if (last) add(DATE, null, x, bottom, { date: true, pair: last });
          continue;
        }
        add(SIG, ROLE(m[1]), x, bottom, { sig: true, paren: true });
        last = out.at(-1);
      }
    }
    for (const m of line.text.matchAll(INITIALS_OVAL)) {
      const x = xAt(line, m.index + m[0].length) + 4;
      [0, 1].forEach((n) => add(INI, ROLE(m[1]), x + n * 29, line.y - 4, { index: n, w: 27, h: 15 }));
    }
    // Initials on underscore runs.
    for (const m of line.text.matchAll(INITIALS_RUNS)) {
      const role = ROLE(m[1]);
      const runsAt = m.index + m[0].length - m[2].length;
      // One run per signer, in order: the first is Seller 1, the second Seller 2.
      [...m[2].matchAll(/_{4,}/g)].forEach((u, n) => {
        const x = xAt(line, runsAt + u.index), xEnd = xAt(line, runsAt + u.index + u[0].length);
        add(INI, role, x + Math.max(0, (xEnd - x - INI.w) / 2), line.y - 1, { index: n });
      });
    }
    for (const m of line.text.matchAll(INITIALS_UNDER)) {
      const x = xAt(line, m.index), xEnd = xAt(line, m.index + m[0].length);
      const r = ruleAbove(rules, x, xEnd, line.y, line.size);
      if (!r) continue;
      // Two signers on one line: halves of it, narrower than usual if it's short.
      const w = Math.min(INI.w, (r.x2 - r.x1 - 6) / 2);
      [0, 1].forEach((n) => add(INI, ROLE(m[1]), r.x1 + 2 + n * (w + 2), r.y - 1, { index: n, w, h: Math.min(INI.h, 16) }));
    }
    if (line.y < FOOTER_Y) {
      for (const m of line.text.matchAll(FOOTER_SIDE_INITIALS)) {
        const x = xAt(line, m.index), xEnd = xAt(line, m.index + m[0].length);
        let cells = boxes.filter((b) => b.y1 >= line.y && b.y1 - line.y <= 20 && b.x2 >= x - 30 && b.x1 <= xEnd + 30)
          .sort((a, b) => a.x1 - b.x1);
        if (!cells.length) {
          // Drawn as one picture of three boxes (Subject Removal): its three thirds.
          const pic = (page.shapes || []).find((s) => s.image && s.y1 >= line.y && s.y1 - line.y <= 25
            && s.x2 >= x - 30 && s.x1 <= xEnd + 30 && s.x2 - s.x1 >= 60 && s.x2 - s.x1 <= 200 && s.y2 - s.y1 <= 60);
          if (pic) {
            // The picture has uneven blank margins, but its boxes sit centred over the label
            // and fill about 3.6 box-widths of it, and its middle two-thirds in height.
            const w = (pic.x2 - pic.x1) / 3.6, mid = (x + xEnd) / 2, h = pic.y2 - pic.y1;
            cells = [0, 1, 2].map((k) => ({ x1: mid + (k - 1.5) * w + 2, x2: mid + (k - 0.5) * w - 2, y1: pic.y1 + h * 0.17, y2: pic.y1 + h * 0.83 }));
          }
        }
        cells.forEach((b, n) => add(INI, ROLE(m[1]), b.x1 + 1, b.y1 + 1, { index: n, w: b.x2 - b.x1 - 2, h: b.y2 - b.y1 - 2 }));
      }
    }
    if (CONVEYANCER_HEADING.test(line.text)) {
      // Subject Removal's signing rows (BC, Greater Vancouver's form) are one picture just
      // above this heading: three BUYER lines over three SELLER lines, each with a SEAL
      // badge at its end, and WITNESS lines left alone. No words to read, so the lines are
      // found by where they sit in the picture (measured on the August 2024 form; Dan,
      // 2026-10-29). A picture of another size or place is left alone.
      const pic = (page.shapes || []).find((s) => s.image && s.y1 > line.y && s.y1 - line.y <= 80
        && s.x2 - s.x1 >= 400 && s.y2 - s.y1 >= 100 && s.y2 - s.y1 <= 220);
      if (pic) {
        const W = pic.x2 - pic.x1, H = pic.y2 - pic.y1;
        for (const [role, fy] of [["BUYER", 0.869], ["SELLER", 0.379]]) {
          for (const fx of [0.025, 0.355, 0.684]) {
            add(SIG, role, pic.x1 + fx * W + 2, pic.y1 + fy * H + 1, { sig: true, w: Math.min(SIG.w, 0.25 * W), h: Math.min(SIG.h, 0.14 * H) });
          }
        }
      }
    }
    for (const m of line.text.matchAll(PAREN_SIGNATURE)) {
      const x = xAt(line, m.index), xEnd = xAt(line, m.index + m[0].length);
      const r = ruleAbove(rules, x, xEnd, line.y, line.size);
      if (r) add(SIG, ROLE(m[1]), r.x1 + 2, r.y + 1, { sig: true });
    }
    if (FOOTER_INITIALS.test(line.text) && line.y < FOOTER_Y) {
      const x = xAt(line, line.text.search(/\S/)), xEnd = line.x1;
      const cells = boxes.filter((b) => b.y1 >= line.y && b.y1 - line.y <= 20 && b.x2 >= x - 60 && b.x1 <= xEnd + 60)
        .sort((a, b) => a.x1 - b.x1);
      cells.forEach((b, n) => add(INI, "SIGNER", b.x1 + 1, b.y1 + 1, { index: n, w: b.x2 - b.x1 - 2, h: b.y2 - b.y1 - 2 }));
    }
    for (const m of line.text.matchAll(DATE_UNDER)) {
      const x = xAt(line, m.index), xEnd = xAt(line, m.index + m[0].length);
      const r = ruleAbove(rules, x, xEnd, line.y, line.size);
      if (r) add(DATE, null, r.x1 + 2, r.y - 1, { date: true });
    }
    const split = ROLE_AFTER_SIGNATURE_OF.exec(line.text);
    const prev = split && lines.find((l) => l.y > line.y && l.y - line.y <= 2.2 * line.size && /SIGNATURE OF\s*$/.test(l.text));
    if (prev) {
      // Its line runs on to the right, a little under the baseline; one long line for all the
      // sellers, so two side by side (one comes off with one seller, as with any spare slot).
      const xEnd = line.x1;
      const r = rules.find((q) => line.y - q.y >= -3 && line.y - q.y <= 8 && q.x1 >= xEnd - 4 && q.x1 <= xEnd + 40);
      if (r) {
        const n = r.x2 - r.x1 >= 2 * SIG.w + 6 ? 2 : 1;
        for (let k = 0; k < n; k++) add(SIG, ROLE(split[1]), r.x1 + 2 + k * (SIG.w + 4), r.y + 1, { sig: true, index: k });
      }
    }
    if (INITIALS_DATE_ROW.test(line.text) && /Initials/.test(line.text)) {
      let last = null;
      for (const m of line.text.matchAll(/Initials \(optional\)|Date/g)) {
        const x = xAt(line, m.index), xEnd = xAt(line, m.index + m[0].length);
        const r = ruleAbove(rules, x, xEnd, line.y, line.size);
        if (!r) continue;
        if (m[0] === "Date") { if (last) add(DATE, null, x, r.y + 1, { date: true, pair: last }); continue; }
        add(INI, "CLIENT", x, r.y + 1);
        last = out.at(-1);
      }
    }
    if (DATE_ROW.test(line.text)) {
      for (const m of line.text.matchAll(/\bDATE\b/gi)) {
        if (!standsAlone(line, m.index, m.index + m[0].length)) continue;
        const x = xAt(line, m.index), xEnd = xAt(line, m.index + m[0].length);
        const r = ruleAbove(rules, x, xEnd, line.y, line.size);
        if (r) add(DATE, null, r.x1 + 2, r.y + 1, { date: true, under: true });
      }
    }
    // Initials in a drawn box to the label's left.
    for (const m of line.text.matchAll(INITIALS_BOX)) {
      const role = ROLE(m[1]);
      const x = xAt(line, m.index);
      const box = boxes.find((b) => b.x2 <= x + 2 && b.x2 >= x - 14 && b.y1 <= line.y + 4 && b.y2 >= line.y);
      if (box) add(INI, role, box.x1 + 1, box.y1 + 1, { w: box.x2 - box.x1 - 2, h: box.y2 - box.y1 - 2 });
    }
    // Dates: on the underscores after "on" / "Date", else just after the word.
    const d = DATED.exec(line.text);
    const run = d && /_{4,}|(?:\. ){4,}/.exec(line.text.slice(d.index + d[0].length));
    // "Date" alone starts a heading too ("Date and Buyer's Signature"); only with a blank.
    if (d && (run || !/^\s*Date$/i.test(d[0]) || /^\s*Date\s*,\s*20/i.test(line.text))) {
      const after = d.index + d[0].length;
      // A drawn line right after the word, when there's no typed one (Saskatchewan's Agency
      // Disclosure: "mm" then a line).
      // Its "mm" can come out glued to the rest ("mmddyyyy"), which puts the end of "mm" in
      // the wrong place: look from where "mm" starts instead.
      const drawn = !run && ruleRight(rules, xAt(line, /mm$/i.test(d[0]) ? after - 2 : after), line.y);
      const x = run ? xAt(line, after + run.index) + 2 : drawn ? drawn.x1 + 2 : xAt(line, after) + 6;
      // A blank of its own for the time ("Signed and dated at ____ .m. on ____", AREA and
      // MREA): time on that one, date-only on the other. Otherwise one Date & Time block
      // carries both (Dan, 2026-10-29). "dated at" (MREA draws its blanks, so there are no
      // underscores to go by), or "at", a typed blank, then ". m.": AREA's Commercial Offer
      // to Lease Addendum says "SIGNED in the presence of a witness, and DATED at ____ ___. m.
      // on" and got one block when only "signed and dated at" counted (Dan, 2026-10-31).
      // SREC's Form 910 says "Dated at ____ this ____ day of": there the "at" is a place, as on
      // Saskatchewan's "SIGNED AND SEALED … at", and one Date block goes after "day of".
      const at = !/\bthis\b.*\bday of\b/i.test(line.text) && /\bdated\s+at\b|\bat(?=\s*_{3,}[\s_]*\.?\s*m\.)/i.exec(line.text);
      if (at) {
        const atEnd = at.index + at[0].length;
        const tRun = /^\s*_{3,}/.exec(line.text.slice(atEnd));
        const tx = tRun ? xAt(line, atEnd + tRun[0].indexOf("_")) + 1 : xAt(line, atEnd) + 4;
        add(TIME, null, tx, line.y - 1, { date: true });
        add(DATE_ONLY, null, x, line.y - 1, { date: true });
      } else {
        // "Date:" under a bare "Signed:" (CREA) is that signer's: there's no line below it
        // to pair it with, the way other forms' dates go.
        const pair = bare && bare.y > line.y && bare.y - line.y < 80 ? { pair: bare } : {};
        add(DATE, null, x, line.y - 1, { date: true, ...pair });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- names under the lines

const CLIENT_ROLES = ["BUYER", "SELLER", "CLIENT"];

/** The words printed just under a client's signature line and within its length: the name
 *  WEBForms fills in under "Signature of Buyer" (MREA prints "Signature of Buyer" and the
 *  buyer's name below it). Sets b.below on each such block; nothing found leaves it unset. */
function readNamesUnder(page, blocks) {
  const lines = toLines(page.items || []);
  const typed = lines.flatMap((l) => [...l.text.matchAll(/[._]{12,}|(?:\. ){8,}\.?/g)]
    .map((m) => ({ x1: xAt(l, m.index), x2: xAt(l, m.index + m[0].length), y: l.y })));
  const rules = [...rulesOf(page.shapes), ...typed];
  for (const b of blocks) {
    if (!b.sig || !CLIENT_ROLES.includes(b.role)) continue;
    // The line the block was put on (add: x = rule.x1 + 2, bottom = rule.y + 1).
    const r = rules.find((q) => Math.abs(q.x1 + 2 - b.x) < 1.5 && Math.abs(q.y + 1 - b.y) < 1.5);
    const x1 = r ? r.x1 : b.x, x2 = r ? r.x2 : b.x + (b.w ?? b.spec.w);
    const words = lines
      .filter((l) => l.y < b.y - 2 && l.y > b.y - 30)
      .map((l) => [...l.text].filter((ch, i) => xAt(l, i) >= x1 - 6 && xAt(l, i) <= x2 + 6).join(""))
      .map((t) => t.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
    if (words) b.below = words; // one line of print per line of text
  }
}

const nameTokens = (s) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .split(/[^a-z0-9]+/).filter(Boolean);

/** Whether text printed under a line names this signer: every word of their name is there,
 *  initials aside ("Jordan A Sample" in reZEN is "Jordan Sample" on the form). A name with
 *  nothing but initials names nobody. */
function namesSigner(have, name) {
  const want = nameTokens(name).filter((t) => t.length > 1);
  return want.length > 0 && want.every((t) => have.has(t));
}

// Words that make a line under a signing line a label or a sentence, not somebody's name.
const NOT_NAME = new Set(("signature signatures signed sign dated date at on of the and or to by for in is as " +
  "buyer buyers seller sellers purchaser purchasers vendor vendors landlord landlords tenant tenants client clients " +
  "customer customers consumer authorized authorised signing officer officers signatory print printed name names " +
  "witness witnesses per corporate corporation entity notice initials brokerage representative licensee agent your " +
  "my our his her their this that am pm mdt mst requested address service").split(" "));

/** A line of print that reads as a person's or company's name: two to six words, letters
 *  only (initials, hyphens and apostrophes too), none of them a label's or a sentence's. */
export function looksLikeName(text) {
  const words = String(text ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length < 2 || words.length > 6) return false;
  if (!words.every((w) => /^[A-Za-z\u00C0-\u024F][A-Za-z\u00C0-\u024F'’.,&-]*$/.test(w))) return false;
  if (words.some((w) => NOT_NAME.has(w.toLowerCase().replace(/['’]s$|[^a-z\u00e0-\u024f]/g, "")))) return false;
  return words.filter((w) => w.replace(/[^A-Za-z\u00C0-\u024F]/g, "").length >= 2).length >= 2;
}

/** Client signature lines with a name printed under them that isn't one of that side's
 *  signers: placed all the same (in order), but the panel says to check them (Dan,
 *  2026-12-10). Not for a company client: its officer's name is printed under its Per:
 *  lines, and never matches the company's. → a count. */
export function strangerLines(layout, below, signees, { company = false, side: picked = null } = {}) {
  if (!layout || !below || company) return 0;
  const sides = ["BUYER", "SELLER"].filter((s) => (signees || []).some((p) => p.signeeType === s));
  let n = 0;
  for (const f of layout.fieldDefinitions) {
    if (f.type !== SIG.type || !CLIENT_ROLES.includes(f.signeeType) || !below[f.index]) continue;
    // A "Client" line is the one signing side's, or the side the agent picked; with both
    // sides and no pick, anyone signing on either side can be the name under it.
    const side = f.signeeType !== "CLIENT" ? f.signeeType : picked || (sides.length === 1 ? sides[0] : null);
    const people = (signees || []).filter((p) => (side ? p.signeeType === side : sides.includes(p.signeeType)));
    const have = new Set(nameTokens(below[f.index]));
    const named = people.some((p) => namesSigner(have, p.name));
    if (!named && below[f.index].split("\n").some(looksLikeName)) n++;
  }
  return n;
}

/** below (fieldIndex → text) for another layout made from this one: dropUnusedSlots,
 *  forClients and forAgent drop and renumber blocks, so the text follows each block by
 *  where it sits, and a block they took off has none. */
export function belowFor(layout, below, from) {
  if (!layout || !below || !from) return null;
  const at = (f) => `${f.type}|${f.fieldLocations?.[0]?.pageNum}|${f.fieldLocations?.[0]?.position?.join(",")}`;
  const byPlace = new Map(from.fieldDefinitions.filter((f) => below[f.index]).map((f) => [at(f), below[f.index]]));
  const out = {};
  for (const f of layout.fieldDefinitions) if (byPlace.has(at(f))) out[f.index] = byPlace.get(at(f));
  return out;
}

/** The panel's sentence for strangerLines, or "". */
export function strangerNote(n) {
  if (!n) return "";
  return n === 1
    ? "1 signature line has a name under it that isn't one of the signers. Check whose it is on Prepare."
    : `${n} signature lines have names under them that aren't among the signers. Check whose they are on Prepare.`;
}

/** Placed blocks go to a side's signers in reading order: the first line is Buyer 1, the
 *  deal's first buyer. When the agent typed the buyers in a different order on the form, the
 *  second buyer got the line printed with the first buyer's name (an agent's Manitoba
 *  form, 2026-12-10). So when the names printed under a side's lines each name one of its
 *  signers, a different one on each, those lines go to them, and the side's initials and
 *  dates move with them: the form's Buyer 1 is whoever its first line names.
 *
 *  Never guessed: a line naming nobody keeps a place in order among the signers not named
 *  elsewhere, and two lines naming the same person, or one naming two, change nothing.
 *  layout: autoLayout's; below: its {fieldIndex: text}; signees: [{signeeType,
 *  signeeIndex, name}] (signeesFromDeal, or a draft's defaults.signees). → a layout. */
export function byPrintedNames(layout, below, signees) {
  if (!layout || !below || !signees?.length) return layout;
  const sides = ["BUYER", "SELLER"].filter((s) => signees.some((p) => p.signeeType === s));
  let fields = layout.fieldDefinitions;
  let moved = false;
  for (const role of CLIENT_ROLES) {
    // A "Client" line is whichever side signs (forClients): only when one side does.
    const side = role === "CLIENT" ? (sides.length === 1 ? sides[0] : null) : role;
    if (!side) continue;
    const people = signees.filter((p) => p.signeeType === side && nameTokens(p.name).some((t) => t.length > 1));
    if (people.length < 2) continue;
    const pairs = new Map(); // line's slot → signer's slot
    let clash = false;
    for (const f of fields) {
      if (f.signeeType !== role || f.type !== SIG.type || !below[f.index]) continue;
      const have = new Set(nameTokens(below[f.index]));
      const who = people.filter((p) => namesSigner(have, p.name));
      if (who.length !== 1) { if (who.length > 1) clash = true; continue; }
      const to = who[0].signeeIndex;
      if (pairs.has(f.signeeIndex) && pairs.get(f.signeeIndex) !== to) clash = true;
      pairs.set(f.signeeIndex, to);
    }
    const targets = [...pairs.values()];
    if (clash || !pairs.size || new Set(targets).size !== targets.length) continue;
    if ([...pairs].every(([a, b]) => a === b)) continue;
    // Lines naming nobody take the signers not named, in order.
    const slots = [...new Set(fields.filter((f) => f.signeeType === role).map((f) => f.signeeIndex))].sort((a, b) => a - b);
    const free = [...new Set([...slots, ...people.map((p) => p.signeeIndex)])].sort((a, b) => a - b).filter((k) => !targets.includes(k));
    const map = new Map(pairs);
    for (const k of slots) if (!map.has(k)) map.set(k, free.shift() ?? k);
    fields = fields.map((f) => (f.signeeType === role ? { ...f, signeeIndex: map.get(f.signeeIndex) } : f));
    moved = true;
  }
  if (!moved) return layout;
  const most = {};
  for (const f of fields) most[f.signeeType] = Math.max(most[f.signeeType] || 0, f.signeeIndex + 1);
  return {
    ...layout,
    fieldDefinitions: fields,
    signeeConfigs: Object.entries(most).map(([signeeType, maxNum]) => ({ signeeType, minNum: 0, maxNum })),
  };
}

// ---------------------------------------------------------------- slots and the layout

/** Number each role's signature lines and initials per page in reading order (top to
 *  bottom, left to right), and give each date the signer whose line is next below it. */
export function assignSlots(blocks) {
  const sorted = [...blocks].sort((a, b) => b.y - a.y || a.x - b.x);
  const seen = {};
  const lastY = {};
  for (const b of sorted) {
    if (b.date || b.index !== undefined) continue;
    const k = `${b.spec.type}|${b.role}`;
    // Ontario's rows come in groups on one page (the offer's, then the acknowledgement's):
    // a gap starts the numbering again, so each group is Seller 1, Seller 2.
    if (b.paren && lastY[k] !== undefined && lastY[k] - b.y > 45) seen[k] = -1;
    b.index = seen[k] = (seen[k] ?? -1) + 1;
    lastY[k] = b.y;
  }
  for (const d of sorted.filter((b) => b.date)) {
    if (d.pair) { d.role = d.pair.role; d.index = d.pair.index; continue; }
    if (d.under) {
      // The signature in the same column just above (BCREA's DATE rows).
      const sig = sorted.filter((s) => s.sig && s.y > d.y && s.y - d.y < 60).sort((a, b) => Math.abs(a.x - d.x) - Math.abs(b.x - d.x))[0];
      if (sig && Math.abs(sig.x - d.x) < 40) { d.role = sig.role; d.index = sig.index; }
      continue;
    }
    // The nearest row of signature lines below; in it, the leftmost (Seller before Buyer on
    // a form both sign) — a row's lines can sit a point or two apart.
    // Within 90pt; failing that 180 (BCREA's listing contract puts the residency boxes
    // between its date and the sellers' lines).
    // A line on the date's own row counts as below it: MREA's Listing Contract has "SIGNED
    // THIS ___ DAY OF" beside Seller 1's line, and skipping that row gave the date to
    // Seller 2, who isn't always there.
    let below = sorted.filter((s) => s.sig && s.y < d.y + 6 && d.y - s.y < 90);
    if (!below.length) below = sorted.filter((s) => s.sig && s.y < d.y + 6 && d.y - s.y < 180);
    const top = Math.max(...below.map((s) => s.y));
    const sig = below.filter((s) => top - s.y < 6).sort((a, b) => a.x - b.x)[0];
    // Never past another date line: that one is the nearer signer's, so this one belongs to
    // a line in between that gets no block (AREA's Agreement to Represent Both Seller and
    // Buyer Addendum dates the Brokerage's lines first, and the Seller got that date too,
    // 2026-11-18). Its own time and date share its row, so only a date 6pt or more lower counts.
    const between = sig && sorted.some((o) => o.date && !o.pair && !o.under && o.y < d.y - 6 && o.y > sig.y + 3);
    if (sig && !between) { d.role = sig.role; d.index = sig.index; d.shared = true; }
  }
  // One date blank for a side with several signers is Signer 1's (Dan, 2026-10-30): Buyer 1
  // and Seller 1 are always there, Buyer 2 and Seller 2 not. A side with a date per signer
  // (one above each signing row) keeps them as they are.
  const shared = sorted.filter((b) => b.shared);
  for (const role of new Set(shared.map((b) => b.role))) {
    const dates = shared.filter((b) => b.role === role);
    if (dates.length === 1) dates[0].index = 0;
  }
  return sorted.filter((b) => b.role && b.index !== undefined);
}

/** A form's pages (readPdfText) → {layout, found} for layout.js, or {layout: null} when no
 *  label was recognised. AGENT is a placeholder for "the agent, whichever side": resolve it
 *  with forAgent() before applying.
 *  company: every client who signs is a company (companyClients). */
export function autoLayout(pages, { company = false, customerSide = null, agentSigns = true } = {}) {
  const fieldDefinitions = [];
  const documentFieldValidations = [];
  const most = {};
  const found = {};
  const lease = isLease(pages);
  const sides = formSides(pages);
  // A company signs by its officer, on the "Per: ____ / Authorized Signing Officer(s)" lines
  // (AREA's Commercial Purchase Contract notices: Dan, 2026-11-03), and then the
  // "Seller/Buyer" lines above them stay blank. Only on a form that has Per lines: a form
  // without them still has the company's officer sign the Seller/Buyer line.
  const officers = company && pages.some((page) => toLines(page.items || []).some((l) => SIGNING_OFFICER.test(l.text)));
  let raw = pages.map((page) => pageBlocks(page, { lease, sides, officers, customerSide }));
  // Per lines whose drawn line can't be found would leave the company with no signature at
  // all: then its officer signs the Seller/Buyer lines, as before.
  const clientSigs = (r) => r.flat().some((b) => b.sig && ["CLIENT", "BUYER", "SELLER"].includes(b.role));
  if (officers && !clientSigs(raw)) raw = pages.map((page) => pageBlocks(page, { lease, sides }));
  // Customer lines no side could be given to (pageBlocks): for the panel's note.
  const left = { customer: raw.reduce((n, b) => n + (b.left || 0), 0) };
  const perPage = raw.map(assignSlots);
  pages.forEach((page, i) => readNamesUnder(page, perPage[i]));
  const below = {}; // fieldIndex → the words printed under that signature line (byPrintedNames)
  // "SIGNER" (BCREA footer initials): whoever signs this form, when its signature lines all
  // belong to one side (or the client); otherwise nobody can say, and they come off.
  const signers = new Set(perPage.flat().filter((b) => b.sig && ["BUYER", "SELLER", "CLIENT"].includes(b.role)).map((b) => b.role));
  const signer = signers.size === 1 ? [...signers][0] : null;
  pages.forEach((page, i) => {
    for (const b of perPage[i].map((x) => (x.role === "SIGNER" ? { ...x, role: signer } : x)).filter((x) => x.role)) {
      const w = b.w ?? b.spec.w, h = b.h ?? b.spec.h;
      if (b.y < 0 || b.y + h > page.height + 1 || b.x < 0 || b.x + w > page.width + 1) continue;
      const index = fieldDefinitions.length;
      fieldDefinitions.push({
        index,
        type: b.spec.type,
        signeeType: b.role,
        signeeIndex: b.index,
        formatting: { fontSize: b.spec.fontSize, rotationAngle: 0 },
        fieldLocations: [{ position: [round(b.x), round(b.y), round(b.x + w), round(b.y + h)], pageNum: i + 1 }],
        displayName: `${b.spec.label} ${index + 1}`,
        defaultValue: null,
        readonly: false,
      });
      // Every block is required, dates and times too: Real Signature stamps a date or time
      // only when the signer clicks it, and an optional one left alone stays blank on the
      // signed copy (Dan's test packet, 2026-10-29). Required, the signer can't finish
      // without it — as with the agents' imported templates.
      documentFieldValidations.push({ validationType: "REQUIRED", fieldIndex: index, relatedFieldIndexes: [] });
      if (b.below) below[index] = b.below;
      most[b.role] = Math.max(most[b.role] || 0, b.index + 1);
      found[b.spec.type] = (found[b.spec.type] || 0) + 1;
    }
  });
  if (!fieldDefinitions.length) return { layout: null, found, left, below };
  // Customer lines given to the draft's signers (customerSide): the form's one "SIGNED AND
  // DATED" line stays the agent's, as without them (Dan, 2026-11-09), rather than moving to
  // the customer and leaving the agent's signature undated.
  // Only when the agent signs this document: otherwise the agent's lines come off, and the
  // date with them, leaving the form undated; then it's the customer's (Dan, 2026-12-07).
  if (customerSide && sides.customer === null && agentSigns) {
    const base = autoLayout(pages, { company }).layout?.fieldDefinitions || [];
    const at = (f) => `${f.fieldLocations[0].pageNum}:${f.fieldLocations[0].position.join(",")}`;
    const agentDates = new Map(base.filter((f) => /DATE/.test(f.type) && AGENT_TYPES.includes(f.signeeType)).map((f) => [at(f), f]));
    for (const f of fieldDefinitions) {
      const a = /DATE/.test(f.type) && agentDates.get(at(f));
      if (a) { f.signeeType = a.signeeType; f.signeeIndex = a.signeeIndex; }
    }
    for (const k of Object.keys(most)) delete most[k];
    for (const f of fieldDefinitions) most[f.signeeType] = Math.max(most[f.signeeType] || 0, f.signeeIndex + 1);
  }
  return {
    layout: {
      pagesCount: pages.length,
      fieldDefinitions,
      documentFieldValidations,
      signeeConfigs: Object.entries(most).map(([signeeType, maxNum]) => ({ signeeType, minNum: 0, maxNum })),
    },
    found,
    left,
    below,
  };
}

const AGENT_TYPES = ["AGENT", "BUYERS_AGENT", "SELLERS_AGENT"];

/** Agent blocks for the agent who's signing (agentRole: BUYERS_AGENT / SELLERS_AGENT, or
 *  null when no agent signs): the generic "Brokerage Representative" lines become theirs,
 *  the other side's agent lines come off — that agent signs through their own brokerage. */
export function forAgent(layout, agentRole) {
  if (!layout) return layout;
  const keep = layout.fieldDefinitions
    .filter((f) => !AGENT_TYPES.includes(f.signeeType) || (agentRole && (f.signeeType === "AGENT" || f.signeeType === agentRole)))
    .map((f) => (f.signeeType === "AGENT" ? { ...f, signeeType: agentRole } : f));
  const map = new Map();
  const fieldDefinitions = keep.map((f, i) => { map.set(f.index, i); return { ...f, index: i }; });
  const documentFieldValidations = layout.documentFieldValidations
    .filter((v) => map.has(v.fieldIndex)).map((v) => ({ ...v, fieldIndex: map.get(v.fieldIndex) }));
  const most = {};
  for (const f of fieldDefinitions) most[f.signeeType] = Math.max(most[f.signeeType] || 0, f.signeeIndex + 1);
  return {
    ...layout,
    fieldDefinitions,
    documentFieldValidations,
    signeeConfigs: Object.entries(most).map(([signeeType, maxNum]) => ({ signeeType, minNum: 0, maxNum })),
  };
}

const round = (v) => Math.round(v * 10) / 10;

/** Every signer the counts ask for gets a role, with or without a line on this form — the
 *  same signers as No template would set up (configsFromCounts in draft.js). */
export function withSigners(layout, counts) {
  const configs = new Map(layout.signeeConfigs.map((c) => [c.signeeType, { ...c }]));
  for (const [type, n] of Object.entries(counts || {})) {
    if (!n) continue;
    const c = configs.get(type);
    configs.set(type, c ? { ...c, maxNum: Math.max(c.maxNum ?? 0, n) } : { signeeType: type, minNum: 0, maxNum: n });
  }
  return { ...layout, signeeConfigs: [...configs.values()] };
}

/** How many client signature lines forClients takes off because nobody can say whose they
 *  are (both sides signing, or neither): for the panel's note. */
export function clientsLeft(layout, counts) {
  const sides = ["BUYER", "SELLER"].filter((s) => (counts?.[s] ?? 0) > 0);
  if (sides.length === 1) return 0;
  return (layout?.fieldDefinitions || []).filter((f) => f.signeeType === "CLIENT" && f.type === "SIGNATURE").length;
}

/** Lines left for the agent, as one sentence per reason, or "" when none. left:
 *  {customer, clients} counts (autoLayout's left, clientsLeft). */
export function leftNote(left) {
  const n = (k, w) => `${k} ${w} signature line${k === 1 ? "" : "s"} ${k === 1 ? "wasn't" : "weren't"} placed`;
  const it = (k) => (k === 1 ? "it" : "them");
  const out = [];
  if (left?.customer) out.push(`${n(left.customer, "customer")}: the form doesn't say which side the customer is on. Place ${it(left.customer)} in Real Signature.`);
  if (left?.clients) out.push(`${n(left.clients, "client")}: both sides are signing, and the form doesn't say whose it is. Place ${it(left.clients)} in Real Signature.`);
  return out.join(" ");
}

/** "Consumer" lines (RECA's Consumer Relationships Guide) belong to the agent's own clients:
 *  the side that signs. Only one side signing says which; with both (or neither) nothing
 *  does, so those blocks come off and the agent places them. Slots past the side's count
 *  come off too, as dropUnusedSlots does for buyers and sellers. */
export function forClients(layout, counts) {
  if (!layout) return layout;
  const sides = ["BUYER", "SELLER"].filter((s) => (counts?.[s] ?? 0) > 0);
  const side = sides.length === 1 ? sides[0] : null;
  const keep = layout.fieldDefinitions
    .filter((f) => f.signeeType !== "CLIENT" || (side && f.signeeIndex < counts[side]))
    .map((f) => (f.signeeType === "CLIENT" ? { ...f, signeeType: side } : f));
  const map = new Map();
  const fieldDefinitions = keep.map((f, i) => { map.set(f.index, i); return { ...f, index: i }; });
  const most = {};
  for (const f of fieldDefinitions) most[f.signeeType] = Math.max(most[f.signeeType] || 0, f.signeeIndex + 1);
  return {
    ...layout,
    fieldDefinitions,
    documentFieldValidations: layout.documentFieldValidations
      .filter((v) => map.has(v.fieldIndex)).map((v) => ({ ...v, fieldIndex: map.get(v.fieldIndex) })),
    signeeConfigs: Object.entries(most).map(([signeeType, maxNum]) => ({ signeeType, minNum: 0, maxNum })),
  };
}

/** What placing would give a form, for the panel's choices before any draft exists
 *  (the PDF stays in the background): how many blocks, and whether any are the agent's. */
export function placedSummary(layout) {
  const f = layout?.fieldDefinitions || [];
  // slots: how many buyers, sellers and clients (whichever side signs) the labels have lines
  // for, as a template's slots: the panel's signer numbers follow them (Dan, 2026-11-04: a
  // seller-only form with No deal was offered 2 buyers and 2 sellers).
  const slots = { BUYER: 0, SELLER: 0, CLIENT: 0 };
  for (const x of f) if (x.signeeType in slots) slots[x.signeeType] = Math.max(slots[x.signeeType], (x.signeeIndex ?? 0) + 1);
  return { blocks: f.length, agent: f.some((x) => AGENT_TYPES.includes(x.signeeType)), slots };
}

/** Why a form placed from its labels got no blocks, as a code for an error report (no text
 *  leaves: report.js). Read failures come in as the error; otherwise the text itself says:
 *  "no-text" (scanned pages, nothing to read), "fonts" (text that isn't words: fonts we
 *  can't map to letters, as on one Manitoba form), or "no-labels" (readable, but no label
 *  we know — usually a province or form not done yet). null: blocks were placed. */
export function placeOutcome({ pages = null, error = null, blocks = 0 }) {
  if (error) return /password/i.test(String(error?.message || error)) ? "pdf-locked" : "pdf-unreadable";
  if (blocks > 0) return null;
  // By line, not by piece: some PDFs draw every letter on its own (the MREA Listing Contract),
  // and pieces joined with spaces are never words.
  const text = (pages || []).flatMap((p) => toLines(p.items || []).map((l) => l.text)).join(" ");
  if (!text.trim()) return "no-text";
  // Every form has these (English or French). Garbled fonts give letters, but not words.
  const words = (text.match(/\b(the|and|of|to|le|la|les|de|et)\b/gi) || []).length;
  return words < 5 ? "fonts" : "no-labels";
}
