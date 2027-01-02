// battery: solo — it cuts every database connection of its own web server and worker, and times what is served meanwhile.
// FIX-197 · WHEN A DATABASE CONNECTION DROPS, ONLY THE WORK THAT WAS USING IT FAILS, AND STEWARD STAYS UP FOR EVERYONE ELSE.
//
// A web server and a worker of its own, on a database of its own, behind a wire this test can cut. Stripe and the email service
// are stand-ins. "Told" is Postgres ending the connection and saying so; "cut" is the wire going with no word.
//   §1 unused connections drop, in the web server and the worker: the same processes answer, and /health counts them, once each
//   §2 a connection in use drops during a save: that request fails, and a page opened beside it gets its answer
//   §3 every connection drops and none can be opened for a few seconds: neither process stops, and the next online gift is whole
//   §4 a connection drops while campaigns go out, from the web server and from the worker: everybody gets theirs once
//   §5 work whose lock dropped: a refund stops before it reaches Stripe, and an import before it is saved
//   §6 in this process: a dying connection is never lent to the next in line, the pool is whole after a hundred drops, a
//      transaction saves nothing, and the log line says when a lock went and never whose
//   §7 every pool in server/ survives a drop, with one planted that doesn't
//   §8 an ordinary uncaught error still stops the server
//   §9 FIX-205: a refund whose lock dropped is still written down once, and an auction item keeps one open payment page
//
// Proven able to fail: docs/history/FIX-197.md says which check goes red for each part taken out.
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const net = require("net");
const http = require("http");
const bcrypt = require("bcryptjs");
const { Pool, Client } = require("pg");
const stripeLib = require("stripe")("sk_test_dummy");
const { ok, summary, q: admin, closeDb } = require("./helpers");
const { civilDay } = require("./clock");

const ROOT = path.join(__dirname, ".."), PW = "loadtest1234", SECRET = "whsec_fix197";
const DB = `steward_f197_${Math.random().toString(36).slice(2, 8)}`;
const URL_ = (process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest").replace(/\/[^/?]+(\?|$)/, `/${DB}$1`);
const ssl = process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const secs = () => Math.floor((performance.timeOrigin + performance.now()) / 1000);
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });
const until = async (f, ms = 20000) => { for (const t = performance.now(); performance.now() - t < ms; await sleep(40)) { const v = await f(); if (v) return v; } return null; };

let db, web, worker;
const q = async (sql, params) => (await db.query(sql, params)).rows;
const one = async (sql, params) => (await q(sql, params))[0];

// ── the wire, and the stand-ins ──
const wires = new Set(); let refuse = false;
const pgAt = new URL(URL_);
const wire = net.createServer(a => {
  if (refuse) return a.destroy();
  const b = net.connect(Number(pgAt.port || 5432), pgAt.hostname), w = { a, b, pid: null };
  wires.add(w); a.pipe(b); b.pipe(a);
  let head = Buffer.alloc(0);   // which connection of Postgres's this is: it says so once, in its BackendKeyData message (the servers here connect without TLS)
  const read = d => {
    head = Buffer.concat([head, d]);
    for (let i = 0; i + 9 <= head.length; i += 1 + head.readUInt32BE(i + 1)) if (head[i] === 75) { w.pid = head.readUInt32BE(i + 5); head = null; return void b.off("data", read); }
  };
  b.on("data", read);
  const end = () => { a.destroy(); b.destroy(); wires.delete(w); };
  for (const s of [a, b]) { s.on("close", end); s.on("error", end); }
});
const cut = pid => { for (const w of wires) if (pid === "all" || w.pid === pid) { w.a.destroy(); w.b.destroy(); } };
const mail = [], refunds = [], open = new Set(); let mailMs = 20;
const answer = (res, code, body) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
const stand = fn => { const s = http.createServer((req, res) => { let b = ""; req.on("data", c => { b += c; }); req.on("end", () => fn(req, res, b)); });
  s.on("connection", c => { open.add(c); c.on("close", () => open.delete(c)); }); return s; };
const mailSink = stand(async (req, res, b) => { await sleep(mailMs); try { mail.push(JSON.parse(b)); } catch { /* not a send */ } answer(res, 200, { id: `em_${mail.length}` }); });
let card = null;   // FIX-205's own stand-in, while §9 runs
const stripeStub = stand((req, res, b) => {
  if (card) return card.answer(req, res, b);
  if (req.method === "POST" && req.url === "/v1/refunds") { refunds.push(b); return answer(res, 200, { id: `re_${refunds.length}`, object: "refund", status: "succeeded" }); }
  if (req.url.startsWith("/v1/charges/")) return answer(res, 200, { id: "ch", object: "charge", payment_method_details: { type: "card" }, balance_transaction: { id: "txn", object: "balance_transaction", fee: 103 } });
  answer(res, 404, { error: { type: "invalid_request_error", code: "resource_missing", message: "No such object" } });
});
const listen = s => new Promise(r => s.listen(0, "127.0.0.1", () => r(s.address().port)));
let ports;

async function boot(role) {
  const port = await freePort(), at = new URL(URL_); at.hostname = "127.0.0.1"; at.port = String(ports.wire); at.searchParams.delete("sslmode");
  const env = { ...process.env, DATABASE_URL: at.toString(), DB_SSL: "disable", PORT: String(port), STEWARD_PROCESS: role, TEST_MODE: "1", DISABLE_RATE_LIMIT: "1",
    ...(role === "web" ? { WORKER: "off", DISABLE_BACKGROUND_TICKS: "1" } : { DB_POOL_MAX: "5", JOB_POLL_MS: "100" }), JWT_SECRET: process.env.JWT_SECRET || "local-test-secret",
    RESEND_API_KEY: "re_dummy_local", RESEND_BASE_URL: `http://localhost:${ports.mail}`, DEMO_SMTP_FROM: "noreply@stewardapp.dev", STRIPE_SECRET_KEY: "sk_test_dummy",
    STRIPE_WEBHOOK_SECRET: SECRET, STRIPE_API_BASE: `http://localhost:${ports.stripe}`, SENTRY_DSN: "",
    NODE_OPTIONS: `${process.env.NODE_OPTIONS || ""} -r ${path.join(__dirname, "lib/throwOnSignal.js")}`.trim() };
  delete env[role === "web" ? "DB_POOL_MAX" : "DISABLE_BACKGROUND_TICKS"];   // the worker runs its timers, as it does live
  const child = spawn(process.execPath, ["server.js"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], env });
  const p = { role, child, log: "", base: `http://localhost:${port}`, up: () => child.exitCode === null && child.signalCode === null };
  for (const s of [child.stdout, child.stderr]) s.on("data", d => { p.log += d; });
  if (!await until(async () => !p.up() || (await fetch(`${p.base}/ready`).catch(() => null))?.status === 200, 180000) || !p.up()) throw new Error(`${role} did not start: ${p.log.slice(-1500)}`);
  return p;
}
// Each part starts with both servers up: one that a drop stopped (main) is started again, so each part is judged alone.
async function bothUp() { if (!web || !web.up()) web = await boot("web"); if (!worker || !worker.up()) worker = await boot("worker"); }

let n = 0;
async function org() {
  const id = `org_f197_${++n}`;
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,stripe_account_id,receipts_enabled,legal_name,ein,receipt_address,emails_enabled,onboarded_at)
           VALUES ($1,'Drop Test',$2,1,'active','team','America/New_York',NOW(),$3,true,'Drop Test','84-2917365','1 Main St, Town, NY 10001',true,NOW())`, [id, id.replace(/_/g, "-"), `acct_${id}`]);
  await q("INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ($1,$2,'General',false)", [`ff_${id}`, id]);
  await q("INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Rae Dunn','admin')", [`u_${id}`, id, `${id}@staff.drop.test`, bcrypt.hashSync(PW, 4)]);
  await q("INSERT INTO org_mail_types (org_id,type_key,is_on,audience,set_at,created_by) SELECT $1,k,true,'everyone',NOW(),'system:test' FROM unnest($2::text[]) k", [id, require("../server/mail/mailTypes").TYPES.map(t => t.key)]);
  const r = await fetch(`${web.base}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: `${id}@staff.drop.test`, password: PW }) });
  return { id, token: (await r.json()).token };
}
const person = async (o, k, name = `Person ${k}`) => { const id = `d_${o.id}_${k}`; await q("INSERT INTO donors (id,org_id,name,email,created_by,created_by_name,total_giving,gift_count) VALUES ($1,$2,$3,$4,'system:test','t',50,1)", [id, o.id, name, `${id}@drop.test`]); return id; };
const call = (o, method, url, body) => fetch(web.base + url, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${o.token}` }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(30000) })
  .then(async r => ({ status: r.status, body: await r.text() }), e => ({ status: 0, body: String(e.cause?.code || e.message) }));
const pay = (o, id) => {
  const payload = JSON.stringify({ id: `evt_${id}`, object: "event", type: "payment_intent.succeeded", account: `acct_${o.id}`, created: secs(), data: { object: { id, object: "payment_intent", amount_received: 2500, latest_charge: `ch_${id}`, receipt_email: `${id}@drop.test`, metadata: { donor_name: `Giver ${id}` } } } });
  return fetch(`${web.base}/stripe/webhook`, { method: "POST", body: payload, signal: AbortSignal.timeout(30000), headers: { "Content-Type": "application/json", "stripe-signature": stripeLib.webhooks.generateTestHeaderString({ payload, secret: SECRET }) } }).then(r => r.status, () => 0);
};
const conns = (p, extra = "") => q(`SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND application_name LIKE $1 ${extra}`, [`steward-${p.role}%`]);
const end = pid => q("SELECT pg_terminate_backend($1)", [pid]);
const keeperOf = key => until(async () => (await one(`SELECT pid FROM pg_locks WHERE locktype='advisory' AND granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())
  AND classid = ((hashtext($1)::bigint >> 32) & 4294967295)::oid AND objid = (hashtext($1)::bigint & 4294967295)::oid`, [key]))?.pid);
const slowGifts = async s => { await q(`CREATE FUNCTION f197_slow() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(${s}); RETURN NEW; END $$`); await q("CREATE TRIGGER f197_slow BEFORE INSERT ON gifts FOR EACH ROW WHEN (NEW.org_id LIKE 'org_f197_%') EXECUTE FUNCTION f197_slow()");
  return async () => { await q("DROP TRIGGER f197_slow ON gifts"); await q("DROP FUNCTION f197_slow()"); }; };
const saving = () => until(() => one("SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND wait_event = 'PgSleep' AND query ILIKE '%INSERT INTO gifts%' AND pid <> pg_backend_pid()"));
const said = p => p.log.split("\n").filter(l => /connection dropped/.test(l));

async function unused() {
  await bothUp();
  const o = await org(), first = [web, worker], was = first.map(p => said(p).length);
  await call(o, "GET", "/donors"); await sleep(300);
  const w = await until(async () => { const c = await conns(web, "AND state='idle'"); return c.length > 1 && c; }), k = await until(async () => (await conns(worker, "AND state='idle' AND query NOT LIKE 'LISTEN%'"))[0]);
  await end(w[0].pid); cut(w[1].pid); await end(k.pid); await sleep(700);
  ok("§1 unused connections drop, told and cut: the same web server and worker still answer", first.every(p => p.up()) && (await call(o, "GET", "/donors")).status === 200, { web: web.up(), worker: worker.up() });
  const h = first[0].up() ? await (await fetch(`${web.base}/health`)).json() : {};
  ok("§1 /health counts the web's two, with the time of the last", h.pool?.dropped?.count === 2 && !Number.isNaN(Date.parse(h.pool.dropped.lastAt)), h.pool?.dropped);
  const lines = first.map((p, i) => said(p).slice(was[i]));
  ok("§1 one line in the log for each, with Postgres's words and nothing about the connection", lines[0].length === 2 && lines[1].length === 1 && lines.flat().every(l => /^\[db\] main pool connection dropped: /.test(l) && !/postgres(ql)?:\/\/|SELECT|@/i.test(l)), lines);
}
async function inUse() {
  for (const how of ["told", "cut"]) {
    await bothUp();
    const o = await org(), d = await person(o, how), was = web, undo = await slowGifts(2);
    const save = call(o, "POST", `/donors/${d}/gifts`, { amount: 50, date: civilDay(), idempotencyKey: `k_${how}` }), s = await saving();
    const beside = call(o, "GET", "/donors");
    if (how === "told") await end(s.pid); else cut(s.pid);
    const [a, b] = await Promise.all([save, beside]); await undo(); await sleep(300);
    ok(`§2 a connection in use is ${how} to end during a save: that save fails, a page beside it opens, and the server is the same one`, a.status === 500 && b.status === 200 && was.up(), { save: a, beside: b.status, up: was.up() });
    if (!was.up()) continue;
    const again = await call(o, "POST", `/donors/${d}/gifts`, { amount: 50, date: civilDay(), idempotencyKey: `k_${how}` });
    ok(`§2 (${how}) saved again, it is one gift`, [200, 201].includes(again.status) && (await one("SELECT COUNT(*)::int n FROM gifts WHERE donor_id=$1", [d])).n === 1, again.status);
  }
}
async function allGone() {
  await bothUp();
  const o = await org(), was = [web, worker];
  refuse = true; cut("all"); await sleep(300);
  const during = (await call(o, "GET", "/donors")).status; await sleep(3500); refuse = false;
  ok("§3 every connection drops and none opens for four seconds: neither process stops, and a page says it failed", was.every(p => p.up()) && during >= 500, { web: was[0].up(), worker: was[1].up(), during });
  await bothUp();
  await until(async () => (await call(o, "GET", "/donors")).status === 200);
  const id = `pi_${o.id}`, status = await pay(o, id), whole = { gifts: 1, books: 1, timeline: 1, receipts: 1 };
  const look = () => one(`SELECT (SELECT COUNT(*) FROM gifts WHERE org_id=$1)::int gifts, (SELECT COUNT(*) FROM fin_transactions WHERE org_id=$1 AND gift_id IS NOT NULL)::int books,
    (SELECT COUNT(*) FROM interactions WHERE org_id=$1 AND type='gift')::int timeline, (SELECT COUNT(sent_at) FROM receipts WHERE org_id=$1)::int receipts`, [o.id]);
  await until(async () => JSON.stringify(await look()) === JSON.stringify(whole));
  const got = await look(), mailed = mail.filter(m => [].concat(m.to).includes(`${id}@drop.test`)).length;
  ok("§3 the next online gift is saved whole: one gift, its books line, its timeline line, its receipt and one email", status === 200 && JSON.stringify(got) === JSON.stringify(whole) && mailed === 1, { status, got, mailed });
}
async function campaigns() {
  for (const from of ["web", "worker"]) {
    await bothUp();
    const o = await org(), c = `camp_${o.id}`, p = from === "web" ? web : worker, was = p;
    const to = []; for (let i = 0; i < 12; i++) to.push(`${await person(o, i)}@drop.test`);
    const got = () => mail.filter(m => to.includes([].concat(m.to)[0]));
    mailMs = 400;
    await q(`INSERT INTO campaigns (id,org_id,name,subject,body,status,segment,scheduled_at,approved_at,approved_by,approved_by_name,created_by,created_by_name)
             VALUES ($1,$2,'Winter','Hello','<p>Our news.</p>',$3,'{}',NOW()-interval '1 minute',NOW(),$4,'Rae Dunn',$4,'Rae Dunn')`, [c, o.id, from === "web" ? "draft" : "scheduled", `u_${o.id}`]);
    if (from === "web") await call(o, "POST", `/campaigns/${c}/send`, {});
    else await q("INSERT INTO job_queue (id,name,key,payload,status,priority,run_after,created_by,created_by_name) VALUES ($1,'processScheduledCampaigns',$1,'{}','waiting',1,NOW(),'system:test','t')", [`job_${o.id}`]);
    await until(() => got().length >= 3);
    // One that nobody uses and that keeps no lock. The pool lends the newest first, so the one that has rested longest is still resting when it goes.
    const idle = await until(async () => (await conns(p, `AND state='idle' AND query NOT LIKE 'LISTEN%' AND state_change < NOW() - interval '300 milliseconds'
      AND pid NOT IN (SELECT pid FROM pg_locks WHERE locktype='advisory') ORDER BY state_change LIMIT 1`))[0], 3000);
    if (idle) await end(idle.pid);
    await until(async () => !was.up() || (await one("SELECT status FROM campaigns WHERE id=$1", [c])).status === "sent", 15000);
    mailMs = 20;
    const by = {}; for (const m of got()) by[m.to] = (by[m.to] || 0) + 1;
    const now = await one("SELECT status, recipient_count n FROM campaigns WHERE id=$1", [c]);
    ok(`§4 a connection drops while the ${from === "web" ? "web server" : "worker"} sends a campaign: all 12 get it once, and it says sent`, !!idle && Object.keys(by).length === 12 && Object.values(by).every(x => x === 1) && now.status === "sent" && Number(now.n) === 12, { dropped: !!idle, people: Object.keys(by).length, now });
  }
}
async function lockGone() {
  await bothUp();
  const { hold, waiters } = require("./lib/raceHold");
  // A refund of a card gift, held just before Stripe is asked.
  const o = await org(), d = await person(o, "r"), g = `g_${o.id}`;
  await q("INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,stripe_payment_id,created_by) VALUES ($1,$2,$3,50,$4,'cash','Card',$5,'u_x')", [g, o.id, d, civilDay(), `pi_r_${o.id}`]);
  const refund = () => call(o, "POST", `/gifts/${g}/refund`, { amount: 50, reason: "Asked for it back", confirmStripe: true, confirmAmount: 50 });
  const rows = async () => (await one("SELECT COUNT(*)::int n FROM gifts WHERE refund_of=$1", [g])).n;
  const held = await db.connect(); await held.query("SELECT pg_advisory_lock(hashtext($1))", [`test-hold:refund:${g}`]);
  const first = refund(), pid = await keeperOf(`gift:${g}`);
  await until(() => one("SELECT 1 x FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND wait_event='advisory'"));
  await end(pid); await sleep(300);
  await held.query("SELECT pg_advisory_unlock(hashtext($1))", [`test-hold:refund:${g}`]); held.release();
  const a = await first;
  ok("§5 a refund whose lock dropped stops before Stripe is asked, and records nothing", a.status === 500 && refunds.length === 0 && await rows() === 0, { a, asked: refunds.length, rows: await rows() });
  await bothUp();
  const b = await refund();
  ok("§5 pressed again, the card is refunded once and one refund is on file", b.status === 201 && refunds.length === 1 && await rows() === 1, { b: b.status, asked: refunds.length, rows: await rows() });
  // An import whose lock drops while its gifts are written.
  const undo = await slowGifts(1), i = await org(), file = { importId: "imp_f197drop01", donors: [{ name: "Ada Import", email: `ada_${i.id}@drop.test` }], gifts: [{ donorIndex: 0, amount: 75, date: "2020-03-04", type: "cash" }] };
  const go = call(i, "POST", "/donors/import-combined", file); await saving(); await end(await keeperOf(`import:${i.id}`));
  const r = await go; await undo();
  const on = () => one("SELECT (SELECT COUNT(*) FROM donors WHERE org_id=$1)::int people, (SELECT COUNT(*) FROM gifts WHERE org_id=$1)::int gifts", [i.id]);
  const after = await on();
  ok("§5 an import whose lock dropped saves nothing, so a second one let in meanwhile can't double it", r.status >= 500 && after.people === 0 && after.gifts === 0 && web.up(), { status: r.status, body: r.body.slice(0, 200), after });
  await bothUp();
  const r2 = await call(i, "POST", "/donors/import-combined", file), end2 = await on();
  ok("§5 the same file again comes in once", r2.status < 300 && end2.people === 1 && end2.gifts === 1, { status: r2.status, end2 });
}
// In this process, on the same main pool the server uses.
async function here() {
  await bothUp();
  process.env.DATABASE_URL = URL_; process.env.DB_POOL_MAX = "4"; process.env.WEB_RESERVED_CONNECTIONS = "0";
  const lines = [], err = console.error; console.error = (...a) => lines.push(a.join(" "));
  const stop = []; const noted = e => stop.push(e.message); process.on("uncaughtException", noted);
  const Q = require("../server/db/query"), { pool } = require("../server/db/pool");
  const mine = `application_name LIKE 'steward-%' AND datname = current_database() AND pid = ANY($1)`;
  const pids = () => pool._clients.map(c => c.processID).filter(Boolean);
  const drop = () => q(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE ${mine}`, [pids()]);
  try {
    let failed = 0; const dropped = () => require("../server/shared/connectionLost").stats().count, was = dropped();
    for (let r = 0; r < 25; r++) {
      const busy = [0, 1, 2, 3].map(() => Q.query("SELECT pg_sleep(1)").catch(() => {}));
      await until(async () => (await one(`SELECT COUNT(*)::int n FROM pg_stat_activity WHERE ${mine} AND wait_event = 'PgSleep'`, [pids()])).n === 4);
      const next = [0, 1, 2, 3].map(() => Q.query("SELECT 1").catch(() => { failed++; }));
      await drop(); await Promise.all([...busy, ...next]);
    }
    ok("§6 the next in line never gets a connection that is ending: 100 dropped, and 0 of 100 waiting statements failed", failed === 0 && dropped() - was === 100 && !stop.length, { failed, dropped: dropped() - was, stop: stop[0] });
    const t = performance.now(); await Promise.all(Array.from({ length: 30 }, () => Q.query("SELECT 1")));
    ok("§6 the pool is whole after a hundred drops: nothing waits, and thirty statements go through", pool.waitingCount === 0 && pool.totalCount <= 4 && pool.idleCount === pool.totalCount && performance.now() - t < 5000, { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount });
    lines.length = 0;
    const K = "import:org_with_a_secret_id"; let stopped = null, second = false, inside = true;
    const a = Q.withAdvisoryLock(K, async () => { await Q.lockKept(); await end(await keeperOf(K)); await sleep(200); await Q.withAdvisoryLock("inner", async () => { try { await Q.lockKept(); } catch (e) { stopped = e.message; } }); await Q.query("SELECT 1"); inside = false; return "finished"; });
    const b = until(() => keeperOf(K)).then(() => Q.withAdvisoryLock(K, async () => { second = inside; await Q.lockKept(); }));
    const out = (await Promise.all([a, b]))[0];
    ok("§6 work whose lock dropped can finish, is told when it asks, even inside another lock, and a second one with its lock isn't", out === "finished" && /lock/.test(stopped || ""), { out, stopped, second });
    ok("§6 the log says once that a lock went, and never which", lines.filter(l => /dropped while it kept a lock: /.test(l)).length === 1 && !lines.some(l => /secret_id/.test(l)), lines);
    const o = await org(), tx = await Q.withTransaction(async c => { await c.query("INSERT INTO donors (id,org_id,name,created_by,created_by_name) VALUES ('d_f197_tx',$1,'Half Saved','system:test','t')", [o.id]); await end((await c.query("SELECT pg_backend_pid() pid")).rows[0].pid); await sleep(100); }).then(() => "committed", e => e.message);
    ok("§6 a transaction whose connection drops saves nothing", tx !== "committed" && !(await one("SELECT 1 x FROM donors WHERE id='d_f197_tx'")), tx);
    await Q.withAdvisoryLock("after", async () => { await end(await keeperOf("after")); await sleep(100); }); lines.length = 0;
    await Q.query("SELECT 1"); await drop(); await sleep(200);
    ok("§6 a connection that keeps no lock isn't said to", lines.length > 0 && !lines.some(l => /kept a lock/.test(l)), lines);
  } finally { console.error = err; process.off("uncaughtException", noted); await pool.end().catch(() => {}); }
}
// Every pool made in server/ goes through survive(). lockKeeper.js has listeners of its own, on the pool and on its one connection.
function poolsWithout(files) {
  const bad = [];
  for (const [name, text] of files) {
    if (name === "server/shared/lockKeeper.js") continue;
    const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
    for (const m of code.matchAll(/\bnew\s+(?:[\w.]+\.)?Pool\s*\(/g)) if (!/\bsurvive\(\s*$/.test(code.slice(0, m.index))) bad.push(name);
  }
  return bad;
}
function everyPool() {
  const files = []; (function walk(dir) { for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) { const f = `${dir}/${e.name}`; if (e.isDirectory()) walk(f); else if (/\.(js|mjs|cjs)$/.test(e.name)) files.push([f, fs.readFileSync(path.join(ROOT, f), "utf8")]); } })("server");
  const pools = files.filter(([, t]) => /\bnew\s+(?:[\w.]+\.)?Pool\s*\(/.test(t)).map(f => f[0]), bad = poolsWithout(files);
  ok("§7 every pool in server/ survives a dropped connection", pools.length >= 4 && !bad.length, { pools, bad });
  const planted = [["server/a.js", "const p = new Pool({ max: 1 });"], ["server/b.js", "x = new (require('pg')).Pool({}); y = new pg.Pool(o)"], ["server/c.js", 'const p = survive(new Pool({ max: 1 }), "c");'], ["server/d.js", "// new Pool( in words"]];
  ok("§7 one planted without it is found", poolsWithout(planted).join() === "server/a.js,server/b.js", poolsWithout(planted));
}
// The worker has no address of its own: its count reaches the web's /health with its heartbeat, every 30 seconds.
async function workersCount() {
  await bothUp();
  const n = said(worker).length, d = n > 0 && await until(async () => { const x = (await (await fetch(`${web.base}/health`)).json()).worker?.pool?.dropped; return x?.count === n && x; }, 60000);
  ok("§1 /health counts the worker's too, as many as its log says", !!d && !Number.isNaN(Date.parse(d.lastAt)), { logged: n, d });
}
// §9: the lock drops while a refund or an auction payment is under way (tests/lib/fix205RefundChecks.js dropped).
async function refundsOnce() {
  await bothUp();
  const RC = require("./lib/fix205RefundChecks"); card = RC.card();
  try { await RC.dropped({ ok, q, db, st: card, base: () => web.base, secret: SECRET, drop: async key => { const pid = await keeperOf(key); if (pid) await end(pid); return !!pid; } }); } finally { card = null; }
}
async function realBug() {
  await bothUp();
  const gone = new Promise(r => web.child.once("exit", r)); web.child.kill("SIGUSR2");
  const code = await Promise.race([gone, sleep(8000).then(() => "still running")]);
  ok("§8 an ordinary uncaught error still stops the server", code === 1 && /process will exit: Error: an ordinary bug/.test(web.log), code);
}

(async () => {
  await admin(`CREATE DATABASE ${DB}`);
  db = new Pool({ connectionString: URL_, ssl, max: 6 }); db.on("error", () => {});   // the database goes at the end, with whatever is still open
  try {
    ports = { wire: await listen(wire), mail: await listen(mailSink), stripe: await listen(stripeStub) };
    const only = process.env.F197_ONLY;   // one part, while looking at a failure
    everyPool();
    for (const part of [unused, inUse, allGone, campaigns, lockGone, here, workersCount, refundsOnce, realBug])
      if (!only || only.split(",").includes(part.name)) await part().catch(e => ok(`${part.name} ran to the end: ${e.message}`, false, String(e.stack).split("\n").slice(1, 4)));
  } catch (e) { ok(`ran to the end: ${e.message}`, false); }
  finally {
    if (process.env.F197_LOG) for (const p of [web, worker]) if (p) fs.writeFileSync(`${process.env.F197_LOG}-${p.role}`, p.log);
    for (const p of [web, worker]) if (p && p.up()) { const gone = new Promise(r => p.child.once("exit", r)); p.child.kill("SIGKILL"); await gone; }
    cut("all"); for (const c of open) c.destroy();
    wire.close(); mailSink.close(); stripeStub.close();
    await db.end().catch(() => {});
    await admin(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`).catch(() => {});
    await closeDb();
  }
  summary();
})();
