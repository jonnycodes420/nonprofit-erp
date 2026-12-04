# AGREE-1 · For the fleet

**Invariant:** the Customer Agreement, the order she signs, Billing and Stripe name the same price,
the same record count and the same first-charge date, and CI fails the moment they don't.

## Surfaces changed
- **Settings → Billing**, the embedded Customer Agreement: version 2026-12-03, the PRICING-2 table
  (Up to 500 $249 / $2,490 / $250; Up to 2,500 $399 / $3,990 / $500; Up to 10,000 $529 / $5,290 / $750;
  Over 10,000 Talk to us / Quoted), the 24-month record rule, yearly plans, the order's first-charge
  date, "If you signed an order … the order governs".
- **The order page** (the start link, `/start/<token>`): the agreement under the order is the new
  version; the "First charge, <date>" line starts "This is your first-charge date. It's set by this
  order, not the thirty-day default." when the order has a start day or free days other than 30.
- **The signed order PDF and the signed-copy email**: the same first-charge line and agreement text.
- **/terms** (public): One Plan (monthly vs yearly), First Charge (the order's date, thirty days only
  by default), Cancellation (yearly plans don't renew, no refund of the year). Last updated December 3, 2026.

## Clicks to try for the next three nights
1. **Billing's numbers against the Agreement** (org_stagewalk, admin). Settings → Billing. Read the
   next-band sentence ("N more records would put you in 501 to 2,500 records, at $399 a month"), then
   scroll to the Customer Agreement table. Right: the Up to 2,500 row says $399 / $3,990 / $500, every
   row matches the band prices Billing quotes, and the heading says Version 2026-12-03.
2. **The same as the officer (staff role).** Sign in as a staff user in org_stagewalk and open
   Settings → Billing. Right: either Billing is refused for staff as before, or it shows the same
   agreement version and table; never the 2026-10-21 table.
3. **The walk order's first charge** (org_stagewalk, **needs a write**). Run the staging order walk
   (Send to sign, yearly, start day ten days out). Open the order link. Right: "First charge, <start
   day>" and, under it, "This is your first-charge date. It's set by this order, not the thirty-day
   default." The agreement under the order says Version 2026-12-03 and "Unless your order names a
   different date, it is thirty days after signing."
4. **Off the happy path: a stale page** (org_stagewalk, **needs a write**). Open the order link in two
   tabs. In Jonathan's /ops edit the order (any note), then press Sign in the first tab. Right: "This
   order was updated on …", the page reloads, and the second press signs. The signed PDF names
   agreement version 2026-12-03.
5. **Off the happy path: a thirty-day order.** Make a monthly order with 30 free days. Right: its
   first-charge line does NOT say "set by this order".
6. **/terms.** Open stewardapp.dev/terms (staging host). Right: Last updated December 3, 2026; First
   Charge says "shown on your order or checkout page … Unless your order names a different date, it
   is thirty days after you sign"; no prices anywhere on the page.

## What could have broken nearby
- Signup's click-through (`/public/agreement`, `terms_acceptances`): a stale `termsVersion` is refused,
  so a signup page left open across the deploy reloads once.
- Monthly quote links (`/quote/<token>`, SALES-3): a link made before the deploy keeps the text it
  showed (2026-10-21) by design; a new link shows 2026-12-03.
- Every open order reloads once on its next Sign press after the deploy (its snapshot now carries the
  agreement's sha256 and the new terms version).
- /ops → Pricing and /ops Sales list prices: unchanged, but now checked against the Agreement.

## Needs a write
Clicks 3 and 4 make and sign orders: org_stagewalk only, never Harborlight.
