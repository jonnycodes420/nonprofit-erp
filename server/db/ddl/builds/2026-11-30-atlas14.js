// server/db/ddl/atlas14.js · ATLAS-14. A FIX ATLAS PROPOSES, APPROVED BY A PERSON.
//
// Additive only. `pool` is part7's DDL session (schema.js ddlSession): a short
// lock_timeout and a retry, so a CREATE never queues in front of reads.
//
//   atlas_fixes   one row per proposal card: what the card showed (`card`, every
//                 row before and after in plain words), the calls Approve makes
//                 (`plan`, each one a route a person's click uses), what they
//                 answered (`result`) and the calls Undo makes (`undo`). Nothing
//                 in `plan` runs before Approve; Approve claims the row in one
//                 UPDATE (proposed -> approving), so two presses write once.
// No row is written here.
async function run(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS atlas_fixes (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL REFERENCES orgs(id),
    request_id TEXT,
    kind TEXT NOT NULL,
    card JSONB NOT NULL,
    plan JSONB NOT NULL,
    state TEXT NOT NULL DEFAULT 'proposed',
    result JSONB,
    undo JSONB,
    created_by TEXT NOT NULL,
    created_by_name TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    approved_by TEXT, approved_by_name TEXT, approved_at TIMESTAMPTZ,
    undone_by TEXT, undone_by_name TEXT, undone_at TIMESTAMPTZ
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_atlas_fixes_request ON atlas_fixes (org_id, request_id)`);
}

module.exports = { run };
