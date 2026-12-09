// server/db/ddl/money3thanks.js · MONEY-3 item 6. A THANK-YOU'S TASK AND ITS DRAFT MOVE TOGETHER.
//
// Additive only. `pool` is the DDL session (schema.js ddlSession): a short lock_timeout and a retry.
//
//   thank_you_drafts.retired_reason   why a draft left the queue with its task (server/thanks/thankPair.js):
//                                     'thanked_elsewhere' (the task was done and the thank-you went another
//                                     way), 'not_needed' (done, no thank-you), 'deceased' (the person was
//                                     marked deceased). The draft is stamped skipped as well, which every
//                                     reader of thank_you_drafts already leaves out. Undo clears only its own.
//   deceased_marks.retired_draft_ids  the drafts a "Mark as deceased" retired, so "Undo: they're not
//                                     deceased" puts them back.
//   deceased_marks.before_auto_email  the person's Automatic emails before the mark set it to Never
//                                     ({ auto_email, auto_email_never }), so Undo puts it back.
// No row is written here.
"use strict";
async function run(pool) {
  await pool.query(`ALTER TABLE thank_you_drafts ADD COLUMN IF NOT EXISTS retired_reason TEXT`);
  await pool.query(`ALTER TABLE deceased_marks ADD COLUMN IF NOT EXISTS retired_draft_ids JSONB NOT NULL DEFAULT '[]'::jsonb`);
  await pool.query(`ALTER TABLE deceased_marks ADD COLUMN IF NOT EXISTS before_auto_email JSONB`);
}
module.exports = { run };
