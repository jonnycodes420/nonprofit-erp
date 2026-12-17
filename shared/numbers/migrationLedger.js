// shared/numbers/migrationLedger.js · MIGRATE-1. THE ROWS A VERIFICATION SHEET IS WORKED OUT FROM.
//
// Every money row of a migration's files (import_file_rows, as the file said it) beside the gift it became, as that gift
// stands now; and every gift those imports hold that no file row names. One read, so the sheet, the check page, the
// signed copy and "Changed since signed" see the same rows. What counts as money, as a gift and as scheduled is
// money.js and scheduled.js; whose gift counts is the check page's own rule (a deleted or erased person's does not).
"use strict";
const { MONEY, GIFT } = require("./money");
const { SCHEDULED } = require("./scheduled");

const GIFT_COLS = `g.id, g.import_id, g.donor_id, LEFT(g.date::text, 10) AS day, ROUND(g.amount * 100)::bigint AS cents, COALESCE(g.type, '') AS type,
  COALESCE(g.campaign, '') AS campaign, g.fund_id, f.name AS fund_name, g.refund_of, COALESCE(g.refunded_in_full, FALSE) AS full_refund,
  (${MONEY("g")}) IS TRUE AS money, (${GIFT("g")}) IS TRUE AS counted, (${SCHEDULED("g")}) IS TRUE AS scheduled,
  (d.erased_at IS NULL AND (d.deleted_at IS NULL OR d.staged_import_id = g.import_id)) IS TRUE AS live, d.erased_at IS NOT NULL AS erased,
  d.name AS donor_name`;

async function migrationLedger(query, orgId, importIds) {
  if (!importIds.length) return { rows: [], gifts: [], donors: new Map(), kept: new Set() };
  const [rows, gifts] = await Promise.all([
    query(`SELECT r.import_id, r.n, r.sheet, r.line, r.kind, r.reason, r.words, r.gift_id, r.donor_id, r.who, r.old_key, r.old_id, r.date, r.cents::bigint AS cents, r.fund, r.campaign,
                  d.name AS donor_name, d.erased_at IS NOT NULL AS erased
             FROM import_file_rows r LEFT JOIN donors d ON d.id = r.donor_id AND d.org_id = r.org_id
            WHERE r.org_id = ? AND r.import_id = ANY(?::text[]) ORDER BY r.import_id, r.n`, [orgId, importIds]),
    query(`SELECT ${GIFT_COLS} FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id LEFT JOIN fin_funds f ON f.id = g.fund_id AND f.org_id = g.org_id
            WHERE g.org_id = ? AND (g.import_id = ANY(?::text[]) OR g.id IN (SELECT r.gift_id FROM import_file_rows r WHERE r.org_id = ? AND r.import_id = ANY(?::text[]) AND r.gift_id IS NOT NULL))
            ORDER BY g.id`, [orgId, importIds, orgId, importIds]),
  ]);
  const donors = new Map();
  for (const r of rows) if (r.donor_id) donors.set(r.donor_id, { name: r.donor_name, erased: r.erased });
  for (const g of gifts) donors.set(g.donor_id, { name: g.donor_name, erased: g.erased });
  return { rows: rows.map(r => ({ ...r, cents: Number(r.cents) })), gifts: gifts.map(g => ({ ...g, cents: Number(g.cents) })), donors, kept: new Set(rows.map(r => r.import_id)) };
}

module.exports = { migrationLedger };
