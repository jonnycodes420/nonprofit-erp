// fleet: "The order link allows 5 requests per hour per IP, and loading the page counts. A few reloads plus a retry got a 429: 'try again in 46 minutes'."
// fixed by: ORDER-3
// inputs: a yearly order (made-up signer); 8 reloads of her page, she signs, then 3 retries of the card step, with limits on
//
// Reloading the order page never counts toward a limit, and a few retries of the card step are nowhere near its
// limit (20 an hour, per order). No 429, and Checkout opens every time.
"use strict";
const { ok, login } = require("../helpers");
const { freshOrg, run } = require("./lib/org");
const F = require("../lib/order3Fixture");
const ENFORCE = { "x-test-enforce-limits": "1" };

run(async () => {
  const ORG = "org_fleet_w1130o02";
  await freshOrg(ORG, "Fleet W-1130-Order-02 (test)");
  await F.mkUser("u_fleet_w1130o02_super", ORG, "w1130o02-super@fleet.test", "admin", true);
  const sup = await login("w1130o02-super@fleet.test");
  const mock = await F.startMock();
  try {
    const o = await F.makeOrder(sup, ORG, { signerName: "Odile Brannagh", signerEmail: "odile@fleet.invalid" });
    const loads = [];
    for (let i = 0; i < 8; i++) loads.push((await F.pub("GET", `/public/start/${o.token}`, null, ENFORCE)).status);
    ok("8 reloads of her order page: every one opens", loads.every(s => s === 200), loads);
    const s = await F.sign(o.token, "Odile Brannagh", "Executive Director", ENFORCE);
    const retries = [s.r.status];
    for (let i = 0; i < 3; i++) retries.push((await F.pub("POST", `/public/start/${o.token}/sign`, {}, ENFORCE)).status);
    ok("she signs and retries the card step three times: no 429, Checkout every time", retries.every(x => x === 200), retries);
  } finally { mock.close(); }
});
