// server/core/importPutBack.js · FIX-71 item 3. AN UNDO MOVES PEOPLE A BATCH AT A TIME.
//
// Undoing a 100,000-row import took 72 minutes on the hosted database, most of it one or two statements a person, each
// crossing the network. Here a staged import's people go, and the ones it brought back return to the trash, a batch to a
// statement. What the file changed on people who were already here is put back by importPeople.js (FIX-95), the same way.
// In Core because the people are Core's: the undo (server/imports/) asks here and names no table of theirs.
"use strict";
const BATCH = 2000;
const parts = (list, n = BATCH) => { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; };

// A staged import's hidden people, gone for good, five hundred at a time. A group another record holds is tried one by one,
// so only that person stays. Returns the ids that went.
async function discardStaged({ run }, orgId, importId, ids) {
  const gone = [];
  for (const p of parts(ids, 500)) {
    if (await run("DELETE FROM donors WHERE org_id = ? AND id = ANY(?::text[]) AND staged_import_id = ?", [orgId, p, importId]).then(() => true).catch(() => false)) { gone.push(...p); continue; }
    for (const id of p) {
      try { await run("DELETE FROM donors WHERE org_id = ? AND id = ? AND staged_import_id = ?", [orgId, id, importId]); gone.push(id); }
      catch (e) { console.error("[imports] undo kept a staged person another record holds:", id, e.code || e.message); }
    }
  }
  return gone;
}

// Back to the trash on the trash rows they came out of. rows: [{ id, record_id }]. Returns the people it moved.
const backToTrash = async (x, orgId, rows) => (await x(`UPDATE donors d SET deleted_at = r.created_at FROM deleted_records r
    WHERE d.org_id = ? AND r.org_id = d.org_id AND r.id = ANY(?::text[]) AND d.id = r.record_id AND d.deleted_at IS NULL RETURNING d.id`, [orgId, rows.map(r => r.id)])).map(d => d.id);
async function reopenTrashRows(x, orgId, patches) {
  for (const p of parts(patches, 500)) await x(`UPDATE deleted_records d SET restored_at = NULL, row_data = (d.row_data - '__bringBack' - '__links') || (v.x -> 'patch')
      FROM jsonb_array_elements(?::jsonb) AS v(x) WHERE d.org_id = ? AND d.id = v.x ->> 'id'`, [JSON.stringify(p), orgId]);
}

// A custom field this import made, once no one holds a value in it. The people it made are in the trash by now and don't
// count: their value goes with the field, so a restore finds no value without one.
async function fieldGone({ query, run }, orgId, importId, fieldId) {
  const [def] = await query("SELECT key FROM custom_field_defs WHERE org_id=? AND id=?", [orgId, fieldId]);
  if (!def) return;
  const [held] = await query("SELECT 1 FROM donors WHERE org_id=? AND (custom_fields ->> ?) IS NOT NULL AND NOT (created_import_id IS NOT DISTINCT FROM ? AND deleted_at IS NOT NULL) LIMIT 1", [orgId, def.key, importId]);
  if (held) return;
  await run("UPDATE donors SET custom_fields = NULLIF(custom_fields - ?::text, '{}'::jsonb) WHERE org_id=? AND created_import_id=? AND jsonb_exists(custom_fields, ?)", [def.key, orgId, importId, def.key]);
  await run("DELETE FROM custom_field_defs WHERE org_id=? AND id=?", [orgId, fieldId]);
}

module.exports = { fieldGone, discardStaged, backToTrash, reopenTrashRows };
