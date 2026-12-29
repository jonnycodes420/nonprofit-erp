// FIX-163 · The gifts already written under these keys: key -> gift id. A caller that Steward stopped partway asks this before
// it writes again. A gift somebody deleted has left the table, so it isn't found: deletedKeys has the keys of one import's,
// from the delete's own Recent changes line (server/donors/giftDeleteUndo.js) and from the trash of a person deleted with theirs.
"use strict";
const giftsByKey = async (query, orgId, keys) =>
  new Map((await query(`SELECT id, idempotency_key AS key FROM gifts WHERE org_id=? AND idempotency_key = ANY(?::text[])`, [orgId, keys])).map(r => [r.key, r.id]));
const deletedKeys = async (query, orgId, importId) =>
  new Set((await query(`SELECT after->'gift'->>'idempotency_key' AS key FROM write_effects
      WHERE org_id=? AND parent_kind='gift_delete' AND undone_at IS NULL AND after->'gift'->>'import_id' = ?
     UNION SELECT row_data->>'idempotency_key' FROM deleted_records
      WHERE org_id=? AND table_name='gifts' AND restored_at IS NULL AND row_data->>'import_id' = ?`, [orgId, importId, orgId, importId])).map(r => r.key));
module.exports = { giftsByKey, deletedKeys };
