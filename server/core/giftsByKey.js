// FIX-163 · The gifts already written under these keys: key -> gift id. A caller that Steward stopped partway asks this before
// it writes again. A gift in the trash has left the table, so it isn't found.
"use strict";
const giftsByKey = async (query, orgId, keys) =>
  new Map((await query(`SELECT id, idempotency_key AS key FROM gifts WHERE org_id=? AND idempotency_key = ANY(?::text[])`, [orgId, keys])).map(r => [r.key, r.id]));
module.exports = { giftsByKey };
