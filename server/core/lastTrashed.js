// server/core/lastTrashed.js · FIX-164. ONE DELETED RECORD AS IT STOOD WHEN IT WAS DELETED, or null. This organization's only.
// Reading only: nothing comes back from the Trash here.
"use strict";

async function lastTrashed(query, { orgId, table, id }) {
  const [r] = await query("SELECT row_data FROM deleted_records WHERE org_id=? AND table_name=? AND record_id=? ORDER BY created_at DESC LIMIT 1", [orgId, table, id]);
  return r ? r.row_data : null;
}

module.exports = { lastTrashed };
