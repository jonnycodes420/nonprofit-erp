// fleet: "'Current Plan' says 501 to 2,500 records (and so does Checkout's product name). Two lines further down, 'Band' says Up to 500 records and suggests '435 more records would put you in 501 to 2,500 records, at $399 a month'."
// fixed by: ORDER-3
// inputs: a signed yearly order on the 501 to 2,500 band ($1,788 a year) for a small org (well under 500 records); Settings → Billing (made-up org)
//
// On a signed order, Billing's Current Plan is the order's plan and price, the record count keeps its sentence, and
// there is no Band line beside it and no band move suggested.
"use strict";
const { ok, api, login, q } = require("../helpers");
const { freshOrg, run } = require("./lib/org");
const F = require("../lib/order3Fixture");

run(async () => {
  const ORG = "org_fleet_w1130o03";
  const tok = await freshOrg(ORG, "Fleet W-1130-Order-03 (test)");
  await q(`UPDATE orgs SET subscription_status='trialing', plan='trial' WHERE id=$1`, [ORG]);
  await F.mkUser("u_fleet_w1130o03_super", ORG, "w1130o03-super@fleet.test", "admin", true);
  const sup = await login("w1130o03-super@fleet.test");
  const mock = await F.startMock();
  try {
    const o = await F.makeOrder(sup, ORG, { signerName: "Saoirse Allard", signerEmail: "saoirse@fleet.invalid" });
    const s = await F.sign(o.token, "Saoirse Allard");
    ok("she signs the yearly order and reaches the card step", s.r.status === 200 && !!s.r.body.checkoutUrl, s.r.body);
    await q(`UPDATE orgs SET plan='r2500_yearly' WHERE id=$1`, [ORG]);   // as the card-on-file webhook leaves it
    const b = (await api("GET", "/billing/status", tok)).body || {};
    ok("Current Plan is the order's plan, at the order's price", b.planLine && b.planLine.name === F.YEARLY.planName && b.priceWords === "$1,788 a year ($149/mo)", { planLine: b.planLine, words: b.priceWords });
    ok("no Band line says another band beside it", b.planLine && b.planLine.band === null, b.planLine);
    ok("no band move is suggested", b.nextBand === null, b.nextBand);
    ok("the record count is shown, with its sentence (under 500, the band below the order's)", Number.isInteger(b.records) && b.records < 500 && typeof b.recordSentence === "string" && b.recordSentence.length > 10, { records: b.records });
  } finally { mock.close(); }
});
