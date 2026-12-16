// server/imports/runStands.js · CONNECT-5. IS THIS IMPORT STILL IN PLACE?
//
// A row an import asked about ("Same gift?") and somebody answered "Two gifts" is written as that import's own gift, so
// undoing the import takes it too. Once the import is undone there is nothing to belong to, and the gift stands alone.
"use strict";
const runStands = async (query, orgId, importId) => (await query("SELECT id FROM imports WHERE id=? AND org_id=? AND reversed_at IS NULL", [importId || "", orgId])).length > 0;
module.exports = { runStands };
