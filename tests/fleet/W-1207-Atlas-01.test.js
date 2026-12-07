// fleet: "The 'total amount' family does not net partial refunds. Calendar year 2026 total $59,225.70 vs Finance
// $59,195.70; November $29,135.70 vs $29,105.70; by fund total $180,810.70 vs Posted $180,780.70." And "'How many gifts
// were refunds this year?' returns 0 while Finance shows 3 refund rows totaling $130."
// fixed by: ATLAS-20
// inputs: a $100 gift refunded in full, a $40 gift with two $15 partial refunds, a $500 gift (made-up data)
//
// Read in code: totals from the `gifts` figure source (every refund row on its day), funds by fundTotals.js, refunds by
// refundsAsk.js (shared/numbers/refunds.js refundsIn).
"use strict";
const { ok, api } = require("../helpers");
const { civilDay, dayOffset } = require("../clock");
const { askAtlas, peopleOf, centsIn } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const said = r => (r.lines || []).map(l => String(l.line || "")).join(" ");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

run(async () => {
  const tok = await freshOrg("org_fleet_w1207a01", "Fleet W-1207-Atlas-01 (test)");
  const today = civilDay(), y = today.slice(0, 4);
  const a = await person(tok, "Thaddeus Wrenmoor"), b = await person(tok, "Imogen Saltcombe");
  const g100 = await give(tok, a, { amount: 100, date: today, paymentMethod: "check" });
  const g40 = await give(tok, b, { amount: 40, date: today, paymentMethod: "check" });
  await give(tok, b, { amount: 500, date: today, paymentMethod: "check" });
  for (const [g, amt] of [[g100, 100], [g40, 15], [g40, 15]]) await api("POST", `/gifts/${g}/refund`, tok, { amount: amt, date: today, reason: "Fleet fixture" });
  for (const w of [`How much have we raised in calendar year ${y}?`, `How much did we raise in ${MONTHS[Number(today.slice(5, 7)) - 1]}?`]) {
    const l = said(await askAtlas(tok, w));
    ok(`"${w}": $510, both partial refunds and the full one taken off`, centsIn(l) === 51000, l);
  }
  const f = said(await askAtlas(tok, "What is our total by fund?"));
  ok('"What is our total by fund?": each fund, together $510', /^By fund/.test(f) && /Together \$510\b/.test(f), f);
  const rq = await askAtlas(tok, "How many gifts were refunds this year?");
  const r = said(rq);
  // ATLAS-20b: the answer the panel draws is its parts; a figure without them broke Atlas on every reopen (staging, 075246b).
  const fig = ((rq.lines || []).find(l => l.answer && l.answer.type === "figure") || {}).answer;
  ok('"How many gifts were refunds this year?": the figure the panel draws has its parts, 3 rows and $130 returned',
    !!fig && Array.isArray(fig.parts) && fig.parts.some(p => Number(p.count) === 3) && fig.parts.some(p => Number(p.cents) === 13000), fig);
  ok('"How many gifts were refunds this year?": 3 refund rows, $130 returned, on 2 gifts', /^3 refund rows/.test(r) && /\$130 returned/.test(r) && /on 2 gifts refunded/.test(r), r);
});
