# HONEST-6 · Every public page and every count on screen says only what is true

From Jarvis's fleet report of the night of 30 Nov to 1 Dec: the smaller findings left after NUMBERS-13 and HONOR-1. Each
was reproduced on staging as the walker in org_stagewalk (build ff6354a), with Harborlight read by SELECT only.

- **Public pages.** /about's "Prices on the website" was false since /pricing went call-only (23 Nov). A read of every
  public page found more: a seat count (every plan has unlimited users), Drift thresholds "you can adjust" (they are
  constants), a monthly donor "late after a few days" (the floor is 30 days), stage names "you can rename" (fixed, and not
  the four the page named), "a journey never sends anything" (AUTO-1 lets an admin turn on a sending step), "nothing you
  type leaves your browser" (an email for the PDF does), "the log cannot be edited by anyone, including us", Atlas "never
  acts without your yes" (it does small things at once, with Undo) and a /dpa search line in the present tense. Each now
  says what is true. Left for Jonathan: the six-assistant crew section, Mailchimp on the setup call, "hand-sign list" and
  "funded by angel investment".
- **The status page's heading** was worked out in the browser from each latest check, a service with nothing to measure
  counting as up. `server/admin/statusHeading.js` words it from the stored checks the bars draw.
- **Counts that name themselves.** Home's tab counts drafts ready, the rail gifts waiting; each says so. The backlog line
  says how fewer drafts cover more gifts. Acknowledgments read its own sentence once; `fundraising/ackBacklog.js` re-reads
  it on I sent it, Undo and any gift or draft change. The sidebar Tasks badge moved with Undo on staging (not reproduced).
- **Board pack vs the rest.** Board pack and Overview were one rule already (204). Month close counted every row (208: 3
  refund rows and a gift refunded in full); its receipt check now counts gifts, and its file and ledger lines say they are
  rows and lines. Volunteer hours (35 vs 32) was a bug: the page added up its roster, and an erased person's 3 hours were on
  no roster. The page reads the board pack's source now and says hours by people not on the roster.
- **Listed twice.** Osric Ravensmere is the demo's two-record person: an Insights card now tells same-named records apart
  and points at the merge. Ottoline's $6,345 was a line written by the reader MONEY-1 replaced; `server/atlas/misread.js`
  sets such a line aside when read (`scripts/ops/honest6-misread-atlas-readonly.js` counts what remains). Connections
  bucketed file rows by their sign-in word. Home and the pipeline summed "won this year" two ways
  (`shared/numbers/pipeline.js` `closedThisYear` now, one sentence for none).
- **The profile rail** names the gifts the Next banner names. NUMBERS-13 merged mid-build, so its three KNOWN plain amounts
  on Home are figures now (`server/insights/fiveStake.js`: the open ask, else the last 12 months to today, the household's
  when there is one; a Recent gift opens `one-gift`; Today's "Gave $X" opens the person's fiscal year), and fix40's guard
  reads all of Home.
- **Dates and half-typed forms.** "Nov 30" on Dec 1 was next year (and "Feb 30" an impossible date): the nearest such day
  now, the past one within 30 days. The gift form's Back was not reproduced; NUMBERS-11's known edge (any write cleared every
  form's typing) is closed, so only a form's own save clears it.
