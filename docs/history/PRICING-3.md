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

The money review (round 1) found what "never sold" had missed. `tierById` answers for held bands so old
plans can be read, and two doors used it to sell or move: Settings' checkout sold r500 to anybody whose page
was left open across the change, and a notice written before it could move an r10000 organization onto r2500.
A missing setup fee variable meant no fee, silently, on Settings and on close links; now it refuses, and a
close link compares the fee with Stripe as it does the plan's price. Sales plans saved at an old list price
follow to the new one. pricing2 §9 runs all of it against a server with its settings wrong.

Not changed, for FIX-293: a close link for an organization that already exists still carries no setup fee.
Charging it safely means telling somebody new from a customer who came before the fee existed.

Joined with FIX-293 part 1 (a price moves only with the owner's yes, and never on a signed order): the mover
now asks both questions, whether there is a yes and whether the band is on sale. r500 and r2500 stay soft
plans, so an organization on one is never refused for its size.
