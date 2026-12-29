## PRICING-3 · Four plans, and nobody already here moves (2026-12-30)

Jonathan, 29 Dec: a lower first plan, a band from 501 to 1,000, and a setup fee on every plan, the first
one included. Monthly and annual carry the same setup fee; annual stays ten months for twelve. The site
still shows no price.

The obvious edit was changing r500 from $249 to $149 in `shared/pricing.js`. It was wrong twice. Billing
would have shown $149 to an organization Stripe bills $249, and an organization with 700 records on r2500
would have been measured into the new middle band and moved at its renewal. So the price of a band id never
changes: the new prices are new ids (b500, b1000, b2500), and r500 and r2500 are `HELD_BANDS`, recognised
and honored, never sold, measured or moved. r10000's price did not change, so it is the same band.

The order that keeps a quote and a charge equal: the prices in Stripe, then the variables on staging, then
the merge, then the variables on production, then Ship. The old code doesn't read the new variables, so
setting them early does nothing. New code without them refuses to send an order or a link and says which
variable is missing; it never charges another amount.

Found on the way: a close link for a price id Stripe doesn't have answered "Internal server error". It now
says so in words (`closeMint.js`).

Not changed: the Customer Agreement says a move up a band needs the owner's agreement and 30 days' notice;
PRICING-2's code moves it at the renewal after an in-app notice. That difference is older than this build.
