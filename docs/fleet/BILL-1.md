# BILL-1 · What /admin says will be charged, what Stripe charges, and what her Billing page says are one thing

## For the fleet

**Surfaces changed**
- /admin → Overview, at the top: **Next charges**, one row per organization with a live or pending subscription, a one-line total for January 1, and a switch for Steward's own receipt email (off).
- /admin → Close a deal → **Links handed out, and signups**: orders and close links in one table, each with what was agreed and the state its own page shows. An expired one has **Make a fresh link**. The HubSpot line says which stages a close uses.
- A new public page, `/close/…`: what a close link opens. Price, how often, today's charge, the first charge and its date, then **Save a card**. An expired one says "This link can't be used".
- `/start/…`: an expired order says whether anything was signed, and that nothing was charged. One whose first charge day is here or within two days says so before she signs, not at the card step.
- Settings → Billing: the line under the plan says what was paid, what is next, or, after a declined card, what is owed and when the card is tried again.

**Clicks to try for the next three nights**

/admin needs a super admin, so 1 to 4 are for the staging walker, in org_stagewalk only. Never Harborlight. 2 and 3 **need a write**.
1. Open /admin. Every row in Next charges has an amount, a date and a card or "None". The line under the total says every subscription matches Stripe, or counts the ones that don't, and each of those says how.
2. Close a deal → make a close link for a made-up name → open it in a private window. The price and first charge are what the form said. Reload it three times: the table still says Waiting.
3. Off the happy path: press **Save a card**, close Stripe's tab, open the same link, press it again. It is the same Checkout, not a second one.
4. On an expired order, press **Make a fresh link**. The price and the first charge date are the old ones. Open the OLD link: it shows the new order.
5. As the admin, Settings → Billing. The line's amount and date are the ones /admin shows for that organization.
6. Off the happy path, as the officer: Settings has no Billing tab, its address says "Billing is open to your organization's admins", and /admin sends you Home.

**What could have broken nearby**
- A close link copied before this build is still Stripe's own address, and still stops after 24 hours.
- The seven-day reminder names the price that was signed for, and adds an order's setup fee. It used to name the band the record count falls in that day.
- HubSpot deals that never asked for a link now move too, when exactly one open deal matches.
