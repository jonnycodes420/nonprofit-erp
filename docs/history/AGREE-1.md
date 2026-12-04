# AGREE-1 · What a customer signs says what Steward charges

**Why.** The fleet, night of 2 to 3 Dec 2026: Billing embedded the Customer Agreement (version
2026-10-21) with the October band table ($199 / $299 / $449 / $649, a 25,000 band, $1,000 setup on
10,000), while Billing's own sentences read `shared/pricing.js` (PRICING-2: $249 / $399 / $529, top
band 10,000, $750 setup). The Agreement also said every plan was month to month with the first charge
thirty days after signing, while ORDER-2 orders can be yearly with a first charge on a start day.

**What changed.**
- `legal/customer-agreement.md` is version 2026-12-03 (`customerAgreement.js` VERSION bumped with it):
  the PRICING-2 table, the 24-month record rule, yearly plans, the order's first-charge date, and "the
  order governs" on price, billing period, first-charge date and term. Wording as Jonathan approved it.
- The Agreement is the one surface that writes prices by hand (a contract can't read a module at
  runtime), so `tests/lib/agreementTable.js` reads its table back and compares every figure and the
  record window to `shared/pricing.js` and `shared/numbers/records.js`. `assertSurfacesAgree` has an
  `agreement` check (`tests/lib/agree1Checks.js`): the table = Billing = /ops → Pricing = /ops Sales =
  an open order's page.
- An order's snapshot carries the Agreement as it is now, with its version AND sha256
  (`order.js agreementFor`). An order opened before a version bump reloads once on signing (the stale
  check), then signs; the signature records the new version and sha. The org's signature row names it
  too (`… · agreement 2026-12-03`).
- An order whose first charge isn't the thirty-day default says so on its first-charge line.
- /terms (TermsPage.jsx, terms version 2026-12-03): month to month only for monthly plans, the
  first-charge date is the order's, yearly cancellation.

**SW-2026-0008's ten days.** It was the staging walk's order (`walkOrder.js`, LEAD_DAYS = 10): a
yearly order whose start day was set ten days out. The date was the order's, not a defect; nothing on
the page said so, which item 4 fixes.

**Monthly quotes keep their text.** A monthly quote (SALES-3) freezes the Agreement text when its link
is made, and says the quote governs on price and dates. A quote sent before 2026-12-03 and signed
after keeps the version it showed; that is what she read.
