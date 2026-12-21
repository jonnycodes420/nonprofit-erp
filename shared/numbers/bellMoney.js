// shared/numbers/bellMoney.js · FIX-77 item 4. THE GIFTS AND REFUNDS THAT RING THE BELL.
//
// bellGifts(q, orgId, { floorCents, days, people })  newest first:
//   a gift   money given (not a refund, not a credit, confirmed, received), of floorCents or more, that came in within
//            `days` by a door a person or a processor uses: not a file (an import has its own notice) and not an old
//            gift a history read brought in (its day is more than HISTORY_DAYS before the day it was written)
//   a refund a refund row written within `days`, of any size, by any door but a file
// Each is read as it stands now, so a gift deleted or a refund undone is not on the bell, and nobody erased or in the
// Trash is named. `people` is a portfolio's { sql(alias), args } (server/auth/portfolio.js visiblePeople), or null.
"use strict";
const { COUNTS } = require("./countsInTotals");
const { GIFT } = require("./money");
const { HISTORY_DAYS } = require("../../server/money/historyGifts");

async function bellGifts(q, orgId, { floorCents, days = 14, people = null, limit = 40 } = {}) {
  const floor = Math.max(1, Math.round(Number(floorCents) || 0));
  const rows = await q(
    `SELECT g.id, g.donor_id, CASE WHEN d.erased_at IS NULL THEN d.name END AS donor_name, ROUND(g.amount * 100)::bigint AS cents, g.refund_of, g.created_at, g.created_by, g.created_by_name
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND g.created_at >= NOW() - (? || ' days')::interval AND g.import_id IS NULL AND ${COUNTS("g", "d")}
        AND ((g.refund_of IS NOT NULL AND g.amount < 0)
          OR (g.refund_of IS NULL AND ${GIFT("g")} AND ROUND(g.amount * 100) >= ?
              AND (g.date IS NULL OR LEFT(g.date, 10) >= to_char(g.created_at - (? || ' days')::interval, 'YYYY-MM-DD'))))
        ${people ? `AND ${people.sql("d")}` : ""}
      ORDER BY g.created_at DESC, g.id DESC LIMIT ?`,
    [orgId, String(days), floor, String(HISTORY_DAYS), ...(people ? people.args : []), limit]);
  return rows.map(r => ({ kind: r.refund_of ? "refund" : "gift", giftId: r.refund_of || r.id, rowId: r.id, donorId: r.donor_id, name: r.donor_name,
    cents: Math.abs(Number(r.cents)), at: r.created_at, by: String(r.created_by || "").startsWith("system:") ? null : r.created_by_name || null }));
}

// The size of gift that rings the bell: the org's Calls to make size (orgs.call_gift_floor_cents), $250 until set.
// The same size server/ai/why.js and Home's Calls to make read.
const DEFAULT_FLOOR_CENTS = 25000;
function giftFloorCents(org) {
  const v = org && org.call_gift_floor_cents != null ? Math.round(Number(org.call_gift_floor_cents)) : 0;
  return v > 0 ? v : DEFAULT_FLOOR_CENTS;
}
// A declined charge's amount as the bell says it ("for $25"), or "" when it is not known.
const forAmount = (cents, usd) => (Number.isSafeInteger(cents) && cents > 0 ? ` for ${usd(cents)}` : "");

module.exports = { bellGifts, giftFloorCents, forAmount };
