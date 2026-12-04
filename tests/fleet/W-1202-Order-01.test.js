// fleet: "the Agreement and the public /terms both say the first subscription charge is thirty days after signing and nothing moves that date; the walk org's signed order SW-2026-0008 (signed Dec 1, 2026) sets its first charge at Dec 11."
// fixed by: AGREE-1
// inputs: a made-up org; a yearly order whose first charge is a start day ten days out (the staging walk's LEAD_DAYS), signed
//
// SW-2026-0008 was the staging walk's order, made with a start day ten days out: the date was the order's, not a
// defect. What was wrong is that nothing said so. Now the Agreement says the first charge is the order's date unless
// the order names none, and the order's first-charge line says the date is set by the order.
"use strict";
const { ok, api, login, q } = require("../helpers");
const { freshOrg, run } = require("./lib/org");
const F = require("../lib/order3Fixture");
const O = require("../../server/onboard/order");
const { testNow } = require("../clock");

run(async () => {
  const ORG = "org_fleet_w1202o01";
  await freshOrg(ORG, "Fleet W-1202-Order-01 (test)", { sql: `UPDATE orgs SET plan='trial', subscription_status='trialing' WHERE id=$1` });
  await F.mkUser("u_fleet_w1202o01_super", ORG, "w1202o01-super@fleet.test", "admin", true);
  const sup = await login("w1202o01-super@fleet.test");
  const mock = await F.startMock();
  try {
    const doc = await fetch(require("../helpers").BASE + "/public/agreement").then(r => r.json());
    const flat = String(doc.markdown || "").replace(/\s+/g, " ");
    ok("the Agreement: the first charge is the order's date; thirty days only when the order names none",
      flat.includes("The first subscription charge is on the first-charge date shown on your order or checkout page. Unless your order names a different date, it is thirty days after signing.")
      && flat.includes("Where the order and this agreement differ on those, the order governs."));
    const startOn = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(testNow() + 10 * 86400000));
    const { made, token } = await F.makeOrder(sup, ORG, { signerName: "Wynne Fieldfare", signerEmail: "wynne@fleet.invalid" }, { startOn, agreementVersion: "2026-10-21" });
    ok("a yearly order with a start day ten days out is made", made.status === 201, made.body);
    const { r } = await F.sign(token, "Wynne Fieldfare");
    const [sig] = await q(`SELECT snapshot FROM order_signatures WHERE start_link_id=$1`, [made.body.id]);
    ok("signed, its first-charge line says the date is the order's, not the thirty-day default",
      r.status === 200 && sig && sig.snapshot.total.detail.startsWith(O.OWN_DATE) && sig.snapshot.figures.freeDays === null, sig && sig.snapshot.total);
  } finally { mock.close(); }
});
