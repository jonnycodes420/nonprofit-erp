// server/outreach/firstSteps.js · FIX-166. NOBODY STAYS ON A JOURNEY WITHOUT ITS FIRST STEP.
//
// Starting somebody writes their journey, then its steps, then opens the first one. When something stopped in between (the
// database busy, a restart), they counted as started, so no later check gave them the step. The next check of the
// organization now does, through the one advance, which decides as it always has (a paused journey waits, one open Thread each).
//
// Only a start of the last two days, a minute old or more: one still being written is left alone, and nobody from long ago
// hears from a journey out of the blue. Somebody with an open Thread is waiting their turn, not stuck.
"use strict";

function make({ query, advanceCultivationPlan }) {
  return async function firstSteps(orgId, today, { only = null } = {}) {
    const { journeys, STILL_HERE } = require("../core/ownDates");
    const ids = await journeys().neverOpened(query, orgId, require("../shared/journeyPaused").PAUSED("t"), only);
    if (!ids.length) return 0;
    const waiting = new Set((await query("SELECT donor_id FROM threads WHERE org_id=? AND donor_id = ANY(?::text[]) AND closed_at IS NULL", [orgId, ids])).map(r => r.donor_id));
    const stuck = ids.filter(id => !waiting.has(id));
    for (const id of stuck) {
      if (!(await query(`SELECT 1 AS here WHERE ${STILL_HERE}`, [id, orgId])).length) continue;   // in the Trash
      await advanceCultivationPlan(orgId, id, { actorId: "system:journey", actorName: "Steward (journey)", today })
        .catch(e => console.error("[journey] first step:", e.message));
    }
    return stuck.length;
  };
}
module.exports = { make };
