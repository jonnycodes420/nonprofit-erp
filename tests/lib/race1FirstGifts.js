// tests/lib/race1FirstGifts.js · FIX-226, run by tests/race1-concurrency.test.js §5. MANY ORGANIZATIONS' FIRST GIFTS AT ONCE.
//
// The first gift of an organization with no chart of accounts builds the chart (ensureOrgLedger). Its own server on the default
// pool, with the database a real distance away: `far` below delays each message both ways AFTER a connection is taken.
// TEST_DB_LATENCY_MS waits before one is taken, which hides what is tested here.
//   a  ten organizations with no chart and ten with one, two gifts each in the same instant: every one answered saved, whole
//      (one gift, one line in the books, in a fund), 26 accounts and one General Operating each; the alarm counts once a chart
//   b  onboarding finished twice at once, on two servers: one chart each
//   c  sample data loaded while a gift is typed: one chart
//   d  an organization with its own accounts and no fund, and one whose only unrestricted fund is retired: the fund is made once
//   e  gifts being posted to the books build the chart in a transaction: a gift typed meanwhile waits for it, never a second chart.
//      A whole file is a long transaction, so its accounts are written, and seen by everybody, before it begins
//   f  while somebody else keeps the chart's lock for good, a gift is told "busy" and nothing is saved, and Save again saves it
//
// HOW IT GOES RED (each tried, docs/history/FIX-226.md): the 28 separate statements back in seedOrgData, or withAdvisoryLock in
// place of withPinnedLock (a); seedOrgData called straight from the two routes (b); the transaction's own lock taken out, or a file's accounts left to its transaction (e).
"use strict";
const net = require("net"), path = require("path"), { spawn } = require("child_process");
const { Client } = require("pg"), bcrypt = require("bcryptjs");
const { until } = require("./raceHold");

const ROOT = path.join(__dirname, "../.."), PW = "loadtest1234", TAG = "race1f";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(r => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });

module.exports = async function firstGifts({ ok, q, BASE, civilToday }) {
  const url = new URL(process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest"), day = civilToday();
  // ── the database, `wait` ms away each way ──
  let wait = 0;
  const open = new Set();
  const pipe = (a, b) => {
    const line = []; let timer = null;
    const send = () => { timer = null; while (line.length && line[0].at <= performance.now()) { const { data } = line.shift(); if (!b.destroyed) b.write(data); } if (line.length) timer = setTimeout(send, Math.max(1, line[0].at - performance.now())); };
    a.on("data", data => { line.push({ at: performance.now() + wait, data }); if (!timer) timer = setTimeout(send, wait); });
    a.on("close", () => setTimeout(() => b.destroy(), wait + 20)); a.on("error", () => {});
  };
  const far = net.createServer(a => { const b = net.connect(Number(url.port || 5432), url.hostname); for (const s of [a, b]) { s.setNoDelay(true); open.add(s); s.on("close", () => open.delete(s)); } pipe(a, b); pipe(b, a); });
  await new Promise(r => far.listen(0, r));
  const farUrl = new URL(url); farUrl.hostname = "localhost"; farUrl.port = String(far.address().port);
  // ── the server ──
  const port = await freePort(), base = `http://localhost:${port}`;
  const env = { ...process.env, DATABASE_URL: farUrl.href, PORT: String(port), STEWARD_PROCESS: "web", TEST_MODE: "1", DISABLE_BACKGROUND_TICKS: "1", DISABLE_RATE_LIMIT: "1",
    JWT_SECRET: process.env.JWT_SECRET || "local-test-secret", RESEND_API_KEY: "re_dummy_local", RESEND_BASE_URL: "http://localhost:9", STRIPE_SECRET_KEY: "sk_test_dummy", STRIPE_API_BASE: "http://localhost:9", SENTRY_DSN: "" };
  for (const k of ["DB_POOL_MAX", "WEB_RESERVED_CONNECTIONS", "CONNECTION_WAIT_MS", "REQUEST_STATEMENT_TIMEOUT_MS", "TEST_DB_LATENCY_MS"]) delete env[k];   // the defaults
  let log = "";
  const child = spawn(process.execPath, ["server.js"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], env });
  child.stdout.on("data", d => { log += d; }); child.stderr.on("data", d => { log += d; });

  const call = async (method, at, tok, body, where = base) => {
    const r = await fetch(where + at, { method, signal: AbortSignal.timeout(40000), headers: { "Content-Type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: body && JSON.stringify(body) }).catch(e => ({ status: e.name, json: async () => null }));
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const hash = bcrypt.hashSync(PW, 4);
  let made = 0;
  const org = async ({ people = 2, onboarded = 1 } = {}) => {
    const id = `org_${TAG}${++made}`;
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,'First Gift Test',$2,$3,'active','team','America/New_York')`, [id, id.replace(/_/g, "-"), onboarded]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Fay Admin','admin')`, [`u_${id}`, id, `${id}@race1.test`, hash]);
    for (let i = 0; i < people; i++) await q(`INSERT INTO donors (id,org_id,name,email,created_by,created_by_name) VALUES ($1,$2,$3,$4,'system:test','test')`, [`d_${id}_${i}`, id, `First Giver ${i}`, `${id}.${i}@race1.test`]);
    const l = await call("POST", "/auth/login", null, { email: `${id}@race1.test`, password: PW });
    if (!l.body || !l.body.token) throw new Error(`login ${id}: ${JSON.stringify(l)}`);
    return { id, tok: l.body.token };
  };
  const give = (o, i = 0, more = {}, where = base) => call("POST", `/donors/d_${o.id}_${i}/gifts`, o.tok,
    { amount: 20 + i, date: day, type: "cash", paymentMethod: "Check", askIfOnFile: true, idempotencyKey: `${o.id}-${i}`, ...more }, where);
  const books = async o => (await q(`SELECT (SELECT COUNT(*)::int FROM accounts WHERE org_id=$1) accounts, (SELECT COUNT(DISTINCT code)::int FROM accounts WHERE org_id=$1) codes,
      (SELECT COUNT(*)::int FROM accounts WHERE org_id=$1 AND code='4010') gifts_account,
      (SELECT COUNT(*)::int FROM fin_funds WHERE org_id=$1 AND restricted IS NOT TRUE AND retired_at IS NULL) funds,
      (SELECT COUNT(*)::int FROM gifts WHERE org_id=$1) gifts, (SELECT COUNT(*)::int FROM gifts g JOIN fin_funds f ON f.id=g.fund_id AND f.org_id=g.org_id WHERE g.org_id=$1) in_a_fund,
      (SELECT COUNT(*)::int FROM fin_transactions t JOIN gifts g ON g.id=t.gift_id JOIN accounts a ON a.id=t.account_id AND a.code='4010' WHERE t.org_id=$1) lines`, [o.id]))[0];
  const oneChart = b => b.accounts === 26 && b.codes === 26 && b.funds === 1;
  const whole = (b, n) => b.gifts === n && b.in_a_fund === n && b.lines === n;
  const heals = () => (log.match(/\[ledger\] CRITICAL/g) || []).length;
  const said = rs => rs.reduce((a, r) => ({ ...a, [r.status]: (a[r.status] || 0) + 1 }), {});

  // Run fn while nobody can write to `table` (reads go on), let go, then wait for what fn handed back.
  const whileLocked = async (table, fn) => {
    const c = new Client({ connectionString: url.href, ssl: false });
    await c.connect();
    let then;
    try { await c.query("BEGIN"); await c.query(`LOCK TABLE ${table} IN SHARE MODE`); then = await fn(); } finally { await c.query("COMMIT"); await c.end(); }
    return then();
  };

  try {
    for (let i = 0; ; i++) {
      if ((await fetch(`${base}/ready`).catch(() => null))?.status === 200) break;
      if (child.exitCode !== null || i > 480) throw new Error(`the server did not start: ${log.slice(-1500)}`);
      await sleep(250);
    }

    // a
    const cold = [], warm = [];
    for (let i = 0; i < 10; i++) { cold.push(await org()); const w = await org(); warm.push(w); await call("POST", "/onboarding/complete", w.tok, {}); }
    wait = 8.5;
    const before = heals(), all = [...cold, ...warm];
    const rs = await Promise.all(all.flatMap(o => [give(o, 0), give(o, 1)]));
    const after = await Promise.all(all.map(books));
    ok("§5a ten organizations' first gifts and ten others' in the same instant: all forty are answered saved", rs.every(r => r.status === 201), said(rs));
    ok("§5a each gift is there once, in a fund, with its one line in the books", after.every(b => whole(b, 2)), after.filter(b => !whole(b, 2)));
    ok("§5a each organization has the 26 accounts once and one General Operating", after.every(oneChart), after.filter(b => !oneChart(b)));
    ok("§5a the alarm counts once for each chart built, not for each gift that waited", heals() - before === 10, heals() - before);
    ok("§5a and /health says the same number", ((await call("GET", "/health")).body?.ledger || {}).chartSelfHeals === heals(), { health: (await call("GET", "/health")).body?.ledger, log: heals() });

    if (rs.some(r => !Number(r.status))) return;   // a gift never answered: the server is jammed for good, and what follows would only wait too

    // b: nobody can write an account until every press has come as far as it can
    const fresh = []; for (let i = 0; i < 4; i++) fresh.push(await org({ people: 0, onboarded: 0 }));
    const twice = await whileLocked("accounts", async () => {
      const presses = Promise.all(fresh.flatMap(o => [call("POST", "/onboarding/complete", o.tok, {}), call("POST", "/onboarding/complete", o.tok, {}, BASE)]));
      await sleep(1500);
      return () => presses;
    });
    const charts = await Promise.all(fresh.map(books));
    ok("§5b onboarding finished twice at once, on two servers: every press is answered, one chart each", twice.every(r => r.status === 200) && charts.every(oneChart), { s: said(twice), wrong: charts.filter(b => !oneChart(b)) });

    // c
    const s = await org({ people: 1, onboarded: 0 });
    let loading = true;
    const load = call("POST", "/org/load-sample-data", s.tok, {}).finally(() => { loading = false; });
    await until(async () => !loading || (await q("SELECT 1 FROM board_members WHERE org_id=$1 LIMIT 1", [s.id])).length > 0, 30000);
    const typed = await give(s), loaded = await load, sb = await books(s);
    const line = await q("SELECT COUNT(*)::int n FROM fin_transactions t JOIN gifts g ON g.id=t.gift_id WHERE g.org_id=$1 AND g.idempotency_key=$2", [s.id, `${s.id}-0`]);
    ok("§5c sample data loaded while a gift is typed: both are saved, one chart, the gift has its line", loaded.status === 200 && loaded.body.onboarded === true && typed.status === 201 && sb.accounts === 26 && sb.codes === 26 && line[0].n === 1, { loaded, typed: typed.status, sb, line });

    // d
    const own = await org({ people: 5 }), retired = await org({ people: 5 });
    await q("INSERT INTO accounts (id,org_id,code,name,type,subtype) VALUES ($1,$2,'1000','Our bank','asset','current')", [`acc_${own.id}`, own.id]);
    await q("INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ($1,$2,'Scholarships',true)", [`ff_${own.id}`, own.id]);
    await q("INSERT INTO fin_funds (id,org_id,name,restricted,retired_at) VALUES ($1,$2,'Old general',false,NOW())", [`ff_${retired.id}`, retired.id]);
    const five = await Promise.all([own, retired].flatMap(o => [0, 1, 2, 3, 4].map(i => give(o, i))));
    const ob = await books(own), rb = await books(retired);
    ok("§5d an organization with its own accounts and no fund: only what is missing is added, once, and every gift is whole", ob.accounts === 2 && ob.gifts_account === 1 && ob.funds === 1 && whole(ob, 5), { s: said(five), ob });
    ok("§5d one whose only unrestricted fund is retired: its gifts go to a fund in use", oneChart(rb) && whole(rb, 5), rb);

    // e: the posting is stopped with its chart built and nothing committed (its last insert waits for this table)
    const p = await org({ people: 2 });
    await q("INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,created_by,created_by_name) VALUES ($1,$2,$3,75,$4,'cash','Check','system:test','test')", [`g_${p.id}`, p.id, `d_${p.id}_1`, day]);
    let post, gift, early;
    await whileLocked("ledger_post_batches", async () => {
      post = call("POST", "/finance/ledger-post", p.tok, { all: { rows: 1, cents: 7500 } });
      const stopped = await until(async () => (await q("SELECT COUNT(*)::int n FROM pg_locks WHERE relation='ledger_post_batches'::regclass AND NOT granted"))[0].n > 0, 10000);
      let done = false;
      gift = give(p).finally(() => { done = true; });
      await sleep(1500);
      early = { stopped, done };
      return () => null;
    });
    const posted = await post, g = await gift, pb = await books(p);
    ok("§5e gifts being posted build the chart inside their transaction; a gift typed meanwhile waits for it: one chart, both whole",
      early.stopped && !early.done && posted.status === 201 && g.status === 201 && oneChart(pb) && whole({ ...pb, in_a_fund: 2 }, 2), { early, posted, g: g.status, pb });

    // e, a whole file: stopped with its gifts written and nothing committed. The chart was there before its transaction began
    const w = await org({ people: 1 });
    let file, during;
    await whileLocked("imports", async () => {
      file = call("POST", "/sheet-import/commit", w.tok, { fileName: "first.csv", answers: {}, useModel: false,
        sheets: [{ name: "Sheet1", grid: [["Name", "Email", "Amount", "Date"], ["Wren Fileson", "wren@race1.test", "120", "2024-03-05"], ["Ola Fileson", "ola@race1.test", "80", "2024-04-06"]] }] });
      const stopped = await until(async () => (await q("SELECT COUNT(*)::int n FROM pg_locks WHERE relation='imports'::regclass AND NOT granted"))[0].n > 0, 20000);
      during = { stopped, ...await books(w) };   // what everybody else sees while the file is still being written
      return () => null;
    });
    const filed = await file, wb = await books(w);
    ok("§5e while a whole file is being imported into an organization with no chart, everybody else already sees its 26 accounts and no fund the file didn't name; at the end there is one chart and one fund",
      during.stopped && during.gifts === 0 && during.accounts === 26 && during.codes === 26 && during.funds === 0 && filed.status === 201 && oneChart(wb) && wb.gifts === 2 && wb.in_a_fund === 2, { during, filed: filed.status === 201 || filed, wb });

    // f
    const f = await org({ people: 1 }), kept = new Client({ connectionString: url.href, ssl: false });
    await kept.connect();
    let refused, none;
    try {
      await kept.query("SELECT pg_advisory_lock(hashtext($1))", [`orgledger:${f.id}`]);
      refused = await Promise.race([give(f), sleep(25000).then(() => ({ status: "still waiting", body: {} }))]);
      none = await books(f);
    } finally { await kept.end(); }
    const again = await give(f), fb = await books(f);
    ok("§5f while somebody keeps the chart's lock, a gift is told Steward is busy and nothing is saved; Save again saves it whole",
      refused.status === 503 && refused.body.sentence === "Steward is busy, try again." && none.gifts === 0 && again.status === 201 && oneChart(fb) && whole(fb, 1), { refused, none, again: again.status, fb });
  } finally {
    child.kill("SIGKILL");
    for (const s of open) s.destroy();
    await new Promise(r => far.close(r));
    const ids = (await q("SELECT id FROM orgs WHERE id LIKE $1", [`org\\_${TAG}%`])).map(r => r.id);
    const tables = (await q(`SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.table_name);
    for (let pass = 0; ids.length && pass < 6; pass++) {
      for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id = ANY($1)`, [ids]).catch(() => {});
      if (await q("DELETE FROM orgs WHERE id = ANY($1)", [ids]).then(() => true).catch(() => false)) break;
    }
  }
};
