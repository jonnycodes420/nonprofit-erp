// server/db/ddl/builds/2026-11-28-data1.js · DATA-1 item 5. THE DONORS LIST'S PINNED VIEWS, PER PERSON.
//
// Additive only. `pool` is part7's DDL session (schema.js ddlSession): a short
// lock_timeout and a retry, so a CREATE never queues in front of reads. A new
// table, no row written: a person with no row sees the list's three built-in
// tabs (All, Mine, No owner) in that order.
//   pins   the tab keys in her order: "all", "mine", "no_owner", or a saved
//          view's id (donor_list_views.id, one of her own)
async function run(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS donor_list_pins (
      org_id TEXT NOT NULL REFERENCES orgs(id),
      user_id TEXT NOT NULL,
      pins JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_by TEXT NOT NULL, created_by_name TEXT,
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (org_id, user_id))`);
}

module.exports = { run };
