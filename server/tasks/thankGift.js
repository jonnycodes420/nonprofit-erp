// server/tasks/thankGift.js · HONEST-9 item 6. A THANK-YOU STEP NAMES THE GIFT STILL WAITING, NEWEST FIRST.
//
// Fleet (staging, Dec 6): "Fenwick's Sep 15 gift year reads '2016' on the profile Next step card and in thank-you
// drafts." Read by SELECT: eleven Sep 15 gifts dated 2016 to 2026 were typed for one person in one second. Each got its
// own draft with its own (correct) year, and the person's one thank thread opened on the first written, the 2016 one,
// so the card read "Send thank-you note · $24,000 received · Sep 15, 2016" while the 2026 gift waited. The year was the
// gift's own; the card named the wrong gift.
//
// A thank step now names the newest gift of that person not yet thanked (shared/numbers/thanks.js AWAITING, the one rule),
// and says how many older ones also wait. With none waiting it names the gift that opened it, as before.
"use strict";
const { AWAITING } = require("../../shared/numbers/thanks");

const THANK_TYPES = ["thank", "thank_you_note"];

// One row per thread id: the newest gift still waiting, and how many wait in all.
async function waitingGifts(query, orgId, threads) {
  const ids = threads.filter(t => t.opening_gift_id && THANK_TYPES.includes(String(t.next_step_type || ""))).map(t => t.id);
  if (!ids.length) return {};
  const rows = await query(
    `SELECT t.id AS thread_id, w.id, w.amount, w.date, w.n
       FROM threads t
       JOIN LATERAL (SELECT g.id, g.amount, g.date, COUNT(*) OVER () AS n FROM gifts g
                      WHERE g.org_id = t.org_id AND g.donor_id = t.donor_id AND ${AWAITING("g")} AND COALESCE(g.is_sample, false) = false
                      ORDER BY g.date DESC NULLS LAST, g.created_at DESC LIMIT 1) w ON true
      WHERE t.org_id = ? AND t.id = ANY(?::text[])`, [orgId, ids]).catch(() => []);
  const out = {};
  for (const r of rows) out[r.thread_id] = { id: r.id, amount: r.amount != null ? parseFloat(r.amount) : null, date: r.date ? String(r.date).slice(0, 10) : null, waiting: Number(r.n) || 1 };
  return out;
}

// The thread's last touch for a gift-opened thread: the waiting gift when there is one.
function giftTouch(t, waiting) {
  const w = waiting && waiting[t.id];
  if (w) return { kind: "gift", type: "gift", date: w.date || t.opened_on, amount: w.amount, actor: t.created_by_name || null,
    olderWaiting: Math.max(0, w.waiting - 1), ref: { kind: "gift", id: w.id, donorId: t.donor_id } };
  return { kind: "gift", type: "gift", date: t.gift_date ? String(t.gift_date).slice(0, 10) : t.opened_on, amount: t.gift_amount != null ? parseFloat(t.gift_amount) : null, actor: t.created_by_name || null,
    ref: { kind: "gift", id: t.opening_gift_id, donorId: t.donor_id } };
}

module.exports = { waitingGifts, giftTouch, THANK_TYPES };
