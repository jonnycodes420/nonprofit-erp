// server/db/ddl/builds/2026-12-01-honor1.js · HONOR-1 item 3. A GIFT ID STAYS KNOWN AFTER AN UNDO.
//
// Additive only, on part7's DDL session (short lock_timeout, retry). No row is written here.
//
//   import_gift_ids   one row per external gift ID an import wrote: the org, where it came from (`source`:
//                     the import's shape or the system it was read as), the ID, its amount and date as
//                     written, the import, and when that import was undone (`undone_at`, null while it
//                     stands). Undo removes the gift, never this row, so a later file carrying the same ID
//                     at another amount is asked about (server/imports/giftIdLedger.js).
async function run(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS import_gift_ids (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL REFERENCES orgs(id),
    source TEXT,
    external_id TEXT NOT NULL,
    amount NUMERIC(14,2),
    date TEXT,
    import_id TEXT NOT NULL,
    undone_at TIMESTAMPTZ,
    created_by TEXT NOT NULL,
    created_by_name TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (org_id, import_id, external_id)
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_import_gift_ids_ext ON import_gift_ids (org_id, external_id)`);
}

module.exports = { run };
