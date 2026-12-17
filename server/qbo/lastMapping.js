// server/qbo/lastMapping.js · BOOKS-1 item 5. THE SAME QUICKBOOKS COMPANY, CONNECTED AGAIN.
//
// A disconnect keeps the connection's row and drops its sign-in; a new connect starts a new row. The accounts chosen for
// this company are read from its last row, with the day Pending started from, so nothing is chosen twice and no gift waits
// twice. Keyed by the company (realm): another company's accounts are its own numbers and are never carried over.
"use strict";

async function lastMapping(query, orgId, realmId) {
  if (!realmId) return {};
  const [row] = await query(
    `SELECT * FROM bookkeeping_connections WHERE org_id=? AND vendor='quickbooks' AND status='disconnected' AND realm_id=?
      ORDER BY updated_at DESC NULLS LAST, created_at DESC LIMIT 1`, [orgId, String(realmId)]);
  const m = row && (typeof row.mapping === "string" ? JSON.parse(row.mapping || "{}") : row.mapping);
  if (!m || !m.qbo) return {};
  const QS = require("./qboSync"), read = QS.readMapping(row);
  if (read.otherCompany) return {};
  return { ...m, qbo: { ...m.qbo, realmId: String(realmId), startDate: QS.startDateOf(row, read) } };
}

module.exports = { lastMapping };
