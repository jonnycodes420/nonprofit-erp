// server/db/changes/2026-12-28-fix160b.js · FIX-159. WHY A TAG IS ON SOMEBODY IN THE EMAIL TOOL.
//
// `for_mark`: Steward put it on because they are marked do not ask for money, and no group they are in carries the same words.
// That tag comes off when the mark does. One a group put there follows the group's rules, whatever it is called.
// Named after fix160 because it needs that file's table.
"use strict";
exports.run = async db => {
  await db.query("ALTER TABLE email_tool_tags ADD COLUMN IF NOT EXISTS for_mark BOOLEAN NOT NULL DEFAULT false");
};
