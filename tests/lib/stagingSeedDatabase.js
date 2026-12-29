// The staging seed handed a database with the same NAME as staging's that isn't staging's. The stand-in is a schema of its own
// in this same database (search_path), so current_database() agrees, exactly as two databases of one name would.
"use strict";
const path = require("path"), { spawn } = require("child_process"), { Client } = require("pg");
const { q, untilReady } = require("../helpers");
const ROOT = path.join(__dirname, "..", ".."), DECOY = "st1_other_database", PW = "st1-seed-password-9Qz";
const freePort = () => new Promise(r => { const s = require("net").createServer().listen(0, () => { const { port } = s.address(); s.close(() => r(port)); }); });

module.exports = async ok => {
  const url = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
  const other = url + (url.includes("?") ? "&" : "?") + "options=" + encodeURIComponent(`-c search_path=${DECOY}`);
  await q(`DROP SCHEMA IF EXISTS ${DECOY} CASCADE`); await q(`CREATE SCHEMA ${DECOY}`);
  for (const t of ["orgs", "users", "org_memberships", "rate_limit_hits"]) await q(`CREATE TABLE ${DECOY}.${t} (LIKE public.${t} INCLUDING ALL)`);
  await q(`INSERT INTO ${DECOY}.orgs (id,name) VALUES ('org_stagewalk','Not staging'), ('org_b72demo','Not staging either')`);
  await q(`INSERT INTO ${DECOY}.users (id,org_id,email,password_hash,name,role) VALUES ('u_org_stagewalk','org_stagewalk','walker@walk.staging.invalid','x','Walker','admin')`);
  const port = await freePort(), base = `http://localhost:${port}`;
  const { DISABLE_RATE_LIMIT: _off, TEST_MODE: _test, ...env } = process.env;
  const srv = spawn(process.execPath, ["server.js"], { cwd: ROOT, stdio: "ignore", env: { ...env, STEWARD_ENV: "staging", PORT: String(port), DISABLE_BACKGROUND_TICKS: "1", SENTRY_DSN: "",
    JWT_SECRET: "local-test-secret", RESEND_API_KEY: "re_dummy_local", RESEND_BASE_URL: "http://localhost:5602", STRIPE_SECRET_KEY: "sk_test_dummy", STEWARD_CREDENTIAL_KEY: "local-scratch-credential-key-0123456789" } });
  const client = new Client({ connectionString: other });
  const state = async () => JSON.stringify([await q(`SELECT * FROM ${DECOY}.orgs ORDER BY id`), await q(`SELECT * FROM ${DECOY}.users ORDER BY id`), await q(`SELECT * FROM ${DECOY}.org_memberships`)]);
  const seed = (db, ...flags) => new Promise(done => {
    const c = spawn(process.execPath, ["scripts/ops/staging-seed.js", "--staging", ...flags], { cwd: ROOT, env: { ...env, BASE: base, DATABASE_URL: db, DATABASE_PUBLIC_URL: "", STAGING_WALK_PASSWORD: PW, FOUNDER_EMAIL: "founder@example.invalid" } });
    let out = ""; for (const s of [c.stdout, c.stderr]) s.on("data", d => { out += d; }); c.on("close", code => done({ code, out: out.slice(-400) }));
  });
  try {
    await Promise.race([untilReady({ base }), new Promise((_, no) => srv.on("exit", c => no(new Error(`the staging server stopped (${c}) before it was ready`))))]); await client.connect();
    const there = async (sql, p) => (await client.query(sql, p)).rows;
    ok("§8d the stand-in has the same name as the server's own database", (await there("SELECT current_database() AS d"))[0].d === (await (await fetch(base + "/health")).json()).database);
    const before = await state();
    for (const flag of ["--ci-walker-only", "--founder-only", "--walker-seat-only"]) {
      const r = await seed(other, flag);
      ok(`§8d ${flag} refuses it, and nothing there changes`, r.code === 1 && /REFUSED: this connection is not to the database/.test(r.out) && (await state()) === before, r);
    }
    const G = require("../../scripts/lib/prodGuard");
    let own = null; try { await G.assertSameDatabase(base, q2, { noExit: true }); } catch (e) { own = e.why || e.message; }
    ok("§8d the server's own database is accepted", own === null, own);
    let none = null; try { await G.assertSameDatabase("http://localhost:1", q2, { noExit: true }); } catch (e) { none = e.code; }
    ok("§8d a server that doesn't answer is refused", none === "wrong_database", none);
  } finally { srv.kill("SIGKILL"); await client.end().catch(() => {}); await q(`DROP SCHEMA IF EXISTS ${DECOY} CASCADE`); await q(`DELETE FROM rate_limit_hits WHERE key LIKE '%same-database-%'`); }
  async function q2(sql, p) { const c = new Client({ connectionString: url }); await c.connect(); try { return (await c.query(sql, p)).rows; } finally { await c.end(); } }
};
