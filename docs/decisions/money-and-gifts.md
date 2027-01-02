# Money and gifts

Read this when you touch gifts, `recordGift`, funds and methods, attribution, campaigns, the finance ledger, soft credits, tributes, matching gifts, deposits, cheques, pledges, giving sources, fees or refunds.

## Rules
- **`donor_gift_summary` is a cache of the gifts table, written only by the gift writers (through the gifts triggers, in the gift's own transaction), and the gifts table always wins (SPEED-6, `server/money/giftSummary.js`).**
- **`room_rank_store` is a cache of Room to give's ranks, written only by the worker (job `roomRanksWarm`, at boot and every
  ten minutes, orgs of 5,000 people or more), never by a request (SPEED-7, `server/wealth/roomCache.js`).** A process with
  nothing kept starts from it and works out again only the people changed since its xmin; a row for another day is never
  read; the truth check (`surfacesAgree` roomStore) holds it to a fresh whole-org count.
- **A thank-you page finds its gift by its own checkout's payment, never by the address (FIX-271, `server/core/checkoutGift.js`).** One
  rule for a gift and a membership. Not here yet is "on its way"; it never shows somebody's other gift. With Stripe unreachable only a one-time, plain gift is ever matched.
- **A gift counts in a total only when it is confirmed, received and not undone (FIX-66, `shared/numbers/countsInTotals.js`).**
  Four parts, one function (`countsInTotals(gift, asOf)`, SQL `COUNTS_ROW` / `PERSON_COUNTS`), and money.js `MONEY`, `GIFT`,
  `LIVE` and `LEDGER_LIVE` are built from it, so every total that reads them reads it: confirmed (a gift saved through
  "Save anyway?" or marked not confirmed waits for "The amount is right" and sits on the named line "Waiting to confirm ·
  not counted", `waitingToConfirm`, figure `gifts-unconfirmed`); a hard credit, refunds netted; received (the later of its
  date and `scheduled_on` is on or before the org's today, whatever door wrote it: `scheduled.js DUE`); and its person is
  neither in the trash nor erased (an erased person's gifts are on the erased line only, never inside a total). The ledger
  leaves out the line of a gift that does not count. The Monthly Breakdown and the revenue cards hold every counted gift
  in its month, posted or not (`unpostedGifts.js`), so Overview's money in and the Breakdown agree to the cent; Cash on
  hand and fund balances stay the books'. This reverses HONEST-16's "money in every total" for unconfirmed gifts and
  FIX-63's erased gifts inside Finance's total (Jonathan's brief, 18 Dec 2026).
- **An admin can mark a gift not confirmed (FIX-66 item 2, `server/donors/giftUnconfirm.js`).** Record a gift › More ›
  "Mark as unconfirmed" (`markUnconfirmed: true`) or `POST /gifts/:id/mark-unconfirmed`; for orgs whose gifts arrive from a
  sync. Staff never see it and the server answers 403. The row reads "Not confirmed · not in any total".
- **No gift over $100,000,000, by any door (IMPORT-11).** `money.js` MAX_CENTS is the most `toCents` reads. Input over
  it is refused in one sentence ("This gift is over $100,000,000, the most one gift can be in Steward.",
  `parseMoneyOrThrow` code `over_cap`), and `ck_gifts_amount_within_cap` (NOT VALID, so old rows stay as they are)
  refuses the write. A value Steward stored is read with `storedCents` / `storedCentsOr0`, never `toCents(x) || 0`,
  which turned a stored $1,000,000,000 into $0. Old rows: `scripts/ops/import11-over-cap.js`.
- **A typed gift at or above the org's line asks first, whatever is on file (IMPORT-11, SAFE-5, HONEST-16, FIX-63, `shared/numbers/giftOutlier.js`).**
  The line (`lineCents`) is the amount set in Settings ("Gifts that look too big", `orgs.gift_ask_over_cents`), else
  10 times the org's usual large gift (`ORG_TIMES`; the 95th percentile, `TYPICAL`, of its gifts of the last 3 years, `RECENT_YEARS`)
  once it has 10 of them (`ORG_PATTERN`) and never below $25,000 (`LOWEST_LINE`), else $50,000 (`FIRST_LINE`). Never the single largest gift: one giant gift had
  switched the question off for good, three builds running. Scheduled, refunded and unconfirmed gifts, and those of people
  in the Trash, never feed it (`FEEDS`). An org with too little history also asks at 100 times the person's usual gift and
  10 times the largest on file. The answer is a 409 `far_outside`: "This is far larger than this organization's usual
  large gift ($24,000). Save anyway?"; `confirmFarOutside: true` saves it. Saving one never stops the next from asking.
- **A gift saved through that question feeds no ask until a person confirms it (HONEST-16, `shared/numbers/giftCheck.js`).**
  `recordGift` stamps `gifts.amount_asked_at` (the door passes `amountAsked`, from `giftAsks.savedAnyway`). Since FIX-66 it
  is in no total and no ledger figure either (above). Until "The amount is right" on the Giving tab (`POST /gifts/:id/confirm-amount`)
  nobody in the household is asked for anything (`mayAsk.js`, the hold `check`), it is in no suggested ask, no at-stake
  figure and no usual gift, and it is not a gift the next question compares with. An edit to the amount asks and marks by
  the same rule. Gifts saved before this: `scripts/ops/honest16-mark-big-gifts.js` (dry run by default).
- **One gift, one thank-you is one rule, found two ways (FIX-73, FIX-126, `shared/numbers/sameThanks.js`).** `HOLDS` is the one
  text that judges whether a draft is a second copy. A read about one person or a few gifts finds the copies from the row in hand
  (`HELD`). A read about a whole organization finds them in one pass: its statement opens with `WITH ${HELD_DRAFTS}`, the org's id
  is its first value, and it asks `IS_HELD(t, g)`. Never use `HELD` for a whole organization: on old statistics it compares every
  draft with every other. Never change who is held anywhere but in `HOLDS` or `LOOKALIKE`.
- **A read over drafts gets each gift and person by id first and checks the org after (FIX-126, `thankBacklog.js` `GIFTS_OF`,
  `OF_DRAFT`).** With both in one join, a database with no statistics yet reads the whole organization for every draft.
- **The two questions, asked by one step on every door a person types a gift into (SAFE-6, `server/donors/giftAsks.js`).**
  Far larger than usual (above), then already on file (`giftOnFile.js`: a gift of theirs of the same amount within
  7 days, however it came in, and the question names where it came from: "A $20 gift from Stripe on Dec 18 already exists.
  Same gift?" (FIX-73), answered by `confirmOnFile: true`).
  The exact copy is asked first and by every door, whatever the form sent (`askExactCopy`, answered by `secondGift: true`):
  the same person, or a record of the same name, amount and day, **however each was paid** (FIX-81, the import's own rule):
  "This looks like a gift you already have: $250 on Nov 18, by check. Is this a second one?", with "It's the same, don't
  save" and "Save as a second gift". It asks; it never blocks.
  **An odd date is asked about first (FIX-90, `shared/giftDateOdd.js`):** before 1970, or more than a year ahead. "Is January 1,
  1900 right?", answered by `confirmDate: true`, at every door in the table. It asks; it never refuses, since an old gift can be real.
- **A pledge is due on a day somebody chose, and has two questions of its own (FIX-246, `askBeforePledge` in `giftAsks.js`):** an open pledge of the same
  total recorded in the last 90 days or due within 7 days (`secondPledge: true`), and a due year before 1970 or over 20 years ahead (`confirmDate: true`). No door fills in today.
  Typed anyway, a date before 1970 is in the totals and in no rhythm, no "giving for N years" and no next-gift date.
  The step runs before any other refusal (a blank date refused first hid the question from the fleet's $750,000),
  and a replay of the same press (its idempotency key already a gift) is never asked. In the browser every door saves
  through `lib/farOutside.js` `sendAsking`, and the question draws above every sheet (`ConfirmDialog` `CONFIRM_Z`).
  The doors:

  | Door | Server | Asks |
  |---|---|---|
  | Record a gift (Donors, Events, Grants), the profile's Add gift, a meeting's gift, Finance's "log it as a gift" | `POST /donors/:id/gifts` | both (the form sends `askIfOnFile`; an API caller without it is asked far outside only) |
  | Record a gift's + New person (quick add), and its "Use that record" | `POST /gifts/new-person` | far outside; on file for "Use that record" |
  | Log a touch with an amount | `POST /donors/:id/conversations` | both |
  | To confirm (a check, cash or DAF gift photographed or forwarded) | `POST /capture/:id/confirm` | both (far outside before a new person is added; on file after the QuickBooks match, which attaches and writes nothing) |
  | Atlas's Record this gift?, Tell Steward's money card | `POST /atlas/actions/:id/yes` → `POST /voice/memos/:id/cards/:card/yes` → the gift form | both |
  | The deposit sheet | `POST /deposits/commit` | far outside per line (`depositFar.js`); a line already on file is left out by the plan (SAFE-4) |

  Not asked, each with its own rule: imports, Stripe and the giving sources' webhooks, POS sales, QuickBooks,
  recurring and offline-plan payments, event tickets and memberships, auction in-kind, a grant's first payment,
  `POST /api/v1/gifts`, and `POST /agent/instructions/:id/confirm` (no screen calls it).
- **A scheduled gift has no refund until its date (IMPORT-11).** `POST /gifts/:id/refund` answers 409 `scheduled`, and
  the profile shows no Refund button.
- **A removed gift is a change to the record, not something that happened with the donor.**
  DELETE /gifts/:id writes nothing on the timeline: one Recent changes line (write_effects, kind
  `gift_delete`, with the gift's snapshot) and the same sentence on the audit row. Its Undo,
  POST /gifts/:id/restore for 30 days, puts the gift, its ledger line, its cascaded rows and the tasks,
  next step and journey the delete stopped back (`server/donors/giftDeleteUndo.js`). A delete that took
  the gift's refunds too has no Undo. (THANKS-1, Jonathan's call)

- **One gift form, one gift body (GIFTS-3).** New gift and a gift's Edit are `gifts/GiftForm.jsx` in two modes
  with the same fields; both send `lib/giftForm.js` `giftBody()`, and POST /donors/:id/gifts and PUT /gifts/:id
  read it through `server/donors/giftShape.js`. A field one route knows, both know. A picker (campaign, appeal,
  page, soft credit, tribute, match) holds a record only once one is clicked; typed text never picked is refused
  with a sentence, never dropped and never stored as loose text (a campaign sent as words is resolved to the one
  campaign it names, or refused `campaign_not_found`).
- **One list of payment methods (GIFTS-3).** `shared/giftMethods.js`: the choices ("Bank transfer (ACH)" is the
  one name for ACH/EFT/bank transfer), `methodValue` for storing and `methodLabel` for showing. A method nobody
  gave is stored as NULL and reads "Not set"; an old "Needs you" row reads "Not set" too.
- **Anonymous is per gift (GIFTS-3).** `gifts.anonymous`, written by recordGift: public recognition lines
  (`publicGiftLine`), a fundraiser's donor list and a tribute notice say Anonymous; the gift stays the donor's
  in every total, receipt and timeline.
- **Restricted + Unrestricted = Lifetime (LEDGER-2).** A person's split is `shared/numbers/fundSplit.js`: Lifetime
  cut by fund, each gift in exactly one bucket by its fund's restriction. A gift on an unrestricted fund, a gift
  with no fund and the imported total are Unrestricted. A portfolio total is its donors' Lifetime, read live.
- **One default fund (LEDGER-3).** `shared/numbers/defaultFund.js` is the only way code picks the org's
  unrestricted fund: `orgs.default_fund_id` when it names a fund of the org, else the oldest unrestricted
  fund (created_at, then id; retired funds left out). Reads never write; a write path (`ensureOrgLedger`
  with `heal`, Post to the books) stamps it once with `default_fund_by = 'system:defaultFund'`. A default no
  person chose is not a choice: the deposit sheet's and the gift import's blank memo read `CHOSEN_SQL`, which
  ignores a `system:` stamp (BUILD-88b's rule stands). Never pick "the first unrestricted fund" by name or
  with no order; the demo seed reads the same fragment (`DEFAULT_FUND_SQL`).
- **A waiting gift posts through one write (LEDGER-3).** `server/finance/ledgerPost.js` is the only file that
  inserts a gift's ledger row: `statement` inside the gift's own save (FIX-97, below), `postGiftRow(s)` for
  Finance's Post to the books and for a line still owed.
  Post to the books lists `ledgerStatus.js` `waiting` gifts by deposit (`deposit_ref`, else the deposited
  day, else no deposit), posts the deposits she ticks (refused whole if one changed since she looked), and
  stamps every row with its batch (`fin_transactions.post_batch_id`, `ledger_post_batches`), so Undo removes
  exactly that batch. History never posts; imports never post on their own; an org posting through its
  accounting system (`ledger_posting_enabled = false`) posts nothing here. A no-fund gift posts to the default.
- **A fund says both of its numbers (LEDGER-3).** Finance's fund card shows "Received this fiscal year
  (gifts)" (`shared/numbers/fundBooks.js`, Reports' Gifts by fund row to the cent) above "Balance (books)",
  and the gifts waiting to post as a figure that opens them (`ledger-status` source with `fund`).
- **A gift split across funds is one gift (GIFTS-2).** Its lines are `gift_fund_lines`, written only by
  `server/donors/giftFundLines.js`, and they add up to the gift to the cent (`shared/numbers/fundLines.js`
  `linesRefusal`). One gift, one receipt, one ledger row; `gifts.fund_id` is the largest line. Anything that
  sums by fund reads `GIFT_FUND_ROWS` (gifts) or `LEDGER_FUND_ROWS` (the ledger), never `g.fund_id` alone.
- **A refund comes off the funds of the gift it refunds, in the gift's shares, and follows the gift when it moves (FIX-227).** The shares are worked out
  when read (`fundLines.js` `PART`), never stored. Anything that changes a gift's fund or its lines calls `splitFunds.refundsFollow` in the same transaction.
- **A soft credit is worth what was kept of its gift (FIX-213).** Every reader uses `shared/numbers/creditKept.js`; the stored amount is what she typed, and no refund, undo or dispute writes it.
  Only the edit form, the export, moves, merges and Undo read the stored amount. The form names the credit it replaces (`replacesCredit`), so it never drops the others.
- **A page, fundraiser, campaign or event counts its gifts at what was kept, wherever and whenever the refund was made (FIX-215).** Pick gifts by the gift (`refunds.js` `GIVEN`), then sum `KEPT_AMOUNT`
  or list `WITH_REFUNDS`. Nothing public says that money went back. A read by month or year still takes a refund off on its own day.
- **A split gift has two lines or none (FIX-264).** Merging funds joins the parts that meet (`server/core/splitFunds.js`): one left
  is an ordinary gift. Undo splits it again only if its amount, fund and lines haven't changed. A gift an Undo puts back goes through
  `throughMerges`, never straight onto a fund that was merged away. Two budgets or two open asks stop a merge with a sentence; they are never added up.
  An edit checks the gift's fund and parts again once it holds the gift (`giftFundLines.stillFits`). Locks go funds, the merge, gifts.
  A merge and its Undo hold all their gifts before writing one. An Undo leaves a gift that a later standing merge joined, and says so.
- **A fund that was merged away is read as the fund kept (FIX-170).** `server/core/keptFund.js`: every door that saves a fund, or offers one to
  a donor, asks it before its own checks (checkout swaps the fund before it reads the form's list). `recordGift` asks `giftOnKept` first and `settle` last, for a merge
  at that same moment; inside a transaction `holdFor` comes first. A fund retired and never merged is left alone, since there is no other to guess.
- **Every place a fund is named is one list (FIX-170),** `server/core/fundPlaces.js`, columns and JSON both. The merge, its count, its Undo and
  removing a fund read it. A new column or document that keeps a fund goes there: `tests/fix170-merged-funds.test.js` searches the whole database.
  Locks go funds, the merge, gifts, pages. Undo puts back what still says what the merge wrote, and counts what doesn't. While the kept fund is itself merged away, the older merge can't be undone.
- **A merged campaign is the one kept, the same way (FIX-170).** `awayMap` holds both, `CAMPAIGN_REFS` and the same documents are its list, and
  Undo is refused while a later merge holds the kept one. Merges and Undos of campaigns take `campaignTurn` first; `holdFor` shares it. A campaign
  has one page of its own (`OWN_PAGE` in `give/pages.js`): any other page given that campaign is an ordinary one. The gifts that only say its name move too (FIX-124).
- **A gift that says its campaign only in words is given the ID before the name goes (FIX-124).** `server/money/campaignByName.js` is the one lookup, for every
  door: capitals and spaces don't matter, a live campaign comes before a retired one or an email, a merged one is the one kept, and two with one name are
  never guessed between. A rename, a new campaign, a merge, Remove and Delete tie exactly the name through it, and write the ID only. A new route that
  names or renames a campaign calls `renamed` or `made`. Ask whether a gift is a campaign's with `CAMPAIGN_GIFT_OWN`, never "this ID or this name".
  A tied gift that is already in QuickBooks is not a changed gift (`qbo/changed.js` `campaignKnown`).
- **A fund something still names is retired, never deleted (FIX-170),** and the box says which pages and plans still send gifts to it. Pickers for new gifts use `fundsToOffer`
  (`client/src/lib/fundChoice.js`): no retired fund, except the one already chosen on that record. Filters and reports keep them all.
- **Every pledge has its installments (SWEEP-4, FIX-60).** A pledge is written only by `writePledges` /
  `writePledge` (`pledgeWrite.js`), with its installments, from every door: the profile (and API), file import,
  history import (`import-semantics`), To confirm, proposals, grants, event sponsorships and recordGift's
  expected match. Add no new `INSERT INTO pledges`. With no schedule and no cadence it is one installment of the
  whole pledge on its due date; a schedule that does not sum is refused before the pledge is written. Payments
  linked as it is written become paid installments oldest first, each exactly its gift's amount (a shell's
  remainder is undated). `writePledgeInstallments` only rewrites the schedule of a pledge that exists. A history
  import's pledges carry its run id, so Undo import removes them and their installments.
  The pledge and its payments are one transaction: there is never one without the other. (FIX-242)
- **After a meeting, the money goes first and the note last (FIX-242).** The form sends the pledge and the gift through their ordinary
  routes with a key made of the meeting and the person, so one meeting has one of each whoever presses. A changed amount is
  said, never written as a second. The note (`server/outreach/meetingNote.js`) never answers that gift's own thank-you.
- **SECURE-1 (2026-10-28): who may delete money.** A gift, pledge or grant is deleted by the
  person who entered it (`created_by`) or by an admin (`mayEditLogged`), never by another staff
  member. An imported gift (a `system:` actor) is an admin's to delete.
- **Partly a gift moves only the value received (HOME-3).** Review's third choice keeps the gift row at
  the rest (edited as PUT /gifts/:id edits an amount: soft credits and ledger stamp follow, then the recalc
  and `afterChange`), states the value received in `quid_pro_quo_value`/`_desc` with `deductible_amount` =
  the rest, and writes the value received as a Finance line (`source='not_a_gift'`). `insight_reviews`
  (`decision='partly'`, `received`) keeps the row as it was for Undo. Never offered on a raffle row; refused
  on a gift with an active receipt, a payment or a pledge; Undo waits for a receipt issued since to be voided.
- **A receipt is saved for the gift as it is at that moment (FIX-209).** `issueGiftReceiptNow` reads the row again under its lock before it takes a number
  and in the transaction that saves the receipt. Changed or gone since the caller read it: no receipt, `gift_changed` or `gift_removed`.
- **A row put back later goes to what a merge kept (FIX-209).** `server/shared/followMerges.js`: `follow` for a fund or campaign, then `join`, so undoing that merge
  takes the row back too. People: `keptPeople` in `server/donors/manyGifts.js`.
- **A door that takes `gift:<id>` reads the row again with `giftNow` (FIX-209).** A decision on many gifts holds the rows (`FOR UPDATE`, in id
  order) and not 2,000 advisory locks, so a door that trusted what it read before its lock could write over the decision
  (`server/donors/manyGifts.js`). What a gift takes with it by cascade is kept with `goesWith` before the row goes.
- **An imported total is its own figure, never erased (NUMBERS-2).** A total a file (or the quick-add
  form) states with no gifts behind it lives in `donors.imported_*`: total, count, first and last gift,
  source, the day it came in and `imported_through`, the last day it covers. No recompute writes those
  columns. Lifetime = `imported_total` + the gifts dated AFTER `imported_through`; a gift dated on or
  before it is already inside the old total and is never added again. `donorSummary.DONOR_SUMMARY_UPDATE`
  is the one statement for total, count, first and last gift; `recordGift` runs it too (it no longer adds).
  NUMBERS-6: only `shared/numbers/donorTotals.js` runs it (`recomputeStoredTotals`); no other file
  writes total_giving, gift_count or the three gift columns in its own SQL (`scripts/ci/stored-totals-guard.js`),
  nothing writes them at boot, and every CI shard checks the orgs its suites made (`after-battery-numbers.js`).
  A merge folds both imported totals so the merged Lifetime is the two added up. The checker holds this.
  An undated gift is after the import, except one that came with the import that stated the total
  (`donors.imported_import_id`): it is inside that total, so dating it later never moves Lifetime (FEEL-1).
- **One average gift, one retention (NUMBERS-2).** Average = the counted gifts' total (refunds off) over
  the gifts above zero; soft and matching credit rows are not gifts (`figureSources.AVERAGE_WORDS`, measure
  `per_gift`; the `gifts` source maps `mean` to it). Retention = FEP: last fiscal year's givers who gave
  again this fiscal year, gifts above zero, deleted people out (`computeRetentionRate`, the org's own
  year); the same-dates-last-year version is `figureSources.sameDatesLastYear`. The help article
  `how-steward-counts` carries the words; change them in both places.
- **Counting a gift (TRUTH-3).** A gift is counted when it is hard credit above $0 (`shared/numbers/giftCount.js`).
  A $0 or soft-credit row shows in history, labeled, and is never counted, averaged or receipted. Every count,
  average, export and By year reads it.
- **Where a gift stands with the books (TRUTH-3).** Posted (a ledger row carries it), History only (from an
  import, dated before this fiscal year: those books are closed elsewhere and it never posts) or Waiting to post.
  The three foot to every gift (`shared/numbers/ledgerStatus.js`). There is no "not in the ledger" alarm.
- **Funds are a managed list (TRUTH-3).** Near-duplicates are merged by an admin (`server/finance/fundMerge.js`):
  preview, move every reference (`server/core/fundPlaces.js`), retire the others (names kept as aliases), Undo exact. An import asks before
  making a fund that is an existing one in other words (`fundKey`).
- **A check's memo is read, never lost (CHECK-2).** `gifts.memo` holds the memo as written (less the
  bank-number scrub). "in memory of", "in honor of", "IMO", "IHO" become the gift's tribute through
  `checkGiftExtras`, and the thank-you draft mentions it once. "pledge pmt 2 of 4" offers that instalment
  (`recordGift`'s `applyToInstallmentId`), never another one by amount.
- **A joint check is one gift with one hard credit (CHECK-2).** `orgs.joint_gift_credit` says who: the first
  name on the check (default) or the household's primary contact. The other name: a member of the same
  household shares it through the household (derived, nothing stored); another record gets a
  `gift_soft_credits` row (role household); a spouse on file is greeted; anyone else is named and left out.
  The card and the confirm say who got what.
- **No fingerprint of a bank account (CHECK-2).** Matching past checks by account would need the MICR line
  read and a hash a server key can reverse by trying every account number, so it is not done.
- **Deleting a gift voids the tasks that gift created, and only those.** `tasks.source_gift_id` is stamped where
  a gift's ARRIVAL creates a task (the workflow `create_task` and `notify_gift` actions); the delete voids by that
  column, inside the same transaction as the gift row, and writes "Gift removed, thank-you cancelled." to the
  donor's timeline. A task somebody typed has no source gift, so the rule "hand-written tasks are never touched"
  holds by construction rather than by care. Every task READ carries `voided_at IS NULL`. Gift delete is a hard
  delete with no undo; if one is ever added, restoring the gift restores its voided tasks. (FIX-10)
  The journeys a gift started are its tasks too: `cultivation_plans.source_gift_id` (or a gift trigger's
  `gift:<id>`, or a first-gift journey whose person has no gift left) is stopped in the same transaction,
  its open thank-you voided, and the one note says so (`server/donors/giftThanks.js`). (FLOWS-11)
- **Write every gift through `recordGift`, from every door.** Extras (soft credits, tributes, quid pro quo,
  instalment matching, membership renewal) live inside it and are checked before the insert
  (`checkGiftExtras`), so a second INSERT silently skips them all. (BUILD-88a, BUILD-98)
- **An old gift a history read brought in starts nothing.** A caller that reads history (a giving source's
  first read, QBO-IN) passes `history: true` to `recordGift`; a gift dated more than `HISTORY_DAYS` (30) before
  the org's today is recorded and counted everywhere, and starts no gift journey, no sequence and no thank-you
  draft. The rule, the constant and the one sentence the screens show live in `historyGifts.js`. Live doors
  never pass `history`. The two bulk import routes do not go through `recordGift` and start nothing at any
  date. (FIX-36)
- **A gift row always carries a fund and a payment method; the timeline entry links to it.** The
  interaction points at `interactions.gift_id` and holds no copy of the amount. (BUILD-88a)
- **Every gift stamps `fin_transactions` exactly once.** Set `gift_id` and use `ON CONFLICT (gift_id)
  WHERE gift_id IS NOT NULL DO NOTHING`; `uq_fin_txns_gift` enforces it. Never add a second client call. (BUILD-21)
- **A gift, its ledger line and its timeline line are saved together.** `recordGift` writes them, its event and its
  signal in ONE statement, so a server that stops can't leave a gift the books never heard of. The rules it keeps
  (`server/money/giftSave.js`): no new read goes before that statement, because gifts of the same amount wait at the
  gate for it (`giftGate.js`) and `onSaved` opens the gate right after it. The books never cost anybody a gift: when
  POSTGRES refuses a line, the gift is saved without it, the line is tried once more, and a line that still can't be
  written waits under Waiting to post, with `ledgerOwed` or `timelineOwed` on the gift's event. After a lost connection or a
  timeout nothing is sent again, because the gift may already be in. On a bank slip a
  refused line stops the deposit instead: all of it or none (FIX-255). A dispute won back (`putGiftBack`) keeps the
  same rules. The rest of a gift (pledge, split, credits, totals) is still written after it. (FIX-97)
- **Deleting or fully refunding a gift reverses everything in one transaction.** Ledger stamp deleted,
  fulfilled pledge reopened, donor totals recomputed (never decremented). (BUILD-33, FIX attribution)
- **Imported history never stamps the ledger or raises work; only a current-period gift posts.** The
  first read of a giving source is history too (`backfilled_at`). Finance explains the gap
  (`hasUnledgeredGiving`), never a bare $0. (BUILD-26, BUILD-89S)
- **Money from a person, foundation or grant enters through the gift or grant paths.** Finance's manual
  money-in is for non-donor revenue; the form routes a recognised donor or open grant to its flow. (FIX entity-routing)
- **A grant award writes nothing to the ledger and never creates a gift (LEDGER-2).** Like any pledge, its income is
  its payments, each a gift `recordGift` stamps. `stampGrantAward` is gone; un-award still deletes an old auto stamp
  (`source='grant'`) and unlinks (never deletes) an adopted manual row. (FIX entity-routing, LEDGER-2)
- **Count a gift once, on the person whose money it was.** Soft credit is a row pointing at a gift
  (`gift_soft_credits`); no total, ledger or bookkeeper export reads it; reports add it only via `?credit=soft`. (BUILD-98)
- **Gives through is soft credit from an organization's own gifts** (`softThrough.js` `CREDITED_THROUGH`): an explicit
  soft credit at its amount, or the whole gift when the person is linked as the organization's Owner or its program
  officer. Works at credits nothing. The person's Gives through, the organization's Given through it and the
  `gives-through` rows are one table; none of it is in the person's own lifetime. (NUMBERS-8, NUMBERS-9, NUMBERS-10)
- **A soft or matching credit is in no "own giving" figure.** Lifetime, This year and the census's "Their own
  giving" leave credit rows out; the census lines are `creditTotals.js`, the header's two figures. (FIX-49, FIX-51)
- **A matching gift is a pledge on the employer's record, never money.** `pledges.is_match`; excluded
  from late-pledge threads and reminders, because Steward never chases a company. (BUILD-98)
- **A tribute honouree is a record when one exists, otherwise a name.** Imports never invent a record
  for a memorial; the notice module is handed no amount and Steward never sends it. (BUILD-98)
- **Nothing on the deposit sheet is placed by guess.** Five states (SAFE-4 added on_file); an unmatched memo never becomes
  General; a blank memo takes `orgs.default_fund_id` only if someone chose one. (BUILD-88b)
- **The deposit gate is on the server.** `/deposits/plan` writes nothing; `/deposits/commit` re-plans
  and writes from `plan.lines`, never the client's copy; key attachments by line number. (BUILD-88b, BUILD-95)
- **A deposit is saved in one transaction, under the id its sheet made; the same id again writes nothing** (FIX-255).
- **The deposit sheet uses the importer's person match and duplicate rule** (`server/imports/depositKnown.js`). A name
  that matches someone on file is never a new person; the same person, cents and date as a gift on file is `on_file`
  ("Already on file: …"), counts toward the slip, and is written only on "Record it anyway". (SAFE-4)
- **A refund cancels the gift's waiting thank-you as a delete does** (in full: voided; in part: noted), each a
  write_effects effect so Undo refund restores it (`server/donors/refundThanks.js`). (SAFE-4)
- **A gift in the trash or erased waits for no books (FIX-81).** The QuickBooks and Xero waiting lists (`qboSync.js`
  `pendingWhere`, `xeroSync.js` `pendingRowsSql`, and both `undatedWaiting`) read the person through `money.js` `LIVE`, so
  their counts, dollars, figures and syncs leave out a person trashed or erased; a restore puts the gift back. What was
  already sent stays as it was sent, and a refund of a gift already sent still goes. (`tests/books-waiting.test.js`)
- **"On a deposit" is one fragment (FIX-59, NUMBERS-3).** A gift is on a deposit when a deposit run holds it or it
  has a `deposited_on`: `shared/numbers/deposited.js` `DEPOSITED` / `NOT_DEPOSITED`, read by Finance, month close,
  the bookkeeper's file, the deposits file and QuickBooks. Finance's "Imported gifts waiting for a deposit · They
  were already deposited" sets `deposited_on` to the day given, per run or all, on her click, recorded in
  `deposit_marks` for its Undo. `deposit_ref` NAMES a deposit when the bank line is known (a payout id, or
  `sheet:<date>`); it never decides whether a gift is deposited. The files and QuickBooks group by
  `DEPOSIT_NAME` (the ref, else the run, else the day it reached the bank), so a deposited gift is never "not
  matched to a deposit" or "waiting for its payout". Banked money is one list: check, cheque, cash, bank transfer,
  ACH (`BANKED`; month close read a second list before NUMBERS-3).
- **Every giving number has one home (NUMBERS-3).** Money, the fiscal year, lifetime, giving in a span, the
  first and last gift, retained, deposited and a face's totals are `shared/numbers/` (ARCHITECTURE.md, "One home
  per number"). A soft or matching credit row is in no total and no list of gifts; the first and last gift are
  gifts (money above zero), never a refund or a credit row; a span stops at the org's today.
- **The deposits file goes by the day money reached the bank; the gift file goes by the gift's date** (FIX-314, `server/reports/bankDays.js`).
  The bank day is `deposited_on`, else the slip's own deposit date, else the day the slip was saved. A gift on no deposit, or no money, keeps its own day.
  In this file alone a card gift, and a refund out of a payout, sit on the payout Stripe says, whatever day or name a person gave it. What a payout holds
  beyond our gifts less Stripe's fees is its line "Refunds and other changes, from Stripe", so its net is always what Stripe paid out.
- **A payout the bank sent back is not a deposit** (`processor_payouts.returned_by`, asked once a day for 14 days). Its gifts come off it, and the later
  payout that carries the money again holds its lines. A refund of a card gift, and a card gift a person put on a day, wait for their payout too. `stored()` is the one reader, for the file, the match and QuickBooks.
- **A card gift's payout is read for everyone with their own Stripe account** (`server/connections/stripePayouts.js`, hourly, FIX-314). It
  fills `deposit_ref` and `deposited_on` only where both are empty, and never on an imported gift.
- **A cheque read proposes and cannot post; a cheque photo never costs the deposit.** Only box and line
  amounts agreeing to the cent fill an amount; a failed photo is reported by line;
  `gifts.cheque_asset_id` must stay in `collectLiveAssetRefs`. (BUILD-95)
- **A pledge schedule must sum to the pledge; an unpaid sponsor or award is a pledge, never money.**
  A matching payment applies inside `recordGift` from any door; within-10% is not matched there;
  a shell pledge never goes late. (BUILD-88b, BUILD-98)
- **Staff-typed gifts take the org's unrestricted default; donor-initiated gifts that designated nothing
  stay undesignated.** The server names the default (`isOrgDefault` via `ensureOrgLedger`); a refused
  fund id never becomes a different fund. (BUILD-88a)
- **A fund named in an import is a fund.** Match case-insensitively, create the rest unrestricted, and
  refuse a money-shaped cell as a fund name (`fundNameFromCell`). (BUILD-88a)
- **A payment against a restricted award posts to the grant's fund, inside `recordGift`.** Restricted
  remaining is received minus spent; overspent is shown, never clamped to zero. (BUILD-100)
- **Campaign `raised` = gift payments net of donor-covered fees + awarded grants.** Pledged is a
  separate figure, never summed in; a pledge payment inherits the pledge's campaign. (FIX attribution)
- **Retired is a campaign's status (FIX-121).** `fundraisingCampaignRows` sends lifecycle `retired` and `retiredOn`, with no
  days left and no pace. Ask for `active`, never "not ended": a retired campaign is in no active total, count, lead or goal.
  Its gifts stay where they are and stay in the year's raised.
- **A gift counts toward a campaign only inside the campaign's start and end.** Every campaign, goal, page
  and portal total sums through `campaignMatch.CAMPAIGN_GIFT_MATCH` (by id, or the legacy name only when the
  gift has no id; a deleted person's gifts count nowhere). Choosing an out-of-window campaign is refused with
  `campaignWindowRefusal`'s sentence; a date edit keeps the attribution and the gift counts toward nothing.
  `scripts/ops/numbers1-campaign-window.js` clears old ones. (NUMBERS-1)
- **The totals kept on a person are recomputed, never adjusted, by `donorSummary.DONOR_SUMMARY_UPDATE`.**
  Count is gifts above zero; the last gift is by date, then the one recorded last. A soft credit follows its
  gift's amount (`SOFT_CREDIT_RESIZE`). `node scripts/ci/check-numbers.js --org <id>` proves an org to the cent;
  the server runs it nightly, counts only (`numberCheck.js`). (NUMBERS-1)
- **Attribute gifts to campaigns by `campaign_id`, never free text.** Foreign campaign is 404; a giving
  page's own campaign wins over a client-sent one; ambiguous attribution attributes nothing. (BUILD-32, FIX attribution)
- **Goal progress is computed, never stored.** Every thermometer is a live SUM; roll-ups sum top-level
  goals only; an exceeded goal shows `rawPercent`/`over`, the bar uses capped `percent`. (BUILD-21, FIX goals)
- **Goals count donor intent; Reports, Finance, receipts and donor totals count the charged gross.**
  The fee gross-up is server-derived only; a source's processor fee sits in `processor_fee_amount`,
  never `cover_fee_amount`. (FIX attribution, BUILD-89S)
- **Giving sources are read-only, provably.** Adapters get `readOnlyHttp`, not `fetch`; the only POST is
  in `READ_ONLY_EXCEPTIONS`; `sources/stripeSource.js` shares no code or SDK with Steward's Stripe. (BUILD-89S)
- **A payment's day is the organization's day (FIX-204):** a reader gets the time zone and calls `toCivilDate(value, timezone)`; it never cuts a timestamp.
- **A company people connect themselves (FIX-111) is a giving source like any other.** `server/connections/custom/` keeps each message and turns
  it into rows by the fields a person chose; the read, "Same gift?", people, books and Zapier are `syncSource`'s. A message is data: it is never
  guessed at, never changes a gift that is here, and waits for a person when it can't be read. No AI reads one. A name goes in
  `shared/givingNames.js` with how it is known, and no screen calls a company supported until somebody saw a real gift arrive from it.
- **Source de-duplication is provider plus the provider's id, namespaced** (`paypal:…`). Donor match is
  exact email, then the one person of that exact name with no email on file, else a new donor; fund is the
  source default or nothing. (BUILD-89S, CONNECT-2)
- **A payment that looks like a gift already here is a question, never a second gift.** `findSameGifts`
  (`server/connections/sameGift.js`) is the one match, for every source, a file import and the gift form: same person
  (record, email or exact name), same cents, within two days, against any gift this door did not bring in. "Same gift"
  puts the payment's id on the gift that is here, and the gift counts as that source's; "Two gifts" adds it. "Match them
  all" gives the same answer to each one listed, through the same function. (BUILD-92, SQUARE-1, CONNECT-5)
- *"Two gifts" writes what the import would have written.* The question keeps all its row said, and `server/imports/rowFacts.js` writes it
  with the import's own writers: credits, tribute, match, pledge, custom fields, deposited, auction item. A new thing a file can say about
  a gift is added to both `sameGiftFile.js` and there. Who and what it names are read as they are now: a merged person is the
  record kept, one in the Trash is credited nothing, a pledge must still stand. An answer that can make a person, a company or an
  auction holds the import's lock (import, then gate), or two answers at once make it twice. (FIX-163)
- **A door asks and writes inside one gate (FIX-139, `server/connections/giftGate.js`).** The gate is the organization and the
  amount, held until the gift's row is in (`recordGift`'s `onSaved`), not for the totals and books after it: never while Steward reads from Stripe or another company, sends an email or
  makes a receipt. Lock order: **import, then gate, then person.** A giving source takes the import lock first, one gift at a time,
  and asks again just before it writes (`sourceAsksAgain.js`); a gift it couldn't save goes on the waiting list. A donation, or a
  gift a person is saving, never waits for an import, and after 5 seconds is checked and saved without the gate. Waiting never
  takes a pool connection (`server/shared/lockKeeper.js`). arch-check's `gift-gate` fails a door that asks outside it. **The gap
  that stays:** a file import against the form, or against a donation, in the same seconds.
- **A gift another tool sends asks first too (FIX-110, `server/connections/apiSameGift.js`).** `POST /api/v1/gifts` calls the same
  match before `recordGift`. A match answers 202, saves a question (door `api`) and no gift; a check that fails answers 503 and
  saves nothing. A reference (`paymentId`, `idempotencyKey`) belongs to one key and one payment: sent again it is the first
  gift, and on a different gift it is a 409. Compare it with what was sent (`gifts.api_sent`), never with the gift as corrected.
  Gifts wait their turn in the process (`server/shared/inLine.js`), never on a pool connection. Two references from one key are two gifts and never ask. The questions show on one
  card, Zapier's when a key was ever used by Zapier, else API keys', and Home counts them. `POST /api/v1/people` fills blanks
  and never replaces what is there; `kept` names what it left (`server/org/apiInput.js`).
- **A source's first read waits for Import.** `server/connections/firstRead.js` says what has never been read (all of
  it, or the Square locations added since). Until a person presses Import, a check writes nothing, whoever runs it;
  a source that isn't set up has not been read. The preview and the read share `planSourceRows`. (SQUARE-1)
- **Source credentials have no plaintext path.** `shared/secretBox.js` throws without
  `STEWARD_CREDENTIAL_KEY`; rotating the key orphans every stored credential. (BUILD-89S)
- **Square imports nothing until the org names its giving locations or items.** The refusal is loud;
  amounts are minor units; Square stays off the public allowlist until real money has run. Square answers for its main
  location and one year unless asked otherwise, so each chosen location and a start date are always named. (BUILD-95, SQUARE-1)
- **A statement file is a preset on the one mapper, never a second importer** (`shared/sourcePresets.js`).
  A named non-gift movement is refused whichever sign it carries. (BUILD-89S)
- **A donation through Steward's own pages asks first too.** The Stripe webhook calls `server/connections/stripeSameGift.js`
  before it writes a person or a gift. A match is a question, no gift, and a 200; a redelivery adds nothing; a refund or
  dispute meanwhile waits on the question. Either answer runs the webhook's own handler, dated the day the money came. A
  ticket, a membership and an auction win are never held. (CONNECT-5)
- **Money a source gave back reverses its own gift, once.** `server/connections/sourceRefunds.js` writes the same linked
  negative row as "Record a refund" (`refundCore.js`), on the gift carrying the payment's id, matched gifts included.
  `gifts.source_refunds` remembers what the provider has said, so it is never recorded twice, nor again after an Undo. (CONNECT-5)
- **An adapter names its window and its missing step.** The first read names its start, a payment naming only a customer
  has the customer read, and `notConfigured` / `PERMISSION` say what is left to do. (CONNECT-5)
- **A payment Steward saw is looked for until it clears or can be read (FIX-113).** A payment that hasn't cleared, or whose
  amount, day or status can't be read, is a row in `source_waiting` (`server/connections/waiting.js`), never a gift. An
  ordinary check starts from the oldest one's day, at most 60 days back, with the same requests as before. A row is closed
  with what happened (`came_in`, `failed`, `refunded`, `expired`), never deleted. Its count on the card opens its rows.
- **A status Steward doesn't know is not money (FIX-113).** Each adapter names the statuses that mean paid; anything else is
  `unknown_status`. A payment with no status at all counts only where the provider's own documented shape has none. A page
  without its list is a failed check with a sentence, never "nothing new"; a list that is there and empty is fine.
- **One odd payment isn't an outage (FIX-113).** A card needs somebody when two payments can't be read, or when the newest
  one can't. A payment that only hasn't cleared leaves it Moving, with the amount in its sentence.
- **What the one look back finds waits for Import (FIX-113).** Each source connected before is read 180 days back once. What
  that finds is shown on the card and added only when a person presses Import, as history: no thank-you, no journey.
- **A gift a person took out stays out, however far back a check reads (FIX-113).** Deleted, marked Not a gift, taken off as
  the copy in a merge, or on somebody deleted for good: `server/connections/takenOut.js` answers it for `planSourceRows`, so the
  check, the preview, the look back and Import agree. An Undo puts it back as the one gift. A new way to take a gift out
  registers there.
- **Reading further back is only for the payment that waits (FIX-113).** A failure older than an ordinary check would read
  raises nothing, and Import records the refunds its preview showed and no others.
- **Every connection card has one shape** (`shared/connectionCard.js`, `server/connections/cardFacts.js`): Not set up, Set
  up and the step that is missing, or Moving and its last count and day; and Disconnect, which says what it keeps. (CONNECT-5)
- **A card never says nothing is moving while money moves (FIX-92).** A payout on its way, or a payout or charge in the last
  30 days, is moving (`server/connections/stripeMoney.js`): the hourly Stripe check keeps those facts in `orgs.stripe_money`,
  and a card reads them there, never Stripe. A charge nobody has recorded or dismissed stays on Stripe's card, as in Finance.
  Gifts from before the day sending starts are counted as never sent (`booksFacts.js` `unsentOf`), never "Nothing is waiting".
- **What waits and what is older are both said (FIX-151).** The books line gives the gifts waiting and the older gifts never
  sent, never one instead of the other. A gift is in one count only, split at the day sending starts, and each count opens its
  rows. The server writes the sentence in pieces (`booksLines` `parts`), and Finance and Connections draw those.
- **A card says one last activity, and the books cards say what waits, set up or not (FIX-76).** Stripe's "last gift"
  sentence reads the day the newest gift came in (`cameDay`, the same stamp as its "taken" line), not the gift's own date;
  "Usually about…" only when the silence is longer than the usual gap (`status.js` `gapIsReal`). QuickBooks and Xero
  draw the same lines from one function (`status.js` `booksLines`): "N gifts ($X) waiting", funds not mapped, "Next: …",
  before they are connected too, with Connect as the step. Home's Connections card opens Settings, Connections.
- **A deposit opens to its gifts before you post it (FIX-76).** `GET /finance/ledger-post/gifts?key=` lists the gifts of
  one Waiting-to-post row (donor, date, method, fund, amount), footing to the row's cents; opening writes nothing. The
  row's checkbox is its own target.
- **Online money is idempotent in the database.** `uq_gifts_stripe_pi` + `INSERT … ON CONFLICT DO
  NOTHING RETURNING`, with side effects only if a row was reserved. (BUILD-27)
- **Label money honestly.** "Recovered" is only what the failed-card workflow won back (re-engaged is
  separate); say "giving", never "revenue"; optional other income is never summed into giving. (BUILD-26, BUILD-32, BUILD-88a)
- **Read the fiscal year through `orgPeriodBounds`/`finPeriodBounds`, never string arithmetic.** The
  boundary comes from `fiscal_year_start_month` (July default); receipts use the calendar year. (BUILD-86, BUILD-88a)
- **A budget says which kind of year it is, and follows the page's year basis (FIX-60).** Decision:
  `budgets.basis` ('calendar' | 'fiscal') is a nullable column, every new write stamps the basis of the page
  it was set on (Finance's Fiscal Year / Calendar Year switch), and **no row is rewritten at deploy**. A row
  with no basis is a calendar budget and reads as one until somebody sets it again: every old row was set on a
  page that sent no basis and measured it against the calendar year, so that is what it was. The one-slot rule
  is `budgets_account_year_fund_basis` (org, account, year, fund, `COALESCE(basis,'calendar')`), so a fiscal
  and a calendar budget for the same account sit side by side and one never overwrites the other. A fiscal
  budget's `year` is the year the fiscal year ends in (FY 2026–27 is 2027), its window `budgetYearBounds`. An
  org whose year starts in January has one kind of year, so 'fiscal' is stored and read as 'calendar' there.
  The page names its year in the picker ("Fiscal year: FY 2026–27") and, when lines exist on the other kind
  of year, says how many and where (`GET /finance/budgets?shape=page` → `otherBasis`), so an old budget is
  never lost and never compared with the wrong months. Fundraising's budget-as-goal reads only the basis it
  is showing, and the quarterly board PDF only calendar lines. Projections count the budget year's own months
  (`budgetMonthsElapsed`). A zero variance reads "on budget" (`budgetVarianceText`), never "+$0".
- **Every comparison of periods counts the same days, and says which (FIX-60).** A running year is cut at today
  and each earlier year to the same stretch (`orgTime.equalYearSpans`, the same point last year, step by step);
  the sentence names it: "Jul 1 to Oct 30, each year". The 3-year comparison, the annual report, Finance's
  Revenue caption ("vs Jul 1 to Oct 30 last FY", `samePointRevenue`) and the board PDF's quarter (the same
  number of days of the prior quarter) all follow it. Retention keeps last year whole: it asks who of last
  year's donors came back.
- **A gift goes to QuickBooks once, and only where a person mapped it.** `gift_bookkeeping_syncs` is unique on
  (org, gift, vendor, realm_id) and claimed before the call. The sent list belongs to a QuickBooks COMPANY: a
  connection moved to a different company starts empty there, and a mapping chosen in another company is not
  used (its account ids are that company's). Sync all runs in batches of 100 with progress; a payout is never
  split across two batches (FIX-20); the request number and the exact entry are saved before it goes, and a try
  whose outcome is unknown is finished as it was before anything new is made from that gift (FIX-296, `server/qbo/tries.js`).
  A gift changed after it went is listed and updated only by an admin's press (`changed.js`); where every gift stands is `standing.js`'s alone.
  Two people with one name or one email are asked about, never guessed. A gift whose campaign and fund have no account stays in Pending with the sentence, never a default
  account. Nothing is sent until someone presses Sync or the org's admin turns auto-sync on; the per-org flag is
  the founder's until Intuit's assessment passes. See `docs/integrations/quickbooks.md`. (PARITY-2)
- **A gift goes to Xero once, and Xero itself says whether it is there (FIX-317).** One bank transaction per gift, when somebody
  presses Sync or the org's admin turned auto-sync on (`server/finance/xeroSync.js`). Each carries the gift's id as its Reference. A try
  with no answer, or one its server stopped in, is looked for there before anything goes again, at least a minute later: one there
  is this gift's, none means send, two or no answer means nothing goes and Pending says why. Xero's request key is not proof: it
  forgets one after 6 minutes. What Steward says went is what Xero holds; if the gift has another amount by then, the Xero panel says
  so until the two agree. Steward never changes or deletes anything in Xero, and only a try with no answer is looked for.
- **What a pledge has due is one rule.** Due by a day = what the schedule asked for by then, less what has
  been paid (its payments or its installments marked paid, whichever is more), never more than the
  balance. `shared/numbers/pledges.js` `dueOf` (rows) and `DUE_SQL` (the figure sources); Due, Overdue and
  still to come cannot contradict each other or the row. (LEDGER-1)
- **A change moves every figure in the same step.** Gift edit and delete re-read the whole profile
  (`told()`), redraft an unsent thank-you, and run the after-change step. (LEDGER-1)
- **The bookkeeper export must foot in cents before a byte is written.** Mismatch is a 409, nothing
  repaired; the database sum is asked for exactly, not pre-rounded (`bookkeeper.js`). (BUILD-87)

- **A campaign is offered once, by name (LETTERS-1).** "One name" ignores case and spacing (`campaignMerge.KEY_SQL`);
  the gift picker never offers "+ New" for the start of an existing name, hides retired and sent-email rows, and marks
  a campaign with no goal "Draft". Same-name campaigns merge through `server/outreach/campaignMerge.js` (every
  `campaign_id` moves, the merged one is retired, Undo by `campaign_merges`).

### GIVE-2 — the four figures on an online gift
- **Gross, covered, fee and net are four different questions and `shared/giftFooting.js` names all
  four.** A thermometer counts INTENDED (gross minus covered); a receipt, Reports and the ledger
  count GROSS; a bank reconciliation counts NET (gross minus fee). Each is right for its own screen
  and none is right for another's. (GIVE-2 §5)
- **Net is derived, never stored.** A stored net column would be a second opinion about a
  subtraction, and the only thing a second opinion about a subtraction can do is disagree.
  (GIVE-2 §5)
- **The cover-the-fee gross-up is the ORG's rate (`shared/processingRates.js`), and it is the CARD
  rate.** With Stripe Checkout the donor picks a method after the amount is fixed, so the dearer of
  the two is the only one safe to ask for: a donor who then pays by bank transfer has covered more
  than the processor took, never less, and the sentence under the box says so. A percentage is typed
  as a percentage and stored as a fraction, in one place. (GIVE-2 §5)
- **A capped rate needs its own branch.** The naive gross-up is wrong above an ACH cap in the
  expensive direction: a $5,000 bank gift grossed up at 0.8% would add $40 to cover a fee Stripe
  caps at $5. (GIVE-2 §5)

- **A gift READ from QuickBooks is never sent back to it.** `gifts.read_from_vendor` is set in the
  `recordGift` insert and `qboSync.pendingWhere` excludes it. The read only counts lines on accounts the
  org ticked as donations, and never records a line twice (`qbo_read_gifts`, company + txn + line). (QBO-IN)
- **A QuickBooks deposit line with a LinkedTxn is a receipt being banked, not a second gift.** Read the
  receipt; skip the deposit line. A deposit line from Stripe/PayPal/Square is a payout and is skipped. (QBO-IN)
- **A captured document proposes; a person confirms.** A check photo, scan, email attachment or forwarded file is a
  card in To confirm (`capture_items`). Money (gift, pledge, DAF grant, matching gift, stock) is recorded only by the
  confirm tap, through `recordGift`, with the image on the gift; low stakes (an address or email change) apply at once
  with Undo for 30 days. A check's amount is filled only when figures and words agree (BUILD-95). Confirm sends
  nothing: receipts stay the one-click path a hand-typed gift has, and `gift_received` workflows are not fired from it.
  A check QuickBooks already read is the same gift (the image is attached to it). A matching-gift letter is a pledge
  on the employer (`is_match`), linked to the gift it matches. With AI off an emailed attachment is not kept (it
  cannot be told from a logo); an upload or a forward always becomes a card. (CAPTURE-1)
- **A routing or account number is never stored.** No read schema has a field for the MICR line, and every stored
  string from a read is scrubbed; the check image itself is private to the org's staff. (CAPTURE-1)
- **The thank-you time starts from the gifts, not the thank-yous (FIX-94, over CAPTURE-1).** Acknowledgments' line takes every
  gift dated in the last 30 days that counts for a thank-you and says how many are thanked and how many are waiting
  (`shared/numbers/thankLine.js`, on `thankBacklog.js`'s own tests). An average never stands without the waiting count beside
  it. The time runs in whole days on the org's calendar, from the gift's own date, or the day in `gifts.received_at` when that
  is later, to the day in `gifts.thanked_at`; never from `created_at`. Thanked is a sent thank-you or one marked thanked by a
  call or a note, never a receipt (a receipt sets `acknowledgement_sent`, which is why that column cannot be the clock).

- **Pledges are said one way (FUNDRAISING-2).** Still to come, due this fiscal year and overdue are `numbers.pledgeSummary` (pledges-open, pledges-due to the org's fiscal year end, pledges-overdue before today). Fundraising's Overview and Pledges, Home's "Are we on pace?" and each profile's dueThisYear count to the same day; `assertSurfacesAgree` checks all of them.

- **Finance's Overview says giving and the ledger apart (SWEEP-5).** Giving (the gifts: money in this
  month, deposits not yet matched, the twelve months, Needs you) comes first under its own heading; The
  ledger (restricted and unrestricted balances, cash on hand, revenue, expenses, surplus, the monthly
  breakdown, fund balances) comes second. When nothing has ever posted (`/finance/summary` `ledgerEmpty`)
  the ledger is ONE card that says why and what fills it, never a row of $0s. Spending is never drawn in
  an error colour: expenses read ink, a negative surplus or cash on hand reads brass.
- **A gift can belong to an event (GIFTS-1).** `gifts.event_id`, set from the gift form, a gift's edit,
  Snap a check's confirm, each deposit line and the event page's Record a gift (attendee menu or the page),
  validated in the org (`server/events/eventGifts.js`). The importer links a gift whose Event or Campaign
  column names one event exactly; a name two events share links nothing. The event's Raised, the
  attendee's Gift and the profile all read it through `EVENT_GIFT_MATCH`; nothing sums it again.
- **A pledge's schedule is one generator (GIFTS-1).** `shared/depositSheet.js` `generateInstallments`:
  weekly, monthly, quarterly, semiannual or yearly; each installment the even share to the cent, the
  remainder on the LAST. The pledge form, its edit and the grant award step show `scheduleWords` of the
  same rows before saving (`client/src/components/gifts/PledgeSchedule.jsx`). An edit re-plans through
  PUT /pledges/:id/installments, which lays the new plan and re-applies every payment on the pledge
  oldest first (`pledgeWrite.applyPayments`): a payment is never lost to a new schedule. A payment
  against a named pledge auto-applies only to that pledge's oldest unpaid installment.
- **A month-close tick is never vacuous (SWEEP-5).** A gift with no payment method ("Needs you") may be
  a check, so it counts against "Every check is on a deposit", as it does in the bookkeeper's file.

- **A gift from the past pays an open pledge by one rule (FIX-269, `server/pledges/openPledges.js` `choose`).** Exactly an unpaid part's
  amount, given on or after the pledge's day (added, or first due when earlier), not after today; oldest part and oldest gift first,
  each once. Up to 30 days before it is offered, unticked. Every import and first read asks it, and the preview asks the same function.
  A refund, a company's match, an auction buy or a payment of the file's own pledge never does. After an Undo, reminders wait 7 days.
- **A credit in a file is never money (FIX-268, `kindOfWords` in `shared/importRowKind.js`).** A new credit word goes there and in
  `CREDIT_TYPES`. "Matching Gift" on a person's row is asked about, never guessed.
- **A pledge payment applies oldest due first (PLEDGES-2).** A payment against a named pledge marks
  each installment its money reaches in full as paid, oldest due first (`server/donors/pledgePayments.js`
  `relay`); an overage carries to the next installment(s). Rows are never split or re-dated. A gift-form payment above the balance is a question
  (`overBalance`: `extra_gift` or `reduce`), never silent surplus. Write off needs `confirmed: true`;
  a deleted pledge takes its "Pledged" line and collect tasks with it, and Undo brings them back.
- **An offline recurring plan is staff's record (PLEDGES-2).** `offline_recurring_plans`, payments are
  gifts with `offline_plan_id` written by recordGift; Behind after 7 days late. A card plan stays
  `recurring_subscriptions`, the donor's own (`server/donors/offlinePlans.js`).

- **A gift refunded in full is not a gift, on every face (FLOWS-11).** A read that keeps its own credit rule
  uses `giftCount.KEPT(g)` (above $0, not refunded in full), never a bare `amount > 0`. A figure whose rows
  are `counted` pages its gifts only; refunds are listed under their gift (`server/reports/giftRows.js`).
- **Transactions reads the ledger by fund line (FLOWS-11).** `server/finance/ledgerLines.js`, the same
  `LEDGER_FUND_ROWS` cut Fund Balances reads: a split gift is one line per fund, grouped under the gift.
- **Add person takes no gift amount (FLOWS-11).** A gift is recorded through the profile's gift form
  (recordGift). The form's only money box is "Giving before Steward", behind More: an imported total, never a
  gift count or a last gift, and Lifetime says "Includes $X from before Steward".
- **A refund is a linked negative row, never an edit (MONEY-4).** Record a refund (`POST /gifts/:id/refund`, `server/donors/refunds.js`) writes a negative gift through recordGift with `refund_of` and `refund_reason`; the gift stays. Totals net it (MONEY), the count drops only when `refunded_in_full` (GIFT), the receipt is voided and reissued at net, and a Stripe gift refunds in Stripe only after a confirm naming the amount. A gift with a refund can't be deleted. The sums live in `shared/numbers/refunds.js`.
- **A refund is written down once, whoever hears of it first (FIX-205).** Every refund of a gift goes through `saveOnce` (`server/donors/refundOnce.js`): one transaction holds the gift's row, reads again what is on file (`onFile`: refund rows and `gift_refund_facts` together), and saves only if nothing moved. `writeRefund` answers `moved` when it did, and the caller reads again. Nothing asks Stripe while the row is held.
  - Stripe's `charge.refunded` is a total. What is on file covers it: nothing. No refund rows: the gift shrinks or goes, with its fact, by what is not on file yet. Staff refunded part: the missing part is a refund row, "Given back in Stripe", and the gift keeps its amount. One that can't be saved answers 500 (`tellAgain`), so Stripe says it again.
  - The refund window sends `leftCents`, what it showed as left; anything else now is `refund_changed`, before Stripe. After Stripe has refunded, every answer says the money went back or may have. How much went back is Stripe's refunds of the charge added up, never its own total; nothing she types goes to Stripe with the key.
  - Once a refund is saved, nothing after it throws (`refundAfter.js`): what couldn't be done is said in the answer. A receipt is replaced in one transaction (`settleReceipt`, `issueGiftReceipt`'s `replaces`), so one that couldn't be still stands and its line offers "Void and reissue".
- **Campaign is the goal, Appeal is the ask, Page is where it came through (QUICKADD-1).** A gift carries
  `campaign_id` (counts toward a goal, inside its dates), `appeal_id` (the `appeals` table; moves no total of its
  own) and `giving_page_id` / `peer_fundraiser_id`. One org-scope check for the last three:
  `server/donors/giftAttribution.js` `checkAttribution`, read by the gift form route and the deposit commit.
  A campaign made from a gift has no goal and no dates until someone sets them on Fundraising.
- **A new person inside gift entry is one request (QUICKADD-1).** `POST /gifts/new-person` refuses a gift with no
  person, checks the gift, offers a same-name or same-email person on file (409 `possible_duplicate`, answered by
  `useExistingId` or `confirmNew`), adds the person through `addPerson.js`, then records the gift through the
  gift form's own route body (`gifts.js` `giftForm.body`). A refused gift takes the just-added person back out.
  "Same as last" is the browser tab's (`client/src/lib/stickyGift.js`); the server never fills a field for her.
- **Recurring giving lists every active plan (MONEY-4).** Card plans and staff-recorded offline plans, with a Source; MRR adds the offline plans' monthly equivalent (`shared/numbers/offlineMrr.js`) and says so.

- **A negative amount is a refund, and only a refund (INPUT-1).** `recordGift` throws a 400 refusal
  (`server/money/negativeGift.js`) for any negative amount not carrying `refundOf`; the gift form's create and edit
  routes and the ledger's `POST /finance/transactions` answer the same sentence first. A client never strips a sign
  it was typed with: it keeps the minus and says why under the field.
- **What follows a future-dated gift happens on its day (INPUT-1).** The thank-you draft, journeys (and the gift's
  thread) and sequences ask `giftDay.held` first; a scheduled gift writes a `gift_day_holds` row instead, and the
  hourly tick releases it as a gift.recorded event naming only those steps (`only`). A new gift.recorded handler that
  speaks to or about the donor holds the same way.
## Gotchas
- **`normalizeMoney` returns `{value, warn, blank}`, not a number.** Parse through the money seam
  before any `Number()` guard, or "1,000.00" is refused. (BUILD-89S, BUILD-88b)
- **pg serialises NUMERIC as a string.** `0 + "5000.00"` concatenates; sum in integer cents and
  `parseFloat` at the client boundary. (BUILD-100, BUILD-08)
- **A deposit fixture with no org default fund places zero blank-memo lines.** That is `needs_you` by
  design; set a default fund in the fixture. (BUILD-95)
- **The gift-to-ledger stamp no-ops without the '4010' account.** Fixtures must call
  `/onboarding/complete` to seed the chart of accounts. (BUILD-43)
- **Clean up money data with the dry-run scripts, never by hand.** `build88a-dedupe-gifts.js` and
  `dedupe-finance-gift-stamps.js` are dry-run by default. (BUILD-88a, BUILD-21, BUILD-32)

## Where the code is
- `server.js` `recordGift` / `checkGiftExtras` / `writeGiftExtras` — the one gift write and its extras
- `money.js` — the money seam (`toCents`); `shared/importShape.js` `normalizeMoney` — the one money parser
- `shared/giftCredit.js` — soft credit, tribute and match rules
- `shared/depositSheet.js` — the deposit sheet's four-state plan
- `shared/givingSources.js`, `sources/`, `shared/sourcePresets.js`, `shared/secretBox.js` — giving sources
- `shared/restrictedMoney.js` — restricted-award balances
- `server.js` `stampGrantAward`, `ensureOrgLedger`, `fundraisingCampaignRows`, `computeFundraisingPace`
- `orgTime.js` `orgPeriodBounds`; `server.js` `finPeriodBounds` — fiscal and calendar period bounds
- `qboSync.js`: QuickBooks Online sync: the Pending definition, the mapping, sales receipts and deposits (PARITY-2)
- `scripts/ops/consistency-audit.js` — read-only cross-surface reconciliation; run before a pilot goes live

---

The sections below were moved verbatim from the old CLAUDE.md. Build entries they cite live in `docs/history/` (one file per brief).

## Fiscal year (moved from the old CRITICAL WORKING RULES)

- NUMBERS-2: the fiscal year is the org's own (`vocabulary_json.fiscal_year_start_month`, Settings, Your
  words; 1 means the calendar year). `orgTz()` carries it as `fiscal_year_start_month`, so every
  `orgFiscalYearStart(await orgTz(id))` and `finPeriodBounds` honour it; July only when the org never said.
  Year-end tax statements stay on the calendar year. Finance has a fiscal/calendar toggle (localStorage key
  "steward_fin_yearmode", default fiscal).

## Database tables (moved from the old "Database — key tables and columns")

### gifts
- amount, date, type, campaign, notes, stripe_payment_id, campaign_id
- fund_id TEXT — for fund affinity tracking
- payment_method TEXT — how gift was received
- acknowledgement_sent BOOLEAN DEFAULT false

### campaigns (extended)
- briefing TEXT — strategy/talking points, editable auto-save
- goal_amount NUMERIC, raised_amount NUMERIC DEFAULT 0
- start_date DATE, end_date DATE
- Raised is calculated live from gifts where campaign=name OR campaign_id=id

### Finance tables
- fin_transactions — id, org_id, date, description, vendor_donor (TEXT display name), amount, type (income/expense), account_id, fund_id, notes, receipt_url, is_sample, **donor_id** (nullable — added BUILD-09; the donor this row came from, for link-through; expenses/manual entries have none) and **source** (`manual`|`gift`|`online`|`import`, default `manual`, added BUILD-09; how the row entered the ledger — badged in the unified Transactions view) and **gift_id** (nullable, added BUILD-21; the gift this row was auto-stamped from — manual/expense rows have none) and **grant_id** (nullable, entity-routing FIX 2026-08-04; the grant whose award this row books — see "Finance entity-routing"). `source` also takes `'grant'` (the award auto-stamp). NB: earlier docs claimed fin_transactions had no donor_id; BUILD-09 added it. Indexes: `idx_fin_txns_org_date`, `idx_fin_txns_org_fund`, the partial-unique `uq_fin_txns_gift (gift_id) WHERE gift_id IS NOT NULL` (db.js) that enforces "every gift stamps the ledger exactly once" — see "Home hero · Funds crash · gift double-stamp (BUILD-21)" — and its grant twin `uq_fin_txns_grant (grant_id) WHERE grant_id IS NOT NULL` ("a grant award stamps the ledger exactly once").
- fin_accounts — id, org_id, name, type (checking/savings/credit), balance, institution
- fin_funds — id, org_id, name, balance, target, restricted (boolean), description
- fin_budgets — id, org_id, category, amount, period (monthly/annual), fund_id
- budgets — id, org_id, account_id, year, amount, fund_id, basis (FIX-60: NULL reads 'calendar'; unique on org, account, year, fund, basis)
- fin_audit_log — id, org_id, table_name, record_id, action, changed_by, changed_at, old_values, new_values
- LEGACY (do not use for new Finance UI): `financials` (monthly pre-aggregated rows) + `funds` (old fund balances), served by `GET /financials`. `Finance.jsx`'s Overview subtab used to read fund balances + monthly breakdown from this legacy pair via the `data.financials.*` prop, which had diverged from the live `fin_*` data shown on every other Finance subtab. Fixed: Overview now derives from the same `/finance/funds` + `/finance/transactions` state (`fundBalances`, computed client-side as income − expense per fund) that the rest of Finance already uses — including the 6-Month Forecast / Risk Analysis AI prompts. The `financials`/`funds` tables and `GET /financials` route still exist but should be treated as legacy/unused going forward.

### Finance (reintegrated) — BUILD-09, 2026-07-17
Finance was hidden by the 2026-07-12 pivot; BUILD-09 **un-hid it AND rebuilt it to current design standards with Stripe woven in** (redesign-and-rewire, not just an un-hide — it predated the five-color rule, the sidebar shell, SectionTabs, and the load-test index discipline). `Finance.jsx` takes `isReadOnly` + `onNavigate` from App.jsx.
- **Nav**: `Finance.jsx` is `SectionTabs` (`components/shared.jsx`) with six sections — **Overview · Transactions · Funds · Budgets · Accounts · Audit Log**. The old internal "Reports" subtab was dropped (financial reports live in the Reports tab — Overview's "Gifts by fund →" cross-links there via `onNavigate("reports")`); the redundant "Donor Giving" subtab was dropped (Reports' Top Donors covers it). Five-color palette only: money-in = greenMid, money-out = terracotta, restricted fund = gold — every prior blue/purple/orange/red/pink is gone. Narrative-first `PageTitle` sub ("You're operating on $X across N funds…"), warm empty-state voice per subtab, `isReadOnly`-gated add/edit buttons (standard RO tooltip).
- **Money in (Overview)** — `MoneyInStrip` fetches `GET /finance/stripe-summary` (requireAuth): connected-account **balance** (available/pending) + **last 5 payouts** (amount/date/status), org-scoped strictly by the caller's `orgs.stripe_account_id`, **5-min in-memory cache per org** (`stripeSummaryCache`), graceful `{connected:false}` (warm "Connect Stripe →" prompt deep-linking to Settings→Giving) on no-account / no `STRIPE_SECRET_KEY` / any Stripe error — never 500s the tab, never touches platform billing (`/billing/*`). Payout↔gift reconciliation is deliberately NOT built (a note points staff to the online gifts in the ledger; full reconciliation is future work).
- **Unified ledger (Transactions)** — one `fin_transactions` row per gift as before (no new insert path → no double-count). Every gift→ledger sync path now stamps `donor_id` + `source`: the Stripe webhook `payment_intent.succeeded` → `online`, `POST /donors/:id/gifts` → `gift`, both bulk gift-import paths → `import`, `POST /finance/transactions` → `manual`. The ledger badges the source and links `donor_id` through to the profile (`onNavigate("donors",{selectDonorId})`); filters by type/source/fund/year. `GET /finance/transactions` returns `donor_id`/`source` via `ft.*` and its `donor_id` query-param filter now resolves (column exists).
- **Write-gating**: `checkWriteAccess` added to all fin write routes — `POST/PUT /finance/accounts`, `POST/PUT /finance/funds`, `POST /finance/transactions`, `POST /finance/budgets` (a read_only org gets 402). `DELETE /finance/transactions/:id` stays ungated per the DELETE-routes convention. Reads never gated.
- **Explicit non-goals** (unchanged from the build brief): full payout↔gift reconciliation, accounting exports (QuickBooks etc.), budget-approval workflows, resurrecting the legacy `financials`/`funds` tables or the old internal Reports subtab, any platform-billing surface inside Finance.
- **Verified**: `tests/finance-reintegration.test.js` — 23/23 against a local scratch server + Postgres (schema columns + indexes, stripe-summary disconnected/org-scoped shapes, gift→exactly-one-ledger-row provenance with source+donor_id, manual=source, donor_id filter, write-gating 402 on a trial_expired org with reads still 200 and DELETE ungated, org isolation). The **connected** stripe-summary branch (real balance/payouts) is an optional leg gated on `STRIPE_TEST_KEY`+`STRIPE_TEST_ACCOUNT` — not exercised in the dev environment (no creds). Local visual pass driving the real UI (login → Finance → Overview Money-in strip → unified ledger source/type/fund badges) at desktop width; the mobile screenshot-matrix re-run against prod is still owed post-deploy.

#### Overview credibility + copy — BUILD-10 Part 3, 2026-07-17
Every number on the Overview is now mutually consistent and honestly scoped — the fix for a treasurer seeing numbers that can't both be true (a ~$626k Cash on Hand next to a ~$5k current-period ledger, a headline that repeated the period-net twice, and a Monthly Breakdown that ignored the fiscal basis and rendered a wall of $0 bars).
- **No `fin_accounts`/starting-balance model exists** (the accounts table is `accounts` — chart of accounts only, no balance column). Cash on Hand is **already 100% ledger-derived** (`Σ all income − Σ all expense`, all-time). So the spec's Path R (reconcile account starting balances) and Path S (edit/exclude a seeded balance) were both **N/A** — there is nothing to reconcile or exclude. **Chosen: Path L (Label + reconcile-by-construction)** — Cash on Hand equals the ledger by definition; the defect was that it sat *unlabeled* next to current-period revenue. Do not add an account-balance data model here without new direction.
- **`GET /finance/summary` is the single Overview endpoint** (org-scoped via `req.user.orgId`). One FY definition — the July-1 rule via the new `finPeriodBounds(yearMode, offset)` helper (offset 0 current, -1 prior; identical boundary to `/dashboard/my-stats`/Reports, no second definition introduced). It now returns, alongside the existing `cashOnHand`/`ytd*`/`netSurplus`: `priorRevenue`/`priorExpenses`/`priorNet` (prior period, same basis), `monthly` (current-period months in **basis order — Jul-first under fiscal**) + `monthlyLabel` (`"FY 2026–27"` fiscal / `"2026"` calendar), all-time per-fund `fundBalances`, and `activeFundCount` (funds with a txn in the **current period**). `cashOnHand` stays all-time and basis-independent.
- **Headline** (`financeHeadline` in Finance.jsx) degrades gracefully: figure = current-period revenue "across N funds" (N = active-in-period, not total-ever), delta vs the **prior period of the same basis**. Guards: no prior history (`prior<=0` OR `delta===current`) drops the comparison clause; a fully-empty period yields a warm empty-state sentence; **the same number never appears twice in one sentence**. `fmtFull` used throughout.
- **Stat cards carry scope captions** — Cash on Hand is labeled `"All-time · income − expenses"` (the reconciliation a treasurer can verify by hand); the period cards carry the period label. **Fund Balances card is now all-time cumulative** ("Cumulative — all money in minus out, since inception"), so **Σ fund balances = Cash on Hand** (reconciles exactly; a negative fund renders terracotta). **Monthly Breakdown follows the basis and collapses empty months** into `"No activity yet in the other N months."` (never a wall of $0 bars).
- **Demo-data coherence fix**: the demo org's $626k was inflated by **76 orphaned gift-sync `fin_transactions`** (all dated 2025-12-31, `donor_id=NULL`, one 2026-06-12 batch, don't match the ~$162k of real donor giving — left behind when test donors were purged; purge-trash leaves `fin_transactions` untouched). Removed via `scripts/once/fix-demo-finance-ledger.js` (committed, **idempotent, dry-run by default**, `--apply` to execute; exports the rows to `docs/demo-finance-orphans-removed-*.json` first, deletes via the audited admin API). Demo now: Cash $6,202 = Σ fund balances; FY 2026–27 revenue $5,002, no prior-FY history → headline clause dropped; calendar shows a believable "down $60,348 from last year." **Note: demo `fin_transactions` are illustrative and must stay coherent with the ledger — don't reintroduce bulk rows that don't reconcile.**
- **Verified**: `tests/finance-overview.test.js` — 33/33 (reconciliation `cashOnHand = Σledger` and `= Σfundbalances`; period vs prior split both bases; fiscal monthly starts Jul + `FY YYYY–YY` label; calendar Jan-first; empty-month collapse + "other N" count; `financeHeadline` guard cases incl. degenerate/empty/no-history; active-in-period fund count; org scoping). Crisp screenshots (deviceScaleFactor 3, ≥2× bar asserted) via `scripts/finance-overview-capture.js (removed by ARCH-1)` → `docs/finance-overview-2026-07-18/` (fiscal, calendar, accounts). No new write route added, so nothing new to `checkWriteAccess`-gate; the seed fix deletes via the already-`requireAdmin` DELETE route (ungated per DELETE convention).

### Fundraising (BUILD-11) — 2026-07-18
The money-moving home. A tab (`components/Fundraising.jsx`) that organizes and elevates fundraising primitives that already existed (org goals, campaigns-with-goals, giving pages) into one world-class command view, plus the one net-new primitive that makes the landing hero honest: a **campaign Goal (target + thermometer + pace)**.

- **The Goal model is computed, never stored.** There is NO `raised` counter anywhere in this feature. Every thermometer is a live `SUM(gifts)` at read time (`fundraisingCampaignRows()` matches gifts by `campaign_id OR campaign`-name text, same as `/campaigns/:id/progress`), so a total can't drift from reality. `computeFundraisingPace(raised, goal, startDate, endDate)` (server.js) is the shared pace/thermometer math and **degrades gracefully**: no goal → `percent:null` (no thermometer, caller shows totals); goal but no dates → progress with `paceState:null` and no "days left"; goal met → `paceState:'met'` (celebratory); goal+dates+elapsed → `on_track`/`behind` vs `expected = goal × elapsed/total`. Lifecycle (`upcoming`/`active`/`ended`) is derived from dates — the email-`campaigns.status` column is NOT repurposed.
- **A "fundraising campaign" is a `campaigns` row with `goal_amount` set (>0).** No new table — it reuses the existing dual-purpose `campaigns` table (the same one Communications uses for email). A campaign with no goal is a pure email campaign and is excluded from the Fundraising tab entirely. Creating one here inserts a `campaigns` row with `status='draft'`, empty subject/body — it can later grow an email in Communications, or not.
- **Routes** (all org-scoped): `GET /fundraising/overview` (active org goal + pace, this-period momentum vs prior period via `finPeriodBounds` — one FY/period source of truth with Finance, campaign + giving-page rollups, recent gifts), `GET /fundraising/campaigns` (each goal'd campaign with live raised/donorCount/pace, batched — no N+1), `POST`/`PUT /fundraising/campaigns[/:id]` (`checkWriteAccess`-gated; name + goal + optional dates; 400 on missing name / non-positive goal). Reads never gated. Giving Pages tab reuses the existing `GET /giving-pages` (CRUD stays in Settings — one source of truth; the tab surfaces live thermometers + QR/embed + deep-link to Settings→Giving). Funds tab is a cross-link to Finance Funds (no duplication). `adaptData` now carries `org.org_slug` (added for the giving-page share links).
- **Deliberately deferred (NOT built overnight, and why):** peer-to-peer, events/ticketing, auctions, raffles, memberships, shops. Each is the competitors' surface area but a multi-day build with real money/edge-case risk; shipping half of one is worse than not having it. Scope was **organize + elevate what exists + the cheap honest Goal primitive**. (P2P fundraising infrastructure *does* already exist at the data layer — see "Peer-to-peer fundraising" — this tab just doesn't surface a P2P management UI yet.)
- **Demo seed**: `scripts/once/seed-fundraising-demo.js` — idempotent (no-op once the campaign has raised>0), goes through the real API, seeds ONE coherent arts campaign ("Spring Studio Scholarships", $9,800 of $15,000, on-track) on real demo donors so the Overview tells a true, attractive story. **Defaults to LOCAL** (`BASE=http://localhost:5601`); running against prod writes real demo gifts and is a deliberate opt-in (`BASE=<railway> DEMO_EMAIL=… DEMO_PASSWORD=…`). The landing hero (Build B) is meant to be captured from this live Overview.
- **Verified**: `tests/fundraising.test.js` — **34/34** against local scratch server + Postgres (goal pace math incl. on_track/met/behind/null degradation, raised = Σ attributed gifts recomputed-not-stored, no-goal campaign excluded, giving-page rollup, write-gating 402 on a trial_expired org with reads 200, POST validation 400s, org isolation). Crisp screenshots (deviceScaleFactor 3, 4320×3000 desktop / 1170-wide mobile) at `docs/fundraising-2026-07-18/` (overview, campaigns, campaign-modal, pages, funds, overview-mobile).

### Donor-covers-fees (BUILD-08 Phase B — 2026-07-17)
Optional "Add $X to help cover card-processing costs" checkbox on the public donate flow (all three page types — org-wide, Giving Page, peer fundraiser — one implementation in `Donate.jsx`, since they share the form).
- **`orgs.cover_fees_enabled BOOLEAN DEFAULT true`** — org-level switch, admin toggle in Settings → Giving Pages (`CoverFeesCard`, saves via `PATCH /orgs/:id {coverFeesEnabled}`; that route now skips its profile-fields UPDATE when the request carries none of them, so a toggle-only PATCH can't null the org's mission/website). Default on for all orgs; the donor-side checkbox itself is **unchecked by default** — nothing is added silently. How it starts is the org's own setting, `orgs.cover_fees_start_checked` (`BOOLEAN NOT NULL DEFAULT false`, the same card in Settings), read on every form and the editor preview through one hook, `client/src/lib/feeBox.js`. Offering the box (`truth.fee`, `coverFeesEnabled`) never says how it starts; a form that seeds its own box is red in `tests/give3-pages.test.js` §10. (HOTFIX-FEE: the four looks seeded it from "the box is offered", so donors were charged the fee by default.)
- **Gross-up is server-derived, never trusted from the client**: `POST /donate/:orgSlug` accepts only a `coverFees` boolean; `coverFeesGrossUpCents(net) = ceil((net + 30) / (1 - 0.029))` (standard Stripe card rate) computes the charged amount. `Donate.jsx` has a display-only copy (`grossUpCents`) that the committed suite keeps in lockstep with the server's by parity sweep. Works for one-time AND recurring (the recurring price is the grossed-up amount). Session metadata records `cover_fees`/`base_amount_cents` for reference only.
- **The full charged amount IS the donation** — the webhook's gift insert uses `pi.amount_received`, so the gift row, donor totals, and the auto-issued tax receipt all record the grossed-up total. No fee itemization anywhere.
- **INTEGER→NUMERIC money migration came with this**: `gifts.amount`, `donors.total_giving`, `donors.last_gift_amount` were INTEGER since the original schema — any cents-carrying online gift (a $50.50 custom amount, or every covered-fees total) made the webhook's INSERT throw and the gift was **silently lost** (Stripe got a 200, no retry). Found live by the Phase B suite. db.js migrates them via guarded DO blocks (only ALTERs while still integer — ALTER TYPE takes an exclusive lock + rewrite, so it must not run every boot). Client adapters (`adaptDonor` in api.js, DonorProfile's gift fetch) now `parseFloat` these since pg serializes NUMERIC as strings.
- `donateLimiter` now honors `DISABLE_RATE_LIMIT=1` like the general/login/register limiters (local suites hit /donate repeatedly).
- **Verified** (tests/cover-fees.test.js — committed): 24/24 against local scratch server + REAL Stripe **test mode** (needs `STRIPE_TEST_KEY` sk_test + `STRIPE_TEST_ACCOUNT`, a charges-enabled test connected account; `FULL_E2E=1` + `stripe listen --forward-connect-to` adds the end-to-end leg). Covers: client/server math parity sweep, all three public endpoints exposing the flag, covered $50 → real Checkout Session of 5181¢ (verified via Stripe API) with metadata, uncovered → 5000¢, client-sent totals ignored, recurring $25/mo → 2606¢/mo subscription, toggle-off hides AND refuses server-side, no-clobber PATCH, and a REAL 4242-card checkout completion → webhook → gift row $51.81 → auto-receipt $51.81 → donor total $51.81. Screenshots: docs/cover-fees-2026-07-17/.

## FIX-65 · a search box takes an amount (17 Dec 2026)

- **Transactions' search reads an amount first** (`shared/numbers/amountQuery.js`): "250", "$250.00" or "1,250.50" is
  that many cents exactly, "250-300" (or "$250 - $300", "250 to 300") the range with both ends; anything else searches the
  words. Cents come from the digits typed, never a float; a line's amount is the size it shows (`lineView`), so a $250
  refund is found too. A new box that searches money uses this parser and says so in its placeholder.

## FIX-70 · Amounts as typed, unconfirmed gifts, and a page's progress (2026-12-19)

- **A money box keeps what was typed and refuses what is not an amount.** `components/inputs/AmountInput.jsx` is the one box and
  `readTyped` (`shared/numbers/amount.js`) the one reader. `server/money/typedAmounts.js` checks the same on the server, by field
  name: a new money field with a new name is added to its list. Guard: arch-check `raw-amount-input`.
- **A gift nobody has confirmed counts, ranks and suggests nothing.** Every read that sums, ranks or suggests takes
  `countsInTotals.js`. The `bare-gift-rules` guard sees largest, average, median and top-of-list reads too. Confirming the gift
  releases the follow-ups it held back.
- **A giving page's goal, raised and givers are `shared/numbers/pageProgress.js`.** A page linked to a campaign shows the
  campaign's; any other shows its own. No goal, no bar.
- **A started gift that was finished stays finished (`gift_starts.closed_at`),** even if the gift is voided later. The Thread
  shows one step with the dollars still unfinished, over the same 60 days as the list.
- **A Stripe charge that is no gift is said in Finance, to its own organization (FIX-86).** The hourly check keeps it in
  `stripe_unrecorded`; `server/finance/unrecordedCharges.js` records it through `recordGift` or remembers "Not a gift". Every
  read and write names the signed-in person's org.
- **An installment on a slip is always paid through its pledge (FIX-270).** `buildDepositPlan` looks the answer up; the slip then settles the pledge.
- **A gift goes on one deposit, and Undo is on the deposit (FIX-86).** `server/core/deposits.js` is the one place that
  puts a gift on or takes it off. A deposit's total is its gifts', to the cent, and a $0.00 deposit is refused.

## FIX-130 · What a gift says about itself (2026-12-28)

- **For a way of paying, the method decides the type.** One rule, `storedGiftType` (`server/money/giftTypeStored.js`, the words in
  `shared/giftMethods.js giftTypeFor`), at every door that saves or edits a gift: `recordGift`, `recordGifts`, the edit, both file
  imports, the sample gifts, the gift form and the repair. Stock, in-kind, matching, pledge payment, refund, auction, one-time and
  any word Steward doesn't know are kept. A new door that writes `gifts.type` asks it.
- **Whether a gift paid an installment is the pledge's to say** (`PAID_AN_INSTALLMENT`, `server/core/incomeKinds.js`), never
  `type = 'pledge payment'`: a check or a card paying one keeps its own type.
- **A gift saved by hand says so, and says what became of its thank-you (FIX-103).** Every door that saves one calls `saySaved`
  (`SavedGift.jsx`); the words are `shared/savedGiftWords.js` and the state is `lettersFor` (`thankBacklog.js`), never a second
  rule. An open thank-you is drawn by one component, `ThankYouOpen.jsx`, in the tab and in the window.
- **A screen says "To thank" only when the one rule says so (`thankBacklog.js WAITING`), never because a read failed.** A read
  that fails says nothing and is logged.
- **An archived organization's gifts are still recorded, and its books wait for a person (FIX-203).** A new background job asks
  `server/orgs/asleep.js` before it lists an organization. Auto-sync leaves every gift, refund and register sale dated before Restore, and
  the whole payout it is in, because it may have been typed in by hand. Sync, Sync all and Skip take them.
