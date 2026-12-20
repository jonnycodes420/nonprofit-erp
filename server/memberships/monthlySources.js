// server/memberships/monthlySources.js · COMMS-4. WHAT MONTHLY MEMBERS BRING IN, AND WHO THEY ARE.
// Registered in server/reports/sourceModules.js; the membership page's card reads it.
"use strict";
module.exports = function monthlySources() {
  return {
    "members-monthly": {
      label: "A month from monthly members",
      measure: () => "sum",
      sentence: () => "Each active membership on a level that renews every month, at that level's price. Yearly and lifetime memberships are not counted.",
      params: {},
      sql: orgId => ({
        sql: `SELECT m.id, 'membership' AS type, m.donor_id, d.name, m.starts_on::text AS date, ROUND(l.price::numeric, 2) AS amount, l.name || ' · each month' AS detail
                FROM memberships m JOIN membership_levels l ON l.id = m.level_id AND l.org_id = m.org_id
                JOIN donors d ON d.id = m.donor_id AND d.org_id = m.org_id AND ${require("../../shared/numbers/memberRows").ON_FILE("d")}
               WHERE m.org_id = ? AND m.status = 'active' AND l.term = '1_month'`,
        args: [orgId], order: "amount DESC, id",
      }),
    },
  };
};
