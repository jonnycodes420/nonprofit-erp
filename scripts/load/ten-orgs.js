// LOAD-1 · TEN ORGS AT ONCE. Steward has to serve a hundred orgs, and until
// this no test ran more than one at a time.
//
//   node scripts/load/ten-orgs.js seed [--fresh]   # 10 orgs of made-up people
//   node scripts/load/ten-orgs.js run              # 20 users, 7 minutes, the table
//
// seed: orgs of 1k, 2.5k (the staging walk org's shape: 10,000 gifts), 5k x4, 10k x2, 15k and 30k people, with gifts, calls,
// tasks, journeys, scores and rhythms, every value a hash of the row number
// (scripts/load/seed-many.js seedOrg, the same generator SCALE-1 uses).
// run: USERS (20) simulated staff, two per org, for DURATION seconds (420; SPEED-4),
// each doing a realistic mix with THINK_MS (3 s) to read each screen: open Home, open Donors,
// filter, search, open a profile, log a call, record a gift, open
// Fundraising, run one report (and, since SCALE-3, any other report). It prints a table per route (count, p50, p95,
// max) and the pass bar, writes OUT (JSON) and GITHUB_STEP_SUMMARY (markdown)
// when set, and exits 1 when the bar fails:
//   p95 under 1 s for every API route (retention 800 ms) · a whole profile open under 1.5 s (p95)
//   · nothing over 10 s · zero waits for a connection that gave up · zero 5xx
// SPEED-4: a p95 is judged only from JUDGE_MIN (20) calls or more. Under that
// the route is listed as "too few to judge", neither passing nor failing (a
// 5xx or a call over 10 s still fails, at any count). Each report has a fixed
// share of the reports turns, enough for 30 or more calls a run, and the
// table prints n beside p95 and, for a stored answer, how many were served
// from the store.
//
// Refuses any BASE or DATABASE_URL that is not loopback. Never run it against prod.
"use strict";
const fs = require("fs");

const BASE = (process.env.BASE || "http://localhost:5601").replace(/\/+$/, "");
const DB = process.env.DATABASE_URL || "";
if (!/^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(BASE + "/") || !/@(localhost|127\.0\.0\.1)[:/]/.test(DB)) {
  console.error("Refusing: BASE and DATABASE_URL must both be loopback."); process.exit(1);
}
const MODE = process.argv[2];
// SPEED-5: the second is the staging walk org's shape (2,500 people, 10,000 gifts), the last the largest org budgeted for (30,000).
const SIZES = [1000, 2500, 5000, 5000, 5000, 5000, 10000, 10000, 15000, 30000];
const ORGS = SIZES.map((donors, i) => {
  const n = String(i + 1).padStart(2, "0");
  return { n: 900 + i, tier: "ten", id: `org_ten${n}`, slug: `ten${n}`, name: `Ten Orgs ${n}`, donors,
    gifts: donors === 2500 ? 10000 : donors * 6, interactions: donors * 3, tasks: Math.round(donors / 25), subs: Math.round(donors / 100), users: 2 };
});
const WHO = "system:load/ten-orgs";
const R = (i, salt) => `((hashint8((${i})::bigint * 7919 + ${salt}) & 2147483647)::float8 / 2147483648.0)`;

// ── seed ────────────────────────────────────────────────────────────────────
async function seed() {
  const { seedOrg, pool } = require("./seed-many");
  const have = (await pool.query(`SELECT id FROM orgs WHERE id LIKE 'org_ten%'`)).rows.map(r => r.id);
  if (have.length && !process.argv.includes("--fresh")) {
    console.log(`${have.length} ten-orgs already seeded (pass --fresh to rebuild).`); await pool.end(); return;
  }
  if (have.length) {
    const tabs = (await pool.query(`SELECT table_name FROM information_schema.columns
       WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).rows.map(r => r.table_name);
    await pool.query("SET session_replication_role = replica");
    for (const t of tabs) await pool.query(`DELETE FROM ${t} WHERE org_id LIKE 'org_ten%'`);
    await pool.query(`DELETE FROM orgs WHERE id LIKE 'org_ten%'`);
    await pool.query("SET session_replication_role = origin");
  }
  const hash = require("bcryptjs").hashSync("loadtest1234", 8);
  const t0 = Date.now();
  const queue = ORGS.slice().reverse();   // the big ones first
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (queue.length) {
      const o = queue.shift();
      const ms = await seedOrg(o, hash);
      await extras(pool, o);
      console.log(`  ${o.id} ${o.donors} people ${(ms / 1000).toFixed(1)}s`);
    }
  }));
  // SIGNAL-1: the web's boot builds indexes CONCURRENTLY in the background
  // (server/db/scale4Indexes.js, list5Indexes.js). A database-wide ANALYZE
  // while one runs deadlocks with it (Nov 28-30, Dec 5). Wait for the builds,
  // and retry a deadlock: this is the harness, prod never runs either here.
  for (let i = 0; i < 300; i++) {
    const { rows } = await pool.query(`SELECT COUNT(*)::int AS building FROM pg_stat_progress_create_index`);
    if (!rows[0].building) break;
    await new Promise(r => setTimeout(r, 1000));
  }
  for (let i = 1; ; i++) {
    try { await pool.query("ANALYZE"); break; }
    catch (e) { if (e.code !== "40P01" || i >= 5) throw e; console.log(`  ANALYZE deadlocked with a background index build; trying again (${i})`); await new Promise(r => setTimeout(r, 2000 * i)); }
  }
  console.log(await cleanPages(pool));
  // SPEED-5: the run measures an org as it stands, not the minute after 300,000 rows landed at once. Postgres's own vacuum
  // marks the pages clean (gifts at 2% new, list5Indexes.js); this waits for it, up to three minutes, and says what it saw.
  const t1 = Date.now();
  while (Date.now() - t1 < 180000 && !(await mostlyClean(pool))) await new Promise(r => setTimeout(r, 5000));
  console.log(`${await cleanPages(pool)} (${Math.round((Date.now() - t1) / 1000)} s waiting for Postgres's own vacuum)`);
  console.log(`seeded ${ORGS.length} orgs in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  await pool.end();
}
// LOAD-2: how much of the two big tables Postgres has marked clean. An index alone answers a read only where it has, and
// the whole-org passes are 3 to 7 times slower where it hasn't (a per-person sum on 150,000 gifts: 197 ms or 1,468).
async function cleanPages(pool) {
  const { rows } = await pool.query(`SELECT relname, relpages, relallvisible FROM pg_class WHERE relname IN ('gifts', 'donors') AND relkind = 'r' ORDER BY 1`);
  return "pages marked clean: " + rows.map(r => `${r.relname} ${r.relallvisible} of ${r.relpages}`).join(", ");
}
async function mostlyClean(pool) {
  const { rows } = await pool.query(`SELECT bool_and(relallvisible >= 0.9 * relpages) AS ok FROM pg_class WHERE relname IN ('gifts', 'donors') AND relkind = 'r'`);
  return rows[0].ok === true;
}
// What seedOrg leaves out: journeys (a cultivation plan with three steps for
// one person in twenty), and the stored scores and rhythm every list reads.
async function extras(pool, o) {
  await pool.query(`
    INSERT INTO cultivation_plans (id, org_id, donor_id, template_id, template_name, applied_on, status, owner_id, owner_name, created_by, created_by_name)
    SELECT $1 || '_cp' || i, $1, $1 || '_d' || i, $1 || '_tpl', 'New donor welcome', (CURRENT_DATE - (i % 40))::text, 'active',
           'u_' || $2 || '_admin', 'Load Admin', '${WHO}', 'LOAD-1 seed'
      FROM generate_series(1, $3::int, 20) i`, [o.id, o.slug, o.donors]);
  await pool.query(`
    INSERT INTO cultivation_plan_steps (id, org_id, plan_id, seq, step_type, label, due_date, status)
    SELECT p.id || '_s' || s, $1, p.id, s, (ARRAY['call','email','note'])[s], 'Step ' || s,
           (p.applied_on::date + s * 7)::text, CASE WHEN s = 1 THEN 'open' ELSE 'pending' END
      FROM cultivation_plans p, generate_series(1, 3) s WHERE p.org_id = $1`, [o.id]);
  await pool.query(`
    INSERT INTO donor_scores (org_id, donor_id, engagement, generosity, band, reason, computed_for, computed_at, created_by, created_by_name, pattern, on_time_through)
    SELECT $1, d.id, floor(${R("i", 41)} * 100)::int, floor(${R("i", 42)} * 100)::int,
           (ARRAY['close','warm','cooling','distant'])[1 + floor(${R("i", 43)} * 4)::int], 'Seeded', CURRENT_DATE::text, NOW(),
           '${WHO}', 'LOAD-1 seed', (ARRAY['on_track','drifting','lapsed'])[1 + floor(${R("i", 44)} * 3)::int],
           CASE WHEN d.last_gift_date IS NOT NULL THEN (LEFT(d.last_gift_date, 10)::date + 365)::text END
      FROM donors d, LATERAL (SELECT substring(d.id from '_d([0-9]+)$')::int AS i) k WHERE d.org_id = $1`, [o.id]);
  await pool.query(`
    INSERT INTO donor_rhythm (org_id, donor_id, rhythm, cadence_days, expected_next, drift_state, computed_for, computed_at, created_by, created_by_name)
    SELECT $1, d.id, CASE WHEN d.gift_count > 1 THEN 'yearly' ELSE 'none' END, CASE WHEN d.gift_count > 1 THEN 365 END,
           CASE WHEN d.last_gift_date IS NOT NULL THEN (LEFT(d.last_gift_date, 10)::date + 365)::text END,
           'on_track', CURRENT_DATE::text, NOW() - interval '1 day', '${WHO}', 'LOAD-1 seed'
      FROM donors d WHERE d.org_id = $1`, [o.id]);
}

// ── run ─────────────────────────────────────────────────────────────────────
// What each screen asks for, as the browser asks it. PROFILE is every request
// opening one person fires (counted in a browser; LOAD-1 item 4 changes it).
// Waves of requests: each wave at once, the next when it has answered.
// PROFILE_SHAPE=many is the shape before LOAD-1 (every read at once).
const PROFILE = (id) => process.env.PROFILE_SHAPE === "many" ? [PROFILE_MANY(id)] : PROFILE_BUNDLE(id);
// The 37 a profile fired on main (scripts/load/profile-requests.js, 4 Nov).
const PROFILE_MANY = (id) => [
  `/donors/${id}`, `/insights/donor/${id}`, `/atlas/notes?place=person&id=${id}`, `/people/${id}`, `/donors/${id}/groups`,
  `/donors/${id}/blocked-mail`, `/donors/${id}/before-meeting`, `/donors/${id}/scores`, `/donors/${id}/status`, "/mailbox",
  `/donors/${id}/rail`, `/donors/${id}/relationship`, "/sequences", `/donors/${id}/proposals`, `/threads?donorId=${id}`,
  `/donors/${id}/relationships`, `/donors/${id}/custom-fields`, "/custom-fields?entity=gift", `/donors/${id}/events`,
  `/donors/${id}/attachments`, `/donors/${id}/tasks`, `/donors/${id}/volunteer-hours`, `/donors/${id}/recurring-subscription`,
  `/donors/${id}/soft-credit`, `/donors/${id}/moves`, `/donors/${id}/opportunities`, `/donors/${id}/move-suggestions`,
  `/donors/${id}/designations`, `/donors/${id}/receipts`, "/org", `/donors/${id}/plan`, `/donors/${id}/journeys`, "/journeys",
  `/donors/${id}/journey-suggestion`, `/donors/${id}/planned-gifts`, `/donors/${id}/pledges`, "/fundraising/campaigns",
];
// PROFILE-SPEED-1: the first screen in one request (GET /donors/:id/profile,
// the record included), then the below-the-fold bundle once that has answered
// (client/src/lib/profileReads.js). The Giving tab's own reads wait for the tab.
const bundleOf = (id, paths) => `/donors/${id}/bundle?` + paths.map(p => "p=" + encodeURIComponent(p)).join("&");
const PROFILE_BUNDLE = (id) => {
  const { below } = profileLists(id);
  return [[`/donors/${id}/profile`], [bundleOf(id, below)]];
};
// The two lists, as the client spells them (PROFILE_MANY, split at the fold).
const GIVING_TAB = (id) => [`/donors/${id}/receipts`, `/donors/${id}/opportunities`, `/donors/${id}/planned-gifts`];
const profileLists = (id) => {
  const top = [`/donors/${id}`, `/donors/${id}/status`, `/donors/${id}/scores`, `/donors/${id}/rail`, `/donors/${id}/relationship`,
    `/threads?donorId=${id}`, `/insights/donor/${id}`, `/donors/${id}/before-meeting`, `/donors/${id}/blocked-mail`,
    `/people/${id}`, `/atlas/notes?place=person&id=${id}`, `/donors/${id}/plan`, `/donors/${id}/journeys`,
    `/donors/${id}/relationships`, `/donors/${id}/pledges`, `/donors/${id}/custom-fields`, `/donors/${id}/attachments`];
  return { top, below: PROFILE_MANY(id).filter(p => !top.includes(p) && !GIVING_TAB(id).includes(p)) };
};
// SCALE-3: the rest of REPORT_HANDLERS (server/reports/handlers.js). SPEED-4: each user walks
// them in order from its own place, so every report has the same fixed share of the "reports"
// turns (a random pick gave some five calls a night, and p95 of five calls is the slowest one).
const OTHER_REPORTS = ["giving-summary", "deposits", "non-cash", "by-group", "sybunt", "top-donors", "three-year", "year-over-year",
  "annual", "solicitations", "bookkeeper", "grant-deadlines", "grant-restricted", "members-directory", "members-by-level",
  "members-expiring", "members-lapsed", "members-new-renewed", "membership-revenue", "p2p-fundraisers", "p2p-teams"];
// The reports served from the per-org store (server/reports/storedReports.js KEYS, and giving-summary).
// LOAD-2: LYBUNT, the bookkeeper's gifts, Deposits and Non-cash are stored now too, so they are warmed with the others.
const STORED_REPORTS = ["retention", "annual", "sybunt", "three-year", "year-over-year", "giving-summary", "lybunt", "bookkeeper", "deposits", "non-cash"];
const pick = (arr, r) => arr[Math.floor(r() * arr.length)];
const routeOf = (path) => (/\/bundle\?/.test(path) ? path.split("?")[0] + (path.includes(encodeURIComponent("/status")) ? " (above the fold)" : " (below the fold)") : path.split("?")[0]).replace(/\/org_ten\d+_[a-z]+\d+/g, "/:id").replace(/\/(d|g|i|t)_[0-9a-f]{8,}/g, "/:id");

async function signIn(o) {
  const r = await fetch(`${BASE}/auth/login`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: `admin@${o.slug}.load`, password: "loadtest1234" }) });
  const j = await r.json();
  if (!j.token) throw new Error(`sign-in failed for ${o.slug}: ${JSON.stringify(j).slice(0, 200)}`);
  return j.token;
}

async function run() {
  const USERS = Number(process.env.USERS || 20);
  const DURATION = Number(process.env.DURATION || 420) * 1000;
  // A person reads a screen before the next click: THINK_MS on average (half
  // to one and a half of it). 0 is SCALE-2's zero-think run, which measures
  // how much one process can take rather than what twenty people see.
  const THINK_MS = Number(process.env.THINK_MS ?? 3000);
  const stats = new Map();   // route -> [ms]
  const fivexx = new Map(), slowest = { ms: 0 };
  const storedHits = new Map();   // SPEED-4: route -> answers served from the per-org store (X-Org-Summary: stored)
  const liveOfStored = new Map();   // SPEED-4: route -> ms of each answer a stored route computed on the request
  const profileOpens = [];
  const note = (route, ms, status) => {
    (stats.get(route) || stats.set(route, []).get(route)).push(ms);
    if (status >= 500 || status === 0) fivexx.set(route, (fivexx.get(route) || 0) + 1);
    if (ms > slowest.ms) Object.assign(slowest, { ms, route });
  };
  const call = async (tok, method, path, body) => {
    const t0 = performance.now();
    let status = 0;
    try {
      const r = await fetch(BASE + path, { method, headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
        body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000) });
      status = r.status; await r.arrayBuffer();
      const k = `${method} ${routeOf(path)}`;
      if (r.headers.get("x-org-summary") === "stored") storedHits.set(k, (storedHits.get(k) || 0) + 1);
      else if (method === "GET" && STORED_REPORTS.some(x => path.split("?")[0] === `/reports/${x}`)) (liveOfStored.get(k) || liveOfStored.set(k, []).get(k)).push(performance.now() - t0);
    } catch { status = 0; }
    note(`${method} ${routeOf(path)}`, performance.now() - t0, status);
    return status;
  };
  const health0 = await (await fetch(`${BASE}/health`)).json();
  // One sign-in per org, shared by its users: the real sign-in limiter allows
  // 20 an IP in 15 minutes, and every simulated user signs in from loopback.
  const signedIn = new Map();
  const tokens = [];
  // SCALE-3: ONLY_ORG=org_ten10 puts every user on one org (the brief's "the
  // largest org with 20 users"); unset, users spread two to an org as before.
  const pool = process.env.ONLY_ORG ? ORGS.filter(o => o.id === process.env.ONLY_ORG) : ORGS;
  if (!pool.length) throw new Error(`ONLY_ORG ${process.env.ONLY_ORG} is not one of the ten orgs`);
  for (let u = 0; u < USERS; u++) {
    const o = pool[u % pool.length];
    if (!signedIn.has(o.id)) signedIn.set(o.id, await signIn(o));
    tokens.push({ tok: signedIn.get(o.id), o });
  }
  const today = new Date().toISOString().slice(0, 10);
  // SPEED-4: the morning's first visit, before the clock starts. On prod the
  // nightly pass (storedReports.nightly) leaves each stored report ready for
  // the day; here each org asks each stored report once, untimed, so the run
  // measures what follows a gift, not the first ask of the day.
  if (process.env.WARM !== "0") {
    const t0 = Date.now();
    await Promise.all([...signedIn.values()].map(async tok => {
      for (const k of STORED_REPORTS) await fetch(`${BASE}/reports/${k}`, { headers: { authorization: `Bearer ${tok}` } }).then(r => r.arrayBuffer()).catch(() => {});
    }));
    console.log(`warmed ${STORED_REPORTS.length} stored reports in ${signedIn.size} orgs in ${((Date.now() - t0) / 1000).toFixed(1)}s (untimed)`);
  }
  const sampler = require("./poolSampler").startPoolSampler(BASE);   // PROFILE-SPEED-1: how full the pool got
  const budgets = await budgetLeg(async o => signedIn.get(o.id) || signIn(o));   // SPEED-5: before the twenty users, on its own
  const until = Date.now() + DURATION;
  // SPEED-4: the reports turn weighs 9, not 1, and the run is 420 s, not 300, so
// each of the 21 reports gets 30 or more calls while every other turn keeps the
// count it had (300 s x 1/20 = 420 s x 1/28).
const MIX = [["home", 3], ["donors", 3], ["filter", 2], ["search", 2], ["profile", 5], ["call", 1], ["gift", 1], ["fundraising", 1], ["report", 1], ["reports", 9]];
  const bag = MIX.flatMap(([k, w]) => Array(w).fill(k));
  await Promise.all(tokens.map(async ({ tok, o }, u) => {
    let seedN = u * 7919 + 1;
    const r = () => { seedN = (seedN * 48271) % 2147483647; return seedN / 2147483647; };
    let nextReport = u;   // SPEED-4: this user's place in OTHER_REPORTS
    const person = () => `${o.id}_d${1 + Math.floor(r() * o.donors)}`;
    while (Date.now() < until) {
      if (THINK_MS) await new Promise(res => setTimeout(res, THINK_MS * (0.5 + r())));
      const what = pick(bag, r);
      if (what === "home") await call(tok, "GET", "/home/bundle");
      else if (what === "donors") await Promise.all([call(tok, "GET", "/donors?limit=50"), call(tok, "GET", "/donors/counts")]);
      else if (what === "filter") await call(tok, "GET", `/donors?limit=50&status=${pick(["lapsed", "active", "major"], r)}`);
      else if (what === "search") await call(tok, "GET", `/donors?limit=50&q=${pick(["smith", "garcia", "landry", "mary", "d12"], r)}`);
      else if (what === "profile") {
        const id = person(), t0 = performance.now();
        for (const wave of PROFILE(id)) await Promise.all(wave.map(p => call(tok, "GET", p)));
        profileOpens.push(performance.now() - t0);
      } else if (what === "call") await call(tok, "POST", `/donors/${person()}/interactions`, { type: "call", date: today, note: "Load test call" });
      else if (what === "gift") await call(tok, "POST", `/donors/${person()}/gifts`, { amount: 25 + Math.floor(r() * 200), date: today, type: "cash", payment_method: "check" });
      else if (what === "fundraising") await call(tok, "GET", "/fundraising/overview");
      else if (what === "report") await call(tok, "GET", `/reports/${pick(["lybunt", "retention"], r)}`);
      // SCALE-3: every other report on the Reports tab, so a slow one shows in the same run.
      else if (what === "reports") await call(tok, "GET", `/reports/${OTHER_REPORTS[nextReport++ % OTHER_REPORTS.length]}`);
    }
  }));
  const health1 = await (await fetch(`${BASE}/health`)).json();
  const lim = (h) => (h.pool && h.pool.limits) || {};
  const checkoutTimeouts = (lim(health1).checkoutTimeouts || 0) - (lim(health0).checkoutTimeouts || 0);
  const poolSeen = await sampler.stop();
  return report({ stats, fivexx, slowest, profileOpens, checkoutTimeouts, USERS, DURATION, THINK_MS, pool: poolSeen, storedHits, liveOfStored, budgets });
}

const RETENTION_BAR_MS = 800;
// SPEED-5 · FOUR BUDGETS, each p95, held in the twenty-user run AND at the two sizes named in BUDGET_SIZES: what a director
// waits for while saving checks one by one (a save, the list, its counts, gifts by fund). docs/decisions/tests-and-ci.md.
const BUDGETS = { "POST /donors/:id/gifts": 800, "GET /donors": 800, "GET /donors/counts": 500, "GET /reports/by-group": 500 };
const BUDGET_SIZES = [2500, 30000];
// SPEED-6: Donors sorted by Room to give, at the largest size (it was over 10 s and refused there), after a save like the rest.
const ROOM_ASK = "/donors?role=auto&limit=50&offset=0&sort=room_to_give", ROOM_ROUTE = "GET /donors (Room to give)", ROOM_SIZES = [30000];
BUDGETS[ROOM_ROUTE] = 800;
// The Donors page's own first ask: 50 rows and the view's counts, on the view it opens on (client/src/components/Donors.jsx dirQuery).
const LIST_ASK = "/donors?role=auto&limit=50&offset=0&roleCounts=1";
const over = (route, p95, budget, n, where) => `${route}${where} p95 ${p95} ms is ${p95 - budget} ms over its ${budget} ms budget, n=${n}`;

// One person in each of the two orgs, side by side: save a gift, then open Donors (the list and its counts together) and
// Gifts by fund. Every read follows a save, so each one is the first look after a change and none is a lucky stored answer.
async function budgetLeg(tokOf, rounds = Number(process.env.BUDGET_ROUNDS || 30)) {
  const out = [];
  const today = new Date().toISOString().slice(0, 10);
  await Promise.all(ORGS.filter(o => BUDGET_SIZES.includes(o.donors)).map(async o => {
    const ms = new Map(Object.keys(BUDGETS).filter(k => k !== ROOM_ROUTE || ROOM_SIZES.includes(o.donors)).map(k => [k, []])), bad = [];
    const tok = await tokOf(o);
    const call = async (method, path, body, label = null) => {
      const t0 = performance.now();
      const r = await fetch(BASE + path, { method, headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
        body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000) }).catch(() => null);
      if (r) await r.arrayBuffer();
      const route = label || `${method} ${routeOf(path)}`;
      ms.get(route).push(performance.now() - t0);
      if (!r || r.status >= 400) bad.push(`${route} answered ${r ? r.status : "nothing"}`);
    };
    for (let i = 0; i < rounds; i++) {
      await call("POST", `/donors/${o.id}_d${1 + (i * 7919) % o.donors}/gifts`, { amount: 31 + i, date: today, type: "cash", payment_method: "check", askIfOnFile: true, confirmOnFile: true });
      await Promise.all([call("GET", LIST_ASK), call("GET", "/donors/counts")]);
      await call("GET", "/reports/by-group?groupBy=funds&yearMode=fiscal");
      if (ms.has(ROOM_ROUTE)) await call("GET", ROOM_ASK, null, ROOM_ROUTE);
    }
    for (const [route, a] of ms) out.push({ donors: o.donors, route, count: a.length, p50: Math.round(pct(a, 50)), p95: Math.round(pct(a, 95)), max: Math.round(Math.max(...a)), budget: BUDGETS[route], bad: bad.filter(b => b.startsWith(route)).length });
  }));
  return out.sort((a, b) => a.donors - b.donors);
}
// SPEED-4: under this many calls a p95 is one of the slowest few calls, not a
// percentile, so the route is "too few to judge" rather than a pass or a miss.
const JUDGE_MIN = 20;
const pct = (arr, p) => { if (!arr.length) return 0; const s = arr.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(p / 100 * s.length) - 1)]; };
function report({ stats, fivexx, slowest, profileOpens, checkoutTimeouts, USERS, DURATION, THINK_MS = 0, pool = null, storedHits = null, liveOfStored = null, budgets = [] }) {
  const rows = [...stats].map(([route, ms]) => ({ route, count: ms.length, p50: Math.round(pct(ms, 50)), p95: Math.round(pct(ms, 95)), max: Math.round(Math.max(...ms)), fivexx: fivexx.get(route) || 0,
    stored: storedHits ? storedHits.get(route) || 0 : null, judged: ms.length >= JUDGE_MIN }))
    .sort((a, b) => b.p95 - a.p95);
  const profile = { count: profileOpens.length, p50: Math.round(pct(profileOpens, 50)), p95: Math.round(pct(profileOpens, 95)), max: Math.round(Math.max(0, ...profileOpens)) };
  const misses = [];
  const tooFew = rows.filter(r => !r.judged).map(r => `${r.route} (n=${r.count})`);
  for (const r of rows) {
    if (r.judged && r.p95 >= 1000) misses.push(`${r.route} p95 ${r.p95} ms, n=${r.count}`);
    if (r.max > 10000) misses.push(`${r.route} max ${r.max} ms`);
    if (r.fivexx) misses.push(`${r.route} ${r.fivexx} 5xx or no answer`);
  }
  // SCALE-3: retention's own bar is tighter, 800 ms, so it has room under the 1 s.
  for (const r of rows) if (r.judged && r.route === "GET /reports/retention" && r.p95 >= RETENTION_BAR_MS && r.p95 < 1000) misses.push(`${r.route} p95 ${r.p95} ms (its bar is ${RETENTION_BAR_MS} ms), n=${r.count}`);
  // SPEED-5: the four budgets, in the run above and at each size on its own.
  for (const r of rows) if (r.judged && BUDGETS[r.route] && r.p95 >= BUDGETS[r.route] && r.p95 < 1000) misses.push(over(r.route, r.p95, BUDGETS[r.route], r.count, ""));
  for (const b of budgets) {
    if (b.p95 >= b.budget) misses.push(over(b.route, b.p95, b.budget, b.count, ` at ${b.donors.toLocaleString("en-US")} donors`));
    if (b.bad) misses.push(`${b.route} at ${b.donors.toLocaleString("en-US")} donors was refused or failed ${b.bad} times`);
  }
  if (profile.p95 >= 1500) misses.push(`profile open p95 ${profile.p95} ms, n=${profile.count}`);
  if (checkoutTimeouts) misses.push(`${checkoutTimeouts} waits for a connection gave up`);
  const pass = misses.length === 0;
  const storedCell = r => (r.stored ? `${r.stored} (${Math.round(r.stored / r.count * 100)}%)` : "");
  const lines = [
    `### Load test: ${USERS} users, 10 orgs, ${Math.round(DURATION / 1000)} s, ${THINK_MS / 1000} s to read each screen · ${pass ? "PASS" : "FAIL"}`, "",
    "| route | p50 ms | p95 ms | n | max ms | 5xx | from the store |", "|---|---:|---:|---:|---:|---:|---:|",
    ...rows.map(r => `| ${r.route} | ${r.p50} | ${r.p95}${r.judged ? "" : " (too few to judge)"} | ${r.count} | ${r.max} | ${r.fivexx} | ${storedCell(r)} |`),
    `| **profile open (all its requests)** | ${profile.p50} | ${profile.p95} | ${profile.count} | ${profile.max} | | |`, "",
    `Connection waits that gave up: ${checkoutTimeouts}. Slowest single request: ${slowest.route} ${Math.round(slowest.ms)} ms.`,
    ...(budgets.length ? ["", "| SPEED-5 budget | donors | p50 ms | p95 ms | budget ms | n | max ms |", "|---|---:|---:|---:|---:|---:|---:|",
      ...budgets.map(b => `| ${b.route} | ${b.donors} | ${b.p50} | ${b.p95} | ${b.budget} | ${b.count} | ${b.max} |`), ""] : []),
    ...(pool && pool.samples ? [`Pool (PROFILE-SPEED-1, ${pool.samples} samples): most in use at once ${pool.peak} of ${pool.max} (${pool.peakPct}%); at 70% or more ${pool.pctAt70}% of the time, full ${pool.pctAtFull}%.` +
      (pool.perRequestPeak != null ? ` Most one request held: ${pool.perRequestPeak} (cap ${pool.perRequestMax}).` : "")] : []),
    ...(liveOfStored && liveOfStored.size ? [`Stored reports computed on the request (not from the store): ${[...liveOfStored].map(([k, ms]) => `${k} ${ms.length}, slowest ${Math.round(Math.max(...ms))} ms`).join("; ")}.`] : []),
    ...(tooFew.length ? [`Too few to judge (under ${JUDGE_MIN} calls, neither a pass nor a miss): ${tooFew.join("; ")}.`] : []),
    pass ? "Every route judged is inside the bar." : `Misses: ${misses.join("; ")}.`,
  ];
  const md = lines.join("\n");
  console.log(md);
  const out = { at: new Date().toISOString(), pass, users: USERS, seconds: Math.round(DURATION / 1000), thinkMs: THINK_MS, rows, profile, checkoutTimeouts, tooFew, judgeMin: JUDGE_MIN,
    slowest: { route: slowest.route, ms: Math.round(slowest.ms) }, pool, budgets, misses };
  if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(out, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n");
  return out;
}

// SPEED-5: the two sizes alone, under a minute: node scripts/load/ten-orgs.js budgets
async function budgetsOnly() {
  const budgets = await budgetLeg(signIn);
  return report({ stats: new Map(), fivexx: new Map(), slowest: { ms: 0 }, profileOpens: [], checkoutTimeouts: 0, USERS: BUDGET_SIZES.length, DURATION: 0, budgets });
}

module.exports = { BUDGETS, ROOM_SIZES, ORGS, OTHER_REPORTS, JUDGE_MIN, routeOf, report, extras };
if (require.main === module) {
  (MODE === "seed" ? seed() : MODE === "run" || MODE === "budgets" ? (MODE === "run" ? run() : budgetsOnly()).then(o => process.exit(o.pass ? 0 : 1)) : Promise.reject(new Error("usage: ten-orgs.js seed|run|budgets")))
    .catch(e => { console.error(e.stack || e.message); process.exit(1); });
}
