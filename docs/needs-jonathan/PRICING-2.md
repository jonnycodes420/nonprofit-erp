## PRICING-2 · the new band prices in Stripe, and each org's terms on /ops (2026-11-29)

1. **Stripe prices (live):** `cd ~/nonprofit-erp && STRIPE_BILLING_SECRET_KEY=sk_live_... node scripts/ops/stripe-live-prices.js --live --dry-run`, then again without `--dry-run`. Safe to run twice. It prints nine lines (`STRIPE_PRICE_R500_MONTHLY` … `STRIPE_PRICE_R10000_SETUP`).
2. **Railway Variables (staging, then production):** paste those nine lines. Leave every other `STRIPE_PRICE_*` in place: orgs on earlier plans are still recognised by them.
3. **The census, on production, read-only:** `railway run --environment production --service nonprofit-erp -- sh -c 'DATABASE_URL="$DATABASE_PUBLIC_URL" node scripts/ops/pricing2-census-readonly.js'`. It lists each org's plan, what Stripe bills it and the band its records give, by id.
4. **Terms on /ops → Pricing, one row each, with its reason:** the first customer: a negotiated rate (a price set before PRICING-2 is still honoured, but has no reason until you enter it); each beta or pilot org: free until its date, and setup waived; any org over 10,000 records: a quote, then "Make its Stripe prices".
5. **Every org on an earlier plan** (the census's Core/Team/Founding rows): pick its terms. Until you do, it keeps paying what Stripe bills.
