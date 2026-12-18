# BILL-1 · needs Jonathan

- The pilot's link from December 1 is past its 14 days and can't be used. After Ship: /admin → Close a deal → that row → **Make a fresh link** (same price, same January 1), then send it yourself. Stripe needs 48 hours, so it must be signed with a card saved by noon on December 30.
- Prod, after Ship, before January 1: `railway run --environment production --service nonprofit-erp -- sh -c 'DATABASE_URL="$DATABASE_PUBLIC_URL" node scripts/ops/bill1-next-charges.js'` (reads only; exits 1 if Stripe and Steward disagree on anything).
- Prod, after Ship: `node scripts/ops/bill1-close-links.js` (dry run), then `--apply --i-know-this-is-prod` if it lists anything. It marks signed links signed and puts back missing charge dates; it charges and sends nothing.
- Decide who sends the receipt. Stripe → Settings → Customer emails → "Successful payments" is one way. Steward's own is the other: /admin → Next charges → **Turn receipts on**. One of them, not both, before January 1.
- HubSpot: press **Sync now** once on /admin → Close a deal. It says which stages a close uses, and which links have no one deal to move.
- Steward sends a customer no email when her Steward payment fails: she sees it in the app (the banner and Settings → Billing). In the same Stripe settings, turn on the failed-payment emails before January 1, so she hears about it without signing in.
