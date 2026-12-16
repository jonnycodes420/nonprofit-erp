// shared/numbers/mayAsk.js · HONEST-15 items 1 and 2. MAY THIS PERSON BE ASKED TODAY?
//
// Home asked a donor for a second gift 15 days after the first while the same page said the first gift was
// still waiting for a thank-you. Every asking move had its own rule for who it took, and none read whether
// the person had been thanked. One answer now, read by every move, card, briefing and draft that asks:
//
//   "thank"   a gift of theirs waits to be thanked (thankBacklog.js WAITING, the number Home and the
//             Acknowledgments page count). The thank-you is their move, and nothing asks.
//   "wait"    a first-time donor (one gift, nothing stated from before Steward), thanked, whose first gift
//             is under SECOND_ASK_DAYS old. One short note on what the gift did, and no ask.
//   null      they may be asked.
//
// The answer is the household's: a couple is asked together, so one member's unthanked gift holds the ask.
// The year-end appeal that goes to everyone is a campaign, not a personal move, and does not read this.
//
// Pure: no clock, no query. The caller passes the org's own today. heldFor below is the one read.
"use strict";
const SECOND_ASK_DAYS = 90;

const dayNo = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || "")); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000 : null; };

// person: { waiting: n gifts not yet thanked, gifts: n gifts counted, firstGift: "YYYY-MM-DD", stated: true when a
// file stated giving from before Steward }
function askHold(person, today) {
  const p = person || {};
  if (Number(p.waiting) > 0) return "thank";
  const first = dayNo(p.firstGift), now = dayNo(today);
  if (Number(p.gifts) === 1 && !p.stated && first != null && now != null && now - first < SECOND_ASK_DAYS) return "wait";
  return null;
}
const mayAsk = (person, today) => askHold(person, today) === null;

// Why nobody is asking, in one sentence, for the places that would have shown an amount.
const HOLD_WORDS = {
  thank: "No ask yet: they have a gift that isn't thanked. A thank-you comes before any new ask.",
  wait: `No ask yet: their first gift is under ${SECOND_ASK_DAYS} days old. Show them what it did first.`,
};
// engagement.suggestedAsk's shape, so every screen that shows an ask can show this instead.
const noAskYet = hold => ({ askCents: null, noAsk: true, hold, sentence: HOLD_WORDS[hold], monthly: false });

// ── THE ONE READ ───────────────────────────────────────────────────────────
// donorId -> "thank" | "wait", for the people held today (a person who may be asked is not in the map).
// `since` is the day the org started with Steward (reportHooks.thanksSince): an imported gift from before it
// is history and waits for no thanks. A deceased member's gifts hold nobody.
async function heldFor(query, orgId, donorIds, today, since) {
  const ids = [...new Set((donorIds || []).filter(Boolean).map(String))];
  const out = new Map();
  if (!ids.length) return out;
  const { WAITING } = require("./thankBacklog");
  const { COUNTED } = require("./giftCount");
  const rows = await query(
    `WITH asked AS (SELECT id, NULLIF(household_id, '') AS hh FROM donors WHERE org_id = ? AND id = ANY(?::text[])),
          unit AS (SELECT a.id AS asked_id, d.id, d.deceased, d.imported_import_id, d.imported_total
                     FROM asked a JOIN donors d ON d.org_id = ? AND d.deleted_at IS NULL AND d.erased_at IS NULL
                      AND (d.id = a.id OR (a.hh IS NOT NULL AND d.household_id = a.hh)))
     SELECT u.asked_id AS id,
            COUNT(g.id) FILTER (WHERE ${COUNTED("g")})::int AS gifts,
            COUNT(g.id) FILTER (WHERE u.deceased IS NOT TRUE AND ${WAITING("g", "gd")})::int AS waiting,
            MIN(LEFT(g.date::text, 10)) FILTER (WHERE ${COUNTED("g")}) AS first,
            BOOL_OR(u.imported_import_id IS NOT NULL AND COALESCE(u.imported_total, 0) > 0) AS stated
       FROM unit u
       LEFT JOIN donors gd ON gd.id = u.id AND gd.org_id = ?
       LEFT JOIN gifts g ON g.donor_id = u.id AND g.org_id = gd.org_id AND COALESCE(g.is_sample, false) = false
      GROUP BY u.asked_id`, [orgId, ids, orgId, since, orgId]);
  for (const r of rows) {
    const h = askHold({ waiting: r.waiting, gifts: r.gifts, firstGift: r.first, stated: r.stated === true }, today);
    if (h) out.set(r.id, h);
  }
  return out;
}

module.exports = { SECOND_ASK_DAYS, askHold, mayAsk, noAskYet, HOLD_WORDS, heldFor };
