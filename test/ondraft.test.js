import test from "node:test";
import assert from "node:assert/strict";

import { draftSigners, placeOnDraft, sameSpot, newUploads } from "../src/lib/ondraft.js";
import { RealSignature } from "../src/lib/realsig-api.js";
import { addressInText } from "../src/lib/deals.js";
import { confidentDeal, scoresFromText } from "../src/lib/auto.js";
import { sanitizeReport } from "../src/lib/report.js";

// A draft as Real Signature has it after Edit details' Next (2026-10-30): signers and
// signeeConfigs saved, no blocks, pagesCount still null. Invented people only.
const draft = (signees, extra = {}) => ({
  id: "d1", name: "Offer.pdf", type: "USER_PDF", draft: true, oneTimeUse: true, pagesCount: null,
  fieldDefinitions: [], documentFieldValidations: [],
  signeeConfigs: [...new Set(signees.map((s) => s.signeeType))].map((signeeType) => ({ signeeType, minNum: 0, maxNum: signees.filter((s) => s.signeeType === signeeType).length })),
  defaults: { transactionId: null, signees, recipients: [], sender: { email: "agent@example.com" }, emailSubject: null, emailBody: "" },
  ...extra,
});
const casey = { name: "Casey Example", email: "casey@example.com", signeeType: "SELLER", signeeIndex: 0, signOrder: 1 };
const jordan = { name: "Jordan Sample", email: "jordan@example.com", signeeType: "BUYER", signeeIndex: 0, signOrder: 1 };
const agent = { name: "Sam Agent", email: "agent@example.com", signeeType: "SELLERS_AGENT", signeeIndex: 0, signOrder: 1 };

const block = (index, signeeType, signeeIndex, page, x, y, type = "SIGNATURE") => ({
  index, type, signeeType, signeeIndex, formatting: { fontSize: 12, rotationAngle: 0 },
  fieldLocations: [{ pageNum: page, position: [x, y, x + 150, y + 21] }], displayName: `${type} ${index + 1}`, defaultValue: null, readonly: false,
});
// What autoLayout finds on an offer: both buyers, both sellers, a client line, both agents
// and the generic brokerage line.
const found = () => {
  const f = [
    block(0, "BUYER", 0, 2, 50, 300), block(1, "BUYER", 1, 2, 300, 300),
    block(2, "SELLER", 0, 2, 50, 200), block(3, "SELLER", 1, 2, 300, 200),
    block(4, "BUYERS_AGENT", 0, 3, 50, 400), block(5, "SELLERS_AGENT", 0, 3, 50, 300),
    block(6, "AGENT", 0, 3, 50, 200), block(7, "CLIENT", 0, 1, 50, 100, "INITIALS"),
  ];
  return { pagesCount: 3, fieldDefinitions: f, signeeConfigs: [],
    documentFieldValidations: f.map((x) => ({ validationType: "REQUIRED", fieldIndex: x.index, relatedFieldIndexes: [] })) };
};
const slots = (body) => body.fieldDefinitions.map((f) => `${f.signeeType}/${f.signeeIndex}@${f.fieldLocations[0].pageNum}`).sort();

test("signers come from the draft's own Edit details, and nobody named means not yet", () => {
  assert.equal(draftSigners(draft([])), null);
  assert.equal(draftSigners({ defaults: null }), null);
  assert.deepEqual(draftSigners(draft([casey])), { counts: { SELLER: 1 }, agentRole: null, total: 1, stray: 0 });
  assert.equal(draftSigners(draft([casey, agent])).agentRole, "SELLERS_AGENT");
  assert.equal(draftSigners(draft([casey, agent, { ...agent, signeeType: "BUYERS_AGENT" }])).agentRole, "both");
  assert.throws(() => draftSigners(draft([{ name: "x" }])), /changed shape/);
  assert.throws(() => placeOnDraft(draft([]), found(), 3), /no signers/);
});

test("an offer from the other side: only the named seller gets blocks, the buyers' lines stay empty", () => {
  const { body, added, skipped } = placeOnDraft(draft([casey]), found(), 3);
  // Seller 1's line, and the client initials as the seller's (the only side signing).
  assert.deepEqual(slots(body), ["SELLER/0@1", "SELLER/0@2"]);
  assert.equal(added, 2);
  assert.equal(skipped, 0);
  assert.equal(body.pagesCount, 3, "pagesCount is null after upload and is set from the PDF");
  assert.deepEqual(body.documentFieldValidations.map((v) => v.fieldIndex), [0, 1]);
  // A full replace: the signers, sender and configs go back exactly as they were.
  assert.deepEqual(body.defaults, draft([casey]).defaults);
  assert.deepEqual(body.signeeConfigs, draft([casey]).signeeConfigs);
});

test("a client line on a draft with buyers and sellers waits for the agent to say whose it is", () => {
  const both = draft([jordan, casey]);
  assert.deepEqual(placeOnDraft(both, found(), 3), { needSide: true });
  // The buyers': the client initials are Buyer 1's; each side's own lines stay theirs.
  const { body } = placeOnDraft(both, found(), 3, "BUYER");
  assert.deepEqual(slots(body), ["BUYER/0@1", "BUYER/0@2", "SELLER/0@2"]);
  assert.deepEqual(slots(placeOnDraft(both, found(), 3, "SELLER").body), ["BUYER/0@2", "SELLER/0@1", "SELLER/0@2"]);
  // No client line: nothing to ask.
  const noClient = { ...found(), fieldDefinitions: found().fieldDefinitions.filter((f) => f.signeeType !== "CLIENT") };
  assert.equal(placeOnDraft(both, noClient, 3).needSide, undefined);
});

test("the agent's lines when the agent is a signer: the generic brokerage line becomes theirs", () => {
  const { body } = placeOnDraft(draft([casey, agent]), found(), 3);
  assert.deepEqual(slots(body), ["SELLER/0@1", "SELLER/0@2", "SELLERS_AGENT/0@3", "SELLERS_AGENT/0@3"]);
  // (Its client line is asked about first: see the buyers-and-sellers test.)
  const both = draft([casey, jordan, agent, { ...agent, signeeType: "BUYERS_AGENT" }]);
  assert.deepEqual(placeOnDraft(both, found(), 3), { needSide: true });
  const dual = placeOnDraft(both, { ...found(), fieldDefinitions: found().fieldDefinitions.filter((f) => f.signeeType !== "CLIENT") }, 3).body;
  // Both agents: each side's own line; the generic one can't be told apart and comes off.
  assert.deepEqual(slots(dual), ["BUYER/0@2", "BUYERS_AGENT/0@3", "SELLER/0@2", "SELLERS_AGENT/0@3"]);
});

test("blocks already on the draft stay, and pressing it twice adds nothing", () => {
  const mine = block(0, "SELLER", 0, 2, 52, 201); // placed by hand, almost on the same spot
  const extra = block(1, "SELLER", 0, 1, 400, 700, "INITIALS");
  const d = draft([casey], { fieldDefinitions: [mine, extra],
    documentFieldValidations: [{ validationType: "REQUIRED", fieldIndex: 0, relatedFieldIndexes: [] }] });
  const first = placeOnDraft(d, found(), 3);
  assert.equal(first.added, 1, "the client initials only: the signature line already has a block");
  assert.equal(first.skipped, 1);
  assert.deepEqual(first.body.fieldDefinitions.slice(0, 2), [mine, extra]);
  assert.equal(first.body.fieldDefinitions[2].index, 2);
  assert.deepEqual(first.body.documentFieldValidations.map((v) => v.fieldIndex), [0, 2]);
  const again = placeOnDraft(first.body, found(), 3);
  assert.equal(again.added, 0);
  assert.deepEqual(again.body.fieldDefinitions, first.body.fieldDefinitions);
});

test("a form with nothing found leaves the draft as it was", () => {
  const { body, added } = placeOnDraft(draft([casey]), null, 2);
  assert.equal(added, 0);
  assert.deepEqual(body.fieldDefinitions, []);
});

test("same spot: same page and over half the smaller block shared", () => {
  assert.ok(sameSpot(block(0, "SELLER", 0, 1, 50, 100), block(1, "BUYER", 0, 1, 100, 105)));
  assert.ok(!sameSpot(block(0, "SELLER", 0, 1, 50, 100), block(1, "SELLER", 0, 2, 50, 100)));
  assert.ok(!sameSpot(block(0, "SELLER", 0, 1, 50, 100), block(1, "SELLER", 0, 1, 50, 130)));
});

test("the draft's PDF: Real's file link, then S3 with no sign-in sent along", async () => {
  const seen = [];
  const pdf = new TextEncoder().encode("%PDF-1.4 test");
  const fetchImpl = async (url, init = {}) => {
    seen.push({ url, init });
    if (url.includes("/file-url")) return { ok: true, status: 200, text: async () => JSON.stringify({ url: "https://prod-signature-files.s3.amazonaws.com/x.pdf?X-Amz-Signature=abc", attachmentUrl: null }) };
    return { ok: true, status: 200, arrayBuffer: async () => pdf.buffer };
  };
  const bytes = await new RealSignature({ getToken: () => "tok", fetchImpl }).draftPdf("d1");
  assert.deepEqual(bytes, pdf);
  assert.ok(seen[0].url.endsWith("/document-templates/d1/file-url"));
  assert.equal(seen[0].init.headers.Authorization, "Bearer tok");
  assert.equal(seen[1].init.headers, undefined, "the bearer token never goes to S3");
});

test("a file link that isn't Real's S3 storage is refused, not fetched", async () => {
  for (const url of ["http://prod-signature-files.s3.amazonaws.com/x.pdf", "https://example.com/x.pdf", "https://s3.amazonaws.com.example.com/x", null]) {
    const seen = [];
    const fetchImpl = async (u) => { seen.push(u); return { ok: true, status: 200, text: async () => JSON.stringify({ url }) }; };
    await assert.rejects(new RealSignature({ getToken: () => "t", fetchImpl }).draftPdf("d1"), /changed shape/);
    assert.equal(seen.length, 1);
  }
});

// ---- the deal, from the uploaded PDF's text ----

const offerLines = [
  "RESIDENTIAL PURCHASE CONTRACT",
  "Buyer: Jordan Sample   Seller: Casey Example",
  "Municipal address: 120 Example Street N.W., Calgary, Alberta",
  "Purchase price $500,000. Deposit of $120 paid on 2026-10-30.",
];
const deal = (id, address, kind = "deal") => ({ id, kind, address, side: kind === "listing" ? "SELLER" : "BUYER", participants: [] });

test("a deal's street address is found in the form's text, spelled as the form spells it", () => {
  const text = offerLines.join("\n");
  assert.equal(addressInText("120 Example Street NW, Calgary, AB T2T 2T2", text), 1);
  assert.equal(addressInText("120 Example St NW", text), 1);
  // Same digits elsewhere (the $120 deposit), different street: no match.
  assert.ok(addressInText("120 Other Road SW, Calgary", text) <= 0.5);
  // Same street, different house: not this deal.
  assert.equal(addressInText("122 Example Street NW", text), 0);
  assert.equal(addressInText("", text), 0);
  // A unit written 204-1234 on the form.
  assert.equal(addressInText("204 1234 Sample Avenue SW", "Unit 204-1234 Sample Ave. S.W."), 1);
});

test("the deal is picked from the text by the same rules as a WEBForms address", () => {
  const deals = [deal("a", "120 Example Street NW, Calgary"), deal("b", "44 Sample Crescent SE, Calgary", "listing"),
    { id: "r", kind: "buyer", address: "", buyerNames: ["Riley Nobody"], participants: [] }];
  const picked = confidentDeal(null, deals, [], scoresFromText(offerLines, deals));
  assert.equal(picked.deal.id, "a");
  assert.equal(picked.by, "address");
  // Nothing on the form matches: No deal by default, said so.
  const none = confidentDeal(null, deals, [], scoresFromText(["A FORM WITH NO ADDRESS ON IT AT ALL"], deals));
  assert.equal(none.deal, null);
  assert.equal(none.by, "none");
  // The same address twice (a listing and the deal it became): the agent picks.
  const tie = confidentDeal(null, [...deals, deal("c", "120 Example Street NW", "listing")], [], scoresFromText(offerLines, [...deals, deal("c", "120 Example Street NW", "listing")]));
  assert.equal(tie.deal, null);
  // A Buyer Record by the buyer's whole name on one line.
  const rec = { id: "r2", kind: "buyer", address: "", buyerNames: ["Jordan Sample"], participants: [] };
  const byName = confidentDeal(null, [rec], [], scoresFromText(offerLines, [rec]));
  assert.equal(byName.deal.id, "r2");
  assert.equal(byName.by, "name");
});

test("its reports: the new step, path and route word survive; nothing else changes", () => {
  const r = sanitizeReport({ kind: "error", step: "on-draft", cls: "changed-shape", code: "changed-shape", version: "0.3.0", chrome: "141",
    route: "GET /document-templates/{id}/file-url", ctx: { path: "draft", forms: "1" } });
  assert.equal(r.step, "on-draft");
  assert.equal(r.route, "GET /document-templates/{id}/file-url");
  assert.equal(r.ctx.path, "draft");
});

test("an uploaded draft's title and subject: the form from the file name, the place from the deal", async () => {
  const { formNameFromFile, draftTitleValues, draftTitle, subjectFor, DEFAULT_SETTINGS } = await import("../src/lib/pattern.js");
  assert.equal(formNameFromFile("3. Signed-Residential_Purchase_Contract (2).pdf"), "Residential Purchase Contract");
  assert.equal(formNameFromFile("CPS - Residential Contract.pdf"), "CPS - Residential Contract");
  assert.equal(formNameFromFile(".pdf"), "Form");
  const now = new Date(2026, 9, 30);
  const d = { address: "120 Example Street NW, Calgary, AB T2T 2T2", mlsNum: "A0000000" };
  const v = draftTitleValues({ fileName: "Residential Purchase Contract.pdf", deal: d, now });
  assert.equal(v.address, "120 Example Street NW, Calgary");
  assert.equal(draftTitle(v), "120 Example Street NW – Residential Purchase Contract");
  const pattern = { ...DEFAULT_SETTINGS, subjectMode: "pattern" };
  assert.equal(subjectFor(pattern, v, draftTitle(v)), "Please sign: Residential Purchase Contract – 120 Example Street NW, Calgary");
  // No deal: the form still says what to sign — not a bare "Please sign".
  const none = draftTitleValues({ fileName: "Residential Purchase Contract.pdf", now });
  assert.equal(subjectFor(pattern, none, draftTitle(none)), "Please sign: Residential Purchase Contract");
  // The agent's own fixed subject, with no words to fill, is never added to.
  const fixed = { ...DEFAULT_SETTINGS, subjectMode: "pattern", subjectPattern: "Please review and sign" };
  assert.equal(subjectFor(fixed, v, draftTitle(v)), "Please review and sign");
  // What we add is cut to fit Real Signature's 70; it never makes one click stop.
  const long = "Agreement to Represent Both Seller and Buyer + Addendum - Purchase Contract";
  const s = subjectFor(pattern, {}, long);
  assert.ok(s.startsWith("Please sign: Agreement") && s.endsWith("…") && s.length <= 70, s);
  assert.equal(draftTitle(none), "Residential Purchase Contract");
});

test("a packet of uploads: its subject names every document's form", async () => {
  const { draftTitleValues, subjectFor, draftTitle, DEFAULT_SETTINGS } = await import("../src/lib/pattern.js");
  const now = new Date(2026, 9, 31);
  const d = { address: "120 Example Street NW, Calgary, AB T2T 2T2" };
  const v = draftTitleValues({ fileName: "Sample packet", fileNames: ["Land Title.pdf", "Commercial Purchase Contract Addendum 1 0.pdf"], deal: d, now });
  assert.match(v.forms, /Land Title/);
  assert.match(v.forms, /Commercial Purchase Contract Addendum/);
  assert.match(subjectFor({ ...DEFAULT_SETTINGS, subjectMode: "pattern" }, v, draftTitle(v)), /^Please sign: .*Land Title.* – 120 Example Street NW, Calgary$/);
});

test("the Drafts list in the panel: new single uploads with nobody named, newest five", () => {
  const now = Date.UTC(2026, 9, 30);
  const row = (id, extra = {}) => ({ type: "DOCUMENT", id, name: `${id}.pdf`, createdAt: now - 3600e3, defaults: null, ...extra });
  const rows = [row("a"), row("set-up", { defaults: { signees: [casey] } }), row("named-none", { defaults: { signees: [] } }),
    row("packet", { type: "PACKET" }), row("old", { createdAt: now - 8 * 24 * 3600e3 }), row("b"), row("c"), row("d"), row("e")];
  assert.deepEqual(newUploads(rows, now).map((d) => d.id), ["a", "named-none", "b", "c", "d"]);
  assert.deepEqual(newUploads(null, now), []);
});

test("a subject pattern whose words are all empty on an upload gets the title, not a bare \"Please sign\"", async () => {
  const { draftTitleValues, draftSubject, DEFAULT_SETTINGS } = await import("../src/lib/pattern.js");
  const v = draftTitleValues({ fileName: "BCFSA - Disclosure of Remuneration.pdf", now: new Date(2026, 9, 30) });
  const own = { ...DEFAULT_SETTINGS, subjectMode: "pattern", subjectPattern: "Please sign: {deal} – {address}" };
  assert.equal(draftSubject(own, v, "BCFSA - Disclosure of Remuneration"), "Please sign: BCFSA - Disclosure of Remuneration");
  // A pattern that filled in something is the agent's, untouched.
  assert.equal(draftSubject({ ...own, subjectPattern: "Please sign: {forms}" }, v, "x"), "Please sign: BCFSA - Disclosure of Remuneration");
  assert.equal(draftSubject({ ...own, subjectPattern: "Sign {forms} by {date}" }, v, "x"), "Sign BCFSA - Disclosure of Remuneration by Oct 30, 2026");
  // The title as subject, and Real Signature's own, as before.
  assert.equal(draftSubject({ ...DEFAULT_SETTINGS }, v, "T"), "T");
  assert.equal(draftSubject({ ...DEFAULT_SETTINGS, subjectMode: "real" }, v, "T"), null);
  // A standalone WEBForms form (no WEBForms deal, no address) gets the same fallback.
  const { subjectFor } = await import("../src/lib/pattern.js");
  assert.equal(subjectFor(own, { deal: "", address: "", forms: "REALTOR® Cooperation Disclosure and Consent Form" }, "REALTOR® Cooperation Disclosure and Consent Form"),
    "Please sign: REALTOR® Cooperation Disclosure and Consent Form");
  assert.equal(subjectFor(own, { deal: "Offer - Jordan Sample", address: "120 Example Street NW" }, "T"), "Please sign: Offer - Jordan Sample – 120 Example Street NW");
});

test("Auto place on a packet is summed up document by document", async () => {
  const { packetPlacedSummary } = await import("../src/lib/ondraft.js");
  // Dan's packet, placed twice: three documents already full, one with no signature lines
  const again = [{ name: "Land Title.pdf", added: 0, skipped: 0, outcome: "no-labels" },
    { name: "Addendum.pdf", added: 0, skipped: 1 }, { name: "Remuneration.pdf", added: 0, skipped: 2 }, { name: "Contract.pdf", added: 0, skipped: 13 }];
  const a = packetPlacedSummary(again);
  assert.equal(a.level, "warn");
  assert.equal(a.text, "3 documents already have every block Dotted Line would place. Land Title.pdf has no signature lines Dotted Line knows: place its blocks in Real Signature if it needs any.");
  // One box each (Dan's test J7, 2026-12-07).
  assert.deepEqual(a.items.map((i) => i.level), ["warn", "warn"]);
  const first = [{ name: "Land Title.pdf", added: 0, skipped: 0, outcome: "no-labels" }, { name: "Contract.pdf", added: 13, skipped: 0 }, { name: "Addendum.pdf", added: 1, skipped: 0 }];
  assert.equal(packetPlacedSummary(first).level, "ok");
  assert.match(packetPlacedSummary(first).text, /^Placed 14 blocks on 2 documents\. Land Title\.pdf has no signature lines/);
  assert.equal(packetPlacedSummary([{ name: "A.pdf", added: 0, skipped: 3 }, { name: "B.pdf", added: 0, skipped: 1 }]).text,
    "Every block Dotted Line would place is already on this packet. If you just removed blocks, press Save as Draft, then Auto place again.");
  assert.match(packetPlacedSummary([{ name: "A.pdf", added: 0, skipped: 0, outcome: null }]).text, /^A\.pdf: its signature lines are for signers who aren't on it/);
  // Lines left for the agent (a customer form naming no side): said per document, in amber.
  const left = packetPlacedSummary([{ name: "Customer Acknowledgement.pdf", added: 3, skipped: 0, note: "2 customer signature lines weren't placed: x." }]);
  assert.equal(left.level, "warn");
  assert.match(left.text, /^Placed 3 blocks on 1 document\. Customer Acknowledgement\.pdf: 2 customer signature lines weren't placed/);
  assert.deepEqual(left.items.map((i) => [i.level, i.text.slice(0, 20)]), [["ok", "Placed 3 blocks on 1"], ["warn", "Customer Acknowledge"]]);
});

test("a packet with documents on different reZEN deals is said, by name", async () => {
  const { packetDeals, mixedDealsWarning } = await import("../src/lib/ondraft.js");
  const docs = [{ name: "Land Title.pdf", transactionId: "d1" }, { name: "Contract.pdf", transactionId: "d1" },
    { name: "Addendum.pdf", transactionId: "d1" }, { name: "120 Example Street NW – Offer to Lease", transactionId: "d2" }, { name: "Fresh.pdf", transactionId: null }];
  const r = packetDeals(docs);
  assert.deepEqual(r, { deal: "d1", odd: ["120 Example Street NW – Offer to Lease"] });
  assert.match(mixedDealsWarning(r.odd), /^120 Example Street NW – Offer to Lease is on a different reZEN deal from the rest of this packet\./);
  assert.equal(mixedDealsWarning([]), null);
  assert.deepEqual(packetDeals([{ name: "a", transactionId: null }]), { deal: null, odd: [] });
});

test("signers in a role the document doesn't have don't count, and are said (Real's packet leftovers)", async () => {
  const { draftSigners, straySignersWarning } = await import("../src/lib/ondraft.js");
  // as read off Dan's packet: four copies of Seller 1, and a buyer from a removed document
  const s = (signeeType) => ({ signeeType, signeeIndex: 0, name: "x", email: "x@example.com" });
  const d = { signeeConfigs: [{ signeeType: "SELLER", minNum: 0, maxNum: 1 }], defaults: { signees: [s("SELLER"), s("SELLER"), s("SELLER"), s("SELLER"), s("BUYER")] } };
  assert.deepEqual(draftSigners(d), { counts: { SELLER: 1 }, agentRole: null, total: 4, stray: 1 });
  // no roles saved at all: everyone counts, as before
  assert.deepEqual(draftSigners({ defaults: { signees: [s("BUYER")] } }).counts, { BUYER: 1 });
  // only stray signers: nobody signs this document
  assert.equal(draftSigners({ signeeConfigs: [{ signeeType: "SELLER" }], defaults: { signees: [s("BUYER")] } }), null);
  assert.match(straySignersWarning([{ name: "Contract.pdf", stray: 1 }, { name: "Title.pdf", stray: 0 }]), /^Contract\.pdf has a signer saved in a role it doesn't have/);
  assert.equal(straySignersWarning([{ name: "a", stray: 0 }]), null);
});

test("the home page's packets: every row that isn't a single document is read, newest five from the last week", async () => {
  const { packetRows } = await import("../src/lib/ondraft.js");
  const now = Date.UTC(2026, 10, 3);
  const row = (id, ago, extra = {}) => ({ type: "PACKET", id, name: `${id} packet`, createdAt: now - ago * 3600e3, ...extra });
  const rows = [row("p1", 1), { type: "DOCUMENT", id: "doc", createdAt: now }, row("old", 8 * 24), row("p3", 3), row("p2", 2),
    row("p4", 4), row("p5", 5), row("p6", 6), row("other-word", 0.5, { type: "PACKET_TEMPLATE" })];
  assert.deepEqual(packetRows(rows, now).map((p) => p.id), ["other-word", "p1", "p2", "p3", "p4"]);
  assert.deepEqual(packetRows(null, now), []);
  // No id or no date: the list changed, never a guess.
  assert.throws(() => packetRows([row("x", 1, { id: undefined })], now), /changed shape/);
  assert.throws(() => packetRows([row("x", 1, { createdAt: "2026-11-03" })], now), /changed shape/);
});

test("a packet not set up: any document with nobody named and no blocks, the same rule as its own Set up", async () => {
  const { unsetPacket, notSetUp } = await import("../src/lib/ondraft.js");
  const row = { id: "pk", name: "Row name", createdAt: 5 };
  const bare = (id) => ({ id, name: `${id}.pdf`, signeeConfigs: [{ signeeType: "SELLER" }], defaults: null, fieldDefinitions: [{ type: "TEXT" }] });
  const named = (id) => ({ ...bare(id), defaults: { signees: [casey] } });
  const blocked = (id) => ({ ...bare(id), fieldDefinitions: [{ type: "SIGNATURE" }] });
  assert.equal(notSetUp(bare("a")), true);
  assert.equal(notSetUp(named("a")), false);
  assert.equal(notSetUp(blocked("a")), false);

  assert.deepEqual(unsetPacket({ id: "pk", name: "Sample packet", oneTimeUse: true, documentTemplates: [bare("a"), bare("b")] }, row),
    { kind: "packet", id: "pk", name: "Sample packet", createdAt: 5, documents: 2, unset: 2 });
  // Partly set up: still listed, and its own Set up does only the fresh ones.
  assert.equal(unsetPacket({ id: "pk", documentTemplates: [named("a"), bare("b"), blocked("c")] }, row).unset, 1);
  assert.equal(unsetPacket({ id: "pk", documentTemplates: [bare("a")] }, row).name, "Row name");
  // Every document set up, a reusable packet, or an empty one: not listed.
  assert.equal(unsetPacket({ id: "pk", documentTemplates: [named("a"), blocked("b")] }, row), null);
  assert.equal(unsetPacket({ id: "pk", oneTimeUse: false, documentTemplates: [bare("a")] }, row), null);
  assert.equal(unsetPacket({ id: "pk", documentTemplates: [] }, row), null);
  // Shapes Dotted Line doesn't know: a plain message, never a guess.
  assert.throws(() => unsetPacket(null, row), /packet changed shape/);
  assert.throws(() => unsetPacket({ id: "pk", documents: [] }, row), /packet changed shape/);
  assert.throws(() => unsetPacket({ id: "another", documentTemplates: [bare("a")] }, row), /another id/);
  assert.throws(() => unsetPacket({ id: "pk", documentTemplates: [null] }, row), /packet changed shape/);
  assert.throws(() => unsetPacket({ id: "pk", documentTemplates: [{ defaults: { signees: [{ name: "Jordan Sample" }] } }] }, row), /signers changed shape/);
});

test("the home page's list: uploads and packets together, newest first, each saying what it is", async () => {
  const { homeList, agoWords } = await import("../src/lib/ondraft.js");
  const now = Date.UTC(2026, 10, 3, 12);
  const min = 60e3;
  const list = homeList(
    [{ id: "d1", name: "Offer.pdf", createdAt: now - 5 * min }, { id: "d2", name: "Title.pdf", createdAt: now - 3 * 60 * min }],
    [{ kind: "packet", id: "p1", name: "Sample packet", createdAt: now - 30 * min, documents: 2, unset: 2 },
      { kind: "packet", id: "p2", name: "Partly packet", createdAt: now - 2 * 1440 * min, documents: 3, unset: 1 },
      { kind: "packet", id: "p3", name: "One", createdAt: now, documents: 1, unset: 1 }],
    now);
  assert.deepEqual(list.map((d) => [d.id, d.kind]), [["p3", "packet"], ["d1", "document"], ["p1", "packet"], ["d2", "document"], ["p2", "packet"]]);
  assert.deepEqual(list.map((d) => d.detail), [
    "Packet of 1 document · Made just now",
    "Uploaded 5 minutes ago",
    "Packet of 2 documents · Made 30 minutes ago",
    "Uploaded 3 hours ago",
    "Packet, 1 of 3 documents not set up · Made 2 days ago",
  ]);
  assert.deepEqual(homeList(undefined, undefined, now), []);
  assert.equal(agoWords(now - min, now), "1 minute ago");
});

test("a document whose only lines were left for the agent says that, not 'signers who aren't on it'", async () => {
  const { packetPlacedSummary } = await import("../src/lib/ondraft.js");
  const s = packetPlacedSummary([{ name: "Customer Acknowledgement.pdf", added: 0, skipped: 0, note: "2 customer signature lines weren't placed: x." }]);
  assert.deepEqual(s.items.map((i) => i.text), ["Customer Acknowledgement.pdf: 2 customer signature lines weren't placed: x."]);
});
