# PAYCHECK-1 · A mailed check is a normal way to pay Steward (21 Dec 2026)

A customer reached the card step, met a Stripe Link code sent to a phone they didn't recognise, and asked to mail a check.
Link is a Stripe account setting, so it is Jonathan's to turn off (needs-jonathan); this build made the check a real choice.

- **One line, one place.** The check line is built from the legal entity's name and address (`shared/legalEntity.js`) in
  `shared/billing/payByCheck.js`. The first version typed the address into the new file; the guard (any file but
  legalEntity.js holding it goes red) caught that the address already had a home.
- **A check order is a subscription Stripe invoices** (`collection_method: send_invoice`, 30 days to pay), trial ending on
  the first charge date, so Stripe emails the invoice with the footer and the order completes exactly as a card order does.
  It stays at Signed in the sales pipeline: "Card on file" would not be true. An org already paying by card that picks a
  check moves its own subscription to invoices; a signer who opened Checkout first has that Checkout expired.
- **The footer lives on the customer**, never on the Stripe account: set at creation, and best-effort on webhooks and the
  7-day reminder for customers made before this build.
- **The password link.** A check order has no Checkout key to land the signer signed in. The first cut returned a set-password
  URL in the public sign answer, which would hand the account to anyone holding the order link; it now emails "Set your
  Steward password" to the new admin's own address, through the one sender the existing order-signin email uses.
- **Product lines.** The check step's Stripe and order work is money; the org reads stay in startRoutes' one `orgOf`.
- `invoice.paid` joined the billing manifest; it counts only for invoices sent, not charged, since a card invoice already
  says so with `payment_succeeded`.
- The suites on main: order1 §9 ten checks red and bill1's receipt check red; all green after.
