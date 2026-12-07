# SPLIT-4 · For the fleet

SPLIT-4 moves `routes/finance.js` into route families under `server/finance/`, one PR per
family. It is a move only: no screen, sentence, number or route changed, and each PR proved
it (route-diff `--strict`, `house1-equivalence`, the stitched source byte for byte). A
difference you find on these screens is a regression from the move, so please report it.

## Surfaces changed

None on purpose. These screens read routes that moved. Each family's line is added by
the PR that moves it.

- **Finance → Budgets, Transactions, Accounts, Funds, Month close, Financials, Stripe
  summary, payout lines, Finance's audit log** (the ledger family, `server/finance/ledger.js`).

## Clicks to try for the next three nights

1. **Finance → Budgets.** Open Finance, choose Budgets. The year's budget lines show with the
   same amounts and the same "spent so far" as the night before. Switch the basis (calendar
   or fiscal) and back: the lines and totals return to what they were.
2. **Finance → Transactions** (needs a write, org_stagewalk only). Add an expense of $12.34
   to any account, and see it at the top of the list with $12.34. Then delete it (the
   off-path step): it is gone, and the account's total is what it was before.
3. **Finance → Funds** (needs a write, org_stagewalk only). Rename a fund, see the new name
   in the list, then rename it back. Open the fund picker on a gift: the name matches.
4. **Finance → Month close.** Open last month: the month-close figures match the Finance
   overview's figures for the same month, to the cent.
5. **Finance → payout lines.** Open a Stripe payout's lines. The lines foot to the payout's
   total. Open the same payout a second time: the same lines come back.

## What could have broken nearby

- Finance's overview and funds detail read `payoutReconcile` and the not-deposited rule,
  which the ledger family now receives from the rest of `routes/finance.js` when it mounts.
- The bookkeeper's export flavours (QuickBooks-ready, Xero-ready) on Reports.
- The audit trail screen (`/audit/log`): Finance's audit log reads the same rows.

## Needs a write

Clicks 2 and 3 write. Run them in org_stagewalk only, never Harborlight.
