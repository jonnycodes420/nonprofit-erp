// server/tasks/systemTasks.js · AUDIT-3. STEWARD CLOSES A TASK THE WAY A PERSON WOULD.
//
// The fleet watched two tasks leave Today with nothing to say why. One was a declined card's
// "Reach out?" task, which the unfinished-gift sweep voided in raw SQL: a voided task is in no
// view (not Today, not Overdue, not Done) and no search, and the sweep left no audit row.
//
// The rule: a job never makes a task a person can see disappear. It CLOSES it, here: done, with
// who closed it (the job, by name) and the reason in the job's words ("Closed by Steward: a gift
// came from them"), so it shows in Done with that line and can be reopened. Each close writes one
// audit row, by the job's actor, naming the task and its person, through the insert the request
// middleware uses. Opening needs no call here: the database records a task with a `system:`
// creator (server/db/ddl/builds/2026-12-14-audit3.js).
"use strict";
const { query } = require("../../db");
const JA = require("../jobs/jobAudit");

// Whose hand it is: the job running now (server/jobs/jobTick.js), else the actor passed.
function actorFor(actor) {
  const name = require("../jobs/jobTick").current();
  if (name) return JA.jobActor(name);
  return actor && actor.id ? actor : { id: "system:steward", name: "Steward" };
}

// Close open tasks for one org with one reason. Returns the rows closed.
async function closeTasks(orgId, ids, reason, actor = null, { outcome = null, said: whole = null } = {}) {
  const list = [...new Set((ids || []).filter(Boolean).map(String))];
  if (!orgId || !list.length) return [];
  const who = actorFor(actor);
  const said = whole || `Closed by ${who.name}: ${reason}`;   // FIX-273: `said` is the whole sentence, when the job's is a better one
  const rows = await query(
    `UPDATE tasks SET done = 1, completed_at = NOW(), completed_by_name = ?, closed_reason = ?, outcome = COALESCE(?, outcome), updated_at = NOW()
      WHERE org_id = ? AND id = ANY(?::text[]) AND COALESCE(done, 0) = 0 AND voided_at IS NULL
      RETURNING id, title, donor_id`, [who.name, said, outcome, orgId, list]);
  const M = require("../../middleware/auditTrail");
  for (const t of rows) {
    await M.insertAuditRow({
      orgId, actorId: who.id, actorName: who.name, actorKind: "system",
      action: "closed", entityType: "task", entityId: t.id, entityLabel: t.title,
      changes: { reason: said, ...(t.donor_id ? { record: { donor_id: t.donor_id, type: "task" } } : {}) },
      before: { done: 0 }, after: { done: 1, closed_reason: said },
      summary: said, recordCount: 1, method: null, path: who.id, status: null, ip: null,
    }).catch(e => console.error("[system-tasks] audit:", e.message));
  }
  return rows;
}

module.exports = { closeTasks, actorFor };
