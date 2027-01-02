// jobQueue.js — SCALE-1. THE BACKGROUND WORK RUNS FROM ONE QUEUE IN POSTGRES.
//
// Before SCALE-1 every background job was a setInterval inside the web
// process, so a second web replica would have run every job twice, and one
// slow mailbox held up the whole five-minute pass. Now:
//
//   job_schedule  one row per periodic job: when it is next due. A process
//                 enqueues a due job by moving next_run_at forward in ONE
//                 UPDATE, so however many processes run the scheduler, each
//                 due run is enqueued once.
//   job_queue     one row per run of a job. A worker claims a row with
//                 FOR UPDATE SKIP LOCKED, so two workers never take the same
//                 row, and never takes a row whose key is already running, so
//                 the same job never runs twice at once for the same org.
//
// Why a table and not pg-boss: the jobs already live in this codebase's own
// tables and audit seam (recordTick), the schema belongs in initSchema with
// every other table, and the whole mechanism is two statements. pg-boss would
// bring its own schema, its own migrations and its own maintenance loop for
// the same two statements.
//
// Who runs what, from STEWARD_PROCESS:
//   unset   the single process does everything, exactly as before SCALE-1
//   web     serves requests, enqueues, runs no jobs
//   worker  runs the scheduler and the jobs (and still answers /health)
//
// A job that throws is tried again after a backoff, five times in all, and
// then stops as `dead`: it is listed on the Admin console with its org and its
// error, and can be retried from there.
//
// DEPLOY-1 · NOTHING WAITS FOREVER. Prod's /health showed 9 jobs waiting and 8
// running, the oldest waiting 15 days. A row goes back to waiting when it fails
// or its worker dies, and the unique index `job_queue_one_waiting` allows one
// waiting row per key: when the same key had been enqueued again meanwhile,
// that UPDATE broke the index. finish() lost its write (the row stayed running
// with nobody beating it), and reapStale() was ONE statement over every stale
// row, so one such row failed the whole statement on every pass, silently. No
// running row was ever given back again, and each held its key's waiting row
// behind it. Now a row with a waiting twin is closed into it (the twin is the
// same run), every stale row is given back on its own, a running row whose
// lease is past its timeout is given back too, a waiting row no process can
// run is stopped with its reason, and a claim looks past any number of busy
// orgs and keys. On SIGTERM a worker stops claiming and hands back what it
// still holds (stop()).
const os = require("os");
const { query, run, uuid, isPoolFull, POOL_MAX } = require("../../db");
const HOLD = require("../perf/holders");   // SCALE-4: each job's connections are put down to it (the Capacity card)
const CARRY = require("./carryOver");
const ORG_SCOPE = require("../db/orgScope");   // FIX-99
const RULE = require("./connectionRule");   // FIX-149: one connection kept, one more asked for, never a third

const MAX_ATTEMPTS = 5;
// FIX-80 · WHO GOES FIRST. Lower runs first. A person's work (a gift typed, a click) is PERSON; what
// follows an import, a sync, an undo or a backfill is BULK (server/shared/outbox.js bulkOf). The
// Insights rebuild is never behind either; the order is over every org, so the rebuilds take turns
// (FIX-303, `turns` below) and one org's never goes ahead of everybody else's work for long. One somebody waits
// for (an erasure, a button, the morning email) is NOW: first of all, and outside the turns. Periodic jobs keep DEFAULT.
const PRIORITY = Object.freeze({ NOW: 0, INSIGHTS: 1, UNDO: 2, PERSON: 3, DEFAULT: 5, BULK: 7 });
const ORG_CAP = () => Math.max(1, Number(process.env.JOB_ORG_CAP) || 2);
// FIX-149 · ONE JOB FEWER THAN THE CONNECTIONS, whatever WORKER_CONCURRENCY says. A job may keep one connection and ask
// for one more (connectionRule.js), so with a job for every connection each could keep one and wait for good: 6 jobs on
// 5 connections froze on full rescorings alone.
const ASKED = () => Math.max(1, Number(process.env.WORKER_CONCURRENCY) || 4);
const CONCURRENCY = () => Math.max(1, Math.min(ASKED(), POOL_MAX - 1));
const POLL_MS = () => Math.max(50, Number(process.env.JOB_POLL_MS) || 1000);
// SCALE-5: an empty queue is asked less and less often, up to this (twice
// JOB_POLL_MS: 2 s in prod), so a
// row another process enqueues waits at most this long; one this process
// enqueues wakes the lanes at once.
const POLL_MAX_MS = () => Math.max(POLL_MS(), Number(process.env.JOB_POLL_MAX_MS) || 2 * POLL_MS());
// A running row whose worker has not touched it in this long is taken to have
// died with its process, and goes back to waiting (it counts as a try).
const STALE_MS = () => Math.max(1000, Number(process.env.JOB_STALE_MS) || 10 * 60 * 1000);
// DEPLOY-1: a run's lease. A handler still going after this long (default an
// hour; handle(name, fn, { timeoutMs }) for one that needs more) counts as a
// failed try, so a run that hangs with its heartbeat still beating cannot hold
// its key for ever.
const TIMEOUT_MS = () => Math.max(1000, Number(process.env.JOB_TIMEOUT_MS) || 60 * 60 * 1000);
// A waiting row whose name no running worker handles is stopped after this
// long. Not at once: during a deploy the old worker is still claiming, and a
// job type only the new code knows is not the old one's to stop.
const NO_HANDLER_MS = () => Math.max(0, Number(process.env.JOB_NO_HANDLER_MS ?? 15 * 60 * 1000));
const CLAIM_TRIES = 200;
// How often a process that runs jobs gives back stale rows and stops
// unrunnable ones (a minute; a test sets it shorter without shortening STALE_MS).
const REAP_MS = () => Math.max(100, Number(process.env.JOB_REAP_MS) || Math.min(60000, STALE_MS()));
const WORKER_ID = `${os.hostname()}:${process.pid}`;
let claimSeq = 0;
// SCALE-5 state, declared before every reader (the TDZ rule): the scheduler's
// written rows, the prune clock, the idle poller and the wake listener.
const ensured = new Set();
let ensuredAt = 0, prunedAt = 0;
let idleMs = 0, poller = false, wake = null;
const idleStats = { emptyPolls: 0, timedPolls: 0 };

const schedules = new Map();   // name -> { everyMs, firstMs, run }
const handlers = new Map();    // name -> async (payload, job) => result
const timeouts = new Map();    // name -> ms, for a handler that needs a longer lease
const timeoutOf = (name) => timeouts.get(name) || TIMEOUT_MS();
// SCALE-4 · A LONG JOB NEVER HOLDS THE LANE THE SHORT ONES NEED. A job type is
// long when it says so (define/handle `long: true`) or when one of its runs in
// this process took LONG_MS or more. At most CONCURRENCY - SHORT_LANES lanes
// run long jobs at once; the rest only claim short ones, so the work that
// follows a gift or a change never waits behind a whole-org pass.
const LONG_MS = () => Math.max(1000, Number(process.env.JOB_LONG_MS) || 30 * 1000);
const SHORT_LANES = () => Math.max(1, Number(process.env.JOB_SHORT_LANES) || 1);
const longNames = new Set();     // declared long
const seenLong = new Set();      // measured long in this process
const isLong = (name) => longNames.has(name) || seenLong.has(name);
let longRunning = 0;
// FIX-303 · A JOB THAT READS A WHOLE ORGANIZATION TAKES TURNS WITH THE OTHERS. Each org's Insights waited twice its own
// last build, and nothing limited the orgs together: three busy ones filled the worker, and what follows a gift waited
// behind them. A job type handled with `turns: true` runs one at a time in this process, over every org, and when one ends
// the next waits as long as that one took (REST_MAX at most, so a run that hung never stops the rest for long). The
// oldest due goes first (claimNow's order), so no org is passed over. One at PRIORITY.NOW has somebody waiting for it: it
// is outside the turns both ways. It is never held, and it takes none, so an org whose buttons are always pressed never keeps
// the others from starting. The price is one ordinary build beside it.
const turnNames = new Set();
const turn = { running: 0, restUntil: 0 };   // elapsed time (performance.now), not the date
const REST_MAX = 60 * 1000;
const turnHeld = () => turn.running > 0 || performance.now() < turn.restUntil;
function takeTurn(job) { if (turnNames.has(job.name) && job.priority > PRIORITY.NOW) { job.__turn = performance.now(); turn.running++; } }
// Given back however the run ended: done, failed, past its lease, or handed back unrun.
function endTurn(job, { ran = true } = {}) {
  if (job.__turn == null) return;
  const took = performance.now() - job.__turn;
  job.__turn = null; turn.running--;
  const rest = ran ? Math.min(REST_MAX, took) : 0;
  turn.restUntil = Math.max(turn.restUntil, performance.now() + rest);
  pokeAt(Math.max(0, turn.restUntil - performance.now()));   // the next one starts then, not at the next poll
}

// JOBS-1: WORKER=off on the web service says the same as STEWARD_PROCESS=web
// (the worker service runs `node worker.js`).
function role() {
  const r = String(process.env.STEWARD_PROCESS || "").trim().toLowerCase();
  if (r === "web" || r === "worker") return r;
  return String(process.env.WORKER || "").trim().toLowerCase() === "off" ? "web" : "both";
}
const runsJobs = () => role() !== "web";

// A periodic job. `run` is what the old setInterval called.
// `perBoot`: the job keeps its answer in this process's memory (the /health
// guards), so it runs IN THIS PROCESS, `firstMs` after it starts and every
// `everyMs` after that, on its own timer, whatever STEWARD_PROCESS says. It
// never goes through the queue: a queued run goes to whichever process claims
// it, and its answer then sits in that process's memory, not the one answering
// /health (the draining old container, a worker, or nobody for minutes behind a
// deploy's backlog; with STEWARD_PROCESS=web, nobody ever). FIX-47 moved the
// queued slot to each boot; GUARDS-1 takes it off the queue. Each web replica
// then makes its own read-only calls, which is the price of a true answer.
function define(name, { everyMs, firstMs = null, perBoot = false, run: raw, long = false, timeoutMs = null }) {
  // AUDIT-3: every periodic job passes the one seam (tick_log, its class in
  // jobAudit.js, one audit row per org it changed). Registering a job is
  // enough; it no longer has to remember recordTick.
  const fn = () => require("./jobTick").tick(name, raw);
  schedules.set(name, { everyMs, firstMs: firstMs == null ? everyMs : firstMs, perBoot, local: false, run: fn });
  ensured.delete(name);   // SCALE-5: its schedule row is written on the next pass
  if (long) longNames.add(name);   // SCALE-4
  if (timeoutMs) timeouts.set(name, timeoutMs);
  // A per-boot run a previous deploy queued still has a handler, so it drains
  // once (read-only) instead of waiting forever.
  handlers.set(name, () => fn());
}
// Start every per-boot job's own timer in this process (once each). A run that
// is still going when the next is due is skipped, never doubled.
function startLocal() {
  for (const [name, s] of schedules) {
    if (!s.perBoot || s.local) continue;
    s.local = true;
    let busyNow = false;
    const go = async () => {
      if (busyNow) return;
      busyNow = true;
      try { await HOLD.as(`tick ${name}`, () => s.run()); } catch (e) { console.error(`[jobs] ${name}:`, e.message); } finally { busyNow = false; }
    };
    const t = setTimeout(() => { go(); const i = setInterval(go, s.everyMs); if (i.unref) i.unref(); }, s.firstMs);
    if (t.unref) t.unref();
  }
}
// A job that is only ever enqueued (one org's sync, an import's recent gifts).
// `turns`: it reads a whole organization, so one runs at a time over all of them (FIX-303, above).
function handle(name, fn, { timeoutMs = null, long = false, turns = false } = {}) {
  handlers.set(name, fn);
  if (turns) turnNames.add(name);
  if (long) longNames.add(name);   // SCALE-4
  if (timeoutMs) timeouts.set(name, timeoutMs);
}

// Enqueue one run. At most one WAITING row per key: a second enqueue while one
// waits is the same run, so it is dropped. One already RUNNING does not stop a
// new waiting row, which is how "more work arrived while it ran" is not lost.
// FIX-80 `forward`: when a run is already waiting for the key, it is brought forward to this one's time and
// priority (never pushed back), for a caller who needs it now (an erasure's Insights rebuild, a button).
async function enqueue({ name, orgId = null, key = null, payload = null, runAfterMs = 0, round = null, priority = 5, forward = false }) {
  const id = "job_" + uuid().replace(/-/g, "").slice(0, 20);
  const k = key || (orgId ? `${name}:${orgId}` : name);
  const rows = await query(
    `INSERT INTO job_queue (id, name, org_id, key, payload, status, priority, run_after, round, created_by, created_by_name)
     VALUES (?,?,?,?,?::jsonb,'waiting',?, NOW() + (?::int * INTERVAL '1 millisecond'),?,?,?)
     ON CONFLICT (key) WHERE status = 'waiting' DO NOTHING RETURNING id`,
    [id, name, orgId, k, payload == null ? null : JSON.stringify(payload), priority, Math.max(0, runAfterMs | 0), round,
     "system:job-queue", "Steward (background work)"]);
  if (rows.length && runsJobs()) { if (runAfterMs > 0) pokeAt(runAfterMs); else pokeOne(); }
  if (!rows.length && forward) {
    await query(`UPDATE job_queue SET run_after = LEAST(run_after, NOW() + (?::int * INTERVAL '1 millisecond')), priority = LEAST(priority, ?)
                  WHERE key = ? AND status = 'waiting'`, [Math.max(0, runAfterMs | 0), priority, k]);
    if (runsJobs()) pokeOne();
  }
  return rows.length ? rows[0].id : null;
}

// FIX-80: how long the oldest run of `name` below priority `below` has been waiting or running, in ms (0: none).
// The public /status page reads it for thank-you drafts held up behind other work. Reads only.
async function oldestWaitingMs(name, { below = PRIORITY.BULK } = {}) {
  const [r] = await query(`SELECT (EXTRACT(EPOCH FROM NOW() - MIN(created_at)) * 1000)::bigint AS ms FROM job_queue
                            WHERE name = ? AND status IN ('waiting','running') AND priority < ?`, [name, below]);
  return r && r.ms != null ? Number(r.ms) : 0;
}

// Claim the next runnable row: one this process has a handler for (a process
// on older code never takes a job it cannot run), due, its key not already
// running, and its org under the per-org cap. Each claim gets its own lease
// token in locked_by, so a run given back and claimed again by the same
// process is not finished by the first, late one.
//
// SCALE-5 · ONE STATEMENT. The claim was a transaction of three statements when
// the queue was empty and eight when it was not (BEGIN, the pick, an advisory
// lock and a check for the key, another for the org, the cap count, the
// update, COMMIT), four lanes a second: a quarter of prod's connection time.
// Now the pick, the key rule, the per-org cap and the update are one UPDATE
// with FOR UPDATE SKIP LOCKED. Claims in this process go one at a time
// (claimLock), so lanes never race each other for an org's last place (the
// race scale1-queue §4 found). Two processes can still meet at the same
// instant on one org's cap; the cost is one extra run at once for that org,
// never a key run twice (one waiting row per key, and its row lock).
let claimLock = Promise.resolve();
function claim(opts = {}) {
  const next = claimLock.then(() => claimNow(opts));
  claimLock = next.catch(() => {});
  return next;
}
async function claimNow({ shortOnly = false, turnsHeld = false } = {}) {
  // SCALE-4: with the long lanes full, only a short job may be claimed.
  const names = [...handlers.keys()].filter(n => !shortOnly || !isLong(n));
  if (!names.length) return null;
  // SCALE-4: a short job's place under the per-org cap is not taken by the
  // org's long jobs, so what follows a gift never waits behind them.
  const longs = [...new Set([...longNames, ...seenLong])];
  // FIX-303: the job types whose turn is taken or resting. Passed over in the pick, so the next job is taken instead.
  const held = turnsHeld ? [...turnNames] : [];
  // FIX-80 · ONE PASS OVER THE RUNNING ROWS, NOT ONE PER WAITING ROW. The pick used to walk every
  // waiting row and, for each, count the org's running jobs again: 1,000,000 counts and 1.4 s a claim
  // with 5,000 rows waiting and their org at its cap (staging's Postgres at a full core all night while
  // the worker sat idle, the claim itself the slow query). Now the running rows are counted ONCE per
  // org (`run`), an org with no place left is skipped before the order (so a whole import of one org
  // never hides another org's work past CLAIM_TRIES), and the lock is taken from the candidates.
  //
  // FIX-80 · ONE PLACE IS ALWAYS OPEN TO A PERSON'S WORK. A job at BULK priority or lower (what follows
  // an import, a sync, an undo or a backfill: outbox.js bulkOf) takes at most cap - 1 of its org's
  // places, so a backlog never fills them all. And while the org has bulk work waiting, a person's work
  // takes at most cap - 1 too, so bulk keeps one place and is never starved by steady typing. With a
  // cap of 1 the one place is shared in priority order.
  const K = ORG_CAP(), B = PRIORITY.BULK, split = K >= 2;
  const rows = await query(
    `WITH run AS (
       SELECT r.org_id, COUNT(*)::int AS n_all,
              COUNT(*) FILTER (WHERE NOT (r.name = ANY(?::text[])))::int AS n_short,
              COUNT(*) FILTER (WHERE r.priority >= ?)::int AS n_bulk,
              COUNT(*) FILTER (WHERE r.priority < ? AND NOT (r.name = ANY(?::text[])))::int AS n_person
         FROM job_queue r WHERE r.status = 'running' AND r.org_id IS NOT NULL GROUP BY r.org_id),
     c AS (
       SELECT j.id, j.org_id, j.name, j.priority, j.run_after, j.created_at FROM job_queue j
        WHERE j.status = 'waiting' AND j.run_after <= NOW() AND j.name = ANY(?::text[])
          AND NOT (j.name = ANY(?::text[]) AND j.priority > ?)
          AND NOT EXISTS (SELECT 1 FROM job_queue r WHERE r.key = j.key AND r.status = 'running')
          AND NOT EXISTS (SELECT 1 FROM run WHERE run.org_id = j.org_id
                            AND (run.n_short >= ? OR (?::boolean AND j.priority >= ? AND run.n_bulk >= ? - 1)))
        ORDER BY j.priority, j.run_after, j.created_at
        LIMIT ?),
     bw AS (
       SELECT o.org_id, EXISTS (SELECT 1 FROM job_queue w WHERE w.status = 'waiting' AND w.org_id = o.org_id
                                   AND w.priority >= ? AND w.run_after <= NOW()) AS bulk_waiting
         FROM (SELECT DISTINCT org_id FROM c WHERE org_id IS NOT NULL) o),
     ok AS (
       SELECT c.* FROM c LEFT JOIN run ON run.org_id = c.org_id LEFT JOIN bw ON bw.org_id = c.org_id
        WHERE c.org_id IS NULL OR run.org_id IS NULL
           OR ((CASE WHEN c.name = ANY(?::text[]) THEN run.n_all ELSE run.n_short END) < ?
               AND NOT (?::boolean AND c.priority >= ? AND run.n_bulk >= ? - 1)
               AND NOT (?::boolean AND c.priority < ? AND bw.bulk_waiting AND run.n_person >= ? - 1))),
     pick AS (
       SELECT j.id FROM ok JOIN job_queue j ON j.id = ok.id
        WHERE j.status = 'waiting'
        ORDER BY ok.priority, ok.run_after, ok.created_at
        LIMIT 1 FOR UPDATE OF j SKIP LOCKED)
     UPDATE job_queue u SET status = 'running', attempts = u.attempts + 1, locked_by = ?, started_at = NOW(),
            heartbeat_at = NOW(), finished_at = NULL
       FROM pick WHERE u.id = pick.id AND u.status = 'waiting' RETURNING u.*`,
    [longs, B, B, longs,
     names, held, PRIORITY.NOW, K, split, B, K, CLAIM_TRIES,
     B,
     longs, K, split, B, K, split, B, K,
     `${WORKER_ID}#${++claimSeq}`]);
  return rows[0] || null;
}

const BACKOFF_MS = () => Math.max(10, Number(process.env.JOB_BACKOFF_MS) || 30000);
// A row may carry its own base (backoff_ms); otherwise the process's.
const backoffMs = (attempts, base) => Math.min(30 * 60 * 1000, (Number(base) || BACKOFF_MS()) * 2 ** Math.max(0, attempts - 1));

// DEPLOY-1 · a running row goes back to waiting. When its key already has a
// waiting row (enqueued again while it ran), that row IS the next run, so this
// one is closed into it instead of breaking job_queue_one_waiting (23505), the
// write that used to fail and leave the row running for good. `lockedBy` null
// = whoever holds it (the reaper); `tryBack` = the run does not count as a try.
// FIX-149 · AND IT HANDS OVER ITS WORK, in the same statement, so the people it carried are always in one of the two
// (server/jobs/carryOver.js: how two become one, and which kinds take the failed tries and the wait along). The waiting
// one keeps the more urgent priority. One with other work and no rule for it is never closed quietly: this one is
// stopped, and listed with the other stopped jobs, and the waiting one is left alone. `from` 'dead' is Retry's: whichever
// of the two runs next starts its tries again. Null: it was not `from` any more, and nothing is written.
const STOPPED_FOR = " · stopped: the run waiting behind it has other work";
async function giveBack(id, lockedBy, { error, runAfterMs = 0, failed = true, tryBack = false, from = "running" }) {
  const msg = String(error || "").slice(0, 500), after = Math.max(0, runAfterMs | 0), fresh = from === "dead";
  const same = `(t.payload IS NOT DISTINCT FROM j.payload OR ${CARRY.hasRule("t.name")})`;
  for (let i = 0; i < 2; i++) {
    try {
      // t is read under its lock, as it is now: people added a moment ago are in it, and one just claimed is not there.
      const r = await query(
        `WITH j AS MATERIALIZED (
           SELECT * FROM job_queue WHERE id = ? AND status = ? AND (?::text IS NULL OR locked_by = ?) FOR UPDATE),
         t AS MATERIALIZED (
           SELECT t.* FROM job_queue t JOIN j ON t.key = j.key WHERE t.status = 'waiting' FOR UPDATE OF t),
         o AS MATERIALIZED (SELECT j.id, t.id AS into_id, CASE WHEN t.id IS NULL THEN 'waiting' WHEN ${same} THEN 'done' ELSE 'dead' END AS status
                              FROM j LEFT JOIN t ON true),
         handed AS (
           UPDATE job_queue w
              SET payload = ${CARRY.merged("t.name", "t.payload", "j.payload")}, priority = LEAST(t.priority, j.priority),
                  attempts = CASE WHEN ?::boolean THEN 0 WHEN ${CARRY.keepsTries("t.name")} AND j.status = 'running'
                                  THEN GREATEST(t.attempts, j.attempts - ?::int) ELSE t.attempts END,
                  run_after = CASE WHEN ${CARRY.keepsTries("t.name")} AND ?::boolean
                                   THEN GREATEST(t.run_after, NOW() + (?::int * INTERVAL '1 millisecond')) ELSE t.run_after END
             FROM o, j, t WHERE o.status = 'done' AND w.id = o.into_id)
         UPDATE job_queue u
            SET status = o.status, locked_by = NULL,
                last_error = CASE WHEN o.status = 'waiting' AND ?::boolean THEN NULL ELSE ?::text END || CASE o.status WHEN 'done' THEN ' · closed into the run already waiting for it'
                                                WHEN 'dead' THEN '${STOPPED_FOR}' ELSE '' END,
                run_after = NOW() + (?::int * INTERVAL '1 millisecond'),
                attempts = CASE WHEN o.status = 'waiting' AND ?::boolean THEN 0 ELSE GREATEST(u.attempts - ?::int, 0) END,
                finished_at = CASE WHEN o.status = 'waiting' THEN NULL ELSE NOW() END,
                failed_at = CASE WHEN ?::boolean OR o.status = 'dead' THEN NOW() WHEN o.status = 'waiting' AND ?::boolean THEN NULL ELSE u.failed_at END
           FROM o WHERE u.id = o.id RETURNING u.status`,
        [id, from, lockedBy, lockedBy, fresh, tryBack ? 1 : 0, !!failed && !tryBack, after, fresh, msg, after, fresh, tryBack ? 1 : 0, !!failed, fresh]);
      return r[0] ? r[0].status : null;
    } catch (e) {
      // A waiting twin was inserted between the check and the write: once more
      // and it is seen.
      if (e.code !== "23505" || i) throw e;
    }
  }
  return null;
}

async function finish(job, err) {
  if (!err) {
    await run(`UPDATE job_queue SET status='done', finished_at=NOW(), last_error=NULL WHERE id=? AND locked_by=?`, [job.id, job.locked_by]);
    return;
  }
  const msg = String(err && err.message || err).slice(0, 500);
  // FIX-206: a long run that stopped at a safe place because this process is stopping. The next worker carries on; no try is spent.
  if (err && err.handBack) { await giveBack(job.id, job.locked_by, { error: msg, failed: false, tryBack: true }); return; }
  // POOL-1: a run that found the database's pooler full (EMAXCONNSESSION, or
  // Postgres's 53300) did not fail; it never started. It goes back after a
  // backoff with its try not counted, so it is never stopped as dead for it
  // (on 3 Nov reconcileStripeVsGifts met one during a deploy's overlap). The
  // write that gives it back may meet the same full pooler, so it is tried a
  // few times before the reaper is left to do it.
  if (isPoolFull(err) || isPoolFull(err && err.cause)) {
    for (let i = 0; ; i++) {
      try { await giveBack(job.id, job.locked_by, { error: msg, runAfterMs: backoffMs(1, job.backoff_ms), tryBack: true }); break; }
      catch (e) { if (!isPoolFull(e) || i >= 3) throw e; await new Promise(r => setTimeout(r, 1000 * 2 ** i)); }
    }
    console.error(`[jobs] ${job.name}${job.org_id ? " " + job.org_id : ""} found the database pool full (try ${job.attempts}, not counted): back in ${Math.round(backoffMs(1, job.backoff_ms) / 1000)} s`);
    return;
  }
  const dead = job.attempts >= (job.max_attempts || MAX_ATTEMPTS);
  if (dead) {
    await run(
      `UPDATE job_queue SET status = 'dead', finished_at = NOW(), last_error = ?, failed_at = NOW()
        WHERE id = ? AND locked_by = ?`, [msg, job.id, job.locked_by]);
  } else {
    await giveBack(job.id, job.locked_by, { error: msg, runAfterMs: backoffMs(job.attempts, job.backoff_ms) });
    pokeAt(backoffMs(job.attempts, job.backoff_ms));   // SCALE-5: its retry is due then; this process looks then
  }
  console.error(`[jobs] ${job.name}${job.org_id ? " " + job.org_id : ""} failed (try ${job.attempts}): ${msg}${dead ? " · stopped" : ""}`);
}

const held = new Map();   // job id -> the job, while this process runs it
const BEAT_MS = () => Math.max(100, Math.min(30000, Math.floor(STALE_MS() / 4)));
// SCALE-5: every run this process holds, in one statement.
async function beatHeld() {
  if (!held.size) return 0;
  const jobs = [...held.values()];
  const r = await run(`UPDATE job_queue j SET heartbeat_at = NOW() FROM unnest(?::text[], ?::text[]) AS h(id, lb)
                        WHERE j.id = h.id AND j.locked_by = h.lb`, [jobs.map(j => j.id), jobs.map(j => j.locked_by)]);
  return r && r.changes != null ? r.changes : jobs.length;
}
let beatTimer = null;
function ensureBeat() {
  if (beatTimer) return;
  // Under the queue's own name on the Capacity card, whichever run started it.
  HOLD.as("job queue (claim, heartbeat, reap)", () => {
    beatTimer = setInterval(() => { beatHeld().catch(() => {}); }, BEAT_MS());
    if (beatTimer.unref) beatTimer.unref();
  });
}
async function runOne(job) {
  const fn = handlers.get(job.name);
  held.set(job.id, job);
  const long = !!job.__long, t0 = Date.now();   // SCALE-4: counted against the long lanes from its claim (claimNext)
  // Keep the row alive while it runs, so a long run is not mistaken for a
  // dead worker. SCALE-5: one write per process for every run it holds, every
  // BEAT_MS (30 s at most), not one timer per run (beatHeld).
  ensureBeat();
  let timer = null;
  try {
    if (!fn) throw new Error(`No handler for job "${job.name}" in this process`);
    const payload = typeof job.payload === "string" ? JSON.parse(job.payload) : job.payload;
    // DEPLOY-1: past its lease the run is a failed try and the lane moves on;
    // the hung call is abandoned (its late finish matches no lease).
    const ms = timeoutOf(job.name);
    await Promise.race([
      HOLD.as(`job ${job.name}`, () => RULE.asJob(job.name, () => ORG_SCOPE.forOrg(job.org_id, () => fn(payload || {}, job)))),   // FIX-99: its own row's, even when that is none
      new Promise((_, no) => { timer = setTimeout(() => no(new Error(`ran longer than its ${Math.round(ms / 60000) || 1} minute lease`)), ms); if (timer.unref) timer.unref(); }),
    ]);
    await finish(job, null);
  } catch (e) {
    await finish(job, e).catch(x => console.error("[jobs] could not record a failure:", x.message));
  } finally {
    clearTimeout(timer); held.delete(job.id);
    if (long) longRunning--;
    endTurn(job);
    if (Date.now() - t0 >= LONG_MS() && !seenLong.has(job.name)) { seenLong.add(job.name); console.log(`[jobs] ${job.name} ran ${Math.round((Date.now() - t0) / 1000)} s: a long job from now on (it no longer takes the short lane)`); }
  }
}

// SCALE-4: one claim at a time in this process, so two lanes claiming at once
// cannot both take a long job past the long lanes; a long job counts from here.
let claimChain = Promise.resolve();
function claimNext() {
  const next = claimChain.then(async () => {
    const job = await claim({ shortOnly: longRunning >= Math.max(0, CONCURRENCY() - SHORT_LANES()), turnsHeld: turnHeld() });
    if (job) takeTurn(job);
    if (job && isLong(job.name)) { job.__long = true; longRunning++; }
    return job;
  });
  claimChain = next.catch(() => {});
  return next;
}

// ── The scheduler: enqueue each due periodic job, once across all processes.
// SCALE-5: two statements per job every ten seconds (an upsert of its row and
// its due check: ~45 jobs, ~780,000 statements a day) became one upsert per
// new definition and ONE due check for all of them. The rows a process has
// written are re-written every ten minutes, in case one was removed.
async function scheduleDue() {
  const mine = [...schedules].filter(([, s]) => !s.perBoot);   // per-boot jobs run on their own timer (startLocal)
  if (!mine.length) return;
  if (Date.now() - ensuredAt > 10 * 60 * 1000) { ensured.clear(); ensuredAt = Date.now(); }
  const fresh = mine.filter(([name]) => !ensured.has(name));
  if (fresh.length) {
    await run(
      `INSERT INTO job_schedule (name, every_ms, next_run_at)
       SELECT n, e, NOW() + (f * INTERVAL '1 millisecond') FROM unnest(?::text[], ?::bigint[], ?::bigint[]) AS x(n, e, f)
       ON CONFLICT (name) DO UPDATE SET every_ms = EXCLUDED.every_ms`,
      [fresh.map(([n]) => n), fresh.map(([, s]) => s.everyMs), fresh.map(([, s]) => s.firstMs)]);
    for (const [n] of fresh) ensured.add(n);
  }
  const due = await query(
    `UPDATE job_schedule SET next_run_at = NOW() + (every_ms * INTERVAL '1 millisecond'), last_enqueued_at = NOW()
      WHERE name = ANY(?::text[]) AND next_run_at <= NOW() RETURNING name`, [mine.map(([n]) => n)]);
  for (const { name } of due) await enqueue({ name, key: name, round: `${name}@${Date.now()}` });
}
// A worker that died mid-run leaves its row running. Give it back, ONE ROW AT
// A TIME (DEPLOY-1): a row that cannot be given back never holds up the rest.
// Stale: no heartbeat for STALE_MS (a row with none at all counts from its
// start), or still running past its lease plus STALE_MS (its own process gives
// it up at the lease; this is for one that cannot).
async function reapStale() {
  const rows = await query(
    `SELECT id, name, attempts, max_attempts,
            COALESCE(heartbeat_at, started_at, created_at) < NOW() - (?::int * INTERVAL '1 millisecond') AS silent,
            EXTRACT(EPOCH FROM NOW() - COALESCE(started_at, created_at)) * 1000 AS ran_ms
       FROM job_queue WHERE status = 'running'`, [STALE_MS()]);
  let n = 0;
  for (const r of rows) {
    const over = Number(r.ran_ms) > timeoutOf(r.name) + STALE_MS();
    if (!r.silent && !over) continue;
    const error = r.silent ? "The worker running this stopped before it finished." : "It ran past its lease and its worker did not give it up.";
    try {
      if (r.attempts >= (r.max_attempts || MAX_ATTEMPTS)) {
        await run(`UPDATE job_queue SET status = 'dead', locked_by = NULL, finished_at = NOW(), failed_at = NOW(), last_error = ?
                    WHERE id = ? AND status = 'running'`, [error, r.id]);
      } else await giveBack(r.id, null, { error });
      n++;
    } catch (e) { console.error(`[jobs] could not give back ${r.id}:`, e.message); }
  }
  return n;
}
// DEPLOY-1 · a waiting row that no running worker can run (its type was
// renamed or removed) is stopped with its reason, never left to wait. Only a
// process that runs jobs does this, and only past NO_HANDLER_MS (see above).
// The names come from this process and every worker seen in the last two
// minutes (process_heartbeats), so a type the newer code knows is never
// stopped by the older process.
async function failUnhandled() {
  const known = new Set(handlers.keys());
  try {
    const peers = await query(`SELECT handlers FROM process_heartbeats WHERE seen_at > NOW() - INTERVAL '2 minutes' AND stopped_at IS NULL`);
    for (const p of peers) for (const h of p.handlers || []) known.add(h);
  } catch (_) { /* no table yet: this process's own names */ }
  const rows = await query(
    `UPDATE job_queue SET status = 'dead', finished_at = NOW(), failed_at = NOW(),
            last_error = 'No handler for job "' || name || '": no worker runs this type of job.'
      WHERE status = 'waiting' AND NOT (name = ANY(?::text[]))
        AND created_at <= NOW() - (?::int * INTERVAL '1 millisecond') AND run_after <= NOW() - (?::int * INTERVAL '1 millisecond')
      RETURNING name`, [[...known], NO_HANDLER_MS(), NO_HANDLER_MS()]);
  for (const r of rows) console.error(`[jobs] no handler for job "${r.name}": stopped`);
  return rows.length;
}
// Done rows are kept a day for /health and the tick figures, then removed.
// SCALE-5: once an hour per process is plenty for a day's retention.
async function prune() {
  if (Date.now() - prunedAt < 60 * 60 * 1000) return;
  prunedAt = Date.now();
  await run(`DELETE FROM job_queue WHERE status = 'done' AND finished_at < NOW() - INTERVAL '1 day'`);
  await run(`DELETE FROM process_heartbeats WHERE seen_at < NOW() - INTERVAL '7 days'`).catch(() => {});
}

let started = false, stopping = false;
const sleepers = new Set();
// Wakes every idle lane (it woke only the last one to fall asleep).
function poke() { idleMs = 0; for (const w of [...sleepers]) w(); }
// SCALE-5: one more lane, for one more row (a claim that found work, a new row).
function pokeOne() { idleMs = 0; const w = [...sleepers][0]; if (w) w(); }
// SCALE-5: look again when something this process put off is due.
function pokeAt(ms) { const t = setTimeout(poke, Math.max(0, ms) + 20); if (t.unref) t.unref(); }
// SCALE-5 · AN EMPTY QUEUE IS ASKED BY ONE LANE, LESS AND LESS OFTEN. The
// other lanes sleep until woken: by a lane that found work (there may be more),
// by an enqueue in this process, or by the database's notice of a new row
// (server/jobs/wake.js). The poller's wait doubles from JOB_POLL_MS to
// JOB_POLL_MAX_MS while it finds nothing, and starts again at the bottom after
// any wake. `polls` counts empty asks, for the suite.

const timers = [];
let lanesDone = Promise.resolve();
let buildSha = null;

// POOL-1: the heartbeat carries this process's connection budget (the
// numbers only), so `npm run status` can add up the deploy's worst case.
// SCALE-5: `listen` is the wake listener's own connection. FIX-149: `jobs` is how many jobs it really runs at once.
const poolBudget = () => ({ max: POOL_MAX, setMax: require("../../db").SET_POOL_MAX, listen: wake ? 1 : 0, jobs: CONCURRENCY(),
  dropped: require("../shared/connectionLost").stats() });   // FIX-197
// DEPLOY-1 · THE WORKER SAYS IT IS THERE. One row per process that runs jobs,
// written every 30 s: its role, its build and the job types it can run. The
// web's /health reads the newest (the worker has no public address), and
// failUnhandled and scripts/ops/queue-requeue.js read the job types.
async function beatProcess() {
  await run(
    `INSERT INTO process_heartbeats (id, role, build_sha, handlers, pool, started_at, seen_at)
     VALUES (?, ?, ?, ?::text[], ?::jsonb, NOW(), NOW())
     ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role, build_sha = EXCLUDED.build_sha, handlers = EXCLUDED.handlers,
                                    pool = EXCLUDED.pool, seen_at = NOW(), stopped_at = NULL`,
    [WORKER_ID, role(), buildSha, [...handlers.keys()], JSON.stringify(poolBudget())]);
}

function start(opts = {}) {
  // SCALE-4: the queue's own claims, beats and reaps are one named holder.
  return HOLD.as("job queue (claim, heartbeat, reap)", () => startNow(opts));
}
function startNow({ scheduler = true, build = null } = {}) {
  if (scheduler) startLocal();   // every role, the web included: its /health reads these
  if (started || !runsJobs()) return;
  started = true;
  buildSha = build;
  const every = (fn, ms, first = ms) => {
    const t = setTimeout(() => { fn(); const i = setInterval(fn, ms); if (i.unref) i.unref(); timers.push(i); }, first);
    if (t.unref) t.unref(); timers.push(t);
  };
  if (scheduler) every(() => scheduleDue().catch(e => console.error("[jobs] schedule:", e.message)), 10000, 2000);
  every(() => { reapStale().catch(e => console.error("[jobs] reap:", e.message)); prune().catch(() => {});
                failUnhandled().catch(e => { if (!/does not exist/.test(e.message)) console.error("[jobs] no-handler sweep:", e.message); }); },
        REAP_MS(), Math.min(5000, REAP_MS()));
  every(() => beatProcess().catch(e => { if (!/does not exist/.test(e.message)) console.error("[jobs] heartbeat:", e.message); }), 30000, 0);
  const lane = async () => {
    while (!stopping) {
      let job = null;
      // SCALE-4: a lane may take a long job only while another lane stays free for short ones.
      try { job = await claimNext(); } catch (e) { if (!/does not exist/.test(e.message)) console.error("[jobs] claim:", e.message); }
      if (stopping && job) { if (job.__long) longRunning--; endTurn(job, { ran: false }); await giveBack(job.id, job.locked_by, { error: "Handed back: its worker was shutting down.", failed: false, tryBack: true }).catch(() => {}); break; }
      if (job) { idleMs = 0; pokeOne(); await runOne(job); continue; }
      idleStats.emptyPolls++;
      // SCALE-5: one lane keeps watch with a growing wait; the rest sleep until woken.
      const watch = !poller;
      if (watch) { poller = true; idleMs = idleMs ? Math.min(POLL_MAX_MS(), idleMs * 2) : POLL_MS(); }
      await new Promise(res => {
        let t = null;
        function done() { sleepers.delete(done); clearTimeout(t); res(); }
        if (watch) { t = setTimeout(() => { idleStats.timedPolls++; done(); }, idleMs); if (t.unref) t.unref(); }
        sleepers.add(done);
      });
      if (watch) poller = false;
    }
  };
  ensureBeat();   // SCALE-5: one heartbeat write per process for what it holds
  // SCALE-5: with JOB_WAKE=on a new row wakes the lanes at once (server/jobs/wake.js: off by default).
  if (require("./wake").wakeOn()) wake = require("./wake").listen(() => pokeOne());
  lanesDone = Promise.all(Array.from({ length: CONCURRENCY() }, () => lane()));
  // JOBS-1: the outbox's sweep relays any event its door could not.
  require("../shared/outbox").startSweep();
  console.log(`[jobs] ${role() === "both" ? "this process runs the web and the jobs" : "worker"}: ${CONCURRENCY()} lanes, ${ORG_CAP()} per org${ASKED() > CONCURRENCY() ? ` (WORKER_CONCURRENCY asks for ${ASKED()}; ${POOL_MAX} connections allow ${CONCURRENCY()}, so one stays free)` : ""}`);
}

// DEPLOY-1 · SIGTERM. Claim nothing more; let what is running finish for up to
// `graceMs`; hand back what is still going (to waiting, not counted as a try,
// due at once) so the next worker runs it; say this process has stopped.
// Returns what it handed back.
async function stop({ graceMs = 20000 } = {}) {
  if (!started || stopping) return { handedBack: 0 };
  stopping = true;
  for (const t of timers) { clearTimeout(t); clearInterval(t); }
  if (wake) await wake.stop().catch(() => {});
  poke();
  await Promise.race([lanesDone, new Promise(r => { const t = setTimeout(r, graceMs); if (t.unref) t.unref(); })]);
  let handedBack = 0;
  for (const job of [...held.values()]) {
    const s = await giveBack(job.id, job.locked_by, { error: "Handed back: its worker was shutting down.", failed: false, tryBack: true }).catch(() => null);
    if (s) { handedBack++; held.delete(job.id); console.log(`[jobs] handed back ${job.name}${job.org_id ? " " + job.org_id : ""} (it runs again on the next worker)`); }
  }
  await run(`UPDATE process_heartbeats SET stopped_at = NOW() WHERE id = ?`, [WORKER_ID]).catch(() => {});
  return { handedBack };
}
const holding = () => held.size;
const isStopping = () => stopping;   // FIX-206: a long run asks between two people, and hands itself back

// ── What /health and the Admin console read ───────────────────────────────
let health = { queue: { waiting: null, running: null, failedLastHour: null, oldestWaitingSeconds: null },
               tick: { lastRunSeconds: null, slowestOrg: null } };
async function refreshHealth() {
  const [q] = await query(
    `SELECT COUNT(*) FILTER (WHERE status = 'waiting')::int AS waiting,
            COUNT(*) FILTER (WHERE status = 'running')::int AS running,
            COUNT(*) FILTER (WHERE failed_at > NOW() - INTERVAL '1 hour')::int AS failed,
            COALESCE(EXTRACT(EPOCH FROM NOW() - MIN(run_after) FILTER (WHERE status = 'waiting' AND run_after <= NOW())), 0)::int AS oldest
       FROM job_queue`);
  // DEPLOY-1: the oldest waiting job by type, and how many running rows have
  // gone silent past STALE_MS (the reaper gives them back within a minute; a
  // count that stays says the reaper is not running: no worker).
  const [old] = await query(
    `SELECT name, EXTRACT(EPOCH FROM NOW() - run_after)::int AS secs FROM job_queue
      WHERE status = 'waiting' AND run_after <= NOW() ORDER BY run_after LIMIT 1`);
  const [st] = await query(
    `SELECT COUNT(*)::int AS n FROM job_queue
      WHERE status = 'running' AND COALESCE(heartbeat_at, started_at, created_at) < NOW() - (?::int * INTERVAL '1 millisecond')`, [STALE_MS()]);
  // The newest-started worker heard from in the last two minutes (during a
  // deploy the old one beats until it stops; the new one is the answer).
  let worker = null;
  try {
    const [w] = await query(
      `SELECT role, build_sha, pool, EXTRACT(EPOCH FROM NOW() - seen_at)::int AS secs FROM process_heartbeats
        WHERE role IN ('worker','both') AND stopped_at IS NULL AND seen_at > NOW() - INTERVAL '2 minutes'
        ORDER BY started_at DESC LIMIT 1`);
    if (w) worker = { role: w.role, buildSha: w.build_sha || null, seenSecondsAgo: w.secs, pool: w.pool || null };
  } catch (_) { /* table not there yet */ }
  // The tick: the latest five-minute round of per-org syncs that has finished,
  // how long it took from first start to last finish, and its slowest org.
  const [t] = await query(
    `WITH r AS (SELECT round FROM job_queue WHERE name = 'mailboxSync' AND round IS NOT NULL
                 GROUP BY round HAVING BOOL_AND(status IN ('done','dead')) ORDER BY MAX(finished_at) DESC LIMIT 1)
     SELECT EXTRACT(EPOCH FROM MAX(j.finished_at) - MIN(j.started_at))::int AS secs,
            (ARRAY_AGG(j.org_id ORDER BY j.finished_at - j.started_at DESC))[1] AS slowest
       FROM job_queue j JOIN r ON r.round = j.round`);
  // JOBS-1: a handler (what follows a gift or a change) that stopped after
  // its last try, by name, this week. Names and counts only: /health is public.
  const stopped = (await query(
    `SELECT name, COUNT(*)::int AS n FROM job_queue
      WHERE status = 'dead' AND name LIKE 'handler:%' AND failed_at > NOW() - INTERVAL '7 days'
      GROUP BY name ORDER BY name`)).map(r => ({ name: r.name.replace(/^handler:/, ""), n: r.n }));
  const oldest = old ? { name: old.name, seconds: old.secs } : null;
  health = {
    queue: { waiting: q.waiting, running: q.running, failedLastHour: q.failed, oldestWaitingSeconds: q.oldest, role: role(), stopped,
             oldestWaiting: oldest, stuckRunning: st.n, level: queueLevel(q.oldest, st.n) },
    worker,
    tick: { lastRunSeconds: t && t.secs != null ? t.secs : null, slowestOrg: t ? t.slowest || null : null },
  };
  return health;
}
const healthNow = () => health;
// DEPLOY-1: red when anything has waited over a day, yellow over an hour or
// when a running row has gone silent; the same rule for /health and status.
function queueLevel(oldestWaitingSeconds, stuckRunning = 0) {
  const s = Number(oldestWaitingSeconds) || 0;
  if (s > 24 * 3600) return "red";
  if (s > 3600 || Number(stuckRunning) > 0) return "yellow";
  return "ok";
}

// The keys of one job's stopped runs: a sweep that queues work leaves those for a person to retry. (FIX-237)
const deadKeys = async name => (await query("SELECT DISTINCT key FROM job_queue WHERE name = ? AND status = 'dead' AND key IS NOT NULL", [name])).map(r => r.key);

async function deadJobs(limit = 100) {
  return query(
    `SELECT j.id, j.name, j.org_id, o.name AS org_name, j.attempts, j.last_error, j.failed_at, j.created_at
       FROM job_queue j LEFT JOIN orgs o ON o.id = j.org_id
      WHERE j.status = 'dead' ORDER BY j.failed_at DESC NULLS LAST LIMIT ?`, [limit]);
}
// Retry from the Admin console: back to waiting, its tries reset. A key that
// already has a waiting row is already going to run, so the dead row is
// closed instead of doubled.
// FIX-149: by the same one statement as a run that goes back (giveBack). A second press finds it no longer stopped and
// changes nothing. One whose work the waiting job can't take stays listed, to be retried once that one has run.
async function retry(id) {
  const [j] = await query(`SELECT key, last_error FROM job_queue WHERE id = ? AND status = 'dead'`, [id]);
  if (!j) return null;
  const st = await giveBack(id, null, { error: String(j.last_error || "").replace(STOPPED_FOR, ""), failed: false, from: "dead" });
  if (st === "waiting" && runsJobs()) poke();
  const [w] = st === "done" ? await query(`SELECT id FROM job_queue WHERE key = ? AND status IN ('waiting','running') ORDER BY status DESC LIMIT 1`, [j.key]) : [];
  return { id: w ? w.id : id, merged: st === "done" };
}

// FIX-201: has a job of this key run out of tries since `at`?
const failedSince = async (key, at) => (await query("SELECT 1 FROM job_queue WHERE key = ? AND status = 'dead' AND failed_at >= ? LIMIT 1", [key, at])).length > 0;
// Whether a key has a row waiting or running (Undo waits on this).
async function keyBusy(key) {
  const rows = await query(`SELECT 1 FROM job_queue WHERE key = ? AND status IN ('waiting','running') LIMIT 1`, [key]);
  return rows.length > 0;
}

const idle = () => ({ emptyPolls: idleStats.emptyPolls, timedPolls: idleStats.timedPolls, idleMs, listening: !!(wake && wake.state.listening), pollMaxMs: POLL_MAX_MS() });
const lanes = () => ({ concurrency: CONCURRENCY(), shortLanes: SHORT_LANES(), longRunning, long: [...new Set([...longNames, ...seenLong])].sort() });
module.exports = { isStopping, PRIORITY, oldestWaitingMs, idle, beatHeld, claimNext, lanes, isLong, define, handle, enqueue, start, stop, holding, startLocal, role, runsJobs, refreshHealth, healthNow, deadJobs, deadKeys, retry, keyBusy, failedSince,
  scheduleDue, claim, poke, reapStale, failUnhandled, giveBack, queueLevel, MAX_ATTEMPTS, WORKER_ID, STALE_MS, TIMEOUT_MS };
