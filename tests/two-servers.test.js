// battery: solo — three servers of its own, and it times a refusal to two seconds.
// FIX-305 · STEWARD GIVES THE SAME ANSWER WHICHEVER OF TWO WEB SERVERS A CLICK REACHES.
//
// Two web servers and a background server on one database of its own, sign-ins kept for 30 seconds as in production.
//   §1 signed out on A is refused on B on the next click: one browser, all the others, a new password, a person removed.
//      Nobody else is signed out, and another organization's people aren't asked again
//   §2 B stops hearing A (its listening connection goes silent, the worst way to lose one): refused within two seconds.
//      Once it hears again, at once
//   §3 setup held in the middle of a step on A: B refuses Undo with A's own words, and Resume on B starts nothing.
//      Start pressed on both at once runs it once
//   §4 a merge on A whose new check is still running: B says it is pending until it is done, then shows the new check
//   §5 AI answers differently each time it is asked: a file's columns are the same on A and on B, and no word of it is kept
//   §6 one gift sent to both at once, with one key, is one gift
//
// Proven able to fail: on main before FIX-305, §1, §3, §4 and §5 are red (docs/history/FIX-305.md).
"use strict";
const { spawn } = require("child_process");
const path = require("path"), net = require("net"), http = require("http");
const bcrypt = require("bcryptjs");
const { Pool } = require("pg");
const { ok, summary, q: admin, closeDb } = require("./helpers");

const ROOT = path.join(__dirname, ".."), PW = "loadtest1234", ORG = "org_two_a", OTHER = "org_two_b";
const DB = `steward_two_${Math.random().toString(36).slice(2, 8)}`;
const URL_ = (process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest").replace(/\/[^/?]+(\?|$)/, `/${DB}$1`);
const PG = { host: new URL(URL_).hostname, port: Number(new URL(URL_).port || 5432) };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 30000, every = 100) => { const t = performance.now(); for (;;) { const v = await fn(); if (v) return v; if (performance.now() - t > ms) return null; await sleep(every); } };
const listen = s => new Promise(r => s.listen(0, "127.0.0.1", () => r(s.address().port)));
const json = (res, code, body) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };

// A model that says something else every time. Nothing is ever sent: the mail stand-in only answers.
let asked = 0;
const ROLES = ["amount", "notes"];
const model = http.createServer((req, res) => {
  let b = ""; req.on("data", d => { b += d; });
  req.on("end", () => {
    const role = ROLES[asked++ % ROLES.length], at = (/Only these column indexes: ([\d, ]+)/.exec(b) || [, ""])[1].split(",").map(Number).filter(Number.isInteger);
    json(res, 200, { id: `msg_${asked}`, type: "message", role: "assistant", model: "m", stop_reason: "tool_use", usage: { input_tokens: 1, output_tokens: 1 },
      content: [{ type: "tool_use", id: `tu_${asked}`, name: "propose_column_roles", input: { columns: at.map(index => ({ index, role })) } }] });
  });
});
const mail = http.createServer((req, res) => { req.resume(); req.on("end", () => json(res, 200, { id: "sunk" })); });

// B reaches the database through here. `silent`: whoever listens for sign-ins hears nothing more, and its connection stays open.
// `late`: every notice reaches B that many ms after Postgres sent it, as on a busy machine.
let silent = false, late = 0, ears = 0;
const wire = net.createServer(c => {
  const s = net.connect(PG), v = { ears: false };
  c.on("data", d => { if (!v.ears && d.includes("LISTEN steward_sign_ins")) { v.ears = true; ears++; } if (!(v.ears && silent)) s.write(d); });
  s.on("data", d => { if (v.ears && late) setTimeout(() => c.write(d), late); else if (!(v.ears && silent)) c.write(d); });
  for (const [x, y] of [[c, s], [s, c]]) { x.on("error", () => y.destroy()); x.on("close", () => y.destroy()); }
});

const kids = [];
let db;
const q = async (sql, params) => (await db.query(sql, params)).rows;
const one = async (sql, params) => (await q(sql, params))[0];
async function boot(script, over) {
  const s = net.createServer(), port = await listen(s); await new Promise(r => s.close(r));
  const env = { ...process.env, DATABASE_URL: URL_, PORT: String(port), WEB_REPLICAS: "2", SESSION_CACHE_TTL_MS: "30000", TEST_MODE: "1", DISABLE_BACKGROUND_TICKS: "1", DISABLE_RATE_LIMIT: "1",
    JWT_SECRET: process.env.JWT_SECRET || "local-test-secret", RESEND_API_KEY: "re_dummy_local", RESEND_BASE_URL: `http://localhost:${mail.address().port}`, DEMO_SMTP_FROM: "noreply@stewardapp.dev",
    ANTHROPIC_API_KEY: "sk-ant-test-dummy", ANTHROPIC_BASE_URL: `http://localhost:${model.address().port}`, STRIPE_SECRET_KEY: "sk_test_dummy", SENTRY_DSN: "", ...over };
  const child = spawn(process.execPath, [script], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], env }), k = { child, log: "", base: `http://localhost:${port}` };
  for (const o of [child.stdout, child.stderr]) o.on("data", d => { k.log += d; });
  kids.push(k);
  if (!await until(async () => child.exitCode !== null || (await fetch(`${k.base}/ready`).catch(() => null))?.status === 200, 180000, 250) || child.exitCode !== null) throw new Error(`${script} did not start: ${k.log.slice(-1500)}`);
  return k;
}
async function call(k, method, p, token, body) {
  const r = await fetch(k.base + p, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let b = t; try { b = JSON.parse(t); } catch { /* not JSON */ }
  return { status: r.status, body: b };
}
// A lock on a table for as long as `fn` runs: the step or the check that writes it waits, and reads go on.
async function holding(table, fn) {
  const c = await db.connect();
  try { await c.query("BEGIN"); await c.query(`LOCK TABLE ${table} IN EXCLUSIVE MODE`); return await fn(); } finally { await c.query("ROLLBACK").catch(() => {}); c.release(); }
}
const waitingFor = table => until(async () => (await one(`SELECT COUNT(*)::int n FROM pg_locks WHERE NOT granted AND relation=$1::regclass`, [table])).n > 0, 20000, 50);

async function main() {
  console.log("two-servers (FIX-305)");
  for (const s of [model, mail, wire]) await listen(s);
  await admin(`CREATE DATABASE ${DB}`);
  db = new Pool({ connectionString: URL_, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false }, max: 5 });
  db.on("error", () => {});
  const A = await boot("server.js", { STEWARD_PROCESS: "web" });
  const through = new URL(URL_); through.hostname = "127.0.0.1"; through.port = String(wire.address().port);
  const B = await boot("server.js", { STEWARD_PROCESS: "web", DATABASE_URL: through.href });
  await boot("worker.js", { STEWARD_PROCESS: "worker" });

  for (const o of [ORG, OTHER]) {
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,receipts_enabled) VALUES ($1,'Two Rivers Pantry',$2,1,'active','team','America/New_York',NOW(),false)`, [o, o.replace(/_/g, "-")]);
    await q("INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ($1,$2,'General',false)", [`ff_${o}`, o]);
  }
  const person = (id, org, role = "admin") => q("INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,$5,$6)", [id, org, `${id}@two.test`, bcrypt.hashSync(PW, 4), `Person ${id}`, role]);
  for (const id of ["u_two_1", "u_two_2", "u_two_3"]) await person(id, ORG);
  await person("u_two_out", ORG, "staff"); await person("u_two_far", OTHER);
  const signIn = async (id, pw = PW) => { const r = await call(A, "POST", "/auth/login", null, { email: `${id}@two.test`, password: pw }); if (!r.body.token) throw new Error(`sign-in of ${id}: ${JSON.stringify(r)}`); return r.body.token; };
  const opens = async (k, t) => (await call(k, "GET", "/donors?limit=1", t)).status;
  const idOf = async t => (await call(A, "GET", "/me/sessions", t)).body.sessions.find(s => s.thisBrowser).id;
  const healthOf = async k => (await call(k, "GET", "/health")).body.server || {};
  const [ha, ha2, hb] = [await healthOf(A), await healthOf(A), await healthOf(B)];
  ok("/health says which server answered and how many there are", !!ha.name && ha.name === ha2.name && hb.name !== ha.name && ha.of === 2 && hb.of === 2, [ha, hb]);

  // ── §1 ──
  const hearing = () => until(async () => (await one("SELECT COUNT(*)::int n FROM pg_locks WHERE locktype='advisory' AND granted AND classid=305 AND database=(SELECT oid FROM pg_database WHERE datname=current_database())")).n === 2);
  ok("both servers listen, and this suite can hold up what B hears", !!await hearing() && ears > 0, { ears });
  await sleep(300);
  const [mine, second, third, far, by, gone] = [await signIn("u_two_1"), await signIn("u_two_1"), await signIn("u_two_1"), await signIn("u_two_far"), await signIn("u_two_2"), await signIn("u_two_out")];
  const warm = async (...ts) => { for (const t of ts) if ((await opens(B, t)) !== 200) return false; return true; };
  ok("§1 everybody is in, on B", await warm(mine, second, third, far, by, gone));
  const out1 = await call(A, "POST", `/me/sessions/${await idOf(second)}/sign-out`, mine, {});
  ok("§1 one browser signed out on A is refused on B on its next click", out1.status === 200 && (await opens(B, second)) === 401, out1.status);
  ok("§1 the others are still in, on B", await warm(mine, third, by));
  const quick = performance.now(), spare = await signIn("u_two_1"); await warm(spare);
  const out0 = await call(A, "POST", `/me/sessions/${await idOf(spare)}/sign-out`, mine, {}), ms = Math.round(performance.now() - quick);
  ok("§1 A answers as soon as B has heard, without waiting out the two seconds", out0.status === 200 && (await opens(B, spare)) === 401 && ms < 1900, { status: out0.status, ms });
  late = 400;   // the notice is slower than her next click
  const out2 = await call(A, "POST", "/me/sessions/sign-out-others", mine, {});
  ok("§1 all the others signed out on A: refused on B, and hers stays in", out2.status === 200 && (await opens(B, third)) === 401 && (await opens(B, mine)) === 200, out2.status);
  const again = await signIn("u_two_1"); await warm(again);
  const pw = await call(A, "POST", "/me/password", mine, { current: PW, next: "a-new-Passphrase-41" });
  ok("§1 a new password on A signs her other browser out on B", pw.status === 200 && (await opens(B, again)) === 401, pw.status);
  const off = await call(A, "DELETE", "/users/u_two_out", by, {});
  ok("§1 a person removed on A is refused on B", off.status === 200 && (await opens(B, gone)) === 401, off);
  late = 0;
  // An answer B still holds needs no question: a sign-in ended behind Steward's back is let in until its 30 seconds are up.
  await q("UPDATE user_sessions SET revoked_at=NOW() WHERE user_id='u_two_far'");
  ok("§1 another organization's sign-ins weren't touched: B still has its answer about them", (await opens(B, far)) === 200);

  // ── §2 ──
  const [x, y] = [await signIn("u_two_2"), await signIn("u_two_2")]; await warm(x, y, by);
  const [xid, yid] = [await idOf(x), await idOf(y)];
  silent = true;
  const at = performance.now();
  await call(A, "POST", `/me/sessions/${xid}/sign-out`, by, {});
  const first = await opens(B, x);
  const refused = await until(async () => (await opens(B, x)) === 401, 10000, 50), took = Math.round(performance.now() - at);
  ok("§2 B no longer hears A: still refused, within two seconds", !!refused && took <= 2300, { refused, took });
  ok("§2 …and by the time A says it is signed out, B's first click is refused", first === 401, { first, took });
  await until(async () => /not hearing/.test(B.log), 8000);
  await warm(y);
  await q("UPDATE user_sessions SET revoked_at=NOW() WHERE id=$1", [yid]);
  ok("§2 B knows its listener is down: it keeps no answer at all", (await opens(B, y)) === 401);
  await q("UPDATE user_sessions SET revoked_at=NULL WHERE id=$1", [yid]);
  await until(async () => ears > 1, 8000);   // it has asked again, and that went nowhere
  silent = false;   // the LISTEN it is waiting on was lost: it gives up on that one and asks again
  ok("§2 a LISTEN that is never answered is given up, and B listens again", !!await hearing());
  await sleep(300); await warm(y);
  await sleep(2200);
  const kept = await one("UPDATE user_sessions SET revoked_at=NOW() WHERE id=$1 RETURNING id", [yid]);
  ok("§2 it hears again: answers are kept as before", !!kept && (await opens(B, y)) === 200);
  await q("UPDATE user_sessions SET revoked_at=NULL WHERE id=$1", [yid]);
  await call(A, "POST", `/me/sessions/${yid}/sign-out`, by, {});
  ok("§2 and a sign-out on A is refused on B at once", (await opens(B, y)) === 401);

  // ── §3 ──
  const t3 = await signIn("u_two_3");
  const plan = async () => (await call(A, "POST", "/setup/runs", t3, { files: [{ name: "gifts.csv", text: "Name,Email,Amount,Date\nIvo Lark,ivo@lark.test,25,2026-03-04\n" }], tools: ["checks"] })).body;
  const r1 = await plan();
  const [both, held] = await holding("audiences", async () => {
    const both = await Promise.all([A, B].map(k => call(k, "POST", `/setup/runs/${r1.id}/start`, t3, {})));
    await waitingFor("audiences");
    const held = { undoA: await call(A, "POST", `/setup/runs/${r1.id}/undo`, t3, {}), undoB: await call(B, "POST", `/setup/runs/${r1.id}/undo`, t3, {}) };
    await q("UPDATE setup_runs SET heartbeat_at = NOW() - INTERVAL '40 seconds' WHERE id=$1", [r1.id]);   // a long step, its server still at work
    held.resume = await call(B, "POST", `/setup/runs/${r1.id}/resume`, t3, {});
    await sleep(500);
    held.waiting = (await one(`SELECT COUNT(*)::int n FROM pg_locks WHERE NOT granted AND relation='audiences'::regclass`)).n;
    return [both, held];
  });
  ok("§3 Start pressed on both at once: one starts it, one says it has started", both.map(r => r.status).sort().join() === "202,409", both.map(r => [r.status, r.body && r.body.error]));
  ok("§3 …and there is one run of it", (await one("SELECT COUNT(*)::int n FROM agent_runs WHERE org_id=$1 AND instruction_id=(SELECT instruction_id FROM setup_runs WHERE id=$2)", [ORG, r1.id])).n === 1);
  ok("§3 held in a step: Undo is refused on both, in the same words", held.undoA.status === 409 && held.undoB.status === 409 && JSON.stringify(held.undoA.body) === JSON.stringify(held.undoB.body), held);
  ok("§3 Resume on the other server starts nothing beside it", held.resume.status === 202 && held.waiting === 1, { resume: held.resume.status, waiting: held.waiting });
  const done = await until(async () => { const r = await one("SELECT status, error, steps FROM setup_runs WHERE id=$1", [r1.id]); return r.status !== "running" && r; });
  ok("§3 let go, it finishes", done && done.status === "done", done);
  // One server, as today: its beats stop landing while the step is still at work. What that server has in hand it knows by itself.
  const r2 = await plan();
  const alone = await holding("audiences", async () => {
    await call(A, "POST", `/setup/runs/${r2.id}/start`, t3, {}); await waitingFor("audiences");
    await q("UPDATE setup_runs SET heartbeat_at = NOW() - INTERVAL '90 seconds' WHERE id=$1", [r2.id]);
    const resume = (await call(A, "POST", `/setup/runs/${r2.id}/resume`, t3, {})).status, undo = (await call(A, "POST", `/setup/runs/${r2.id}/undo`, t3, {})).status;
    await sleep(500);
    return { resume, undo, atWork: (await one(`SELECT COUNT(*)::int n FROM pg_locks WHERE NOT granted AND relation='audiences'::regclass`)).n };
  });
  ok("§3 on one server, a heartbeat gone quiet while the step is at work: Resume starts nothing beside it, Undo waits", alone.resume === 202 && alone.undo === 409 && alone.atWork === 1, alone);
  await until(async () => (await one("SELECT status FROM setup_runs WHERE id=$1", [r2.id])).status !== "running");
  // Undo under way on A, of one that failed: Resume on B gets nothing until it is done.
  await q("UPDATE setup_runs SET status='failed' WHERE id=$1", [r2.id]);
  const [undoing, during] = await holding("agent_writes", async () => {
    const undoing = call(A, "POST", `/setup/runs/${r2.id}/undo`, t3, {}); await waitingFor("agent_writes");
    const resume = await call(B, "POST", `/setup/runs/${r2.id}/resume`, t3, {}), undo = await call(B, "POST", `/setup/runs/${r2.id}/undo`, t3, {});
    return [undoing, { resume: resume.status, undo: undo.status, is: (await one("SELECT status FROM setup_runs WHERE id=$1", [r2.id])).status }];
  });
  const undone = await undoing;
  ok("§3 Undo under way on A: Resume and Undo on B start nothing beside it, and it ends undone", during.is === "failed" && during.undo === 409 && undone.status === 200 && (await one("SELECT status, runner FROM setup_runs WHERE id=$1", [r2.id])).status === "undone", { during, undone });
  const undo = await call(B, "POST", `/setup/runs/${r1.id}/undo`, t3, {});
  ok("§3 then Undo on B puts it back", undo.status === 200 && (await one("SELECT status FROM setup_runs WHERE id=$1", [r1.id])).status === "undone", undo);

  // ── §4 ──
  for (const id of ["d_two_1", "d_two_2"]) await q("INSERT INTO donors (id,org_id,name,email,created_by) VALUES ($1,$2,'Marigold Fenwick',$3,'system:test')", [id, ORG, `${id}@two.test`]);
  const pending = async k => (await call(k, "GET", "/changes/marks", t3)).body.pending;
  await until(async () => (await pending(B)) === 0, 30000);
  const merge = await holding("data_health_runs", async () => {
    const m = await call(A, "POST", "/data-health/merge", t3, { keptId: "d_two_1", mergedId: "d_two_2" });
    const first = await pending(B);
    await waitingFor("data_health_runs");
    await until(async () => (await one(`SELECT (SELECT COUNT(*) FROM events_outbox WHERE org_id=$1 AND relayed_at IS NULL) + (SELECT COUNT(*) FROM job_queue WHERE org_id=$1 AND name LIKE 'handler:%' AND status IN ('waiting','running')) AS n`, [ORG])).n === "0", 15000);
    return { m, first, late: await pending(B) };
  });
  ok("§4 merged on A: B says a check is pending, at once and while it runs", merge.m.status < 300 && merge.first > 0 && merge.late > 0, { status: merge.m.status, first: merge.first, late: merge.late });
  ok("§4 then it is done, and B says so", !!await until(async () => (await pending(B)) === 0, 20000));
  const last = (await call(B, "GET", "/data-health", t3)).body.lastRun;
  ok("§4 and shows the new check, the merge's own", last && last.trigger === "merge", last);

  // ── §5 ──
  const sheet = { fileName: "gifts.csv", sheets: [{ name: "Gifts", grid: [["Donor", "Email", "Date", "Zqx Brel"], ...["Ana", "Bo", "Cy", "Dee"].map((n, i) => [`${n} Lark`, `${n}@lark.test`, `2026-0${i + 1}-11`, 25.5 + i * 10])] }] };
  const look = async k => { const r = await call(k, "POST", "/sheet-import/understand", t3, sheet); return { status: r.status, columns: JSON.stringify((r.body.tables || (r.body.u || {}).tables || []).map(t => t.columns || t.roles || t)), body: r.body }; };
  const before = asked, [p1, p2] = [await look(A), await look(B)];
  ok("§5 AI was asked once, and the file's columns are the same on both", p1.status === 200 && p2.status === 200 && asked - before === 1 && p1.columns === p2.columns && p1.columns.length > 20, { asked: asked - before, a: p1.columns.slice(0, 300), b: p2.columns.slice(0, 300) });
  // Every column but when it was saved: saved at 12:01:25.503, its time read as the file's own 25.5 (PR 1257, Jan 2).
  const row = JSON.stringify((await q("SELECT to_jsonb(a) - 'created_at' AS r FROM import_column_answers a WHERE org_id=$1", [ORG])).map(x => x.r));
  ok("§5 what is kept has no word of the file, and who kept it", row.length > 20 && !/Zqx|Lark|Gifts|25\.5/i.test(row) && /system:import-columns/.test(row), row);

  // ── §6 ──
  const gift = { amount: 75, date: "2026-12-01", type: "one-time", payment_method: "check", idempotencyKey: "two-same-key" };
  const gifts = await Promise.all([A, B].map(k => call(k, "POST", "/donors/d_two_1/gifts", t3, gift)));
  const saved = await one("SELECT COUNT(*)::int n, (SELECT COUNT(*)::int FROM fin_transactions f WHERE f.org_id=$1 AND f.gift_id IN (SELECT id FROM gifts WHERE org_id=$1)) lines FROM gifts WHERE org_id=$1", [ORG]);
  ok("§6 one gift sent to both at once, with one key, is one gift and one line in the books", gifts.every(r => r.status < 300) && saved.n === 1 && saved.lines === 1, { saved, answers: gifts.map(r => r.status) });
}

(async () => {
  let err = null;
  try { await main(); } catch (e) { err = e; }
  for (const k of kids) k.child.kill("SIGKILL");
  for (const s of [model, mail, wire]) s.close();
  if (db) await db.end().catch(() => {});
  await admin(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`).catch(e => console.error(e.message));
  await closeDb();
  if (err) ok("the suite ran to its end", false, err.stack);
  summary();
})();
