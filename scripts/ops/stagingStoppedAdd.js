// scripts/ops/stagingStoppedAdd.js · FIX-206: an add to a journey that stopped partway, for the fleet to read and undo.
// staging-seed.js makes one on a rebuild, and `--stopped-add-only` makes one alone. Safe to repeat. A module, not a command: it writes
// only through the query and the API it is handed.
"use strict";

// Started the way a person starts it, with a follow-up step and no email. Then the add is put back to how a server that was cut off
// leaves one: more people on its list than it reached, and nothing working on it.
const STOPPED = "Practice follow-up";
async function stoppedAdd({ q, api, token, org }) {
  const REACHED = 5, id = `ct_${org}_stopped_add`;
  const there = await q(`SELECT id FROM journey_batches WHERE org_id = $1 AND template_id = $2 AND status = 'running' AND undone_at IS NULL AND undo_started_at IS NULL
      AND created_at > NOW() - INTERVAL '25 days'`, [org, id]);
  if (there.length) return { ok: true, made: 0, sentence: "an add to a journey that stopped partway is there." };
  await q(`INSERT INTO cultivation_templates (id,org_id,name,steps,trigger_key,journey_enabled,ever_enabled,created_by,created_by_name)
           VALUES ($1,$2,$3,$4::jsonb,'by_hand',true,true,'system:staging-seed','Staging seed') ON CONFLICT (id) DO NOTHING`,
    [id, org, STOPPED, JSON.stringify([{ type: "follow_up", label: "Say hello", offsetDays: 60 }])]);
  const people = (await q(`SELECT d.id FROM donors d WHERE d.org_id = $1 AND d.deleted_at IS NULL AND d.erased_at IS NULL AND d.deceased IS NOT TRUE
      AND NOT EXISTS (SELECT 1 FROM cultivation_plans p WHERE p.org_id = d.org_id AND p.donor_id = d.id AND p.status = 'active')
      ORDER BY d.created_at DESC, d.id LIMIT 12`, [org])).map(r => r.id);
  if (people.length <= REACHED) return { ok: false, made: 0, sentence: `only ${people.length} people are free for the stopped add, so it was not made.` };
  const r = await api("POST", `/journeys/${id}/batch`, token, { donorIds: people.slice(0, REACHED) });
  if (r.status !== 200 || r.body.started !== REACHED) return { ok: false, made: 0, sentence: `the stopped add was not made (${r.status}).` };
  // Its job, saved with it, would start the other people half a minute from now: one that was cut off for good has none.
  await q(`WITH gone AS (DELETE FROM job_queue WHERE org_id = $1 AND name = 'journeyBatch' AND payload->>'batchId' = $2)
    UPDATE journey_batches SET status = 'running', finished_at = NULL, donor_ids = $3::jsonb, asked = $4 WHERE org_id = $1 AND id = $2`, [org, r.body.batchId, JSON.stringify(people), people.length]);
  return { ok: true, made: 1, sentence: `an add to "${STOPPED}" stopped partway: ${REACHED} people started, ${people.length - REACHED} not reached.` };
}

module.exports = { stoppedAdd };
