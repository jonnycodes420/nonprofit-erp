// server/core/orgRow.js · ATLAS-28. One organization's row and its today, and people's names by id, for a product that may
// not query Core's tables itself (docs/architecture/products.md).
"use strict";
const OT = require("../../shared/numbers/orgTime");
async function orgRow(query, orgId) { const [o] = await query("SELECT * FROM orgs WHERE id = ?", [orgId]); return { org: o || {}, today: OT.orgToday(o || {}) }; }   // ORG_TZ_SEAM_OK
const namesOf = async (query, orgId, ids) => new Map((ids.length ? await query("SELECT id, name FROM donors WHERE org_id = ? AND id = ANY(?::text[])", [orgId, ids]) : []).map(r => [r.id, r.name]));
module.exports = { orgRow, namesOf };
