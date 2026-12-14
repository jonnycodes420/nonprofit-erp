// server/jobs/jobTick.js · AUDIT-3. EVERY PERIODIC JOB PASSES ONE SEAM.
//
// FIX-11 put the rule in `recordTick` (server/boot/helpers-3.js): a job is
// declared in jobAudit.js as one that WRITES or one that only READS, a job in
// neither list refuses to run, and a writing job leaves one audit row per org
// it changed. But `recordTick` was something a job had to remember to call.
// The fleet (13 to 14 Dec) watched two tasks leave Today with "no actor, job,
// or entry that explains it": `giftStartSteps` was registered straight on the
// queue (jobQueue.define), never passed recordTick, and voided a task in raw
// SQL. Twenty-two periodic jobs were registered the same way.
//
// So the seam moved under the queue: jobQueue.define wraps every periodic job
// in `tick`, and recordTick is now this function with the boot's readiness
// wait in front of it. A job that still calls recordTick by hand inside its
// own tick is the same run (AsyncLocalStorage), so nothing is logged twice.
//
// `current()` is the job running now, so a writer deep inside it (the task
// closer, server/tasks/systemTasks.js) can stamp the job by name without
// every call site passing it down.
"use strict";
const { AsyncLocalStorage } = require("async_hooks");
const JA = require("./jobAudit");

const als = new AsyncLocalStorage();
let alert = null;   // opsAlert, handed over at boot (helpers-3); absent in a bare require

function setAlert(fn) { alert = typeof fn === "function" ? fn : null; }
function current() { const s = als.getStore(); return s ? s.name : null; }
// AUDIT-3: orgs whose tasks the running job changed, noted by server/db/jobActor.js from the task trigger.
function noteOrgs(ids) { const s = als.getStore(); if (s) for (const id of ids) s.orgs.add(id); }

async function tick(name, fn) {
  // The same job already inside its own tick (a hand call to recordTick in a
  // job jobQueue.define already wrapped): one run, one row.
  if (current() === name) return fn();
  const kind = JA.jobKind(name);
  if (!kind) {
    const msg = `Background job "${name}" is not classified in jobAudit.js. `
      + `Add it to JOB_WRITES (and return its orgs) or to JOB_READS_ONLY with the reason.`;
    console.error("[tick] REFUSED:", msg);
    throw new Error(msg);
  }
  const { run } = require("../../db");
  const { newId } = require("../shared/newId");
  const id = newId("tick");
  await run(`INSERT INTO tick_log (id,name) VALUES (?,?)`, [id, name]).catch(() => {});
  try {
    const store = { name, orgs: new Set() };
    const raw = await als.run(store, () => fn());
    const r = JA.normalizeJobResult(raw);
    await run(`UPDATE tick_log SET finished_at=NOW(), ok=TRUE, detail=? WHERE id=?`,
      [r.detail ? r.detail.slice(0, 300) : null, id]).catch(() => {});
    // ONE ROW PER ORG THE JOB CHANGED, through the insert the request
    // middleware uses, so a job's row and a person's row read alike.
    // A job that returns no org list (25 of them, docs/decisions/agent-and-ai.md) still leaves its row in
    // every org whose tasks it changed: the task trigger noted them as it wrote.
    const orgs = [...new Set([...r.orgs, ...store.orgs])];
    if (kind === "writes" && orgs.length) {
      const M = require("../../middleware/auditTrail");
      const who = JA.jobActor(name);
      for (const orgId of orgs.slice(0, 2000)) {
        await M.insertAuditRow({
          orgId, actorId: who.id, actorName: who.name, actorKind: "system",
          action: "ran", entityType: "background job", entityId: name,
          entityLabel: String(JA.JOB_WRITES[name] || name).replace(/^[A-Z0-9]+(?:-[A-Z0-9]+)*:\s*/, ""),   // a customer reads this: no brief names
          changes: (r.countsByOrg && r.countsByOrg[orgId]) || r.counts || {}, before: null, after: null,
          summary: (r.summaryByOrg && r.summaryByOrg[orgId]) || r.summary || r.detail || null, recordCount: null,
          method: null, path: `job:${name}`, status: null, ip: null,
        }).catch(e => console.error(`[tick] ${name}: audit row for ${orgId}:`, e.message));
      }
    }
    return raw;
  } catch (e) {
    await run(`UPDATE tick_log SET finished_at=NOW(), ok=FALSE, error=? WHERE id=?`,
      [String(e && e.message || e).slice(0, 400), id]).catch(() => {});
    // A TICK FAILURE IS AN ALERT, not just a row.
    if (alert) alert("tick_failed", `Background job "${name}" failed`,
      `${name} threw: ${String(e && e.message || e).slice(0, 400)}`).catch(() => {});
    throw e;
  }
}

module.exports = { tick, current, noteOrgs, setAlert };
