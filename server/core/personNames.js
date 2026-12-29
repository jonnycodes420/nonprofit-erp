// server/core/personNames.js · FIX-206. WHAT THESE PEOPLE ARE CALLED, for a sentence that names them, in the order of their names.
"use strict";
async function names(query, orgId, ids) {
  return (await query("SELECT name FROM donors WHERE org_id=? AND id = ANY(?::text[]) ORDER BY name, id", [orgId, ids])).map(r => r.name || "Somebody with no name");
}
module.exports = { names };
