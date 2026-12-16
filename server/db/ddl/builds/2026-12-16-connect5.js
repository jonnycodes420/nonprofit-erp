// server/db/ddl/builds/2026-12-16-connect5.js · CONNECT-5. A "SAME GIFT?" QUESTION FROM ANY DOOR, AND REFUNDS SEEN ONCE.
//
// Additive only. `pool` is part7's DDL session (a short lock_timeout and a retry). No row is written here.
//
//   gift_duplicate_questions.source_id   may be empty: a file or Steward's own giving pages can raise a question too.
//   gift_duplicate_questions.door        'file' or 'stripe' when no giving source raised it; NULL means a source did.
//   gift_duplicate_questions.import_id   the file import that raised it, so undoing the import takes it away.
//   gifts.source_refunds                 what the provider has said was given back on this gift, and how much of it
//                                        Steward has recorded (server/connections/sourceRefunds.js). It stays when a
//                                        person undoes the refund, so the next check does not record it again.
async function run(pool) {
  await pool.query(`ALTER TABLE gift_duplicate_questions ALTER COLUMN source_id DROP NOT NULL`);
  await pool.query(`ALTER TABLE gift_duplicate_questions ADD COLUMN IF NOT EXISTS door TEXT`);
  await pool.query(`ALTER TABLE gift_duplicate_questions ADD COLUMN IF NOT EXISTS import_id TEXT`);
  await pool.query(`ALTER TABLE gifts ADD COLUMN IF NOT EXISTS source_refunds JSONB`);
}

module.exports = { run };
