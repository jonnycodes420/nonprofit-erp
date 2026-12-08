# SPLIT-4 · For the fleet

SPLIT-4 moves `routes/finance.js` into route families under `server/finance/`, one PR per
family. It is a move only: no screen, sentence, number or route changed, and each PR proved
it (route-diff `--strict`, `house1-equivalence`, the stitched source byte for byte). A
difference you find on these screens is a regression from the move, so please report it.

## Surfaces changed

None on purpose. These screens read routes that moved. Each family's line is added by
the PR that moves it.

- **Finance's overview: the restricted position, the month's figures and the rows behind each,
  imported gifts marked deposited (and its Undo), and the funds detail** (the overview family,
  `server/finance/overview.js`).
- **Finance → Budgets, Transactions, Accounts, Funds, Month close, Financials, Stripe
  summary, payout lines, Finance's audit log** (the ledger family, `server/finance/ledger.js`).
- **Home's meetings, the "Before your meeting" card, a person's Relationship tab, Calendar,
  logging or booking a visit, Moves' meetings by staff** (the meetings family,
  `server/finance/meetings.js`).
- **Settings → Connections → the email tool (Mailchimp, Constant Contact): its audiences,
  mapping, preview, sync, and Communications' campaigns from the tool with their people**
  (the email tool family, `server/finance/emailMarketing.js`).
- **Settings → Connections: the Connect buttons and their return from the provider, the
  mailbox and calendar connections, the giving-source connections, the status of each, and
  Disconnect** (the connections family, `server/finance/connections.js`).
- **Settings → Connections → QuickBooks and Xero, and Finance's bookkeeping card: the
  connection, its mapping, Send to the books, the monthly agreement, QuickBooks's pending list
  and its read (preview, save, undo), Xero's preview and sync, auto-sync on and off, and
  Disconnect** (the bookkeeping family, `server/finance/bookkeeping.js`, with
  `server/finance/connectionSeams.js`, which holds the sealer and Intuit's revoke that the
  Connect buttons also use).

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

6. **Home → today's meetings.** Open Home: today's meetings and the brief under each read
   as they did. Open a person with a meeting this week and choose the Relationship tab: the
   meetings count by month matches Home's.
7. **Log a meeting** (needs a write, org_stagewalk only). On a calendar meeting with someone
   on file, press Log, write one line and save: it shows on the person's timeline. Dismiss
   another meeting (the off-path step): it leaves the to-log list and doesn't come back on reload.

8. **The email tool's campaigns.** Open the campaigns read from the email tool and pick one:
   its people list opens with the same count as the campaign line. With no tool connected,
   the screen says so plainly, never a blank list.

9. **QuickBooks's read** (needs a write, org_stagewalk only; the demonstration connection reads
   nothing from Intuit). Open QuickBooks in Connections: the screen says plainly that it is the
   example connection. Turn auto-sync on, then off (the off-path step): the switch shows what you
   chose after a reload.
10. **The monthly agreement.** Open the bookkeeping card's agreement for last month: the sentence
    and the totals read as they did the night before.

11. **Finance's overview.** Open Finance: each figure on the overview opens its rows, and the
    rows foot to the figure, to the cent. Switch to last month and back.
12. **Mark imported gifts deposited** (needs a write, org_stagewalk only). Mark them, see the
    not-deposited figure drop by their total, then press Undo (the off-path step): the figure
    returns to what it was.

13. **Settings → Connections.** Open Connections: every tile shows the status it showed the
    night before (connected, not connected, needs attention), with the same words. Press
    Connect on a provider you will not finish (the off-path step): the provider's page opens,
    and pressing back returns to Connections with nothing changed.

## What could have broken nearby

- The ledger family reads `payoutReconcile` and the not-deposited rule from the overview
  family, which mounts before it.
- The bookkeeper's export flavours (QuickBooks-ready, Xero-ready) on Reports.
- The morning email's meetings and Home's lead card read `composeTodayMeetings` and
  `meetingBrief` through `routes/finance.js`, which now hands them to `server/finance/meetings.js`.
- The daily email-tool pull (the job tick) calls `processEmailMarketing` through
  `routes/finance.js`, which hands it to `server/finance/emailMarketing.js`.
- The hourly QuickBooks and Xero ticks call `processQboAutoSync`, `processQboAutoRead` and
  `processXeroAutoSync` through `routes/finance.js`, which hands them to `server/finance/bookkeeping.js`.
- The mailbox and calendar syncs read `accessTokenFor` through `routes/finance.js`, which
  hands it to `server/finance/connections.js`.
- The Connect buttons (`server/finance/connections.js`) seal tokens and revoke Intuit's through
  `server/finance/connectionSeams.js`, mounted before anything else in finance.
- The audit trail screen (`/audit/log`): Finance's audit log reads the same rows.

## Needs a write

Clicks 2, 3, 7, 9 and 12 write. Run them in org_stagewalk only, never Harborlight.
