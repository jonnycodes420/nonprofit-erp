# FIX-66 · money tells the truth on every surface

**Why.** Jarvis's night of 17 to 18 Dec: a $5,000,000 gift nobody had confirmed sat inside Unrestricted; a gift dated
Dec 31 counted in December and the fiscal year on Dec 18; Finance's Overview said December was $2,502,923.36 and its Monthly
Breakdown $2,502,913.36; Margaret Chen was "thank first" on Home and "Asked $25,000" on Major Gifts; a soft-credit file landed
as $0 Prospects; a half-filled form was lost on Reload; a deleted donor stayed in lists until a reload.

1. **One counts rule.** `shared/numbers/countsInTotals.js`: a gift counts only when it is confirmed, received (the later of
   its date and its scheduled day is on or before the org's today) and not undone (refunds net it), and its person is
   neither trashed nor erased. money.js MONEY, GIFT, LIVE and LEDGER_LIVE are now built from it, so the readers that already
   used them changed in one place. The hand-built copies (`d.deleted_at IS NULL AND NOT_CREDIT AND SCHED_DUE` in Reports,
   the Annual, campaigns and byYear) now read `COUNTS_ROW` / `PERSON_COUNTS`, and the `counts-rule` ratchet
   (`scripts/ci/countsRule.js`) fails on a new gift total that names none of it. The $10: Overview reads gifts, the
   Breakdown read the ledger, and a gift whose posting was undone (or never posted) is in one and not the other. The
   Breakdown and the revenue cards now add each counted gift not yet posted to its month and say so ("$X not posted yet");
   Cash on hand and fund balances stay the books'. Gifts waiting to confirm sit on a named line, "Waiting to confirm · not
   counted". This reverses HONEST-16 (unconfirmed gifts were "money in every total") and FIX-63 (erased gifts inside
   Finance's total): the erased line is outside every total now.
2. **Mark as unconfirmed.** Admin only, in Record a gift › More, and `POST /gifts/:id/mark-unconfirmed`; the server refuses
   staff (403). The row reads "Not confirmed · not in any total".
3. **Soft credits.** The reader had no role for a soft credit's email: "Soft Credit Email" fell through as a second email
   and was kept as a custom field on the giver, and the credited person was made from the name alone. `shared/giftExtras.js`
   gained `softCreditEmail`; a credit matches by email, then id, then name, so "Okafor, Daniel" lands on Dan Okafor. The
   preview lists each credit under its gift (`server/imports/softCreditLines.js`), people named only as a credit are not
   the file's people, and the Undo header names the soft credits. The fixture `w14-soft-credit.csv` was named in the
   brief but was nowhere on disk; it was written from the defect, with made-up names, at `tests/fleet/fixtures/`.
4. **Thank first.** `shared/numbers/nextMove.js` reads mayAsk's hold: a gift waiting to confirm or owed thanks is the move,
   every ask waits, and an ask is never below the last twelve months (a typed one below it says so). The profile has one
   Next line.
5. **Drafts.** `client/src/lib/formDraft.js`, hooked once in the shared wrappers (modalGuard, formLeave): per org, form and
   person, cleared by the form's save, by "Leave without saving" and at sign-out. Reload, Back and a rail link ask "Leave
   without saving? Your changes will be kept as a draft."
6. **After a delete.** Trashing and restoring a person (one or many) skipped the after-change step, so groups, Home and
   Insights kept counting them; they now run it (`person_trash`, `person_restore`). Major Gifts' portfolios, asks,
   pipeline and Top 100, the profile's status line and Reports' saved list read through `useLive`; saved reports and
   dashboards announce a `report` topic. Paged reads keep each id once (`onceById`). Reads outside live: 181 → 175 files.
   Gift History at $0 and one person three times in Donors were not reproduced; the dedupe is defensive.

**Learned.** A rule that lives in a predicate is only one rule while every total reaches it through the predicate; four
files had rebuilt MONEY from its parts, and the parts did not grow when MONEY did. Derived tables (`FROM (SELECT g.donor_id,
g.amount, …) g`) that project columns by name broke when the rule read two new columns: project `g.*` or the rule's columns.
A predicate that runs per row pays for every function in it: the first DUE ran a regex and a clock per gift and made
/finance/summary twice as slow on 30,000 people; a text compare and an InitPlan for the cutoff made it as cheap as main's.
Two surfaces that disagree by a few dollars are usually reading two tables (gifts and the ledger), not two rules.

## After the first CI run
- The brief's "erased gifts show only in the named erased line" reverses TRUTH-2/ERASE-2/FIX-63 ("their gifts stay in every
  total, as anonymous gifts"). Sixteen suites still pinned the old rule, and `npm run affected` picked none of them: the
  change was in `shared/numbers/`, the suites were about erasure and receipts. Year over year (`byYear.js`), Not yet on a
  deposit (`notYetDeposited.js`) and the year-end reconciliation (`statementRecon.js`) still counted erased gifts; each
  now reads the rule, and the words that said "they stay in your totals" say where they are.
- The ask floor rounds up to a whole dollar, so a floored ask never reads "$375.50"; a household's says "the Okafor
  household's last twelve months", not "household's their".
- An erased person's Last contact was "0 days" once a calendar meeting they were on had started: a clock-dependent red
  on main's code too. Main fixed it at the source the same day (#833, `meetings.js` conversationsWith), so this build adds nothing there.
