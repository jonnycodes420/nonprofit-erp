# QBO-2 · needs Jonathan

- **Sign the walk org in to Intuit's sandbox, once (5 minutes).** On https://staging.stewardapp.dev, as the walk org's admin: Settings → Connections → QuickBooks → Connect. Sign in with the Intuit developer account and pick a **sandbox** company. Then run `node scripts/ops/staging-seed.js --qbo-only` on staging, which maps every fund and kind of sale. The sign-in is kept when the staging seed rebuilds the org.
- If Intuit refuses with a redirect error, add the exact value of staging's `INTUIT_REDIRECT_URI` to the app's **Development** redirect URIs in the Intuit developer portal.
- Staging variables, on `web` and `worker`, all from the app's Development keys: `INTUIT_CLIENT_ID`, `INTUIT_CLIENT_SECRET`, `INTUIT_REDIRECT_URI`, `INTUIT_API_BASE` (Intuit's sandbox address). All four were set when this was written. Leave `INTUIT_ENVIRONMENT` unset.
- Prod's `INTUIT_*` stay on Intuit's live keys. Never put a sandbox key there.
- After the walk passes: one switch per organization, /admin → the organization → QuickBooks sync → Turn on (`orgs.qbo_sync_enabled`). Nothing reaches a real company before that.

## The walk, once it is signed in (15 minutes)

1. Settings → Connections → QuickBooks: Connected, the sandbox company's name, the mapping filled in.
2. Finance → QuickBooks this morning → **Check now**: three figures, each opening rows that add up to it.
3. In the sandbox company, enter a $20 sales receipt on a mapped income account. **Check now**: it is under In QuickBooks, not in Steward. **Record this gift**.
4. Add a $25 gift, sell a ticket, add a membership. **Sync all**: the list names each with its account and one total. Send. Sync all again: nothing new.
5. Refund the $25 gift. Sync all lists one $25 refund. Send. QuickBooks shows one refund receipt.
6. Void the ticket's gift. Pending says "Voided in Steward after it was sent. Void it in QuickBooks too," with the link.
7. Disconnect, then connect the same company: the mapping is back.

When all seven pass, set `intuit.write` to `"real"` in `shared/connectionsLive.js`, with the date in `evidence`.

## Recorded Dec 21, 2026

- Sandbox company connected for the staging walk org: **Sandbox Company US bea4** (realm 9341458092211126). Use this same company for the staging seed (--qbo-only) and every walk, so the connection and the fund mapping stay consistent. Connected Dec 21, 2026; the QuickBooks card shows Intuit sandbox, auto-sync off, nothing sent yet. A read-only check the same day read 29 customers and 16 payments from it.
