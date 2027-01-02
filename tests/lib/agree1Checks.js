// tests/lib/agree1Checks.js · AGREE-1 item 2. WHAT SHE SIGNS SAYS WHAT STEWARD CHARGES.
//
// The Customer Agreement joins the money set: its §2 table (read back by tests/lib/agreementTable.js)
// must say what shared/pricing.js says, and what Billing, /ops → Pricing, /ops Sales' list prices and
// an open order's page say. The fleet, 2 to 3 Dec 2026: Billing's own next-band sentence quoted $399 a
// month for 501 to 2,500 records while the Agreement embedded on the same page said $299.
//
//   Billing (GET /billing/status)    an org on a band price: its monthly and yearly price = the
//                                    Agreement's row for that band; the next band's "$N a month" too
//   /ops → Pricing (opsGet)          every band's monthly, yearly and setup = the Agreement's row
//   /ops Sales (opsGet + dealId)     the "everything included" plan's list price = its band's row
//   the order page (orderToken)      an open order carries the Agreement as it is now: the same
//                                    version and sha256 /public/agreement serves, by link (ORDER-5)
"use strict";
const T = require("./agreementTable");

async function agree1Checks({ get, agree, diffs, opsGet = null, dealId = null, orderToken = null }) {
  const P = require("../../shared/pricing.js");
  const R = require("../../shared/numbers/records");
  const doc = await get("/public/agreement");
  if (!doc || !doc.markdown) { diffs.push("agreement (AGREE-1): GET /public/agreement served no text"); return; }
  const md = doc.markdown;
  for (const d of T.differences(md, P, R)) diffs.push(`agreement (AGREE-1): ${d}`);
  const row = id => { const b = P.BANDS.find(x => x.id === id);   // the bands on sale: a held band (PRICING-3) is on the version its org signed
    return b ? T.rowFor(md, b.maxRecords) : null; };

  const b = await get("/billing/status");
  if (b && b.priceSource === "band" && b.band && row(b.band.id)) {
    const r = row(b.band.id);
    agree(`agreement: ${b.band.id} a month (AGREE-1)`, [["the Agreement", r.monthly], ["Billing", b.monthlyPriceUsd]]);
    agree(`agreement: ${b.band.id} a year (AGREE-1)`, [["the Agreement", r.yearly], ["Billing", b.annualPriceUsd]]);
  }
  if (b && b.nextBand && b.nextBand.monthlyUsd != null && row(b.nextBand.id)) {
    const said = /records: \$([\d,]+) a month/.exec(b.nextBand.sentence || "");
    agree(`agreement: the next band ${b.nextBand.id} a month (AGREE-1)`, [["the Agreement", row(b.nextBand.id).monthly],
      ["Billing's next band", b.nextBand.monthlyUsd], ["Billing's sentence", said ? Number(said[1].replace(/,/g, "")) : undefined]]);
  }

  if (opsGet) {
    for (const ob of ((await opsGet("/ops/pricing")) || {}).bands || []) {
      const r = row(ob.id);
      agree(`agreement: ${ob.id} on /ops → Pricing (AGREE-1)`, [["the Agreement", r ? [r.monthly, r.yearly, r.setup].join("/") : "no row"],
        ["/ops → Pricing", [ob.monthlyUsd, ob.annualUsd, ob.setupUsd].join("/")]]);
    }
    if (dealId) {
      const plans = (((await opsGet(`/ops/sales/deals/${dealId}/quotes`)) || {}).plans || {}).plans || [];
      for (const p of plans.filter(x => x.key === "bundle" && row(x.tier))) {
        agree(`agreement: /ops Sales "${p.name}" list a month (AGREE-1)`, [["the Agreement", row(p.tier).monthly * 100], ["/ops Sales", p.listCents]]);
      }
    }
  }

  if (orderToken) {
    const pg = await get(`/public/start/${orderToken}`);
    const a = pg && pg.order && pg.order.snapshot && pg.order.snapshot.agreement;
    if (a && !(pg.order.signed)) {
      agree("agreement: the open order's version (AGREE-1)", [["/public/agreement", doc.version], ["the order page", a.version]]);
      agree("agreement: the open order's sha256 (AGREE-1)", [["/public/agreement", doc.sha256], ["the order page", a.sha256]]);
      // ORDER-5 item 3: the order links the Agreement (its version and sha256 pin the text); it carries no body of its own.
      agree("agreement: the open order links, never pastes (ORDER-5)", [["/public/agreement", "/agreement"], ["the order page", a.text === undefined ? a.url : "pasted"]]);
    }
  }
}

module.exports = { agree1Checks };
