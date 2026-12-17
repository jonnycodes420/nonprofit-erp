// fleet: "FAIL: a $750,000 manual gift for Fenwick (largest gift $24,000) produced no outlier warning anywhere before saving. Nothing was saved."
// fixed by: SAFE-6
// inputs: an org whose largest gift is $24,000 (twelve gifts) and a company whose usual gift is $25; Record a gift → the company → amount 750000 with the date box cleared → Save (staging's log: POST /donors/<id>/gifts, date "", answered 400); and Log a touch with 750000
//
// The gift form asked its question after it refused the date, so a blank date answered with the date refusal and the
// question never came; Log a touch with an amount never asked at all. server/donors/giftAsks.js now asks first, on every
// door a person types a gift into. Red on main: 400 (the date refusal) on the form, and 201 (written) on Log a touch.
"use strict";
const { api, q, ok } = require("../helpers");
const { freshOrg, person, give, run } = require("./lib/org");
const { dayOffset } = require("../clock");

const ORG = "org_fleet_w1206g3";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1206-Gifts-03 (test)");
  const amounts = [40, 55, 75, 100, 120, 250, 300, 500, 800, 1200, 10000, 24000];
  for (let i = 0; i < amounts.length; i++) await give(tok, await person(tok, `Pattern Person${String.fromCharCode(65 + i)}`), { amount: amounts[i], date: "2026-05-1" + (i % 9) });
  const co = await person(tok, "Fenmoor Holdings");
  for (const d of ["2026-02-03", "2026-04-07", dayOffset(-1)]) await give(tok, co, { amount: 25, date: d, payment_method: "Check" });
  const n = async () => Number((await q(`SELECT COUNT(*)::int n FROM gifts WHERE org_id=$1`, [ORG]))[0].n);
  const before = await n();
  const form = await api("POST", `/donors/${co}/gifts`, tok, { amount: "750000", date: "", type: "cash", payment_method: "Check", askIfOnFile: true, idempotencyKey: "w1206g3" });
  ok("the gift form's $750,000 with the date box cleared asks \"This is far larger than this organization's usual large gift ($10,000). Save anyway?\" and writes nothing",
    form.status === 409 && form.body.code === "far_outside" && /^This is far larger than this organization's usual large gift \(\$10,000\)\. Save anyway\?$/.test(form.body.sentence || "") && (await n()) === before,
    { status: form.status, body: form.body });
  const touch = await api("POST", `/donors/${co}/conversations`, tok, { touch: "gift", line: "Handed over a check for the roof.", date: dayOffset(0),
    gift: { amount: "750000", paymentMethod: "Check" }, nextStep: { skipped: true } });
  ok("Log a touch with $750,000 asks the same question and writes nothing", touch.status === 409 && touch.body.code === "far_outside" && (await n()) === before,
    { status: touch.status, body: touch.body });
});
