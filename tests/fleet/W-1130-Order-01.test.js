// fleet: "/health reported billing "ok" through both failures. That was true with the dead key and with the missing band prices, because the startup check only covers the price variables that exist."
// fixed by: ORDER-3
// inputs: the billing Stripe mock answering one band price at an amount pricing.js doesn't say, then a revoked key; /health and Send to sign (made-up org)
//
// /health's billing line is not ok while billing can't take a card, and names what is wrong; an order made then
// is refused in that same sentence. Fixed and re-checked, it is ok again.
"use strict";
const { ok, api, login, BASE } = require("../helpers");
const { freshOrg, run } = require("./lib/org");
const F = require("../lib/order3Fixture");

run(async () => {
  const ORG = "org_fleet_w1130o01";
  await freshOrg(ORG, "Fleet W-1130-Order-01 (test)");
  await F.mkUser("u_fleet_w1130o01_super", ORG, "w1130o01-super@fleet.test", "admin", true);
  const sup = await login("w1130o01-super@fleet.test");
  const mock = await F.startMock();
  const health = async () => ((await fetch(BASE + "/health").then(r => r.json())) || {}).billing || {};
  try {
    mock.plant.amount = { price_test_r2500y: 99900 };
    await api("GET", "/admin/billing-diagnostic", sup);
    const a = await health();
    ok("a band price that isn't pricing.js's: /health billing is not ok and names it", a.ok === false && (a.missing || []).includes("STRIPE_PRICE_R2500_YEARLY"), a);
    const made = await F.makeOrder(sup, ORG, { signerName: "Petra Lindqvist", signerEmail: "petra@fleet.invalid" });
    ok("and an order is refused in the same sentence", made.made.status === 409 && made.made.body.message === a.sentence, made.made.body);
    mock.plant.amount = {}; mock.plant.revoked = true;
    await api("GET", "/admin/billing-diagnostic", sup);
    const b = await health();
    ok("a dead (revoked) key: /health billing is not ok", b.ok === false && /refused the billing key/.test(b.sentence || ""), b);
  } finally {
    mock.plant.revoked = false; mock.plant.amount = {};
    await api("GET", "/admin/billing-diagnostic", sup).catch(() => {});
    ok("fixed and re-checked: ok again", (await health()).ok === true);
    mock.close();
  }
});
