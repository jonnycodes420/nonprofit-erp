// server/connections/stripeMoney.js · FIX-92 item 2. IS MONEY MOVING THROUGH STRIPE RIGHT NOW?
//
// Fleet, 26 Dec: the Stripe card said "Set up, nothing moving now" with $113.80 on its way and five payouts, because it
// read only the gifts still on file. Something is moving when a payout is on its way, or when a payout arrived or a
// charge went through in the last 30 days. The hourly Stripe check (server/boot/helpers-6.js reconcileStripeVsGifts)
// already reads every connected account; it keeps these few facts in orgs.stripe_money, and the card reads them there. A
// card never asks Stripe itself, and an account Stripe didn't answer for keeps what was last known.
//
//   { onWay, payoutOnWay, payoutDay, chargeDay, at }   days are the org's own; no amount is kept, Finance holds those
"use strict";
const OT = require("../../shared/numbers/orgTime.js");
const { centsOf } = require("../../shared/numbers/money.js");

const RECENT_DAYS = 30;
const KNOWN_FOR_DAYS = 3;   // "on its way" is a fact about now: older than this it isn't said
const REMOVED = "Payouts are still arriving. The gifts they came from have been removed.";
const civil = d => { const s = String(d || "").slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null; };
const later = (a, b) => (!a ? b : !b ? a : a > b ? a : b) || null;
// A payout's arrival is a calendar day Stripe writes at midnight UTC, never a moment in the org's zone.
const arrival = p => (p && p.arrival_date ? new Date(p.arrival_date * 1000).toISOString().slice(0, 10) : null);

// What Stripe just said, in the few facts the card needs. `before` is what was kept, so a charge stays known after it
// leaves the check's own window.
function factsOf({ balance, payouts, charges }, { before = null, org = {}, now = new Date() } = {}) {
  const list = (payouts && payouts.data) || [], b = before || {};
  const above = x => !!x && centsOf({ cents: x.amount }) > 0;   // Stripe writes whole cents
  const paid = list.filter(p => p.status === "paid" && above(p)).map(arrival).filter(Boolean).sort().pop() || null;
  const took = (charges || []).filter(c => c.status === "succeeded" && (c.amount || 0) - (c.amount_refunded || 0) > 0 && c.created)
    .map(c => OT.orgDayOf(new Date(c.created * 1000).toISOString(), org)).sort().pop() || null;
  return { onWay: ((balance && balance.pending) || []).some(above), payoutOnWay: list.some(p => (p.status === "pending" || p.status === "in_transit") && above(p)),
    payoutDay: later(paid, civil(b.payoutDay)), chargeDay: later(took, civil(b.chargeDay)), at: new Date(now).toISOString(),
    // stripePayouts.js: the day it last asked about gifts that wait long, and about payouts the bank sent back
    ...(b.payoutsAskedOn ? { payoutsAskedOn: b.payoutsAskedOn } : {}), ...(b.payoutsCheckedOn ? { payoutsCheckedOn: b.payoutsCheckedOn } : {}) };
}

// The hourly check's side: one account, asked twice more and kept. Stripe not answering changes nothing.
async function keep({ query, run, stripe }, orgId, account, charges) {
  try {
    const opts = { stripeAccount: account, timeout: 30000 };
    const [balance, payouts] = await Promise.all([stripe.balance.retrieve({}, opts), stripe.payouts.list({ limit: 10 }, opts)]);
    const [org] = await query("SELECT timezone, stripe_money FROM orgs WHERE id = ?", [orgId]);
    if (!org) return;
    await run("UPDATE orgs SET stripe_money = ?::jsonb WHERE id = ?", [JSON.stringify(factsOf({ balance, payouts, charges }, { before: org.stripe_money, org })), orgId]);
  } catch (e) { console.error("[stripe-money]", orgId, e && e.message); }
}

/**
 * What the card says. `kept` is orgs.stripe_money; `openDay` the newest charge nobody has recorded or dismissed.
 * @returns { moving, at, words, sentence }   words: "payout on its way"
 */
function movingOf(kept, { today, openDay = null, tz = null } = {}) {
  const k = kept || {}, day = civil(today);
  const recent = d => { const c = civil(d); if (!c || !day) return false; const n = OT.daysBetween(c, day); return n >= 0 && n <= RECENT_DAYS; };
  const readDay = k.at ? OT.orgDayOf(k.at, { timezone: tz || undefined }) : null;
  const fresh = !!(readDay && day && OT.daysBetween(readDay, day) <= KNOWN_FOR_DAYS);
  const chargeDay = later(civil(k.chargeDay), civil(openDay)), payoutDay = civil(k.payoutDay);
  const out = (at, words, sentence, payout) => ({ moving: true, at, words, sentence, payout });
  if (fresh && (k.payoutOnWay || k.onWay)) return out(k.at, "payout on its way", "A payout is on its way to your bank.", true);
  if (recent(payoutDay) && !(recent(chargeDay) && chargeDay > payoutDay)) return out(payoutDay, `last payout ${OT.formatCivil(payoutDay)}`, `A payout reached your bank on ${OT.formatCivil(payoutDay)}.`, true);
  if (recent(chargeDay)) return out(chargeDay, `last charge ${OT.formatCivil(chargeDay)}`, `A charge went through on ${OT.formatCivil(chargeDay)}.`, recent(payoutDay));
  return { moving: false };
}

// The card's sentence when no gift on file came through it.
const noGiftSentence = (m, removed) => !removed ? `${m.sentence} No gift on file came through it.`
  : m.payout ? REMOVED : `${m.sentence} The gift it came from has been removed.`;

module.exports = { factsOf, keep, movingOf, noGiftSentence, REMOVED, RECENT_DAYS };
