// fleet: "Undo refund never submits for card refunds (Waves 26, 33, 42, 101; four confirmations, two donors). W17 $10
// refund and W93 $4 refund: dialog stays open; the W93 attempt added 'That refund went back to the card through
// Stripe, and Steward can't take it back from here.' Manual cash refunds undo at once (Wave 114)."
// fixed by: MONEY-2
// inputs: a $10 card gift through a giving page (Stripe, local mock), refunded $4 through Stripe; a $30 cash gift
// refunded $10; the profile's Giving tab rows
//
// Read in code: the profile's button decided on the refunded gift's stripe_payment_id, a field its reader
// (useProfilePipeline) never carried, so every card refund offered Undo and the server refused it after the click.
// Each refund row now carries the server's own rule (GET /donors/:id undo_refund, shared/numbers/refundUndoState.js).
// tests/money4.test.js §2b runs it with the refusal's words.
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, person, give, run } = require("./lib/org");
const { pageGift, mock } = require("./lib/stripe");

const ORG = "org_fleet_w1208r01";
run(async () => {
  const srv = await mock();
  const tok = await freshOrg(ORG, "Fleet W-1208-Refunds-01 (test)", { sql: `UPDATE orgs SET stripe_account_id='acct_fleet_w1208r01', stripe_connected=true WHERE id=$1` });
  const today = require("../clock").civilDay();
  await q(`INSERT INTO giving_pages (id,org_id,slug,title,status) VALUES ('gp_fleet_w1208r01',$1,'w93','W93 page','active')`, [ORG]);
  const { pi } = await pageGift({ account: "acct_fleet_w1208r01", pageId: "gp_fleet_w1208r01", cents: 1000, email: "w93.card@fleet.invalid", name: "Ambrose Tillinghast" });
  let pg = null;
  for (let i = 0; i < 40 && !pg; i++) { [pg] = await q(`SELECT id, donor_id FROM gifts WHERE org_id=$1 AND stripe_payment_id=$2`, [ORG, pi]); if (!pg) await new Promise(r => setTimeout(r, 150)); }
  const card = pg && await api("POST", `/gifts/${pg.id}/refund`, tok, { amount: 4, date: today, reason: "Asked for $4 back", confirmStripe: true, confirmAmount: 4 });
  const rows = pg ? ((await api("GET", `/donors/${pg.donor_id}`, tok)).body || {}).gifts || [] : [];
  const cr = rows.find(r => r.refund_of === (pg && pg.id));
  ok("a card refund through Stripe offers no Undo: 'Refunded through Stripe on <date>', and record a new gift to correct it", !srv
    || (!!card && card.status === 201 && !!cr && cr.undo_refund && cr.undo_refund.open === false && /^Refunded through Stripe on [A-Z][a-z]{2} \d{1,2}, \d{4}\..*To correct it, record a new gift\.$/.test(cr.undo_refund.words)), cr && cr.undo_refund);
  const cashGiver = await person(tok, "Clementine Harrowgate");
  const cg = await give(tok, cashGiver, { amount: 30, date: today, paymentMethod: "cash" });
  const cashRf = await api("POST", `/gifts/${cg}/refund`, tok, { amount: 10, date: today, reason: "Overpaid at the door" });
  const crow = (((await api("GET", `/donors/${cashGiver}`, tok)).body || {}).gifts || []).find(r => r.refund_of === cg);
  ok("a cash refund keeps its Undo", cashRf.status === 201 && !!crow && crow.undo_refund && crow.undo_refund.open === true, crow && crow.undo_refund);
  const un = await api("POST", `/refunds/${crow && crow.id}/undo`, tok, { reason: "Recorded on the wrong gift" });
  ok("…and it undoes at once", un.status === 200, un.body);
  if (srv) srv.close();
});
