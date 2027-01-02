// server/auth/signInsEnded.js · FIX-305. A SIGN-IN THAT ENDED IS FORGOTTEN BY EVERY WEB SERVER.
//
// Each server keeps "this sign-in is good" for 30 seconds (sessionCache.js by person, twoFactor.js by browser), so that not
// every click asks the database. With two servers, one signed a browser out and the other let it in until its 30 seconds were up.
//
// forget() is the one way to clear them. Whatever ends a sign-in, takes a person off or changes what their row says calls it in
// its own transaction: Postgres sends the notice as that commits, and not at all if it is rolled back. Every web server that
// hears it drops that person and those browsers, this one at once.
//
// Postgres delivers the notice on its own time, a moment after the commit, so whoever ended the sign-in could be answered while
// another server hadn't heard yet. So forget() is not done until every listening server says it has, or LOST_MS have passed since
// the commit: by then nobody keeps an answer older than it. "Signed out" on the screen is true on every server.
//
//   ONE WEB SERVER (WEB_REPLICAS unset or 1): nobody listens, no connection is opened, and the 30 seconds stay.
//   MORE THAN ONE: each listens, on a connection of its own (counted in server/perf/connectionBudget.js). An answer is kept for 30
//     seconds only while the listener has just been heard from, for LOST_MS when it goes quiet, and not at all once it is known to be down, so a lost notice can't leave a
//     door open. A connection can be dead and say nothing, so the listener is asked every PING_MS.
//   THE WORKER never listens, and answers no browser. It keeps an answer for LOST_MS.
"use strict";
const CHANNEL = "steward_sign_ins", HEARD = "steward_sign_ins_heard", PING_MS = 700, LOST_MS = 2000, CONNECT_MS = 5000;
const LISTENER = [305, 1];   // the shared advisory lock each listener holds: Postgres counts who is listening, and lets go of one that dies
const ME = Math.random().toString(36).slice(2) + process.pid;
const waiting = new Map();   // notice -> { by: the servers that have heard it, check }
const replicas = () => Math.max(1, Number(process.env.WEB_REPLICAS) || 1);
const isWorker = () => String(process.env.STEWARD_PROCESS || "").trim().toLowerCase() === "worker";
const listens = () => replicas() > 1 && !isWorker();

const clears = [];   // what each cache does with { userId, sids, all }
const onForget = fn => { clears.push(fn); };
let round = 0;       // goes up with every clearing, so an answer read before one is never kept after it
const now = () => performance.now();
const clear = what => { round++; for (const fn of clears) fn(what); };

let heard = -Infinity;   // when the listener last answered
// How long an answer may be kept, as of this moment. Asked when it is read, not when it is stored.
// A server that knows its listener is down keeps nothing: it holds no lock either, so nobody waits for it.
const keepMs = ttl => (listens() && heard === -Infinity ? 0 : (!listens() && !isWorker()) || (listens() && now() - heard < LOST_MS) ? ttl : Math.min(ttl, LOST_MS));

// A person's own row (`userId`), and browsers by their sign-in's id (`sids`).
async function forget({ userId = null, sids = [] }) {
  const { query, afterCommit } = require("../db/query");
  const id = ME + ":" + (++sent), by = new Set();   // from before it is sent: an answer can come before the commit's own
  if (listens()) waiting.set(id, { by, check: () => {} });
  const t = setTimeout(() => waiting.delete(id), 120000); if (t.unref) t.unref();   // rolled back: nobody will ever answer
  // A notice is 8,000 bytes at most: two hundred ids each. The last one asks for the answer, and Postgres keeps their order.
  for (let i = 0; i === 0 || i < sids.length; i += 200) {
    const part = sids.slice(i, i + 200);
    if (!userId && !part.length) break;
    await query("SELECT pg_notify(?, ?)", [CHANNEL, JSON.stringify({ u: userId, s: part, id: i + 200 >= sids.length ? id : undefined })]);
  }
  await afterCommit(`sign-in forgotten:${id}`, async () => { clear({ userId, sids }); await heardByAll(id); });
}
let sent = 0;
// Saved: now every server that listens says it has heard. One that is away can't, and is never counted out: WEB_REPLICAS is the
// fewest there are, and while two versions overlap in a deploy there are more.
async function heardByAll(id) {
  if (!listens()) return;   // one web server, or the worker
  const w = waiting.get(id) || { by: new Set() };
  const { query } = require("../db/query");
  await new Promise(resolve => {
    const last = setTimeout(resolve, LOST_MS + 50);
    let need = Infinity;
    w.check = () => { if (w.by.size >= need) { clearTimeout(last); resolve(); } };
    query("SELECT COUNT(DISTINCT pid)::int AS n FROM pg_locks WHERE locktype='advisory' AND granted AND classid=? AND objid=? AND objsubid=2 AND database=(SELECT oid FROM pg_database WHERE datname=current_database())", LISTENER)
      .then(([r]) => { need = Math.max(replicas(), r.n); w.check(); }, () => {});   // not known: the whole time
  });
  waiting.delete(id);
}

// ── THE LISTENER ───────────────────────────────────────────────────────────
let client = null, stopped = true, delay = 250, timer = null, ping = null;
function lost(c, why) {
  if (client !== c) return;
  client = null; heard = -Infinity; clearInterval(ping);
  c.end().catch(() => {});
  if (stopped) return;
  console.error(`[sign-ins] not hearing the other web servers (${why}): no answer is kept until this is back`);
  timer = setTimeout(connect, delay); if (timer.unref) timer.unref();
  delay = Math.min(15000, delay * 2);
}
async function connect() {
  if (stopped) return;
  const { Client } = require("pg");
  let c;
  try { c = new Client({ ...require("../db/pool").pool.options }); } catch (e) { client = c = { end: async () => {} }; return lost(c, e.message); }
  client = c;
  c.on("error", e => lost(c, e.message));
  c.on("end", () => lost(c, "the connection closed"));
  c.on("notification", n => {
    let m = null; try { m = JSON.parse(n.payload); } catch { /* not ours to read: forget everybody */ }
    if (n.channel === HEARD) { const w = m && waiting.get(m.id); if (w) { w.by.add(m.by); w.check(); } return; }
    if (n.channel !== CHANNEL) return;
    clear(m && Array.isArray(m.s) ? { userId: m.u, sids: m.s } : { all: true });
    if (m && m.id) c.query("SELECT pg_notify($1, $2)", [HEARD, JSON.stringify({ id: m.id, by: ME })]).catch(() => {});
  });
  const slow = setTimeout(() => lost(c, "no answer to LISTEN"), CONNECT_MS); if (slow.unref) slow.unref();
  try {
    await c.connect();
    await c.query(`LISTEN ${CHANNEL}`);
    await c.query(`LISTEN ${HEARD}`);
    await c.query("SELECT pg_advisory_lock_shared($1, $2)", LISTENER);
    if (client !== c) return;
    clear({ all: true });   // whatever was missed while nobody listened
    heard = now(); delay = 250;
    let asked = null;
    ping = setInterval(() => {
      if (asked != null) { if (now() - asked > LOST_MS) lost(c, "no answer"); return; }
      const at = asked = now();
      c.query("SELECT 1").then(() => { asked = null; if (client === c) heard = at; }, e => lost(c, e.message));
    }, PING_MS);
    if (ping.unref) ping.unref();
  } catch (e) { lost(c, e.message); } finally { clearTimeout(slow); }
}
function start() { if (!stopped || !listens()) return; stopped = false; connect(); }
async function stop() { stopped = true; clearTimeout(timer); clearInterval(ping); const c = client; client = null; heard = -Infinity; if (c) await c.end().catch(() => {}); }

module.exports = { forget, onForget, keepMs, round: () => round, start, stop, listens, replicas, state: () => ({ listens: listens(), heard: now() - heard < LOST_MS }), CHANNEL, LOST_MS };
