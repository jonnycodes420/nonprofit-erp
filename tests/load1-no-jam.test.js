// battery: solo — it measures time: /me stays under 200 ms while the pool is held.
// LOAD-1 · ONE SLOW PAGE CAN'T SLOW ANYONE ELSE.
//
// On 4 Nov a fresh org's Donors list took 146 s; the user refreshed, every
// refresh left another query running, and /me for every other org waited 6 to
// 23 s behind them. This boots its own server (TEST_MODE, the planted route
// GET /test/slow-sql, a 10-connection pool) and proves:
//   §1 two orgs each open the slow route 10 times and abandon every one
//      after 300 ms: /me from a third org stays under 200 ms for the next
//      8 s, and no planted statement is left running (red on main: the 20
//      sleeps hold all 10 connections for 60 s and /me waits)
//   §2 a caller who does not abandon gets a 503 with the plain sentence at
//      the limit, never a hang, and the statement is gone after it
// Planted: the statement timeout removed (requestLimits.align sets 0) turns
// §2 red; the cancel removed (close() skips cancelBackend) turns §1 red.
// FLAKE-3: a read abandoned while still in requireAuth ran its statement later
// with no limit (requestLimits.refuseIfAbandoned); planted (checkout reads
// live() only, as before), §1 leaves sleeps running on most runs. The suite
// reads Postgres on a pool of its own, counts only statements this run
// started, and cancels every planted sleep in its teardown, pass or fail, so
// one red run never leaves 60 s statements behind for the next.
const { spawn } = require("child_process");
const path = require("path");
const net = require("net");
const bcrypt = require("bcryptjs");
const { Pool } = require("pg");
const { ok, summary } = require("./helpers");

const ROOT = path.join(__dirname, "..");
const RUN = Math.random().toString(36).slice(2, 8);
const ORGS = ["a", "b", "c"].map(k => ({ id: `org_load1j${k}_${RUN}`, email: `staff-${k}-${RUN}@load1j.local` }));
const PW = "loadtest1234";
const LIMIT_MS = 3000;
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// The suite's own pool: two connections, ended in the teardown.
const pool = new Pool({ connectionString: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest", max: 2,
  ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } });
const q = async (sql, args) => (await pool.query(sql, args)).rows;
const PLANTED = `datname = current_database() AND state = 'active' AND query LIKE 'SELECT pg_sleep($1) AS slept%'`;
let runStart = null;   // the database's clock when this run began
// Statements the planted route left running, by the marker only it sends,
// started by this run (an earlier run's leftovers are the teardown's, not ours).
const sleeping = async () => Number((await q(`SELECT COUNT(*)::int AS n FROM pg_stat_activity
  WHERE ${PLANTED} AND query_start >= $1`, [runStart]))[0].n);
let child = null;

(async () => {
  runStart = (await q(`SELECT clock_timestamp() AS t`))[0].t;
  for (const o of ORGS) {
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at)
             VALUES ($1,'Load One Jam',$2,1,'active','team','America/New_York',NOW())`, [o.id, o.id.replace(/_/g, "-")]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Rae Dunn','staff')`,
      [`u_${o.id}`, o.id, o.email, bcrypt.hashSync(PW, 8)]);
  }
  const port = await freePort();
  const BASE = `http://localhost:${port}`;
  child = spawn(process.execPath, ["server.js"], { cwd: ROOT, stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env, PORT: String(port), TEST_MODE: "1", STEWARD_TEST_SLOW_SQL: "1", DB_POOL_MAX: "10",
      REQUEST_STATEMENT_TIMEOUT_MS: String(LIMIT_MS), DISABLE_BACKGROUND_TICKS: "1", STEWARD_PROCESS: "web",
      // What any boot needs, as deploy1-ready's server has it, when the battery's env is not there.
      JWT_SECRET: process.env.JWT_SECRET || "local-test-secret", RESEND_API_KEY: process.env.RESEND_API_KEY || "re_dummy_local",
      FOUNDER_EMAIL: "ops-alerts@load1j.local",   // POLISH-14: the 5xx burst alert is armed (sent to a dead port)
      RESEND_BASE_URL: "http://localhost:9", DB_SSL: process.env.DB_SSL || "disable" } });
  let err = "", unhandled = 0, abandonedLines = 0, burstAlerts = 0;
  child.stderr.on("data", d => { const t = String(d); err = (err + t).slice(-2000);
    unhandled += (t.match(/\[unhandledRejection\]/g) || []).length; abandonedLines += (t.match(/\[499\] GET \/(dashboard\/today|groups\/starters)/g) || []).length;
    burstAlerts += (t.match(/\[ops-alert\] 5xx_burst/g) || []).length; });
  // A shard's machine is busy: the boot gets three minutes, and says so if it never came up.
  let up = false;
  for (let i = 0; i < 360 && !up; i++) { up = (await fetch(`${BASE}/ready`).catch(() => null))?.status === 200; if (!up) await sleep(500); }
  if (!up) throw new Error("the suite's server never became ready: " + (err.split("\n").filter(l => /Error|EADDR|refus/i.test(l)).slice(0, 4).join(" | ") || err.slice(-300)));
  const login = async (email) => (await (await fetch(`${BASE}/auth/login`, { method: "POST",
    headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: PW }) })).json()).token;
  const [ta, tb, tc] = await Promise.all(ORGS.map(o => login(o.email)));
  ok("three orgs signed in", !!(ta && tb && tc), err.slice(-300));
  const auth = (t) => ({ authorization: `Bearer ${t}` });
  await fetch(`${BASE}/me`, { headers: auth(tc) });   // warm

  // ── §1 · twenty abandoned slow reads ────────────────────────────────────
  console.log("\n§1 two orgs abandon the slow route ten times each");
  for (const t of [ta, tb]) for (let i = 0; i < 10; i++) {
    const ac = new AbortController();
    fetch(`${BASE}/test/slow-sql?s=60`, { headers: auth(t), signal: ac.signal }).catch(() => {});
    setTimeout(() => ac.abort(), 300);
  }
  // FIX-65: the peak is the most seen while the reads are open (sampled until they are abandoned at 300 ms), not one
  // look at 150 ms: on a loaded laptop only 4 of the 20 had reached Postgres by then (17 Dec), and the jam was real.
  const fired = performance.now();
  let peak = 0;
  while (performance.now() - fired < 300) { peak = Math.max(peak, await sleeping()); await sleep(20); }
  // FLAKE-3: the 8 s starts once every read is abandoned (300 ms), as the
  // header says. A /me sent at 150 ms waits, rightly, for the ten connections
  // the slow reads still hold (279 ms once in 30 on a busy laptop).
  await sleep(Math.max(0, 400 - (performance.now() - fired)));
  const times = [];
  const until = performance.now() + 8000;
  while (performance.now() < until) {
    const t0 = performance.now();
    const r = await fetch(`${BASE}/me`, { headers: auth(tc), signal: AbortSignal.timeout(20000) }).catch(() => null);
    times.push({ ms: Math.round(performance.now() - t0), status: r && r.status });
    await sleep(100);
  }
  const worst = Math.max(...times.map(x => x.ms));
  ok("the slow statements did start (the jam is real)", peak >= 5, { peak });
  ok("/me from a third org answered 200 every time", times.every(x => x.status === 200), times.filter(x => x.status !== 200).slice(0, 3));
  ok(`/me stayed under 200 ms the whole time (worst ${worst} ms over ${times.length})`, worst < 200, times.slice(0, 12));
  ok("no planted statement is left running", (await sleeping()) === 0, await sleeping());

  // ── §2 · a caller who waits gets the sentence at the limit ──────────────
  console.log("\n§2 a caller who waits");
  const t0 = performance.now();
  const r = await fetch(`${BASE}/test/slow-sql?s=60`, { headers: auth(ta), signal: AbortSignal.timeout(30000) }).catch(e => ({ status: 0, json: async () => ({ error: e.message }) }));
  const ms = Math.round(performance.now() - t0), body = await r.json().catch(() => ({}));
  ok(`answered 503 with the plain sentence (${r.status} after ${ms} ms)`, r.status === 503 && body.error === "This took too long; try again or narrow it.", body);
  ok("at the limit, not at the sleep's end", ms >= LIMIT_MS - 200 && ms < LIMIT_MS + 2500, ms);
  ok("the statement is gone after it", (await sleeping()) === 0);
  const h = await (await fetch(`${BASE}/health`)).json();
  ok("/health.pool counts the cancels and the timeout", h.pool && h.pool.limits && h.pool.limits.cancelled >= 1 && h.pool.limits.statementTimeouts >= 1, h.pool && h.pool.limits);

  // ── §3 · POLISH-14 item 1: leaving Home doesn't throw ──────────────────
  // /dashboard/today fanned out its reads in one Promise.all whose array held an
  // `await` (thanksSince): the reads started before it had no handler while it
  // waited, so an abandoned request left each of them an unhandledRejection
  // (Sentry NODE-34/35, dashboard.js 708/715/735). /groups/starters/:key had the
  // same shape. Red on main: unhandled > 0. Each abandoned read is said once.
  console.log("\n§3 Home's reads, abandoned part way");
  const before = unhandled, alertsBefore = burstAlerts;
  // The alert sends once an hour across processes (ops_alert_marks); clear this
  // scratch database's mark so a burst now would be said, and so seen.
  await q(`DELETE FROM ops_alert_marks WHERE hour_key LIKE '5xx_burst:%'`).catch(() => {});
  // FIX-65: an abort lands after the read has already answered as often as not on a fast, warm machine (20 of 48
  // abandoned on a laptop, 14 Dec), so §3 abandons in rounds of 48 until 25 reads really were abandoned (at most six
  // rounds), instead of counting on one round's timing. The checks below are unchanged.
  const tries = [];
  for (let round = 0; round < 6 && abandonedLines < 25; round++) {
    for (let i = 0; i < 24; i++) {
      for (const path of ["/dashboard/today", "/groups/starters/lapsed"]) {
        const ac = new AbortController();
        tries.push(fetch(`${BASE}${path}`, { headers: auth(tc), signal: ac.signal }).catch(() => {}));
        setTimeout(() => ac.abort(), 2 + (i % 12) * 4);
      }
      await sleep(15);
    }
    await Promise.all(tries); await sleep(1500);
  }
  const whole = await fetch(`${BASE}/dashboard/today`, { headers: auth(tc) });
  ok("an unabandoned /dashboard/today still answers 200", whole.status === 200, whole.status);
  ok(`no unhandled rejection from an abandoned Home read (${unhandled - before})`, unhandled === before, err.slice(-600));
  ok(`each abandoned read is logged as abandoned, at most once (${abandonedLines} lines for ${tries.length} tries)`, abandonedLines >= 1 && abandonedLines <= tries.length, abandonedLines);
  // POLISH-14 item 1 (Jonathan, 27 Nov 04:27 UTC): 25 abandoned reads in ten
  // minutes sent "Steward is returning server errors" with no real 5xx. Red on
  // main: noteServerError counted every route error, a 499 too.
  ok(`at least 25 abandoned reads (${abandonedLines}) send no 5xx burst alert (${burstAlerts - alertsBefore})`, abandonedLines >= 25 && burstAlerts === alertsBefore, { abandonedLines, alerts: burstAlerts - alertsBefore });

  // ── §4 · POOL-2: one tab's shared places never deadlock ────────────────
  // One tab's bundles share five places (requestLimits.sharePlaces). A request inside a held
  // connection (a transaction, an advisory lock) that asks for one more statement waits at the
  // front of the queue, and went past the cap only when every place in use was a held callback.
  // With places shared, the other four can be other requests' plain statements waiting in
  // Postgres for this one's lock: it waited for them, they waited for it, until the limit.
  // On CI that held a page's first reads, /me among them, for 30 s (list3-gaps; the smoke
  // walk's /app/pipeline drew nothing for 8 s). Red before the fix: the holder answers 503 at
  // the limit. Green: all five answer 200 well inside it.
  console.log("\n§4 one tab: a held connection's next statement, four reads waiting on its lock");
  const key = "tab-" + RUN;
  const t4 = performance.now();
  const holder = fetch(`${BASE}/test/shared-lock/hold?key=${key}&ms=400`, { headers: auth(tc) }).then(async r => ({ status: r.status, ms: Math.round(performance.now() - t4) }));
  await sleep(150);
  const waiters = Array.from({ length: 4 }, () => fetch(`${BASE}/test/shared-lock/wait?key=${key}`, { headers: auth(tc) }).then(r => r.status));
  const [h4, ...w4] = await Promise.all([holder, ...waiters]);
  ok(`the holder's next statement went ahead: 200 in ${h4.ms} ms, inside the ${LIMIT_MS} ms limit`, h4.status === 200 && h4.ms < LIMIT_MS - 500, h4);
  ok("…and the four reads waiting on its lock answered 200", w4.every(s => s === 200), w4);
})().catch(e => ok("suite ran", false, e.stack)).finally(async () => {
  if (child) { child.kill("SIGTERM"); await new Promise(r => { child.once("exit", r); setTimeout(r, 8000); }); }
  // A killed server's statements keep running in Postgres: cancel every
  // planted sleep, this run's or a red run's before it.
  const left = await q(`SELECT pg_cancel_backend(pid) AS c FROM pg_stat_activity WHERE ${PLANTED}`).catch(() => []);
  if (left.length) console.log(`  (teardown cancelled ${left.length} planted statement(s))`);
  for (const o of ORGS) {
    await q(`DELETE FROM users WHERE org_id = $1`, [o.id]).catch(() => {});
    await q(`DELETE FROM orgs WHERE id = $1`, [o.id]).catch(() => {});
  }
  await pool.end().catch(() => {});
  summary();
});
