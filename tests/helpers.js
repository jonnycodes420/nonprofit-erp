// Shared helpers for the scripted verification suites in tests/.
// These run against a LOCAL scratch server + Postgres — never production.
// See tests/README.md for the setup recipe.

const BASE = process.env.BASE || "http://localhost:5601";
const { drainQueue: drainQueueWith } = require("./lib/drainQueue");   // JOBS-1
const { dbHost } = require("../scripts/lib/dbHost");
if (!/localhost|127\.0\.0\.1/.test(BASE)) {
  console.error("Refusing to run: BASE must be localhost (got " + BASE + ")");
  process.exit(1);
}

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra !== undefined ? " — " + JSON.stringify(extra)?.slice(0, 400) : "")); }
}
function summary() {
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

// SEC-1 — a super-admin ALWAYS uses two-factor, with no switch and no test
// bypass. A fixture super-admin signing in for the first time is sent to
// setup, so the helper does what a person does: setup, one good authenticator
// code, and it keeps the ten recovery codes this process was shown, to answer
// the code step on that account's later sign-ins. Nothing about the server is
// relaxed for tests.
const RECOVERY = new Map();   // email -> [recovery codes not yet used]
async function login(email, password = "loadtest1234") {
  const post = (body, tok) => fetch(BASE + (tok ? "/me/mfa/" + body.__path : "/auth/login"), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(tok ? { Authorization: "Bearer " + tok } : {}) },
    body: JSON.stringify(tok ? body.payload : body),
  }).then(r => r.json());
  const key = String(email).toLowerCase();
  let j = await post({ email, password });
  if (j.mfaSetupRequired && j.token) {
    const TOTP = require("../server/auth/totp");
    const st = await post({ __path: "setup", payload: {} }, j.token);
    const code = TOTP.hotp(st.secret, Math.floor(testNow() / 30000));
    const en = await post({ __path: "enable", payload: { code } }, j.token);
    if (!en.token) throw new Error("two-factor setup failed for " + email + ": " + JSON.stringify(en));
    RECOVERY.set(key, [...(en.recoveryCodes || [])]);
    return en.token;
  }
  if (j.error === "mfa_required" && (RECOVERY.get(key) || []).length) {
    j = await post({ email, password, code: RECOVERY.get(key).shift() });
  }
  if (!j.token) throw new Error("login failed for " + email + ": " + JSON.stringify(j));
  return j.token;
}

// Returns { status, body (parsed json or raw text), ms, bytes }
let autoSettleImports = true;   // FIX-37, see api() below
function importAutoSettle(on) { autoSettleImports = !!on; }
// IMPORT-14 item 6: a file's fund the org doesn't have is now a question that
// holds Import. Before it, the one reader made every such fund unasked, and the
// suites written then import files naming funds a fresh test org never had. A
// preview or commit sent without answers.newFunds answers "Create all", the one
// click she would give; a body that names newFunds (even {}) is sent as written,
// which is how tests/lib/import14/funds.js tests the question itself.
const SHEET_IMPORT_PATH = /^\/sheet-import\/(understand|commit)\b/;
const withFundsAnswered = (method, path, body) => (method === "POST" && SHEET_IMPORT_PATH.test(path) && body && typeof body === "object"
  && !(body.answers && Object.prototype.hasOwnProperty.call(body.answers, "newFunds")) ? { ...body, answers: { ...(body.answers || {}), newFunds: "create" } } : body);
let autoDrain = true;   // JOBS-1, see api() below; a suite watching the queue run turns it off
function queueAutoDrain(on) { autoDrain = !!on; }
async function api(method, path, token, body0) {
  const body = withFundsAnswered(method, path, body0);
  const t0 = performance.now();
  const r = await fetch(BASE + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  const ms = performance.now() - t0;
  let parsed = text;
  try { parsed = JSON.parse(text); } catch {}
  // FIX-37: an import's recent gifts are written behind the screen after it
  // answers. Every suite reads them as written, so an import call waits for
  // that work here (`ms` stays the request's own time). The FIX-37 suite,
  // which watches the work run, turns this off with importAutoSettle(false).
  if (autoSettleImports && method === "POST" && r.status === 200 && parsed && parsed.recentQueued > 0
      && /^\/(donors\/import-combined|gifts\/import-history)\b/.test(path)) {
    await importWorkSettled().catch(() => null);
  }
  // JOBS-1: what follows a write (a gift's thank-you draft, its journeys, the
  // after-change step) runs on the queue after the answer. A suite reads it as
  // done, so a write waits here for it (tests/lib/drainQueue.js), as an import
  // waits for its recent gifts above.
  if (autoDrain && method !== "GET" && method !== "HEAD" && r.status < 500) await drainQueueWith(q, { background: false }).catch(() => null);   // TIDY-1: never waits out an import mid-run
  return { status: r.status, body: parsed, text, ms: Math.round(ms), bytes: Buffer.byteLength(text) };
}

// Wire-size measurement: node fetch transparently gunzips, so this uses raw
// http to see what actually crosses the network (content-encoding + bytes).
const http = require("http");
const { testNow, civilDay } = require("./clock");
function wireSize(path, token) {
  return new Promise((resolve, reject) => {
    const u = new URL(BASE + path);
    const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, headers: { "Accept-Encoding": "gzip", ...(token ? { Authorization: "Bearer " + token } : {}) } }, res => {
      let bytes = 0;
      res.on("data", c => { bytes += c.length; });
      res.on("end", () => resolve({ bytes, encoding: res.headers["content-encoding"] || "identity", status: res.statusCode }));
    });
    req.on("error", reject);
    req.end();
  });
}

// Direct DB access for fixture setup — LOCAL scratch Postgres only.
const DB_URL = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
if (!/localhost|127\.0\.0\.1/.test(DB_URL)) {
  console.error("Refusing to run: DATABASE_URL must be localhost (got " + dbHost(DB_URL) + ")");
  process.exit(1);
}
let _pool = null;
function db() {
  if (!_pool) {
    const { Pool } = require("pg");
    _pool = new Pool({ connectionString: DB_URL, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } });
  }
  return _pool;
}
const q = (sql, params) => db().query(sql, params).then(r => r.rows);
// FIX-88: a suite that booted server.js in its own process runs the job queue too, and process.exit would leave the job it held
// "running" for ten minutes, with every later write waiting on it. It stops as a deploy does: finish or hand back, then go.
async function closeDb() {
  const jobs = require.cache[require.resolve("../server/jobs/jobQueue")];
  if (jobs) await jobs.exports.stop({ graceMs: 2000 }).catch(() => {});
  if (_pool) await _pool.end();
}

// ── Local mock ports (BUILD-72) ────────────────────────────────────────────
// Every suite that stands up its own Resend mail sink or Stripe mock binds
// THESE, never a bare literal, so a machine running a second product's dev
// stack (which is how this collided) can move them with one env var instead of
// editing twenty files. Defaults are the historical values, so the run-all
// recipe, tests/README.md and ci.yml keep working unchanged.
const SINK_PORT        = Number(process.env.SINK_PORT || 5602);
const STRIPE_MOCK_PORT = Number(process.env.STRIPE_MOCK_PORT || 5603);
// BUILD-90 — the PLATFORM-billing Stripe mock. Separate from STRIPE_MOCK_PORT
// because the two Stripe clients are deliberately independent (stripeKeys.js)
// and a suite may need both up at once. The server reaches it through
// STRIPE_BILLING_API_BASE, the billing twin of STRIPE_API_BASE.
const BILLING_MOCK_PORT = Number(process.env.BILLING_MOCK_PORT || 5604);

// The server's "today" is the ORG's civil date (orgTime.js, default
// America/New_York) — a test that stamps a gift with UTC-today submits a
// FUTURE date every evening after 8pm Eastern and the import refuses it.
// Tests that date something "today" must use the same civil clock.
const civilToday = () => civilDay();

// N days from the ORG's civil today, as a civil date. THE ONE OF THESE, because
// four suites had written their own and all four were wrong the same way.
//
// CI #297 is what this is for. Each of those four helpers carried a comment
// warning against `toISOString()` — "after 8pm Eastern the UTC calendar has
// already turned over" — and then fixed it by reading the MACHINE's local
// calendar parts, on the stated assumption that the machine is New York. True on
// a developer's laptop, false on a UTC CI runner: at 20:30 EDT the runner's own
// calendar had already turned over and every expected date was a day out while
// the server was right. Four suites failed and the product was innocent in all
// four.
//
// The arithmetic is done in UTC on purpose, but only AFTER the base day has been
// taken from the org's zone — so no daylight-saving transition can move a civil
// day count. Adding days to a zoned Date is what breaks across a DST boundary
// (BUILD-94 paid for that); adding days to a bare calendar date cannot.
const civilPlusDays = (n) => {
  const [y, m, d] = civilToday().split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + Number(n || 0))).toISOString().slice(0, 10);
};

// ── BUILD-84 census — A GUARD OVER A PAYLOAD WALKS IT ─────────────────────
// `JSON.stringify(payload).includes(x)` throws away every boundary the
// structure provides and then asks a question about letters. That is how a
// leak guard searching for the figure "600" matched inside the server-minted
// id `imp_6e5600ab` and red-lit CI on a docs-only push (FIX-3, 10 Sep). These
// walk the LEAVES, with type awareness, so a number is compared as a number
// and an id is compared as an id.
//
// The rule and the implementation live ONCE, in shared/textMatch.js; this is
// the CommonJS door onto it (the suites are CJS, that module is ESM). Loaded
// lazily and memoised — every suite here is already async.
let _textMatch = null;
async function textMatch() { return _textMatch || (_textMatch = await import("../shared/textMatch.js")); }

// leaks(payload, needles) → the offending [path, value] pairs, or []. Each
// needle is {text} (a phrase, matched inside a STRING leaf with token
// boundaries), {exact} (a leaf that IS this string), {number} (a leaf that IS
// this number, as a number or a numeric string), or {raw} (a literal substring
// inside a string leaf — for markers like ";base64," and "youtube.com/watch"
// that are not words and have no tokens to respect). `skipIds` keeps the two
// kinds of value that legitimately carry random digits out of the way.
async function leaks(payload, needles, { skipIds = true } = {}) {
  const { findLeaf, containsTokenRun } = await textMatch();
  const found = [];
  const isIdish = (v, path) => /(^|\.)id$|Id$|_id$/.test(String(path || "")) || /^[a-z]{2,6}_[0-9a-f]{6,}$/.test(String(v));
  for (const n of needles) {
    const hit = findLeaf(payload, (v, path) => {
      if (typeof v === "number") return n.number !== undefined && v === n.number;
      if (typeof v !== "string") return false;
      if (n.number !== undefined) return /^-?\d+(\.\d+)?$/.test(v.trim()) && Number(v) === n.number;
      if (skipIds && (isIdish(v, path) || v.startsWith("data:"))) return false;
      if (n.exact !== undefined) return v === n.exact;
      if (n.raw !== undefined) return v.includes(n.raw);
      return containsTokenRun(v, n.text);
    });
    if (hit) found.push([hit.path, String(hit.value).slice(0, 80), JSON.stringify(n)]);
  }
  return found;
}

// ── WAITING FOR MAIL, NOT FOR A NUMBER OF MILLISECONDS ─────────────────────
// A donor-account lifecycle email is sent OUT OF BAND: the route answers
// {received:true} and the send lands afterwards. Measured on a developer Mac
// under load it arrives ~1.8s after the response; on CI's runner it is inside
// 500ms. A suite that sleeps a fixed 500ms and then reads the mailbox is
// therefore green on one machine and red on the other while the product is
// identical - which is exactly what happened (three suites red locally, the
// same three green in CI).
//
// `waitFor` polls for the thing the assertion actually needs. It returns the
// first truthy value, or null on timeout, so the caller's own assertion still
// reports the failure in its own words.
async function waitFor(fn, { timeout = 10000, interval = 50 } = {}) {
  const deadline = testNow() + timeout;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (testNow() >= deadline) return null;
    await new Promise(r => setTimeout(r, interval));
  }
}

// FIX-37 · an import's recent gifts are written behind the screen, after the
// request answers. A suite that reads them waits for the work to finish: for
// one org, or for every org when none is named. Null on timeout.
async function importWorkSettled(orgId = null, { timeout = 60000 } = {}) {
  const settled = await waitFor(async () => {
    const [r] = await q(`SELECT COUNT(*)::int AS n FROM import_recent_jobs
                          WHERE ($1::text IS NULL OR org_id = $1) AND (status = 'running' OR (status = 'done' AND finished_at IS NULL))`, [orgId]);
    return r && r.n === 0;
  }, { timeout, interval: 100 });
  // JOBS-1: and what follows the gifts it wrote (their thank-you drafts).
  if (settled) await drainQueueWith(q, { orgId, timeout });
  return settled;
}

// The twin, for asserting something did NOT arrive. A negative needs a wait
// LONGER than a real delivery takes, or it proves nothing: at 500ms against a
// 1.8s delivery, "no email was sent" passes even when one was. Waiting is the
// only honest option - there is no event for "nothing is going to happen".
const NEGATIVE_MAIL_WAIT_MS = Number(process.env.NEGATIVE_MAIL_WAIT_MS || 4000);
const settleNegative = () => new Promise(r => setTimeout(r, NEGATIVE_MAIL_WAIT_MS));

// SEND-GATE-2: every email type starts off for every org. A suite that needs
// automatic mail to go turns the types on for its fixture org, for chosen
// donors (its people are set to Always include, the old switch on).
const ALL_MAIL_TYPES = require("../server/mail/mailTypes").TYPES.map(t => t.key);
async function mailTypesOn(orgId, audience = "chosen", keys = ALL_MAIL_TYPES) {
  await q(`INSERT INTO org_mail_types (org_id, type_key, is_on, audience, set_at, set_by_name, created_by, created_by_name)
           SELECT $1, k, true, $2, NOW(), 'test fixture', 'system:test', 'test' FROM unnest($3::text[]) k
           ON CONFLICT (org_id, type_key) DO UPDATE SET is_on = true, audience = EXCLUDED.audience`, [orgId, audience, keys]);
}
// FIX-308: one email goes once a minute at the most, so a test that sends it again on purpose says so: a minute goes by.
async function aMinuteLater(orgId) {
  await q(`UPDATE send_confirms SET created_at = created_at - INTERVAL '61 seconds', outcome_at = outcome_at - INTERVAL '61 seconds' WHERE org_id = $1`, [orgId]);
}
async function mailTypesOnForDonor(donorId) {
  const [d] = await q(`SELECT org_id FROM donors WHERE id = $1`, [donorId]);
  if (d) await mailTypesOn(d.org_id);
}

// FIX-57: an in-process suite waits for the server's own readiness check
// (GET /ready: schema built, database answering), never a fixed sleep. A
// 3.5 s "boot DDL settles" went red under load ("Database initializing").
// FLAKE-5: and a server in this same process stops closing kept-alive sockets on
// its own timer before the first request (tests/lib/inProcessServer.js says why).
async function untilReady({ base = process.env.BASE || BASE, tries = 1200 } = {}) {
  const { noServerSideIdleClose } = require("./lib/inProcessServer");
  let last = "it never answered";
  for (let i = 0; i < tries; i++) {   // 100 ms apart: two minutes, counted, not read off the clock
    noServerSideIdleClose(base);
    const r = await fetch(base + "/ready").then(x => x.json()).catch(() => null);
    if (r) last = JSON.stringify(r);
    if (r && r.ready) return true;
    await new Promise(res => setTimeout(res, 100));
  }
  throw new Error(`the server never became ready at ${base}: ${last}`);   // /ready names what it waits for
}

const drainQueue = (opts) => drainQueueWith(q, opts);
// SENDS-1: Atlas proposes and writes nothing until Save. A suite that drives
// Atlas to write (a call, a reminder, a draft) asks, then presses Save on the
// proposal, and reads the request as it stands after the Save. `path` is
// "/atlas" or "/atlas/<id>/answer".
// `edits(items)` may return her edits (e.g. a draft's "remind me" ticked).
async function atlasSaved(token, body, path = "/atlas", edits = null) {
  const r = await api("POST", path, token, body);
  const req = r.body && r.body.request;
  if (!req || !req.proposal || req.proposal.savedAt) return r;
  const s = await api("POST", `/atlas/${req.id}/save`, token, { proposalId: req.proposal.id, items: edits ? edits(req.proposal.items) : undefined });
  return s.body && s.body.request ? { ...r, body: { ...r.body, request: s.body.request }, saveStatus: s.status } : r;
}

module.exports = { aMinuteLater, atlasSaved, drainQueue, queueAutoDrain, untilReady, mailTypesOn, mailTypesOnForDonor, BASE, ok, summary, login, api, wireSize, q, closeDb, SINK_PORT, STRIPE_MOCK_PORT, BILLING_MOCK_PORT, civilToday, civilPlusDays, textMatch, leaks, waitFor, importWorkSettled, importAutoSettle, settleNegative, NEGATIVE_MAIL_WAIT_MS };

// ── GTM-1a A · A BROWSER LEG MAY NOT SKIP WHERE IT IS REQUIRED ─────────────
// Both browser suites SKIP cleanly when Playwright or a localhost-API dist is
// missing, and that is right on a laptop that has neither. In CI it was a
// hole: CI had no Playwright, so smoke-walk ran 104 assertions here and 0
// there, hotfix1-profile 49 and 38, and the count ratchet was taught to
// EXEMPT a suite that skipped — which is exactly the shape of "green with the
// browser coverage missing" the ratchet exists to catch.
//
// CI now installs Chromium and sets REQUIRE_BROWSER=1. With it set, the same
// absence is a FAILURE with the same sentence, so the run says which of the
// three things is missing instead of quietly asserting a third less.
//
// It is an opt-IN, so nothing changes for a laptop or a worktree that has not
// set it, and the two suites keep one skip decision between them.
function browserLegOrSkip(why, label) {
  if (!why) return false;                       // the leg can run
  const line = "  " + (label ? label + " " : "") + why;
  if (process.env.REQUIRE_BROWSER === "1") {
    console.log("  FAIL  browser leg required here and cannot run:" + line);
    console.log("\n0 passed, 1 failed (the browser leg could not run)");
    process.exit(1);
  }
  // The marker is what tests/shard.sh counts as a LEG skip. It is deliberately
  // not the bare word SKIP: smoke-walk prints "SKIP tab …" for a tab that is
  // hidden from the CRM for that org, which is the suite doing its job, and
  // counting that as "a leg skipped" exempted smoke-walk from the count
  // ratchet on every run — the one suite that covers every screen, never
  // compared against its own floor.
  console.log("  SKIP [leg-skip]" + line);
  return true;                                  // skipped
}
module.exports.browserLegOrSkip = browserLegOrSkip;
