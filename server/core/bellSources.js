// server/core/bellSources.js · FIX-118. THE GIFTS AND REFUNDS PAST THE BELL'S LIMIT.
//
// The bell lists the newest 40 of each kind and then says "26 more gifts of $250 or more in the last 14 days". That line
// opens these rows: the same read the bell makes (shared/numbers/bellMoney.js bellGiftsSql), from the one after the last
// it listed. A refund is shown at what went back.
"use strict";
const { BELL_LIMIT, bellGiftsSql, giftFloorCents } = require("../../shared/numbers/bellMoney");
const NO_FUND = require("../../shared/giftWords.js").NO_FUND_LABEL;

module.exports = ({ query }) => ({
  "bell-gifts": {
    label: "More in the last 14 days",
    measure: () => "count",
    params: { kind: "word:required" },
    sentence: p => p.kind === "refund" ? `Every refund recorded in the last 14 days, after the newest ${BELL_LIMIT} the bell lists.`
      : `Every gift of the size that rings the bell that came in during the last 14 days, after the newest ${BELL_LIMIT} it lists. A gift from a file is not here: its import has its own line.`,
    sql: async (orgId, p) => {
      const kind = p.kind === "refund" ? "refund" : "gift";
      const [org] = await query("SELECT call_gift_floor_cents, timezone FROM orgs WHERE id = ?", [orgId]);
      const b = bellGiftsSql(orgId, { kind, floorCents: giftFloorCents(org), tz: org && org.timezone });
      return { sql: `SELECT x.id, 'gift' AS type, x.donor_id, x.donor_name AS name, x.day AS date, ROUND(ABS(x.cents) / 100.0, 2) AS amount,
                            COALESCE((SELECT f.name FROM gifts fg JOIN fin_funds f ON f.id = fg.fund_id AND f.org_id = fg.org_id WHERE fg.id = x.id), '${NO_FUND}') AS detail
                       FROM (SELECT y.* FROM (${b.sql}) y ORDER BY y.at DESC, y.id DESC OFFSET ${BELL_LIMIT}) x`, args: b.args };
    },
  },
});
