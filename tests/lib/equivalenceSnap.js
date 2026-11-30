// tests/lib/equivalenceSnap.js · HOUSE-1 item 5. ONE TREE'S ANSWERS, ON THE DATA
// IT IS GIVEN.
//
// Run as a child of tests/house1-equivalence.test.js, once per pass:
//   node tests/lib/equivalenceSnap.js --root <tree> --org <id> --email <e> --out <file> [--plan <file>]
// It boots <tree>/server.js IN THIS PROCESS (background ticks and rate limits
// off, so nothing runs between two passes but the calls themselves), signs in
// as the org's admin, and makes the plan's GETs in order. Without --plan it
// writes the plan first: every GET route of the live router whose parameters
// it can fill from the org's own rows, then every figure source a screen
// asked for in those answers ({ key, params }), then every source in the
// registry with parameters from its own spec. With --plan it makes exactly
// those calls, so the base tree and the head tree answer the same questions.
// GETs only: a GET never changes state (CLAUDE.md).
"use strict";
const fs = require("fs");
const net = require("net");
const path = require("path");

const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf(k); return i < 0 ? null : args[i + 1]; };
const ROOT = path.resolve(opt("--root") || path.join(__dirname, "..", ".."));
const ORG = opt("--org"), EMAIL = opt("--email"), OUT = opt("--out"), PLAN = opt("--plan");
const PASSWORD = "loadtest1234";
const CALL_MS = 20000;
// A request that never ends, or reaches outside: a stream, a provider's callback, a token's page.
const NOT_CALLED = /stream|events\/live|\/sse\b|webhook|callback|oauth|unsubscribe|\/pay\b|\/run\b|\/connect\/|\/auth\/|\*/i;
// The only volatile part of an answer this file drops itself: the response headers
// (a date, a request id, an etag). Every other volatile field is found by the
// test from two head passes either side of the base pass, and listed.
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); s.on("error", rej); });

// A PDF carries the moment it was drawn and a random id; the rest is its content.
function normalText(t) {
  return t.startsWith("%PDF") ? t.replace(/\/(CreationDate|ModDate) \([^)]*\)/g, "").replace(/\/ID \[[^\]]*\]/g, "") : t;
}

async function main() {
  const url = process.env.DATABASE_URL || "";
  if (!/localhost|127\.0\.0\.1/.test(url)) { console.error("REFUSED: loopback DATABASE_URL only"); process.exit(2); }
  const port = await freePort();
  Object.assign(process.env, {
    PORT: String(port), TEST_MODE: "1", DISABLE_BACKGROUND_TICKS: "1", DISABLE_RATE_LIMIT: "1", SESSION_CACHE_TTL_MS: "0",
    JWT_SECRET: process.env.JWT_SECRET || "local-test-secret", RESEND_API_KEY: process.env.RESEND_API_KEY || "re_dummy_local",
    RESEND_BASE_URL: "http://127.0.0.1:9", STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY || "sk_test_dummy",
    STRIPE_API_BASE: "http://127.0.0.1:9", STRIPE_BILLING_API_BASE: "http://127.0.0.1:9", ANTHROPIC_API_KEY: "",
    // the stored answers off: each tree computes every answer with its own code. With
    // them on, one tree could serve an answer the other stored, and a difference would hide.
    ORG_SUMMARY_OFF: "1",
  });
  if (/localhost|127\.0\.0\.1/.test(url)) process.env.DB_SSL = "disable";
  process.chdir(ROOT);
  const app = require(path.join(ROOT, "server.js"));
  const BASE = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    const r = await fetch(BASE + "/ready").then(x => x.json()).catch(() => null);
    if (r && r.ready) break;
    if (i > 1800) throw new Error("never ready");
    await new Promise(res => setTimeout(res, 100));
  }
  // crm's routes register at the end of boot: wait until the walk stops growing
  const { walkRouter } = require(path.join(ROOT, "scripts", "lib", "routeInventory.js"));
  for (let last = -1, same = 0, t = 0; t < 120 && same < 3; t++) {
    const n = walkRouter(app).length; same = n === last && n > 0 ? same + 1 : 0; last = n;
    await new Promise(res => setTimeout(res, 500));
  }
  try { const srv = require(path.join(ROOT, "server", "boot", "share.js")).ctx.httpServer; if (srv) srv.keepAliveTimeout = 0; } catch {}

  const login = await fetch(BASE + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: EMAIL, password: PASSWORD }) }).then(r => r.json());
  if (!login.token) throw new Error("sign-in failed: " + JSON.stringify(login).slice(0, 200));
  const tok = login.token;

  async function call(p) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), CALL_MS);
    try {
      const r = await fetch(BASE + p, { headers: { Authorization: "Bearer " + tok }, signal: ac.signal, redirect: "manual" });
      const ctype = String(r.headers.get("content-type") || "").split(";")[0];
      const buf = Buffer.from(await r.arrayBuffer());
      let body;
      if (/json/.test(ctype)) { try { body = JSON.parse(buf.toString("utf8")); } catch { body = { __text: buf.toString("utf8") }; } }
      else body = { __text: normalText(buf.toString(/text|csv|html|xml|pdf|javascript/.test(ctype) || !ctype ? "latin1" : "base64")) };
      return { status: r.status, ctype, body, location: r.headers.get("location") || undefined };
    } catch (e) {
      return { status: e.name === "AbortError" ? "timeout" : "error", ctype: "", body: { __text: String(e.message).slice(0, 200) } };
    } finally { clearTimeout(timer); }
  }

  let plan;
  if (PLAN) plan = JSON.parse(fs.readFileSync(PLAN, "utf8"));
  else plan = await buildPlan(app, call);
  const results = [];
  for (const p of plan.calls) results.push(await call(p));
  fs.writeFileSync(OUT, JSON.stringify({ root: ROOT, plan: PLAN ? null : plan, results }));
  console.log(`  [snap] ${path.basename(ROOT)}: ${plan.calls.length} calls → ${OUT}`);
  process.exit(0);
}

// ── the plan: the routes, then the figures the answers name, then the registry ─
async function buildPlan(app, call) {
  const { Pool } = require(path.join(ROOT, "node_modules", "pg"));
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  const q = async (sql, a) => (await pool.query(sql, a)).rows;
  const tables = new Set((await q(`SELECT c.table_name AS t FROM information_schema.columns c
      JOIN information_schema.columns i ON i.table_name = c.table_name AND i.table_schema = c.table_schema AND i.column_name = 'id'
     WHERE c.table_schema = 'public' AND c.column_name = 'org_id'`)).map(r => r.t));
  const idCache = new Map();
  async function firstId(t) {
    if (!tables.has(t)) return null;
    if (!idCache.has(t)) idCache.set(t, (await q(`SELECT id::text AS id FROM "${t}" WHERE org_id = $1 ORDER BY id LIMIT 1`, [ORG]).catch(() => []))[0]?.id || null);
    return idCache.get(t);
  }
  const ALIAS = { people: "donors", person: "donors", donor: "donors", profile: "donors", funds: "fin_funds", fund: "fin_funds", transactions: "fin_transactions",
    pages: "giving_pages", gpage: "giving_pages", vpage: "volunteer_pages", staff: "users", user: "users", members: "users", readout: "readouts", run: "imports" };
  const tableFor = name => {
    const s = String(name).replace(/Id$|_id$/, "").replace(/-/g, "_");
    for (const c of [ALIAS[s], s, s + "s", s + "es", s.replace(/y$/, "ies"), s.replace(/s$/, "")]) if (c && tables.has(c)) return c;
    return null;
  };
  const slug = (await q(`SELECT org_slug FROM orgs WHERE id = $1`, [ORG]))[0]?.org_slug || "";
  async function fill(p) {
    const segs = p.split("/");
    for (let i = 0; i < segs.length; i++) {
      const m = /^:(\w+)(\?)?$/.exec(segs[i]);
      if (!m) continue;
      if (m[2]) { segs.splice(i, 1); i--; continue; }   // an optional part: left off
      const name = m[1];
      let v = null;
      if (/slug/i.test(name)) v = slug;
      else if (name === "orgId") v = ORG;
      else { const t = tableFor(name === "id" ? segs[i - 1] || "" : name); v = t ? await firstId(t) : null; }
      if (!v) return null;
      segs[i] = encodeURIComponent(v);
    }
    return segs.join("/");
  }
  const { walkRouter } = require(path.join(ROOT, "scripts", "lib", "routeInventory.js"));
  const routes = walkRouter(app).filter(r => r.method === "GET" && typeof r.path === "string");
  const calls = [], seen = new Set(), unfilled = [];
  const add = p => { if (p && !seen.has(p)) { seen.add(p); calls.push(p); } };
  for (const r of routes) {
    if (NOT_CALLED.test(r.path) || r.path.startsWith("/figures/:source")) continue;
    const p = await fill(r.path);
    if (p) add(p); else unfilled.push(r.path);
  }
  const routeCalls = calls.length;
  // the figures the answers name, with the params the screens use
  let SOURCES = {};
  for (const f of ["figureSources.js", "server/figures/index.js"]) { try { SOURCES = require(path.join(ROOT, f)).SOURCES; break; } catch {} }
  const figUrl = (key, params) => `/figures/${encodeURIComponent(key)}/rows?` + new URLSearchParams({ ...Object.fromEntries(Object.entries(params || {}).filter(([, v]) => v !== null && v !== undefined && typeof v !== "object").map(([k, v]) => [k, String(v)]).sort()), pageSize: "200" });
  const named = new Set();
  const harvest = (o, depth = 0) => {
    if (!o || typeof o !== "object" || depth > 40) return;
    if (Array.isArray(o)) { for (const x of o) harvest(x, depth + 1); return; }
    if (typeof o.key === "string" && SOURCES[o.key] && o.params && typeof o.params === "object") named.add(figUrl(o.key, o.params));
    for (const v of Object.values(o)) harvest(v, depth + 1);
  };
  for (const p of calls.slice()) harvest((await call(p)).body);
  for (const u of [...named].sort()) add(u);
  const figureCalls = calls.length - routeCalls;
  // every source in the registry, with parameters from its own spec
  const DATE = { from: "2015-01-01", to: "2026-06-30", since: "2015-01-01", today: "2026-06-30", before: "2026-06-30", prevFrom: "2014-01-01", prevTo: "2014-12-31" };
  for (const key of Object.keys(SOURCES).sort()) {
    const spec = SOURCES[key].params || {};
    const params = {};
    let whole = true;
    for (const [k, t] of Object.entries(spec)) {
      if (!/:required/.test(String(t))) continue;
      if (/^date/.test(t)) params[k] = DATE[k] || "2026-06-30";
      else if (/^id/.test(t)) { const tb = tableFor(k); const v = tb ? await firstId(tb) : null; if (v) params[k] = v; else whole = false; }
      else if (/^int/.test(t)) params[k] = "10";
      else whole = false;
    }
    if (whole) add(figUrl(key, params));
  }
  await pool.end();
  return { calls, routeCalls, figureCalls, registryCalls: calls.length - routeCalls - figureCalls, unfilled };
}

main().catch(e => { console.error("  [snap] failed:", e && e.stack || e); process.exit(1); });
