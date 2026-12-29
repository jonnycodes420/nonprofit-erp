// fleet: "Order SW-2026-0038 summary says 'written for Up to 500 records: $249 a month, $2,490 a year', which is arithmetically inconsistent ($249 x 12 = $2,988); the order body says '$207.50 a month'."
// fixed by: HONEST-10
// inputs: Billing's signed-order line "The order was written for ..." for an order at the Up to 500 records band (shared/pricing.js bandWords), and the yearly price the order charges (annualUsd)
//
// HONEST-10 item 2. Nothing was wrong with the price: a year costs ten months' price for twelve months (the agreement,
// ANNUAL_MONTHS). The sentence never said so, so $249 a month beside $2,490 a year read as a mistake, and the order's
// body ($207.50 a month, the year spread over twelve) read as a third price. The band words now say the rule and the
// month it works out to. The price is unchanged. Red on main: "Up to 500 records: $249 a month, $2,490 a year".
"use strict";
const path = require("path");
const { ok } = require("../helpers");
const { run } = require("./lib/org");
const ROOT = path.join(__dirname, "..", "..");

run(async () => {
  const P = await import(path.join(ROOT, "shared", "pricing.js"));
  const band = P.bandById("r500");   // PRICING-3: the band that order was written for, held at its price
  ok("the order's summary says the ten-for-twelve rule and the month it works out to",
    P.bandWords(band) === "Up to 500 records: $249 a month, or $2,490 a year (ten months' price for twelve months, about $207.50 a month)", P.bandWords(band));
  ok("the price itself is unchanged: $249 a month, $2,490 a year", band.monthlyUsd === 249 && P.annualUsd(band.monthlyUsd) === 2490, band);
  // Every band's words foot: the month quoted times twelve is the year, to within a cent's rounding.
  for (const b of P.BANDS.filter(x => x.monthlyUsd)) {
    const m = /about \$([\d,]+(?:\.\d\d)?) a month\)$/.exec(P.bandWords(b));
    const perMonth = m && Number(m[1].replace(/,/g, ""));
    ok(`${b.label}: the month quoted x 12 is the year quoted`, perMonth != null && Math.abs(perMonth * 12 - P.annualUsd(b.monthlyUsd)) < 0.12, P.bandWords(b));
  }
});
