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
3. **Soft credits.** ITEM3
4. **Thank first.** `shared/numbers/nextMove.js` reads mayAsk's hold: a gift waiting to confirm or owed thanks is the move,
   every ask waits, and an ask is never below the last twelve months (a typed one below it says so). The profile has one
   Next line.
5. **Drafts.** `client/src/lib/formDraft.js`, hooked once in the shared wrappers (modalGuard, formLeave): per org, form and
   person, cleared by the form's save, by "Leave without saving" and at sign-out. Reload, Back and a rail link ask "Leave
   without saving? Your changes will be kept as a draft."
6. **After a delete.** ITEM6

**Learned.** A rule that lives in a predicate is only one rule while every total reaches it through the predicate; four
files had rebuilt MONEY from its parts, and the parts did not grow when MONEY did. Derived tables (`FROM (SELECT g.donor_id,
g.amount, …) g`) that project columns by name broke when the rule read two new columns: project `g.*` or the rule's columns.
Two surfaces that disagree by a few dollars are usually reading two tables (gifts and the ledger), not two rules.
