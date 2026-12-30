// server/tasks/thankGift.js · HONEST-9 item 6. A THANK-YOU STEP NAMES THE GIFT STILL WAITING, NEWEST FIRST.
//
// Fleet (staging, Dec 6): "Fenwick's Sep 15 gift year reads '2016' on the profile Next step card and in thank-you
// drafts." Read by SELECT: eleven Sep 15 gifts dated 2016 to 2026 were typed for one person in one second. Each got its
// own draft with its own (correct) year, and the person's one thank thread opened on the first written, the 2016 one,
// so the card read "Send thank-you note · $24,000 received · Sep 15, 2016" while the 2026 gift waited. The year was the
// gift's own; the card named the wrong gift.
//
// A thank step now names the newest gift of that person owed a thank-you (shared/numbers/mayAsk.js OWED, the rule the
// profile's line and the hold on an ask read; HONEST-15: never a gift dated ahead, which has not come in)
// (the profile's banner, afterMove.js, counts the older ones; FIX-285: a gift with a thank-you task of its own is that task's). With none waiting it names the gift that opened it.
"use strict";
const { newestForStep } = require("../thanks/stepGift");
const { NET_AMOUNT } = require("../../shared/numbers/refunds");
const { giftSourceWord } = require("../../shared/numbers/giftSource");
const { storedCents, toDollars } = require("../money/cents");
const dollars = v => toDollars(storedCents(v));

const THANK_TYPES = ["thank", "thank_you_note"];

// One row per thread id: the newest gift still waiting, and (MONEY-2 item 8) the gift that opened it, each with
// its amount NET of refunds (a $10 gift with a $4 refund is thanked for $6) and the word for its own source.
async function waitingGifts(query, orgId, threads) {
  const ids = threads.filter(t => t.opening_gift_id && THANK_TYPES.includes(String(t.next_step_type || ""))).map(t => t.id);
  if (!ids.length) return {};
  const failed = e => { console.error("[thank step] which gift waits:", e.message); return null; };
  const newest = await newestForStep(query, orgId, threads.filter(t => ids.includes(t.id)).map(t => t.donor_id)).catch(failed);
  if (!newest) return {};
  const rows = await query(
    `SELECT t.id AS thread_id, w.id, w.amount, w.date, w.giving_page_id, w.stripe_payment_id, w.payment_method,
            og.net AS open_net, og.giving_page_id AS open_page, og.stripe_payment_id AS open_stripe, og.payment_method AS open_method
       FROM threads t
       LEFT JOIN LATERAL (SELECT g.id, ${NET_AMOUNT("g")} AS amount, g.date, g.giving_page_id, g.stripe_payment_id, g.payment_method FROM gifts g
                      WHERE g.org_id = t.org_id AND g.donor_id = t.donor_id AND g.id = ANY(?::text[]) LIMIT 1) w ON true
       LEFT JOIN LATERAL (SELECT ${NET_AMOUNT("o")} AS net, o.giving_page_id, o.stripe_payment_id, o.payment_method FROM gifts o
                      WHERE o.org_id = t.org_id AND o.id = t.opening_gift_id) og ON true
      WHERE t.org_id = ? AND t.id = ANY(?::text[])`, [[...newest.values()], orgId, ids]).catch(failed) || [];
  const out = {};
  for (const r of rows) {
    out[r.thread_id] = r.id
      ? { id: r.id, amount: dollars(r.amount), date: r.date ? String(r.date).slice(0, 10) : null, source: giftSourceWord(r) }
      : { opening: true, amount: r.open_net == null ? null : dollars(r.open_net),
          source: giftSourceWord({ giving_page_id: r.open_page, stripe_payment_id: r.open_stripe, payment_method: r.open_method }) };
  }
  return out;
}

// The thread's last touch for a gift-opened thread: the waiting gift when there is one. MONEY-2 item 8: its
// `source` is the gift's own source ("Cash", "Stripe", "Online form"), never whoever opened the thread, and its
// amount is net of refunds.
function giftTouch(t, waiting) {
  const w = waiting && waiting[t.id];
  if (w && !w.opening) return { kind: "gift", type: "gift", date: w.date || t.opened_on, amount: w.amount, actor: null, source: w.source || null,
    ref: { kind: "gift", id: w.id, donorId: t.donor_id } };
  return { kind: "gift", type: "gift", date: t.gift_date ? String(t.gift_date).slice(0, 10) : t.opened_on,
    amount: w && w.opening && w.amount != null ? w.amount : dollars(t.gift_amount), actor: null, source: w && w.opening ? w.source || null : null,
    ref: { kind: "gift", id: t.opening_gift_id, donorId: t.donor_id } };
}

module.exports = { waitingGifts, giftTouch, THANK_TYPES };
