// LOAD-1 · TEN ORGS AT ONCE. Steward has to serve a hundred orgs, and until
// this no test ran more than one at a time.
//
//   node scripts/load/ten-orgs.js seed [--fresh]   # 10 orgs of made-up people
//   node scripts/load/ten-orgs.js run              # 20 users, 7 minutes, the table
//   node scripts/load/ten-orgs.js forty            # FIX-96: 40 users, 3 minutes, the same limits, two nights running
//   node scripts/load/ten-orgs.js budgets          # SPEED-5: the five budgets alone, under a minute
//   node scripts/load/ten-orgs.js warm             # SPEED-7: ask the worker to keep Room to give for the big orgs
//   node scripts/load/ten-orgs.js staging          # SPEED-7: the five budgets on staging (inside railway run, below)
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

const MODE = process.argv[2];
// SPEED-7 item 4: `staging` measures the five budgets on staging, inside `railway run --environment staging --service web`
// (stagingBudgets below). It reads no database and prints no variable; it refuses unless the process says STEWARD_ENV
// staging AND the API's own /health answers env "staging", so it can never reach prod.
const STAGING = MODE === "staging";
const BASE = (STAGING ? process.env.STAGING_API_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : "")
  : process.env.BASE || "http://localhost:5601").replace(/\/+$/, "");
const DB = process.env.DATABASE_URL || "";
if (STAGING ? process.env.STEWARD_ENV !== "staging" || !/^https:\/\//.test(BASE)
  : !/^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(BASE + "/") || !/@(localhost|127\.0\.0\.1)[:/]/.test(DB)) {
  console.error(STAGING ? "Refusing: staging mode runs only inside railway run --environment staging (STEWARD_ENV=staging, an https API)."
    : "Refusing: BASE and DATABASE_URL must both be loopback."); process.exit(1);
}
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
  await warmRooms(pool);
  await pool.end();
}
// SPEED-7 item 2: on prod the worker keeps each big org's Room to give ranks (job roomRanksWarm, 30 s after it starts and
// every ten minutes). Here the worker started before these orgs existed, and the nightly turns the timers off, so the seed
// asks the worker for that one run, as a deploy's boot would, and waits for it (three minutes at most). The web never
// does it: its first look reads what the worker kept.
async function warmRooms(pool) {
  const t0 = Date.now();
  const JQ = require("../../server/jobs/jobQueue");
  await JQ.enqueue({ name: "roomRanksWarm", key: `roomRanksWarm:seed:${t0}` });
  const big = ORGS.filter(o => o.donors >= Number(process.env.ROOM_WARM_MIN || 5000)).map(o => o.id);
  let n = 0;
  while (Date.now() - t0 < 180000) {
    n = (await pool.query(`SELECT COUNT(*)::int AS n FROM room_rank_store WHERE org_id = ANY($1) AND computed_at >= to_timestamp($2 / 1000.0)`, [big, t0])).rows[0].n;
    if (n >= big.length) break;
    await new Promise(r => setTimeout(r, 2000));
  }
  console.log(`the worker kept Room to give for ${n} of ${big.length} orgs of 5,000 or more in ${Math.round((Date.now() - t0) / 1000)} s`);
  await require("../../server/db/pool").pool.end().catch(() => {});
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
  `/donors/${id}/journey-suggestion`, "/journeys/pick", `/donors/${id}/planned-gifts`, `/donors/${id}/pledges`, "/fundraising/campaigns",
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
// FIX-96: the sequences, the campaigns and the organization's own page wait for the tab too, and the
// journeys to pick from are the short list (/journeys is the Journeys screen's).
const GIVING_TAB = (id) => ["/sequences", "/org", "/fundraising/campaigns", "/journeys", `/donors/${id}/receipts`, `/donors/${id}/opportunities`, `/donors/${id}/planned-gifts`];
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

function keptSignIns() {
  try { return JSON.parse(fs.readFileSync(process.env.SIGN_INS, "utf8")); } catch { return []; }
}

async function run({ forty = false } = {}) {
  // FIX-96: forty people at once, for three minutes, after the twenty-user run and never instead of it. Its own env names,
  // so a USERS or DURATION set for the twenty-user run never changes it.
  const USERS = forty ? 40 : Number(process.env.USERS || 20);
  const DURATION = (forty ? Number(process.env.FORTY_SECONDS || 180) : Number(process.env.DURATION || 420)) * 1000;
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
  // FIX-96: the forty-person run comes minutes after the twenty's and uses its sign-ins (SIGN_INS, a file outside the uploaded
  // folder): ten more would use up the limiter's twenty and refuse the import check that follows.
  const signedIn = new Map(forty ? keptSignIns() : []);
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
  if (!forty && process.env.SIGN_INS) fs.writeFileSync(process.env.SIGN_INS, JSON.stringify([...signedIn]), { mode: 0o600 });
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
  const machine = await machineTonight();   // FIX-96: before anybody clicks
  const loopFrom = new Date().toISOString();   // SPEED-7: the event-loop stalls inside this run's window
  const sampler = require("./poolSampler").startPoolSampler(BASE);   // PROFILE-SPEED-1: how full the pool got
  const worker0 = await workerNow();   // FIX-303: before the first click
  const budgets = forty ? [] : await budgetLeg(async o => signedIn.get(o.id) || signIn(o));   // SPEED-5: before the twenty users, on its own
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
  const background = await backgroundOf(worker0);
  const openCost = forty ? await openCostOf(signedIn) : null;   // FIX-304: after the staff have gone
  const health1 = await (await fetch(`${BASE}/health`)).json();
  const lim = (h) => (h.pool && h.pool.limits) || {};
  const checkoutTimeouts = (lim(health1).checkoutTimeouts || 0) - (lim(health0).checkoutTimeouts || 0);
  const poolSeen = await sampler.stop();
  return report({ stats, fivexx, slowest, profileOpens, checkoutTimeouts, USERS, DURATION, THINK_MS, pool: poolSeen, storedHits, liveOfStored, budgets, machine, forty, background, openCost, loop: loopOf(health1, loopFrom) });
}

// FIX-304 · WHAT ONE OPEN COSTS THE WEB SERVER. A time with forty people says how long somebody waited, which is mostly the queue in
// front of them; this says how much of the server one open of a donor's page uses, so a change that makes every open dearer shows
// before the queue does. A hundred people of one organization, one at a time with nobody else asking, twice; the lower counts.
// The time is the server's own (/health.loop.busyMs, the event loop's working time), so Postgres and this script aren't in it.
// The limit is halfway between main (107 ms) and FIX-304 (61 ms), each read on GitHub on Jan 2, 2027. Main's machine was more than twice
// as slow that night, so this catches an open that got much dearer, on any machine. A small step back is caught on every pull request
// by profile-speed1, which counts the work and doesn't time it.
const OPEN_COST_ORG = 5000, OPEN_COST_MS = 84;
async function openCostOf(signedIn) {
  const o = ORGS.find(x => x.donors === OPEN_COST_ORG && signedIn.has(x.id));
  const busy = async () => { const h = await (await fetch(`${BASE}/health`)).json(); return h.loop && h.loop.upMs ? h.loop.busyMs : null; };
  if (!o || await busy() == null) return null;
  const headers = { authorization: `Bearer ${signedIn.get(o.id)}` }, rounds = [], n = 100;
  let bad = 0;
  for (let k = 0; k < 2; k++) {
    const from = await busy();
    for (let i = 0; i < n; i++) for (const wave of PROFILE(`${o.id}_d${1 + (i * 7919) % o.donors}`)) await Promise.all(wave.map(async p => {
      const r = await fetch(BASE + p, { headers, signal: AbortSignal.timeout(30000) }).catch(() => null);
      if (r) await r.arrayBuffer();
      if (!r || r.status >= 400) bad++;
    }));
    rounds.push(Math.round((await busy() - from) / n * 10) / 10);
  }
  return { donors: o.donors, n, rounds, ms: Math.min(...rounds), bad };
}

// FIX-303 · THE BACKGROUND SERVER TONIGHT. What follows a save runs on the worker, and this run said nothing about it: how
// busy it was, and for each kind of job how many were due and how late they started, from the queue's own rows. One that
// was due and had not started when the run ended counts as late as it is by then. Insights' own wait is printed and has no limit: it
// takes turns on purpose, so that the three kinds below don't wait.
const WORKER_BASE = (process.env.WORKER_BASE || "http://localhost:5605").replace(/\/+$/, "");
const AFTER_A_GIFT = ["handler:afterChange", "handler:scores", "handler:thankYouDraft"];
const AFTER_A_GIFT_MS = 8000, JOBS_MIN = 10;   // p95, with forty people
async function onDb(fn) {
  const { Client } = require("pg");
  const db = new Client({ connectionString: DB });
  await db.connect();
  try { return await fn(db); } finally { await db.end(); }
}
const workerLoop = async () => { const h = await (await fetch(`${WORKER_BASE}/health`)).json().catch(() => null); return h && h.loop && h.loop.upMs ? h.loop : null; };
async function workerNow() {
  return { at: await onDb(async db => (await db.query("SELECT clock_timestamp()::text AS at")).rows[0].at), loop: await workerLoop().catch(() => null) };
}
async function backgroundOf(from) {
  const rows = await onDb(async db => (await db.query(
    `SELECT name, GREATEST(0, EXTRACT(EPOCH FROM COALESCE(started_at, clock_timestamp()) - run_after) * 1000)::float8 AS late, started_at IS NULL AS waiting
       FROM job_queue WHERE created_at >= $1::timestamptz AND (started_at IS NOT NULL OR run_after <= clock_timestamp())`, [from.at])).rows);
  const loop = await workerLoop().catch(() => null), by = new Map();
  for (const r of rows) (by.get(r.name) || by.set(r.name, []).get(r.name)).push(r);
  const jobs = [...by].map(([name, l]) => ({ name, n: l.length, waiting: l.filter(r => r.waiting).length, p95: Math.round(pct(l.map(r => r.late), 95)), max: Math.round(Math.max(...l.map(r => r.late))) }))
    .sort((a, b) => b.p95 - a.p95 || a.name.localeCompare(b.name));
  return { busyMs: loop && from.loop ? loop.busyMs - from.loop.busyMs : null, ofMs: loop && from.loop ? loop.upMs - from.loop.upMs : null, jobs };
}
function backgroundLines(b) {
  const sec = ms => (ms / 1000).toFixed(1);
  return ["", b.ofMs ? `The background server worked ${Math.round(b.busyMs / 1000)} of ${Math.round(b.ofMs / 1000)} s (${Math.round(b.busyMs / b.ofMs * 100)}%).` : `The background server's busy time was not read (${WORKER_BASE}).`, "",
    "| background job | started late, p95 s | slowest s | n | still waiting at the end |", "|---|---:|---:|---:|---:|",
    ...b.jobs.map(j => `| ${j.name} | ${sec(j.p95)}${AFTER_A_GIFT.includes(j.name) ? "" : " (no limit)"} | ${sec(j.max)} | ${j.n} | ${j.waiting || ""} |`), ""];
}

const RETENTION_BAR_MS = 800, PROFILE_BAR_MS = 1500;
// SPEED-5 · FOUR BUDGETS (FIVE since SPEED-6), each p95, held in the twenty-user run AND at the two sizes named in BUDGET_SIZES: what a director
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
async function budgetLeg(tokOf, rounds = Number(process.env.BUDGET_ROUNDS || 30), orgs = ORGS.filter(o => BUDGET_SIZES.includes(o.donors))) {
  const out = [];
  const today = new Date().toISOString().slice(0, 10);
  await Promise.all(orgs.map(async o => {
    // SPEED-7: staging measures Room to give at its own size (o.room), the loopback orgs at ROOM_SIZES.
    const ms = new Map(Object.keys(BUDGETS).filter(k => k !== ROOM_ROUTE || o.room || ROOM_SIZES.includes(o.donors)).map(k => [k, []])), bad = [];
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
      await call("POST", `/donors/${o.people ? o.people[i % o.people.length] : `${o.id}_d${1 + (i * 7919) % o.donors}`}/gifts`, { amount: 31 + i, date: today, type: "cash", payment_method: "check", askIfOnFile: true, confirmOnFile: true }, "POST /donors/:id/gifts");
      await Promise.all([call("GET", LIST_ASK), call("GET", "/donors/counts")]);
      await call("GET", "/reports/by-group?groupBy=funds&yearMode=fiscal");
      if (ms.has(ROOM_ROUTE)) await call("GET", ROOM_ASK, null, ROOM_ROUTE);
    }
    for (const [route, a] of ms) out.push({ donors: o.donors, first: route === ROOM_ROUTE ? Math.round(a[0]) : undefined, route, count: a.length, p50: Math.round(pct(a, 50)), p95: Math.round(pct(a, 95)), max: Math.round(Math.max(...a)), budget: BUDGETS[route], bad: bad.filter(b => b.startsWith(route)).length });
  }));
  return out.sort((a, b) => a.donors - b.donors);
}
// SPEED-4: under this many calls a p95 is one of the slowest few calls, not a
// percentile, so the route is "too few to judge" rather than a pass or a miss.
const JUDGE_MIN = 20;
const pct = (arr, p) => { if (!arr.length) return 0; const s = arr.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(p / 100 * s.length) - 1)]; };
function report({ stats, fivexx, slowest, profileOpens, checkoutTimeouts, USERS, DURATION, THINK_MS = 0, pool = null, storedHits = null, liveOfStored = null, budgets = [], loop = null, machine = null, forty = false, background = null, openCost = null }) {
  const rows = [...stats].map(([route, ms]) => ({ route, count: ms.length, p50: Math.round(pct(ms, 50)), p95: Math.round(pct(ms, 95)), max: Math.round(Math.max(...ms)), fivexx: fivexx.get(route) || 0,
    stored: storedHits ? storedHits.get(route) || 0 : null, judged: ms.length >= JUDGE_MIN }))
    .sort((a, b) => b.p95 - a.p95);
  const profile = { count: profileOpens.length, p50: Math.round(pct(profileOpens, 50)), p95: Math.round(pct(profileOpens, 95)), max: Math.round(Math.max(0, ...profileOpens)) };
  const prev = previousNight(forty), misses = [], firstNight = [], missed = [];
  // FIX-96: every miss says the same number the night before, so the issue a red night opens can be read on its own.
  // `twoNights` is SPEED-7's rule for the budgets, and FIX-96's for everything in the forty-person run: over tonight is a
  // miss when it was over the night before too, or when there is no night before to read; otherwise it is a warning.
  const miss = (key, text, was, twoNights = forty) => {
    missed.push(key);
    const said = text + (was == null ? (prev && !prev.first ? ", the night before not measured" : "") : `, the night before ${was}`);
    if (twoNights && prev && !prev.over.has(key)) firstNight.push(said);
    else misses.push(said + (twoNights && prev ? " (over the night before too)" : ""));
  };
  const ms = v => (v == null ? null : `${v} ms`), wasRow = r => (prev && prev.rows.get(r.route)) || {};
  const tooFew = rows.filter(r => !r.judged).map(r => `${r.route} (n=${r.count})`);
  for (const r of rows) {
    const was = wasRow(r);
    if (r.judged && r.p95 >= 1000) miss(`p95 ${r.route}`, `${r.route} p95 ${r.p95} ms (limit 1000 ms), n=${r.count}`, ms(was.p95));
    if (r.max > 10000) miss(`max ${r.route}`, `${r.route} max ${r.max} ms (limit 10000 ms)`, ms(was.max));
    if (r.fivexx) miss(`5xx ${r.route}`, `${r.route} ${r.fivexx} 5xx or no answer (limit 0)`, was.fivexx);
  }
  // SCALE-3: retention's own bar is tighter, 800 ms, so it has room under the 1 s.
  for (const r of rows) if (r.judged && r.route === "GET /reports/retention" && r.p95 >= RETENTION_BAR_MS && r.p95 < 1000) miss(`p95 ${r.route}`, `${r.route} p95 ${r.p95} ms (its bar is ${RETENTION_BAR_MS} ms), n=${r.count}`, ms(wasRow(r).p95));
  // SPEED-5: the four budgets, in the run above and at each size on its own.
  for (const r of rows) if (r.judged && BUDGETS[r.route] && r.p95 >= BUDGETS[r.route] && r.p95 < 1000) miss(`p95 ${r.route}`, over(r.route, r.p95, BUDGETS[r.route], r.count, ""), ms(wasRow(r).p95));
  // SPEED-7: a budget over tonight fails when it was over the night before too, or when there is no night before to read.
  for (const b of budgets) {
    const was = (prev && prev.budgets.get(budgetKey(b))) || {}, at = `at ${b.donors.toLocaleString("en-US")} donors`;
    if (b.p95 >= b.budget) miss(budgetKey(b), over(b.route, b.p95, b.budget, b.count, ` ${at}`), ms(was.p95), true);
    if (b.bad) miss(budgetKey(b), `${b.route} ${at} was refused or failed ${b.bad} times`, was.bad, true);
  }
  if (profile.p95 >= PROFILE_BAR_MS) miss("profile", `profile open p95 ${profile.p95} ms (limit ${PROFILE_BAR_MS} ms), n=${profile.count}`, ms(prev && prev.profile && prev.profile.p95));
  if (checkoutTimeouts) miss("waits", `${checkoutTimeouts} waits for a connection gave up (limit 0)`, prev && prev.checkoutTimeouts);
  // FIX-303: with forty people, what follows a gift starts within the limit.
  for (const j of (forty && background && background.jobs) || []) if (AFTER_A_GIFT.includes(j.name) && j.n >= JOBS_MIN && j.p95 >= AFTER_A_GIFT_MS) {
    miss(`late ${j.name}`, `${j.name} started ${j.p95} ms late at p95 (limit ${AFTER_A_GIFT_MS} ms), n=${j.n}`, ms(((prev && prev.jobs && prev.jobs.get(j.name)) || {}).p95));
  }
  // FIX-304: what one open costs, and a page that was refused costs nothing, so it is a miss of its own.
  if (openCost && OPEN_COST_MS && openCost.ms >= OPEN_COST_MS) miss("open cost", `one donor's page costs the web server ${openCost.ms} ms (limit ${OPEN_COST_MS} ms), n=${openCost.n}`, ms(prev && prev.openCost && prev.openCost.ms));
  if (openCost && openCost.bad) miss("open refused", `${openCost.bad} answers were refused or failed while ${openCost.n} donors' pages opened one at a time (limit 0)`, prev && prev.openCost && prev.openCost.bad);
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
    ...(loop ? [`Event loop (SPEED-7): delay since boot p50 ${loop.delayMs ? loop.delayMs.p50 : "?"} ms, p95 ${loop.delayMs ? loop.delayMs.p95 : "?"} ms, p99 ${loop.delayMs ? loop.delayMs.p99 : "?"} ms; ` +
      `${loop.stalls} stalls of ${loop.stallMs} ms or more in this run${loop.stalls ? `, the longest ${loop.worstMs} ms; in flight most often: ${loop.inflight.map(r => `${r.route} (${r.n})`).join(", ")}` : ""}.`] : []),
    ...(background ? backgroundLines(background) : []),
    ...(openCost ? [`One open of a donor's page costs the web server ${openCost.ms} ms (FIX-304, ${openCost.n} people of an organization of ${openCost.donors.toLocaleString("en-US")}, one at a time, twice: ${openCost.rounds.join(" and ")} ms).`] : forty ? ["What one open of a donor's page costs was not read."] : []),
    ...(firstNight.length ? [`Over ${forty ? "a limit with forty people" : "budget"} tonight, ${prev.first ? "the first night this run has been read" : `under it the night before (${prev.at || "?"})`}: a warning, and a fail if it is over again tomorrow: ${firstNight.join("; ")}.`] : []),
    ...(budgets.length && !prev ? ["No night before to read (PREVIOUS unset or unreadable), so a budget over tonight fails."] : []),
    ...(forty && !prev ? ["No night before to read (PREVIOUS unset or unreadable), so a limit passed tonight fails."] : []),
    ...(tooFew.length ? [`Too few to judge (under ${JUDGE_MIN} calls, neither a pass nor a miss): ${tooFew.join("; ")}.`] : []),
    ...(machine ? [machineLine(machine)] : []),
    pass ? "Every route judged is inside the bar." : `Misses: ${misses.join("; ")}.`,
  ];
  const md = lines.join("\n");
  console.log(md);
  const out = { at: new Date().toISOString(), pass, users: USERS, seconds: Math.round(DURATION / 1000), thinkMs: THINK_MS, rows, profile, checkoutTimeouts, tooFew, judgeMin: JUDGE_MIN,
    slowest: { route: slowest.route, ms: Math.round(slowest.ms) }, pool, budgets, misses, firstNight, missed, machine, loop, background, openCost };
  if (firstNight.length && process.env.GITHUB_ACTIONS) for (const w of firstNight) console.log(`::warning::${w} (first night over; it fails if over again on the next night)`);
  if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(out, null, 2));
  // FIX-96: what a red night's issue says, one block per run (the workflow puts the file in the issue as it stands).
  if (process.env.ISSUE) fs.appendFileSync(process.env.ISSUE, issueLines(out).join("\n") + "\n\n");
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n");
  return out;
}

// SPEED-5: the two sizes alone, under a minute: node scripts/load/ten-orgs.js budgets
async function budgetsOnly() {
  const loopFrom = new Date().toISOString();
  const budgets = await budgetLeg(signIn);
  const h = await (await fetch(`${BASE}/health`)).json().catch(() => ({}));
  return report({ stats: new Map(), fivexx: new Map(), slowest: { ms: 0 }, profileOpens: [], checkoutTimeouts: 0, USERS: BUDGET_SIZES.length, DURATION: 0, budgets, loop: loopOf(h, loopFrom) });
}
// SPEED-7 item 4 · THE FIVE BUDGETS ON STAGING. Inside `railway run --environment staging --service web` (the walker's
// password is injected, never printed): sign in as the staging walker, in org_stagewalk (the org the CI walk writes to),
// and run the same rounds as the budget leg: save a gift (STAGING_ROUNDS, default 20, $31 up, each a different amount, on
// a person from the first page), the list and its counts, Gifts by fund, Room to give. Prints p50 and p95 beside the
// budget, the org's size, and Room to give's first look; writes OUT when set. A miss is reported, never a failed exit:
// staging is one size, measured once, not the nightly's bar.
async function stagingBudgets() {
  const h = await (await fetch(`${BASE}/health`)).json();
  if (h.env !== "staging") throw new Error(`Refusing: the API says env ${JSON.stringify(h.env)}, not "staging".`);
  const r = await fetch(`${BASE}/auth/login`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: process.env.STAGING_WALK_EMAIL || "walker@walk.staging.invalid", password: process.env.STAGING_WALK_PASSWORD || "" }) });
  const tok = (await r.json()).token;
  if (!tok) throw new Error(`the staging walker could not sign in (${r.status})`);
  const page = await (await fetch(`${BASE}${LIST_ASK}`, { headers: { authorization: `Bearer ${tok}` } })).json();
  const people = (page.donors || []).map(d => d.id).filter(Boolean);
  const donors = Number(page.total) || people.length;
  if (!people.length) throw new Error("the staging walker's first Donors page is empty");
  const o = { id: "staging", donors, people, room: true };
  const budgets = await budgetLeg(async () => tok, Number(process.env.STAGING_ROUNDS || 20), [o]);
  console.log(`staging ${h.buildSha ? h.buildSha.slice(0, 9) : "?"}, the walk org: ${donors.toLocaleString("en-US")} people on its Donors list`);
  const lines = ["| budget on staging | people | p50 ms | p95 ms | budget ms | n | first ms | max ms |", "|---|---:|---:|---:|---:|---:|---:|---:|",
    ...budgets.map(b => `| ${b.route} | ${b.donors} | ${b.p50} | ${b.p95} | ${b.budget} | ${b.count} | ${b.first ?? ""} | ${b.max} |`)];
  console.log(lines.join("\n"));
  const misses = budgets.filter(b => b.p95 >= b.budget || b.bad).map(b => over(b.route, b.p95, b.budget, b.count, ` on staging at ${b.donors} people`) + (b.bad ? ` (${b.bad} refused)` : ""));
  console.log(misses.length ? `Over on staging: ${misses.join("; ")}.` : "Every budget is inside on staging.");
  if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify({ at: new Date().toISOString(), env: "staging", sha: h.buildSha, donors, budgets, misses }, null, 2));
  return { pass: true };
}

// SPEED-7 item 1: the web's event-loop delay since boot, and its stalls of 100 ms or more inside [from, now], with the routes
// in flight most often during them (server/perf/loopStalls.js). Null from a server that does not report it.
function loopOf(health, from) {
  const l = health && health.loop;
  if (!l || !Array.isArray(l.stalls)) return null;
  const mine = l.stalls.filter(s => s.at >= from);
  const seen = new Map();
  for (const s of mine) for (const r of s.inflight || []) seen.set(r, (seen.get(r) || 0) + 1);
  return { delayMs: l.delayMs, stallMs: l.stallMs, stalls: mine.length, worstMs: mine.length ? Math.max(...mine.map(s => s.ms)) : 0,
    inflight: [...seen].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([route, n]) => ({ route, n })) };
}
// SPEED-7 item 3: a budget is held when it misses on two nights running. PREVIOUS is the night before's load-summary.json
// (the workflow downloads it); a budget over tonight that was under then is a warning, written in the table and the
// summary, and the run stays green for it. With no night before to read, a miss fails: a first night cannot be proven.
const budgetKey = b => `${b.route} @ ${b.donors}`;
function previousNight(forty = false) {
  const read = f => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
  const night = process.env.PREVIOUS ? read(process.env.PREVIOUS) : null;
  if (!night || !Array.isArray(night.budgets)) return null;
  const j = forty ? process.env.PREVIOUS_FORTY && read(process.env.PREVIOUS_FORTY) : night;
  const map = (rows, key) => new Map((rows || []).map(r => [key(r), r]));
  // FIX-96: a night before that ran, and had no forty-person run in it, is this check's first night: a warning.
  if (!j || !Array.isArray(j.rows)) return forty ? { at: night.at, first: true, over: new Set(), rows: new Map(), budgets: new Map() } : { at: night.at, over: overOf(night), rows: new Map(), budgets: map(night.budgets, budgetKey) };
  return { at: j.at, over: overOf(j), rows: map(j.rows, r => r.route), budgets: map(j.budgets, budgetKey), jobs: map(j.background && j.background.jobs, r => r.name), profile: j.profile, openCost: j.openCost, checkoutTimeouts: j.checkoutTimeouts };
}
const overOf = j => new Set([...(j.budgets || []).filter(b => b.p95 >= b.budget || b.bad).map(budgetKey), ...(j.missed || [])]);

// FIX-96 · THIS MACHINE TONIGHT. GitHub lends the nightly a different machine each night, and some are slower. One fixed
// piece of work (a sort in Node, a sum in Postgres; no Steward code and no Steward table in either) is timed before the run
// and printed beside the usual figure, the middle one of the nights before (up to 14, carried from summary to summary).
// It explains a night and never excuses one: nothing here is read by a limit.
async function machineTonight() {
  const { Client } = require("pg");
  const db = new Client({ connectionString: DB });
  await db.connect();
  const js = [], sql = [];
  try {
    for (let i = 0; i < 5; i++) {
      let t0 = performance.now(), n = 1;
      const a = Array.from({ length: 400000 }, () => (n = (n * 48271) % 2147483647));
      a.sort((x, y) => x - y);
      js.push(performance.now() - t0);
      t0 = performance.now();
      await db.query("SELECT SUM(hashint8(i)::bigint) FROM generate_series(1, 1000000) i");
      sql.push(performance.now() - t0);
    }
  } finally { await db.end(); }
  const node = Math.round(pct(js, 50)), postgres = Math.round(pct(sql, 50));
  let before = [];
  try { before = JSON.parse(fs.readFileSync(process.env.PREVIOUS, "utf8")).machine.nights || []; } catch { /* no night before */ }
  return { ms: node + postgres, node, postgres, usual: before.length ? Math.round(pct(before, 50)) : null, nights: [...before, node + postgres].slice(-14) };
}
function machineLine(m) {
  const than = m.usual ? Math.round((m.ms / m.usual - 1) * 100) : null;
  return `This machine tonight: the fixed piece of work took ${m.ms} ms (Node ${m.node}, Postgres ${m.postgres}). ` +
    (m.usual ? `Usual: ${m.usual} ms, so it is ${than === 0 ? "as quick as usual" : `${Math.abs(than)}% ${than > 0 ? "slower" : "quicker"} than usual`}.` : "No usual figure yet.") +
    " No limit moves with it.";
}
// The misses as a list a person can read without opening the run.
function issueLines(out) {
  const list = (head, rows) => (rows.length ? ["", head, ...rows.map(x => `- ${x}`)] : []);
  return [`**${out.users} people for ${out.seconds} seconds: ${out.pass ? "inside every limit" : "over"}**`,
    ...list("Over tonight:", out.misses), ...list("Over for the first night, a warning:", out.firstNight), ...(out.machine ? ["", machineLine(out.machine)] : [])];
}

module.exports = { AFTER_A_GIFT, AFTER_A_GIFT_MS, OPEN_COST_MS, BUDGETS, ROOM_SIZES, ORGS, OTHER_REPORTS, JUDGE_MIN, routeOf, report, issueLines, extras };
if (require.main === module) {
  (MODE === "staging" ? stagingBudgets().then(() => process.exit(0)) : MODE === "seed" ? seed() : MODE === "warm" ? (async () => { const { pool } = require("./seed-many"); await warmRooms(pool); await pool.end(); })() : MODE === "run" || MODE === "forty" || MODE === "budgets" ? (MODE === "budgets" ? budgetsOnly() : run({ forty: MODE === "forty" })).then(o => process.exit(o.pass ? 0 : 1)) : Promise.reject(new Error("usage: ten-orgs.js seed|warm|run|forty|budgets|staging")))
    .catch(e => { console.error(e.stack || e.message); process.exit(1); });
}
