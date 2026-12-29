// tests/lib/fix250Checks.js · FIX-250, run by tests/script-guards.test.js (SECURE-DEMO).
//
// A demo organization is always set up with a private password. Each line prints file names and statuses only, never the
// string it found or a password. `written` reads the code; `seeds` and `logins` drive the scripts on the suite's database.
// PROVEN ABLE TO FAIL (docs/history/FIX-250.md): a constant put back, the hosted rule dropped, the key left alive, the look
// allowed to write.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { spawnSync, execFileSync } = require("child_process");

const HOME = "scripts/lib/demoPassword.js";
const PRIVATE = "a-private-value-for-this-test";

// A script on this machine only: it stops on any other server or database before its first write.
const refusesRemote = src => /!\/[^\n]*localhost\|127[\s\S]{0,500}?(?:process\.exit\([12]\)|throw new Error)/.test(src.replace(/^\s*\/\/.*$/gm, ""));
// A written-in fallback for a password (`x || "…"`), or a written-in password hashed for a sign-in, straight or by its constant.
function writtenIn(src) {
  const out = [];
  if (/\b\w*(?:PASSWORD|PASSWD|PASS|PWD|PW)\b\]?\s*(?:\|\||\?\?)\s*(["'`])(?!\1)/i.test(src)) out.push("a written-in fallback");
  const named = new Set([...src.matchAll(/\b([A-Za-z_]\w*)\s*=\s*(["'`])(?:(?!\2)[^\\\n$]){4,}\2/g)].map(m => m[1]));
  for (const m of src.matchAll(/\bhash(?:Sync)?\(\s*(?:(["'`])|([A-Za-z_]\w*)\s*,)/g)) if (m[1] || named.has(m[2])) { out.push("a written-in password hashed"); break; }
  return out;
}

function written({ ok, root }) {
  const P = require(path.join(root, HOME));
  const read = f => fs.readFileSync(path.join(root, f));
  const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, maxBuffer: 64 << 20 }).toString().split("\0")
    .filter(f => f && !f.startsWith("tests/") && f !== HOME && fs.existsSync(path.join(root, f)) && fs.statSync(path.join(root, f)).isFile());
  const strings = [P.SCRATCH_PASSWORD, P.BOOT_PASSWORD];
  const holds = strings.every(Boolean) ? files.filter(f => { const b = read(f); return strings.some(s => b.includes(s)); }) : ["(demoPassword.js names only one of the two)"];
  ok(files.length > 1000 && holds.length === 0, `only ${HOME} and tests/ hold a local copy's demo password: ${holds.join(", ")}`);

  const scripts = files.filter(f => /^scripts\/.*\.(?:js|mjs|cjs)$/.test(f));
  const bad = scripts.filter(f => { const s = read(f).toString(); return writtenIn(s).length && !refusesRemote(s); });
  ok(scripts.length > 100 && bad.length === 0, `no script falls back to a written-in password, or hashes one outside a local copy: ${bad.join(", ")}`);
  ok(writtenIn('const PASSWORD = process.env.PASSWORD || "abcdefgh";').length === 1 && writtenIn('const A = "abcdefgh";\nbcrypt.hashSync(A, 10)').length === 1
    && writtenIn('bcrypt.hashSync("abcdefgh", 10)').length === 1 && writtenIn('const p = process.env.PASSWORD || "";\nbcrypt.hashSync(p, 10)').length === 0,
    "…and that reader catches a fallback, a constant and a string, and leaves an empty fallback alone (proven able to fail)");
  ok(!refusesRemote("// Refusing: not localhost|127\nrun();") && refusesRemote('if (!/localhost|127/.test(DB)) { console.error("no"); process.exit(1); }'), "…and only a stop in the code counts as staying on this machine, never a comment");

  const get = o => { try { return P.demoPassword(o); } catch { return null; } };
  ok(get({ isPublic: true, env: {} }) === null && get({ isPublic: true, env: { DEMO_ADMIN_PASSWORD: P.SCRATCH_PASSWORD } }) === null
    && get({ isPublic: true, staging: true, env: { STAGING_WALK_PASSWORD: P.SCRATCH_PASSWORD } }) === null, "a copy the public can reach refuses no password, and the written-in one");
  ok(get({ isPublic: true, staging: true, env: { STAGING_WALK_PASSWORD: PRIVATE } }) === PRIVATE && get({ isPublic: true, env: { STAGING_WALK_PASSWORD: PRIVATE } }) === null,
    "staging takes the password it already has, and nothing else does");
  ok(get({ env: {} }) === P.SCRATCH_PASSWORD, "a local copy and CI keep the written-in one");

  const boot = e => P.bootPassword ? P.bootPassword(e) : P.BOOT_PASSWORD;
  const hosted = [{ RAILWAY_ENVIRONMENT_NAME: "staging" }, { RAILWAY_ENVIRONMENT: "production" }, { NODE_ENV: "production" }];
  ok(hosted.every(e => boot(e) && boot(e) !== P.BOOT_PASSWORD && boot(e).length >= 32 && boot(e) !== boot(e)) && boot({}) === P.BOOT_PASSWORD
    && /hashSync\(require\("\.\.\/lib\/demoPassword"\)\.bootPassword\(\)/.test(read("scripts/seed/boot-fixture.js").toString()),
    "the organization made at first start gets a random password on a hosted copy, a different one each time");
}

const run = (root, args, env = {}) => {
  const e = { ...process.env, ...env };
  for (const k of ["DEMO_ADMIN_PASSWORD", "STAGING_WALK_PASSWORD", "RAILWAY_ENVIRONMENT_NAME", "RAILWAY_ENVIRONMENT"]) if (!(k in env)) delete e[k];
  const r = spawnSync("node", args, { cwd: root, env: e, encoding: "utf8", timeout: 60000 });
  return { code: r.status, out: String(r.stdout || "") + String(r.stderr || "") };
};

// Before the suite's own re-seeds: each of these must stop, with the demo still there.
async function seeds({ ok, root, q, base }) {
  for (const [f, fn] of [["onboard1-setup", "seedOnboard1"], ["clientsafe1-meadowbrook", "seedClientSafe1"]]) {
    let asked = 0, stopped = "";
    const M = require(path.join(root, "scripts", "seed", f));
    try { await M[fn](async () => { asked++; return [{}]; }, { teardownOrg: async () => { asked++; return { ok: true }; } }); } catch (e) { stopped = e.message; }
    ok(/password is required/.test(stopped) && asked === 0 && !("PASSWORD" in M), `${f} stops without a password, before it touches the database`);
  }
  const demo = async () => JSON.stringify(await q(`SELECT o.id, o.created_at, u.id AS u, u.password_hash FROM orgs o JOIN users u ON u.org_id=o.id WHERE o.org_slug IN ('harborlight','riverbend-demo','meadowbrook-demo') ORDER BY u.id`));
  const was = await demo();
  const away = base.replace(/localhost|127\.0\.0\.1/, process.platform === "linux" ? "127.0.0.2" : "[::1]");   // the same server, by an address that isn't "this machine"
  for (const [what, env, args] of [["on Railway", { RAILWAY_ENVIRONMENT_NAME: "staging" }, []], ["against a server elsewhere", { BASE: away }, ["--i-know-this-is-prod"]]]) {
    const r = run(root, ["scripts/ci/seed-demo.js", ...args], env);
    ok(r.code === 1 && /REFUSED: this needs a private password/.test(r.out) && !/\[teardown\]/.test(r.out), `a demo seed ${what} stops without a private password (${r.code})`);
  }
  ok(JSON.parse(was).length >= 4 && await demo() === was, "…and it stopped before it deleted anything");
}

// scripts/ops/demo-logins.js, on the seeded demo organizations. Everything it changes is put back.
async function logins({ ok, root, q, base }) {
  const { BOOT_PASSWORD, SCRATCH_PASSWORD } = require(path.join(root, HOME));
  const S = "scripts/ops/demo-logins.js", HARBOR = "org_b6e8feee", TAG = "f250_" + crypto.randomBytes(4).toString("hex");
  const ORGS = ["org_riverbend_demo", "org_meadowbrook_demo", "org_creo", HARBOR];
  const api = async (method, p, token, body) => { const r = await fetch(base + p, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) }; };
  const signIn = (email, password) => api("POST", "/auth/login", null, { email, password });
  const state = async () => crypto.createHash("sha256").update(JSON.stringify([
    await q(`SELECT id, password_hash, sessions_valid_after FROM users WHERE org_id = ANY($1) ORDER BY id`, [ORGS]),
    await q(`SELECT id, revoked_at FROM api_keys WHERE org_id = ANY($1) ORDER BY id`, [ORGS]), await q(`SELECT id, revoked_at FROM invites WHERE org_id = ANY($1) ORDER BY id`, [ORGS]),
    await q(`SELECT id, url FROM webhook_endpoints WHERE org_id = ANY($1) ORDER BY id`, [ORGS]),
    await q(`SELECT id, revoked_at FROM user_sessions WHERE org_id = ANY($1) ORDER BY id`, [ORGS]), await q(`SELECT id FROM fin_audit_log WHERE org_id = ANY($1) ORDER BY id`, [ORGS])])).digest("hex");
  const [{ t0 }] = await q(`SELECT clock_timestamp() AS t0`);
  const creo = (await q(`SELECT password_hash FROM users WHERE id='user_admin'`))[0];
  try {
    await q(`INSERT INTO orgs (id,name,onboarding_complete,emails_enabled,is_demo_org) VALUES ($1,'Harbor Music School (Demo)',1,false,true)`, [HARBOR]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Harbor Admin','admin')`, [`u_${TAG}_h`, HARBOR, `${TAG}.h@example.org`, bcrypt.hashSync(SCRATCH_PASSWORD, 4)]);
    await q(`UPDATE users SET password_hash=$1 WHERE id='user_admin'`, [bcrypt.hashSync(BOOT_PASSWORD, 4)]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,'org_riverbend_demo',$2,$3,'Somebody Else','admin')`, [`u_${TAG}_o`, `${TAG}.o@example.org`, bcrypt.hashSync(PRIVATE + "-other", 4)]);
    const [rb] = await q(`SELECT email FROM users WHERE id='u_riverbend_demo'`), [cr] = await q(`SELECT email FROM users WHERE id='user_admin'`);
    const made = async (email, pw, tag) => {
      const t = (await signIn(email, pw)).body.token, key = await api("POST", "/api-keys", t, { name: tag }), inv = await api("POST", "/auth/invite", t, { email: `${TAG}.${tag}@example.org`, role: "admin" });
      return { t, key: key.body.key, keyId: key.body.id, inv: String((inv.body && inv.body.inviteLink) || "").split("/").pop() };
    };
    const mine = await made(rb.email, SCRATCH_PASSWORD, "mine"), theirs = await made(`${TAG}.o@example.org`, PRIVATE + "-other", "theirs");
    await q(`INSERT INTO webhook_endpoints (id,org_id,url,events,secret,api_key_id,created_by,created_by_name) VALUES ($1,'org_riverbend_demo','https://example.org/f250','[]'::jsonb,'x',$2,'system:test','Test')`, [`whe_${TAG}`, mine.keyId]);
    const opens = async m => [(await api("GET", "/donors", m.t)).status, (await api("GET", "/api/v1/people", m.key)).status, (await api("GET", `/auth/invite/${m.inv}`)).status].join(" ");
    const before = await opens(mine);
    ok(before === "200 200 200" && await opens(theirs) === "200 200 200", `the fixture's browser, key and invitation all open first (${before})`);

    const env = { DEMO_ADMIN_PASSWORD: PRIVATE };
    const s0 = await state(), look = run(root, [S], env);
    ok(look.code === 0 && /4 to change\. Nothing was changed/.test(look.out) && await state() === s0, `a look lists all four and changes nothing (${look.code})`);
    ok(run(root, [S, "--apply"]).code === 1 && await state() === s0, "without a private password it stops, and nothing changed");

    // The fourth organization can't be saved: a lock this test holds, and a short wait for it.
    const { Client } = require("pg"), url = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
    const holder = new Client({ connectionString: url }); await holder.connect();
    try {
      await holder.query("BEGIN"); await holder.query(`SELECT 1 FROM users WHERE id=$1 FOR UPDATE`, [`u_${TAG}_h`]);
      const cut = run(root, [S, "--apply"], { ...env, PGOPTIONS: "-c lock_timeout=700ms" });
      ok(cut.code === 1 && (cut.out.match(/new password/g) || []).length === 3 && /FAILED, nothing was changed/.test(cut.out) && await state() === s0, `a failure at the fourth leaves all four as they were (${cut.code})`);
    } finally { await holder.query("ROLLBACK"); await holder.end(); }

    const did = run(root, [S, "--apply"], env);
    ok(did.code === 0 && (did.out.match(/new password/g) || []).length === 4, `--apply changes all four (${did.code})`);
    ok(![look, did].some(r => [PRIVATE, BOOT_PASSWORD, SCRATCH_PASSWORD, mine.key, mine.inv, "@"].some(x => r.out.includes(x))), "it prints no password, key, invitation or address");
    const after = await opens(mine);
    ok(/^401 401 (404|410|400)$/.test(after), `the open browser, the key and the invitation are ended (${after})`);
    ok((await q(`SELECT 1 FROM webhook_endpoints WHERE id=$1`, [`whe_${TAG}`])).length === 0, "the address the key added ends with it");
    ok(await opens(theirs) === "200 200 200", "another person's browser, key and invitation in the same organization stay");
    await new Promise(r => setTimeout(r, 6500));   // sign-ins open again once the few seconds it closes them for have passed
    ok((await signIn(rb.email, SCRATCH_PASSWORD)).status === 401 && (await signIn(cr.email, BOOT_PASSWORD)).status === 401 && (await signIn(`${TAG}.h@example.org`, SCRATCH_PASSWORD)).status === 401, "none of the old passwords signs in");
    const again = await signIn(rb.email, PRIVATE);
    ok(again.status === 200 && (await api("GET", "/donors", again.body.token)).status === 200 && (await signIn(cr.email, PRIVATE)).status === 401, "Riverbend opens with the private one, and CREO doesn't");
    ok((await q(`SELECT org_id FROM fin_audit_log WHERE user_id='system:demo-logins' AND action='demo sign-in closed' AND org_id = ANY($1) AND created_at >= $2`, [ORGS, t0])).length === 4, "one line in each organization's record of changes");
    const s1 = await state(), twice = run(root, [S, "--apply"], env);
    ok(twice.code === 0 && !/changing:/.test(twice.out) && await state() === s1 && /Nothing to change/.test(run(root, [S], env).out), "a second run changes nothing");
  } finally {
    await q(`UPDATE users SET password_hash=$1 WHERE id='user_admin'`, [creo.password_hash]);
    const { teardownOrg } = require(path.join(root, "scripts", "ci", "seed-demo.js"));
    await teardownOrg(q, HARBOR, { exit: false });   // the re-seed that follows puts Riverbend and Meadowbrook back
  }
}
module.exports = { written, seeds, logins, writtenIn, refusesRemote };
