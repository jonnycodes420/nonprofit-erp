## PRICING-2 · One price, computed once (2026-11-29)

Jonathan, 29 Nov: three bands by records ($249, $399, $529 a month; setup $250, $500, $750), annual
at ten months for twelve, a quote over 10,000 records, and the site still shows no price. A record
became, during the build, a person with a gift in the last 24 months, on the org's own days.

Why the app said "Team $499": there were three price lists. `pricing.json` held PRICING-1's bands,
`closeLink.js` kept its own Founding/Core/Team list (Billing read Team's $499 from it for every org
on the `team` plan, Harborlight and the staging walk org included), and `server/reports/impact.js`
kept a third map for the "on a $499/mo plan" line. The invite page still printed an earlier
founding rate. All four are gone: `shared/pricing.js` is the one file, root `pricing.js` is a
price-free adapter, and the `plan-prices` arch-check fails CI on a plan figure anywhere else.

Why the records line needed a second sentence ("Records 64, minus 1 person whose gift rows add to
nothing given, is the Donors tab's 63"): Billing counted any gift row ever (a $0 row, a refund, a
soft credit), so it disagreed with the Donors tab. `shared/numbers/records.js` is the one count;
the gap line reads it.

The band rule changed: PRICING-1 waited two months over, emailed the owner and needed her yes.
PRICING-2 raises an in-app notice dated the next renewal and swaps the price, unprorated, the day
before it. Nothing is emailed. Plans sold before PRICING-2 are "Earlier plan": recognised, never
named, never moved, priced at what Stripe bills until Jonathan sets terms on /ops.
