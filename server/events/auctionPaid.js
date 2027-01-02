// server/events/auctionPaid.js · FIX-231. WHETHER A WON ITEM IS PAID, AND EVERYTHING THAT MAKES IT SO. ONE PLACE.
//
// A card payment and an imported sheet each marked an item paid in their own way, a check had no way at all, and nothing
// noticed when the gift that paid for an item was deleted. So a winner who paid by check was still asked to pay.
//
//   PAID_SQL   an item is paid while the gift it points at is here. A gift deleted from any door makes it unpaid with no door
//              knowing about auctions, and the same gift restored makes it paid again. One exception, as before this build:
//              a gift Stripe itself took back (a refund, a lost dispute) leaves the item paid.
//   claim      a card payment takes the item, or learns that something else already paid for it
//   record     a check or cash, or the answer "Yes, that's this payment" about a gift already on file
//   unmatch    the Undo of that Yes
//   mark       the card and the file say which gift paid
//   settle     nothing still asks: the unpaid step closes and an unsent email with this item's pay link is set aside
//   fits       gifts already on file that could be this payment. Asked about, never decided.
//   notSent    an email holding the pay link of an item that is paid is not sent
//
// THE LOCK is `auction-checkout:<item>`, the one the card page is opened under (server/give/checkout.js), so a check is never
// recorded while a card page is being opened. ORDER: that lock, then the gift gate, then rows. The gate is never held while
// Stripe is asked. Steward moves no money here and sends nothing.
"use strict";
const { query, run, withAdvisoryLock, lockKept } = require("../db/query");
const SIG = require("../core/signals");
const orgTime = require("../../shared/numbers/orgTime");
const { storedCentsOr0 } = require("../money/cents");
const PAYS = require("../core/giftThatPays"), ITEM = require("../core/itemPaid"), { orgRow } = require("../core/orgRow"), { peopleById } = require("../core/peopleById");
const core = () => require("./auctionCore");   // it reads PAID_SQL from here, so this side waits until it is asked
const { GIFT_METHODS } = require("../../shared/giftMethods.js");   // never import() here: a file that requires it while that is under way fails to load, and the server with it

const HERE = i => PAYS.HERE(`${i}.org_id`, `${i}.paid_gift_id`);
// All of the winning bid went back through Stripe. A part of it did not take the gift away: a person did.
const GIVEN_BACK = i => `${PAYS.TAKEN_BACK(`${i}.org_id`, `${i}.paid_gift_id`)}
  >= (SELECT ROUND(MAX(pb.amount) * 100) FROM auction_bids pb WHERE pb.org_id = ${i}.org_id AND pb.item_id = ${i}.id AND pb.created_at > COALESCE(${i}.unassigned_at, '-infinity'))`;
// SQL: item row `i` is paid. Never NULL.
const PAID_SQL = (i = "i") => `(${i}.paid_gift_id IS NOT NULL AND (${HERE(i)} OR COALESCE(${GIVEN_BACK(i)}, FALSE)))`;
// What auctionCore.itemStates says about item `i`: the paying gift only while it stands, and what became of the card.
//   card_arriving  Stripe has the money and the gift is being written
//   card_closed    the card's gift was taken away: the pay link stays closed, so an old message can't count twice
//   gone_gift_id   the gift that used to pay for it
const STATE_COLS = (i = "i") => `CASE WHEN ${PAID_SQL(i)} THEN ${i}.paid_gift_id END AS paid_gift_id, CASE WHEN ${PAID_SQL(i)} THEN ${i}.paid_at END AS paid_at, ${i}.paid_payment_id,
         (${i}.paid_payment_id IS NOT NULL AND ${i}.paid_gift_id IS NULL) AS card_arriving,
         (${i}.paid_payment_id IS NOT NULL AND ${i}.paid_gift_id IS NOT NULL AND NOT ${PAID_SQL(i)}) AS card_closed,
         CASE WHEN NOT ${PAID_SQL(i)} THEN ${i}.paid_gift_id END AS gone_gift_id,
         (${i}.paid_payment_id IS NOT NULL AND NOT ${PAYS.HERE_BY_ANOTHER_WAY(`${i}.org_id`, `${i}.paid_gift_id`, `${i}.paid_payment_id`)}) AS paid_by_card`;

// The same for one item, for a door that holds its id.
const itemPaid = async (q, orgId, id) => { const [r] = await q(`SELECT (${PAID_SQL("i")} OR (i.paid_payment_id IS NOT NULL AND i.paid_gift_id IS NULL)) AS paid FROM auction_items i WHERE i.id = ? AND i.org_id = ?`, [id, orgId]); return !!(r && r.paid); };

const no = (status, error, message, more = {}) => ({ refused: { status, body: { error, message, ...more } } });
const unpaidWinner = st => !!(st && st.closed && st.bid_id && !st.paid_gift_id && !st.card_arriving);
const stateOf = async (orgId, auctionId, itemId) => (await core().itemStates(query, orgId, auctionId)).find(s => s.id === itemId) || null;
const eventOf = async (orgId, auctionId) => (await query(`SELECT a.id, a.title, a.closes_at, a.event_id, e.name AS event_name FROM auctions a
    LEFT JOIN events e ON e.id = a.event_id AND e.org_id = a.org_id WHERE a.id = ? AND a.org_id = ?`, [auctionId, orgId]))[0] || null;
const orgOf = async orgId => { const { org } = await orgRow(query, orgId); return { tz: orgTime.normalizeTimezone(org.timezone), account: org.stripe_account_id || null }; };
const valueOf = st => Math.min(core().cents(st.fmv) || 0, core().cents(st.high_amount));

// The bid that wins an item now, or null. Ask with the item held (FOR UPDATE), and it can't change until the caller is done.
async function winningBid(orgId, itemId) {
  const [it] = await query("SELECT auction_id FROM auction_items WHERE id = ? AND org_id = ?", [itemId, orgId]);
  const st = it && await stateOf(orgId, it.auction_id, itemId);
  return st && st.bid_id || null;
}

// ── A CARD PAYMENT TAKES THE ITEM ──────────────────────────────────────────
// { mine, written, kept }: this payment has the item; the gift for it was already recorded; the payment that has it instead.
// `bidId` is the bid the payment was opened for. One that isn't the winning bid never takes the item: its winner was replaced.
// The item is held throughout, so two payments arriving together are taken in turn and the second reads the first's mark (FIX-20).
async function claim(orgId, itemId, paymentId, bidId) {
  return SIG.together(async () => {
    const [cur] = await query(`SELECT i.paid_gift_id, i.paid_payment_id, ${PAID_SQL("i")} AS paid FROM auction_items i WHERE i.id = ? AND i.org_id = ? FOR UPDATE OF i`, [itemId, orgId]);
    if (!cur) return { mine: true, written: null, kept: null };
    if (cur.paid_payment_id === paymentId && cur.paid_gift_id) return { mine: true, written: cur.paid_gift_id, kept: paymentId };
    // Paid another way, or a card has it. A check that was taken away since doesn't count: it lets go of the item.
    if (cur.paid || cur.paid_payment_id && cur.paid_payment_id !== paymentId || await winningBid(orgId, itemId) !== bidId) return { mine: false, written: null, kept: cur.paid_payment_id || null };
    await run("UPDATE auction_items SET paid_payment_id = ?, paid_gift_id = NULL, paid_at = NULL WHERE id = ? AND org_id = ?", [paymentId, itemId, orgId]);
    return { mine: true, written: null, kept: paymentId };
  });
}

// ── THE GIFT THAT PAID ─────────────────────────────────────────────────────
// Which gift paid, and nothing still asks: together. Safe to say again (a payment told twice heals a mark that was missed).
// `was`: what the item pointed at when the caller read it. False: another payment has the item.
async function mark(orgId, itemId, giftId, who, { was = null } = {}) {
  return SIG.together(async () => {
    const [it] = await query(`UPDATE auction_items SET paid_gift_id = ?, paid_at = CASE WHEN paid_gift_id = ? THEN paid_at ELSE NOW() END, updated_at = NOW()
        WHERE id = ? AND org_id = ? AND (paid_gift_id = ? OR paid_gift_id IS NOT DISTINCT FROM ?::text) RETURNING id, auction_id`, [giftId, giftId, itemId, orgId, giftId, was]);
    if (!it) return false;
    const [a] = await query("SELECT event_id FROM auctions WHERE id = ? AND org_id = ?", [it.auction_id, orgId]);
    if (a && a.event_id) await PAYS.atEvent(orgId, giftId, a.event_id);
    await settle(orgId, itemId, giftId, who);
    return true;
  });
}

// Only the step the unpaid check opened for this item, and only unsent winner emails that hold this item's link.
async function settle(orgId, itemId, giftId, who) {
  const [it] = await query("SELECT auction_id, unpaid_thread_id FROM auction_items WHERE id = ? AND org_id = ?", [itemId, orgId]);
  if (!it) return { setAside: 0 };
  if (it.unpaid_thread_id) {
    await ITEM.closeStep(orgId, it.unpaid_thread_id, await PAYS.lineOf(orgId, giftId), who);
    // Let go of, so a payment taken away later can open a new one.
    await run("UPDATE auction_items SET unpaid_thread_id = NULL WHERE id = ? AND org_id = ?", [itemId, orgId]);
  }
  const waiting = await query(`SELECT id FROM milestone_drafts WHERE org_id = ? AND milestone_key = ? AND status = 'pending_review' AND sent_at IS NULL AND STRPOS(body, ?) > 0`,
    [orgId, `auction-winner:${it.auction_id}`, `/auction/pay/${itemId}.`]);
  return { setAside: waiting.length ? await ITEM.setAside(orgId, waiting.map(d => d.id), who) : 0 };
}

// ── A GIFT ALREADY ON FILE THAT COULD BE THE PAYMENT ───────────────────────
// Two kinds, and nothing that already paid for an item:
//   sure   saved for this winning bid, by a card or by Record, then taken away and put back
//   not    the same person, the same cents, on or after the day the item closed, money that came in
// Map(item id → [{ id, date, method, cents, sure }]) for the `states` given. `until(st)`: the last day looked at.
async function onFile(orgId, auction, states, tz, until = () => null) {
  const some = states.filter(st => st.bid_id && st.bidder_donor_id), out = new Map();
  if (!some.length) return out;
  const day = st => orgTime.orgToday({ timezone: tz }, new Date(Math.min(Date.now(), new Date(auction.closes_at), st.closed_at ? new Date(st.closed_at) : Infinity)));   // ORG_TZ_SEAM_OK
  const taken = (org, gift) => `EXISTS (SELECT 1 FROM auction_items x WHERE x.org_id = ${org} AND (x.paid_gift_id = ${gift} OR x.in_kind_gift_id = ${gift}))`;
  const people = [...new Set(some.map(s => s.bidder_donor_id))];
  const [rows, own] = [await PAYS.unspent(orgId, people, taken), await PAYS.recordedForBids(orgId, some.map(s => s.bid_id), some.map(s => s.paid_payment_id).filter(Boolean), taken)];
  for (const st of some) {
    const from = day(st), to = until(st), cents = core().cents(st.high_amount);
    const sure = own.filter(({ bid_id, stripe_payment_id }) => bid_id === st.bid_id || !!stripe_payment_id && stripe_payment_id === st.paid_payment_id);
    const like = rows.filter(({ id, donor_id, amount, date }) => donor_id === st.bidder_donor_id && storedCentsOr0(amount) === cents && date >= from && (!to || date <= to) && !own.some(o => o.id === id));
    const all = [...sure.map(g => ({ ...g, sure: true })), ...like];
    if (all.length) out.set(st.id, all.map(g => ({ id: g.id, date: g.date, method: g.method, cents: storedCentsOr0(g.amount), sure: !!g.sure })));
  }
  return out;
}
// Asked about before a check is recorded, never decided: for every item whose winner hasn't paid. Only at the winning bid's amount.
async function fits(orgId, auction, states, tz) {
  const found = await onFile(orgId, auction, states.filter(unpaidWinner), tz), bid = new Map(states.map(s => [s.id, core().cents(s.high_amount)]));
  return new Map([...found].map(([id, l]) => [id, l.filter(g => g.cents === bid.get(id))]).filter(([, l]) => l.length));
}
// Said beside an item that IS paid, because a person may have to act: another gift saved for it, or, when a card paid, one
// already on file that nobody had answered about.
async function alsoOnFile(orgId, auction, states, tz) {
  const paid = states.filter(st => st.paid_gift_id), card = new Set(paid.filter(s => s.paid_by_card).map(s => s.id));
  const found = await onFile(orgId, auction, paid, tz, st => orgTime.orgToday({ timezone: tz }, new Date(st.paid_at)));   // ORG_TZ_SEAM_OK
  return new Map([...found].map(([id, l]) => [id, l.filter(g => g.sure || card.has(id))]).filter(([, l]) => l.length));
}

// ── A CHECK OR CASH ────────────────────────────────────────────────────────
// Is this winner's card or bank payment on its way? An open page is closed first (auctionCardPage.js). null: nothing is.
async function cardInTheWay(st, sessionId, { stripe, account }) {
  if (st.card_closed) return null;   // the card's own gift was taken away
  const name = st.bidder_name;
  try {
    const now = await require("../orgs/oneTurn").within(25000, () => require("./auctionCardPage").read(stripe, { sessionId, account, bidId: st.bid_id }));
    if (now === "paid") return no(409, "card_paid", `${name} just paid for this by card. Nothing was recorded here, so it isn't counted twice.`);
    if (now === "clearing") return no(409, "bank_clearing", `${name} paid for this from a bank account, and the bank hasn't confirmed it yet. That can take a few days. Nothing was recorded here, so it isn't counted twice.`);
    return null;
  } catch (e) {
    console.error(`[auction] could not check the card page for ${st.id}:`, e.message);
    return no(409, "card_unknown", `Steward couldn't check whether ${name} is paying by card right now, so nothing was recorded. Try again in a minute.`);
  }
}

// { orgId, itemId, who, bidId, method, checkNumber, date } records a gift. `bidId`: the winning bid the person was looking at.
// giftId: "Yes, that's this payment". notThese: the gifts
// already answered "No" about. Answers { sentence, giftId, undo } or { refused: { status, body } }.
async function record({ recordGift, stripe }, { orgId, itemId, who, bidId, method, checkNumber = null, date, giftId = null, notThese = [] }) {
  const AC = core(), { tz, account } = await orgOf(orgId), today = orgTime.orgToday({ timezone: tz });   // ORG_TZ_SEAM_OK
  if (!giftId) {
    if (!GIFT_METHODS.includes(method)) return no(400, "bad_method", "Choose how they paid.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || "")) || orgTime.addDays(date, 0) !== date) return no(400, "bad_date", "Enter the date you received it.");
    if (date > today) return no(400, "future_date", "The date received can't be in the future.");
  }
  let later = null, donorId = null;
  const done = await withAdvisoryLock(`auction-checkout:${itemId}`, async () => {
    const [row] = await query("SELECT auction_id, paid_gift_id, paid_payment_id, checkout_session_id FROM auction_items WHERE id = ? AND org_id = ?", [itemId, orgId]);
    if (!row) return no(404, "not_found", "Not found");
    const st = await stateOf(orgId, row.auction_id, itemId), auction = await eventOf(orgId, row.auction_id);
    if (st.bid_id && bidId !== st.bid_id) return no(409, "winner_changed", `The winner of ${st.title} is ${st.bidder_name} now, at ${AC.fmtMoney(AC.cents(st.high_amount))}. Nothing was recorded. Check who paid, then record it again.`);
    if (st.paid_gift_id) return { already: true, giftId: st.paid_gift_id, sentence: `${st.title} is already marked paid.` };
    if (!st.closed || !st.bid_id) return no(409, "no_winner", "This item has no winner yet. Record the winner first.");
    if (st.card_arriving) return no(409, "card_paid", `${st.bidder_name} just paid for this by card. Nothing was recorded here, so it isn't counted twice.`);
    const [person] = await peopleById(query, orgId, "d.id, d.deleted_at, d.erased_at", [st.bidder_donor_id].filter(Boolean));
    if (!person || person.erased_at) return no(409, "no_person", "This winner is no longer on file, so there is nobody to record the gift for.");
    if (person.deleted_at) return no(409, "in_trash", `${st.bidder_name} is in the Trash. Restore their record first, then record this.`);
    const card = await cardInTheWay(st, row.checkout_session_id, { stripe, account });
    if (card) return card;
    const cents = AC.cents(st.high_amount), value = valueOf(st) / 100, desc = AC.quidProQuoDesc(st);
    return require("../connections/giftGate").gate(orgId, cents, async () => {
      const seen = (await fits(orgId, auction, [st], tz)).get(itemId) || [];
      const asked = seen.filter(g => !notThese.includes(g.id));
      if (giftId && !seen.some(g => g.id === giftId)) return no(409, "not_that_gift", "That gift can't be this payment any more. Reload the page and look again.");
      if (!giftId && asked.length) return no(409, "is_it_this", `${st.bidder_name} may have paid already. Answer the question first.`, { gifts: asked });
      await lockKept();   // FIX-197: never without the lock the card page waits for
      donorId = person.id;
      const out = await SIG.together(async () => {
        let id = giftId, eventAdded = false, byCard = false;
        if (id) {
          const before = await PAYS.hold(orgId, id);
          if (!before || !((await fits(orgId, auction, [st], tz)).get(itemId) || []).some(g => g.id === id)) throw new Error("the gift changed while it was matched");
          byCard = !!before.stripe_payment_id && before.stripe_payment_id === row.paid_payment_id;   // the item's own card gift, put back: there is no other way to say it paid
          await PAYS.saysWhatItBought(orgId, id, { value, desc });
          eventAdded = !!auction.event_id && !before.event_id;
          if (eventAdded) await PAYS.atEvent(orgId, id, auction.event_id);
          await require("../donors/giftSignals").changed(orgId, "edited", before, { ...before, event_id: before.event_id || auction.event_id }, who);
        } else {
          const key = PAYS.bidKey(st.bid_id, st.gone_gift_id);   // one per winning bid; a payment taken away lets another in, and can still be restored
          const w = await recordGift({ orgId, donorId: person.id, amount: cents / 100, date, type: "cash", paymentMethod: method, checkNumber: method === "Check" ? checkNumber : null,
            notes: `Auction: ${st.title}, ${auction.title}`, campaign: auction.event_name || "", eventId: auction.event_id || null,
            quidProQuoValue: value, quidProQuoDesc: desc, membershipRenewal: false, applyInstallment: false,
            idempotencyKey: key, conflict: "idempotency", actorId: who.id, actorName: who.name, thread: who,
            ledgerDescription: `Auction: ${st.title}`, ledgerSource: "gift", timelineNote: `Paid for "${st.title}" in ${auction.title}`, source: "auction", deferTriggers: true });
          if (w.duplicate) throw new Error("a gift for this winning bid is already here");
          id = w.gift.id; later = w.start;
        }
        // The item and its winner as they were read, or none of this is saved: a card may have paid since, or the winner been replaced.
        await query("SELECT id FROM auction_items WHERE id = ? AND org_id = ? FOR UPDATE", [itemId, orgId]);
        if (await winningBid(orgId, itemId) !== st.bid_id) throw Object.assign(new Error("the winner changed"), { winnerChanged: st.bidder_name });
        const took = await run(`UPDATE auction_items SET paid_gift_id = ?, paid_at = NOW(), checkout_session_id = NULL, updated_at = NOW()
            WHERE id = ? AND org_id = ? AND paid_gift_id IS NOT DISTINCT FROM ?::text AND paid_payment_id IS NOT DISTINCT FROM ?::text`, [id, itemId, orgId, row.paid_gift_id, row.paid_payment_id]);
        if (!took.changes) throw Object.assign(new Error("the item was paid another way"), { paidAnotherWay: true });
        const { setAside } = await settle(orgId, itemId, id, who);
        return { id, setAside, eventAdded, byCard };
      });
      const others = out.setAside && (await AC.itemStates(query, orgId, row.auction_id)).some(s => s.bidder_donor_id === st.bidder_donor_id && unpaidWinner(s) && !s.card_closed);
      const saved = giftId ? `${st.title} is marked paid with the gift ${st.bidder_name} already had on file. No gift was added.`
        : `${AC.fmtMoney(cents)} from ${st.bidder_name} is saved, and ${st.title} is marked paid.`;
      return { giftId: out.id, matched: !!giftId, setAside: out.setAside,
        sentence: saved + (others ? ` The email to ${st.bidder_name} asked for this too, so it was set aside. Prepare the winners' emails again.` : ""),
        undo: out.byCard ? null : giftId ? { path: `/auction-items/${itemId}/unmatch`, method: "POST", body: { giftId, eventAdded: out.eventAdded } } : { path: `/gifts/${out.id}`, method: "DELETE" } };
    });
  }).catch(e => {
    if (e && e.winnerChanged) return no(409, "winner_changed", `${e.winnerChanged} isn't the winner of this item any more, so nothing was recorded. Reload the page and look again.`);
    if (e && e.paidAnotherWay) return no(409, "card_paid", "This was just paid by card. Nothing was recorded here, so it isn't counted twice.");
    throw e;
  });
  if (later) later();   // what follows a gift starts once it is saved
  if (done.matched) await require("../effects/afterChange").afterChange(orgId, [donorId], { door: "gift_form", recalc: false }).catch(e => console.error("[auction] after-change:", e.message));
  return done;
}

// The Undo of "Yes, that's this payment": the gift is as it was typed, and the item is unpaid.
async function unmatch({ orgId, itemId, giftId, eventAdded = false, who }) {
  const out = await withAdvisoryLock(`auction-checkout:${itemId}`, () => SIG.together(async () => {
    const [it] = await query("SELECT i.id, i.title, i.auction_id, a.event_id FROM auction_items i JOIN auctions a ON a.id = i.auction_id AND a.org_id = i.org_id WHERE i.id = ? AND i.org_id = ? AND i.paid_gift_id = ? FOR UPDATE OF i", [itemId, orgId, giftId]);
    const g = it ? await PAYS.hold(orgId, giftId) : null;
    if (!g || g.stripe_payment_id && g.stripe_payment_id === (await query("SELECT paid_payment_id FROM auction_items WHERE id = ?", [itemId]))[0].paid_payment_id) return no(409, "not_matched", "That gift isn't what paid for this item any more, so nothing was changed.");
    const receipt = await ITEM.statesValue(orgId, giftId);
    if (receipt) return no(409, "receipt_active", `Receipt ${receipt} already states what they received. Void the receipt first, then undo this.`);
    const drop = eventAdded === true && g.event_id === it.event_id;
    if (!PAYS.recordedForABid(g)) await PAYS.boughtNothing(orgId, giftId, { dropEvent: drop });   // a gift recorded here was for the item from the start
    await require("../donors/giftSignals").changed(orgId, "edited", g, { ...g, event_id: drop ? null : g.event_id }, who);
    await run("UPDATE auction_items SET paid_gift_id = NULL, paid_at = NULL, updated_at = NOW() WHERE id = ? AND org_id = ?", [itemId, orgId]);
    return { ok: true, donorId: g.donor_id, sentence: `${it.title} is not paid yet again, and the gift is as it was.` };
  }));
  if (out.donorId) await require("../effects/afterChange").afterChange(orgId, [out.donorId], { door: "gift_form", recalc: false }).catch(e => console.error("[auction] after-change:", e.message));
  return out;
}

// ── WHAT A SCREEN AND A SEND ASK ───────────────────────────────────────────
// Map(draft id → what is wrong): the draft holds the pay link of an item that can't be paid on it any more.
async function notSent(orgId, drafts) {
  const linked = drafts.map(d => [d.id, [...String(d.body || "").matchAll(/\/auction\/pay\/(aui_[A-Za-z0-9]+)\./g)].map(m => m[1])]).filter(([, ids]) => ids.length), out = new Map();
  if (!linked.length) return out;
  const rows = await query(`SELECT i.id, i.title, ${PAID_SQL("i")} AS paid, (i.paid_payment_id IS NOT NULL) AS closed, (i.paid_gift_id IS NULL) AS arriving FROM auction_items i WHERE i.org_id = ? AND i.id = ANY(?::text[])`,
    [orgId, linked.flatMap(([, ids]) => ids)]);
  const by = new Map(rows.map(r => [r.id, r]));
  for (const [id, ids] of linked) {
    const shut = ids.map(i => by.get(i)).find(i => i && (i.paid || i.closed));
    if (shut) out.set(id, shut.paid || shut.arriving ? `${shut.title} is paid, so this email wasn't sent. Discard it, or prepare it again.`
      : `The pay link for ${shut.title} is closed, so this email wasn't sent. Discard it, and record their check or cash instead.`);
  }
  return out;
}

const PAID = { PAID_SQL, itemPaid, cardPage: (...a) => require("./auctionCardPage").read(...a), winningBid, claim, mark, settle, fits, unpaidWinner, saysWhatItBought: PAYS.saysWhatItBought, valueOf, notSent };
ITEM.answer("events", PAID);   // for every other product
module.exports = { ...PAID, STATE_COLS, alsoOnFile, record, unmatch };
