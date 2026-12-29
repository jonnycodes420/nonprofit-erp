// server/outreach/firstSteps.js · FIX-166. NOBODY STAYS ON A JOURNEY WITHOUT ITS FIRST STEP.
//
// Starting somebody writes their journey, then its steps, then opens the first one. When something stopped in between (the
// database busy, a restart), they counted as started, so no later check gave them the step. The next check of the
// organization now does, through the one advance, which decides as it always has (a paused journey waits, one open Thread each).
//
// Only a start of the last two days, a minute old or more: one still being written is left alone, and nobody from long ago
// hears from a journey out of the blue. Somebody with an open Thread is waiting their turn, not stuck.
"use strict";
const { PAUSED } = require("../shared/journeyPaused");

function make({ query, advanceCultivationPlan }) {
  return async function firstSteps(orgId, today) {
    const stuck = await query(
      `SELECT DISTINCT p.donor_id FROM cultivation_plans p
         JOIN donors d ON d.id = p.donor_id AND d.org_id = p.org_id AND d.deleted_at IS NULL
        WHERE p.org_id = ? AND p.status = 'active' AND p.created_by = 'system:journey'
          AND p.created_at BETWEEN NOW() - INTERVAL '2 days' AND NOW() - INTERVAL '1 minute'
          AND EXISTS (SELECT 1 FROM cultivation_plan_steps s WHERE s.plan_id = p.id)
          AND NOT EXISTS (SELECT 1 FROM cultivation_plan_steps s WHERE s.plan_id = p.id AND s.status <> 'pending')
          AND NOT EXISTS (SELECT 1 FROM threads t WHERE t.org_id = p.org_id AND t.donor_id = p.donor_id AND t.closed_at IS NULL)
          AND NOT EXISTS (SELECT 1 FROM cultivation_templates t WHERE t.id = p.template_id AND ${PAUSED("t")})`, [orgId]);
    for (const { donor_id: id } of stuck) {
      await advanceCultivationPlan(orgId, id, { actorId: "system:journey", actorName: "Steward (journey)", today })
        .catch(e => console.error("[journey] first step:", e.message));
    }
    return stuck.length;
  };
}
module.exports = { make };
