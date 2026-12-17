# BOOKS-1 · needs Jonathan

- Confirm whether Intuit's production app and its assessment are done (docs/needs-jonathan/KEYS.md says approved on 2026-10-07). Until you say so, `qbo_auto_sync` and each organization's QuickBooks switch stay yours.
- Walk QuickBooks once, below. It is the first time the check and the send list meet a real Intuit company.
- Xero: ten minutes on Xero's Demo Company (docs/connect-2/xero-walk.md). Constant Contact: a trial account (docs/connect-2/constantcontact-walk.md). When one works, set its `live: true` in `shared/connectionsLive.js` and it is offered everywhere.

## The walk (10 minutes), TEST STEWARD and the sandbox company

It must run where Steward points at Intuit's **sandbox** (`INTUIT_API_BASE=https://sandbox-quickbooks.api.intuit.com` with the app's development keys). Prod points at live companies, so a sandbox company won't connect there. Use staging, or TEST STEWARD (`org_8065d0d5`) on a server set that way.

1. **Switch it on.** /admin → TEST STEWARD → QuickBooks sync → Turn on.
2. **Connect.** Settings → Connections → QuickBooks → Connect. Pick the sandbox company. Open the mapping, choose an income account for each fund, Save. (2 min)
3. **The card.** Finance → QuickBooks this morning says no check has run yet. Press **Check now**. You see three figures and the time. Press each one: its rows add up to it.
4. **Record one gift only in QuickBooks.** In the sandbox company: + New → Sales receipt, a customer, today, $20 on an income account you mapped. Back in Steward, **Check now**. The $20 is under **In QuickBooks, not in Steward**. Press **Record this gift**, pick a person. The row moves to **Agree**, and that person has one $20 gift. (3 min)
5. **Look at a Sync without sending.** Settings → Connections → QuickBooks → **Sync all**. You see every row with its account, class and amount, and one total. Press **Don't send**. In QuickBooks nothing new appeared. (2 min)
6. **Disconnect.** Settings → Connections → QuickBooks → Disconnect. Finance's card says the morning check has stopped. Connect the same company again: the mapping and the last check are back. (2 min)

If a step differs, write down what the screen said and leave QuickBooks switched off for customers.
