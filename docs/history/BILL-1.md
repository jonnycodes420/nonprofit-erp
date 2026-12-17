# BILL-1 · one screen says what is charged next, and it is what Stripe does

**Why.** January 1, 2027 is Steward's first real charge, and no screen said what would be charged, when, or to which card. Class 1: two places describing one charge.

**One function.** `server/billing/nextCharges.js` has a Steward side and a Stripe side and compares them. Billing's line, the reminder's amount, /admin and the prod dry run all read the Steward side. The Stripe side asks Stripe to preview its own invoice, so a discount, a setup fee or a credit is in the number.

**Found by reading, then run against main (five of six probes red there).**
- Stripe's current API keeps the period on the subscription's item. The webhook read the old place, got nothing, and wrote that over the next charge date on every update. `stripeDates.js` reads both.
- A close link for an organization that already exists took the webhook's general branch, so its row stayed "Waiting" after she signed.
- Only HubSpot's links were ever marked expired. Every other dead link read "Waiting" for good, and blocked a new one.
- A close link WAS Stripe's Checkout address, which dies after 24 hours. It is a Steward page now, alive fourteen days, that opens Checkout when she presses.
- The price in the seven-day reminder and on Billing came from today's record count. An organization that outgrew its band would have been told one price and charged another. Both name the price signed for.
- An order's setup fee was missing from both.
- A declined card stored nothing, so Billing could not say what happens next.

**Decided.**
- The first charge is at noon on its day in the organization's own zone, not midnight (Jonathan, 16 Dec). Noon is the same day in every US zone and in UTC.
- A fresh link keeps the agreed price AND day. When the day can't be kept (Stripe needs 48 hours), none is made: a new day is a new agreement.
- Steward's receipt email is built and off. It is a new email to a customer, and Stripe may send its own.
- HubSpot: no match, or more than one, moves nothing and says so.

**Not done here.** Billing's "Price" still names the record count's band for an organization that outgrew it; the line below it and the charge don't. Where that happens, Next charges and Billing's line are right.

**Seen on staging (16 Dec, build 1de9b7186, Stripe test mode, a test clock moved forward).** A made-up org signed a yearly $1,490 order starting January 1. At 11:30 am on January 1 in New York nothing had been charged; by 2 pm one charge of $1,490.00 had, and by February 2 still one. (Stripe finalizes the invoice about an hour after noon.) The receipt, Billing and `bill1-next-charges.js` said the same before and after. With a card that fails: no charge, $1,490 owed, the next try on January 3, and Stripe and Steward agreed. /admin's own screen was seen on a local build only: no super-admin sign-in exists for a builder on staging.
