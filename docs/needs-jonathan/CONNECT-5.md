# CONNECT-5 · needs Jonathan

- Prod, after Ship: dry run `node scripts/ops/connect5-first-read.js --before=<the day you shipped>` (counts only), then add `--apply --i-know-this-is-prod` to offer those sources their preview again. It imports nothing and touches no gift, but each of those sources reads nothing new until somebody presses Import, so tell the organization first. `maybe_twice` is counted only.
- PayPal on staging: a sandbox business account with a REST app that has Transaction Search on. Paste its client id and secret in Settings → Connections → PayPal in org_stagewalk, with `PAYPAL_API_BASE=https://api-m.sandbox.paypal.com` on staging's web and worker.
- Givebutter on staging: a test account with one contact-only transaction and one partly refunded one. Paste its API key in Settings → Connections → Givebutter. It settles the two field names Steward could not confirm: the contact's email, and the refunded amount.
- Zeffy on staging: a test organization with one payment partly refunded. Paste its API key in Settings → Connections → Zeffy. It settles the refunded amount, its date, and the contact fields.
- Stripe history on staging: a restricted test key with read access to Charges, Customers, Subscriptions and Invoices. Paste it in Settings → Connections → Stripe → Connect under the history half.
- Square on staging: `SQUARE_APP_SECRET`, as in docs/needs-jonathan/SQUARE-1.md.
