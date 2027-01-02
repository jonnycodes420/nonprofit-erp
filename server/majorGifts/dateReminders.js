// server/majorGifts/dateReminders.js · FIX-116. THE ROWS OF A JOURNEY THAT STARTS
// FROM A DATE SHE KEEPS HERSELF: its template, the plans it started, their steps.
//
// Statements only. What they are for is server/outreach/fieldDates.js, which
// reaches them through Core (server/core/ownDates.js journeys()). Each takes the
// caller's own query or run, so a transaction stays one.
"use strict";
const MOVED = ":moved:";   // a plan whose date has since changed no longer holds it

const templateRow = async (query, orgId, id) => (await query("SELECT * FROM cultivation_templates WHERE id=? AND org_id=? AND archived_at IS NULL", [id, orgId]))[0] || null;
const running = (query, orgId) => query(`SELECT * FROM cultivation_templates WHERE org_id=? AND trigger_key='field_date'
                                            AND journey_enabled=true AND archived_at IS NULL ORDER BY priority DESC, id`, [orgId]);
// The journeys that start from a field, for the question Settings asks first.
const using = (query, orgId, fieldId) => query(
  `SELECT id, name, journey_enabled AS on FROM cultivation_templates
    WHERE org_id=? AND archived_at IS NULL AND trigger_key='field_date' AND trigger_filters->>'fieldId'=? ORDER BY name, id`, [orgId, String(fieldId)]);
const turnOff = (run, orgId, ids) => run("UPDATE cultivation_templates SET journey_enabled=false, updated_at=NOW() WHERE org_id=? AND id = ANY(?::text[])", [orgId, ids]);

// The organizations with a reminder running, on or paused: a paused one's date can still move.
const orgsRunning = async (query, orgIds) => (await query(
  `SELECT DISTINCT org_id FROM cultivation_plans WHERE status='active' AND field_date IS NOT NULL AND org_id = ANY(?::text[])`, [orgIds])).map(r => r.org_id);

// What each person already has from this journey, and whatever else is running for them.
const plansBeside = (query, orgId, templateId, only) => query(
  `SELECT p.donor_id, p.template_id, p.template_name, p.priority, p.status, p.applied_on, p.trigger_event, p.field_date, COALESCE(x.exclusive, false) AS exclusive
     FROM cultivation_plans p LEFT JOIN cultivation_templates x ON x.id=p.template_id AND x.org_id=p.org_id
    WHERE p.org_id=? AND (p.template_id=? OR p.status='active')${only ? " AND p.donor_id = ANY(?::text[])" : ""}`,
  [orgId, templateId || "", ...(only ? [only] : [])]);

// Every reminder still holding the date it was started for.
const holding = (query, orgId, donorId) => query(
  `SELECT id, donor_id, template_id, status, trigger_event, field_date FROM cultivation_plans
    WHERE org_id=? AND field_date IS NOT NULL AND (status='active' OR trigger_event NOT LIKE '%${MOVED}%')${donorId ? " AND donor_id=?" : ""}
    ORDER BY applied_on, id`, [orgId, ...(donorId ? [donorId] : [])]);
// Has this person already been started for this very date?
const heldFor = async (query, orgId, donorId, templateId, fieldId, day) => (await query(
  `SELECT 1 FROM cultivation_plans WHERE org_id=? AND donor_id=? AND template_id=? AND trigger_event NOT LIKE '%${MOVED}%'
      AND field_date->>'fieldId'=? AND field_date->>'date'=? LIMIT 1`, [orgId, donorId, templateId, fieldId, day])).length > 0;

const asItIs = async (query, orgId, planId) => (await query("SELECT status, trigger_event FROM cultivation_plans WHERE id=? AND org_id=?", [planId, orgId]))[0] || null;
const stepsOf = (query, orgId, planId) => query("SELECT id, seq, step_type, label, due_date, status, thread_id FROM cultivation_plan_steps WHERE org_id=? AND plan_id=? ORDER BY seq", [orgId, planId]);

// The date it held is free again: a visit moved to the 26th and back to the
// 12th still reminds somebody. The plan keeps what it was for in field_date.
// False when somebody else got here first.
const letGo = async (run, orgId, p) => (await run(
  `UPDATE cultivation_plans SET trigger_event = COALESCE(trigger_event, 'field_date:by-hand') || '${MOVED}' || id
          ${p.status === "active" ? ", status='abandoned', closed_at=NOW(), end_reason='date_changed'" : ""}
    WHERE id=? AND org_id=? AND status=? AND trigger_event IS NOT DISTINCT FROM ?::text`, [p.id, orgId, p.status, p.trigger_event])).changes > 0;
const sayWhy = (run, orgId, planId, line) => run("UPDATE cultivation_plans SET replaced_reason=? WHERE id=? AND org_id=?", [line, planId, orgId]);
const skipSteps = (run, orgId, stepIds, actor, why) => run(
  `UPDATE cultivation_plan_steps SET status='skipped', closed_at=NOW(), closed_by=?, closed_by_name=?, skip_reason=?, thread_id=NULL
    WHERE org_id=? AND id = ANY(?::text[])`, [actor.id, actor.name, why, orgId, stepIds]);
// A draft Steward wrote for a step that is no longer wanted.
const putDraftsAway = (run, orgId, stepIds, actor) => run(
  `UPDATE milestone_drafts SET status='archived', archived_at=NOW(), archived_by=?, archived_by_name=?
    WHERE org_id=? AND milestone_key = ANY(?::text[]) AND status='pending_review'`,
  [actor.id, actor.name, orgId, stepIds.map(id => `journey-step:${id}`)]);

// FIX-166: who was started in the last two days and never had a step opened, whatever started them (server/outreach/firstSteps.js
// says why, and why only then). `only`: these people, however lately they were started (FIX-237, an import's last step). `paused` is Outreach's own test of a template: a paused journey's people wait.
const neverOpened = async (query, orgId, paused, only = null) => (await query(
  `SELECT DISTINCT p.donor_id FROM cultivation_plans p
    WHERE p.org_id = ? AND p.status = 'active' AND p.created_by = 'system:journey'
      AND p.created_at BETWEEN NOW() - INTERVAL '2 days' AND NOW() - ${only ? "INTERVAL '0'" : "INTERVAL '1 minute'"}${only ? " AND p.donor_id = ANY(?::text[])" : ""}
      AND EXISTS (SELECT 1 FROM cultivation_plan_steps s WHERE s.plan_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM cultivation_plan_steps s WHERE s.plan_id = p.id AND s.status <> 'pending')
      AND NOT EXISTS (SELECT 1 FROM cultivation_templates t WHERE t.id = p.template_id AND ${paused})`, only ? [orgId, only] : [orgId])).map(r => r.donor_id);

// FIX-258: whose journey a stop left half moved, with the Thread that closed: the open step's own Thread was closed, or a step was
// finished, none is open and some still wait. The same two days and the same minute as above, and paused ones wait too. `shut` is
// Outreach's own list: the Threads closed in that time (firstSteps.js).
const HALF = `p.status = 'active' AND (
        (s.status = 'open' AND s.thread_id = ANY(?::text[]))
     OR (s.status IN ('done','skipped') AND s.closed_at BETWEEN NOW() - INTERVAL '2 days' AND NOW() - INTERVAL '1 minute'
         AND NOT EXISTS (SELECT 1 FROM cultivation_plan_steps o WHERE o.plan_id = p.id AND o.status = 'open')
         AND EXISTS (SELECT 1 FROM cultivation_plan_steps w WHERE w.plan_id = p.id AND w.status = 'pending')))`;
const halfMoved = (query, orgId, paused, shut) => query(
  `SELECT DISTINCT ON (p.donor_id) p.donor_id, s.thread_id FROM cultivation_plans p JOIN cultivation_plan_steps s ON s.plan_id = p.id
    WHERE p.org_id = ? AND ${HALF}
      AND NOT EXISTS (SELECT 1 FROM cultivation_templates t WHERE t.id = p.template_id AND ${paused})
    ORDER BY p.donor_id, (s.status = 'open') DESC, s.closed_at DESC NULLS LAST, s.id`, [orgId, shut]);
// The hourly check goes round organizations with something to look for. These have: somebody a stop left, whatever starts their journeys.
const orgsLeft = async (query, orgIds, shut) => (await query(
  `SELECT DISTINCT p.org_id FROM cultivation_plans p JOIN cultivation_plan_steps s ON s.plan_id = p.id
    WHERE p.org_id = ANY(?::text[]) AND (${HALF} OR (p.status = 'active' AND p.created_by = 'system:journey' AND p.created_at > NOW() - INTERVAL '2 days'
      AND NOT EXISTS (SELECT 1 FROM cultivation_plan_steps b WHERE b.plan_id = p.id AND b.status <> 'pending')))`, [orgIds, shut])).map(r => r.org_id);

const ROWS = { asItIs, halfMoved, orgsLeft, heldFor, holding, letGo, neverOpened, orgsRunning, plansBeside, putDraftsAway, running, sayWhy, skipSteps, stepsOf, templateRow, turnOff, using };
require("../core/ownDates").wire(ROWS);
module.exports = ROWS;
