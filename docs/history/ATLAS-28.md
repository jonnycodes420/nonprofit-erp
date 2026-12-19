# ATLAS-28 · The same question has one answer, and it is the app's

Jarvis, night of 18 to 19 Dec, Bug 2 and idea 6. Class 1 (divergence): one figure, several readers.

- **The erased answer described the books as they were before FIX-66.** `erasedAsk.js` said the $233 was inside Finance's
  total and outside the Donors tab's, and worked the second out by taking $233 off a total that no longer held it. It now
  says `allGifts.erasedLine`, the sentence Finance and Donors print, word for word, beside the one lifetime total.
- **13 people and $173 is most likely a year's share read as the whole.** The clause on a dated total counted the erased
  gifts in those days and did not say so. It now says "dated in those days", and an erased question that names a period gives
  both. The runs themselves were not kept, so this is the likely cause, not a proven one.
- **The early refusals were the Ask box.** ATLAS-27's code readers stood behind `POST /atlas` only. Home's and Reports' box
  (`POST /ask`) never asked them, so it refused the erased and goal questions that Atlas answered. Not a cold cache, a
  timeout or the AI budget.
- **One module both doors read first:** `server/atlas/groundTruth.js`. Seven topics, each the screen's own function, each
  with a plain refusal when the read fails. New: a threshold over a period (`gaveOver.js`, the Donors list's own filter),
  who to thank first (`thankFirst.js`, Home's rule) and two amounts toward one goal (`typedSums.js`).
- **The agent has the same source** (`agent/truth.js`, the `ground_truth` tool). A reply that speaks of erased money without
  reading the line is sent back, and code adds the printed sentence when the model leaves it out.
- **The check on every staging deploy** (`scripts/ci/atlas-consistency.js`) asks seven questions five times in Atlas and
  twice in Ask, against figures read from the screens, and writes `staging/atlas`, which /ops shows. It costs no AI: FIX-44
  forbids a scheduled paid run, and code answers all seven.
- **Help says what a feature is doing now.** Each product registers its feature's state (`server/core/featureStates.js`):
  year-end statements, tax receipts, donor email. A run whose job died reads as stopped, not as being made.
- **Found and closed:** a person who sees only their own people could ask Atlas about erased money and get the
  organization's total. `erased_ask` was missing from the list of organization-wide answers.

**Known limit:** a threshold is the Donors list's, so it is tested on each record. Someone filed twice at $600 and $700 is not
"more than $1,000" until the records are merged. ATLAS-27 noted the same.

Guard: `tests/atlas28-ground-truth.test.js`, 70 checks on three organizations it makes. Against main's code before this build
it fails 47 of them. Planted: one answer's figure changed by a dollar fails the harness and names the question.
