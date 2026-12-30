// tests/lib/fix231Checks.js · FIX-231. A WON ITEM IS PAID ONCE, BY ANY ROUTE, AND THEN NOTHING ASKS AGAIN.
//
// Run by tests/fix20-auction-double-checkout.test.js, which plays Stripe: `sessions` is every card page and its status, and
// `stripe.down` makes Stripe unreadable. An org and people of its own; nothing is sent.
//
// ON MAIN: there is no way to record a check (§1); a check typed as a gift leaves the item unpaid with nobody asked (§3); the
// step and the email stay after a CARD payment (§2); a deleted gift leaves the item "Paid" (§5).
// PLANTED AND WATCHED FAIL, one at a time, in server/events/auctionPaid.js:
//   · the lock in record() taken away          §1, three presses at once
//   · cardInTheWay answering null              §1, a card page open, finished, unreadable
//   · settle() doing nothing                   §1, §2, §4
//   · HERE() answering true                    §5, every door
//   · the item's UPDATE after the gift not asked if it took     §1, a card landing between
//   · §7, against the build before the review      9 checks red, then it stops at a card page that never opened
"use strict";
const { undoAndWait } = require("./undoWait");
const { assertSurfacesAgree } = require("./surfacesAgree");
const O = require("../fleet/lib/org");
const { BASE } = require("../helpers");
const { testNow } = require("../clock");

module.exports = async function fix231Checks({ ok, api, q, sessions, calls, stripe, fire, settle }) {
  const ORG = "org_fleet_fix231", ACCT = "acct_fix231", N = "Saltmarsh Youth Arts (test)";
  const tok = await O.freshOrg(ORG, N, { slug: "fix231-auctions" });
  await q(`UPDATE orgs SET stripe_connected=true, stripe_account_id=$2, receipts_enabled=true, legal_name='Saltmarsh Youth Arts Inc.', ein='00-5193821', receipt_address='7 Quay Street, Saltmarsh, ME 04101' WHERE id=$1`, [ORG, ACCT]);
  await q(`INSERT INTO accounts (id,org_id,code,name,type) VALUES ('acc_fix231',$1,'4010','Contributions','revenue')`, [ORG]);
  await q(`INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ('ff_fix231',$1,'General',false)`, [ORG]);
  const today = (await q("SELECT TO_CHAR(NOW() AT TIME ZONE 'America/New_York','YYYY-MM-DD') AS d"))[0].d, plus = n => new Date(Date.parse(today) + n * 864e5).toISOString().slice(0, 10);
  const text = h => h.split("</style>").pop().replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  const cents = v => Math.round(Number(v) * 100);

  const ev = (await api("POST", "/events", tok, { name: "Harbor Gala", date: today, eventType: "gala" })).body;
  const auc = (await api("POST", "/auctions", tok, { title: "Gala auction", opensLocal: `${plus(-1)}T09:00`, closesLocal: `${plus(1)}T09:00`, eventId: ev.id })).body;
  let n = 0; const links = new Map(), bids = new Map();   // the bid a person's page shows, as it was when they opened it
  const seen = async it => { const w = (await api("GET", `/auctions/${auc.id}`, tok)).body.items.find(i => i.id === it).winner; bids.set(it, w.bidId); return w; };
  const item = async (title, donorId, amount = "200", fmv = "40") => {
    const it = (await api("POST", `/auctions/${auc.id}/items`, tok, { title, startingBid: "50", bidIncrement: "10", fmv })).body.id;
    const w = await api("POST", `/auction-items/${it}/winner`, tok, { donorId, amount });
    if (w.status !== 200) throw new Error("no winner: " + JSON.stringify(w.body));
    links.set(it, new URL((await seen(it)).payUrl).pathname);
    return it;
  };
  const won = async (title, name, amount, fmv) => { const d = await O.person(tok, name, { email: `w${++n}@fix231.invalid` }); return { d, it: await item(title, d, amount, fmv) }; };
  const view = async it => { const v = (await api("GET", `/auctions/${auc.id}`, tok)).body; return { ...v.items.find(i => i.id === it), raised: cents(v.figures["auction-raised"].value), flags: (v.refundFlags || []).filter(f => f.item_id === it), drafts: v.drafts }; };
  const payPage = async it => text(await (await fetch(BASE + path(it))).text());
  const path = it => links.get(it);   // the pay link staff copy, as it was when the winner was recorded
  const paid = (it, b = {}) => api("POST", `/auction-items/${it}/paid`, tok, { bidId: bids.get(it), method: "Check", checkNumber: "1041", date: today, ...b });
  const gifts = d => q("SELECT id, amount::text AS amount, quid_pro_quo_value::text AS v, deductible_amount::text AS ded, quid_pro_quo_desc AS words, event_id, campaign, payment_method AS method, check_number, stripe_payment_id, created_by FROM gifts WHERE org_id=$1 AND donor_id=$2 ORDER BY created_at", [ORG, d]);
  const total = async d => cents((await q("SELECT total_giving FROM donors WHERE id=$1", [d]))[0].total_giving);
  const type = (d, amount = 200, date = today) => O.give(tok, d, { amount, date, type: "check", paymentMethod: "Check" });
  const old = it => q("UPDATE auction_items SET closed_at = NOW() - INTERVAL '3 days' WHERE id=$1", [it]);
  const sweep = async () => (await api("POST", "/auctions/run-unpaid-sweep", tok, {})).body;
  const steps = d => q("SELECT id, next_step_label AS label, closed_at IS NOT NULL AS shut, close_kind AS kind, closing_interaction_id AS line FROM threads WHERE org_id=$1 AND donor_id=$2 AND created_by='system:auction-unpaid' ORDER BY created_at", [ORG, d]);
  const emails = (body = {}) => api("POST", `/auctions/${auc.id}/winner-emails`, tok, body);
  const draft = d => q("SELECT id, status, body FROM milestone_drafts WHERE org_id=$1 AND donor_id=$2 AND milestone_key LIKE 'auction-winner:%' ORDER BY created_at", [ORG, d]);
  const card = async (x, id, amount = 20000) => {
    const [b] = await q("SELECT id FROM auction_bids WHERE item_id=$1 ORDER BY amount DESC LIMIT 1", [x.it]), [p] = await q("SELECT email FROM donors WHERE id=$1", [x.d]);
    return fire({ id: `evt_f231_${id}_${Math.random()}`, type: "payment_intent.succeeded", account: ACCT, created: Math.floor(testNow() / 1000), data: { object: { id: `pi_f231_${id}`, object: "payment_intent", amount, amount_received: amount, currency: "usd",
      receipt_email: p.email, metadata: { org_id: ORG, auction_item_id: x.it, auction_bid_id: b.id, donor_name: "Card Payer" } } } });
  };
  const openPage = async it => { const from = calls.length; const r = await fetch(BASE + path(it), { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "" });
    return { to: r.headers.get("location") || "", id: (calls.slice(from).find(c => c.verb === "create") || {}).id }; };
  const mailBefore = (await q("SELECT COUNT(*)::int AS n FROM milestone_drafts WHERE org_id=$1 AND status='sent'", [ORG]))[0].n;

  // ── §1 A CHECK OR CASH ────────────────────────────────────────────────────
  const ada = await won("Sail day", "Ada Lane");
  await old(ada.it); await sweep(); await emails();
  ok("FIX-231 §1 before: an unpaid winner has a step and an email with their pay link", (await steps(ada.d)).length === 1 && (await draft(ada.d))[0]?.body.includes(ada.it));
  const before = await view(ada.it);
  const three = await Promise.all([paid(ada.it), paid(ada.it), paid(ada.it)]);
  let g = await gifts(ada.d), v = await view(ada.it);
  ok("§1 Record a check, pressed three times at once: one gift, and every press says it is paid", g.length === 1 && three.every(r => r.status === 200 && r.body.giftId === g[0].id), [three.map(r => [r.status, r.body]), g]);
  ok("§1 the gift is the winning bid, $40 of it for the item and $160 deductible, on the event, with the check number and who saved it",
    g.length === 1 && cents(g[0].amount) === 20000 && cents(g[0].v) === 4000 && cents(g[0].ded) === 16000 && g[0].words === 'Auction item "Sail day", fair market value $40' && g[0].event_id === ev.id
      && g[0].campaign === "Harbor Gala" && g[0].method === "Check" && g[0].check_number === "1041" && g[0].created_by === `u_${ORG}`, g);
  ok("§1 the item is paid, Raised goes up by $200 and the person's total is $200", v.paidGiftId === g[0]?.id && v.raised - before.raised === 20000 && await total(ada.d) === 20000, [v.raised, before.raised]);
  let page = await payPage(ada.it);
  ok("§1 her pay page says Paid. Thank you., offers no payment and doesn't promise an email", /Paid\. Thank you\./.test(page) && !/Pay \$/.test(page) && !/by email/.test(page), page);
  let s = await steps(ada.d);
  ok("§1 the step is done by the payment, and the unsent email is set aside", s.length === 1 && s[0].shut && s[0].kind === "outcome" && !!s[0].line && (await draft(ada.d)).every(d => d.status === "archived"), [s, await draft(ada.d)]);
  await sweep();
  ok("§1 the hourly check opens no step for an item paid by hand", (await steps(ada.d)).length === 1, await steps(ada.d));
  await api("POST", `/gifts/${g[0]?.id}/receipt`, tok, { send: false });
  const [rc] = await q("SELECT id, receipt_number, deductible_amount::text AS ded FROM receipts WHERE gift_id=$1", [g[0]?.id]);
  ok("§1 its receipt says $160 is deductible", rc && cents(rc.ded) === 16000, rc);
  const blocked = await api("DELETE", `/gifts/${g[0]?.id}`, tok);
  ok("§1 Undo with a receipt out says to void that first, and the item stays paid", blocked.status === 409 && /Void the receipt first/.test(blocked.body.message) && !!(await view(ada.it)).paidGiftId, blocked.body);
  await card(ada, "late"); await settle(1500);
  v = await view(ada.it);
  ok("§1 a card payment landing after the check: still one gift, and one payment to refund", (await gifts(ada.d)).length === 1 && v.flags.length === 1 && v.flags[0].stripe_payment_id === "pi_f231_late" && await total(ada.d) === 20000, [await gifts(ada.d), v.flags]);

  const bad = [];
  for (const [b, says] of [[{ date: plus(1) }, "can't be in the future"], [{ date: "2026-02-31" }, "Enter the date"], [{ date: "" }, "Enter the date"], [{ method: "Barter" }, "Choose how they paid"]]) {
    const r = await paid(ada.it, b); if (r.status !== 400 || !String(r.body.message).includes(says)) bad.push([b, r.status, r.body]); }
  ok("§1 a date in the future, a date that isn't one, or no method is refused with the reason", !bad.length, bad);

  const cora = await won("Oars", "Cora Finch");
  const pg = await openPage(cora.it);
  let r = await paid(cora.it, { method: "Cash" });
  ok("§1 a card page open: it is closed in Stripe, then the cash is saved", pg.id && sessions.get(pg.id).status === "expired" && r.status === 200 && (await gifts(cora.d)).length === 1 && (await gifts(cora.d))[0].method === "Cash" && !(await gifts(cora.d))[0].check_number, [pg, r.body]);
  const again = await openPage(cora.it);
  ok("§1 …and the pay link opens no other card page", !again.id && !/checkout\.stripe/.test(again.to), again);
  const dora = await won("Kite", "Dora Webb"), done = await openPage(dora.it);
  sessions.get(done.id).status = "complete";
  r = await paid(dora.it);
  ok("§1 a card page just finished: nothing is recorded, and it says so", r.status === 409 && r.body.message === "Dora Webb just paid for this by card. Nothing was recorded here, so it isn't counted twice." && !(await gifts(dora.d)).length, r.body);
  sessions.get(done.id).status = "open"; stripe.down = true;
  r = await paid(dora.it); stripe.down = false;
  ok("§1 Stripe can't be read: nothing is recorded, and it says so", r.status === 409 && r.body.message === "Steward couldn't check whether Dora Webb is paying by card right now, so nothing was recorded. Try again in a minute." && !(await gifts(dora.d)).length, r.body);

  // A stop between the gift and the item, and a card taking the item in that same gap.
  await q(`CREATE OR REPLACE FUNCTION f231_stop() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'stopped'; END $f$`);
  await q(`CREATE TRIGGER f231_stop BEFORE UPDATE OF paid_gift_id ON auction_items FOR EACH ROW WHEN (NEW.id = '${dora.it}') EXECUTE FUNCTION f231_stop()`);
  r = await paid(dora.it);
  await q("DROP TRIGGER f231_stop ON auction_items");
  ok("§1 stopped between the gift and the item: neither is saved", r.status >= 500 && !(await gifts(dora.d)).length && !(await view(dora.it)).paidGiftId && await total(dora.d) === 0, [r.status, await gifts(dora.d)]);
  await q(`CREATE OR REPLACE FUNCTION f231_stop() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN PERFORM pg_sleep(1.5); RETURN NEW; END $f$`);
  await q(`CREATE TRIGGER f231_stop BEFORE INSERT ON interactions FOR EACH ROW WHEN (NEW.donor_id = '${dora.d}') EXECUTE FUNCTION f231_stop()`);
  const slow = paid(dora.it); await settle(700);
  await q("UPDATE auction_items SET paid_payment_id='pi_f231_between' WHERE id=$1", [dora.it]);   // the webhook's claim, in the gap
  r = await slow; await q("DROP TRIGGER f231_stop ON interactions"); await q("DROP FUNCTION f231_stop()");
  ok("§1 a card payment taking the item while the check was being saved: the check isn't recorded, and it says why", r.status === 409 && /just paid by card/.test(r.body.message) && !(await gifts(dora.d)).length, r.body);
  await card(dora, "between"); await settle(1200);
  ok("§1 …and that card's gift is the one gift", (await gifts(dora.d)).length === 1 && (await view(dora.it)).paidGiftId === (await gifts(dora.d))[0].id, await gifts(dora.d));

  // ── §2 A CARD, AS BEFORE, AND THEN NOTHING ASKS ───────────────────────────
  const eli = await won("Rope", "Eli Marsh"); const spare = await item("Buoy", eli.d);
  await old(eli.it); await sweep(); await emails();
  const [asked] = await draft(eli.d), was = await view(eli.it);
  await q("UPDATE milestone_drafts SET body = body || ' ' WHERE id=$1", [asked.id]);
  await card(eli, "eli"); await settle(1500);
  g = await gifts(eli.d); v = await view(eli.it);
  ok("§2 control: a card payment is one gift of $200, $160 deductible, on the event, and Raised goes up by it", g.length === 1 && cents(g[0].amount) === 20000 && cents(g[0].v) === 4000 && cents(g[0].ded) === 16000 && g[0].event_id === ev.id && g[0].stripe_payment_id === "pi_f231_eli"
    && v.raised - was.raised === 20000 && await total(eli.d) === 20000, g);
  const [erc] = await q("SELECT deductible_amount::text AS ded FROM receipts WHERE gift_id=$1", [g[0]?.id]);
  ok("§2 control: its receipt says $160, and the pay page says it is on its way", erc && cents(erc.ded) === 16000 && /Your receipt is on its way by email/.test(await payPage(eli.it)), erc);
  ok("§2 after a CARD payment the step is done and the email is set aside", (await steps(eli.d)).filter(x => !x.shut).length === 0 && (await draft(eli.d))[0].status === "archived", [await steps(eli.d), await draft(eli.d)]);
  const more = await emails(), left = (await draft(eli.d)).filter(d => d.status === "pending_review");
  ok("§2 preparing again writes one for what they still owe, without the paid item", more.status === 200 && left.length === 1 && left[0].body.includes(spare) && !left[0].body.includes(eli.it), [more.body, left]);
  // An email that slipped through: written before, still waiting, its item paid.
  await q("UPDATE milestone_drafts SET status='pending_review', archived_at=NULL, reviewed_at=NOW() WHERE id=$1", [asked.id]);
  const send = await api("POST", `/milestone-drafts/${asked.id}/send`, tok, {});
  ok("§2 Send refuses it, naming the item", send.status === 409 && send.body.error === "Rope is paid, so this email wasn't sent. Discard it, or prepare it again.", send.body);
  const plan = await api("POST", "/send-plans", tok, { kind: "milestone", ids: [asked.id] });
  ok("§2 and so does sending many at once", JSON.stringify(plan.body).includes("Rope is paid, so this email wasn't sent."), [plan.status, plan.body]);
  await q("UPDATE milestone_drafts SET status='archived', archived_at=NOW() WHERE id=$1", [asked.id]);
  r = await paid(spare);
  ok("§2 a check for the other item, with an email waiting: nothing is left to prepare, so it doesn't say so", r.status === 200 && !/Prepare/.test(r.body.sentence), r.body);

  // The payment told again after its mark was missed.
  const fay = await won("Net", "Fay Dorn"); await card(fay, "fay"); await settle(1200);
  await q("UPDATE auction_items SET paid_gift_id=NULL, paid_at=NULL WHERE id=$1", [fay.it]);
  r = await paid(fay.it);
  ok("§2 a card payment whose gift isn't marked yet: a check is refused", r.status === 409 && /just paid for this by card/.test(r.body.message), r.body);
  await card(fay, "fay"); await settle(1000);
  ok("§2 told again, the item is marked by the gift that is here, and there is still one", (await gifts(fay.d)).length === 1 && !!(await view(fay.it)).paidGiftId);

  // ── §3 A PAYMENT ALREADY TYPED AS A GIFT ──────────────────────────────────
  const ben = await won("Harvest quilt", "Ben Moss", "450", "300"); await old(ben.it);
  const early = await type(ben.d, 450, plus(-9)), typed = await type(ben.d, 450);
  v = await view(ben.it);
  ok("§3 a gift of the winning bid dated since it closed is asked about on the row; an earlier one isn't", v.maybePaid?.length === 1 && v.maybePaid[0].id === typed && !v.paidGiftId, v.maybePaid);
  ok("§3 the pay page doesn't change on a guess", /Pay \$450/.test(await payPage(ben.it)));
  let em = await emails();
  ok("§3 Prepare the winners' emails leaves him out and says why", em.body.maySentence === "1 winner may have paid already. Answer the question beside their name first." && !(await draft(ben.d)).length, em.body);
  r = await paid(ben.it);
  ok("§3 Record asks first and saves nothing (Cancel is not pressing again)", r.status === 409 && r.body.error === "is_it_this" && r.body.gifts.length === 1 && (await gifts(ben.d)).length === 2, r.body);
  await q("DELETE FROM threads WHERE org_id=$1 AND donor_id=$2", [ORG, ben.d]);   // his gifts' thank-you step, done with
  await sweep();
  ok("§3 the step says to look, not to send the pay link", (await steps(ben.d)).some(x => /may be the payment/.test(x.label) && !/pay link/.test(x.label)), await steps(ben.d));
  await api("POST", `/gifts/${typed}/receipt`, tok, { send: false });
  const Y = today.slice(0, 4); await api("POST", `/donors/${ben.d}/year-end-statement`, tok, { year: Y, send: false });
  const stmt = async () => { const b = (await api("GET", `/receipts/year-end/ready?year=${Y}`, tok)).body; return (b.outOfDate || []).some(o => o.name === "Ben Moss"); };
  const right = await stmt();
  r = await paid(ben.it, { giftId: typed }); g = await gifts(ben.d); v = await view(ben.it);
  const mine = g.find(x => x.id === typed) || {};
  ok("§3 Yes: no gift is added, its amount doesn't move, and it now carries the item's value, words and event", r.status === 200 && g.length === 2 && cents(mine.amount) === 45000 && cents(mine.v) === 30000 && cents(mine.ded) === 15000 && mine.event_id === ev.id && /Harvest quilt/.test(mine.words) && await total(ben.d) === 90000, [r.body, g]);
  ok("§3 the item is paid and its step is done", v.paidGiftId === typed && (await steps(ben.d)).every(x => x.shut));
  ok("§3 the receipt that went before says too much, and the row says by how much", v.wrongReceipt?.saysCents === 45000 && v.wrongReceipt.deductibleCents === 15000 && !!v.wrongReceipt.receiptNumber, v.wrongReceipt);
  ok("§3 his year-end statement was right before and is out of date after", right === false && (await stmt()) === true, [right, await stmt()]);
  const back = await api("POST", r.body.undo.path, tok, r.body.undo.body);
  const un = (await gifts(ben.d)).find(x => x.id === typed);
  ok("§3 its Undo puts the gift back as it was typed and the item is unpaid", back.status === 200 && un.v === null && un.ded === null && un.event_id === null && !(await view(ben.it)).paidGiftId && (await view(ben.it)).maybePaid.length === 1, [back.body, un]);
  r = await paid(ben.it, { notThese: [typed] });
  ok("§3 No: another $450 is recorded, and the first stays as it is", r.status === 200 && (await gifts(ben.d)).length === 3 && (await gifts(ben.d)).find(x => x.id === typed).v === null && await total(ben.d) === 135000, r.body);
  void early;

  const gus = await won("Anchor", "Gus Hale"), two = await item("Lantern", gus.d), one = await type(gus.d);
  ok("§3 one check, two items of the same amount: both ask", (await view(gus.it)).maybePaid.length === 1 && (await view(two)).maybePaid.length === 1);
  await paid(gus.it, { giftId: one });
  r = await paid(two, { giftId: one });
  ok("§3 …it pays for one, the other stops asking, and it can't pay for both", (await view(two)).maybePaid.length === 0 && r.status === 409 && r.body.error === "not_that_gift" && (await gifts(gus.d)).length === 1, r.body);
  await emails(); await paid(two);
  const not = [];   // gifts that can't be this payment
  const hal = await won("Compass", "Hal Reed");
  const refunded = await type(hal.d); await api("POST", `/gifts/${refunded}/refund`, tok, { amount: "50", date: today, reason: "Asked for it back" });
  if ((await view(hal.it)).maybePaid.length) not.push("refunded in part");
  await type(hal.d, 199.99); if ((await view(hal.it)).maybePaid.length) not.push("a cent off");
  const pl = await type(hal.d); await q("INSERT INTO pledges (id,org_id,donor_id,amount,due_date,status) VALUES ('pl_f231',$1,$2,400,$3,'open')", [ORG, hal.d, today]); await q("UPDATE gifts SET pledge_id='pl_f231' WHERE id=$1", [pl]);
  if ((await view(hal.it)).maybePaid.length) not.push("a pledge payment");
  const tick = await type(hal.d); await q("UPDATE gifts SET quid_pro_quo_value=10, deductible_amount=190 WHERE id=$1", [tick]);
  if ((await view(hal.it)).maybePaid.length) not.push("value already taken off");
  ok("§3 a gift refunded, a cent off, paying a pledge, or with value taken off is never asked about", !not.length, not);

  // ── §4 WHAT IT SAYS WHEN THEY WON MORE ────────────────────────────────────
  const ivy = await won("Chart", "Ivy Sable"); const ivy2 = await item("Sextant", ivy.d);
  await emails(); r = await paid(ivy.it);
  ok("§4 their email asked for two: it is set aside, and the message says to prepare again", r.body.sentence.endsWith("The email to Ivy Sable asked for this too, so it was set aside. Prepare the winners' emails again.") && (await draft(ivy.d)).every(d => d.status === "archived"), r.body);
  await emails();
  ok("§4 preparing again asks only for the other", (await draft(ivy.d)).filter(d => d.status === "pending_review").map(d => [d.body.includes(ivy2), d.body.includes(ivy.it)]).join() === "true,false");
  const busy = await won("Bell", "Jon Pike"); await old(busy.it);
  await q(`INSERT INTO threads (id,org_id,donor_id,opened_on,next_step_type,next_step_label,due_date,created_by) SELECT 'th_f231',org_id,'${busy.d}',opened_on,'call','Call about the board',due_date,'system:test' FROM threads WHERE org_id=$1 LIMIT 1`, [ORG]);
  await sweep(); await paid(busy.it); await sweep();
  const [other] = await q("SELECT closed_at FROM threads WHERE id='th_f231'");
  ok("§4 a winner with another open step: that step stays theirs, and paying opens none", other && other.closed_at === null && !(await steps(busy.d)).some(x => /Bell/.test(x.label)), await steps(busy.d));

  // ── §5 A PAYMENT TAKEN AWAY ───────────────────────────────────────────────
  const unpaidAgain = async (it, label) => { const x = await view(it); ok(`§5 ${label}: Not paid yet again, Raised without it`, !x.paidGiftId && !!x.winner, { paid: x.paidGiftId }); return x; };
  const kay = await won("Tiller", "Kay Orr"); await old(kay.it); await sweep();
  r = await paid(kay.it); const kg = r.body.giftId;
  await api("DELETE", r.body.undo.path, tok); await unpaidAgain(kay.it, "the profile's delete, and Undo in the message");
  ok("§5 …the pay page takes a card again", /Pay \$200/.test(await payPage(kay.it)) && !!(await openPage(kay.it)).id);
  const swept = await sweep();
  ok("§5 …and the hourly check can ask staff again", (await steps(kay.d)).filter(x => !x.shut).length === 1, [swept, await steps(kay.d)]);
  await api("POST", `/gifts/${kg}/restore`, tok, {});
  ok("§5 restoring the gift makes it paid again", (await view(kay.it)).paidGiftId === kg && /Paid\. Thank you/.test(await payPage(kay.it)));
  await api("DELETE", `/gifts/${kg}`, tok); r = await paid(kay.it, { method: "Cash" });
  const rest = await api("POST", `/gifts/${kg}/restore`, tok, {});
  ok("§5 another payment came meanwhile: restoring the first keeps the second as the payment", r.status === 200 && r.body.giftId !== kg && rest.status === 200 && (await view(kay.it)).paidGiftId === r.body.giftId, [r.body, rest.body]);
  await api("DELETE", `/gifts/${r.body.giftId}`, tok); await api("DELETE", `/gifts/${kg}`, tok);
  await card(kay, "kay"); await settle(1200);
  ok("§5 a card paying after a check was taken away: one gift, no refund flag", (await gifts(kay.d)).length === 1 && !(await view(kay.it)).flags.length, [await gifts(kay.d), (await view(kay.it)).flags]);

  const lou = await won("Pennant", "Lou Bray"); await card(lou, "lou"); await settle(1200);
  const [lg] = await gifts(lou.d); await q("UPDATE receipts SET voided_at=NOW(), void_reason='test' WHERE gift_id=$1", [lg.id]);
  await api("DELETE", `/gifts/${lg.id}`, tok); v = await unpaidAgain(lou.it, "a card payment's gift deleted");
  ok("§5 …the pay link stays closed", v.winner.payUrl === null && !/Pay \$/.test(await payPage(lou.it)) && !(await openPage(lou.it)).id);
  await card(lou, "lou"); await settle(1200);
  ok("§5 …an old Stripe message sent again adds nothing", !(await gifts(lou.d)).length, await gifts(lou.d));
  r = await paid(lou.it); await card(lou, "lou"); await settle(1200);
  ok("§5 …and staff can record a check, once, whatever Stripe says again", r.status === 200 && (await gifts(lou.d)).length === 1 && (await view(lou.it)).paidGiftId === r.body.giftId, r.body);

  const mia = await won("Cleat", "Mia Voss", "200", "0"); r = await paid(mia.it);
  await q("UPDATE gifts SET memo='Posted: Mia Voss Service Income - 2026 Fall Session' WHERE id=$1", [r.body.giftId]);
  await q("UPDATE threads SET closed_at=NOW(), close_kind='dismissed', close_reason='test' WHERE org_id=$1 AND donor_id=$2 AND closed_at IS NULL", [ORG, mia.d]); await q("UPDATE tasks SET voided_at=NOW(), voided_reason='test' WHERE org_id=$1 AND source_gift_id=$2", [ORG, r.body.giftId]);
  const nogift = await api("POST", `/insights/review/${r.body.giftId}`, tok, { decision: "not_gift" });
  if (nogift.status === 200) await unpaidAgain(mia.it, "\"not a gift\" in Review"); else ok("§5 \"not a gift\" in Review answered", false, [nogift.status, nogift.body]);

  // A file pays for an item that was already there; its Undo takes the payment away.
  const ned = await won("Weekend at Lake Cabin", "Ned Ames"); await old(ned.it); await sweep(); await emails();
  const SR = await import("../../shared/sheetRead.js"), sheets = [{ name: "Auction", grid: SR.gridFromText(`Bidder,Email,Item,Winning bid,FMV\nNed Ames,w${n}@fix231.invalid,Weekend at Lake Cabin,200,40`) }];
  const start = await api("POST", "/sheet-import/commit", tok, { fileName: "auction.csv", sheets, answers: { eventName: "Harbor Gala", linkEvent: true, date: today }, background: true, previewOrgId: ORG });
  let job = null; for (let i = 0; i < 200 && start.status === 202 && !job; i++) { const j = await api("GET", `/sheet-import/jobs/${encodeURIComponent(start.body.importId)}`, tok); if (j.status === 200 && j.body.status !== "running") job = j.body; else await settle(150); }
  ok("§5 a file's payment marks the item, and its step and email are done with", job && job.status === "done" && !!(await view(ned.it)).paidGiftId && (await steps(ned.d)).every(x => x.shut) && (await draft(ned.d)).every(d => d.status === "archived"), [start.body, job && job.status, await steps(ned.d), await draft(ned.d)]);
  await undoAndWait(BASE, tok, start.body.importId); await unpaidAgain(ned.it, "an import's Undo");

  // Removing the winner of an item whose payment was taken away: that payment never pays for the next one's.
  const ola = await won("Flag", "Ola Pine"); const og = (await paid(ola.it)).body.giftId; await api("DELETE", `/gifts/${og}`, tok);
  const gone = await api("POST", `/removals/auction_winner/${ola.it}`, tok, {}), pat = await O.person(tok, "Pat Vane", { email: "pat@fix231.invalid" });
  await api("POST", `/auction-items/${ola.it}/winner`, tok, { donorId: pat, amount: "210" }); await api("POST", `/gifts/${og}/restore`, tok, {});
  ok("§5 its winner removed, another recorded, the old payment restored: the new winner still owes", gone.status === 200 && !(await view(ola.it)).paidGiftId && (await view(ola.it)).winner.name === "Pat Vane", [gone.body, (await view(ola.it)).winner]);

  // ── §7 THE WINNER WAS REPLACED, AND A BANK SAID NO ────────────────────────
  const next = async (it, name) => { const d = await O.person(tok, name, { email: `${name.split(" ")[0].toLowerCase()}@fix231.invalid` }); await settle(20);
    const w = await api("POST", `/auction-items/${it}/winner`, tok, { donorId: d, amount: "210" }); if (w.status !== 200) throw new Error("no next winner: " + JSON.stringify(w.body)); await seen(it); return d; };
  const remove = it => api("POST", `/removals/auction_winner/${it}`, tok, {});
  const wait = async f => { for (let i = 0; i < 40; i++) { if (await f()) return true; await settle(100); } return false; };
  const bo = await won("Skiff", "Bo Ash"), boPage = await openPage(bo.it), [boBid] = await q("SELECT id FROM auction_bids WHERE item_id=$1", [bo.it]);
  const took = await remove(bo.it), cy = await next(bo.it, "Cy Dale");
  ok("§7 a winner taken off: their open card page is closed", took.status === 200 && await wait(() => sessions.get(boPage.id).status === "expired"), [took.body, sessions.get(boPage.id)]);
  const late = async () => { const [p] = await q("SELECT email FROM donors WHERE id=$1", [bo.d]);
    await fire({ id: `evt_f231_bo_${Math.random()}`, type: "payment_intent.succeeded", account: ACCT, created: Math.floor(testNow() / 1000), data: { object: { id: "pi_f231_bo", object: "payment_intent", amount: 20000, amount_received: 20000, currency: "usd", receipt_email: p.email, metadata: { org_id: ORG, auction_item_id: bo.it, auction_bid_id: boBid.id, donor_name: "Bo Ash" } } } }); await settle(1200); };
  for (const told of ["", ", told again"]) { await late(); v = await view(bo.it);
    ok(`§7 a payment by the earlier winner${told}: no gift, one payment to refund, and the new winner still owes`, !v.paidGiftId && !v.cardArriving && v.winner.name === "Cy Dale" && v.flags.length === 1 && v.flags[0].stripe_payment_id === "pi_f231_bo" && !(await gifts(bo.d)).length, [v.paidGiftId, v.cardArriving, v.flags]); }
  sessions.get(boPage.id).status = "complete"; await q("UPDATE auction_items SET checkout_session_id=$2 WHERE id=$1", [bo.it, boPage.id]);
  r = await paid(bo.it);
  ok("§7 …the earlier winner's finished page doesn't stand in the way of the new one's check", r.status === 200 && (await gifts(cy)).length === 1 && (await view(bo.it)).paidGiftId === r.body.giftId, r.body);
  const undone = await api("POST", "/removals/undo", tok, { undoIds: took.body.undoIds });
  ok("§7 …and once it's paid, the earlier winner can't be put back on it", undone.status === 403 && /has paid for this item/.test(undone.body.sentence) && (await view(bo.it)).winner.name === "Cy Dale", undone.body);

  // One person's page still shows the earlier winner when they press Record.
  const pia = await won("Tender", "Pia Holt"), old1 = bids.get(pia.it), off = await remove(pia.it), kit = await next(pia.it, "Kit Rowe"), kitPage = await (links.set(pia.it, new URL((await seen(pia.it)).payUrl).pathname), openPage(pia.it));
  const stale = [await paid(pia.it, { bidId: old1 }), await paid(pia.it, { bidId: undefined }), await paid(pia.it, { bidId: old1, giftId: "g_none" })];
  ok("§7 Record pressed on a page that shows the earlier winner, or doesn't say whom: nothing is recorded, and it names the winner now", stale.every(x => x.status === 409 && x.body.error === "winner_changed" && /The winner of Tender is Kit Rowe now, at \$210\. Nothing was recorded/.test(x.body.message))
    && !(await gifts(pia.d)).length && !(await gifts(kit)).length && !(await view(pia.it)).paidGiftId, stale.map(x => x.body));
  await q("UPDATE auction_bids SET amount = 220 WHERE id=$1", [old1]);   // the earlier bid is the higher one, so putting it back takes the item
  const putBack = await api("POST", "/removals/undo", tok, { undoIds: off.body.undoIds });
  ok("§7 the earlier winner put back: the card page of the one recorded since is closed", putBack.status === 200 && (await view(pia.it)).winner.name === "Pia Holt" && !!kitPage.id && await wait(() => sessions.get(kitPage.id).status === "expired"), [putBack.body, kitPage]);
  r = await paid(pia.it);
  ok("§7 …and Record pressed for them is refused the same way", r.status === 409 && r.body.error === "winner_changed" && !(await gifts(kit)).length, r.body);

  const una = await won("Dinghy", "Una Slow"); await openPage(una.it); stripe.slow = 900;
  const pressing = paid(una.it); await settle(300); await remove(una.it); const vi = await next(una.it, "Vi Next"); r = await pressing; stripe.slow = 0;
  ok("§7 the winner replaced while Stripe was being asked: nothing is recorded, and it says so", r.status === 409 && /^Una Slow isn't the winner of this item any more/.test(r.body.message) && !(await gifts(una.d)).length && !(await gifts(vi)).length && !(await view(una.it)).paidGiftId, r.body);
  const wes = await won("Pier", "Wes Cole");
  await q(`CREATE FUNCTION f231_stop() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN PERFORM pg_sleep(1.2); RETURN NEW; END $f$`);
  await q(`CREATE TRIGGER f231_stop AFTER UPDATE OF paid_gift_id ON auction_items FOR EACH ROW WHEN (NEW.id = '${wes.it}') EXECUTE FUNCTION f231_stop()`);
  const recording = paid(wes.it); await settle(600); const tooLate = await remove(wes.it); r = await recording;
  await q("DROP TRIGGER f231_stop ON auction_items"); await q("DROP FUNCTION f231_stop()");
  v = await view(wes.it);
  ok("§7 the winner taken off while their check is being saved: the check stands, and so does the winner", r.status === 200 && tooLate.status === 409 && v.winner?.name === "Wes Cole" && v.paidGiftId === r.body.giftId, [r.body, tooLate.body]);

  const zed = await won("Mooring", "Zed Hart"), bank = await openPage(zed.it), bs = sessions.get(bank.id);
  bs.status = "complete"; bs.payment = { id: "pi_f231_bank", object: "payment_intent", status: "processing" };
  r = await paid(zed.it); let tap = await openPage(zed.it);
  ok("§7 a bank payment still clearing: no check is recorded, no second page opens, and both are told why", r.status === 409 && /the bank hasn't confirmed it yet/.test(r.body.message) && !(await gifts(zed.d)).length && !tap.id && /m=pay_clearing/.test(tap.to), [r.body, tap]);
  bs.payment.status = "requires_payment_method"; tap = await openPage(zed.it);
  ok("§7 …refused by the bank: they can pay again", !!tap.id, tap);
  sessions.get(tap.id).status = "complete"; sessions.get(tap.id).payment = { id: "pi_f231_bank2", object: "payment_intent", status: "canceled" };
  r = await paid(zed.it);
  ok("§7 …and staff can record a check", r.status === 200 && (await gifts(zed.d)).length === 1, r.body);

  // Put back out of turn, and a card that landed on an unanswered question.
  const eve = await won("Rudder", "Eve Orr"), g1 = (await paid(eve.it)).body.giftId; await api("DELETE", `/gifts/${g1}`, tok);
  const g2 = (await paid(eve.it, { method: "Cash" })).body.giftId; await api("DELETE", `/gifts/${g2}`, tok); await api("POST", `/gifts/${g1}/restore`, tok, {});
  v = await view(eve.it); r = await paid(eve.it);
  ok("§7 two payments undone and the first put back: it is asked about, and no other is taken without an answer", v.maybePaid.length === 1 && v.maybePaid[0].id === g1 && r.status === 409 && r.body.error === "is_it_this" && (await gifts(eve.d)).length === 1, [v.maybePaid, r.body]);
  r = await paid(eve.it, { giftId: g1 }); const undo1 = await api("POST", r.body.undo.path, tok, r.body.undo.body); g = await gifts(eve.d);
  ok("§7 …Yes marks it paid, and the Undo of that leaves the gift with what it was saved with", r.status === 200 && undo1.status === 200 && cents(g[0].v) === 4000 && cents(g[0].ded) === 16000 && g[0].event_id === ev.id && !(await view(eve.it)).paidGiftId, [r.body, undo1.body, g]);
  await paid(eve.it, { giftId: g1 }); await api("POST", `/gifts/${g2}/restore`, tok, {}); v = await view(eve.it);
  ok("§7 …a second one put back beside it is named on the row", v.paidGiftId === g1 && v.alsoOnFile.length === 1 && v.alsoOnFile[0].id === g2 && v.alsoOnFile[0].sure === true, v.alsoOnFile);
  const lex = await won("Locker", "Lex Bray"); await card(lex, "lex"); await settle(1200);
  const [cg] = await gifts(lex.d); await q("UPDATE receipts SET voided_at=NOW(), void_reason='test' WHERE gift_id=$1", [cg.id]); await api("DELETE", `/gifts/${cg.id}`, tok);
  r = await paid(lex.it); await api("POST", `/gifts/${cg.id}/restore`, tok, {}); v = await view(lex.it);
  ok("§7 a card's gift put back after a check was recorded: the check stays the payment, and the row names the card's", v.paidGiftId === r.body.giftId && v.alsoOnFile.map(x => [x.id, x.sure]).join() === `${cg.id},true`, v.alsoOnFile);
  const dee = await won("Canvas", "Dee Fox"), dt = await type(dee.d); await card(dee, "dee"); await settle(1500); v = await view(dee.it);
  ok("§7 a card paying while a gift on file was unanswered: the row still names that gift, and changes nothing about it", !!v.paidGiftId && v.paidGiftId !== dt && v.alsoOnFile.map(x => [x.id, x.sure]).join() === `${dt},false` && (await gifts(dee.d)).find(x => x.id === dt).v === null, v.alsoOnFile);
  ok("§7 control: an item paid once names nothing", !(await view(ada.it)).alsoOnFile.length, (await view(ada.it)).alsoOnFile);

  // ── §6 EVERYTHING STILL FOOTS, AND NOTHING WAS SENT ───────────────────────
  const doubled = await q(`SELECT i.title, COUNT(*)::int AS n FROM auction_items i JOIN gifts g ON g.org_id=i.org_id AND g.quid_pro_quo_desc LIKE 'Auction item "'||i.title||'"%' WHERE i.org_id=$1 GROUP BY i.id, i.title HAVING COUNT(*) > 1`, [ORG]);
  ok("§6 no item has two gifts, but the one whose first payment was restored after another came", doubled.every(x => ["Tiller", "Rudder", "Locker"].includes(x.title)), doubled);
  await assertSurfacesAgree(ORG, { token: tok, label: "after every payment" }).then(() => ok("§6 every place that shows a total agrees", true), e => ok("§6 every place that shows a total agrees", false, e.message.slice(0, 900)));
  // A refund through Stripe keeps the item paid, as before. After the check above: a full refund leaves its thank-you
  // step open, on main too, which is not this build's.
  const quin = await won("Knot board", "Quin Lowe"); await card(quin, "quin"); await settle(1200);
  await fire({ id: "evt_f231_ref", type: "charge.refunded", account: ACCT, created: Math.floor(testNow() / 1000), data: { object: { id: "ch_f231", object: "charge", payment_intent: "pi_f231_quin", amount: 20000, amount_refunded: 20000, refunded: true, refunds: { data: [{ id: "re_f231", amount: 20000, status: "succeeded" }] } } } });
  await settle(1500);
  ok("§5 control: a full refund in Stripe takes the gift and leaves the item paid", !(await gifts(quin.d)).length && !!(await view(quin.it)).paidGiftId, [await gifts(quin.d), (await view(quin.it)).paidGiftId]);
  ok("§6 Steward sent no winner's email", (await q("SELECT COUNT(*)::int AS n FROM milestone_drafts WHERE org_id=$1 AND status='sent'", [ORG]))[0].n === mailBefore);
};
