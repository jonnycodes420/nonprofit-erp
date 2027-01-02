// server/finance/xeroSources.js · CONNECT-5. THE GIFTS WAITING ON XERO'S CARD, the same rows its Pending list is drawn from.
"use strict";
const NO_FUND = require("../../shared/giftWords.js").NO_FUND_LABEL;   // FIX-90 item 4: a gift with no fund, in one word everywhere
module.exports = () => ({
  "xero-pending": {
    label: "Waiting to go to Xero",
    measure: p => (p.measure === "count" ? "count" : "sum"),   // FIX-151: the older gifts are a count on the line
    params: { since: "date:required", before: "date", slept: "bool", measure: "measure" },   // FIX-203: as qbo-pending
    sentence: (p, dd) => `Every gift ${p.slept ? "made before your organization came back to Steward and " : ""}${p.before ? `dated ${p.since === "1900-01-01" ? "" : `from ${dd(p.since)} and `}before ${dd(p.before)}` : p.since === "1900-01-01" ? "on file, whatever its date," : `dated on or after ${dd(p.since)}`} that has not been sent to Xero. Real money only: never a sample, a refund, stock or in-kind.`,
    sql: (orgId, p) => {
      const q = require("./xeroSync").pendingRowsSql(orgId, p.since, { before: p.before });
      return { sql: `SELECT x.id, 'gift' AS type, x.donor_id, x.donor_name AS name, x.date, x.amount, COALESCE(x.fund_name, '${NO_FUND}') AS detail FROM (${q.sql}) x${p.slept ? " WHERE x.slept" : ""}`, args: q.args };
    },
  },
});
