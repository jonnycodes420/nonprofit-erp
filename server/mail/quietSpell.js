// server/mail/quietSpell.js · FIX-261. WHICH QUIET SPELL A PERSON IS IN, FOR THE "GOES QUIET" AUTOMATION.
//
// One spell gives one task. A run is kept under `drift:<person>:<the day of their last gift>`, and a new gift starts a new spell.
// Before FIX-261 the day a refund was written was read as a gift, so a run already on file can name a LATER day than their last
// gift: it is the same spell, and keeps the name it has. Otherwise everybody with a refund would be given a second task on the
// day this went live. (A gift that is deleted or given back after the task was made reads the same way, for the same reason.)
"use strict";
const { query } = require("../db/query");

// (an answer from Drift) => the name its run is kept under.
async function quietSpells(orgId) {
  const rows = await query(
    `SELECT DISTINCT ON (donor_id) donor_id, dedup_key, RIGHT(dedup_key, 10) AS day FROM workflow_runs
      WHERE org_id=? AND trigger='donor_drifting' AND dedup_key ~ '^drift:.+:\\d{4}-\\d{2}-\\d{2}$'
      ORDER BY donor_id, RIGHT(dedup_key, 10) DESC, dedup_key`, [orgId]);
  const latest = new Map(rows.map(r => [r.donor_id, r]));
  return a => {
    const ran = latest.get(a.donorId);
    return ran && ran.day > String(a.lastGiftDate) ? ran.dedup_key : `drift:${a.donorId}:${a.lastGiftDate}`;
  };
}

module.exports = { quietSpells };
