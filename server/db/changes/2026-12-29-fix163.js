// server/db/changes/2026-12-29-fix163.js · FIX-163 item 4. WHO A FILE'S OLDER GIFTS ARE STILL TO BE CREDITED TO.
//
// A row here is a gift that is saved and whose soft credit, tribute or expected match isn't written yet. It is saved with the file
// and cleared as it is written (server/imports/owedCredits.js), so a restart between the two loses nothing. Usually empty.
exports.run = async db => {
  await db.query(`CREATE TABLE IF NOT EXISTS import_owed_credits (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    import_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    gift_id TEXT NOT NULL,
    credit JSONB NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
  )`);
  await db.query(`CREATE INDEX IF NOT EXISTS import_owed_credits_run ON import_owed_credits (org_id, import_id, seq)`);
};
