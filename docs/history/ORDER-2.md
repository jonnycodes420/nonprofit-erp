# ORDER-2 · An order can bill once a year

Invariant: an order's charge is what the signed order says, to the cent, on the day it says, and every surface
quotes the same figure. Jonathan, 30 Nov: the quote in /ops → Sales only billed monthly; its Term set the
commitment, not the billing. CKRH's year is $1,788 ($149 × 12), paid once.

## What happened
- **The quote had no billing.** `sales_quotes.billing` ('monthly' | 'yearly'); a yearly quote's `price_cents` and
  `list_cents` are the year's. The Quote panel's Billing field prefills a yearly price of 12 × the monthly price typed;
  the list beside it is the annual list (PRICING-2's ANNUAL_MONTHS × the monthly list). The old SALES-3 quote link bills
  monthly only, so it refuses a yearly quote (make link and accept); a yearly quote is signed as an order.
- **Send to sign ordered every quote monthly** (`interval: "month"` was written into `orderFrom`). It now follows the
  quote; the quote's term travels into a yearly order. ORDER-1's Checkout already put a year interval on the band's own
  product with trial_end at the start day, so no Stripe code changed.
- **The order says it plainly.** A yearly snapshot leads its plan line with "$1,788 a year, billed once on Jan 1, 2027 ·
  that's $149 a month", ends its total with when it renews and the term, carries `figures.billing/yearlyCents/
  monthlyCents`, and its short terms name the term in place of "Month to month". A monthly snapshot is byte-identical to
  before, so open monthly orders keep their hash. Open unsigned yearly orders re-sign (approved by Jonathan, 30 Nov).
- **One pair, from one place.** `shared/numbers/orderFigures.js` gained `perMonthCents`, `perYearCents` and
  `priceWords`. `customerPrice.js` took ARR as yearly ÷ 12 rounded × 12 (a $1,490 year read $1,490.04); now a yearly
  order's ARR is its year exactly, also once Stripe bills it.
- **Billing and the reminder ignored the signed order.** `priceTerms.priceOfOrgs` now reads the org's newest signed
  order (riding its existing query) and `priceFor` names it as source `order`, after free-until and a negotiated rate.
  A yearly band org would otherwise have been told the band's annual price instead of what she signed. This also
  corrects Billing for orgs with a signed monthly order whose price differs from the band (approved, 30 Nov).
- **Replace.** "Make a new link" already made a new number; the old unsigned order now records `replaced_by`, and her
  old link opens the new order with "Order SW-… was replaced by this one".
- The DDL is `server/db/ddl/order2.js`, not `builds/`: builds run inside part7, before the sales tables exist.

## Tests
`tests/order1.test.js` §7 and `tests/sales1-crm.test.js` §16 (ORDER-2 line). Planted defect: `ORDER2_PLANT=monthly`.
