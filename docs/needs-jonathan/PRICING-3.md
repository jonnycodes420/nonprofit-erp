# PRICING-3 · needs Jonathan

The prices and setup fees are made in Stripe, in test mode and live (2026-12-29). The older prices are still there and active: leave them, and leave their `STRIPE_PRICE_R*` variables.

1. **Before the Ship that carries this build: nine new variables on production's web and worker services**, `STRIPE_PRICE_B500_MONTHLY`, `_YEARLY`, `_SETUP`, and the same three for `B1000` and `B2500`. Say yes in the project thread and Claude sets them. By hand: `STRIPE_BILLING_SECRET_KEY=<the live billing key> node scripts/ops/stripe-live-prices.js --live` prints the lines and makes nothing new. Setting them restarts the services. Today's version ignores them, so they can go in early. If they are missing after the Ship, nobody is charged a wrong amount: a new order or close link is refused, in words, until they are set.
2. **After the Ship:** /ops says billing is ok, above the Ship button.
3. **Sales settings on /ops:** a plan saved at the old list price now shows the new one by itself. A plan saved at any other price keeps it, so look once and change it if you want.
4. **HubSpot, the deal property "Steward plan":** replace its choices with `b500`, `b1000`, `b2500` and `r10000`. Steward makes that property only when it's missing, so the old choices stay until somebody changes them, and a deal on an old choice gets a note instead of a link.
