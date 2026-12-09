## MONEY-2 · One undo state, every gift audited, the refund that changes the thank-you (2026-12-08)

**Invariant:** one posting has one undo state shared by every screen that offers it; every gift written by any path
appears in the audit log; a thank-you draft always thanks for the gift's amount after refunds.

Eight items from the fleet's nights of 6 to 8 Dec, each reproduced on staging (org_stagewalk) or read in code first.

| # | What the fleet saw | Cause | The one place it is decided now |
|---|---|---|---|
| 1 | Finance offered Undo on postings an import's undo had already emptied | an import's undo deleted the ledger rows and never told the batch; the click "undid" 0 rows | `server/finance/postingState.js`; a statement trigger stamps an emptied batch (`2026-12-08-money2.js`) |
| 2 | giving-page gifts had no audit row and no posting; filter names 'ye', 'at', 'no', 'ledger_post' | the middleware files a request under its org, and a webhook has none | `server/money/giftAudit.js`, called by recordGift; names in `server/shared/auditTrail.js` |
| 3 | a $20 refund of $50 left the draft thanking for $50 | a refund noted the task and never the draft; readers read gross | `server/donors/refundDraft.js`; readers use `NET_AMOUNT` |
| 4 | "page is required." in the Raised through dialog | the drawer's rows route keeps `page` for paging | the source param is `gpage`; boot refuses a source that names `page` |
| 5 | file due dates moved to Dec 31; a $0 Amount with pledge_total set aside | FIX-58's year-end rule applied to the file's own dates | `shared/sheetRead.js` `singleDue(base, own)` |
| 6 | "First gift received" on a 99th gift, never retracted | `gift_count >= 1` of the stored rollup | live counted gifts, exactly one; the profile asks again after a gift changes |
| 7 | Undo refund on card refunds never submitted | the button read `stripe_payment_id`, which the profile's reader dropped | `shared/numbers/refundUndoState.js`, sent on each refund row |
| 8 | thank-yous due before the gift; Cash labelled Stripe | the step counted from today; the line named who opened the thread | `shared/numbers/thankDue.js`, `shared/numbers/giftSource.js` |

## Decisions worth knowing

- **Undone is read, not only stored.** A posting with no ledger row left is undone whether or not its Undo ran, so the
  three staging batches read "Undone" the moment this deploys, with no row change. The trigger stamps new ones with
  `system:gifts-removed`, so the date shows too.
- **The audit row for a gift is written once, by recordGift, only when no filed request will write it.** A person's
  gift is still the middleware's row (the test checks there is exactly one). Routes still write no audit row.
- **Audit names are made one at read time, not write time.** Writing "journey send" for "journey_send" broke two
  readers that query the stored name (`auto1-send`, the email template history). The filter and its list compare
  without underscores instead.
- **Her words are never rewritten.** A draft Steward wrote is restated to the net; one a person changed is marked
  "Amount changed since you wrote this", and the note shows on the queue's row without opening the draft. Undo refund
  restores the draft (write effect `draft_restated`), never a sent one.
- **A capture "call to thank" is dated from the gift too.** Found while proving item 8: the confirm route's call
  branch used `due: today`; capture1 §13 covers both branches.

Tests: real-shaped §M2, fix11-audit-trail §9, thanks1 §6–§7, money4 §2b, import5 §7, capture1 §13, eight fleet repros
(`tests/fleet/W-1207-*-01`, `W-1208-*-01`). Each was run against main and was red there. Repair:
`scripts/ops/money2-repair.js` (dry run by default).
