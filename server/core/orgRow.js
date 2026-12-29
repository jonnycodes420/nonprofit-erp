// server/core/orgRow.js · ATLAS-28. One organization's row and its today, and people's names by id, for a product that may
// not query Core's tables itself (docs/architecture/products.json).
"use strict";
const OT = require("../../shared/numbers/orgTime");
async function orgRow(query, orgId) { const [o] = await query("SELECT * FROM orgs WHERE id = ?", [orgId]); return { org: o || {}, today: OT.orgToday(o || {}) }; }   // ORG_TZ_SEAM_OK
const namesOf = async (query, orgId, ids) => new Map((ids.length ? await query("SELECT id, name FROM donors WHERE org_id = ? AND id = ANY(?::text[])", [orgId, ids]) : []).map(r => [r.id, r.name]));
// FIX-198: which of these timeline notes are still on file.
const notesOnFile = (query, orgId, ids) => query("SELECT id FROM interactions WHERE org_id = ? AND id = ANY(?::text[])", [orgId, ids]);
// SPEED-7: the orgs with at least `min` live people (not trashed, not erased), for the worker's Room to give store.
const orgsOfSize = async (query, min) => (await query(`SELECT org_id FROM donors WHERE deleted_at IS NULL AND erased_at IS NULL
                                                         GROUP BY org_id HAVING COUNT(*) >= ? ORDER BY org_id`, [min])).map(r => r.org_id);
module.exports = { orgRow, namesOf, notesOnFile, orgsOfSize };
