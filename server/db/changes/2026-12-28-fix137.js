// server/db/changes/2026-12-28-fix137.js · FIX-137. A MERGE REMEMBERS THAT ONE OF THE TWO CAME FROM THE TRASH.
//
// "Bring them back and merge" brings somebody back inside the merge itself, so the merge's Undo has to put them back where
// they were: the day they were deleted, and the same Trash row. from_trash holds those two and nothing else about them:
//   { id, deletedAt, rows: [the ids of the Trash rows the merge closed] }
// NULL for every other merge, and for every merge before this build.
"use strict";

exports.run = async db => {
  await db.query(`ALTER TABLE donor_merges ADD COLUMN IF NOT EXISTS from_trash JSONB`);
};
