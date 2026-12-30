// server/db/changes/2026-12-29-fix237b.js · FIX-237 items 3 to 5. WHICH IMPORT IS GOING, AND WHAT KIND OF FILE IS LEFT TO FINISH.
//
// import_in_flight says which import a request is writing, and is touched while its server lives, so the screen can ask about one
// import and a dead server's mark stops counting within a minute (server/imports/runSaved.js). Its xid is the file's own
// transaction, so a save nobody heard the end of still counts for as long as Postgres is at it. import_finish learns the kind of
// file (none: a spreadsheet, as before) and when a workbook's own requests last took a step.
exports.run = async db => {
  await db.query(`ALTER TABLE import_in_flight ADD COLUMN IF NOT EXISTS import_id TEXT`);
  await db.query(`ALTER TABLE import_in_flight ADD COLUMN IF NOT EXISTS beat_at TIMESTAMPTZ`);
  await db.query(`ALTER TABLE import_in_flight ADD COLUMN IF NOT EXISTS xid BIGINT`);
  await db.query(`ALTER TABLE import_finish ADD COLUMN IF NOT EXISTS kind TEXT`);
  await db.query(`ALTER TABLE import_finish ADD COLUMN IF NOT EXISTS touched_at TIMESTAMPTZ`);
};
