// fleet: "The $10 'Not a gift on file' line in the $115.31 Dec 9 payout is plain text with no match control while the
// other three lines link to donors."
// fixed by: HONEST-11 item 4
// inputs: a made-up org on a made-up connected Stripe account; a local Stripe (this file) holding one payout with a
// $10 card charge on no gift, a $25 charge on no gift and a $5 refund; POST /finance/payout-lines/record as staff and
// as the admin; GET /finance/payout-lines before and after; another org's admin and another org's person
//
// A charge on no gift had nothing to press. The line now records as a gift from a person she picks, through the one
// gift path, carrying the charge's payment intent, so the payout line links to that person from then on and the charge
// can never be written twice. Amount and day come from Stripe, not the request. A refund is refused in words. Red on
// main: the route is not there (404) and the line stays unlinked.
"use strict";
const http = require("http");
const bcrypt = require("bcryptjs");
const { ok, api, q, login, STRIPE_MOCK_PORT } = require("../helpers");
const { run, freshOrg, person, PASSWORD } = require("./lib/org");

const ORG = "org_fleet_w1209po01", OTHER = "org_fleet_w1209po02", ACCT = "acct_fleetw1209po";
const AT = Math.floor(Date.parse("2026-12-08T15:00:00Z") / 1000);   // 10:00 in New York, 8 December
const charge = (id, cents, pi) => ({ id, object: "balance_transaction", type: "charge", amount: cents, fee: Math.round(cents * 0.03 + 30), created: AT,
  net: cents - Math.round(cents * 0.03 + 30), description: "Card", source: { id: "ch_" + id, object: "charge", payment_intent: pi } });
const LINES = [charge("txn_w1209ten", 1000, "pi_w1209ten"), charge("txn_w1209twentyfive", 2500, "pi_w1209twentyfive"),
  { id: "txn_w1209refund", object: "balance_transaction", type: "refund", amount: -500, fee: 0, net: -500, created: AT, source: { id: "re_w1209", object: "refund", payment_intent: "pi_w1209gone" } }];
const PAYOUT = { id: "po_w1209dec9", object: "payout", amount: LINES.reduce((s, l) => s + l.net, 0), arrival_date: AT + 86400, status: "paid", currency: "usd" };

function stripeStandIn() {
  return new Promise(res => {
    const srv = http.createServer((req, r) => {
      r.setHeader("content-type", "application/json");
      const u = new URL(req.url, "http://x"), acct = req.headers["stripe-account"];
      if (acct !== ACCT) { r.statusCode = 404; return r.end(JSON.stringify({ error: { code: "resource_missing", message: "No such account" } })); }
      if (u.pathname === "/v1/payouts/" + PAYOUT.id) return r.end(JSON.stringify(PAYOUT));
      if (u.pathname === "/v1/balance_transactions") return r.end(JSON.stringify({ object: "list", data: LINES, has_more: false }));
      const m = u.pathname.match(/^\/v1\/balance_transactions\/(.+)$/), line = m && LINES.find(l => l.id === m[1]);
      if (line) return r.end(JSON.stringify(line));
      r.statusCode = 404; r.end(JSON.stringify({ error: { code: "resource_missing", message: "No such object" } }));
    });
    srv.on("error", e => { console.log("  stand-in could not listen on", STRIPE_MOCK_PORT, e.code); res(null); });
    srv.listen(STRIPE_MOCK_PORT, () => res(srv));
  });
}
const lines = async tok => ((await api("GET", "/finance/payout-lines?payout=" + PAYOUT.id, tok)).body || {}).rows || [];

run(async () => {
  const srv = await stripeStandIn();
  try {
    const admin = await freshOrg(ORG, "Fleet Payout Org");
    const other = await freshOrg(OTHER, "Fleet Other Payout Org");
    await q("UPDATE orgs SET stripe_account_id = $1 WHERE id = $2", [ACCT, ORG]);
    const email = `staff-${ORG}@fleet.test`;
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Pip Payouts','staff')`, ["u_staff_" + ORG, ORG, email, bcrypt.hashSync(PASSWORD, 4)]);
    const staff = await login(email, PASSWORD);
    const ruth = await person(admin, "Ruth Receipts");
    const sam = await person(admin, "Sam Stripe");
    const stranger = await person(other, "Olga Otherorg");

    const before = await lines(admin);
    const ten = before.find(r => r.id === "txn_w1209ten") || {};
    ok("setup: the $10 charge reads as a line on no gift", ten.kind === "charge" && !ten.giftId && ten.grossCents === 1000, before);

    const rec = await api("POST", "/finance/payout-lines/record", staff, { line: "txn_w1209ten", donorId: ruth });
    ok("the staff member records the $10 line as a gift from a person she picks", rec.status === 200 && !!rec.body.giftId && /\$10\.00 charge as a gift from Ruth Receipts/.test(rec.body.sentence || ""), rec.body);
    const [g] = await q("SELECT amount::numeric AS amount, date::text AS date, donor_id, stripe_payment_id FROM gifts WHERE id = $1", [rec.body.giftId]);
    ok("the gift carries Stripe's amount, the charge's own day and its payment intent", !!g && Number(g.amount) === 10 && g.date === "2026-12-08" && g.donor_id === ruth && g.stripe_payment_id === "pi_w1209ten", g);
    const after = (await lines(staff)).find(r => r.id === "txn_w1209ten") || {};
    ok("the payout line now links to her", after.donorId === ruth && after.giftId === rec.body.giftId, after);

    const again = await api("POST", "/finance/payout-lines/record", admin, { line: "txn_w1209ten", donorId: sam });
    ok("the same charge cannot become a second gift", again.status === 409 && again.body.error === "already_a_gift", again.body);
    const n = (await q("SELECT COUNT(*)::int AS n FROM gifts WHERE org_id = $1 AND stripe_payment_id = 'pi_w1209ten'", [ORG]))[0].n;
    ok("one gift for the charge", n === 1, n);

    const adm = await api("POST", "/finance/payout-lines/record", admin, { line: "txn_w1209twentyfive", donorId: sam });
    ok("the admin records the $25 line too", adm.status === 200 && /\$25\.00/.test(adm.body.sentence || ""), adm.body);

    const ref = await api("POST", "/finance/payout-lines/record", admin, { line: "txn_w1209refund", donorId: sam });
    ok("a refund line is refused in words", ref.status === 409 && ref.body.error === "not_a_charge" && /Only a charge/.test(ref.body.sentence || ""), ref.body);
    const nobody = await api("POST", "/finance/payout-lines/record", admin, { line: "txn_w1209twentyfive" });
    ok("no person picked asks for one", nobody.status === 400 && nobody.body.error === "pick_person", nobody.body);
    const theirs = await api("POST", "/finance/payout-lines/record", admin, { line: "txn_w1209twentyfive", donorId: stranger });
    ok("another org's person cannot be picked", theirs.status === 400, theirs.body);
    const otherOrg = await api("POST", "/finance/payout-lines/record", other, { line: "txn_w1209twentyfive", donorId: stranger });
    ok("another org cannot record this org's line", otherOrg.status === 404, otherOrg.body);
  } finally { if (srv) srv.close(); }
});
