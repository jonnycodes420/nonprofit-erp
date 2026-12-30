// server/db/changes/2026-12-29-fix279.js · FIX-279 item 3. WHICH RULE A DRAFT'S WORDS WERE SAVED UNDER.
//
// 1 = the figures in it are keys, put there by whoever wrote them (shared/numbers/draftRender.js WORDS_RULE), so it is only ever
// filled. Null = saved before this, or by an older build: read by the rules for those. No default, on purpose: an older build
// running on this database would mark its own drafts as sure, and they aren't.
exports.run = async db => {
  await db.query(`ALTER TABLE milestone_drafts ADD COLUMN IF NOT EXISTS words_rule SMALLINT`);
  await db.query(`ALTER TABLE agent_drafts ADD COLUMN IF NOT EXISTS words_rule SMALLINT`);
  await db.query(`ALTER TABLE note_reminders ADD COLUMN IF NOT EXISTS words_rule SMALLINT`);
};
