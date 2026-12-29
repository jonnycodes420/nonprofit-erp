// server/db/changes/2026-12-29-fix237.js · FIX-237 items 1 and 2. WHAT IS LEFT TO DO FOR A SPREADSHEET THAT IS SAVED.
//
// A row here is written in the file's own transaction and deleted when the last step after it is done, so there is one only while
// an import finishes, or after its server stopped (server/imports/sheetFinish.js). `left_over` is that file's receipt, who it
// touched and her column answers, as JSON in text: a cell can hold a character jsonb refuses, and that must never fail a file.
// `steps_done` names what must not be done twice, or needn't be.
exports.run = async db => {
  await db.query(`CREATE TABLE IF NOT EXISTS import_finish (
    import_id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    left_over TEXT NOT NULL,
    steps_done TEXT[] NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ DEFAULT NOW()
  )`);
  await db.query(`CREATE INDEX IF NOT EXISTS import_finish_org ON import_finish (org_id)`);
};
