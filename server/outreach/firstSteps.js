// server/outreach/firstSteps.js · FIX-166, FIX-258. NOBODY STAYS STUCK ON A JOURNEY A STOP LEFT HALF WAY.
//
// Starting somebody writes their journey, then its steps, then opens the first one. When something stopped in between (the
// database busy, a restart), they counted as started, so no later check gave them the step. The next check of the
// organization now does, through the one advance, which decides as it always has (a paused journey waits, one open Thread each).
//
// FIX-258: and somebody whose step was finished and whose journey never moved on: a Thread closed by a door that moves no journey
// (bulk Done, a logged call cut off half way), or a step that could not open because neither its email nor its draft could be
// written. What the check moves is recorded against the Thread that closed, so taking that close back takes this back too.
//
// Only a start, or a finish, of the last two days, a minute old or more: one still being written is left alone, and nobody from
// long ago hears from a journey out of the blue. Somebody with an open Thread is waiting their turn, not stuck.
"use strict";
const PE = require("../effects/planEffects");

const WHO = { id: "system:journey", name: "Steward (journey)" };
const here = async (query, orgId, donorId) => (await query(`SELECT 1 AS here WHERE ${require("../core/ownDates").STILL_HERE}`, [donorId, orgId])).length > 0;

// A journey whose step's Thread closed without it moves on. False for somebody in the Trash, who is left alone.
async function moveOn({ query, advanceCultivationPlan }, orgId, donorId, threadId, today) {
  return PE.oneSave(orgId, donorId, async () => {
    if (!(await here(query, orgId, donorId))) return false;
    await PE.advanceWithEffects(advanceCultivationPlan, { orgId, kind: "journey_check", id: threadId, donorId, who: WHO }, threadId, { actorId: WHO.id, actorName: WHO.name, today });
    return true;
  });
}

// The Threads closed in the last two days, and not in the last minute: a Done being saved now isn't a stop.
const shutLately = async (query, orgIds) => (await query(
  "SELECT id FROM threads WHERE org_id = ANY(?::text[]) AND closed_at BETWEEN NOW() - INTERVAL '2 days' AND NOW() - INTERVAL '1 minute'", [orgIds])).map(r => r.id);

function make({ query, advanceCultivationPlan }) {
  return async function firstSteps(orgId, today, { only = null } = {}) {
    const { journeys } = require("../core/ownDates"), paused = require("../shared/journeyPaused").PAUSED("t");
    const ids = await journeys().neverOpened(query, orgId, paused, only);
    const half = new Map(only ? [] : (await journeys().halfMoved(query, orgId, paused, await shutLately(query, [orgId]))).map(r => [r.donor_id, r.thread_id]));
    const all = [...new Set([...ids, ...half.keys()])];
    if (!all.length) return 0;
    const waiting = new Set((await query("SELECT donor_id FROM threads WHERE org_id=? AND donor_id = ANY(?::text[]) AND closed_at IS NULL", [orgId, all])).map(r => r.donor_id));
    const stuck = all.filter(id => !waiting.has(id));
    for (const id of stuck) {
      if (half.get(id)) { await moveOn({ query, advanceCultivationPlan }, orgId, id, half.get(id), today).catch(e => console.error("[journey] half moved:", e.message)); continue; }
      if (!(await here(query, orgId, id))) continue;   // in the Trash
      await advanceCultivationPlan(orgId, id, { actorId: WHO.id, actorName: WHO.name, today })
        .catch(e => console.error("[journey] first step:", e.message));
    }
    return stuck.length;
  };
}
module.exports = { make, moveOn, here, shutLately };
