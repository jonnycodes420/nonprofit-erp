// Routes and jobs that exist only in a TEST_MODE process a suite started,
// each behind its own switch. Moved out of server.js (LOAD-1) unchanged.
"use strict";

// FIX-149 · work a job starts and doesn't wait for, for tests/fix149-background-work.test.js.
const nap = ms => new Promise(r => setTimeout(r, ms));
// It asks for a lock its own job holds: it has to wait for the job to be done, as anybody else does. Every way to take it.
async function leftAsksForTheLock(key) {
  const Q = require("../db/query");
  for (const [how, lock] of Object.entries({ wait: Q.withAdvisoryLock, try: Q.withTryAdvisoryLock, pinned: Q.withPinnedLock })) {
    let mine = false, beside = false, left;
    await lock(`${key}:${how}`, async () => {
      mine = true;
      left = lock(`${key}:${how}`, async () => { beside = beside || mine; });
      await nap(300);
      mine = false;
    });
    await left;
    if (beside) throw new Error(`${how}: left work ran beside the owner of its own lock`);
  }
}
// Its writes are still queued on the job's connection when the job lets that go, and the next owner's transaction is rolled back.
// Under a timed job's name, so its writes to tasks open and commit a transaction of their own on that connection.
async function leftWrites(D, tag) {
  const note = (name, slow = "") => [`INSERT INTO tick_log (id, name, started_at, ok) SELECT ?, ?, NOW(), true ${slow}`, [`${tag}_${Math.random().toString(36).slice(2)}`, name]];
  for (let i = 0; i < 10; i++) {
    let left;
    await require("../jobs/jobTick").tick("runJourneySweep", () => require("../db/query").withPinnedClient(async () => {
      left = [D.run("UPDATE tasks SET title = title WHERE id = (SELECT 'none' FROM pg_sleep(0.01))"), D.run(...note(`${tag}:kept`, "FROM pg_sleep(0.01)")),
        D.run("UPDATE tasks SET title = title WHERE id = (SELECT 'none' FROM pg_sleep(0.01))")];
    }));
    await D.withTransaction(async c => { await D.runTx(c, ...note(`${tag}:undone`)); await nap(60); throw new Error("undo"); }).catch(e => { if (e.message !== "undo") throw e; });
    await Promise.all(left);
  }
}

function plant(app, { testMode, requireAuth, wrap, query, run, newId }) {
  // The probe job scale1-queue drives: it records which process ran it and when,
  // and can be told to take a while or to fail. TEST_MODE only, and only in a
  // process that suite started (STEWARD_TEST_PROBE=1): the battery's shard server
  // shares the suite's database and runs lanes, and with this handler it raced
  // the suite's worker for the probes (FIX-58, red at 12:02 AM).
  if (testMode() && process.env.STEWARD_TEST_PROBE === "1") {
    require("../jobs/jobQueue").handle("testProbe", async (p, job) => {
      const t0 = new Date();
      if (p.sleepMs) await new Promise(r => setTimeout(r, p.sleepMs));
      // FIX-149 · `locks`: each inside the last, then a statement (one connection). `keep`: that many kept, then a
      // statement (two is past the rule, so tests/fix149-background-work.test.js can see the count speak up).
      const D = require("../../db");
      const inside = (names, fn) => names.length ? D.withAdvisoryLock(names[0], () => inside(names.slice(1), fn)) : fn();
      const keeping = (n, fn) => n ? D.withClient(() => keeping(n - 1, fn)) : fn();
      if (p.locks) await inside(p.locks, () => query("SELECT 1"));
      if (p.keep) await keeping(p.keep, () => query("SELECT 1"));
      if (p.leftLock) await leftAsksForTheLock(p.leftLock);
      if (p.leftWrites) await leftWrites(D, p.leftWrites);
      await run(`INSERT INTO tick_log (id, name, started_at, finished_at, ok, detail) VALUES (?,?,?,NOW(),?,?)`,
        [newId("tick"), "testProbe", t0.toISOString(), !p.fail,
         JSON.stringify({ key: job.key, org: job.org_id, pid: process.pid, attempt: job.attempts })]);
      if (p.fail) throw new Error("probe told to fail");
      if (p.failPoolFull) throw Object.assign(new Error("(EMAXCONNSESSION) max clients reached in session mode, pool_size: 15"), { code: "XX000" });
    });
  }

  // FIX-128 · every statement this process was refused for a missing column, so the smoke walk can say one came up while it walked.
  if (testMode()) app.get("/test/missing-columns", requireAuth, wrap(async (req, res) => res.json({ statements: require("../db/missingColumn").asked() })));

  // LOAD-1 · the planted slow route tests/load1-no-jam.test.js abandons: one
  // statement that sleeps `s` seconds (STEWARD_TEST_SLOW_SQL=1).
  if (testMode() && process.env.STEWARD_TEST_SLOW_SQL === "1") {
    app.get("/test/slow-sql", requireAuth, wrap(async (req, res) => {
      await query(`SELECT pg_sleep(?) AS slept`, [Math.min(120, Number(req.query.s) || 60)]);
      res.json({ ok: true });
    }));
    // POOL-2 · two requests sharing one set of places (as one tab's bundles do), where one
    // holds a connection and an advisory lock and asks for one more statement (a nested wait),
    // while the others' statements wait in Postgres for its lock. tests/load1-no-jam.test.js §4.
    const LIMITS = require("./requestLimits");
    const { withClient } = require("../../db");
    const share = (req) => LIMITS.sharePlaces(`test:${req.user.orgId}:${String(req.query.key || "k").slice(0, 40)}`);
    const lockOf = (req) => `pool2-test:${req.user.orgId}:${String(req.query.key || "k").slice(0, 40)}`;
    app.get("/test/shared-lock/hold", requireAuth, wrap(async (req, res) => {
      share(req);
      const t0 = Date.now();
      await withClient(async (c) => {
        await c.query(`SELECT pg_advisory_lock(hashtext($1))`, [lockOf(req)]);
        try {
          await new Promise(r => setTimeout(r, Math.min(2000, Number(req.query.ms) || 400)));
          await query(`SELECT 1 AS nested`);   // a statement asked while this connection is held
        } finally { await c.query(`SELECT pg_advisory_unlock(hashtext($1))`, [lockOf(req)]); }
      });
      res.json({ ok: true, ms: Date.now() - t0 });
    }));
    app.get("/test/shared-lock/wait", requireAuth, wrap(async (req, res) => {
      share(req);
      await query(`SELECT pg_advisory_lock(hashtext(?)) AS l, pg_advisory_unlock(hashtext(?)) AS u`, [lockOf(req), lockOf(req)]);
      res.json({ ok: true });
    }));
  }
}

module.exports = { plant };
