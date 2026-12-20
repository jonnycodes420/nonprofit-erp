// server/figures/withPeople.js · COMMS-4. A PRODUCT'S ROWS, WITH THE PERSON'S NAME ON EACH.
//
// A figure source in Outreach or Programs selects its own rows (id, type, donor_id, date, amount, detail)
// and this puts the name on, so it never reads the donors table itself.
//   onFile   true: only people on file (not removed, not erased). false: every row stays, and one whose
//            person is gone reads "Someone no longer in Steward".
"use strict";
const { ON_FILE } = require("../../shared/numbers/memberRows");

const withPeople = (orgId, { sql, args, order, onFile = true }) => ({
  sql: onFile
    ? `SELECT x.id, x.type, d.id AS donor_id, d.name, x.date, x.amount, x.detail FROM (${sql}) x
         JOIN donors d ON d.id = x.donor_id AND d.org_id = ? AND ${ON_FILE("d")}`
    : `SELECT x.id, x.type, d.id AS donor_id, COALESCE(d.name, 'Someone no longer in Steward') AS name, x.date, x.amount, x.detail FROM (${sql}) x
         LEFT JOIN donors d ON d.id = x.donor_id AND d.org_id = ? AND d.deleted_at IS NULL`,
  args: [...args, orgId], order,
});
module.exports = { withPeople };
