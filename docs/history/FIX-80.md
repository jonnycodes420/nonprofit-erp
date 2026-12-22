# FIX-80 · A big import never holds up today's gift, or Home

**Why.** The fleet, staging walk org, night of 21 to 22 Dec: after a 10,000-row import and its undo the queue held 8,527
jobs at 4:17 AM, the oldest 4 h 45 min old at 7:29 AM. The morning's gifts got no thank-you draft for hours, Home's five was
empty and Drift read 0 from 4:04 AM, and `/status` said "Working now" all night. Postgres ran at a full core while the
worker sat nearly idle. Not a new bug from that night's builds.

**What the reproduction found** (`tests/fix80-today-first.test.js`, run on main bff8e940d first):

- Every gift.recorded job had priority 3, an import's and a typed gift's alike, and `handler:insights` 5, so both waited
  for the whole import. On main the typed gift's draft and the rebuilt Insights came 161 s after the gift, after all 1,250
  of the import's jobs (1,250-gift run; red).
- **The slow query was the queue's own claim, not the draft.** An imported recent gift makes one job
  (`handler:thankYouDraft`), and it averaged 132 ms. The slow-statement log for the run was 1,082 claims and 152 s:
  the claim's `pick` walked every waiting row and, for each, counted the org's running jobs again over the 200 candidates
  (1,000,000 sub-counts, 1,366 ms a claim with 5,000 waiting and their org at its cap). Claims in a process go one at a
  time, so that was the queue's speed, and it is the full core with an idle worker. `queueThankYouDraft`'s own reads
  (`giftsUpTo`, the same-day lookup) used their indexes and took under a millisecond with 20,000 deleted people in the org.

**What changed.**

1. **Who goes first** (`jobQueue.PRIORITY`). An erasure's Insights rebuild NOW 0, Insights 1, an undo 2, a person's
   work 3, periodic jobs 5, bulk 7. The relay decides bulk from the event (`outbox.bulkOf`: importId or the import's
   `fromImport`, a history read, a bulk door, or more than 50 people). An import's recent-gift job (`importRecent`) is
   bulk too. A Stripe gift is a person's: a donor's gift arriving live.
2. **The claim** counts running rows once per org, skips an org at its cap before choosing (so one org's import never hides
   another org's work past the 200 candidates), and locks from the candidates: 1,366 ms to 2.9 ms in the same case. Per
   org, bulk takes at most cap - 1 places (one always open to a person), and while bulk waits a person's work takes at most
   cap - 1 too, so steady typing never starves an import. With cap 1 they share it in priority order.
3. **An undone import closes its waiting jobs** (`outbox.closeImport`, first thing in `undoImport`): its events not yet
   relayed are marked relayed with no jobs, its waiting handler jobs are `done` with "Not needed: its import was undone
   before it ran." A job already running finishes and finds its gift gone.
4. **Home after an erasure.** The erasure queues the rebuild at once at NOW (a waiting build is brought forward and up).
   While it is owed, `GET /home/five` answers Drift `{ preparing, count: null }` with "Drift is being worked out again",
   and Home's panel and Drift card say that with no number. Never the deleted answer: nothing stored is read in its place.
5. **A delay says so.** `GET /thank-yous` carries `onTheWay` (`server/outreach/draftsOnTheWay.js`): each gift whose draft
   job has waited past two minutes with no draft, "Draft on its way, queued 12 minutes ago." `ThankYouDrafts.jsx` lists
   them (Communications and the profile's Emails tab). `/status/summary` reads the oldest person-made draft job live and
   says "Thank-you drafts are slow" past ten minutes; it clears itself when that job has run. It names no org.
6. **Indexes** (`server/db/fix80Indexes.js`, built CONCURRENTLY in the background, the LIST-5 way):
   `job_queue_waiting_org` (org_id, priority) WHERE waiting, and `events_outbox_import` (org_id, payload->>'importId').

**Test.** One new suite, `tests/fix80-today-first.test.js` (guards donor follow-up and an erased name): a real 5,000-gift
recent import (1,000 people, in an org with 20,000 deleted people), then one gift typed by hand and one person erased. On
the branch the draft landed in 297 ms with 72 of 5,000 import jobs run, the rebuilt Insights in 619 ms with 80 run; the
import kept running while gifts were typed (135 to 814 jobs in 5 s); the undo closed 3,549 waiting jobs and left none.
Before the fix the same 5,000 jobs took about 11 minutes to drain; after, about 30 s.

**Not done here.** While Insights are owed, Home's five still says "being prepared" rather than showing this week's stored
five from `home_week_five`. With the rebuild now first in line the gap is about a second locally; if staging shows a longer
one, drawing the stored five (minus the erased) during the gap is the next step.
