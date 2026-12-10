# How the panel decides

What Dotted Line chooses on the Set up screen, in the order it chooses it: which reZEN
deal, which side signs, how many, and who goes in as a signer. The agent can change every
answer in the panel; these are only its starting choices.

Keep this page in step with the code: a change to any of these rules updates its chart in
the same commit (`src/lib/deals.js`, `src/lib/auto.js`, `src/lib/draft.js`,
`src/lib/copies.js`).

Blue: a question. Grey: a step. White: what the agent sees.

## 1. Which reZEN deal

Each open deal and listing is scored against the WEBForms address (`addressScore`,
`confidentDeal`). The house number has to match before the street words count.

```mermaid
flowchart TD
  A(["WEBForms deal opened in the panel"]) --> R{"Was a deal already chosen<br/>in Real Signature?"}
  R -- yes --> KEEP["Keep that deal"]
  R -- no --> S["Score every open reZEN deal and listing"]
  S --> C{"Same house number?<br/>(a number right before Ave or St is the<br/>street, not a house number: 9th Ave = 9 Ave)"}
  C -- no --> Z["Score 0"]
  C -- yes --> W["Score = 0.5 + half the share<br/>of street words in common"]
  W --> T{"Best score 0.75 or more,<br/>with no tie for first?"}
  T -- yes --> P["Pre-selected:<br/>'the address matches'"]
  T -- no --> B{"Exactly one Buyer Record<br/>with the buyers' names?"}
  B -- yes --> PB["Pre-selected:<br/>'the buyer's name matches'"]
  B -- no --> N{"Any deal scoring<br/>above 0.5?"}
  N -- no --> ND["No deal is pre-selected"]
  N -- yes --> CH["Choose a deal...<br/>close matches listed first"]

  classDef q fill:#eaf0ff,stroke:#1d4ed8,color:#1b2433
  classDef step fill:#f6f7fa,stroke:#c9d1e0,color:#1b2433
  classDef out fill:#ffffff,stroke:#1b2433,color:#1b2433
  class R,C,T,B,N q
  class S,W step
  class A,KEEP,Z,P,PB,ND,CH out
```

Example, invented: WEBForms says 120 9 Ave SE. The right deal is "120 9 Avenue Southeast"
and another is "300, 304, 308 9 ave se". The second shares only the avenue's 9, so it
scores 0, and the first is picked.

## 2. Which side signs

Only the agent's own clients sign through them; the other side signs with their own agent
(`signerCounts`).

With No deal, the form's own lines (or a template's blocks) beat the agent's side in
WEBForms when they are all the other side's: those lines are the only places anyone can
sign, and following WEBForms made a draft with no signer blocks (Dan's decision on test
B1, 2026-12-07: a seller-only REALTOR® Cooperation form sent by the buyer's agent). The
panel says so on its one Signers line, "1 seller · from the form", with "WEBForms says 2
buyers. Use that instead" under it, and one click stops for the agent to see it
(`signerSources`). A picked deal still decides.

Placing from a form's own labels never uses the deal to decide a **customer's** side
(Alberta: someone the agent does not represent, on either side). On a customer form the
customer's lines go to the side its title names ("Tenant Customer…" is the buyer slot), and
with no side named they are left for the agent (`formSides`, 2026-11-03). The form's one
"Signed and dated on" line then goes with the agent's own line, the Brokerage
Representative's, as on the Fee Disclosure (2026-11-09).

The title is the largest type in the top quarter of page 1. AREA prints the agreement a
schedule belongs to largest, with the schedule's own name smaller under it, and the
agreement's side is the schedule's too. Smaller header lines don't count. Neither does a
title that only names another form ("Schedule to the …", "Addendum to the …", "attached to
and forms part of …", "for use with …"): it says nothing about whose form this is (2026-11-09).

CREA's national forms sign on a bare "Signed:" line, and the title alone says whose it is:
the seller on the REALTOR® Cooperation Disclosure and Consent Form, the buyer on the
Certificate and Consent of Purchaser. Its "Date:" under it is that signer's. On any other
form a bare "Signed:" is nobody's and nothing is placed (`formSides`, 2026-11-04).

A company client signs by its officer on the "Per: ____ / Authorized Signing Officer(s)"
lines. When every client on the signing side is a company in the reZEN deal (a company
name with no first or last name), Auto place puts their blocks on the Per lines that have
no party heading over them, and leaves the "Seller/Buyer" lines blank. A person, a mix, No
deal or a form without Per lines places as before. Never guessed from "Ltd." in a name
(`companyClients`, 0.4.0). Setting up an uploaded document on Prepare does the same, from
the deal attached on Real Signature's Transaction step; with none attached it places as
for a person.

```mermaid
flowchart TD
  A(["Deal picked, or No deal"]) --> D{"Is the deal buy side or<br/>listing side in reZEN?"}
  D -- yes --> D1["That side's clients sign"]
  D -- "dual, unknown or no deal" --> E{"Is the agent's email on the<br/>WEBForms form or Contacts<br/>as one side's agent?"}
  E -- yes --> OS{"No deal, and the templates or<br/>labels are all the OTHER side's?"}
  OS -- yes --> O1["The form's side signs;<br/>WEBForms' side offered beside it;<br/>one click stops"]
  OS -- no --> E1["That side signs<br/>(both, if on both)"]
  E -- no --> TP{"Do the picked templates have<br/>blocks for one side only?"}
  TP -- yes --> T1["That side signs"]
  TP -- no --> LB{"Do the forms placed from their labels<br/>have signing lines for one side only?"}
  LB -- yes --> L1["That side signs"]
  LB -- no --> FN{"Do the form names point one way?<br/>Listing, Buyer, Seller, Purchaser, Tenant, Landlord,<br/>Cooperation Disclosure (seller)"}
  FN -- yes --> F1["That side signs"]
  FN -- no --> BOTH["Buyers and sellers both sign"]

  classDef q fill:#eaf0ff,stroke:#1d4ed8,color:#1b2433
  classDef out fill:#ffffff,stroke:#1b2433,color:#1b2433
  class D,E,OS,TP,LB,FN q
  class A,D1,O1,E1,T1,L1,F1,BOTH out
```

When placing from labels, the form's title decides whose customer lines and bare
"Signed:" lines are (`formSides`, `pageBlocks`):

```mermaid
flowchart TD
  A(["Form placed from its labels"]) --> T["Title = the largest type in the<br/>top quarter of page 1"]
  T --> O{"Does the title only name another form?<br/>Schedule to, Addendum to, attached to,<br/>forms part of, for use with"}
  O -- yes --> NONE["The title names no side"]
  O -- no --> C{"Customer ... Acknowledgment?"}
  C -- "names a side<br/>(Tenant = buyer, Landlord = seller)" --> CS["Customer lines and their date<br/>go to that side"]
  C -- "names no side" --> CN["Customer lines left for the agent<br/>(the panel says how many);<br/>the Signed and dated line<br/>is the agent's date"]
  C -- no --> R{"Exclusive Buyer / Seller<br/>Representation Agreement,<br/>Cooperation Disclosure and Consent,<br/>Certificate and Consent of Purchaser?"}
  R -- yes --> RS["Bare signing-officer and Signed:<br/>lines are that side's"]
  R -- no --> NONE

  classDef q fill:#eaf0ff,stroke:#1d4ed8,color:#1b2433
  classDef step fill:#f6f7fa,stroke:#c9d1e0,color:#1b2433
  classDef out fill:#ffffff,stroke:#1b2433,color:#1b2433
  class O,C,R q
  class T step
  class A,NONE,CS,CN,RS out
```

## 3. How many on the signing side

An empty slot is one click to delete in Real Signature; a missing one means placing its
blocks by hand. So the fallback is 2, but only once nothing better is known
(`signerCounts`; the WEBForms names from `partiesFromContacts` and `partiesFromFormValues`).

Two copies of one form that each name one different buyer name two buyers, though each
copy alone names one (`namedAcrossCopies`). Before 0.4.0 the panel said 1 there, and the
second buyer's copy went to the first buyer.

```mermaid
flowchart TD
  A(["For the buyers, then for the sellers"]) --> F{"Are names read in WEBForms?<br/>Contacts, or the buyer and seller<br/>lines on Alberta forms<br/>(a run-on line: '(operating as ...)', o/a,<br/>aka, trading as, formerly ... is the<br/>name above it, not another person;<br/>copies of one form each naming a<br/>different person name them all)"}
  F -- yes --> F1["That many"]
  F -- no --> DL{"Does the picked deal list<br/>people on this side?"}
  DL -- yes --> D1["The deal's own count"]
  DL -- no --> TP{"Is a template picked?"}
  TP -- yes --> TS{"Does a picked template have<br/>more than 2 slots?"}
  TS -- yes --> T1["The template's number of slots"]
  TS -- no --> TWO["2"]
  TP -- no --> LB{"Does a form placed from its labels<br/>have just 1 line for this side?"}
  LB -- yes --> L1["1"]
  LB -- no --> TWO

  classDef q fill:#eaf0ff,stroke:#1d4ed8,color:#1b2433
  classDef out fill:#ffffff,stroke:#1b2433,color:#1b2433
  class F,DL,TP,TS,LB q
  class A,F1,D1,T1,L1,TWO out
```

Forms placed from their labels count the lines Auto place found when the forms came over
from WEBForms (`placedSummary` slots; a "Client" line counts for whichever side signs).
They settle the side before the form names do, and one line lowers the number to 1. More
lines than 2 never raise it: BC's contracts print three a side as room, not as three
people (Dan, 2026-11-04; 22 of 178 sample forms change, 9 Nov).

When the forms and the picked deal both count a side and differ, the panel says so under
the Buyers and Sellers boxes, with a button to use the other number (`countDisagreements`).
It never switches the number by itself, and a number typed by hand gets no note.

## 4. Who goes in as a signer

Real Signature refuses the whole document if any signer has a blank email or name, so
those people are left off and named in the panel (`signeesFromDeal`,
`signersWithoutEmail`). If "Add the agent as a signer" is ticked, the agent chosen is
added after them, as the buyer's or seller's agent (`agentRoleFor`). With no template that
names the role, the side decides: the reZEN deal's, else the agent's side in WEBForms,
else the only side signing. When both sides sign and nothing says which agent this is, the
panel asks "You sign as" and Finish waits for an answer; one click stops for it. Before
2026-12-07 the agent was quietly left off instead, and a Customer Acknowledgement (whose
only placed line is the agent's) got no blocks at all.

```mermaid
flowchart TD
  T{"Template names an<br/>agent role?"} -- yes --> TR["That role"]
  T -- "no (No template, Auto place)" --> DS{"Deal's side, or the agent's<br/>side in WEBForms?"}
  DS -- "buy / list" --> DR["Buyer's / seller's agent"]
  DS -- "none" --> ONE{"Only one side signs?"}
  ONE -- yes --> OR["That side's agent"]
  ONE -- "no, both" --> ASK["The panel asks 'You sign as';<br/>one click stops to ask"]

  classDef q fill:#eaf0ff,stroke:#1d4ed8,color:#1b2433
  classDef out fill:#ffffff,stroke:#1b2433,color:#1b2433
  class T,DS,ONE q
  class TR,DR,OR,ASK out
```

```mermaid
flowchart TD
  A(["Each person on the deal, in reZEN's order,<br/>up to the count"]) --> EM{"Has an email?"}
  EM -- no --> OFF1["Left off; the panel says<br/>'has no email in reZEN'<br/>(their slot number is kept)"]
  EM -- yes --> NM{"Has a first or last name?"}
  NM -- yes --> ON["Signer, under their own name"]
  NM -- no --> CO{"Has a company name?"}
  CO -- yes --> ONC["Signer, under the company's name"]
  CO -- no --> OFF2["Left off; the panel says<br/>'has no name in reZEN'"]

  classDef q fill:#eaf0ff,stroke:#1d4ed8,color:#1b2433
  classDef out fill:#ffffff,stroke:#1b2433,color:#1b2433
  class EM,NM,CO q
  class A,OFF1,ON,ONC,OFF2 out
```

### Which signer gets which line

Placed from labels, a side's lines are numbered in reading order, top to bottom and left
to right, and line 1 goes to the side's first signer. When the form has the signers' names
typed under their lines (Manitoba's "Signature of Buyer" with the buyer's name below it),
the names decide instead (`byPrintedNames`): a line naming one of the side's signers is
theirs, and that side's initials and dates follow the same signer. Before 0.4.1 the
deal's order always won, and an agent who typed the buyers the other way round got each
buyer's signature over the other's name (2026-12-10). A name in a PDF's fill-in field counts
as printed (`fieldText` in pdftext.js): an uploaded PDF filled in a viewer keeps it there.

A line whose printed name is nobody signing (`strangerLines`) is still placed, in order, and
the panel says to check whose it is on Prepare (Dan, 2026-12-10). Not when the clients are a
company: its officer's name is printed under its Per: lines and never matches the company's.

```mermaid
flowchart TD
  A(["A side's placed signature lines,<br/>numbered in reading order"]) --> N{"Does the name under each named line<br/>match one of the side's signers,<br/>a different one on each?"}
  N -- yes --> P["Those lines are theirs; lines naming<br/>nobody take the rest, in order.<br/>Initials and dates move with them"]
  N -- "no (nobody named, the same<br/>person twice, two names on one line)" --> O["Line 1 is the side's first signer,<br/>line 2 the second (the deal's order)"]
  O --> W{"Is a line's printed name<br/>someone not signing<br/>(and the clients not a company)?"}
  W -- yes --> WN["Placed all the same; the panel says<br/>to check whose it is on Prepare"]

  classDef q fill:#eaf0ff,stroke:#1d4ed8,color:#1b2433
  classDef out fill:#ffffff,stroke:#1b2433,color:#1b2433
  class N,W q
  class A,P,O,WN out
```

## 5. One signer per copy

When the same form is ticked more than once (by WEBForms' library code, else its name) and
more than one person signs on that side, the panel offers **One signer per copy**: each
copy gets only its own signer's blocks instead of every one's (`oneSignerPlan`, issue #9). A copy
given to the wrong person is signed by the wrong person, so it never guesses. Whose copy it
is comes from its buyer or seller line in WEBForms; when those fields name nobody (a form
whose fields Dotted Line doesn't read, like the Foreign Buyer Ban certificate), from the
copy's own printed text, but only when it names exactly one of the side's signers, a
different one on each copy. The panel
lists who gets which copy before Finish draft; when the names don't settle it, the box is
greyed out, the panel says why, and every copy keeps every signer, as without it.

Every signer stays on every copy, in the deal's slots: Real Signature shares a packet's
signers across its documents, and a copy with Buyer 2 but no Buyer 1 had Buyer 1 filled
back in and its blocks shown as Buyer 1's (Dan's test, 2026-12-07). What differs per copy
is the blocks: the copy's own signer's only (the second buyer's as Buyer 2), taken from the
copy's first signer line (or its own slot's, going in order). The agent's role is untouched. One click stops and hands over to the panel whenever the box would
apply, so the agent always sees the list.

```mermaid
flowchart TD
  A(["Forms picked, deal picked, counts set"]) --> G{"Same form ticked<br/>more than once?"}
  G -- no --> NO["No box"]
  G -- yes --> S{"Exactly one side signs,<br/>with 2 or more people?"}
  S -- "one person" --> NO
  S -- "both sides" --> RB["Box greyed out:<br/>'Buyers and sellers both sign'"]
  S -- yes --> NM{"Does any copy name<br/>anybody on that side?"}
  NM -- no --> EQ{"As many copies<br/>as people?"}
  EQ -- no --> RE["Box greyed out: says why"]
  EQ -- yes --> ORD["In order: copy 1 to the first person,<br/>copy 2 to the second<br/>(box starts unticked)"]
  NM -- yes --> ONE{"Every copy names exactly one person,<br/>who is one of the deal's people<br/>on that side, a different one each?"}
  ONE -- no --> RE
  ONE -- yes --> FORM["By the form: each copy to the person<br/>its own line names<br/>(box starts ticked)"]
  ORD --> LIST["Who gets which copy listed<br/>under the box"]
  FORM --> LIST

  classDef q fill:#eaf0ff,stroke:#1d4ed8,color:#1b2433
  classDef out fill:#ffffff,stroke:#1b2433,color:#1b2433
  class G,S,NM,EQ,ONE q
  class A,NO,RB,RE,ORD,FORM,LIST out
```

A name matches a person when every word of their first and last name (or company name)
is on the copy's line, in any order: "Sample, Jordan A." is Jordan Sample. The agent's own
tick or untick always stands.
