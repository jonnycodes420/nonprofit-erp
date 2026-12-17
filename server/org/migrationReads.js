// server/org/migrationReads.js · MIGRATE-1. WHAT THE VERIFICATION SHEET ASKS THE CORE FOR.
// Imports owns the sheet; the org, its people on staff, its funds and its kept reports are Core's, so it asks here.
"use strict";
const orgOf = async (query, orgId) => (await query("SELECT * FROM orgs WHERE id = ?", [orgId]))[0];
const fundsOf = (query, orgId) => query("SELECT id, name FROM fin_funds WHERE org_id = ? ORDER BY created_at, id", [orgId]);
const fundMapsOf = (query, orgId) => query("SELECT label_key, fund_id FROM old_report_fund_maps WHERE org_id = ?", [orgId]);
// the staff named by id, or everyone on staff
const staffOf = (query, orgId, ids = null) => query(`SELECT id, name, email, role, sees FROM users WHERE org_id = ?${ids ? " AND id = ANY(?::text[])" : ""} ORDER BY name, id`, ids ? [orgId, ids] : [orgId]);
// the old reports on file, newest first, or the ones asked for
const oldReportsOf = (query, orgId, ids = null) => query(`SELECT id, title, file_name, created_at, source_system FROM stored_sheets WHERE org_id = ? AND kind = 'old_report' AND removed_at IS NULL
  ${ids ? "AND id = ANY(?::text[])" : ""} ORDER BY created_at DESC, id LIMIT 100`, ids ? [orgId, ids] : [orgId]);
module.exports = { orgOf, fundsOf, fundMapsOf, staffOf, oldReportsOf };
