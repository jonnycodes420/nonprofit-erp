// server/shared/lockKeeper.js · FIX-139. DATABASE LOCKS THAT NEVER TAKE A CONNECTION FROM THE POOL.
//
// withAdvisoryLock (server/db/query.js) holds a pool connection for as long as the lock is held, and a waiter takes one
// again and again to try. Four giving sources read at once hold a lock each already; one more connection a gift, and the
// worker's five are gone, with none left for the statements that would finish the work and let go.
//
// So these locks live on ONE connection of their own, outside the pool: one a process, however many locks and waiters.
// It opens when the first is asked for and closes 10 s after the last is let go (the connection budget in ARCHITECTURE.md
// counts it). One Postgres session can hold any number of advisory locks, and everything sent on it is a try that answers
// at once, so nobody's wait blocks anybody.
//
//   · In this process callers for one key stand in a line (inLine.js), because a session is never refused its own lock.
//   · Between processes the lock itself decides, and a TURN keeps it fair: whoever tries first takes `turn:<key>`, then the
//     key, then gives the turn back. Without it a worker that takes one key gift after gift is never caught between two.
//   · The connection drops: Postgres lets its locks go. Work in hand finishes, and the next one asks on a new connection.
//
//   take(key, { waitMs })   -> a function that lets go, or null when it wasn't free in time. Calling it twice is harmless.
"use strict";
const { AsyncLocalStorage } = require("async_hooks");
const { inLine } = require("./inLine");

const FIRST_MS = 5, MOST_MS = 50, DOWN_MS = 250;   // between two tries: short at first; and when the connection is down
const IDLE_MS = 10000;
const turnOf = key => `turn:${key}`;
// The connection is nobody's request: opened inside one, it must not carry that request's scope or its limits.
const apart = AsyncLocalStorage.snapshot();

let side = null, client = null, running = false, wake = null;
const wants = new Set(), mine = new Set();   // who is trying, and the keys held
let gives = [];
const stats = { opened: 0, statements: 0, drops: 0, late: 0 };

function drop(why, c = client) {
  if (!c || c !== client) return;
  client = null; stats.drops++;
  console.error(`[lock-keeper] connection lost${mine.size ? ` with ${mine.size} lock(s) held` : ""}: ${why}`);
  mine.clear(); gives = [];
  for (const w of wants) w.turn = false;
  try { c.release(true); } catch { /* already gone */ }
}
async function connection() {
  if (client) return client;
  if (!side) {
    const { Pool } = require("pg");
    side = new Pool({ ...require("./dbTls").poolTls(), options: `-c steward.app_connection=on -c application_name=${require("./pools").APP_NAME}`, max: 1, idleTimeoutMillis: IDLE_MS, connectionTimeoutMillis: 5000, query_timeout: 10000, allowExitOnIdle: true });
    side.on("error", () => {});   // an idle one closed by the server: the next take opens another
    side.on("connect", () => { stats.opened++; });
  }
  const c = await side.connect();
  if (!c.__keeper) { c.__keeper = true; c.on("error", e => drop(e.message, c)); }
  return (client = c);
}

// What each line does, in order, in one round trip. 2: the key is held (and the turn given back). 1: only the turn is.
const SQL = `SELECT CASE WHEN x.op = 'give' THEN CASE WHEN pg_advisory_unlock(hashtext(x.key)) THEN 0 ELSE 0 END
                         WHEN CASE WHEN x.op = 'hold' THEN TRUE ELSE pg_try_advisory_lock(hashtext('turn:' || x.key)) END
                           THEN CASE WHEN pg_try_advisory_lock(hashtext(x.key)) THEN CASE WHEN pg_advisory_unlock(hashtext('turn:' || x.key)) THEN 2 ELSE 2 END ELSE 1 END
                         ELSE 0 END AS got
               FROM unnest($1::text[], $2::text[]) AS x(op, key)`;

async function pump() {
  if (running) return;
  running = true;
  let pause = FIRST_MS;
  while (wants.size || gives.length) {
    const give = gives, ask = [...wants];
    gives = [];
    for (const w of ask) w.sent = true;
    let got = null;
    try {
      const c = await connection();
      stats.statements++;
      got = (await c.query(SQL, [[...give.map(() => "give"), ...ask.map(w => (w.turn ? "hold" : "take"))], [...give, ...ask.map(w => w.key)]])).rows.slice(give.length).map(r => r.got);
    } catch (e) { if (client) drop(e.message); else console.error(`[lock-keeper] no connection: ${e.message}`); }
    let still = 0;   // how many tried and wait on
    ask.forEach((w, i) => {
      w.sent = false;
      const g = got ? got[i] : 0;
      if (g === 2) { w.turn = false; if (w.over) gives.push(w.key); else { mine.add(w.key); w.done(true); } return; }
      w.turn = g === 1;
      if (w.over) { if (w.turn) gives.push(turnOf(w.key)); } else still++;
    });
    if (gives.length || !still || [...wants].some(w => !ask.includes(w))) { pause = FIRST_MS; continue; }
    // A key let go or asked for meanwhile doesn't wait out the pause.
    const sooner = await new Promise(go => { const t = setTimeout(() => go(false), got ? pause : DOWN_MS); wake = () => { clearTimeout(t); go(true); }; });
    wake = null;
    pause = sooner ? FIRST_MS : Math.min(MOST_MS, pause * 2);
  }
  running = false;
  if (client && !mine.size) { const c = client; client = null; c.release(); }
}
const poke = () => { if (wake) wake(); else if (!running) apart(pump); };

function want(key, ms) {
  return new Promise(settle => {
    const w = { key, turn: false, sent: false, over: false };
    const end = ok => { clearTimeout(t); wants.delete(w); w.over = true; settle(ok); };
    w.done = end;
    const t = setTimeout(() => {
      stats.late++; end(false);
      if (!w.sent && w.turn) { gives.push(turnOf(key)); poke(); }   // one on its way is given back when it answers
    }, ms);
    wants.add(w); poke();
  });
}

function take(key, { waitMs }) {
  const until = performance.now() + waitMs;   // elapsed time, not the date
  return new Promise((settle, fail) => {
    inLine(key, async () => {
      if (!(await want(key, Math.max(1, until - performance.now())))) return settle(null);
      await new Promise(leave => {
        let held = true;
        settle(() => { if (!held) return; held = false; if (mine.delete(key)) { gives.push(key); poke(); } leave(); });
      });
    }, { waitMs }).then(r => { if (!r.ran) { stats.late++; settle(null); } }, fail);
  });
}

module.exports = { take, stats: () => ({ ...stats, held: mine.size, waiting: wants.size, open: client || (side && side.totalCount) ? 1 : 0 }) };
