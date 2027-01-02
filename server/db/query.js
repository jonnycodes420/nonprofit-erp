// SPLIT-2: moved VERBATIM from db.js (the query helpers). db.js re-exports it, so no caller changed.
// Each "SPLIT-2 db.js piece N" block is db.js's own text; tests read db.js through
// readSource("db.js"), which puts the pieces back in order.
const { pool, LIMITS: PLAIN_LIMITS, once: plainOnce, onceNoJit } = require("./pool");
const RULE = require("../jobs/connectionRule");
const LOST = require("../shared/connectionLost");   // FIX-197
const { limits: LIMITS, once } = RULE.counted(PLAIN_LIMITS, pool, plainOnce);   // FIX-149: a test counts what a job keeps; prod gets the same two
const { toQuery } = require("./sql");   // REDTEAM-2
const JOB_ACTOR = require("./jobActor");   // AUDIT-3: a background job's writes to tasks carry the job

// SPLIT-2 db.js piece 14

// FIX-52 · AN AMBIENT TRANSACTION. Inside withAmbientTransaction(fn), every
// query() and run() (recordGift's included, unchanged) goes to one client
// inside BEGIN/COMMIT, so a spreadsheet import either lands whole or not at
// all. When fn ends the scope closes: anything still holding the scope after
// that (a fire-and-forget) goes back to the pool. queryOutside/runOutside
// write past it, for progress a reader must see before the commit.
const { AsyncLocalStorage } = require("async_hooks");
// SPLIT-2 end
// SPLIT-2 db.js piece 15
const ambientTx = new AsyncLocalStorage();
// SPLIT-2 end
// SPLIT-2 db.js piece 16
function ambient() { const st = ambientTx.getStore(); return st && st.open ? st.client : null; }
// SPLIT-2 end
// SPLIT-2 db.js piece 17
// FIX-55 · A ROUND TRIP AS PROD PAYS IT. On prod every statement crosses the
// network to the database (about 17 ms on 27 Oct); on the scratch stack it is
// free, so a preview that asks one question per person looked fast here. With
// TEST_MODE and TEST_DB_LATENCY_MS set, each query/run waits that long first,
// and the preview budgets in tests/perf-app.test.js are measured that way.
const TEST_LATENCY_MS = process.env.TEST_MODE === "1" ? Math.max(0, Number(process.env.TEST_DB_LATENCY_MS) || 0) : 0;
// SPLIT-2 end
// SPLIT-2 db.js piece 18
const roundTrip = () => (TEST_LATENCY_MS ? new Promise(r => setTimeout(r, TEST_LATENCY_MS)) : null);
// SPLIT-2 end
// SPLIT-2 db.js piece 19
// FIX-55: how many statements one piece of work sent (TEST_MODE only), so a
// budget can charge each one prod's round trip on a stack where they are free.
const tripCount = new AsyncLocalStorage();
// SPLIT-2 end
// SPLIT-2 db.js piece 20
function countRoundTrips(fn) {
  if (process.env.TEST_MODE !== "1") return fn().then(result => ({ result, trips: null }));
  const st = { n: 0 };
  return tripCount.run(st, fn).then(result => ({ result, trips: st.n }));
}
// SPLIT-2 end
// SPLIT-2 db.js piece 21
const noteTrip = () => { const st = tripCount.getStore(); if (st) st.n++; };
// SPLIT-2 end
// SPLIT-2 db.js piece 22
async function withAmbientTransaction(fn) {
  const client = await LIMITS.checkout(pool);
  const st = { client, open: true, after: new Map() };
  let result;
  try {
    await client.query("BEGIN");
    result = await ambientTx.run(st, () => LIMITS.holding(fn, client));   // PROFILE-SPEED-1: what it asks for besides is nested (requestLimits)
    st.open = false;
    await client.query("COMMIT");
  } catch (e) {
    st.open = false;
    await client.query("ROLLBACK").catch(() => {});
    throw LIMITS.translate(e);
  } finally {
    st.open = false;
    LIMITS.release(client);
  }
  for (const [key, later] of st.after) await afterCommit(key, later);   // FIX-233: saved, and the connection is back
  return result;
}
// SPLIT-2 end
// FIX-233 · WHAT OTHERS WOULD WAIT FOR IS WRITTEN AFTER THE COMMIT. A row many writers share (an organization's one waiting
// job of a name) that a long transaction writes is held until it ends, and everybody else who asks for it waits: a file being
// imported held up every gift typed meanwhile. afterCommit(key, fn) runs fn once the ambient transaction has committed, once a
// key however often it is asked, and not at all when it is rolled back. With no transaction it runs now. What is saved is
// saved: fn's error is logged, never thrown. So fn must be something that is safe to lose if the process stops first (a
// refresh a read or a sweep makes good), never a gift's own work, which stays in the transaction. In a transaction inside
// another it waits for the outer one, whose rows it might otherwise wait for itself.
async function afterCommit(key, fn) {
  if (inAmbientTransaction()) { ambientTx.getStore().after.set(key, fn); return; }
  try { await fn(); } catch (e) { console.error(`[after-commit] ${key}:`, e && e.message); }
}
// SPLIT-2 db.js piece 23
// IMPORT-7: the progress and job writes outside the transaction cross the network too
async function queryOutside(sql, params = []) {
  [sql, params] = toQuery(sql, params);   // REDTEAM-2: a Sql brings its own values (server/db/sql.js)
  if (TEST_LATENCY_MS) await roundTrip();
  noteTrip();
  let i = 0;
  return (await once(pool, sql.replace(/\?/g, () => `$${++i}`), params)).rows;
}
// SPLIT-2 end
// SPLIT-2 db.js piece 24
async function runOutside(sql, params = []) {
  [sql, params] = toQuery(sql, params);   // REDTEAM-2: a Sql brings its own values (server/db/sql.js)
  if (TEST_LATENCY_MS) await roundTrip();
  noteTrip();
  let i = 0;
  return { changes: (await once(pool, sql.replace(/\?/g, () => `$${++i}`), params)).rowCount };
}
// SPLIT-2 end
// PROFILE-SPEED-1: which statements a bundle may answer once. A plain read
// only (SELECT or WITH, nothing that writes, locks or moves a sequence), with
// values that are plain JSON; and a copy per caller, so one route changing its
// rows can never change another's.
const MEMO_MS = 1000;   // how long a bundle shares one statement's answer (query() below)
const READ_ONLY = /^\s*(SELECT|WITH)\b/i;
const NOT_A_PLAIN_READ = /\b(INSERT|UPDATE|DELETE|MERGE|FOR\s+(UPDATE|SHARE|NO\s+KEY|KEY)|nextval|setval|pg_advisory\w*|pg_sleep|random|clock_timestamp|txid_\w+|set_config)\b/i;
function memoKey(text, params) {
  if (!READ_ONLY.test(text) || NOT_A_PLAIN_READ.test(text)) return null;
  try {
    return text + "\u0000" + JSON.stringify(params, (k, v) => {
      if (typeof v === "bigint" || (v && typeof v === "object" && (Buffer.isBuffer(v) || v instanceof Uint8Array))) throw new Error("not plain");
      return v;
    });
  } catch { return null; }
}
// SPEED-7: a value the driver hands back is a Date, a Buffer, or plain JSON (a json/jsonb column, an array), so a plain
// copy is the same copy. structuredClone was 7 times slower and, on a bundle's 30,000-row answers, held the server's one
// thread for up to 434 ms while every other request waited (the load run's stall log).
function copyValue(v) {
  if (v === null || typeof v !== "object") return v;
  if (v instanceof Date) return new Date(v.getTime());
  if (Buffer.isBuffer(v)) return Buffer.from(v);
  if (Array.isArray(v)) { const a = new Array(v.length); for (let i = 0; i < v.length; i++) a[i] = copyValue(v[i]); return a; }
  const o = {};
  for (const k in v) o[k] = copyValue(v[k]);
  return o;
}
const copyRows = list => list.map(r => {
  const o = {};
  for (const k in r) o[k] = copyValue(r[k]);
  return o;
});
// SPLIT-2 db.js piece 25

// Convert SQLite ? placeholders to PostgreSQL $1, $2, ... positional params
async function query(sql, params = []) {
  [sql, params] = toQuery(sql, params);   // REDTEAM-2: a Sql brings its own values (server/db/sql.js)
  let i = 0;
  const pgSql = sql.replace(/\?/g, () => `$${++i}`);
  const tx = ambient();
  const memo = !tx && LIMITS.memoFor();   // PROFILE-SPEED-1: inside a bundle, one answer per statement (requestLimits memoize)
  const key = memo && memoKey(pgSql, params);
  if (key) {
    // An answer is shared for MEMO_MS from when it was asked, then the next ask
    // goes to the database. A route that reads again to see a change (the
    // insights store's wait for its build, server/insights/store.js; the
    // outbox's) sees it within that bound. Shared for the whole request, that
    // wait was handed its first answer every 100 ms for 30 s and the profile
    // never drew (stale1, hotfix1-profile, CI 13 Nov).
    let got = memo.get(key);
    if (got && Date.now() - got.at >= MEMO_MS) got = null;
    if (!got) {
      if (TEST_LATENCY_MS) await roundTrip();
      noteTrip();
      const rows = once(pool, pgSql, params).then(r => r.rows);
      const made = { rows, at: Date.now() };
      memo.set(key, made);
      rows.catch(() => { if (memo.get(key) === made) memo.delete(key); });
      got = made;
    }
    return copyRows(await got.rows);
  }
  if (TEST_LATENCY_MS) await roundTrip();
  noteTrip();
  const job = JOB_ACTOR.actorFor(pgSql);   // AUDIT-3: a job's write to tasks carries the job (server/db/jobActor.js)
  if (!tx) return (await (job ? JOB_ACTOR.onceAs(job, pgSql, params) : once(pool, pgSql, params))).rows;
  LIMITS.guard();
  if (job && pinnedClient()) return (await JOB_ACTOR.onPinnedAs(tx, job, pgSql, params)).rows;   // FIX-149
  try { if (job) await JOB_ACTOR.stampTx(tx, job); const r = await tx.query(pgSql, params); if (job) await JOB_ACTOR.afterTx(tx); return r.rows; } catch (e) { throw LIMITS.translate(e); }
}
// REPORTS-SPEED-2: query() for one big read that must not be JIT-compiled
// (server/db/pool.js onceNoJit). Inside an ambient transaction it is query().
async function queryNoJit(sql, params = []) {
  if (ambient()) return query(sql, params);
  [sql, params] = toQuery(sql, params);
  if (TEST_LATENCY_MS) await roundTrip();
  noteTrip();
  let i = 0;
  return (await onceNoJit(sql.replace(/\?/g, () => `$${++i}`), params)).rows;
}
// SPLIT-2 end
// SPLIT-2 db.js piece 26

async function run(sql, params = []) {
  [sql, params] = toQuery(sql, params);   // REDTEAM-2: a Sql brings its own values (server/db/sql.js)
  if (TEST_LATENCY_MS) await roundTrip();
  noteTrip();
  let i = 0;
  const pgSql = sql.replace(/\?/g, () => `$${++i}`);
  const tx = ambient();
  const job = JOB_ACTOR.actorFor(pgSql);   // AUDIT-3
  if (!tx) return { changes: (await (job ? JOB_ACTOR.onceAs(job, pgSql, params) : once(pool, pgSql, params))).rowCount };
  LIMITS.guard();
  if (job && pinnedClient()) return { changes: (await JOB_ACTOR.onPinnedAs(tx, job, pgSql, params)).rowCount };   // FIX-149
  try { if (job) await JOB_ACTOR.stampTx(tx, job); const r = await tx.query(pgSql, params); if (job) await JOB_ACTOR.afterTx(tx); return { changes: r.rowCount }; } catch (e) { throw LIMITS.translate(e); }
}
// SPLIT-2 end
// SPLIT-2 db.js piece 27

// Transaction helper — acquire a dedicated client, run fn(client) inside BEGIN/COMMIT
// AGENT-2: a client with NO transaction: each statement commits on its own.
// The Agent's run writes through the same routes the screens use, which run on
// the pool; holding a transaction open around them would lock the rows those
// routes then wait for.
async function withClient(fn) {
  const client = await LIMITS.checkout(pool);
  try { return await LIMITS.holding(() => fn(client), client); } catch (e) { throw LIMITS.translate(e); } finally { LIMITS.release(client); }
}
// SPLIT-2 end
// SPLIT-2 db.js piece 28

// LOAD-1: a client-shaped handle (for queryTx/runTx) that takes a connection per statement, for code that
// must not hold one while it waits on something else, as the Agent's run waits on the screens' own routes.
function onThePool(fn) {
  return fn({ query: (text, params) => once(pool, text, params) });
}
// SPLIT-2 end
// SPLIT-2 db.js piece 29

async function withTransaction(fn) {
  const client = await LIMITS.checkout(pool);
  try {
    await client.query("BEGIN");
    const result = await LIMITS.holding(() => fn(client), client);   // PROFILE-SPEED-1
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw LIMITS.translate(e);
  } finally {
    LIMITS.release(client);
  }
}
// SPLIT-2 end
// SPLIT-2 db.js piece 30

// BUILD-27 Part C — serialize a critical section per key across concurrent
// requests using a Postgres SESSION-level advisory lock on a DEDICATED pooled
// client (acquire + release MUST be the same session). Different keys proceed in
// parallel; the same key serializes. Used to make check-then-insert dedup
// (parallel imports, the webhook donor resolve-or-create) race-safe WITHOUT a hard
// unique constraint — donor emails are legitimately non-unique in this product
// (the duplicate-merge tool exists precisely for that), so a UNIQUE(email) is the
// wrong primitive; an advisory lock closes the race without forbidding dupes or
// risking boot failure on already-duplicated data.
// RACE-1 · A WAITER DOES NOT SIT ON A POOL CONNECTION. The pool is 10. Ten
// callers queued on one key each held a connection inside pg_advisory_lock,
// and the holder could not get one for its own queries: ten first gifts of a
// new org at once (ensureOrgLedger's lock) ended in nine statement timeouts.
// A waiter now asks with a short lock_timeout and hands its connection back
// between tries. `giveUpMs` 0 waits as long as it takes, as before.
// FIX-62 · A TRY THAT TIMED OUT MAY STILL HOLD THE LOCK. When the holder lets go in
// the same moment lock_timeout fires, Postgres grants the lock and still raises
// 55P03, and a session lock outlives the failed statement (142 of 890 timeouts in a
// timed test). The connection went back to the pool holding it, and everyone else
// who wanted that person or that org's ledger waited until the pool closed it: a
// 500 after 60 s (race1 on CI, five runs of 8 to 15 Dec). So a try that did not
// win gives back every advisory lock on its connection, which should hold none.
const LOCK_TRY_MS = 150;
async function lockAdvisory(key, { giveUpMs = 0, tryMs = LOCK_TRY_MS } = {}) {
  const deadline = giveUpMs ? Date.now() + giveUpMs : Infinity;
  for (;;) {
    const client = await LIMITS.checkout(pool);
    let got = false;
    try {
      await client.query(`SET lock_timeout = '${Number(tryMs) | 0}ms'`);
      try { await client.query("SELECT pg_advisory_lock(hashtext($1))", [String(key)]); got = true; }
      catch (e) { if (e.code !== "55P03") throw e; }          // lock_not_available: try again
      await client.query(got ? "RESET lock_timeout" : "RESET lock_timeout; SELECT pg_advisory_unlock_all()");
    } catch (e) {
      await client.query("RESET lock_timeout; SELECT pg_advisory_unlock_all()").catch(() => {});
      LIMITS.release(client);
      throw e;
    }
    if (got) return client;
    LIMITS.release(client);
    if (Date.now() > deadline) throw new Error(`advisory lock ${key} not free after ${giveUpMs} ms`);
    await new Promise(r => setTimeout(r, 5 + Math.floor(Math.random() * 20)));
  }
}
async function unlockAdvisory(client, key) {
  try { await client.query("SELECT pg_advisory_unlock(hashtext($1))", [String(key)]); } catch {}
  LIMITS.release(client);
}
async function withAdvisoryLock(key, fn, { giveUpMs = 0 } = {}) {
  const s = ownSession();
  if (s) return lockOn(s, key, fn, { giveUpMs });
  const client = await lockAdvisory(key, { giveUpMs });
  return keepLock(client, key, fn);
}
// FIX-258 · withAdvisoryLock, and fn's own statements and transactions (inOneStep) are on the lock's connection too: it asks for
// no second one. Work that took a turn on one connection and saved on another could, as many at once as the pool has
// connections, each wait for the others. Inside a lock or connection a job already keeps it is withAdvisoryLock.
async function withLockAndWork(key, fn, { giveUpMs = 0 } = {}) {
  if (ownSession()) return withAdvisoryLock(key, fn, { giveUpMs });
  const client = await lockAdvisory(key, { giveUpMs });
  return keepLock(client, key, fn, true);
}
// Run fn while `client` keeps `key`; other locks a job takes inside fn go on the same connection (FIX-149, below).
// `work`: fn's statements are on it too, as in withPinnedClient.
async function keepLock(client, key, fn, work = false) {
  const s = sessionOn(serialized(client), client), k = String(key);
  s.keys.add(k);   // the owner's own key: left work asking for it waits, as anybody else does
  const st = { client: s.client, open: true, pinned: true, session: s };
  try { return await (work ? ambientTx.run(st, () => LIMITS.holding(fn, client)) : lockSessions.run(s, () => LIMITS.holding(fn, client))); }   // PROFILE-SPEED-1
  finally {
    st.open = false;
    await s.client.query("SELECT pg_advisory_unlock(hashtext($1))", [k]).catch(() => { s.broken = true; });
    s.keys.delete(k);
    endSession(s, client);
  }
}
// SPLIT-2 end
// SPLIT-2 db.js piece 31

// FIX-34 · NEVER TWO RUNS AT ONCE. Like withAdvisoryLock, but it does not
// wait: when another run (this instance or another one on the same database)
// holds the key, fn is not called and { skipped: true } comes back.
async function withTryAdvisoryLock(key, fn) {
  const s = ownSession();
  if (s) { const r = await lockOn(s, key, fn, { wait: false }); return r === TAKEN ? { skipped: true } : r; }
  const client = await LIMITS.checkout(pool);
  let got = false;
  try {
    const r = await client.query("SELECT pg_try_advisory_lock(hashtext($1)) AS ok", [String(key)]);
    got = r.rows[0] && r.rows[0].ok === true;
  } finally { if (!got) LIMITS.release(client); }
  return got ? keepLock(client, key, fn) : { skipped: true };
}
// SPLIT-2 end
// SPLIT-2 db.js piece 32

// Like query() / run() but bound to a specific pg client (for use inside withTransaction)
function queryTx(client, sql, params = []) {
  [sql, params] = toQuery(sql, params);   // REDTEAM-2: a Sql brings its own values (server/db/sql.js)
  let i = 0;
  const pgSql = sql.replace(/\?/g, () => `$${++i}`);
  const job = JOB_ACTOR.actorFor(pgSql);   // AUDIT-3: inside a job's transaction, its task writes carry the job
  if (job) return JOB_ACTOR.stampTx(client, job).then(() => client.query(pgSql, params)).then(async r => { await JOB_ACTOR.afterTx(client); return r.rows; });
  return client.query(pgSql, params).then(r => r.rows);
}
// SPLIT-2 end
// SPLIT-2 db.js piece 33
function runTx(client, sql, params = []) {
  [sql, params] = toQuery(sql, params);   // REDTEAM-2: a Sql brings its own values (server/db/sql.js)
  let i = 0;
  const pgSql = sql.replace(/\?/g, () => `$${++i}`);
  const job = JOB_ACTOR.actorFor(pgSql);   // AUDIT-3: inside a job's transaction, its task writes carry the job
  if (job) return JOB_ACTOR.stampTx(client, job).then(() => client.query(pgSql, params)).then(async r => { await JOB_ACTOR.afterTx(client); return ({ changes: r.rowCount }); });
  return client.query(pgSql, params).then(r => ({ changes: r.rowCount }));
}
// SPLIT-2 end

// SPEED-2: a transaction's statements cross the network too. countedClient
// wraps a transaction's client so each statement it sends waits
// TEST_DB_LATENCY_MS and is counted by countRoundTrips (TEST_MODE only; on
// prod it is the same client, untouched). The merge uses it, so the merge's
// budget in tests/perf-app.test.js charges every statement it sends.
function countedClient(client) {
  if (process.env.TEST_MODE !== "1") return client;
  return { query: async (...a) => { if (TEST_LATENCY_MS) await roundTrip(); noteTrip(); return client.query(...a); } };
}

// RACE-1 · server/shared/personLock.js needs to know whether it is inside an ambient transaction.
function inAmbientTransaction() { const st = ambientTx.getStore(); return !!(st && st.open && !st.pinned); }
// SCALE-4 · ONE CONNECTION FOR A BACKGROUND PASS. Inside withPinnedClient(fn)
// every query() and run() goes to one client, each statement committing on its
// own (no BEGIN: nothing is held open across an org), and querySetwise takes
// the same client (pools.js). Statements fn sends at once queue on that one
// connection instead of taking the pool. The nightly number check runs each
// org this way (numberCheck.js), so it never holds more than one connection.
// Statements sent at once wait their turn here, not inside pg (which warns on
// a query sent while another runs); turn(fn) runs fn(client) with nothing between.
function serialized(client) {
  let chain = Promise.resolve();
  const turn = (fn) => { const p = chain.then(() => fn(client)); chain = p.catch(() => {}); return p; };
  return { query: (text, params) => turn(c => c.query(text, params)), turn };
}
async function withPinnedClient(fn) {
  const client = await LIMITS.checkout(pool);
  const one = serialized(client);
  const st = { client: one, open: true, pinned: true, session: sessionOn(one, client) };
  try { return await ambientTx.run(st, () => LIMITS.holding(fn, client)); }
  catch (e) { throw LIMITS.translate(e); }
  finally { st.open = false; endSession(st.session, client); }
}

// FIX-149 · A JOB KEEPS ONE CONNECTION, HOWEVER MANY LOCKS IT TAKES. A lock lives on its connection, and the work asked
// for a second one, so a lock inside a lock was two kept and a third asked for. The worker has five for four jobs: two
// organizations making year-end statements at once kept all five, each waiting for one more, until a restart
// (server/jobs/connectionRule.js has the rule and why it is enough).
//
//   withPinnedLock(key, fn)  the lock AND the work on one connection: it asks for nothing more. While somebody else has
//                            the lock, the connection goes back between tries. { wait: false }: one try, { skipped: true }
//                            when it is taken. { giveUpMs }: throws after that long.
//   a lock inside a lock     in a job, or on a pinned connection, it goes on the connection already kept. The web keeps a
//                            connection a lock, as it did.
//
// Postgres lets one session take the same lock twice, so two asks for one key on one session take turns here (s.keys).
// Work left running when the owner ends (a fire-and-forget) keeps the connection until its own lock is let go.
const lockSessions = new AsyncLocalStorage();
const TAKEN = Symbol("lock taken");
function sessionOn(client, connection) {
  const s = { client, open: true, keys: new Set(), broken: false, free: null, outer: lockSessions.getStore() };
  LOST.keeps(connection, s.keys);   // FIX-197: so the log can say that a dropped connection kept a lock
  return s;
}
// FIX-197 · IS THE LOCK STILL OURS? Work whose lock is on another connection carries on when that connection drops, and
// somebody else can take the lock meanwhile. Where nothing in the database stops the second one, the work asks this just
// before the step that can't be taken back. It asks each lock's own connection, and throws when one is gone.
async function lockKept() {
  for (let s = lockSessions.getStore(); s; s = s.outer) {
    if (s.open && s.keys.size) await s.client.query("SELECT 1").catch(e => { throw new Error(`the lock this work kept is gone (${e.message}), so it stopped`); });
  }
}
function endSession(s, client) {
  s.open = false;
  // After what was already asked on it, or that would run inside the next owner's transaction. One that could not let a
  // lock go is closed, never reused.
  s.free = () => s.client.turn(() => LIMITS.release(client, s.broken || undefined));
  if (!s.keys.size) s.free();
}
function ownSession() {
  const st = ambientTx.getStore();
  if (st && st.open && st.pinned) return st.session;
  const s = lockSessions.getStore();
  return s && s.open && RULE.inJob() ? s : null;
}
async function lockOn(s, key, fn, { wait = true, giveUpMs = 0 } = {}) {
  const k = String(key), deadline = giveUpMs ? Date.now() + giveUpMs : Infinity;
  for (let pause = 10; ; pause = Math.min(LOCK_TRY_MS, pause * 2)) {
    if (!s.open) return wait ? withAdvisoryLock(key, fn, { giveUpMs }) : TAKEN;   // its owner ended while this waited
    if (!s.keys.has(k)) {
      s.keys.add(k);
      let got = false;
      try {
        got = (await s.client.query("SELECT pg_try_advisory_lock(hashtext($1)) AS ok", [k])).rows[0].ok === true;
        if (got) return await LIMITS.keeping(fn);   // FIX-166: left work keeps the connection while it has its lock
      } finally {
        if (got) await s.client.query("SELECT pg_advisory_unlock(hashtext($1))", [k]).catch(() => { s.broken = true; });
        s.keys.delete(k);
        if (!s.open && !s.keys.size) s.free();
      }
    }
    if (!wait) return TAKEN;
    if (Date.now() > deadline) throw new Error(`advisory lock ${k} not free after ${giveUpMs} ms`);
    await new Promise(r => setTimeout(r, pause + Math.floor(Math.random() * 10)));
  }
}
async function withPinnedLock(key, fn, { wait = true, giveUpMs = 0 } = {}) {
  // Inside an open transaction the work must see what it wrote, so it stays there and the lock is beside it, as before.
  if (inAmbientTransaction()) return wait ? withAdvisoryLock(key, fn, { giveUpMs }) : withTryAdvisoryLock(key, fn);
  const deadline = giveUpMs ? Date.now() + giveUpMs : Infinity;
  for (let pause = 10; ; pause = Math.min(LOCK_TRY_MS, pause * 2)) {
    const tryIt = () => lockOn(ownSession(), key, fn, { wait: false });
    const r = await (pinnedClient() ? tryIt() : withPinnedClient(tryIt));
    if (r !== TAKEN) return r;
    if (!wait) return { skipped: true };
    if (Date.now() > deadline) throw new Error(`advisory lock ${key} not free after ${giveUpMs} ms`);
    await new Promise(res => setTimeout(res, pause + Math.floor(Math.random() * 10)));
  }
}
function pinnedClient() { const st = ambientTx.getStore(); return st && st.open && st.pinned ? st.client : null; }
// FIX-192 · A FEW WRITES THAT BELONG TOGETHER, wherever the caller is. On a connection a job keeps (withPinnedLock) the
// transaction is on THAT one, in one turn, so nothing else sent on it lands inside; asking for a second is how statement
// runs froze (FIX-149). Already inside a transaction, it is that one's work. Otherwise withAmbientTransaction.
async function inOneStep(fn) {
  if (inAmbientTransaction()) return fn();
  const kept = ambientTx.getStore();
  if (!pinnedClient()) return withAmbientTransaction(fn);
  const after = new Map();
  const result = await kept.client.turn(async client => {
    const st = { client, open: true, after };
    try {
      await client.query("BEGIN");
      const made = await ambientTx.run(st, fn);
      st.open = false;
      await client.query("COMMIT");
      return made;
    } catch (e) {
      st.open = false;
      await client.query("ROLLBACK").catch(() => { kept.session.broken = true; });   // never handed on half way through one
      throw LIMITS.translate(e);
    }
  });
  for (const [key, later] of after) await afterCommit(key, later);   // FIX-233: saved, and the turn is over, so it can use the connection
  return result;
}
// IMPORT-14: the ambient transaction's client, for a helper that takes one (personTrash.bringPeopleBack)
const ambientClient = ambient;
// FIX-258 · Work that may fail without taking the transaction it is in with it (a timeline line). Outside one it just runs.
// It still throws: whoever calls it decides what its failure means.
let asides = 0;
async function aside(fn) {
  if (!inAmbientTransaction()) return fn();
  const c = ambientClient(), name = `aside_${++asides}`;
  await c.query(`SAVEPOINT ${name}`);
  try { const r = await fn(); await c.query(`RELEASE SAVEPOINT ${name}`); return r; }
  catch (e) { await c.query(`ROLLBACK TO SAVEPOINT ${name}`); throw e; }
}
// inOneStep, and it really is saved. Postgres answers COMMIT without an error when a statement inside failed and somebody
// swallowed it: everything is rolled back and the caller says it was done. The last question here fails instead.
const inOneSave = fn => inOneStep(async () => { const r = await fn(); await query("SELECT 1"); return r; });
module.exports = { afterCommit, aside, withLockAndWork, inOneSave, lockKept, copyRows, ambientClient, inOneStep, withPinnedClient, withPinnedLock, pinnedClient, queryNoJit, inAmbientTransaction, lockAdvisory, unlockAdvisory, countedClient, countRoundTrips, withAmbientTransaction, queryOutside, runOutside, query, run, withClient, onThePool, withTransaction, withAdvisoryLock, withTryAdvisoryLock, queryTx, runTx };
