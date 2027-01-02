// tests/lib/fix99Child.js · FIX-99. ONE PROCESS OF STEWARD, WITH STATEMENTS PLANTED IN IT.
// node tests/lib/fix99Child.js server|second|off   with DATABASE_URL set. Prints one line of JSON after "@@".
//   server  the whole app: plants, two organizations' jobs, the doors (session, support, API key, portal), /health and /ops
//   second  another process the same day: the same planted answer, whose alert was already sent
//   off     DB_WALLS=off
"use strict";
const path = require("path");
const root = path.join(__dirname, "../..");
const mode = process.argv[2];
const A = "org_fix99a", B = "org_fix99b", SECRET = "zz-fix99-value";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 60000) => { for (let i = 0; i < ms / 50; i++) { if (await fn()) return true; await sleep(50); } return false; };
const out = {};

// Every statement on donors, with the organization it was sent for.
const sent = [];
{
  const { Client } = require("pg");
  const send = Client.prototype.query;
  Client.prototype.query = function (q, ...rest) {
    const text = typeof q === "string" ? q : (q && q.text) || "";
    if (/\bdonors\b|\bapi_keys\b|\bportal_sessions\b/.test(text)) { try { sent.push({ org: (require("../../server/db/orgScope").now() || {}).org || null, across: (require("../../server/db/orgScope").now() || {}).across || null, text }); } catch { /* main has no such file */ } }
    return send.call(this, q, ...rest);
  };
}
const db = require("../../db");
const { query, querySetwise, withTransaction } = db;
const { pool } = require("../../server/db/pool");

// The plants. Each is one line, so its place is one line.
const readsUnnamed = () => query("SELECT id, name FROM donors WHERE name = ?", [SECRET]);
const readsAll = () => query("SELECT id, org_id FROM donors WHERE org_id = ANY(?::text[]) ORDER BY id", [[A, B]]);
const readsAllSetwise = () => querySetwise("SELECT id, org_id FROM donors WHERE org_id = ANY(?::text[]) ORDER BY id", [[A, B]]);
const readsAllOnPool = () => pool.query("SELECT id, org_id FROM donors WHERE org_id = ANY($1::text[]) ORDER BY id", [[A, B]]);
const readsAllInTx = () => withTransaction(c => c.query("SELECT id, org_id FROM donors WHERE org_id = ANY($1::text[]) ORDER BY id", [[A, B]]));
const readsLogins = () => query("SELECT org_id, email FROM users WHERE org_id = ?", [A]);
const readsJoined = () => query("SELECT u.email, d.org_id FROM users u JOIN donors d ON d.org_id = u.org_id WHERE u.org_id = ?", [A]);
const readsOwn = () => query("SELECT id, org_id FROM donors WHERE org_id = ?", [A]);
const lineOf = fn => { const src = require("fs").readFileSync(__filename, "utf8").split("\n"); return `tests/lib/fix99Child.js:${src.findIndex(l => l.startsWith(`const ${fn} =`)) + 1}`; };
out.lines = Object.fromEntries(["readsUnnamed", "readsAll", "readsAllSetwise", "readsAllOnPool", "readsAllInTx", "readsLogins", "readsJoined", "readsOwn"].map(n => [n, lineOf(n)]));

async function call(url, headers = {}, body = null) {
  const r = await fetch(`http://localhost:${process.env.PORT}${url}`, body ? { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) } : { headers });
  const text = await r.text();
  return { status: r.status, text, body: (() => { try { return JSON.parse(text); } catch { return null; } })() };
}
// The organizations the statements on donors were sent for while fn ran.
async function during(fn, table = /\bdonors\b/) { sent.length = 0; const r = await fn(); return { status: r.status, orgs: [...new Set(sent.filter(s => table.test(s.text)).map(s => s.across ? "across" : s.org))] }; }

async function server() {
  require("../../server.js");
  await until(async () => (await call("/health").catch(() => ({}))).body?.db === true);
  await require("../../server/jobs/bootGate").afterMigrations?.(() => { out.migrated = true; });
  await until(() => out.migrated !== undefined, 90000);
  const S = require("../../server/db/orgScope");
  await until(async () => S.tableIn("SELECT 1 FROM donors") === "donors");
  const fx = JSON.parse(process.env.FIX99_FIXTURE);
  for (const sql of fx.sql) await pool.query(sql);

  // §1 the list
  for (let i = 0; i < 3; i++) await readsUnnamed();
  await S.acrossOrgs("the test says why", readsUnnamed);
  await S.forOrg(A, readsUnnamed);
  out.whyNeeded = (() => { try { S.acrossOrgs("", () => 1); return false; } catch { return true; } })();
  // a table made while the app runs is known without a restart
  await query("CREATE TABLE IF NOT EXISTS fix99_made_later (id TEXT, org_id TEXT)");
  out.madeLater = await until(() => S.tableIn("SELECT 1 FROM fix99_made_later") === "fix99_made_later", 8000);

  // §2 an answer holding another organization's rows
  out.same = [];
  const plain = JSON.stringify((await S.acrossOrgs("the test says why", readsAll)));
  for (const fn of [readsAll, readsAll, readsAllSetwise, readsAllOnPool, readsAllInTx]) {
    const r = await S.forOrg(A, fn);
    out.same.push(JSON.stringify(r.rows || r) === plain);
  }
  await S.forOrg(A, readsOwn);
  // two organizations asking pool.query at once, more than the pool holds: each keeps its own
  await Promise.all(Array.from({ length: 60 }, (_, i) => S.forOrg(i % 2 ? A : B, () => pool.query("SELECT id, org_id FROM donors WHERE org_id = $1", [i % 2 ? A : B]))));

  // §3 jobs, enqueued from inside A's request, with the queue's own lanes woken from there
  const J = require("../../server/jobs/jobQueue");
  const seen = {}; let here = 0;
  J.handle("fix99-job", async (p) => { here++; await until(() => here >= 3, 10000); await sleep(20); seen[p.who] = S.now(); await query("SELECT 1 FROM donors WHERE id = ?", [p.who]); });
  await S.forOrg(A, async () => {
    await J.enqueue({ name: "fix99-job", orgId: A, payload: { who: "a" } });
    await J.enqueue({ name: "fix99-job", orgId: B, payload: { who: "b" } });
    await J.enqueue({ name: "fix99-job", key: "fix99-none", payload: { who: "none" } });
  });
  await until(() => Object.keys(seen).length === 3, 20000);
  out.jobs = Object.fromEntries(Object.entries(seen).map(([k, s]) => [k, s && s.org]));

  // §4 the doors
  const bearer = p => ({ Authorization: "Bearer " + require("../../server/auth/auth")[p.supportSid ? "signSupportToken" : "signToken"](p) });
  const admin = { userId: "u_fix99a", orgId: A }, boss = { userId: "u_fix99boss", orgId: A, isSuperAdmin: true };
  out.doors = {
    session: await during(() => call("/donors", bearer(admin))),
    second: await during(() => call("/donors", bearer({ userId: "u_fix99a", orgId: B }))),
    support: await during(() => call("/donors", bearer({ ...boss, orgId: B, supportSid: "sup_fix99" }))),
    api: await during(() => call("/api/v1/people", { "x-api-key": fx.key })),
    portal: await during(() => call("/portal/fix99-b/me", { Cookie: `${fx.cookie}=${fx.portal}` })),
  };
  // She is in two organizations: her own users row, read while she is in the second, is hers and not a crossing.
  const crossedNow = () => S.list().crossed.reduce((n, p) => n + p.n, 0);
  let was = crossedNow(); const me = await call("/me", bearer({ userId: "u_fix99a", orgId: B })); out.ownRow = { status: me.status, more: crossedNow() - was };
  was = crossedNow(); const orgs = await call("/admin/orgs", bearer(boss)); out.staffPage = { status: orgs.status, more: crossedNow() - was };

  // Reads that cross on purpose, reached from inside one organization: with two live ones, none is a crossing.
  const asAda = fn => S.middleware({}, {}, () => { S.name(B, { userId: "u_fix99a" }); return fn(); });
  const quiet = async fn => { const b = crossedNow(), e = S.list().errors; const r = await fn(); return { r, more: crossedNow() - b, errors: S.list().errors - e }; };
  out.onPurpose = {
    mailboxes: await quiet(() => S.forOrg(A, async () => { const g = await require("../../server/mail/staleMailboxes").staleMailboxes(query, { staleMs: 1000 }); return [...new Set(g.rows.map(r => r.org_id))].sort(); })),
    roleOf: await quiet(() => S.forOrg(B, () => require("../../server/auth/access").liveRoleIn("u_fix99a", B))),
    refresh: await quiet(() => S.forOrg(B, async () => !!(await require("../../server/orgs/orgSummary").computeFresh({ user_id: "u_fix99a", org_key: B, path: "/metrics/stewardship-summary" })))),
    whoAsks: await quiet(() => S.forOrg(B, async () => (await require("../../server/auth/whoAsks").whoAsks("u_fix99a")).org_id)),
    closed: await quiet(() => S.forOrg(B, async () => (await require("../../server/mail/mailboxAccess").closeLeft({ query }, { userId: "u_fix99gone", toldIn: B })).map(r => r.org_id).sort())),
    invite: await quiet(async () => (await call("/auth/invite", bearer(admin), { email: "gone@fix99.test", role: "staff" })).body),
    switchTo: await quiet(async () => (await call("/auth/switch-org", bearer(admin), { orgId: B })).status),
    myOrgs: await quiet(async () => (await call("/me/orgs", bearer({ userId: "u_fix99a", orgId: B }))).status),
    donorsInSecond: await quiet(async () => (await call("/donors", bearer({ userId: "u_fix99a", orgId: B }))).status),
  };
  // The other side: while she works in her second organization, her first one's logins and donors are still another's.
  out.firstOrg = { logins: (await quiet(() => asAda(readsLogins))).more, joined: (await quiet(() => asAda(readsJoined))).more };

  // Staging's own signup walk: signed in to A, it finishes the order of the organization it made (B). That work is for B.
  {
    const file = require.resolve("../../server/onboard/walkOrder"); delete require.cache[file];
    const W = require(file), sub = { id: "sub_fix99", status: "trialing", items: { data: [] }, trial_end: Math.floor(require("../clock").testNow().getTime() / 1000) + 864000 };
    const run = db.run, pass = (q, r, next) => next();
    const stripe = { checkout: { sessions: { retrieve: async id => ({ id, customer: "cus_fix99", metadata: { startLinkId: "sl_fix99", orgId: B },
      line_items: { data: [{ price: { product: "prod_fix99", currency: "usd", unit_amount: 100, recurring: { interval: "year" } } }] } }) } },
      paymentMethods: { attach: async () => ({ id: "pm_fix99" }) }, subscriptions: { create: async () => sub, retrieve: async () => sub } };
    await query(`UPDATE orgs SET paper_done_at = NOW() WHERE id = ?`, [B]);
    await query(`INSERT INTO start_links (id, org_id, token_hash, contact_name, contact_email, price_cents, price_basis, charge_mode, expires_at, status, first_charge_at, stripe_session_id, order_json, order_number, copy_sent_at, created_by, created_by_name)
                 VALUES ('sl_fix99', ?, 'x', 'Wren', 'w@fix99.test', 100, 'quote', 'date', NOW() + INTERVAL '1 day', 'signed', NOW() + INTERVAL '10 days', 'cs_fix99', '{}', 'SW-FIX99', NOW(), 'system:test', 'test')`, [B]);
    await query(`INSERT INTO order_signatures (id, org_id, start_link_id, order_number, order_version, snapshot, snapshot_sha256, terms_version, signer_name, signer_title, signer_email, first_charge_at, created_by, created_by_name)
                 VALUES ('os_fix99', ?, 'sl_fix99', 'SW-FIX99', 1, '{}', 'x', 'x', 'Wren', 'Treasurer', 'w@fix99.test', NOW(), 'system:test', 'test')`, [B]);
    await query(`INSERT INTO staging_walk_orders (id, org_id, start_link_id, snapshot, made_org_id, created_by) VALUES ('swo_fix99', ?, 'sl_fix99', '{}', ?, 'u_fix99a')`, [A, B]);
    const ctx = { query, run, billingStripe: stripe, orgTzName: async () => "America/New_York", requireAdmin: pass, wrap: fn => (q, r, next) => fn(q, r).catch(next),
      requireAuth: (q, r, next) => S.middleware({}, {}, () => { S.name(A, { userId: "u_fix99a" }); q.user = { userId: "u_fix99a", orgId: A, email: "a@walk.staging.invalid" }; next(); }) };
    require("../../server/onboard/startComplete").configure({ ...ctx, billingCustomerColumn: () => "stripe_customer_id_test", resend: null, publicAppUrl: () => "http://localhost" });
    W.mount(ctx);
    const app2 = require("express")().use(W.routers.r1).use((e, q, r, next) => r.status(500).json({ error: String(e.message).slice(0, 300) })), srv = await new Promise(r => { const x = app2.listen(0, "127.0.0.1", () => r(x)); });
    const env = process.env.STEWARD_ENV; process.env.STEWARD_ENV = "staging";
    out.signupWalk = await quiet(async () => { const r = await fetch(`http://127.0.0.1:${srv.address().port}/staging/walk-order/swo_fix99/card`, { method: "POST" }); return { status: r.status, body: await r.json().catch(() => null) }; });
    if (env === undefined) delete process.env.STEWARD_ENV; else process.env.STEWARD_ENV = env;
    srv.close();
    out.signupWalk.done = (await query("SELECT status FROM start_links WHERE id = 'sl_fix99'"))[0].status;
  }

  // §5 what each page says
  out.healthRaw = (await call("/health")).body;
  const U = require("../../server/admin/unnamedList");
  out.savedEarly = await U.save(db.run, "abcdef1234");   // no table yet
  await pool.query("CREATE TABLE IF NOT EXISTS ops_snapshots (key TEXT PRIMARY KEY, body JSONB NOT NULL, refreshed_at TIMESTAMPTZ NOT NULL)");   // the worker's (opsSources.js)
  out.saved = await U.save(db.run, "abcdef1234");
  out.savedAgain = (await query("SELECT body FROM ops_snapshots WHERE key LIKE 'walls:%'")).map(r => r.body);
  const ops = await call("/ops", bearer(boss));
  out.ops = { status: ops.status, unnamed: ops.body && ops.body.unnamed };
  out.opsAsAdmin = (await call("/ops", bearer(admin))).status;
  out.list = S.list();
  out.alertsAsked = await until(async () => (await query("SELECT 1 FROM ops_alert_marks WHERE hour_key LIKE 'walls:%'")).length >= 6, 5000);

  // §6 a watcher that breaks
  const errors = [S.list().errors], mark = () => errors.push(S.list().errors);
  const r = await S.forOrg(A, async () => { Object.defineProperty(S.now(), "org", { get() { throw new Error("planted"); } }); return readsOwn(); });   // before it is sent
  mark();
  const has = Set.prototype.has; let r2, r3;
  Set.prototype.has = function (v) { if (v === "donors") throw new Error("planted"); return has.call(this, v); };
  try {
    r2 = await query("SELECT id, org_id FROM donors  WHERE org_id = ?", [A]);
    mark();
    r3 = await S.forOrg(B, () => query("SELECT id, org_id FROM donors   WHERE org_id = ?", [A]));   // while its answer is looked at
    mark();
  } finally { Set.prototype.has = has; }
  out.broken = { rows: r.length, rows2: r2.length, rows3: r3.length, counted: errors.slice(1).map((n, i) => n > errors[i]) };

  // §7 every new connection is the user it signed in as
  const who = async p => { const c = await p.connect(); try { const x = (await c.query("SELECT current_user AS u, session_user AS s")).rows[0]; return x.u === x.s; } finally { c.release(); } };
  out.itself = [await who(pool), await who(require("../../server/shared/pools").setPool())];
  await sleep(300);
}
async function light() {
  const S = require("../../server/db/orgScope");
  const asked = [];
  S.setAlert(async kind => { asked.push(kind); });
  await S.learn(pool);
  await readsUnnamed();
  out.rows = (await S.forOrg(A, readsAll)).length;
  await sleep(500);
  Object.assign(out, { asked: asked.length, list: S.list(), health: S.health() });
}
// A connection dropped while it is being made itself again: one failed statement in each pool, and the process lives.
async function drop() {
  const { Client } = require("pg"), send = Client.prototype.query;
  let left = 0;
  Client.prototype.query = function (q, ...rest) {
    if (left && (typeof q === "string" ? q : q && q.text) === "SET ROLE NONE") { left--; const r = send.call(this, q, ...rest); this.connection.stream.destroy(new Error("planted drop")); return r; }
    return send.call(this, q, ...rest);
  };
  out.drops = [];
  for (const p of [pool, require("../../server/shared/pools").setPool()]) {
    left = 1;
    const failed = await p.query("SELECT 1 AS one").then(() => false, e => e.message);
    await sleep(100);
    out.drops.push({ failed, after: (await p.query("SELECT 1 AS one")).rows[0].one, left });
  }
}
// The first two reads of the tables fail. Nothing is watched, /health says so, and a later try starts the watch by itself.
async function late() {
  const S = require("../../server/db/orgScope");
  let refuse = 2;
  const flaky = { query: (...a) => refuse-- > 0 ? Promise.reject(new Error("planted")) : pool.query(...a) };
  out.threw = await S.learn(flaky).then(() => false, () => true);
  await readsUnnamed();
  out.before = S.health();
  out.known = await until(async () => S.health().walls === "watching", 15000);
  await readsUnnamed();
  out.after = S.health();
}
({ server, drop, late }[mode] || light)().then(() => { process.stdout.write("\n@@" + JSON.stringify(out) + "\n", () => process.exit(0)); },
  e => { process.stdout.write("\n@@" + JSON.stringify({ ...out, error: e.stack }) + "\n", () => process.exit(1)); });
