// server/db/changes/2026-12-29-fix152.js · FIX-152 item 7. THE NAME AS THE FILE WROTE IT.
//
// The everyday import takes "Mrs." off a name. This keeps what the row said, only so a later import can tell Mr. from Mrs.
// (server/imports/asWritten.js says what is in it). Null for everybody made any other way, or before this build.
exports.run = async db => { await db.query(`ALTER TABLE donors ADD COLUMN IF NOT EXISTS file_name_as_written JSONB`); };
