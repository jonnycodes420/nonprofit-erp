// tests/connect5/stripeFile.js · FIX-112. §12: STRIPE'S OWN PAYMENTS FILE AND THE LIVE CONNECTION ARE ONE SET OF GIFTS.
// The file comes in first (one payment, partly given back), then the same Stripe account is connected and read. The
// payment is one gift with one refund. When more goes back later, only the new part comes off. Then the file again.
"use strict";
const { q } = require("../helpers");
module.exports = async ({ ok, api, o, S, back, assertSurfacesAgree }) => {
  S.deny = false;
  const pay = o.pay("whole", "Pia", "Renwick", 8000, back(30), { id: "ch_c5file1" }), kept = o.pay("kept", "Quin", "Sayer", 4500, back(29), { id: "ch_c5file2" });
  const rows = given => [["id", "Seller Message", "Created (UTC)", "Amount", "Amount Refunded", "Fee", "Status", "Customer Email", "Card Name", "PaymentIntent ID"],
    [pay.id, "Payment complete.", `${pay.on} 15:04`, "80.00", given, "2.62", "Partially Refunded", pay.email, "Pia Renwick", "pi_c5file1"],
    [kept.id, "Payment complete.", `${kept.on} 15:04`, "45.00", "0.00", "1.61", "Paid", kept.email, "Quin Sayer", "pi_c5file2"]];
  const file = async (given, answers) => {
    const c = await api("POST", "/sheet-import/commit", o.tok, { fileName: "payments.csv", sheets: [{ name: "Sheet1", grid: rows(given) }], background: true, answers });
    for (let i = 0; i < 200 && c.status === 202; i++) { const j = await api("GET", `/sheet-import/jobs/${encodeURIComponent(c.body.importId)}`, o.tok); if (j.body.status !== "running") break; await new Promise(r => setTimeout(r, 150)); }
    return c;
  };
  const list = async () => (await o.gifts()).map(g => `${g.name} ${g.cents}`).sort().join(" | ");
  const first = await file("20.00");
  ok("§12 the file brings in both payments, and the $20 that went back", (await list()) === "Pia Renwick -2000 | Pia Renwick 8000 | Quin Sayer 4500", { got: await list(), st: first.status, body: JSON.stringify(first.body).slice(0, 300) });
  Object.assign(pay, { back: 2000, backId: "re_c5file1", backOn: back(28) });
  S.list = [pay, kept];
  const src = await o.connect("stripe"), R = `/giving-sources/${src.id}`;
  const im = (await api("POST", R + "/import", o.tok, {})).body;
  await api("POST", R + "/sync", o.tok, {});
  ok("§12 connecting the same Stripe adds no gift, no second refund and no question", (await list()) === "Pia Renwick -2000 | Pia Renwick 8000 | Quin Sayer 4500" && (await o.asks()).length === 0, { got: await list(), im: JSON.stringify(im).slice(0, 300) });
  // $10 more goes back: the file, downloaded again, holds $30 in all
  const [imp] = await q("SELECT id FROM imports WHERE org_id=$1 AND shape<>'source' ORDER BY created_at DESC LIMIT 1", [o.org]);
  const newer = await file("30.00", { importAgain: imp && imp.id });
  ok("§12 a newer file takes off only what went back since", (await list()) === "Pia Renwick -1000 | Pia Renwick -2000 | Pia Renwick 8000 | Quin Sayer 4500", { got: await list(), st: newer.status, body: JSON.stringify(newer.body).slice(0, 700) });
  const r = await assertSurfacesAgree(o.org, { token: o.tok, soft: true, label: "after a Stripe file and its connection" });
  ok("§12 every screen agrees on the money", r.ok, r.diffs.slice(0, 4));
};
