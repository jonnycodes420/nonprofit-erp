// server/db/jobActor.js · AUDIT-3. A STATEMENT A BACKGROUND JOB SENDS CARRIES THE JOB.
//
// The database writes the audit row for a task a job changes (trg_task_system_audit,
// server/db/ddl/builds/2026-12-14-audit3.js), because a job reaches tasks through some forty
// statements, most of them closing a Thread step that a trigger then mirrors onto its task. The
// trigger can name the job only if the statement tells it. So inside a job (server/jobs/jobTick.js
// `current()`), a statement that writes tasks, threads or grant deadlines runs in a transaction of its
// own with `steward.actor` / `steward.actor_name` set LOCAL to it. Both end with the transaction, so
// the connection goes back to the pool exactly as it came. A person's request never sets them.
"use strict";
const { pool, LIMITS } = require("./pool");
const SCOPE = require("./orgScope");   // FIX-99

const TOUCHES_TASKS = /\b(?:UPDATE|DELETE\s+FROM|INSERT\s+INTO)\s+"?(?:tasks|threads|grant_milestones)"?\b/i;

// The job running now, if this statement is one a task audit row needs; else null.
function actorFor(text) {
  if (!TOUCHES_TASKS.test(text)) return null;
  const name = require("../jobs/jobTick").current();
  return name ? require("../jobs/jobAudit").jobActor(name) : null;
}
const SET = "SELECT set_config('steward.actor', $1, true), set_config('steward.actor_name', $2, true)";   // inside a held transaction

// One statement on its own connection, as the job: three round trips (begin and stamp; the statement;
// read the orgs back and commit). The job's id and name come from jobAudit.js, never from input, and
// are quoted as literals so the stamp rides with BEGIN.
const lit = v => "'" + String(v).replace(/'/g, "''") + "'";
async function onceAs(who, text, params) {
  text = SCOPE.carry(text);   // FIX-99
  const client = await LIMITS.checkout(pool);
  try { return await oneAs(client, who, text, params); } finally { LIMITS.release(client); }
}
// FIX-149: the same on a connection the job keeps with no transaction open (withPinnedClient), where a LOCAL setting would
// be gone before the statement ran. One turn: nothing else runs between BEGIN and COMMIT.
const onPinnedAs = (pinned, who, text, params) => pinned.turn(client => oneAs(client, who, text, params));
async function oneAs(client, who, text, params) {
  try {
    await client.query(`BEGIN; SELECT set_config('steward.actor', ${lit(who.id)}, true), set_config('steward.actor_name', ${lit(who.name)}, true)`);
    const r = await client.query(text, params);
    const end = await client.query("SELECT current_setting('steward.touched', true) AS t; COMMIT");
    const t = end && end[0] && end[0].rows[0] && end[0].rows[0].t;
    if (t) require("../jobs/jobTick").noteOrgs(t.split(",").filter(Boolean));
    return r;
  } catch (e) { await client.query("ROLLBACK").catch(() => {}); throw LIMITS.translate(e); }
}
// Inside a transaction the job already holds: set for the rest of it (it is the job's own).
async function stampTx(tx, who) { await tx.query(SET, [who.id, who.name]); }
// The orgs whose tasks the statement changed (the trigger lists them), handed to the job's run so a job
// that returns no org list still leaves its "ran" row in each org it changed.
async function noteTouched(client) {
  const r = await client.query("SELECT current_setting('steward.touched', true) AS t").catch(() => null);
  const t = r && r.rows[0] && r.rows[0].t;
  if (t) require("../jobs/jobTick").noteOrgs(t.split(",").filter(Boolean));
}
// After a statement in a job's own transaction (stampTx paths).
async function afterTx(tx) { await noteTouched(tx); }

module.exports = { actorFor, onceAs, onPinnedAs, stampTx, afterTx, TOUCHES_TASKS };
