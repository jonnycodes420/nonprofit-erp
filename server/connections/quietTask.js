// server/connections/quietTask.js · FIX-273 item 6. "GIVEBUTTER STOPPED WORKING" CLOSES WHEN IT WORKS AGAIN.
//
// sweepQuietConnections (server/boot/helpers-1.js) opens one office task for each time a connection breaks, goes quiet or
// sends what can't be read, and keeps its id in giving_sources.quiet_task_id. When that is over the task closes, with the
// reason on it. One somebody changed, or finished, stays as they left it.
"use strict";
const { query, run } = require("../../db");
const { closeTasks } = require("../tasks/systemTasks");

const kindOf = incident => String(incident || "").split(":")[0];   // broken | quiet | unreadable
const overWords = (incident, label) => (kindOf(incident) === "quiet" ? `Closed when gifts came through ${label} again.` : `Closed when ${label} could be read again.`);

// The task this connection's open incident made. One opened before the id was kept is found by what the sweep wrote:
// its own actor, this company's name in front, and the same minute the incident was stamped.
async function taskOf(s, label, actorId) {
  if (s.quiet_task_id) return s.quiet_task_id;
  if (!s.quiet_notified_at) return null;
  const rows = await query(
    `SELECT id FROM tasks WHERE org_id = ? AND created_by = ? AND type = 'admin' AND (starts_with(title, ?) OR starts_with(title, ?))
        AND created_at BETWEEN ?::timestamptz - INTERVAL '2 minutes' AND ?::timestamptz + INTERVAL '1 second'`,
    [s.org_id, actorId, `${label} `, `Steward can't read ${label}'s gifts`, s.quiet_notified_at, s.quiet_notified_at]);
  return rows.length === 1 ? rows[0].id : null;
}

async function closeQuietTask(s, { label, actor, words = null }) {
  const id = await taskOf(s, label, actor.id);
  if (!id) return 0;
  const [t] = await query("SELECT id FROM tasks WHERE id = ? AND org_id = ? AND updated_at IS NULL AND COALESCE(done, 0) = 0 AND voided_at IS NULL", [id, s.org_id]);
  return t ? (await closeTasks(s.org_id, [t.id], "", actor, { said: words || overWords(s.quiet_incident, label) })).length : 0;
}

// A whole check has just gone through. What it couldn't read, it can: the task closes now, and doesn't wait for the sweep.
const readAgain = async (s, by) => (kindOf(s.quiet_incident) === "broken" ? isOver(s, by) : null);
// The incident is over: its task closes, and the next one is an incident of its own, with its own email.
async function isOver(s, { label, actor }) {
  await closeQuietTask(s, { label, actor });
  await run("UPDATE giving_sources SET quiet_notified_at = NULL, quiet_incident = NULL, quiet_task_id = NULL, updated_at = NOW() WHERE id = ? AND org_id = ?", [s.id, s.org_id]);
}

module.exports = { closeQuietTask, isOver, readAgain, kindOf };
