// server/imports/migrations/ledger.js · MIGRATE-1. THE ROWS A VERIFICATION SHEET IS WORKED OUT FROM.
// Every money row of a migration's files as the file said it, beside the gift it became as that gift stands now
// (shared/numbers/migrationLedger.js), and every gift those imports hold that no file row names. One read, so the sheet,
// the check page, the signed copy and "Changed since signed" see the same rows.
"use strict";
const { giftsHeldBy, peopleOf, mergesOf, editsOf } = require("../../../shared/numbers/migrationLedger");

async function readLedger(query, orgId, importIds) {
  if (!importIds.length) return { rows: [], gifts: [], donors: new Map(), kept: new Set(), merges: [], edits: new Map() };
  const rows = await query(`SELECT import_id, n, sheet, line, kind, reason, words, gift_id, donor_id, who, old_key, old_id, date, cents::float8 AS cents, fund, campaign, was_cents::float8 AS was_cents, was_day, was_fund, was_money
      FROM import_file_rows WHERE org_id = ? AND import_id = ANY(?::text[]) ORDER BY import_id, n`, [orgId, importIds]);
  const gifts = await giftsHeldBy(query, orgId, importIds, [...new Set(rows.map(r => r.gift_id).filter(Boolean))]);
  const donors = new Map(gifts.map(g => [g.donor_id, { name: g.donor_name, erased: g.erased }])), more = [...new Set(rows.map(r => r.donor_id).filter(id => id && !donors.has(id)))];
  for (const d of more.length ? await peopleOf(query, orgId, more) : []) donors.set(d.id, { name: d.name, erased: d.erased });
  const edits = await editsOf(query, orgId, gifts.map(g => g.id));   // FIX-88: what a person changed on them since
  const merges = await mergesOf(query, orgId, (await query(`SELECT MIN(committed_at) AS at FROM imports WHERE org_id = ? AND id = ANY(?::text[])`, [orgId, importIds]))[0].at);   // FIX-83: two people merged after the import were two when it came in
  return { rows, gifts, donors, kept: new Set(rows.map(r => r.import_id)), merges, edits };
}

// An erased person's name on a row that never matched them. A matched row keeps no name: the person's record is the name.
require("../../erasure/alsoErase").on("import-file-rows", ({ step, orgId, donorId, name }) =>
  step("UPDATE import_file_rows SET who = NULL WHERE org_id = $1 AND (donor_id = $2 OR (donor_id IS NULL AND LOWER(who) = LOWER($3)))", [orgId, donorId, name]));

module.exports = { readLedger };
