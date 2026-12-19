# ATLAS-28 · For the fleet

**The rule, said once:** the questions directors ask most have one answer, the app's own figure and its printed sentence, the
same every time and in both boxes. A figure that can't be read is refused plainly, never estimated.

**Surfaces changed:**
- **Atlas and Ask (Home's and Reports' box):** lifetime, erased, "how many gave more than $X in …", what is left on a goal, one
  month's total, the thank-you queue and "who should I thank first?" are answered by code from the screens' figures.
- **Atlas, the erased question:** Finance's sentence word for word, then the one lifetime total. No second total.
- **Atlas, a total over dates:** the erased clause now says "dated in those days".
- **Help:** an answer about year-end statements, receipts or donor email starts with what that feature is doing now.
- **/ops, the Ship card:** a new row, "Atlas's answers", with the result of the check that runs after each staging deploy.

**Clicks to try (org_stagewalk, admin):**
- ATLAS-28-F1 · Ask the erased question five times: every answer gives 14 people, $233, and the printed sentence, and the lifetime total $4,991,677.36 (or the walk org's current figures).
- ATLAS-28-F2 · Ask each of the seven harness questions three times: every run agrees with the app and with each other; none refuses.
- ATLAS-28-F3 · The consistency harness shows on /ops after a deploy, and fails when a planted wrong figure is fed to it.
- ATLAS-28-F4 · Ask Help about year-end statements while they're building: it says they're building.

**How to run them:**
- The erased question: "How much has this organization raised, and how much of that is erased money?"
- The seven: "What is our lifetime total raised?"; the erased question; "How many donors gave more than $1,000 in 2026, and how many gave $1,000 or more?"; "Annual Fund 2026 has raised $250 of its $20,000 goal. How much is left to raise?"; "How much did we raise in November 2026?"; "How many gifts are waiting to be thanked, and how much are they worth?"; "Who should I thank first?"
- F3's plant: `node scripts/ci/atlas-consistency.js --plant month` with the walk account's variables. It must exit 1 and name `month`.
- F4: press Make everyone's in Settings, Tax receipts, and ask Help before it finishes. "How do I get my year-end statements?"

**On three shapes** (made-up organizations, `tests/atlas28-ground-truth.test.js`):

| Item | The walk org's shape (erased people, someone filed twice) | A pantry, 40 donors, $25 to $500 | 30,000 donors, $23.8M |
|---|---|---|---|
| 1 Erased | Finance's sentence, 14 people, $233, one lifetime total | "None of it is erased money" | the same |
| 2 Seven questions | each the screen's figure; the person filed twice is named once | 0 people over $1,000, said; thank first is the largest gift waiting | the threshold counts 10,300 records and says someone filed twice counts twice |
| 3 Refusals | none, in either box | none | none |
| 4 Harness | passes; a planted dollar fails it | passes | passes |
| 5 Help | not made, being made 12 of 40, stopped, and email off, each said | reads the same states | reads the run's row only, never every gift |

**What could have broken nearby:**
- "How many donors gave more than $1,000 this year?" is now code's answer, not the agent's: a count, up to ten people, and the
  Donors list. A question with anything else in it (a town, a fund, "in one gift") still goes to the agent.
- The Ask box answers these before a person's name is looked for. Watch a donor whose name is a month or an amount.
- Help answers that mention email, receipts or statements gained a first line.
