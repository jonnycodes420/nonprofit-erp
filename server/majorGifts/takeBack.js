// server/majorGifts/takeBack.js · FIX-240. THE JOURNEYS ONE ACTION STARTED (server/core/takeBack.js).
//
// A plan says what started it (trigger_event, server/shared/journeyStart.js journeyEventKey): `group:<id>:<day>`, `event:<id>`,
// `stage:<to>:<day>`. With the person and the moments, that is the action's own journeys and nobody else's.
"use strict";
const { query } = require("../db/query");
const GIFTS = require("../core/giftStarts");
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
// FIX-272 · A draft that waited for a gift that went, a journey step's or a sequence's: put away, and back while nobody touched it.
const draftsAside = (query, orgId, { keys = [], enrollments = [], by }) => query(`UPDATE milestone_drafts SET status='archived', archived_at=NOW(), archived_by=?, archived_by_name='Steward (the gift was removed)'
  WHERE org_id=? AND status='pending_review' AND (milestone_key = ANY(?::text[]) OR sequence_enrollment_id = ANY(?::text[])) RETURNING id, milestone_key, sequence_enrollment_id`, [by, orgId, keys, enrollments]);
const draftsAgain = (run, orgId, ids, { keys = [], enrollments = [], by }) => run(`UPDATE milestone_drafts SET status='pending_review', archived_at=NULL, archived_by=NULL, archived_by_name=NULL
  WHERE org_id=? AND id = ANY(?::text[]) AND status='archived' AND archived_by=? AND (milestone_key = ANY(?::text[]) OR sequence_enrollment_id = ANY(?::text[]))`, [orgId, ids, by, keys, enrollments]);

// FIX-282 · THE UNDO OF A MERGE: the running journeys these gifts started on the kept person. `on`: whoever gave is on that journey already, or was.
async function mergedPlans(q, orgId, { keptId, mergedId, giftIds }) {
  const plans = await q(`SELECT p.id, EXISTS (SELECT 1 FROM cultivation_plans x WHERE x.org_id = p.org_id AND x.donor_id = ? AND COALESCE(x.template_id, '') = COALESCE(p.template_id, '')
        AND (x.status = 'active' OR x.trigger_event = p.trigger_event)) AS on_it
      FROM cultivation_plans p WHERE p.org_id = ? AND p.donor_id = ? AND p.status = 'active' AND (p.source_gift_id = ANY(?::text[]) OR p.trigger_event = ANY(?::text[])) ORDER BY p.id FOR UPDATE OF p`,
    [mergedId, orgId, keptId, giftIds, giftIds.map(id => `gift:${id}`)]);
  const steps = plans.length ? await q("SELECT id, plan_id, thread_id FROM cultivation_plan_steps WHERE org_id = ? AND plan_id = ANY(?::text[]) AND status = 'open' AND thread_id IS NOT NULL", [orgId, plans.map(p => p.id)]) : [];
  return { go: plans.filter(p => !p.on_it).map(p => p.id), end: plans.filter(p => p.on_it).map(p => p.id), steps };
}
const plansMove = (run, orgId, ids, donorId) => run("UPDATE cultivation_plans SET donor_id = ? WHERE org_id = ? AND id = ANY(?::text[])", [donorId, orgId, ids]);
async function plansEnd(run, orgId, ids) {
  await run("UPDATE cultivation_plan_steps SET status = 'skipped', closed_at = NOW(), skip_reason = 'Skipped, the merge was undone' WHERE org_id = ? AND plan_id = ANY(?::text[]) AND status IN ('open','pending')", [orgId, ids]);
  await run("UPDATE cultivation_plans SET status = 'abandoned', closed_at = NOW(), end_reason = 'stopped', replaced_reason = 'The merge was undone, and the person who gave was already on this journey.' WHERE org_id = ? AND id = ANY(?::text[])", [orgId, ids]);
}
const stepWaits = (run, orgId, stepId) => run("UPDATE cultivation_plan_steps SET status = 'pending', thread_id = NULL WHERE id = ? AND org_id = ?", [stepId, orgId]);

// NODE-36: a Top 100 place the merge set aside comes back at the rank it had,
// and the places from that rank down move one lower (the end of the list, if
// it is shorter now). Any reorder since the merge closes the list up to 1..N
// (server/majorGifts/top100.js writeOrder), so the old rank is usually someone
// else's, and the unique (list_id, rank) key, checked at COMMIT, failed the
// whole Undo and the household split with a 500 (3 Dec). The list's row is
// locked first, as every Top 100 write does.
async function placeBack(q, run, orgId, row) {
  if (!row || !row.list_id) return row;
  await q("SELECT id FROM portfolio_lists WHERE id=? AND org_id=? FOR UPDATE", [row.list_id, orgId]);
  const [{ n }] = await q("SELECT COUNT(*)::int AS n FROM portfolio_members WHERE org_id=? AND list_id=?", [orgId, row.list_id]);
  const rank = Math.min(Number(row.rank) || n + 1, n + 1);
  await run("UPDATE portfolio_members SET rank = rank + 1 WHERE org_id=? AND list_id=? AND rank >= ?", [orgId, row.list_id, rank]);
  return { ...row, rank };
}
// FIX-275: that place is given up again, and the list closes.
const placeGone = (run, orgId, row) => run("UPDATE portfolio_members SET rank = rank - 1 WHERE org_id=? AND list_id=? AND rank > ?", [orgId, row.list_id, row.rank]);

// FIX-272 · WHAT A GIFT STARTED, WHEN THE GIFT GOES AND COMES BACK (server/outreach/giftStarts.js stop, putBack).
// The active journeys these gifts started, held, and for which of them. One from before the gift was kept on it counts only for a first
// gift, when no other gift of theirs is left.
const holdStarted = (query, orgId, giftIds) => query(`SELECT p.id, p.donor_id, p.template_name,
     COALESCE(p.source_gift_id, CASE WHEN starts_with(p.trigger_event, 'gift:') THEN substr(p.trigger_event, 6) END, ${GIFTS.FIRST_OF("p")}) AS gift_id
    FROM cultivation_plans p WHERE p.org_id = ? AND p.status = 'active'
     AND (p.source_gift_id = ANY(?::text[]) OR p.trigger_event = ANY(?::text[]) OR (p.source_gift_id IS NULL AND p.trigger_key = 'first_gift' AND ${GIFTS.NO_OTHER("p")}))
   ORDER BY p.id FOR UPDATE OF p`, [giftIds, orgId, giftIds, giftIds.map(g => `gift:${g}`), giftIds, giftIds]);
const stepsLeft = (query, orgId, planIds) => query(`SELECT id, plan_id, thread_id, status, label FROM cultivation_plan_steps
  WHERE org_id = ? AND plan_id = ANY(?::text[]) AND status IN ('open','pending') ORDER BY plan_id, seq`, [orgId, planIds]);
const skipSteps = (run, orgId, ids, who, why) => run(`UPDATE cultivation_plan_steps SET status = 'skipped', closed_at = NOW(), closed_by = ?, closed_by_name = ?, skip_reason = ?
  WHERE org_id = ? AND id = ANY(?::text[])`, [...who, why, orgId, ids]);
const endForGift = (run, orgId, ids) => run("UPDATE cultivation_plans SET status = 'abandoned', closed_at = NOW(), end_reason = 'gift_deleted' WHERE org_id = ? AND id = ANY(?::text[])", [orgId, ids]);
// They go on, unless a journey they were put in again since goes on instead, or they are in another one and neither may run beside another.
const ALONE = (p, x) => `EXISTS (SELECT 1 FROM cultivation_templates a JOIN cultivation_templates b ON b.org_id = a.org_id AND b.id = ${x}.template_id AND b.exclusive
    WHERE a.org_id = ${p}.org_id AND a.id = ${p}.template_id AND a.exclusive)`;
const goOnForGift = async (query, orgId, ids) => (ids.length ? query(`UPDATE cultivation_plans p SET status = 'active', closed_at = NULL, end_reason = NULL
  WHERE p.org_id = ? AND p.id = ANY(?::text[]) AND p.end_reason = 'gift_deleted' AND p.status = 'abandoned'
    AND NOT EXISTS (SELECT 1 FROM cultivation_plans x WHERE x.org_id = p.org_id AND x.donor_id = p.donor_id AND x.id <> p.id AND (COALESCE(x.template_id, '') = COALESCE(p.template_id, '') OR ${ALONE("p", "x")})
                      AND (x.status = 'active' OR (x.id = ANY(?::text[]) AND x.end_reason = 'gift_deleted' AND (x.created_at, x.id) > (p.created_at, p.id)))) RETURNING p.id`, [orgId, ids, ids]) : []);
// Away since before that morning (server/outreach/dueWhileAway.js): `day` is the last one that went by, `at` when it ended.
const plansLate = (run, orgId, ids, day, at) => run("UPDATE cultivation_plans SET late_until = ? WHERE org_id = ? AND id = ANY(?::text[]) AND status = 'abandoned' AND end_reason = 'gift_deleted' AND closed_at < ?::timestamptz", [day, orgId, ids, at]);
const sendsLate = async (query, orgId, sends) => { const until = new Map((await query("SELECT id, late_until FROM cultivation_plans WHERE org_id = ? AND id = ANY(?::text[]) AND late_until IS NOT NULL", [orgId, [...new Set(sends.map(s => s.plan_id))]])).map(p => [p.id, p.late_until]));
  return new Set(sends.filter(s => until.has(s.plan_id) && String(s.send_on).slice(0, 10) <= until.get(s.plan_id)).map(s => s.id)); };
// Stopped on somebody who isn't whoever the gift is on now: a merge was undone while the gift was away. `on_it`: that person is on the journey already, or was.
const plansElsewhere = (query, orgId, ids) => query(`SELECT p.*, EXISTS (SELECT 1 FROM cultivation_plans x WHERE x.org_id = p.org_id AND x.donor_id = p."to" AND COALESCE(x.template_id, '') = COALESCE(p.template_id, '')
      AND (x.status = 'active' OR x.trigger_event = p.trigger_event)) AS on_it,
    ARRAY(SELECT c.id FROM cultivation_plan_steps c WHERE c.plan_id = p.id AND c.org_id = p.org_id) AS steps, ARRAY(SELECT c.thread_id FROM cultivation_plan_steps c WHERE c.plan_id = p.id AND c.org_id = p.org_id AND c.thread_id IS NOT NULL) AS threads
  FROM (SELECT w.id, w.org_id, w.template_id, w.trigger_event, ${GIFTS.GIVER("w", "COALESCE(w.source_gift_id, CASE WHEN starts_with(w.trigger_event, 'gift:') THEN substr(w.trigger_event, 6) END)")} AS "to"
    FROM cultivation_plans w WHERE w.org_id = ? AND w.id = ANY(?::text[]) AND w.status = 'abandoned' AND w.end_reason = 'gift_deleted' ORDER BY w.id FOR UPDATE OF w) p WHERE p."to" IS NOT NULL`, [orgId, ids]);
const draftsGone = (run, orgId, ids, { keys = [], enrollments = [], by }) => run("DELETE FROM milestone_drafts WHERE org_id = ? AND id = ANY(?::text[]) AND status = 'archived' AND archived_by = ? AND (milestone_key = ANY(?::text[]) OR sequence_enrollment_id = ANY(?::text[]))", [orgId, ids, by, keys, enrollments]);
// The ones that stayed stopped because they are in another journey now, and which.
const inAnother = async (query, orgId, ids) => (ids.length ? query(`SELECT p.template_name AS name, x.template_name AS other FROM cultivation_plans p
    JOIN cultivation_plans x ON x.org_id = p.org_id AND x.donor_id = p.donor_id AND x.id <> p.id AND x.status = 'active' AND x.template_id IS DISTINCT FROM p.template_id AND ${ALONE("p", "x")}
   WHERE p.org_id = ? AND p.id = ANY(?::text[]) AND p.status = 'abandoned' AND p.end_reason = 'gift_deleted' ORDER BY p.id`, [orgId, ids]) : []);
// The steps still skipped for this reason; `goes`: of a journey that goes on.
const stepsSkipped = async (query, orgId, ids, planIds, why) => (ids.length ? query("SELECT id, thread_id, plan_id = ANY(?::text[]) AS goes FROM cultivation_plan_steps WHERE org_id = ? AND id = ANY(?::text[]) AND skip_reason = ?", [planIds, orgId, ids, why]) : []);
const stepsAgain = (run, orgId, rows) => run(`UPDATE cultivation_plan_steps c SET status = x.status, thread_id = CASE WHEN x.waits THEN NULL ELSE c.thread_id END, closed_at = NULL, closed_by = NULL, closed_by_name = NULL, skip_reason = NULL
  FROM jsonb_to_recordset(?::jsonb) AS x(id text, status text, waits boolean) WHERE c.org_id = ? AND c.id = x.id`, [JSON.stringify(rows), orgId]);
// SQL. `draftSent`: a draft of sequence place `e` was sent by hand. `emptyPlan`: journey `p` stopped for its gift, and nothing came of it; `went` is
// the SQL that says an email of it went. `clearPlan`: that journey is removed (params in server/core/giftStarts.js).
const draftSent = e => `EXISTS (SELECT 1 FROM milestone_drafts d WHERE d.org_id = ${e}.org_id AND d.sequence_enrollment_id = ${e}.id AND d.status = 'sent')`;
const emptyPlan = went => `p.status = 'abandoned' AND p.end_reason = 'gift_deleted'
    AND NOT ${went}
    AND NOT EXISTS (SELECT 1 FROM cultivation_plan_steps c WHERE c.org_id = p.org_id AND c.plan_id = p.id
      AND (c.status = 'done' OR EXISTS (SELECT 1 FROM milestone_drafts d WHERE d.org_id = c.org_id AND d.milestone_key = 'journey-step:' || c.id AND d.status = 'sent')))`;
const clearPlan = went => `DELETE FROM cultivation_plans p WHERE p.org_id = ?::text AND p.donor_id = ?::text AND p.template_id = ?::text AND p.trigger_event = ?::text
    AND ?::text IS NOT NULL AND ${GIFTS.GIFT_HERE} AND ${emptyPlan(went)} RETURNING p.id`;

require("../core/takeBack").wire({ parts: { holdStarted, stepsLeft, skipSteps, endForGift, goOnForGift, plansLate, sendsLate, plansElsewhere, draftsGone, inAnother, stepsSkipped, stepsAgain, draftSent, emptyPlan, clearPlan,
  startedPlans, plansById, replacedInstead, inJourney, giftPlans, goesOnAgain, running, stepWent, datedPlans, draftsOff, draftsSent, draftsAside, draftsAgain,
  mergedPlans, plansMove, plansEnd, stepWaits, placeBack, placeGone } });
