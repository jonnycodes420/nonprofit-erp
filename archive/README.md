# archive/

Superseded code, kept so its reasoning can be read. Nothing here runs: no live file requires it
(`tests/script-guards.test.js` §7), `arch-check` and `npm run affected` skip it, `.ignore` keeps it
out of ripgrep, and `.railwayignore` keeps it out of the deploy. To search it: `rg --no-ignore <word> archive/`.

When a file is replaced, `git mv` it here at the path it had and add a line. Delete nothing a renewal
or an old row still needs (`EARLIER_PLANS` in `shared/pricing.js` is live: the webhook reads it).

| File | Replaced by | Why it is kept |
|---|---|---|
| `scripts/create-billing-products.js` | `scripts/ops/stripe-live-prices.js` (PRICING-1) | How the Core, Team and Founding prices were made. **Do not run it on the live account**: it would make second copies of them (MANUAL-STEPS.md §8) |
