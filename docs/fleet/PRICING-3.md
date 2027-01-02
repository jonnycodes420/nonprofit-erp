# PRICING-3 · For the fleet

**The rule, said once:** Steward sells four plans by record count, each with a setup fee, and an organization already on a plan keeps the price it signed up at.

Staging uses Stripe's test cards. Use a throwaway staging organization, never the demo. F1 to F3 need a super admin sign-in; if the walker has none, say "not walked".

- **PRICING-3-F1** · Super admin, make a close link. The plans offered are up to 500 ($149, setup $75), 501 to 1,000 ($249, setup $250), 1,001 to 2,500 ($399, setup $500) and 2,501 to 10,000 ($529, setup $750), monthly and annual. No plan is listed twice.
- **PRICING-3-F2** · Open a link for the first plan, monthly. The page and Stripe's Checkout both say $149 a month and a $75 setup fee, and nothing is charged beyond what the sentence above the button says.
- **PRICING-3-F3** · Send an order for the first plan, annual. The order, the agreement's table and the card step all say $1,490 a year and $75.
- **PRICING-3-F4** · On an organization already on a plan, Settings, Billing shows the same price as before this build, with no notice of a move.
- **PRICING-3-F5** · Where the plan picker shows, its four cards fit side by side at 1440 and stack on a phone.

**What could have broken nearby:** an order sent before this build still opens at the price it was written with, and Next charges shows no row in red.
