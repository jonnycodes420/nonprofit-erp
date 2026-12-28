// server/core/phone/sources.js · FIX-119. THE GIFTS BEHIND "9 alerts in the last 30 days".
//
// The bell's own read (shared/numbers/bellMoney.js), at the size on her card, without what she entered herself: the same
// rows server/core/phone/prefs.js last30 counts.
"use strict";
const { bellGiftsSql } = require("../../../shared/numbers/bellMoney");
const { formatCentsPlain: usd } = require("../../money/cents");
const NO_FUND = require("../../../shared/giftWords.js").NO_FUND_LABEL;
const { DAYS, assignedTo } = require("./prefs");

module.exports = ({ query }) => ({
  "phone-gifts": {
    label: `Alerts in the last ${DAYS} days`,
    measure: () => "count",
    params: { size: "word:required", but: "id:required", owner: "id" },
    sentence: p => `Every gift of ${usd(Number(p.size) || 0)} or more that came in during the last ${DAYS} days${p.owner ? " from people assigned to you" : ""}, without the ones you entered yourself. A gift from a file is not here.`,
    sql: async (orgId, p) => {
      const [org] = await query("SELECT timezone FROM orgs WHERE id = ?", [orgId]);
      const b = bellGiftsSql(orgId, { floorCents: Number(p.size) || 1, tz: org && org.timezone, days: DAYS, people: p.owner ? assignedTo(p.owner, orgId) : null, notBy: p.but });
      return { sql: `SELECT x.id, 'gift' AS type, x.donor_id, x.donor_name AS name, x.day AS date, ROUND(x.cents / 100.0, 2) AS amount,
                            COALESCE((SELECT f.name FROM gifts fg JOIN fin_funds f ON f.id = fg.fund_id AND f.org_id = fg.org_id WHERE fg.id = x.id), '${NO_FUND}') AS detail
                       FROM (${b.sql}) x`, args: b.args };
    },
  },
});
