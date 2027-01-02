// server/db/changes/2027-01-02-fix275.js · FIX-275. A MERGE REMEMBERS WHAT IT WROTE.
//
// kept_after: the kept person's record as the merge left it, so its Undo can tell what the merge put there from what somebody changed
// since. Empty for a merge from before this build (server/dataHealth/mergeUndoCopies.js works it out), and once the merge is undone.
"use strict";

exports.run = async db => {
  await db.query(`ALTER TABLE donor_merges ADD COLUMN IF NOT EXISTS kept_after JSONB`);
};
