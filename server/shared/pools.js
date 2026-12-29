// POOL-1 · THE DATABASE CONNECTIONS ONE PROCESS MAY OPEN, and the set-wise
// pool (moved here from db.js, which requires this file and re-exports it).
"use strict";
const { Pool } = require("pg");
const LIMITS = require("./requestLimits");
const { toQuery } = require("../db/sql");   // REDTEAM-2
const { carry } = require("../db/orgScope");   // FIX-99

// POOL-1 · ONE CONNECTION BUDGET PER PROCESS. Prod reaches its database
// through Supabase's pooler in session mode, which holds a fixed number of
// clients across every process (docs/architecture/ARCHITECTURE.md, "The
// connection budget"). A process may open the main pool's DB_POOL_MAX plus
// the set-wise pool's share of it, and during a deploy two webs and the worker
// run at once. On 3 Nov the new web found the pooler full and its boot gave
// up. Every connection says whose it is (application_name), so the pooler's
// own list names the process and the build that holds it.
const POOL_MAX = Math.max(2, Number(process.env.DB_POOL_MAX) || 10);
const SET_POOL_MAX = Math.min(3, Math.max(1, Math.floor(POOL_MAX / 3)));
// PROFILE-SPEED-1 · THE MOST CONNECTIONS ONE REQUEST HOLDS AT ONCE, across
// both pools: 5 by default, never more than half the main pool (and at least
// 1). Every web request's checkout takes one of these places first
// (requestLimits.checkout), so no page, however many statements it fans out,
// can hold the pool from everyone else. Jonathan chose 5 over the brief's 3
// (12 Nov): at prod's ~17 ms a statement, 3 made a profile ~400 ms slower than
// main (1,116 vs ~700 ms; 5: 743). The way to 3 is fewer statements, not this.
const PER_REQUEST_MAX = Math.max(1, Math.min(Number(process.env.REQUEST_CONNECTION_CAP) || 5, Math.floor(POOL_MAX / 2) || 1));
const PROCESS_NAME = process.env.STEWARD_PROCESS === "worker" ? "steward-worker" : "steward-web";
const SHORT_SHA = (() => {
  let sha = null;
  try { sha = require("fs").readFileSync(require("path").join(__dirname, "../../.build-sha"), "utf8").trim(); } catch { /* no stamp file */ }
  sha = sha || process.env.RAILWAY_GIT_COMMIT_SHA || process.env.BUILD_SHA || "";
  return /^[0-9a-f]{7,40}$/i.test(sha) ? sha.slice(0, 7) : "local";
})();
const APP_NAME = `${PROCESS_NAME}@${SHORT_SHA}`;
// The pooler's answer when it is full (Supavisor's code in the message), and
// Postgres's own. A try that meets one is worth repeating: a deploy's overlap
// ends within a minute and gives its connections back.
const isPoolFull = (e) => !!e && (e.code === "53300" || /EMAXCONNSESSION|max clients reached|too many clients/i.test(String(e.message || "")));

// FIX-21 · SET-WISE READS. A question about a whole set of people (a group's
// members, their gifts, every group's count) is read on its own small pool
// whose connections have nested loops switched off. The planner picks a
// nested loop when its statistics say an org has one row, which is what they
// say about every org that arrived after the last ANALYZE: on a 1,000-member
// group that turned a 20 ms read into 35 seconds. Hash joins cost the same
// whatever the statistics say. Only callers that read sets use this; a
// lookup by id stays on the main pool, where an index nested loop is right.
let _setPool = null;
// FIX-99 · A NEW CONNECTION STARTS AS THE USER STEWARD SIGNED IN AS. Production's connections come through a pooler that
// may hand over one somebody used before. Today every one is already itself and this changes nothing. When a later build
// works as a weaker database user, a rollback to this one could be handed a connection still set to it, and see no rows at
// all. Both pools send this once, before a new connection is used (pg-pool's own step for that).
// pg-pool has taken its own error listener off by then, and an error nobody listens for ends the process: a connection
// dropped here is one failed statement. The listener stays on a connection that failed, which the pool throws away.
const asItself = (client, done) => {
  let over = false;
  const end = err => { if (over) return; over = true; if (!err) client.removeListener("error", end); done(err || undefined); };
  client.on("error", end);
  client.query("SET ROLE NONE", end);
};
function setPool() {
  return _setPool || (_setPool = new Pool({
    Client: require("../db/changeActor").marked(require("pg").Client),   // FIX-99: its statements are watched as the main pool's are
    verify: asItself,
    ...require("./dbTls").poolTls(),   // REDTEAM-2: the same certificate check as the main pool
    // FLOWS-16 item 2 (W-1116-Volunteers-35): and JIT off. With nested loops off a set read's estimated
    // cost passes Postgres's JIT thresholds, and compiling it took 3 to 4.5 s on staging's Postgres for
    // reads that run in 60 ms (Groups' counts, the starters). REPORTS-SPEED-2 turned JIT off for big reads.
    options: `-c steward.app_connection=on -c enable_nestloop=off -c jit=off -c application_name=${APP_NAME}`,
    // POOL-1: out of the same per-process budget (a third of DB_POOL_MAX, one
    // to three), and let go after five minutes idle. Kept open for good, its
    // three were the part of every process's thirteen that never came back.
    // Five minutes still spares most first clicks the fresh TLS connect (1 to
    // 2 seconds on prod) that a one-minute timeout paid. A connection the
    // server drops is reported here and replaced on the next read.
    max: SET_POOL_MAX,
    idleTimeoutMillis: 5 * 60 * 1000,
    allowExitOnIdle: true,
  }));
}
function setPoolReady() {
  const p = setPool();
  if (!p.listenerCount("error")) p.on("error", err => console.error("[db] set-wise pool connection dropped:", err.message));
  return p;
}
// LOAD-1: under a web request's limit and cancel, like every main-pool read.
const checkoutSet = () => LIMITS.checkout(setPoolReady());
// ? as Postgres's $1, $2, ..., as query.js's helpers do it.
function dollarParams(text) { let i = 0; return String(text).replace(/\?/g, () => "$" + (++i)); }
async function querySetwise(statement, params = []) {
  // REDTEAM-2: a Sql brings its own values (server/db/sql.js).
  const [text, values] = toQuery(statement, params);
  // SCALE-4: inside withPinnedClient (the nightly number check) a set-wise read
  // takes the pinned connection, with nested loops off for that statement only.
  const pinned = require("../db/query").pinnedClient();
  if (pinned) return onPinned(pinned, dollarParams(text), values);
  return sendSet(carry(dollarParams(text)), text, values);   // FIX-99: what it is for, before it waits
}
async function sendSet(sql, text, values) {
  const client = await checkoutSet();
  try { return (await client.query(sql, values)).rows; }
  catch (e) { require("../db/missingColumn").note(e, text); throw LIMITS.translate(e); }   // FIX-128
  finally { LIMITS.release(client); }
}

function onPinned(pinned, text, values) {
  return pinned.turn(async (client) => {   // one turn: nothing else runs between BEGIN and COMMIT
    try {
      await client.query("BEGIN; SET LOCAL enable_nestloop = off");
      const r = await client.query(text, values);
      await client.query("COMMIT");
      return r.rows;
    } catch (e) { await client.query("ROLLBACK").catch(() => {}); throw LIMITS.translate(e); }
  });
}

// What /health says about this process's connections, from pg's own counters
// (no query): the main pool passed in, and the set-wise pool (0 open until its
// first read).
function poolSignalsNow() {
  const PS = require("../perf/poolSignals");
  PS.start(LIMITS.stats);
  return PS.read(LIMITS.stats());
}
function stats(main) {
  return { max: POOL_MAX, total: main.totalCount, idle: main.idleCount, waiting: main.waitingCount,
    set: { max: SET_POOL_MAX, total: _setPool ? _setPool.totalCount : 0 }, name: PROCESS_NAME,
    // LOAD-1: waits for a connection that gave up, statements stopped at their limit, reads cancelled.
    limits: LIMITS.stats(), perRequest: { max: PER_REQUEST_MAX, peak: LIMITS.stats().perRequestPeak, waits: LIMITS.stats().capWaits, overCap: LIMITS.stats().overCap,
      personPeak: LIMITS.stats().personPeak },
    // POOL-2 item 1: each wait counter per minute beside its running total, and the sentence that says which is normal.
    waits: poolSignalsNow(),
    // REPORTS-SPEED-2: the report lane's places (server/shared/reportLane.js).
    reportLane: require("./reportLane").stats() };
}

module.exports = { asItself, PER_REQUEST_MAX, POOL_MAX, SET_POOL_MAX, PROCESS_NAME, APP_NAME, isPoolFull, setPool, setPoolReady, querySetwise, stats };
