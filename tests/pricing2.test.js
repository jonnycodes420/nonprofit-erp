// PRICING-2 · ONE PRICE, COMPUTED ONCE. It guards money: what each org is priced at, which
// records set that price, and that Stripe, Billing and the public site all read one file.
//
//   §1  every band edge (500/501, 1,000/1,001, 2,500/2,501, 10,000/10,001), counted by the server
//   §2  a record is a gift in the last 24 months, on the org's own days: a gift exactly 24 months
//       ago counts, one 24 months and a day ago does not, and an org whose day has already turned
//       (Kiritimati, at noon New York) opens its window a day later
//   §3  annual = 10 × monthly, for every band, on Billing and in shared/pricing.js
//   §4  an /ops term beats the band (a negotiated rate, free until a date), and ending it puts the band back
//   §5  a quote org (over 10,000 records) has no computed price, until Jonathan quotes one
//   §6  Stripe's price for each band equals Billing's (scripts/ops/stripe-live-prices.js against a mock)
//   §8  PRICING-3: an org on a band no longer sold (r500, r2500) keeps the price it was sold at, is never
//       measured or moved, is offered to nobody new, and its Stripe price is still recognised at renewal
//   §9  PRICING-3's money review, on a server with its settings wrong: an old plan is sold only to whoever is on it, a
//       setup fee owed and not set is refused, one at another amount is refused, no old notice moves anybody onto a held band
//   §7  the public site's built pages and the landing copy carry no plan dollar amount
//
// WHAT WOULD MAKE THIS FAIL (each planted and watched go red before the green was trusted):
//   · a band edge off by one (`<` for `<=`) in shared/pricing.js                      → §1
//   · the window as `>` instead of `>=`, or opened on New York's day for every org     → §2
//   · an annual written down instead of computed, or eleven months for twelve          → §3
//   · priceFor reading the band before the terms                                       → §4
//   · a quote org given the top band's price                                           → §5
//   · one band's price changed in a COPY of shared/pricing.js: the script prices Stripe from the
//     copy and Billing does not, and §6 goes red. The suite runs that plant itself, every run.
//   · a held band treated as one on sale (bandOfPlan returning it), or its variables dropped from the webhook's map → §8
//   · tierById for soldTierById in the renewal move, or create-checkout, closeMint, quotes as they were at c2601d85 → §9
//   · a plan figure on a marketing page                                                → §7
"use strict";
if (!require("./lib/pinnedStack").runPinnedOrContinue(__filename)) return;

const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const bcrypt = require("bcryptjs");
const { execFileSync, spawn } = require("child_process");
const { ok, summary, login, api, q, closeDb, waitFor } = require("./helpers");
const { testNow } = require("./clock");
const P = require("../shared/pricing.js");
const R = require("../shared/numbers/records");

const ROOT = path.join(__dirname, "..");
const CLIENT = path.join(ROOT, "client");
const PW = "loadtest1234";
const HELD = "org_p2_held", HELD_TOP = "org_p2_heldtop";
const NY = "org_p2_ny", KIRI = "org_p2_kiri", BIG = "org_p2_big", TERMS = "org_p2_terms";
const ORGS = [NY, KIRI, BIG, TERMS, HELD, HELD_TOP];
const SUPER = "p2-super@t.local";

// The org's civil today, in its own zone, on the run's clock.
const todayIn = tz => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(testNow()));
// 24 months back on the calendar; a day that month lacks is its last day (Postgres's rule).
function monthsBack(ymd, n) {
  let [y, m, d] = ymd.split("-").map(Number);
  m -= n; while (m < 1) { m += 12; y -= 1; }
  while (m > 12) { m -= 12; y += 1; }   // main-fix: a month ahead of a December day is next January, never month 13
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${String(m).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}
const dayBefore = ymd => new Date(Date.parse(ymd + "T12:00:00Z") - 86400000).toISOString().slice(0, 10);

async function wipe() {
  for (const o of ORGS) {
    for (const t of ["org_price_terms", "gifts", "donors", "users", "org_record_months"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [o]).catch(() => {});
    await q(`DELETE FROM orgs WHERE id=$1`, [o]).catch(() => {});
  }
  await q(`DELETE FROM users WHERE email=$1`, [SUPER]).catch(() => {});
}
async function addOrg(id, tz, plan = "b500_monthly", status = "active") {
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,$2,$3,1,$6,$4,$5)`,
    [id, "Pricing Two " + id.slice(7), id.replace(/_/g, "-"), plan, tz, status]);
}
// n people, each with one $25 gift on `date`.
async function addGivers(org, prefix, n, date) {
  await q(`INSERT INTO donors (id,org_id,name,total_giving) SELECT $2 || g, $1, 'Giver ' || g, 25 FROM generate_series(1,$3::int) g`, [org, prefix, n]);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,created_by,created_by_name)
           SELECT 'g' || $2 || g, $1, $2 || g, 25, $4, 'system:test', 'test' FROM generate_series(1,$3::int) g`, [org, prefix, n, date]);
}
const count = org => R.countRecords((sql, args) => q(sql.replace(/\?/g, (() => { let i = 0; return () => "$" + (++i); })()), args), org);

// ── a Stripe mock for the price script: products and prices, nothing else ──
function stripeMock() {
  const prices = [], products = [];
  const srv = http.createServer((req, res) => {
    let b = ""; req.on("data", c => b += c);
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      const u = new URL(req.url, "http://x");
      const form = new URLSearchParams(b);
      if (req.method === "GET" && u.pathname === "/v1/products") return res.end(JSON.stringify({ object: "list", data: products, has_more: false }));
      if (req.method === "POST" && u.pathname === "/v1/products") {
        const p = { id: "prod_p2_" + (products.length + 1), object: "product", active: true, name: form.get("name"), metadata: { steward_band: form.get("metadata[steward_band]") } };
        products.push(p); return res.end(JSON.stringify(p));
      }
      if (req.method === "GET" && u.pathname === "/v1/prices") {
        const key = u.searchParams.get("lookup_keys[0]") || u.searchParams.get("lookup_keys[]");
        return res.end(JSON.stringify({ object: "list", data: prices.filter(p => p.lookup_key === key).slice(-1), has_more: false }));
      }
      if (req.method === "POST" && u.pathname === "/v1/prices") {
        const p = { id: "price_p2_" + (prices.length + 1), object: "price", active: true, currency: form.get("currency"), unit_amount: Number(form.get("unit_amount")),
          lookup_key: form.get("lookup_key"), product: form.get("product"),
          recurring: form.get("recurring[interval]") ? { interval: form.get("recurring[interval]"), interval_count: 1 } : null };
        prices.push(p); return res.end(JSON.stringify(p));
      }
      res.statusCode = 404; res.end(JSON.stringify({ error: { message: "mock: " + req.method + " " + req.url } }));
    });
  });
  return new Promise(r => srv.listen(0, () => r({ srv, prices, port: srv.address().port })));
}
// The prices the script makes in Stripe, by env name → cents, from `file` (the price file it reads).
async function stripePricesFrom(file) {
  const m = await stripeMock();
  // Async, so this process's event loop keeps answering the mock while the script runs.
  const out = await new Promise(resolve => {
    const c = spawn(process.execPath, [path.join(ROOT, "scripts", "ops", "stripe-live-prices.js")],
      { env: { ...process.env, STRIPE_BILLING_SECRET_KEY: "sk_test_p2", STRIPE_BILLING_API_BASE: `http://127.0.0.1:${m.port}`, ...(file ? { PRICING_FILE: file } : {}) } });
    let stdout = "", stderr = "";
    c.stdout.on("data", d => stdout += d); c.stderr.on("data", d => stderr += d);
    const kill = setTimeout(() => c.kill(), 60000);
    c.on("close", status => { clearTimeout(kill); resolve({ status, stdout, stderr }); });
  });
  m.srv.close();
  const lines = Object.fromEntries((out.stdout || "").split("\n").filter(l => /^STRIPE_PRICE_\w+=price_/.test(l)).map(l => l.split("=")));
  const byId = Object.fromEntries(m.prices.map(p => [p.id, p]));
  return { status: out.status, stderr: out.stderr, made: m.prices.length, cents: Object.fromEntries(Object.entries(lines).map(([k, id]) => [k, byId[id] && byId[id].unit_amount])) };
}
// ── §9's Stripe: prices at shared/pricing.js's amounts, pages it remembers, one subscription that can be moved ──
function billingMock() {
  const TIERS = require("../server/billing/pricing"), pages = [], moves = [];
  const priceOf = id => { const x = /^price_test_([br]\d+)([mys])$/.exec(id), t = x && TIERS.tierById(x[1]); return t && { id, object: "price", currency: "usd", unit_amount: (x[2] === "m" ? t.monthlyUsd : x[2] === "y" ? t.yearlyUsd : t.setupUsd) * 100, recurring: x[2] === "s" ? null : { interval: x[2] === "y" ? "year" : "month", interval_count: 1 } }; };
  const sub = { id: "sub_p2_big", object: "subscription", status: "active", items: { data: [{ id: "si_p2", price: priceOf("price_test_r10000m") }] }, metadata: {} };
  const srv = http.createServer((req, res) => {
    let b = ""; req.on("data", c => b += c);
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      const p = new URL(req.url, "http://x").pathname, form = new URLSearchParams(b), send = o => res.end(JSON.stringify(o)), post = req.method === "POST";
      let x;
      if ((x = /^\/v1\/prices\/(.+)$/.exec(p)) && priceOf(x[1])) return send(priceOf(x[1]));
      if (p === "/v1/checkout/sessions" && post) { const id = "cs_p2_" + (pages.length + 1); pages.push({ id, url: "https://checkout.stripe.test/" + id, form }); return send({ id, object: "checkout.session", url: pages[pages.length - 1].url, status: "open" }); }
      if (p === "/v1/customers" && post) return send({ id: "cus_p2_" + form.get("metadata[orgId]"), object: "customer" });
      if ((x = /^\/v1\/customers\/([^/]+)$/.exec(p))) return send({ id: x[1], object: "customer" });
      if (p === "/v1/subscriptions/sub_p2_big") { if (post) moves.push(form.get("items[0][price]")); return send(sub); }
      if (req.method === "GET" && /^\/v1\/(checkout\/sessions|subscriptions|invoices)$/.test(p)) return send({ object: "list", data: [], has_more: false });
      res.statusCode = 404; send({ error: { type: "invalid_request_error", message: "mock: " + req.method + " " + req.url } });
    });
  });
  return new Promise(r => srv.listen(0, () => r({ srv, pages, moves, port: srv.address().port })));
}
async function secondServer(mockPort, env) {
  const port = await new Promise(r => { const s = http.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
  const log = fs.openSync(path.join(process.env.SUITE_LOG_DIR || os.tmpdir(), `p2-second-server-${process.pid}.log`), "w");
  const c = spawn(process.execPath, ["server.js"], { cwd: ROOT, stdio: ["ignore", log, log],
    env: { ...process.env, PORT: String(port), DISABLE_BACKGROUND_TICKS: "1", SESSION_CACHE_TTL_MS: "0", JWT_SECRET: process.env.JWT_SECRET || "local-test-secret", SENTRY_DSN: "",
      STEWARD_CREDENTIAL_KEY: process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789", RESEND_API_KEY: "re_dummy_local", RESEND_BASE_URL: "http://localhost:9",
      STRIPE_SECRET_KEY: "sk_test_dummy", STRIPE_API_BASE: "http://localhost:9", STRIPE_BILLING_SECRET_KEY: "sk_test_dummy", STRIPE_BILLING_API_BASE: `http://localhost:${mockPort}`,
      ...Object.fromEntries([...P.BANDS, ...P.HELD_BANDS].flatMap(b => [[b.envMonthly, `price_test_${b.id}m`], [b.envYearly, `price_test_${b.id}y`], [b.envSetup, `price_test_${b.id}s`]])), ...env } });
  const gone = new Promise(r => c.on("exit", r)), base = `http://localhost:${port}`;
  const up = await waitFor(() => fetch(base + "/ready").then(r => r.ok, () => false), { timeout: 180000, interval: 250 });
  if (!up) { c.kill(); throw new Error("§9's server did not start"); }
  return { base, stop: async () => { c.kill("SIGTERM"); await gone; fs.closeSync(log); } };
}
const call = async (base, method, p, token, body) => {
  const r = await fetch(base + p, { method, headers: { "Content-Type": "application/json", Authorization: "Bearer " + token }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

// Billing's figure for each band's env name, in cents, from GET /public/pricing (shared/pricing.js, served).
const billingCents = tiers => Object.fromEntries(P.BANDS.flatMap(b => {
  const t = tiers.find(x => x.id === b.id) || {};
  return [[b.envMonthly, t.monthlyUsd * 100], [b.envYearly, t.yearlyUsd * 100], [b.envSetup, t.setupUsd * 100]];
}));
const same = (a, b) => Object.keys(b).length === Object.keys(a).length && Object.keys(b).every(k => a[k] === b[k]);

(async () => {
  await wipe();
  const hash = bcrypt.hashSync(PW, 10);
  await addOrg(NY, "America/New_York");
  await addOrg(KIRI, "Pacific/Kiritimati");
  await addOrg(BIG, "America/New_York", "r10000_monthly");
  await addOrg(TERMS, "America/New_York", "b2500_yearly", "trialing");   // before its plan starts, so the setup fee is still ahead
  await addOrg(HELD, "America/New_York", "r2500_monthly");
  await addOrg(HELD_TOP, "America/New_York", "r500_yearly");
  const admin = id => `p2-admin-${id.slice(7)}@t.local`;
  for (const o of ORGS) await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Admin','admin')`, ["u_" + o, o, admin(o), hash]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role,is_super_admin) VALUES ('u_p2_super',$1,$2,$3,'Jonathan Test','admin',true)`, [NY, SUPER, hash]);
  const tok = {}; for (const o of ORGS) tok[o] = await login(admin(o));
  const sup = await login(SUPER);
  // FIX-62: an answer that isn't 200 says so in the failure, not as a missing count.
  const status = async o => { const r = await api("GET", "/billing/status", tok[o]); return r.status === 200 ? r.body : { http: r.status, said: r.body, ms: Math.round(r.ms) }; };

  // ── §2 · THE 24-MONTH WINDOW, ON THE ORG'S OWN DAYS ───────────────────────────────
  {
    const nyToday = todayIn("America/New_York"), kiriToday = todayIn("Pacific/Kiritimati");
    const edge = monthsBack(nyToday, 24), past = dayBefore(edge);
    ok("§2 the run is on a day where Kiritimati is already a day ahead of New York (noon NY)", kiriToday > nyToday, { nyToday, kiriToday });
    await addGivers(NY, "p2ny_edge", 1, edge);       // exactly 24 months ago: a record
    await addGivers(NY, "p2ny_past", 1, past);       // 24 months and a day ago: not a record
    await addGivers(NY, "p2ny_now", 1, nyToday);     // today: a record
    // A person whose only rows are a refund in full and a soft credit is not a record.
    await q(`INSERT INTO donors (id,org_id,name,total_giving) VALUES ('p2ny_refunded',$1,'Refunded Only',0)`, [NY]);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,refunded_in_full,created_by,created_by_name) VALUES ('gp2ny_ref',$1,'p2ny_refunded',40,$2,true,'system:test','test')`, [NY, nyToday]);
    const nyCount = await count(NY);
    ok("§2 a gift exactly 24 months ago counts, one 24 months and a day ago does not, a refund in full does not", nyCount === 2, { nyCount, edge, past });
    const s = await status(NY);
    ok("§2 Billing shows that same count, with the sentence that defines it", s.records === 2 && s.recordSentence === R.SENTENCE && /last 24 months/.test(s.recordSentence), { records: s.records, sentence: s.recordSentence });
    const gap = (await api("GET", "/billing/records-gap", tok[NY])).body || {};
    ok("§2 the line under Records reads the same count and still adds up to the Donors tab", gap.records === 2 && gap.foots === true, gap);
    // Kiritimati's today is NY's tomorrow, so NY's 24-months-ago day is 24 months and a day ago there.
    await addGivers(KIRI, "p2ki_nyedge", 1, edge);
    await addGivers(KIRI, "p2ki_edge", 1, monthsBack(kiriToday, 24));
    const kiriCount = await count(KIRI);
    ok("§2 the window opens on the org's own day: in Kiritimati New York's edge day is already outside", kiriCount === 1, { kiriCount, kiriToday });
  }

  // ── §1 · EVERY BAND EDGE, COUNTED BY THE SERVER ───────────────────────────────────
  {
    const today = todayIn("America/New_York");
    const pure = [[0, "b500"], [500, "b500"], [501, "b1000"], [1000, "b1000"], [1001, "b2500"], [2500, "b2500"], [2501, "r10000"], [10000, "r10000"], [10001, "quote"]];
    ok("§1 shared/pricing.js puts every edge in its band (500/501, 1,000/1,001, 2,500/2,501, 10,000/10,001)", pure.every(([n, b]) => P.bandForRecords(n).id === b),
      pure.map(([n]) => [n, P.bandForRecords(n).id]));
    // The server, counting real rows: BIG grows across each edge.
    let have = 0;
    const growTo = async n => { await addGivers(BIG, `p2b${have}_`, n - have, today); have = n; return status(BIG); };
    const edges = [];
    // FIX-62: a new database has no statistics on gifts until the server's background index build ends in an
    // ANALYZE (server/db/scale4Indexes.js). A count before that was planned on gifts_recent, rereading the whole
    // org's gifts for every person: past the 10 s limit at 10,000 people, and Billing had no count (CI, 14 and
    // 16 Dec, once each, then fine). That moment, held. RED WITHOUT: the one pass in records.js COUNTS_SQL.
    // (This suite has a database of its own: tests/lib/pinnedStack.js.)
    // Two builders work on gifts at once (list5 and scale4): both sets there, both locks let go, or the ALTER below
    // meets the other's CREATE INDEX CONCURRENTLY and one of them is a deadlock.
    const names = ["list5Indexes", "scale4Indexes"].flatMap(f => require(`../server/db/${f}`).INDEXES.map(x => x.name));
    const built = await waitFor(async () => (await q(`SELECT (SELECT last_analyze FROM pg_stat_user_tables WHERE relname = 'gifts') IS NOT NULL
        AND (SELECT COUNT(*) FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE c.relname = ANY($1) AND i.indisvalid) = $2
        AND NOT EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
              AND objid::bigint IN (hashtext('list5-indexes')::bigint & 4294967295, hashtext('scale4-indexes')::bigint & 4294967295)) AS done`, [names, names.length]))[0].done, { timeout: 60000 });
    ok("§1 the server's own background index build has finished", !!built, built);
    for (const t of ["donors", "gifts"]) await q(`ALTER TABLE ${t} SET (autovacuum_enabled = off)`);
    await q(`DELETE FROM pg_statistic WHERE starelid = 'gifts'::regclass`);
    await q(`UPDATE pg_class SET reltuples = -1, relpages = 0, relallvisible = 0 WHERE oid = 'gifts'::regclass`);
    for (const [n, band] of [[500, "b500"], [501, "b1000"], [1000, "b1000"], [1001, "b2500"], [2500, "b2500"], [2501, "r10000"], [10000, "r10000"], [10001, "quote"]]) {
      const s = await growTo(n);
      if (n === 500) await q(`ANALYZE donors`);
      edges.push({ n, ...(s.http ? s : {}), records: s.records, band: s.band && s.band.id, want: band });
    }
    ok("§1 Billing's band at each edge, from the server's own count", edges.every(e => e.records === e.n && e.band === e.want), edges);
  }

  // ── §5 · A QUOTE ORG HAS NO COMPUTED PRICE ────────────────────────────────────────
  {
    const s = await status(BIG);
    ok("§5 over 10,000 records Billing shows no price, only \"Your plan is set with Steward.\"",
      s.band && s.band.quote === true && s.priceUsd == null && s.monthlyPriceUsd == null && s.quoteLine === "Your plan is set with Steward." && s.setupFee.usd == null, s);
    ok("§5 …and shared/pricing.js computes no price for it either", P.priceFor({ org: { plan: "r10000_monthly" }, records: 10001 }).monthlyUsd == null);
    const r = await api("POST", `/ops/pricing/${BIG}/terms`, sup, { kind: "quote", monthlyUsd: 900, reason: "Quoted on the call" });
    const s2 = await status(BIG);
    ok("§5 a quote set on /ops is its price, annual ten times it, with the reason and who set it",
      r.status === 201 && s2.priceUsd === 900 && s2.annualPriceUsd === 9000 && r.body.term.reason === "Quoted on the call" && r.body.term.created_by === "u_p2_super" && !!r.body.term.created_by_name, { r: r.body, s2 });
    const notOps = await api("POST", `/ops/pricing/${BIG}/terms`, tok[BIG], { kind: "rate", monthlyUsd: 1, reason: "self-serve" });
    ok("§5 only a super-admin sets terms: the org's own admin gets a 404 and nothing is written", notOps.status === 404
      && (await q(`SELECT COUNT(*)::int AS c FROM org_price_terms WHERE org_id=$1 AND kind='rate'`, [BIG]))[0].c === 0, notOps.status);
  }

  // ── §3 · ANNUAL = 10 × MONTHLY ────────────────────────────────────────────────────
  {
    ok("§3 shared/pricing.js: every band's annual is ten times its monthly", P.ANNUAL_MONTHS === 10 && P.BANDS.every(b => P.bandPrice(b, "yearly").annualUsd === b.monthlyUsd * 10));
    const pub = (await api("GET", "/public/pricing")).body || {};
    ok("§3 the served list (what Billing and the close link read): annual is ten times monthly", P.BANDS.every(b => { const t = pub.tiers.find(x => x.id === b.id); return t && t.yearlyUsd === t.monthlyUsd * 10 && t.monthlyUsd === b.monthlyUsd; }), pub.tiers);
    await addGivers(TERMS, "p2t_", 1600, todayIn("America/New_York"));
    const s = await status(TERMS);
    const b2500 = P.bandById("b2500");
    ok("§3 an annual org in 1,001 to 2,500 is billed ten months for twelve, once a year, with that band's setup fee",
      s.band.id === "b2500" && s.interval === "yearly" && s.intervalLabel === "Annual" && s.priceUsd === b2500.monthlyUsd * 10 && s.setupFee.usd === b2500.setupUsd && s.priceSource === "band", s);
    ok("§3 …and Billing says how far it is from the next band", s.toNextBand === 2500 - 1600 + 1 && s.nextBand.id === "r10000" && /more records would move you up to the next band\. Up to 10,000 records: \$529 a month\./.test(s.nextBand.sentence), s.nextBand);
    // HONEST-7 item 2: her own band as a rung of the same ladder as the next; and before the first charge, the date and
    // the amount (her annual price, and the setup fee the first charge carries). Red on main: neither field existed,
    // and an earlier plan read "Nothing billed".
    ok("§3 …and says her own band as a rung of the same ladder", s.bandLine === "Up to 2,500 records: $399 a month", s.bandLine);
    const due = (b2500.monthlyUsd * 10 + b2500.setupUsd).toLocaleString("en-US");
    const chargeRe = new RegExp(`^Nothing charged yet\\. First charge [A-Z][a-z]+ \\d{1,2}, \\d{4}: \\$${due}, the setup fee included\\.$`);
    ok("§3 …and before the first charge: 'Nothing charged yet. First charge <date>: $X'",
      s.isTrial && Date.parse(s.trialEndsAt) > require("./clock").testNow() ? chargeRe.test(s.chargeLine || "") : /^Nothing charged yet/.test(s.chargeLine || "") || s.hasSubscription,
      { chargeLine: s.chargeLine, isTrial: s.isTrial, trialEndsAt: s.trialEndsAt, due });
  }

  // ── §4 · AN /ops OVERRIDE BEATS THE BAND ──────────────────────────────────────────
  {
    const rate = await api("POST", `/ops/pricing/${TERMS}/terms`, sup, { kind: "rate", monthlyUsd: 150, reason: "Pilot rate" });
    const waived = await api("POST", `/ops/pricing/${TERMS}/terms`, sup, { kind: "setup_waived", reason: "Pilot" });
    const s = await status(TERMS);
    ok("§4 a negotiated rate beats the band, annual at ten times it, setup waived", rate.status === 201 && waived.status === 201
      && s.priceSource === "rate" && s.priceUsd === 1500 && s.monthlyPriceUsd === 150 && s.setupFee.waived === true && s.setupFee.usd === 0, s);
    const noReason = await api("POST", `/ops/pricing/${TERMS}/terms`, sup, { kind: "rate", monthlyUsd: 10, reason: "" });
    ok("§4 a term with no reason is refused, in words", noReason.status === 400 && /why/i.test(noReason.body.message), noReason.body);
    const until = monthsBack(todayIn("America/New_York"), -1);
    await api("POST", `/ops/pricing/${TERMS}/terms`, sup, { kind: "free_until", untilOn: until, reason: "Free first month" });
    const f = await status(TERMS);
    ok("§4 free until a date beats the rate while it runs", f.priceSource === "free_until" && f.priceUsd === 0 && f.freeUntil === until, f);
    const open = await q(`SELECT id, kind FROM org_price_terms WHERE org_id=$1 AND ended_at IS NULL`, [TERMS]);
    for (const t of open) await api("POST", `/ops/pricing/terms/${t.id}/end`, sup, {});
    const back = await status(TERMS);
    const kept = await q(`SELECT COUNT(*)::int AS c FROM org_price_terms WHERE org_id=$1 AND ended_at IS NOT NULL AND ended_by='u_p2_super'`, [TERMS]);
    ok("§4 ending the terms puts the band's price back, and every ended term stays in the history with who ended it",
      back.priceSource === "band" && back.priceUsd === P.bandById("b2500").monthlyUsd * 10 && kept[0].c === open.length, { back: back.priceSource, kept: kept[0].c });
    const ops = (await api("GET", "/ops/pricing", sup)).body || {};
    const row = (ops.rows || []).find(r => r.id === TERMS);
    ok("§4 /ops lists the org with its records, band and price (the same price Billing shows)", row && row.records === 1600 && row.price.band === "b2500" && row.price.chargeUsd === back.priceUsd, row);
  }

  // ── §6 · STRIPE'S PRICE FOR EACH BAND EQUALS BILLING'S ────────────────────────────
  {
    const pub = (await api("GET", "/public/pricing")).body || {};
    const want = billingCents(pub.tiers || []);
    const real = await stripePricesFrom(null);
    ok("§6 the price script makes one monthly, one annual and one setup price per band, in test mode", real.status === 0 && real.made === P.BANDS.length * 3, { status: real.status, made: real.made, err: real.stderr });
    ok("§6 every Stripe price the script makes equals Billing's figure for it, to the cent", same(real.cents, want), { stripe: real.cents, billing: want });
    // The plant, every run: a COPY of the price file with one band's price changed.
    const copy = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "p2-")), "pricing-copy.mjs");
    fs.writeFileSync(copy, fs.readFileSync(path.join(ROOT, "shared", "pricing.js"), "utf8").replace(/monthlyUsd: 399,/, "monthlyUsd: 409,"));
    const planted = await stripePricesFrom(copy);
    ok("§6 PROVED ABLE TO FAIL: a copy with one band price changed makes Stripe prices Billing does not show, and the check goes red",
      planted.status === 0 && !same(planted.cents, want) && planted.cents.STRIPE_PRICE_B2500_MONTHLY === 40900, planted.cents);
  }

  // ── §8 · PRICING-3: A HELD BAND KEEPS ITS PRICE ───────────────────────────────────
  {
    await addGivers(HELD, "p2h_", 700, todayIn("America/New_York"));       // 700 people now cost $249 to somebody new
    await addGivers(HELD_TOP, "p2ht_", 501, todayIn("America/New_York"));  // one past the band it bought
    // A notice raised before this shipped must not be shown, and must not move anybody, a yes on file or not (FIX-293 asks for one).
    await q(`UPDATE orgs SET tier_notice_band='r2500', tier_notice_at=NOW(), tier_notice_effective_at=NOW(), tier_notice_agreed_at=NOW(), stripe_subscription_id='sub_p2_heldtop' WHERE id=$1`, [HELD_TOP]);
    const a = await status(HELD), b = await status(HELD_TOP);
    ok("§8 700 records on the old 501 to 2,500 band: still $399 a month, no next band, no rung of today's ladder",
      a.priceUsd === 399 && a.annualPriceUsd === 3990 && a.planLine.name === "501 to 2,500 records" && a.nextBand === null && a.bandLine === null && a.notice === null, a);
    ok("§8 501 records on the old Up to 500 annual plan: still $2,490 a year, and an old notice is not shown",
      b.priceUsd === 2490 && b.interval === "yearly" && b.planLine.name === "Up to 500 records" && b.nextBand === null && b.notice === null, b);
    for (const o of [HELD, HELD_TOP]) {
      const r = await api("GET", "/billing/donor-band?recount=1", tok[o]);
      ok(`§8 ${o} is never measured against today's bands`, r.body.checked === false && r.body.reason === "no_band_on_this_plan", r.body);
    }
    const mv = await api("POST", "/billing/band/apply-now", tok[HELD_TOP], {});
    const [row] = await q(`SELECT plan FROM orgs WHERE id=$1`, [HELD_TOP]);
    ok("§8 …and never moved at a renewal", mv.status === 200 && mv.body.moved.length === 0 && row.plan === "r500_yearly", { mv: mv.body, row });
    const BP = require("../server/billing/billingPlans");
    const env = { STRIPE_PRICE_R500_MONTHLY: "price_old", STRIPE_PRICE_B500_MONTHLY: "price_new", STRIPE_PRICE_R2500_YEARLY: "price_old_y" };
    ok("§8 the webhook tells the old price from the new one for the same size, and still knows the old annual",
      BP.planForPriceId("price_old", env) === "r500_monthly" && BP.planForPriceId("price_new", env) === "b500_monthly" && BP.planForPriceId("price_old_y", env) === "r2500_yearly");
    const pub = (await api("GET", "/public/pricing")).body || {};
    const sold = await api("POST", "/admin/close-links", sup, { orgName: "Late Asker", contactEmail: "late@p2.test", plan: "r500_monthly" });
    ok("§8 nobody new is sold one: not in the picker, and a close link on one is refused",
      pub.tiers.map(t => t.id).join() === "b500,b1000,b2500,r10000" && sold.status === 400 && sold.body.error === "invalid_plan", { tiers: pub.tiers.map(t => t.id), sold: sold.body });
    ok("§8 every band charges a setup fee, the smallest included", P.BANDS.map(x => x.setupUsd).join() === "75,250,500,750", P.BANDS.map(x => x.setupUsd));
  }

  // ── §9 · PRICING-3's MONEY REVIEW: A SERVER WITH ITS SETTINGS WRONG ───────────────
  // Its own server on this database: b500's setup fee setting is missing, b1000's points at a $500 one,
  // and Stripe is a mock that remembers the pages it was asked for.
  {
    const m = await billingMock();
    const srv = await secondServer(m.port, { STRIPE_PRICE_B500_SETUP: "", STRIPE_PRICE_B1000_SETUP: "price_test_r2500s" });
    try {
      const ask = (o, body) => call(srv.base, "POST", "/billing/create-checkout", tok[o], body);
      const line = r => { const p = r.body.url && m.pages.find(x => x.url === r.body.url); return p ? [...p.form.entries()].filter(([k]) => /^line_items\[\d+\]\[price\]$/.test(k)).map(([, v]) => v).join() : null; };
      const free = o => q(`UPDATE orgs SET subscription_status='canceled', stripe_subscription_id=NULL, tier_notice_band=NULL, tier_notice_effective_at=NULL WHERE id=$1`, [o]);
      for (const o of [TERMS, BIG, HELD, HELD_TOP]) await free(o);

      // 1 · a held plan is sold only to the organization that is on it
      const before = m.pages.length;
      const n1 = await ask(BIG, { plan: "r500_monthly" }), n2 = await ask(TERMS, { plan: "r2500_yearly" }), n3 = await ask(HELD, { plan: "r500_monthly" });
      ok("§9 somebody not on an old plan can't buy one, from a page left open or any other way, and is told to reload",
        [n1, n2, n3].every(r => r.status === 409 && r.body.error === "plan_not_sold" && /Reload this page/.test(r.body.message)) && m.pages.length === before, [n1.body, n2.body, n3.body]);
      const keep = await ask(HELD, { keep: true }), again = await ask(HELD_TOP, { plan: "r500_yearly" });
      ok("§9 …and an organization on one gets that same plan back, from Keep Steward or by asking for it again",
        keep.status === 200 && line(keep) === "price_test_r2500m,price_test_r2500s" && again.status === 200 && line(again) === "price_test_r500y,price_test_r500s", { keep: [keep.body, line(keep)], again: [again.body, line(again)] });

      // 2 · a setup fee that is owed and has no Stripe price: refused, never quietly dropped
      const at = m.pages.length, fee = await ask(TERMS, { plan: "b500_monthly" });
      const link = await call(srv.base, "POST", "/admin/close-links", sup, { orgName: "No Fee Set", contactEmail: "nofee@p2.test", plan: "b500_monthly" });
      ok("§9 a setup fee with no Stripe price set: Settings and a new close link both refuse, and no page is made",
        [fee, link].every(r => r.status === 400 && r.body.error === "plan_not_configured" && /setup fee/.test(r.body.message)) && m.pages.length === at, { fee: fee.body, link: link.body });
      await q(`UPDATE orgs SET setup_fee_paid_at=NOW() WHERE id=$1`, [TERMS]);
      const paid = await ask(TERMS, { plan: "b500_monthly" });
      ok("§9 …and somebody who already paid theirs is not refused for it", paid.status === 200 && line(paid) === "price_test_b500m", { body: paid.body, line: line(paid) });

      // 4 · the fee's amount is compared with Stripe before a link says it
      const wrong = await call(srv.base, "POST", "/admin/close-links", sup, { orgName: "Wrong Fee", contactEmail: "wrongfee@p2.test", plan: "b1000_monthly" });
      ok("§9 a setup fee setting pointed at another amount: no close link, and both amounts are named",
        wrong.status === 400 && wrong.body.error === "plan_price_mismatch" && /\$500\.00/.test(wrong.body.message) && /\$250/.test(wrong.body.message), wrong.body);

      // 3 · a notice written before the change never moves anybody onto a held band
      await q(`UPDATE orgs SET subscription_status='active', stripe_subscription_id='sub_p2_big', tier_notice_band='r2500', tier_notice_at=NOW(), tier_notice_effective_at=NOW(), tier_notice_agreed_at=NOW() WHERE id=$1`, [BIG]);
      await q(`DELETE FROM org_price_terms WHERE org_id=$1`, [BIG]);
      const mv = await call(srv.base, "POST", "/billing/band/apply-now", tok[BIG], {}), [row] = await q(`SELECT plan FROM orgs WHERE id=$1`, [BIG]);
      ok("§9 an old notice naming a held band moves nobody onto it, even with a yes on file, and Stripe is not told to", mv.status === 200 && mv.body.moved.length === 0 && m.moves.length === 0 && row.plan === "r10000_monthly", { mv: mv.body, moves: m.moves, row });
      await q(`UPDATE orgs SET tier_notice_band='b2500' WHERE id=$1`, [BIG]);
      const mv2 = await call(srv.base, "POST", "/billing/band/apply-now", tok[BIG], {});
      ok("§9 …while one with a yes naming a band on sale still does, at the renewal", mv2.body.moved.length === 1 && mv2.body.moved[0].to === "b2500_monthly" && m.moves.length === 1 && m.moves[0] === "price_test_b2500m", { mv2: mv2.body, moves: m.moves });
    } finally { await srv.stop(); m.srv.close(); }

    // 5 · plans saved in Sales settings at an old list price follow to the new one
    const Q = require("../server/admin/sales/quotes");
    const cat = Q.cleanPlans({ plans: [{ name: "Small", tier: "r500", listCents: 24900 }, { name: "Typed", tier: "r500", listCents: 19900 }, { name: "New", tier: "b500", listCents: 24900 }], addons: [] });
    ok("§9 a sales plan saved at the old list price quotes the new one; a price Jonathan typed himself stays",
      cat.plans.map(p => `${p.tier}:${p.listCents}`).join() === "b500:14900,b500:19900,b500:24900", cat.plans);
  }

  // ── §7 · NO PLAN DOLLAR AMOUNT ON THE PUBLIC SITE ─────────────────────────────────
  {
    const { sharedPriceRules, findPrices } = await import(path.join(CLIENT, "scripts", "no-public-prices.mjs"));
    const rules = await sharedPriceRules();
    const b = P.BANDS[1];
    const plantedHits = findPrices(`<p>From $${b.monthlyUsd}/mo, or $${P.annualUsd(b.monthlyUsd).toLocaleString("en-US")} a year.</p><p>Setup fee $${b.setupUsd}.</p>`, rules, "planted");
    ok("§7 the site's checker reads shared/pricing.js and catches a planted monthly, annual and setup figure",
      plantedHits.filter(h => h.kind === "price").length >= 2 && plantedHits.some(h => h.kind === "setup fee"), plantedHits);
    ok("§7 …and does not read a donor amount that shares a band's figure as a price (What's new: a note for $100 to $249)",
      findPrices("Thank a donor: a call for $250 and up, a handwritten note for $100 to $249, an email for less.", rules).length === 0);
    execFileSync(process.execPath, [path.join(CLIENT, "node_modules", "vite", "bin", "vite.js"), "build", "-c", "vite.prerender.config.js", "--logLevel", "error"], { cwd: CLIENT, stdio: "inherit" });
    const prevEnv = process.env.NODE_ENV; process.env.NODE_ENV = "production";
    const { render, ROUTES } = await import(path.join(CLIENT, "dist-prerender", "prerender.mjs"));
    process.env.NODE_ENV = prevEnv;
    const hits = [];
    for (const r of ROUTES) if (r.page !== "article" && r.page !== "glossaryTerm") hits.push(...findPrices(render(r.path), rules, r.path));
    hits.push(...findPrices(fs.readFileSync(path.join(CLIENT, "dist-prerender", "prerender.mjs"), "utf8"), rules, "the marketing bundle"));
    const landing = path.join(CLIENT, "src", "marketing");
    const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : /\.(js|jsx|json)$/.test(e.name) ? [path.join(d, e.name)] : []);
    // The landing copy as written: comments stripped (the build drops them), plan figures only
    // (a free offer is onboard4's, on the built pages).
    const uncomment = t => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
    for (const f of walk(landing)) hits.push(...findPrices(uncomment(fs.readFileSync(f, "utf8")), rules, path.relative(ROOT, f)).filter(h => h.kind !== "free offer"));
    ok(`§7 no plan dollar amount on any of ${ROUTES.length} built marketing pages, in the marketing bundle, or in the landing copy`, hits.length === 0, hits.slice(0, 8));
  }

  await wipe();
  await closeDb();
  summary();
})().catch(async e => { console.error(e); try { await wipe(); await closeDb(); } catch { /* closing */ } process.exit(1); });
