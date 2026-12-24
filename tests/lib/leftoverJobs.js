// tests/lib/leftoverJobs.js · CI-SPEED-2 item 5. A FINISHED SUITE LEAVES NO JOB RUNNING.
//
// What froze menu-deletes on a trial run (and, by the pattern, three suites on #915): a suite that boots its own server on
// the shard's database (access2-portfolio) can exit while a job of its server is mid-run. The row stays `running`
// until the reaper gives it back ten minutes later (server/jobs/jobQueue.js, STALE_MS), and until then every
// write in every later suite waited its whole thirty seconds for it (tests/lib/drainQueue.js).
//
// So when a suite ends (tests/lib/suiteLimit.js), a running row whose worker was a process of this machine that is
// gone is removed. The shard's own server is alive, so its jobs are never touched, and neither is a row a suite
// wrote under a worker name that was never a process here.
"use strict";
const os = require("os");

// "host:pid#claim" (jobQueue.js WORKER_ID) → is that process of this machine gone?
function workerGone(lockedBy, host = os.hostname()) {
  const m = String(lockedBy || "").match(/^(.*):(\d+)#\d+$/);
  if (!m || m[1] !== host) return false;
  try { process.kill(Number(m[2]), 0); return false; } catch (e) { return e.code === "ESRCH"; }
}

async function clearLeftoverJobs(url = process.env.DATABASE_URL) {
  if (!url || !/@?(localhost|127\.0\.0\.1)[:/]/.test(url)) return [];
  const { Client } = require("pg");
  const c = new Client({ connectionString: url, ssl: false, connectionTimeoutMillis: 3000, query_timeout: 3000 });
  c.on("error", () => {});
  try {
    await c.connect();
    const gone = (await c.query("SELECT id, name, locked_by FROM job_queue WHERE status = 'running'")).rows.filter(r => workerGone(r.locked_by));
    if (gone.length) await c.query("DELETE FROM job_queue WHERE status = 'running' AND (id, locked_by) IN (SELECT * FROM unnest($1::text[], $2::text[]))", [gone.map(r => r.id), gone.map(r => r.locked_by)]);
    return gone.map(r => r.name);
  } catch { return []; }   // no database, or none of its tables yet: nothing was left behind
  finally { c.end().catch(() => {}); }
}
module.exports = { clearLeftoverJobs, workerGone };
