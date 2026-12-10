// What the panel says once, after Chrome updates Dotted Line to a version (GitHub #8).
// Version → one or two plain sentences for an agent, drafted from CHANGELOG.md.
//
// REWRITTEN AT RELEASE TIME, from that version's CHANGELOG section, with the version bump.
// Give a version an entry only if an agent would notice the change. A version with fixes
// only gets none, and then the panel shows nothing after that update.
//
// Plain text only: the panel puts it in with textContent, so markup would show as written,
// and test/whats-new.test.js fails on anything that looks like it.

export const WHATS_NEW = {
  "0.4.1": "Each signature now goes on the line with that signer's name printed under it, even when the names are in a different order from the deal. If a name under a line isn't one of the signers, the panel tells you to check that line on Prepare.",
  "0.4.0": "Fewer clicks: the icon can take you straight to Real Signature, and the panel steps aside on Prepare and checks for anything missing on Review. Company clients sign on the Per: lines, a form ticked once per buyer can go one signer per copy, and packets you haven't set up show on the home page.",
};
