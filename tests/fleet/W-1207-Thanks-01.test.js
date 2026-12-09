// fleet: "After a $20 partial refund of a $50 gift, the draft still thanks for $50." And (7 to 8 Dec): "W93 $10 gift, $4
// refund, net $6 in profile and Finance, draft still says first gift of $10, panels and queue stay gross."
// fixed by: MONEY-2
// inputs: a $50 cash gift (made-up donor), its thank-you draft; Record a refund, $20; Acknowledgments' queue and the
// profile's thank-you step. Then a $10 card gift through a giving page, refunded $4 through Stripe (local mock).
//
// Confirmed on staging (read-only SQL): the W93 draft still read "first gift of $10" after the $4 refund. A refund
// wrote its row and noted the task; the draft's words, the queue and the step read the gift's gross amount. Now the
// unsent draft is rewritten to the amount after refunds with a line saying why (server/donors/refundDraft.js), and the
// queue and the step read net. tests/thanks1-receipt-vs-thanks.test.js §6 runs Undo refund and her own words too.
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, person, give, run } = require("./lib/org");
const { pageGift, mock } = require("./lib/stripe");

const ORG = "org_fleet_w1207t01";
run(async () => {
  const srv = await mock();
  const tok = await freshOrg(ORG, "Fleet W-1207-Thanks-01 (test)", { sql: `UPDATE orgs SET stripe_account_id='acct_fleet_w1207t01', stripe_connected=true WHERE id=$1` });
  const today = require("../clock").civilDay();
  const who = await person(tok, "Barnaby Quillfeather");
  const g = await give(tok, who, { amount: 50, date: today, paymentMethod: "cash" });
  const rf = await api("POST", `/gifts/${g}/refund`, tok, { amount: 20, date: today, reason: "Paid twice" });
  const [d] = await q(`SELECT * FROM thank_you_drafts WHERE org_id=$1 AND gift_id=$2`, [ORG, g]);
  ok("after a $20 partial refund of a $50 gift, the draft thanks for $30", rf.status === 201 && !!d && /\$30\b/.test(d.body) && !/\$50\b/.test(d.body), d);
  ok("…with a line saying it changed and why", !!d && /^Changed after a refund: \$20 of the \$50 gift/.test(d.amount_note || ""), d && d.amount_note);
  // W93: a $10 card gift through a giving page, $4 refunded through Stripe.
  await q(`INSERT INTO giving_pages (id,org_id,slug,title,status) VALUES ('gp_fleet_w1207t01',$1,'w93','W93 page','active')`, [ORG]);
  const { pi } = await pageGift({ account: "acct_fleet_w1207t01", pageId: "gp_fleet_w1207t01", cents: 1000, email: "w93.giver@fleet.invalid", name: "Tybalt Wickersham" });
  let pg = null;
  for (let i = 0; i < 40 && !pg; i++) { [pg] = await q(`SELECT id, donor_id FROM gifts WHERE org_id=$1 AND stripe_payment_id=$2`, [ORG, pi]); if (!pg) await new Promise(r => setTimeout(r, 150)); }
  const r4 = pg && await api("POST", `/gifts/${pg.id}/refund`, tok, { amount: 4, date: today, reason: "Asked for $4 back", confirmStripe: true, confirmAmount: 4 });
  const queue = ((await api("GET", "/thank-yous", tok)).body || {}).drafts || [];
  const qd = pg && queue.find(x => x.giftId === pg.id);
  ok("W93: the queue's draft thanks for $6, never $10", !srv || (!!r4 && r4.status === 201 && !!qd && qd.amount === 6 && /\$6\b/.test(qd.body) && !/\$10\b/.test(qd.body)), { status: r4 && r4.status, qd: qd && { amount: qd.amount, body: qd.body } });
  const step = pg && ((((await api("GET", `/threads?donorId=${pg.donor_id}&scope=all`, tok)).body) || {}).list || []).find(it => it.lastTouch && it.lastTouch.kind === "gift");
  ok("W93: the profile's thank-you step says $6 received", !srv || (!!step && step.lastTouch.amount === 6), step && step.lastTouch);
  if (srv) srv.close();
});
