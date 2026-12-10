# Dotted Line — privacy policy

Last updated: December 7, 2026

Dotted Line is a free, open-source browser extension made by the Deal Dates team. It
turns forms you filled in CREA WEBForms into a draft in Real Signature.

## What it handles

When you press Finish draft, Dotted Line works with:

- the forms you ticked in WEBForms (the PDFs, and the names and emails of the people on
  them);
- your reZEN deals, listings, buyer records and Real Signature templates, so it can pick
  the deal and place the signature blocks;
- your name and email from Real Signature, to set you as the sender.

When you press Auto place on a draft you uploaded in Real Signature yourself, it reads that
draft's PDF and its signers back from your Real Signature account (the PDF from Real
Signature's own file storage), and saves the blocks to the same draft.

On Real Signature's Review step, Dotted Line reads the document's (or packet's) signers and
blocks back from your Real Signature account to check that nothing is missing. To know
which step you're on it reads the words on Real Signature's page; it never changes the
page or the document. The check stays in your browser.

## Where it goes

Only between WEBForms and Real Signature, inside your own browser, using your own
sign-ins. The forms go from WEBForms to a draft in your Real Signature account, and
nowhere else. A PDF read back from a Real Signature draft stays in your browser.

Your forms, your clients' details and your deals never go to the Deal Dates team or
anyone else. Dotted Line has no tracking or advertising, and never reads or stores your
passwords. The one thing it can send us is described next, and only if you say yes.

## Error reports, if you say yes

The first time you open Dotted Line it asks whether it may send error reports. Until you
answer, and if you answer no, it sends nothing. You can change your answer any time in
Dotted Line's Settings.

With your yes, it sends the Deal Dates team:

- **a report when a draft fails:** which step failed (bringing the forms over, loading
  your deals, making the draft, placing blocks on a document you uploaded in Real
  Signature, or checking a document on Real Signature's Review step), or when Real
  Signature refuses a template made with Import templates in Settings; the kind of error and its code, such as "Real
  Signature refused the email subject: longer than 70 characters"; and choices about the
  draft, such as "the deal was matched by address", "2–3 forms", "a template on every
  form", "acting as an agent in Real Signature" or "WEBForms and Real Signature are signed
  in as the same person";
- **when a form placed from its printed labels gets no blocks** (the draft is still made):
  why, such as "no labels Dotted Line knows" or "the PDF's text can't be read", and which
  printed form it was, by WEBForms' code for the form type (like `AREA0287`) and, for a
  real estate association's form, its title as your WEBForms Forms library names it (like
  "Ancillary Services"). Both name the blank form, never anything typed on it: the title
  comes from the library's list of form types, not from the form's own name. A draft you uploaded in Real Signature
  has no such code, so its report says only why. Once a day at most per form;
- **when Dotted Line can't tell which of Real Signature's steps a document is on** (so
  its check before you send has stopped working): only that, once a day at most;
- **once a day, a count of drafts that worked**, by how they were made (one click or the
  side panel), how many had a form placed from its labels, how many had a signer's lines
  given out by the names printed under them, how many got the warning that a printed name
  isn't one of the signers (just the numbers, never the names), and how many forms they had;
- with both, the Dotted Line and Chrome version numbers, and how many drafts this browser
  has made and how many failed.

The complete list of what an error report can hold: the step (one of those above); the kind of error (signed
out, network, refused by Real Signature or WEBForms, not found, their server, a changed
response, interrupted, or a fault in Dotted Line); a code for Dotted Line's own messages;
which site answered; the HTTP status; the address it called with every ID removed (for
example `PUT /document-templates/{id}`); the name of the field Real Signature refused and
the rule it broke (for example `defaults.emailSubject`, "at most 70 characters"); why Real
Signature refused, as one word from a fixed list (no message, only "Bad Request", a refused
field, not an agent's account, not authorized, not found, account inactive, a malformed ID,
a missing or wrong setting, a malformed request, sign-in, too many requests, their server, or
other), read from its message and never the message itself; whether a
half-made draft may be left; and, about the draft, one click, the side panel, or a draft uploaded in Real Signature, acting as
an agent or not, how the two sign-ins compare (same person, the agent's own corporation,
different, or can't tell), how the deal was matched (address, buyer name, picked by hand,
none, or none because nothing came close), whether it is another agent's deal, templates on
all, some or no forms, forms placed from their labels on all, some or none, the form type's
code (for a form placed from its labels that got no blocks), whether
their page counts match, the number of forms (1, 2–3, 4+, or not known) and signers (0, 1, 2, 3+),
whether a signer has no email, which step was slow (over 30 seconds), and whether a
warning was showing.

A report never contains your forms or any name, email, address, phone number, MLS number,
deal, template name or file name. Every field is a fixed choice or a number, except that
one form-type title, and that is sent only for an association's form code (four letters
and four digits), only in plain letters, digits and punctuation, at most 80 characters,
with nothing shaped like a phone or MLS number; anything else is left out whole. The code
is public, and `src/lib/report.js` is the whole list. You can see exactly what a report holds
under "What's sent" when an error shows.

Reports carry no account, no ID and no cookie, and neither Dotted Line nor the Deal Dates
server reads or stores your IP address. Cloudflare, which runs dealdates.app, sees it as
it does for any website, and its rate limiter uses it to stop anyone flooding the
service. So a report isn't tied to your name. While only a few people use Dotted Line, though, we may be able to
tell whose browser a report came from, the way a small office knows whose handwriting a
note is in. We use reports only to find and fix problems in Dotted Line.

Reports are kept for 12 months, then deleted. They are stored with Cloudflare, which runs
dealdates.app, and are not sold or shared with anyone.

If you say no, an error still offers a **Send this error** button, which sends that one
report once you press it.

## Limited use

Dotted Line's use of the information it handles adheres to the Chrome Web Store User Data
Policy, including the Limited Use requirements. It is used only to make your drafts and,
with your yes, to find and fix problems in Dotted Line. It is not sold, not used for
advertising, and not used to decide creditworthiness or for lending.

## What it keeps

On your own computer, in the extension's storage:

- your Dotted Line settings (Chrome may sync these through your own Chrome profile);
- which Real Signature template you chose for each form, so it can choose it again;
- the names of your WEBForms form library, so it can recognise forms;
- how long each step of your last draft took, for "Check my setup";
- how many drafts it has made and how many failed, your answer about error reports, the
  last error report (for its Send button) and today's count of drafts that worked;
- after an update, the new version number until you've seen its "What's new" note;
- while a document on Review has something missing, that document's Real Signature ID, so
  the toolbar icon can show its dot (gone when you leave it, or when Chrome closes);
- the day it last reported that it couldn't tell Real Signature's step, with the version
  and the code, so that report goes once a day at most.

While a draft is being made, the forms and their signers wait in the extension's storage
until the draft is done, and are deleted then — or after an hour if you never finish it.
Otherwise it does not keep your forms, clients' details or deals. Removing the extension
removes everything it kept.

## Sending

Dotted Line never sends anything for signature. It stops at a draft, and you send it
yourself in Real Signature.

## Contact

Questions: open an issue at https://github.com/stante-group/dotted-line/issues.
The code is public, so you can check all of the above yourself.
