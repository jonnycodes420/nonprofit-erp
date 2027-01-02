// LOAD-1 · NO REQUEST CAN HOLD THE SITE. Every web request runs inside a
// scope (an AsyncLocalStorage store, opened by middleware() at the top of the
// app), and every connection db.js hands out inside that scope carries the
// scope's statement_timeout. On 4 Nov a fresh org's Donors list took 146 s;
// each refresh left another one running, and /me, /privacy and /home/bundle
// for every org waited 6 to 23 s behind them for the web's ten connections.
//
//   · A statement stops at the scope's limit: 10 s, or a named longer one for
//     the few routes whose single statements are big by nature (LONGER below).
//     The answer is a 503 with one plain sentence, never a hang.
//   · A wait for a connection stops at the same limit, with the same answer,
//     and is counted (stats().checkoutTimeouts, on /health.pool).
//   · A read the browser abandons (a refresh, a closed tab, a navigation) has
//     its running statement cancelled (pg_cancel_backend on a one-connection
//     side pool), and nothing it would have run next is started. A write is
//     never cancelled half way; its statements still stop at the limit.
//   · Work a request starts and does not wait for (an after-change pass) is
//     background once the response has gone: no limit, never cancelled.
// Outside a scope (boot, the worker, the queue's lanes) nothing changes.
"use strict";
const { AsyncLocalStorage } = require("async_hooks");
const HOLD = require("../perf/holders");   // SCALE-4: who held each connection (the Capacity card)
// CI-SPEED-2: loaded on first use (they read this file too) and kept. Every statement asks for all three, and asking
// require() each time was a quarter of a busy server's CPU.
const kept = load => { let m; return () => m || (m = load()); };
const pools = kept(() => require("./pools")), capacity = kept(() => require("../perf/capacity")), changedTables = kept(() => require("./changedTables"));

const DEFAULT_MS = Math.max(1000, Number(process.env.REQUEST_STATEMENT_TIMEOUT_MS) || 10000);
// The named longer limits, and the routes that take them. A limit is per
// statement, so a route that runs many quick statements (a PDF, a page of
// reports) needs none of these; only one statement that reads or writes a
// whole org at once does.
const NAMED = Object.freeze({ default: DEFAULT_MS, report: 30000, export: 120000, bulk: 120000 });
const LONGER = [
  // A whole org's records, written out (Settings → Export, a figure's rows, one person's file).
  [/^\/(org\/export|donors\/export\/|figures\/[^/]+\/export\.csv$|donors\/[^/]+\/export-data$)/, "export"],
  // (INSIGHTS-2: /groups/starters left this list; its counts are one pass, server/groups/starterCounts.js.)
  // A spreadsheet in, or a big set changed at once (import, undo, merge, bulk edit, recompute).
  [/^\/(donors\/import|gifts\/import|grants\/import|history-import\/|sheet-import\/|imports(\/|$)|deposits\/commit|setup\/runs|admin\/orgs\/[^/]+\/setup|data-health\/(bulk-|merge)|donors\/(bulk-|merge)|import-merges|scores\/recompute|journeys\/batches\/|old-reports\/batches\/|photos\/bulk|finance\/imported-deposited)/, "bulk"],
];
const limitFor = (path) => { for (const [re, name] of LONGER) if (re.test(path)) return name; return "default"; };

const TOO_LONG = "This took too long; try again or narrow it.";
// SCALE-6 item 2 · NO REQUEST WAITS LONG FOR A CONNECTION. A request whose statement
// has been waiting on the pool itself for WAIT_MS (3 s) answers 503 "Steward is busy,
// try again." at once, instead of holding the person's screen to the 10 s limit; the
// browser reads it again once (client/src/lib/busyRetry.js). The clock starts when the
// request asks the pool, not while it waits on its own PER_REQUEST places: those are
// its own statements finishing, never a busy pool.
const WAIT_MS = Math.max(250, Number(process.env.CONNECTION_WAIT_MS) || 3000);
const BUSY = "Steward is busy, try again.";
const busyError = () => Object.assign(new Error(BUSY), { code: "busy", status: 503 });
// REPORTS-SPEED-2: a scope may say what took too long (reportLane.js: "This report took too long …").
const tooLong = (sc) => Object.assign(new Error((sc && sc.tooLongMessage) || TOO_LONG), { code: "request_timeout", status: 503 });
const abandoned = () => Object.assign(new Error("The request was closed before it finished."), { code: "request_abandoned", status: 499 });
// 57014 is query_canceled: both a statement_timeout and a pg_cancel_backend.
const isCancel = (e) => !!e && e.code === "57014";

const scopes = new AsyncLocalStorage();
// The main pool's connections web requests hold now. poolPeak counts background work's too (the journey
// check a write sets off, the outbox, the job queue), so it can't say what a person's own reads took; webPeak can.
const webOut = new Set();
const gaveWeb = (client) => { webOut.delete(client); };
const counters = { busyAnswers: 0, backgroundWaits: 0, gaveUp: 0, checkoutTimeouts: 0, statementTimeouts: 0, cancelled: 0, capWaits: 0, overCap: 0, perRequestPeak: 0, personPeak: 0, poolPeak: 0, webPeak: 0, heldMs: 0 };   // heldMs: PROFILE-SPEED-1, web requests' connection time

// SCALE-6 item 2 · THE LAST TWO CONNECTIONS ARE THE WEB'S. In the web process, new work
// outside any request (a background tick, an after-change pass once the answer has
// gone, boot) takes a connection from the main pool only while RESERVE stay free for
// web reads and no request is waiting for one; otherwise it waits its turn, with no
// limit, and is woken by the next release. The worker serves no web reads and keeps its
// whole pool.
//
// FIX-166 · WORK THAT KEEPS ONE CONNECTION IS NOT KEPT WAITING BEHIND WORK THAT DOESN'T. Work with a
// lock or a transaction open that asks for another goes first, and may use one more than new work: nine
// of ten. So one connection is always moving between the holders and each finishes in turn, and the
// tenth is a page's. Before, holders whose request had been answered waited like new work, and eight of
// them each waited for the others until a restart; holders that never had a request took the last two.
//   · A place counts from when it is given (BG.coming), not from when its connection arrives: everyone
//     who asked in the same instant saw the same free room.
//   · Pages alone can keep nine in use. After WAIT_MS, as long as a page waits, a holder joins the pages' own
//     line, as long as background work has fewer than nine. Background work never has all ten. The next page may then
//     wait for as long as the holder needs that connection, which can be a whole transaction.
//   · A wait that can't end stops: a holder that has waited HOLD_WAIT_MS (60 s) gives up as "busy", what it
//     kept is let go, and the others move again. One at a time, a second apart, and never within a second of
//     somebody in the line being let in, so no more fail than must. Counted (stats().gaveUp, on /health) and said in the
//     log ("[conn-hold]"). It should always read zero. New work keeps nothing, so it waits as long as it takes.
const RESERVE = Math.max(0, Number(process.env.WEB_RESERVED_CONNECTIONS ?? 2));
const HOLD_WAIT_MS = Math.max(500, Number(process.env.HOLD_WAIT_MS) || 60000);
const BG = { coming: 0, queue: [], holders: [], timer: null, oneAtATime: 0 };
// The connections kept around this code, innermost first: { sc, open, up }. `open` ends when the connection
// goes back, because work left running (a timer, something nobody waits for) carries this context on and keeps nothing.
const holdingStore = new AsyncLocalStorage();
const keeps = (sc) => { for (let h = holdingStore.getStore(); h; h = h.up) if (h.open && (!sc || h.sc === sc)) return true; return false; };
async function keeping(fn) {
  const h = { sc: scopes.getStore() || null, open: true, up: holdingStore.getStore() || null };
  while (h.up && !h.up.open) h.up = h.up.up;   // what has gone back is let go of here too
  try { return await holdingStore.run(h, fn); } finally { h.open = false; }
}
const gated = (pool) => process.env.STEWARD_PROCESS !== "worker" && RESERVE > 0
  && pool.options && pool.options.max === pools().POOL_MAX;
const inUse = (pool) => pool.totalCount - pool.idleCount + BG.coming;
const roomForBackground = (pool) => (pool.waitingCount || 0) === 0 && inUse(pool) < pool.options.max - RESERVE;
const pagesHold = () => { let n = 0; for (const c of webOut) if (c.__stewardScope && !c.__stewardScope.done) n++; return n; };
function roomForHolder({ pool, since }) {
  const most = pool.options.max - RESERVE + 1;
  return inUse(pool) < most || (Date.now() - since >= WAIT_MS && inUse(pool) - pagesHold() < most);
}
function wakeBackground() {
  while (BG.holders.length && roomForHolder(BG.holders[0])) { BG.coming++; BG.oneAtATime = Math.max(BG.oneAtATime, Date.now() + 1000); BG.holders.shift().go(); }   // the line moved: nobody in it gives up yet
  while (BG.queue.length && roomForBackground(BG.queue[0].pool)) { BG.coming++; BG.queue.shift().go(); }
  if ((BG.queue.length || BG.holders.length) && !BG.timer) BG.timer = setTimeout(() => { BG.timer = null; wakeBackground(); }, 50);
}
async function backgroundConnect(pool) {
  if (!gated(pool)) return pool.connect();
  return new Promise((resolve, reject) => {
    const line = keeps() ? BG.holders : BG.queue;
    const w = { pool, since: Date.now(), over: false, timer: null };
    w.go = () => {
      const before = pool.totalCount - pool.idleCount;
      let counted = true;
      const arrived = () => { if (counted) { counted = false; BG.coming--; } };
      const asked = pool.connect();
      if (pool.totalCount - pool.idleCount > before) arrived();   // a new connection is in the pool's own count at once
      asked.then(c => { arrived(); clearTimeout(w.timer); if (w.over) { c.release(); setImmediate(wakeBackground); } else resolve(c); },
        e => { arrived(); clearTimeout(w.timer); setImmediate(wakeBackground); reject(e); });
    };
    line.push(w);
    wakeBackground();
    if (line.includes(w)) counters.backgroundWaits++;
    if (line !== BG.holders) return;
    const giveUp = () => {
      const wait = BG.oneAtATime - Date.now();
      if (wait > 0) { w.timer = setTimeout(giveUp, wait); return; }   // one has just let go: that may be all the rest need
      BG.oneAtATime = Date.now() + 1000;
      w.over = true;
      const i = line.indexOf(w); if (i >= 0) line.splice(i, 1);
      counters.gaveUp++;
      console.error(`[conn-hold] ${HOLD.asking(scopes.getStore())} gave up: it kept a connection and waited ${Math.round((Date.now() - w.since) / 1000)} s for another. Holding now: ${HOLD.heldNow()}`);
      reject(busyError());
    };
    w.timer = setTimeout(giveUp, HOLD_WAIT_MS);
  });
}

// PROFILE-SPEED-1 · NO ONE REQUEST TAKES THE POOL. A request's statements
// share PER_REQUEST connections (pools.js, default 3). Two Donors list reads
// held all ten of the web's connections between them, because each fanned its
// statements out with Promise.all and every statement took its own. Now the
// fourth waits for one of the request's three to come back, inside the same
// limit and abandon as any wait for a connection. Both pools count.
//
// A connection held for a callback (withClient, withTransaction, the ambient
// transaction, an advisory lock: holding() below) takes a place like any
// other. A connection asked for INSIDE such a callback waits at the front of
// the request's queue, since a single statement holding a place always gives
// it back. It goes past the cap only when every place the request has is a
// held callback, the one case where waiting could never end; that is counted
// (overCap) and said once, by route ("[conn-cap]").
const PER_REQUEST = () => pools().PER_REQUEST_MAX;
const placesOf = sc => sc.places || (sc.places = { used: 0, holders: 0, queue: [] });
// Run fn as `client`'s holder: what fn asks for is nested (see above).
async function holding(fn, client) {
  const sc = scopes.getStore();
  const owns = !!(sc && client && client.__stewardPlace && client.__stewardScope === sc);
  if (!owns) return keeping(fn);
  const pl = placesOf(sc);
  pl.holders++;
  unstick(sc);
  try { return await keeping(fn); } finally { pl.holders--; }
}
// Every place is a held callback: a nested wait could never end, so it goes ahead past the cap.
function unstick(sc) {
  const pl = placesOf(sc);
  if (pl.holders < pl.used) return;
  for (const g of pl.queue.filter(g => g.nested)) { pl.queue.splice(pl.queue.indexOf(g), 1); g.over(); }
}
// POOL-2 item 2 · ONE PERSON'S BUNDLES SHARE ONE SET OF PLACES. Opening Home sends
// four or five bundles at once (the boot's, the shell's, the deck's, the rail's,
// the first reads': client/src/lib/bootReads.js), and each one could hold
// PER_REQUEST places, so one person opening Home held all ten of the web's
// connections (staging, 14 Dec, 1:15 to 1:30 AM: GET /home/bundle, most at once 10,
// every five-minute window) and everyone else's reads waited behind her. A
// bundle now takes its places from its tab's one set (sharePlaces below, keyed by
// org, user and the tab id the client sends), so together they hold PER_REQUEST
// at most, like one request. Keyed by person alone, two staff on one sign-in (the
// nightly load's shape) shared five places and every bundle of theirs slowed.
const people = new Map();   // person key -> places shared by that person's bundles
function sharePlaces(personKey) {
  const sc = live();
  if (!sc || !personKey || sc.personKey) return false;
  if (sc.places && (sc.places.used > 0 || sc.places.queue.length)) return false;   // already holding its own: left as it is
  let pl = people.get(personKey);
  if (!pl) people.set(personKey, pl = { used: 0, holders: 0, queue: [], refs: 0, person: true });
  pl.refs++;
  sc.places = pl; sc.personKey = personKey;
  return true;
}
const forgetPerson = (key, pl) => { if (pl.refs <= 0 && pl.used <= 0 && !pl.queue.length && people.get(key) === pl) people.delete(key); };
function leavePerson(sc) {
  const key = sc.personKey;
  if (!key) return;
  sc.personKey = null;
  const pl = sc.places;
  if (pl && pl.person) { pl.refs--; forgetPerson(key, pl); }
}
function takePlace(sc, wait, go, nested) {
  const pl = placesOf(sc);
  const grant = () => { if (wait.settled) return false; pl.used++; if (pl.person && pl.used > counters.personPeak) counters.personPeak = pl.used; wait.place = true; go(); return true; };
  grant.nested = nested;
  grant.over = () => { if (wait.settled) return; wait.over = true; counters.overCap++; go(); };
  if (pl.used < PER_REQUEST()) return void grant();
  // POOL-2: on a tab's shared places, a statement asked inside a held connection never waits.
  // The places it would wait for can be other requests' statements waiting in Postgres for
  // this one's lock: each waited for the other until the limit (load1-no-jam §4; on CI, a
  // page's /me held for 30 s). Only a request's own places are safe to wait on.
  if (nested && pl.person) return void grant.over();
  counters.capWaits++;
  if (nested) pl.queue.unshift(grant); else pl.queue.push(grant);
  if (nested) unstick(sc);
}
function givePlace(sc) {
  const pl = placesOf(sc);
  pl.used--;
  while (pl.queue.length && pl.used < PER_REQUEST()) if (pl.queue.shift()()) break;
  if (pl.person && pl.refs <= 0) for (const [k, v] of people) if (v === pl) forgetPerson(k, pl);
}

// The scope a query is running in, while its request is still being answered.
function live() { const sc = scopes.getStore(); return sc && !sc.done ? sc : null; }
// FLAKE-3: a read the browser abandoned is done too, but it is not background
// work. A request still in requireAuth when the browser gave up reached its
// route afterwards, found no live scope, and ran its statement with no limit
// and nobody to cancel it (load1-no-jam: 60 s sleeps left running). Nothing an
// abandoned read would run next is started.
function refuseIfAbandoned() { const sc = scopes.getStore(); if (sc && sc.closed) throw abandoned(); }

let _cancelPool = null;
function cancelPool(Pool, options) {
  // One connection, opened only when a read is abandoned and closed after 10 s
  // idle, so the budget (ARCHITECTURE.md) gains at most one, briefly.
  return _cancelPool || (_cancelPool = require("./connectionLost").survive(
    new Pool({ ...options, max: 1, idleTimeoutMillis: 10000, allowExitOnIdle: true }), "cancel"));
}

// The scope's close: cancel what is running, refuse what is waiting.
function close(sc, cancelBackend) {
  if (sc.closed) return;
  sc.closed = true;
  for (const reject of sc.waiting) reject(abandoned());
  sc.waiting.clear();
  const pids = [...sc.held].map(c => c.__stewardPid).filter(Boolean);
  if (!pids.length) return;
  counters.cancelled += pids.length;
  // A held client is released only after its cancel has landed, so the signal
  // can never reach the next request's statement on the same backend.
  sc.cancelling = cancelBackend(pids).catch(err => console.error("[db] cancel failed:", err.message));
}

// Express middleware: open the scope for this request. db.js passes in how a
// backend is cancelled.
function middleware(cancelBackend) {
  return (req, res, next) => {
    // A route called inside the process (a bundle's reads) is part of the
    // request that called it, and keeps that request's scope as it is.
    if (req.__stewardInProcess) return next();
    const name = limitFor(req.path);
    const sc = { limitMs: NAMED[name], limitName: name, read: req.method === "GET" || req.method === "HEAD", route: req.method + " " + req.path,
      closed: false, done: false, timedOut: false, held: new Set(), waiting: new Set(), cancelling: null, req };
    res.on("finish", () => { sc.done = true; HOLD.settle(sc); leavePerson(sc); });
    res.on("close", () => { if (!res.writableFinished && sc.read) close(sc, cancelBackend); sc.done = true; HOLD.settle(sc); leavePerson(sc); });
    // A route that caught the timeout itself and answered 500 with its message
    // still answers 503: the sentence is the same, and the status says "again".
    const json = res.json.bind(res);
    res.json = (body) => { if (sc.timedOut && res.statusCode >= 500) res.status(503); return json(body); };
    scopes.run(sc, next);
  };
}

const poolSays = () => { const p = require("../db/pool").pool; return `of ${p.totalCount} open, ${p.idleCount} idle, ${p.waitingCount} waiting, ${BG.coming} promised`; };
const WAIT_STEP_MS = 250;
function waitOnPool(wait, left, giveUp) {
  const step = Math.min(WAIT_STEP_MS, left);
  wait.poolTimer = setTimeout(() => left > step ? waitOnPool(wait, left - step, giveUp) : giveUp(), step);
}

// A connection from `pool` for the current scope (or none): waits at most the
// scope's limit, carries the scope's statement_timeout, and is tracked so an
// abandon can cancel it. release(client) must be called for every one.
async function checkout(pool) {
  refuseIfAbandoned();
  const sc = live();
  if (!sc) { const c = await align(await backgroundConnect(pool), 0, null); HOLD.took(c, null); return c; }
  const nested = keeps(sc);   // see "NO ONE REQUEST TAKES THE POOL"
  let place = false, over = false;
  const t0 = Date.now();   // SCALE-3: the wait, for the capacity gauge (server/perf/capacity.js)
  const client = await new Promise((resolve, reject) => {
    // One wait: it ends once, by a connection, the limit, or an abandon (close()).
    const wait = { settled: false, timer: null, fail: null, place: false, over: false };
    const end = () => { wait.settled = true; clearTimeout(wait.timer); clearTimeout(wait.poolTimer); sc.waiting.delete(wait.fail); };
    wait.fail = (e) => { if (!wait.settled) { end(); if (wait.place) givePlace(sc); reject(e); } };
    wait.timer = setTimeout(() => { counters.checkoutTimeouts++; sc.timedOut = true; wait.fail(tooLong(sc)); }, sc.limitMs);
    sc.waiting.add(wait.fail);
    // SCALE-6: from here the wait is on the pool. Past WAIT_MS it is "busy" (counted as a
    // wait that gave up, like the limit's), unless the scope's own limit is sooner.
    // Only time in which a connection could have been handed over counts (steps of WAIT_STEP_MS): after this
    // process was busy with its own work for seconds, a timer runs before the free connection's answer is read.
    const go = () => (waitOnPool(wait, Math.min(WAIT_MS, sc.limitMs), () => {
      counters.checkoutTimeouts++; counters.busyAnswers++; sc.timedOut = true; wait.fail(busyError());
    }), pool.connect()).then(c => {
      if (wait.settled) return c.release();
      end(); place = wait.place; over = wait.over; resolve(c);
    }, wait.fail);
    takePlace(sc, wait, go, nested);
  });
  capacity().noteWait(Date.now() - t0);
  if (place) client.__stewardPlace = true;
  if (over && !sc.overCapSaid) {   // PROFILE-SPEED-1: past the cap, because every place was a held callback waiting on this
    sc.overCapSaid = true;
    console.warn(`[conn-cap] ${sc.route || "shared work"} went past ${PER_REQUEST()} connections: every one it held was a callback waiting on another`);
  }
  const busy = pool.totalCount - pool.idleCount;
  if (pool.options && pool.options.max === pools().POOL_MAX) {
    if (busy > counters.poolPeak) counters.poolPeak = busy;
    webOut.add(client);
    if (webOut.size > counters.webPeak) counters.webPeak = webOut.size;
  }
  const aligned = await align(client, sc.limitMs, sc);
  HOLD.took(aligned, sc);
  return aligned;
}
async function align(client, ms, sc) {
  if (sc) changedTables().watch(client);   // LIVE-2: each write statement notes its tables on the scope
  try {
    const needPid = sc && !client.__stewardPid;
    if ((client.__stewardLimit || 0) !== ms || needPid) {
      const r = await client.query(`SET statement_timeout = ${Number(ms) | 0}${needPid ? "; SELECT pg_backend_pid() AS pid" : ""}`);
      if (needPid) client.__stewardPid = r[1].rows[0].pid;
      client.__stewardLimit = ms;
    }
  } catch (e) { gaveWeb(client); if (sc && client.__stewardPlace) { client.__stewardPlace = false; givePlace(sc); } client.release(e); throw e; }
  if (sc) {
    sc.held.add(client); client.__stewardScope = sc; client.__stewardHeldAt = Date.now();
    if (sc.held.size > (sc.peak || 0)) sc.peak = sc.held.size;
    if (sc.held.size > counters.perRequestPeak) counters.perRequestPeak = sc.held.size;
    if (sc.onHeld) sc.onHeld();   // REPORTS-SPEED-2: reportLane counts a report's connections
  }
  return client;
}
// FIX-234 · WORK THAT SETS A STATEMENT LIMIT OF ITS OWN ON A HELD CONNECTION ENDS WITH THIS, never with RESET. RESET means no
// limit, while align() above believes the one it set is still there, so every later request with that limit ran without one.
// If it can't be put back, the connection is marked as unknown (-1 is no scope's limit) and the next checkout sets its own.
// Call it outside a transaction: one that rolls back undoes it, while Steward would believe the limit is there.
async function putLimitBack(client) {
  const ms = client.__stewardLimit || 0;
  client.__stewardLimit = -1;
  try { await client.query(`SET statement_timeout = ${Number(ms) | 0}`); client.__stewardLimit = ms; }
  catch (e) { console.warn("[db] a time limit could not be put back; the next work on this connection sets its own:", e.message); }
}
function release(client, err) {
  HOLD.gave(client);
  gaveWeb(client);
  const sc = client.__stewardScope;
  client.__stewardScope = null;
  setImmediate(wakeBackground);
  if (!sc) return client.release(err);
  sc.held.delete(client);
  if (client.__stewardHeldAt) { counters.heldMs += Date.now() - client.__stewardHeldAt; client.__stewardHeldAt = 0; }
  if (client.__stewardPlace) { client.__stewardPlace = false; givePlace(sc); }
  if (sc.onHeld) sc.onHeld();
  if (sc.cancelling) return void sc.cancelling.then(() => client.release(err));
  client.release(err);
}
// What a query's error becomes: a statement timeout is the plain sentence.
function translate(e) {
  const sc = scopes.getStore();
  if (!isCancel(e) || !sc) return e;
  if (sc.closed) return abandoned();
  sc.timedOut = true; counters.statementTimeouts++;
  return tooLong(sc);
}
// A held client's next statement after an abandon is never started.
function guard() { refuseIfAbandoned(); }

// Work several requests wait on together (one org's Insights): it keeps the
// default limit but is no one request's, so one caller's abandon never
// cancels it for the others.
function shared(fn) {
  if (!scopes.getStore()) return fn();
  const sc = { limitMs: DEFAULT_MS, limitName: "default", read: false, closed: false, done: false, timedOut: false,
    held: new Set(), waiting: new Set(), cancelling: null };
  return scopes.run(sc, fn);
}

// FIX-166: work that is nobody's request, though one may be waiting for it (a journey check). The request's limits and its
// place in line don't reach it: it is background work from its first statement. What it is going to write is said for the
// request first (alsoWrites), because the browser is told by the request's own statements (changedTables.js).
const outside = fn => scopes.exit(fn);
const alsoWrites = tables => changedTables().noteTables(live(), tables);

// A route that needs a named longer limit from here on (LONGER covers most).
function useLimit(name) {
  if (!NAMED[name]) throw new Error(`requestLimits: no limit named ${name}`);
  return (req, res, next) => { const sc = live(); if (sc) { sc.limitMs = NAMED[name]; sc.limitName = name; } next(); };
}

// The app's error handler asks here first: a statement or a wait past its
// limit is a 503 with the plain sentence; an abandoned read has nobody to answer.
function answerError(err, req, res, route) {
  if (err && err.code === "busy") {
    console.warn(`[503] ${req.method} ${route} rid=${req.id || "-"} busy: no connection in ${WAIT_MS} ms (${poolSays()})`);
    if (!res.headersSent) res.status(503).set("Retry-After", "1").json({ error: err.message, code: err.code, sentence: err.message });
    return true;
  }
  if (err && err.code === "request_timeout") {
    console.warn(`[503] ${req.method} ${route} rid=${req.id || "-"} too long`);
    res.status(503).json({ error: err.message, code: err.code });
    return true;
  }
  if (err && err.code === "request_abandoned") {
    // POLISH-14 item 1: said once, as what it is: nobody is waiting for the answer.
    console.warn(`[499] ${req.method} ${route} rid=${req.id || "-"} abandoned: the browser left before it finished`);
    if (!res.headersSent && !res.destroyed) res.status(499).end();
    return true;
  }
  return false;
}

// db.js's cancel: pg_cancel_backend for each pid, on the side pool.
function cancelWith(Pool, options) {
  return (pids) => cancelPool(Pool, options).query("SELECT pg_cancel_backend(p) FROM unnest($1::int[]) p", [pids]);
}

// PROFILE-SPEED-1 · ONE ANSWER PER STATEMENT IN A BUNDLE. A bundle (Home's,
// the profile's) runs a dozen routes inside one GET, and each asks the same
// questions again: opening one profile sent 246 statements, 135 of them
// different (one money sum 21 times). Inside a bundle's request, the same
// read-only statement with the same values is sent once and each caller gets
// its own copy of the rows (server/db/query.js), for at most a second from
// when it was asked: a route that reads again to see a change sees it within
// that second. Nothing is kept past the request.
function memoize() { const sc = live(); if (sc && sc.read && !sc.memo) sc.memo = new Map(); }
function memoFor() { const sc = live(); return sc && sc.memo ? sc.memo : null; }

// TEST_MODE harnesses read the peaks for a window of their own.
function resetPeaks() { counters.heldMs = 0; counters.perRequestPeak = 0; counters.personPeak = 0; counters.poolPeak = 0; counters.webPeak = webOut.size; counters.capWaits = 0; counters.overCap = 0; }
module.exports = { putLimitBack, sharePlaces, peopleSharing: () => people.size, memoize, memoFor, holding, keeping, outside, alsoWrites, resetPeaks, answerError, cancelWith, DEFAULT_MS, NAMED, LONGER, limitFor, TOO_LONG, WAIT_MS, BUSY, RESERVE, HOLD_WAIT_MS, middleware, checkout, release, translate, guard, useLimit, shared,
  cancelPool, live, stats: () => ({ ...counters }), isCancel };
