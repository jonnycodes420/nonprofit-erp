// tests/fix99-walls.test.js · FIX-99. STEWARD KNOWS WHICH ORGANIZATION EACH PIECE OF WORK IS FOR.
// Run: node tests/fix99-walls.test.js   (scratch Postgres, tests/README.md). Makes and drops its own database.
//
// One suite for the brief's three builds. This is the first: it only watches.
//   §1 a statement that names no organization is listed once, by its place, with a count and nothing else
//   §2 an answer holding another organization's rows is counted and raises ONE alert a day, whichever process saw it;
//      the answer itself is the same, on both pools and inside a transaction
//   §3 a job carries its own row's organization, never that of whoever was clicking, and none when its row has none
//   §4 the doors that name it: a session, a further organization, a support session, an API key, the donor portal
//   §5 /health (public) has a word and two counts; the places are on /ops, for a super-admin only
//   §6 a watcher that throws changes no answer; DB_WALLS=off watches nothing
//   §7 a new connection is the database user Steward signed in as, whatever it was handed (a rollback from the next build)
//
// The database's owner is made like Supabase's: not a superuser, but one that bypasses row security and makes roles.
// Every connection it opens starts as a weaker user, which stands in for a pooler handing over a used one.
//
// Red on main: /health has no `walls`, and the server never starts (§7: "permission denied for schema public").
"use strict";
const { spawn } = require("child_process");
const crypto = require("crypto"), http = require("http"), path = require("path");
const { Client } = require("pg");
const { ok, summary } = require("./helpers");

const ADMIN = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(new URL(ADMIN).hostname)) { console.error("Refusing to run: DATABASE_URL must be loopback"); process.exit(1); }
const ssl = process.env.DB_SSL === "disable" || !process.env.DB_SSL ? false : { rejectUnauthorized: false };
const TAG = crypto.randomBytes(4).toString("hex");
const DB = `steward_fix99_${TAG}`, OWNER = `steward_fix99_owner_${TAG}`, WEAK = `steward_fix99_weak_${TAG}`, PW = "fix99-local-only-" + TAG;
const url = (db, user) => { const u = new URL(ADMIN); u.pathname = "/" + db; if (user) { u.username = user; u.password = PW; } return u.toString(); };
const connect = async db => { const c = new Client({ connectionString: url(db), ssl }); await c.connect(); return c; };
const sha = s => crypto.createHash("sha256").update(s).digest("hex");
const freePort = () => new Promise(r => { const s = http.createServer().listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });

const A = "org_fix99a", B = "org_fix99b", SECRET = "zz-fix99-value";
const KEY = "stw_" + crypto.randomBytes(24).toString("hex"), PORTAL = crypto.randomBytes(24).toString("hex");
const org = (id, slug) => `INSERT INTO orgs (id, name, org_slug, onboarding_complete, subscription_status, plan, org_kind) VALUES ('${id}', '${slug}', '${slug}', 1, 'active', 'team', 'customer')`;
const FIXTURE = { key: KEY, portal: PORTAL, cookie: "steward_portal", sql: [
  org(A, "fix99-a"), org(B, "fix99-b"),
  `INSERT INTO users (id, org_id, email, password_hash, name, role) VALUES ('u_fix99a', '${A}', 'a@fix99.test', 'x', 'Ada', 'admin')`,
  `INSERT INTO users (id, org_id, email, password_hash, name, role, is_super_admin) VALUES ('u_fix99boss', '${A}', 'boss@fix99.test', 'x', 'Bo', 'admin', true)`,
  `INSERT INTO users (id, org_id, email, password_hash, name, role) VALUES ('u_fix99b', '${B}', 'b@fix99.test', 'x', 'Bea', 'admin')`,
  `INSERT INTO users (id, org_id, email, password_hash, name, role, deactivated_at) VALUES ('u_fix99gone', '${B}', 'gone@fix99.test', 'x', 'Gus', 'staff', NOW())`,
  ...[["a", A], ["b", B]].map(([k, o]) => `INSERT INTO mailbox_connections (id, user_id, org_id, provider, address, status, credentials_sealed) VALUES ('mc_fix99${k}', 'u_fix99${k}', '${o}', 'google', '${k}@fix99.test', 'active', 'v1.not-real')`),
  ...[['google', A], ['microsoft', B]].map(([p, o]) => `INSERT INTO mailbox_connections (id, user_id, org_id, provider, address, status, credentials_sealed) VALUES ('mc_fix99gone_${p}', 'u_fix99gone', '${o}', '${p}', 'gone@fix99.test', 'active', 'v1.not-real')`),
  `INSERT INTO org_memberships (id, user_id, org_id, role, created_by) VALUES ('m_fix99', 'u_fix99a', '${B}', 'admin', 'u_fix99a')`,
  `INSERT INTO support_sessions (id, org_id, user_id, support_name, created_by, expires_at) VALUES ('sup_fix99', '${B}', 'u_fix99boss', 'Steward support (Bo)', 'u_fix99boss', NOW() + INTERVAL '1 hour')`,
  `INSERT INTO donors (id, org_id, name, email, status, stage, total_giving, gift_count, tags) VALUES ('d_fix99a', '${A}', '${SECRET}', 'one@fix99.test', 'new', 'prospect', 0, 0, '[]'), ('d_fix99b', '${B}', '${SECRET}', 'two@fix99.test', 'new', 'prospect', 0, 0, '[]')`,
  `INSERT INTO api_keys (id, org_id, name, prefix, key_hash, scopes) VALUES ('ak_fix99', '${B}', 'Test', 'stw_xxxxxx', '${sha(KEY)}', '["read"]')`,
  `INSERT INTO portal_settings (org_id, enabled) VALUES ('${B}', true) ON CONFLICT (org_id) DO UPDATE SET enabled = true`,
  `INSERT INTO portal_sessions (id, org_id, email, token_hash, expires_at) VALUES ('ps_fix99', '${B}', 'two@fix99.test', '${sha(PORTAL)}', NOW() + INTERVAL '1 hour')`,
] };

const mails = [];
async function child(mode, more = {}) {
  const c = spawn(process.execPath, [path.join(__dirname, "lib/fix99Child.js"), mode], { cwd: path.join(__dirname, ".."), stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, DATABASE_URL: url(DB, OWNER), DB_SSL: ssl ? "" : "disable", NODE_OPTIONS: "", TEST_MODE: "1", STEWARD_PROCESS: "", WORKER: "", DB_WALLS: "",
      DISABLE_BACKGROUND_TICKS: "1", DISABLE_RATE_LIMIT: "1", SESSION_CACHE_TTL_MS: "0", JWT_SECRET: "local-test-secret", RESEND_API_KEY: "re_dummy_local",
      STRIPE_SECRET_KEY: "sk_test_dummy", STRIPE_API_BASE: "http://localhost:9", FOUNDER_EMAIL: "founder@fix99.test", FIX99_FIXTURE: JSON.stringify(FIXTURE), ...more } });
  let log = ""; c.stdout.on("data", d => { log += d; }); c.stderr.on("data", d => { log += d; });
  const timer = setTimeout(() => c.kill("SIGKILL"), 240000);
  await new Promise(r => c.on("exit", r)); clearTimeout(timer);
  const at = log.lastIndexOf("@@");
  const out = at >= 0 ? JSON.parse(log.slice(at + 2).split("\n")[0]) : { error: "it never finished" };
  if (out.error) console.log(`  (${mode}) ${out.error}\n${log.slice(0, at < 0 ? undefined : at).slice(-2500)}`);
  return { ...out, log };
}

(async () => {
  const boss = await connect(new URL(ADMIN).pathname.slice(1));
  const sink = http.createServer((q, s) => { let b = ""; q.on("data", d => { b += d; }); q.on("end", () => { try { mails.push(JSON.parse(b)); } catch { /* not a mail */ } s.setHeader("content-type", "application/json"); s.end('{"id":"m1"}'); }); });
  await new Promise(r => sink.listen(0, r));
  try {
    await boss.query(`CREATE ROLE ${OWNER} LOGIN NOSUPERUSER BYPASSRLS CREATEROLE PASSWORD '${PW}'`);
    await boss.query(`CREATE ROLE ${WEAK} NOLOGIN`);
    await boss.query(`GRANT ${WEAK} TO ${OWNER}`);
    await boss.query(`CREATE DATABASE ${DB} OWNER ${OWNER}`);
    await boss.query(`ALTER ROLE ${OWNER} IN DATABASE ${DB} SET role = '${WEAK}'`);

    const s = await child("server", { PORT: String(await freePort()), RESEND_BASE_URL: `http://localhost:${sink.address().port}` });
    ok("§7 the server starts on connections handed over as a weaker user", !s.error, s.error);
    if (s.error) return;
    ok("§7 a new connection in each pool is the user Steward signed in as", s.itself.every(Boolean), s.itself);

    const at = (list, name) => list.filter(p => p.place === s.lines[name]);
    const mine = at(s.list.unnamed, "readsUnnamed");
    ok("§1 the planted statement is one line, counted three times", mine.length === 1 && mine[0].n === 3 && mine[0].table === "donors", mine);
    ok("§1 a line is a place, a table and a count", s.list.unnamed.every(p => Object.keys(p).sort().join() === "n,place,table" && /^[\w./-]+\.c?js:\d+$/.test(p.place)), s.list.unnamed.filter(p => !/^[\w./-]+\.c?js:\d+$/.test(p.place)));
    ok("§1 work that crosses organizations has to say why", s.whyNeeded === true);
    ok("§1 a table made while the app runs is watched too", s.madeLater === true);

    ok("§2 every answer is the one it would have been", s.same.every(Boolean), s.same);
    const crossed = ["readsAll", "readsAllSetwise", "readsAllOnPool", "readsAllInTx"].map(n => (at(s.list.crossed, n)[0] || {}).n);
    ok("§2 another organization's rows are counted, on both pools and in a transaction", crossed.join() === "2,1,1,1", crossed);
    ok("§2 and nothing else is: her own rows, and sixty at once for two organizations", s.list.crossed.length === 6, s.list.crossed);
    const about = p => mails.filter(m => JSON.stringify(m).includes(p));
    ok("§2 one alert for the place that did it twice", about(s.lines.readsAll + "<").length === 1, mails.map(m => m.subject));
    ok("§2 a mail names the place and the table, and nothing of anybody's", mails.length === 6 && !mails.some(m => [A, B, SECRET, "SELECT", "d_fix99"].some(x => JSON.stringify(m).includes(x))), mails.map(m => m.html));

    ok("§3 two organizations' jobs and one with none, all enqueued from one request: each carries its own", JSON.stringify(s.jobs) === JSON.stringify({ a: A, b: B, none: null }) || (s.jobs.a === A && s.jobs.b === B && s.jobs.none === null), s.jobs);

    for (const [door, want] of [["session", A], ["second", B], ["support", B], ["api", B], ["portal", B]])
      ok(`§4 ${door}: 200, and every read of people is for that organization`, s.doors[door].status === 200 && s.doors[door].orgs.join() === want, s.doors[door]);
    ok("§4 her own row, while she is in her second organization, is not a crossing", s.ownRow.status === 200 && s.ownRow.more === 0, s.ownRow);
    ok("§4 nor is Steward's staff page, which reads every organization", s.staffPage.status === 200 && s.staffPage.more === 0, s.staffPage);

    const p = s.onPurpose;
    ok("§4 a read that crosses on purpose is no crossing: the mailbox check, with two live organizations", p.mailboxes.r.join() === [A, B].join() && p.mailboxes.more === 0, p.mailboxes);
    ok("§4 nor inviting somebody with a login elsewhere", p.invite.r.error === "already_user" && p.invite.more === 0, p.invite);
    ok("§4 nor closing the mailboxes of somebody removed, in both of their organizations", p.closed.r.join() === [A, B].join() && p.closed.more === 0, p.closed);
    ok("§4 nor a job asking what somebody on the team may do, when their login was made in another organization", p.roleOf.r === "admin" && p.roleOf.more === 0, p.roleOf);
    ok("§4 nor a job refreshing what she opened in her second organization, nor asking who she is there", p.refresh.r === true && p.refresh.more === 0 && p.whoAsks.r === A && p.whoAsks.more === 0, [p.refresh, p.whoAsks]);
    ok("§4 nor switching organization, listing hers, or working in her second", [p.switchTo, p.myOrgs, p.donorsInSecond].every(x => x.r === 200 && x.more === 0), p);
    ok("§4 nor staging's own walk finishing the signup of the organization it made", s.signupWalk.r.status === 200 && s.signupWalk.done === "completed" && s.signupWalk.more === 0, s.signupWalk);
    ok("§4 her first organization's logins, and its donors joined to them, are crossings while she is in her second", s.firstOrg.logins === 1 && s.firstOrg.joined === 1, s.firstOrg);

    const h = s.healthRaw, walls = Object.fromEntries(Object.entries(h).filter(([k]) => /wall/i.test(k)));
    ok("§5 /health says it is watching, and two counts", walls.walls === "watching" && Object.keys(walls).length === 3 && walls.wallsUnnamed >= 1 && walls.wallsCrossed === 7, walls);
    ok("§5 and never a place", !/fix99Child|\.js:\d+/.test(JSON.stringify(h)), JSON.stringify(h).match(/[\w/]+\.js:\d+/));
    const onOps = s.ops.unnamed || {};
    ok("§5 /ops lists it for a super-admin", s.ops.status === 200 && onOps.ok && (onOps.unnamed.find(p => p.place === s.lines.readsUnnamed) || {}).n === 3 && /can't see a total/.test(onOps.note), onOps.error || s.ops.status);
    ok("§5 each process keeps its own line of it, so the worker's is there too", s.savedEarly === false && s.saved === true && s.savedAgain.length === 1 && s.savedAgain[0].build === "abcdef1" && s.savedAgain[0].unnamed.some(p => p.place === s.lines.readsUnnamed), [s.savedEarly, s.saved, s.savedAgain.length]);
    ok("§5 with no id, value or statement in it", !new RegExp([A, B, SECRET, "SELECT"].join("|")).test(JSON.stringify(onOps)));
    ok("§5 and an organization's own admin gets a 404", s.opsAsAdmin === 404, s.opsAsAdmin);

    ok("§6 a watcher that throws is counted, and the rows come back", s.broken.rows === 1 && s.broken.rows2 === 1 && s.broken.rows3 === 1 && s.broken.counted.length === 3 && s.broken.counted.every(Boolean), s.broken);

    // A new organization's answer from the same line, in another process the same day.
    const second = await child("second");
    ok("§2 another process the same day counts it and sends nothing", second.rows === 2 && second.list.crossed.length === 1 && second.asked === 0, { rows: second.rows, crossed: second.list && second.list.crossed, asked: second.asked });
    await (async () => { const c = await connect(DB); await c.query("DELETE FROM ops_alert_marks WHERE hour_key LIKE 'walls:%'"); await c.end(); })();
    const next = await child("second");
    ok("§2 (with no mark for today, that process does ask for the alert)", next.asked === 1, next.asked);
    const dropped = await child("drop");
    ok("§7 a connection dropped at that step fails one statement in each pool, and the process lives", !dropped.error && dropped.drops.length === 2 && dropped.drops.every(d => d.failed && d.after === 1 && d.left === 0), dropped.drops);
    const late = await child("late");
    ok("§6 until the tables are known /health does not say it is watching", late.threw === true && late.before.walls === "starting", late.before);
    ok("§6 …and a later try starts the watch without a restart", late.known === true && late.after.walls === "watching" && late.after.wallsUnnamed === 1, late.after);
    const off = await child("off", { DB_WALLS: "off" });
    ok("§6 DB_WALLS=off: the same rows, nothing counted, and /health says off", off.rows === 2 && !off.list.unnamed.length && !off.list.crossed.length && off.asked === 0 && off.health.walls === "off", off.health);
  } finally {
    sink.close();
    await boss.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`).catch(e => console.error(e.message));
    await boss.query(`DROP ROLE IF EXISTS ${OWNER}`).catch(e => console.error(e.message));
    await boss.query(`DROP ROLE IF EXISTS ${WEAK}`).catch(e => console.error(e.message));
    await boss.end();
    if (process.exitCode == null) summary();
  }
})().catch(e => { console.error(e); process.exit(1); });
