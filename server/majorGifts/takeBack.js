// server/majorGifts/takeBack.js · FIX-240. THE JOURNEYS ONE ACTION STARTED (server/core/takeBack.js).
//
// A plan says what started it (trigger_event, server/shared/journeyStart.js journeyEventKey): `group:<id>:<day>`, `event:<id>`,
// `stage:<to>:<day>`. With the person and the moments, that is the action's own journeys and nobody else's.
"use strict";
const { query } = require("../db/query");
const PLAN = "id, donor_id, template_id, template_name, status, trigger_event, end_reason, created_at";

// keys: [{ key, or starts, from, to (null: whenever) }]
async function startedPlans(orgId, donorIds, keys) {
  if (!donorIds.length || !keys.length) return [];
  return query(`SELECT DISTINCT ${PLAN.split(", ").map(c => `p.${c}`).join(", ")} FROM cultivation_plans p
      JOIN jsonb_to_recordset(?::jsonb) AS k(key text, starts text, "from" timestamptz, "to" timestamptz)
        ON (p.trigger_event = k.key OR (k.starts IS NOT NULL AND starts_with(p.trigger_event, k.starts)))
       AND p.created_at >= k."from" AND (k."to" IS NULL OR p.created_at <= k."to")
     WHERE p.org_id=? AND p.donor_id = ANY(?::text[]) AND p.batch_id IS NULL`, [JSON.stringify(keys), orgId, donorIds]);
}
// `replaced`: another journey took its place, so it isn't running, and it would run again if that one were undone.
const plansById = (orgId, ids) => (ids.length ? query(`SELECT p.*, (p.status='abandoned' AND EXISTS (SELECT 1 FROM cultivation_plans x WHERE x.org_id=p.org_id AND x.replaced_plan_id=p.id)) AS replaced
    FROM cultivation_plans p WHERE p.org_id=? AND p.id = ANY(?::text[])`, [orgId, ids]) : []);
const inJourney = async (orgId, donorId, templateId) => (await query("SELECT 1 FROM cultivation_plans WHERE org_id=? AND donor_id=? AND template_id=? AND status='active' LIMIT 1", [orgId, donorId, templateId])).length > 0;
// Whatever replaced this one replaced the one before it instead, on the taker's own connection.
const replacedInstead = (run, orgId, planId, before) => run("UPDATE cultivation_plans SET replaced_plan_id=? WHERE org_id=? AND replaced_plan_id=?", [before || null, orgId, planId]);

// FIX-270 · THE JOURNEYS A GIFT STARTED (server/outreach/giftStarts.js), running, replaced or over.
const giftPlans = (query, orgId, giftIds) => query(`SELECT p.*, (p.status='abandoned' AND EXISTS (SELECT 1 FROM cultivation_plans x WHERE x.org_id=p.org_id AND x.replaced_plan_id=p.id)) AS replaced
    FROM cultivation_plans p WHERE p.org_id=? AND (p.source_gift_id = ANY(?::text[]) OR p.trigger_event = ANY(?::text[])) ORDER BY p.donor_id, p.created_at, p.id`, [orgId, giftIds, giftIds.map(g => `gift:${g}`)]);
// The older journeys that go on again when `plans` are taken out: takeOutPlans' own rule (server/outreach/journeys.js), read first.
// One from an add that was undone stays out, and the one it had replaced in turn is asked the same; one of `going` is passed over.
async function goesOnAgain(query, orgId, plans, going, undone) {
  const out = [];
  for (const p of plans) for (let id = p.replaced_plan_id, seen = new Set(); id && !seen.has(id);) {
    seen.add(id);
    const [r] = await query(`SELECT r.id, r.donor_id, r.status, r.replaced_plan_id, r.batch_id,
        EXISTS (SELECT 1 FROM cultivation_plans x WHERE x.org_id=r.org_id AND x.donor_id=r.donor_id AND COALESCE(x.template_id,'')=COALESCE(r.template_id,'') AND x.status='active' AND x.id <> ALL(?::text[])) AS again
      FROM cultivation_plans r WHERE r.id=? AND r.org_id=?`, [[...going], id, orgId]);
    if (!r) break;
    if (going.has(id) || (r.batch_id && await undone(query, orgId, r.batch_id))) { id = r.replaced_plan_id; continue; }
    if (r.status === "abandoned" && !r.again) out.push({ id, donorId: r.donor_id });
    break;
  }
  return out;
}
const running = async (query, orgId, ids) => (ids.length ? await query("SELECT id, donor_id FROM cultivation_plans WHERE org_id=? AND id = ANY(?::text[]) AND status='active'", [orgId, ids]) : []);
// Steps whose automatic email went, or may have: done (it answers the threads to close), so the journey is kept as one they were in. The sender marks its own the same
// way a moment later (server/outreach/autoSend.js), and finds it done.
async function stepWent(query, orgId, stepIds, by) {
  return (await query(`UPDATE cultivation_plan_steps SET status='done', closed_at=NOW(), closed_by=?, closed_by_name=?, done_note='Sent automatically.'
    WHERE org_id=? AND id = ANY(?::text[]) AND status='open' RETURNING thread_id`, [by.id, by.name, orgId, stepIds])).map(r => r.thread_id).filter(Boolean);
}
// The journeys a date in the file started, which name the import and no gift of it.
const datedPlans = async (query, orgId, importId, others) => (await query("SELECT COUNT(*)::int AS n FROM cultivation_plans WHERE org_id=? AND started_import_id=? AND status='active' AND id <> ALL(?::text[])", [orgId, importId, others]))[0].n;
// An email sequence's drafts, written while an organization's email was off: the ones waiting go, and who was sent one.
const draftsOff = (run, orgId, enrollmentIds) => run("DELETE FROM milestone_drafts WHERE org_id=? AND sequence_enrollment_id = ANY(?::text[]) AND status='pending_review'", [orgId, enrollmentIds]);
const draftsSent = async (query, orgId, enrollmentIds) => (await query("SELECT DISTINCT sequence_enrollment_id AS id FROM milestone_drafts WHERE org_id=? AND sequence_enrollment_id = ANY(?::text[]) AND status='sent'", [orgId, enrollmentIds])).map(r => r.id);

require("../core/takeBack").wire({ parts: { startedPlans, plansById, replacedInstead, inJourney, giftPlans, goesOnAgain, running, stepWent, datedPlans, draftsOff, draftsSent } });
