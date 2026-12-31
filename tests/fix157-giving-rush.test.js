// battery: solo — thirty payments at once on a server of its own; another suite's load beside it would be measured too.
// FIX-157 · WHEN MANY PEOPLE GIVE ONLINE AT ONCE, STEWARD SAVES EVERY GIFT, AND A PAYMENT IT COULDN'T SAVE IS ASKED FOR AGAIN.
//
// Its own server on the default ten connections, and its own database. Stripe and the email service are stand-ins here,
// and both are slow. Receipts, their email and the gift alert are ON, as a customer has them. The server's clock is 1 January.
//   §1 thirty people give at once to three organizations: 30 gifts, people, ledger lines and receipts, one email each;
//      another organization's page opens meanwhile, a forged message is refused at once, no lock is left, the next gift is saved
//   §2 twenty people give the same $25 to one organization: 20 gifts, 20 people
//   §3 twelve members renew online at once: every membership is renewed (it takes a lock inside a lock)
//      Eight new members join at once, with a welcome journey on, and Stripe hangs up: every one joins and is welcomed
//   §4 Stripe hangs up on messages that are waiting: they are saved, and told again they are duplicates. The same with
//      declined cards among them, which keep two connections each
//   §5 a payment that couldn't be saved answers 500 and, told three times at once, is one gift; one that failed after
//      the save answers 500, then "duplicate"
//   §6 Stripe can't say whose monthly charge it is: 500, then saved. Stripe says there is nobody: 200, as before
//   §7 a gift paid on 31 December and told on 1 January keeps its day, in the organization's own time zone
//   §8 Stripe never answers for some gifts: everybody else's are saved, and so are theirs
//   §8 the email service never answers, with tickets, monthly gifts won back and failed cards first, and Stripe never
//      answers for a card that was changed: other people's gifts are saved, and every email goes once it is back
//   §10 no message kept more connections than the places it took, on any path above (tests/lib/keptConnections.js)
//   §9 the two lines' sizes come from the pool, and a handler that throws gives its place back
//
// Proven able to fail: docs/history/FIX-157.md says which check goes red for each part taken out.
const { spawn } = require("child_process");
const path = require("path");
const net = require("net");
const http = require("http");
const bcrypt = require("bcryptjs");
const { Pool } = require("pg");
const stripeLib = require("stripe")("sk_test_dummy");
const { ok, summary, q: admin, closeDb } = require("./helpers");

const ROOT = path.join(__dirname, "..");
const DB = `steward_f157_${Math.random().toString(36).slice(2, 8)}`;
const URL_ = (process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest").replace(/\/[^/?]+(\?|$)/, `/${DB}$1`);
const SECRET = "whsec_fix157", PW = "loadtest1234";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });

// The server's clock: noon in New York on the next 1 January.
// (performance's clock is the machine's own: a battery's pinned Date doesn't move it.)
const real = () => performance.timeOrigin + performance.now();
const REAL = real(), YEAR = new Date(REAL).getUTCFullYear();
const JAN1 = Date.UTC(YEAR + 1, 0, 1, 17), OFFSET = Math.round(JAN1 - REAL);
const now = () => Math.floor((real() + OFFSET) / 1000);
const DEC31 = `${YEAR}-12-31`, NEWYEAR = `${YEAR + 1}-01-01`;

let db, child, base, log = "";
function openDb() {
  const p = new Pool({ connectionString: URL_, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false }, max: 4 });
  p.on("error", () => {});   // the database goes at the end, with whatever is still open
  return p;
}
const q = async (sql, params) => (await db.query(sql, params)).rows;
const one = async (sql, params) => (await q(sql, params))[0];

// ── the stand-ins ──
const stripeSays = { down: false, hang: new Set(), asked: new Set() }, mail = [], open = new Set(), unanswered = [];
let mailDown = false;
let mailMs = 1500;
const answer = (res, code, body) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
const stripeStub = http.createServer(async (req, res) => {
  const [, kind, id] = req.url.match(/^\/v1\/(\w+)\/([^/?]+)/) || [];
  stripeSays.asked.add(id);
  if (stripeSays.hang.has(id)) return;   // it never answers
  await sleep(300);
  if (stripeSays.down) return answer(res, 500, { error: { type: "api_error", message: "down" } });
  if (kind === "charges") return answer(res, 200, { id, object: "charge", payment_method_details: { type: "card" }, balance_transaction: { id: "txn", object: "balance_transaction", fee: 103 } });
  if (kind === "setup_intents") return answer(res, 200, { id, object: "setup_intent", payment_method: "pm_new", metadata: { subscription_id: `sub_${id}`, org_id: id.split("-")[1] } });
  if (kind === "customers" && !id.startsWith("cus_gone")) return answer(res, 200, { id, object: "customer", email: `${id}@rush.test`, name: `Monthly ${id}` });
  answer(res, 404, { error: { type: "invalid_request_error", code: "resource_missing", message: "No such object" } });
});
const mailSink = http.createServer((req, res) => {
  let b = ""; req.on("data", c => { b += c; });
  req.on("end", async () => { await (mailDown ? new Promise(back => unanswered.push(back)) : sleep(mailMs)); try { mail.push(JSON.parse(b)); } catch { /* not a send */ } answer(res, 200, { id: `em_${mail.length}` }); });
});
for (const s of [stripeStub, mailSink]) s.on("connection", c => { open.add(c); c.on("close", () => open.delete(c)); });

async function boot() {
  // The stand-ins take their ports and keep them before the server's is picked: three picked first and used later were the same
  // twice about once in 2,000 runs, and then the mail stand-in answered /ready for a server that never started.
  for (const s of [stripeStub, mailSink]) await new Promise(r => s.listen(0, r));
  const [stripePort, mailPort] = [stripeStub, mailSink].map(s => s.address().port), port = await freePort();
  const env = { ...process.env, DATABASE_URL: URL_, PORT: String(port), STEWARD_PROCESS: "web", TEST_MODE: "1", DISABLE_BACKGROUND_TICKS: "1",
    DISABLE_RATE_LIMIT: "1", TEST_DB_LATENCY_MS: "17", JWT_SECRET: process.env.JWT_SECRET || "local-test-secret",
    RESEND_API_KEY: "re_dummy_local", RESEND_BASE_URL: `http://localhost:${mailPort}`, DEMO_SMTP_FROM: "noreply@stewardapp.dev",
    STRIPE_SECRET_KEY: "sk_test_dummy", STRIPE_WEBHOOK_SECRET: SECRET, STRIPE_API_BASE: `http://localhost:${stripePort}`, SENTRY_DSN: "",
    STEWARD_TEST_OFFSET_MS: String(OFFSET), NODE_OPTIONS: `-r ${path.join(__dirname, "clock.js")} -r ${path.join(__dirname, "lib/keptConnections.js")}` };
  for (const k of ["DB_POOL_MAX", "WEB_RESERVED_CONNECTIONS", "CONNECTION_WAIT_MS", "REQUEST_STATEMENT_TIMEOUT_MS", "STEWARD_TEST_NOW"]) delete env[k];   // the defaults
  child = spawn(process.execPath, ["server.js"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], env });
  child.stdout.on("data", d => { log += d; }); child.stderr.on("data", d => { log += d; });
  base = `http://localhost:${port}`;
  for (let i = 0; i < 720; i++) {
    if ((await fetch(`${base}/ready`).catch(() => null))?.status === 200) return;
    if (child.exitCode !== null) break;
    await sleep(250);
  }
  throw new Error(`the server did not start: ${log.slice(-1500)}`);
}

let made = 0;
async function org(tz = "America/New_York") {
  const id = `org_f157_${++made}`;
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,stripe_account_id,receipts_enabled,legal_name,ein,receipt_address,emails_enabled,onboarded_at)
           VALUES ($1,'Rush Test',$2,1,'active','team',$3,NOW(),$4,true,'Rush Test','84-2917365','1 Main St, Town, NY 10001',true,NOW())`, [id, id.replace(/_/g, "-"), tz, `acct_${id}`]);
  await q("INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ($1,$2,'General',false)", [`ff_${id}`, id]);
  await q("INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Rae Dunn','admin')", [`u_${id}`, id, `${id}@staff.rush.test`, bcrypt.hashSync(PW, 4)]);
  await q("INSERT INTO org_mail_types (org_id,type_key,is_on,audience,set_at,created_by) SELECT $1,k,true,'everyone',NOW(),'system:test' FROM unnest($2::text[]) k",
    [id, require("../server/mail/mailTypes").TYPES.map(t => t.key)]);
  await q(`INSERT INTO workflows (id,org_id,recipe_key,name,trigger,conditions,actions,config,enabled)
           VALUES ($1,$2,'gift_notify','Gift received','gift_received','[]','[{"type":"notify_gift"}]','{}',true)`, [`wf_${id}`, id]);
  return id;
}
let paid = 0;
function payment(orgId, { email, cents = 2500, customer, charge, created, metadata = {}, id = `pi_f157_${++paid}` } = {}) {
  const to = email === undefined ? `${id}@rush.test` : email;
  return { id, email: to, orgId, event: { id: `evt_${id}`, object: "event", type: "payment_intent.succeeded", account: `acct_${orgId}`, created: created || now(),
    data: { object: { id, object: "payment_intent", amount_received: cents, latest_charge: charge || `ch_${id}`, ...(to ? { receipt_email: to } : {}), ...(customer ? { customer } : {}),
      metadata: to ? { donor_name: `Giver ${id}`, ...metadata } : metadata } } } };
}
async function tell(p, { secret = SECRET, signal } = {}) {
  const payload = JSON.stringify(p.event || p), t0 = performance.now();
  const r = await fetch(`${base}/stripe/webhook`, { method: "POST", body: payload, signal,
    headers: { "Content-Type": "application/json", "stripe-signature": stripeLib.webhooks.generateTestHeaderString({ payload, secret, timestamp: now() }) } });
  return { status: r.status, body: await r.text(), ms: Math.round(performance.now() - t0) };
}
// What is on file for these payments.
async function look(ps) {
  const orgs = [...new Set(ps.map(p => p.orgId))], ids = ps.map(p => p.id), emails = ps.map(p => p.email).filter(Boolean);
  const r = await one(`WITH g AS (SELECT * FROM gifts WHERE org_id = ANY($1) AND stripe_payment_id = ANY($2))
    SELECT (SELECT COUNT(*)::int FROM g) gifts, (SELECT COUNT(DISTINCT stripe_payment_id)::int FROM g) payments,
      (SELECT COUNT(*)::int FROM donors d WHERE d.org_id = ANY($1) AND d.email = ANY($3)) people,
      (SELECT COUNT(*)::int FROM fin_transactions f WHERE f.gift_id IN (SELECT id FROM g)) ledger,
      (SELECT COUNT(*)::int FROM receipts r WHERE r.voided_at IS NULL AND r.gift_id IN (SELECT id FROM g)) receipts,
      (SELECT COUNT(*)::int FROM receipts r WHERE r.sent_at IS NOT NULL AND r.gift_id IN (SELECT id FROM g)) emailed,
      (SELECT COUNT(*)::int FROM workflow_runs w WHERE w.entity_id IN (SELECT id FROM g)) alerts`, [orgs, ids, emails]);
  const sent = emails.map(e => mail.filter(m => [].concat(m.to).includes(e)).length);
  return { ...r, mailed: sent.filter(n => n > 0).length, mostMail: Math.max(0, ...sent) };
}
// Until `want` is on file for these payments, or nothing has moved for 20 s.
async function settled(ps, want) {
  let last = "", since = performance.now();
  for (;;) {
    const got = await look(ps), seen = JSON.stringify(got);
    if (Object.entries(want).every(([k, v]) => got[k] === v)) { await sleep(300); return look(ps); }
    if (seen !== last) { last = seen; since = performance.now(); }
    if (performance.now() - since > 20000) return got;
    await sleep(200);
  }
}
const whole = n => ({ gifts: n, payments: n, people: n, ledger: n, receipts: n, emailed: n, alerts: n, mailed: n, mostMail: 1 });
const same = (got, want) => Object.entries(want).every(([k, v]) => got[k] === v);
const statuses = rs => rs.reduce((a, r) => ({ ...a, [r.status]: (a[r.status] || 0) + 1 }), {});
// Locks still held once the work is over. A lock that never goes is the jam.
async function locksLeft() {
  let n = 0;
  for (let i = 0; i < 50; i++) {
    n = (await one("SELECT COUNT(*)::int n FROM pg_locks WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database())")).n;
    if (!n) return 0;
    await sleep(200);
  }
  return n;
}
const failing = async (table, when, cond, fn) => {
  await q(`CREATE FUNCTION f157_no() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'made to fail for fix157'; END $$`);
  await q(`CREATE TRIGGER f157_no BEFORE ${when} ON ${table} FOR EACH ROW WHEN (${cond}) EXECUTE FUNCTION f157_no()`);
  try { return await fn(); } finally { await q(`DROP TRIGGER f157_no ON ${table}`); await q("DROP FUNCTION f157_no()"); }
};
const dated = async p => one(`SELECT g.date::text gift, f.date::text ledger, r.snapshot->>'giftDateRaw' receipt FROM gifts g
  LEFT JOIN fin_transactions f ON f.gift_id=g.id LEFT JOIN receipts r ON r.gift_id=g.id WHERE g.org_id=$1 AND g.stripe_payment_id=$2`, [p.orgId, p.id]);

async function rush() {
  const orgs = [await org(), await org(), await org()], other = await org();
  const token = (await (await fetch(`${base}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: `${other}@staff.rush.test`, password: PW }) })).json()).token;
  const ps = Array.from({ length: 30 }, (_, i) => payment(orgs[i % 3], { cents: 2500 + i * 100 }));
  let answered = 0;
  const all = Promise.all(ps.map(p => tell(p).finally(() => { answered++; })));
  await sleep(400);
  const forged = await tell(payment(orgs[0]), { secret: "whsec_a_stranger" }), forgedAt = answered;
  const page = await fetch(`${base}/donors?limit=25`, { headers: { Authorization: `Bearer ${token}` } }), pageAt = answered;
  const rs = await all, got = await settled(ps, whole(30));
  ok("§1 thirty at once: 30 gifts, people, ledger lines, receipts and gift alerts, and one email each", same(got, whole(30)), { got, answers: statuses(rs) });
  ok("§1 every one was answered 200", rs.every(r => r.status === 200), statuses(rs));
  ok("§1 another organization's page opened while they waited", page.status === 200 && pageAt < 30, { status: page.status, pageAt });
  ok("§1 a forged message was refused without joining the line", forged.status === 400 && forgedAt < 30, { status: forged.status, forgedAt });
  ok("§1 no lock is left held", (await locksLeft()) === 0);
  const next = payment(orgs[0]); const r = await tell(next);
  ok("§1 one more gift afterwards is saved, with its receipt", r.status === 200 && same(await settled([next], whole(1)), whole(1)), r);
}
async function sameAmount() {
  const o = await org(), ps = Array.from({ length: 20 }, () => payment(o));
  const rs = await Promise.all(ps.map(p => tell(p)));
  const got = await settled(ps, whole(20));
  ok("§2 twenty people giving the same $25 to one organization: 20 gifts, 20 people, 20 receipts", same(got, whole(20)), { got, answers: statuses(rs) });
}
async function members() {
  const o = await org();
  await q("INSERT INTO membership_levels (id,org_id,name,price,fmv,term) VALUES ($1,$2,'Friend',50,0,'12_months')", [`ml_${o}`, o]);
  const ps = Array.from({ length: 12 }, () => payment(o, { cents: 5000, metadata: { membership_level_id: `ml_${o}` } }));
  await q(`INSERT INTO donors (id,org_id,name,email,created_by,created_by_name) SELECT 'd_'||e,$1,'Member '||e,e,'system:test','t' FROM unnest($2::text[]) e`, [o, ps.map(p => p.email)]);
  await q(`INSERT INTO memberships (id,org_id,donor_id,level_id,joined_on,starts_on,expires_on,status,created_by,created_by_name)
           SELECT 'mb_'||e,$1,'d_'||e,$3,$4,$4,$5,'active','system:test','t' FROM unnest($2::text[]) e`, [o, ps.map(p => p.email), `ml_${o}`, `${YEAR}-01-15`, `${YEAR + 1}-01-14`]);
  const rs = await Promise.all(ps.map(p => tell(p)));
  const got = await settled(ps, whole(12));
  const m = await one(`SELECT COUNT(*) FILTER (WHERE status='renewed')::int old, COUNT(*) FILTER (WHERE status='active' AND gift_id IS NOT NULL)::int renewed FROM memberships WHERE org_id=$1`, [o]);
  ok("§3 twelve members renewing at once: 12 gifts, and every membership renewed", same(got, whole(12)) && m.old === 12 && m.renewed === 12, { got, m, answers: statuses(rs) });
  ok("§3 no lock is left held", (await locksLeft()) === 0);
}
async function joining() {
  const o = await org(), other = await org(), stop = new AbortController();
  await q("INSERT INTO membership_levels (id,org_id,name,price,fmv,term) VALUES ($1,$2,'Friend',50,0,'12_months')", [`ml_${o}`, o]);
  for (const k of ["became_member", "membership_payment"]) await q(`INSERT INTO cultivation_templates (id,org_id,name,steps,trigger_key,journey_enabled,ever_enabled)
    VALUES ($1,$2,'Welcome','[{"type":"thank","label":"Welcome them","offsetDays":0},{"type":"thank","label":"Call","offsetDays":9}]',$3,true,true)`, [`ct_${o}_${k}`, o, k]);
  const ps = Array.from({ length: 8 }, () => payment(o, { cents: 5000, metadata: { membership_level_id: `ml_${o}` } }));
  const rs = Promise.allSettled(ps.map(p => tell(p, { signal: stop.signal })));
  await sleep(700); stop.abort(); await rs;
  const got = await settled(ps, whole(8)), count = async t => (await one(`SELECT COUNT(DISTINCT donor_id)::int n FROM ${t} WHERE org_id=$1`, [o])).n;
  for (let i = 0; i < 50 && await count("cultivation_plans") < 8; i++) await sleep(200);
  const n = { members: await count("memberships"), welcomed: await count("cultivation_plans") };
  ok("§3 eight people join at once with a welcome journey on, and Stripe hung up: 8 gifts, 8 members, 8 welcomed", same(got, whole(8)) && n.members === 8 && n.welcomed === 8, { got, n });
  const next = payment(other), r = await tell(next, { signal: AbortSignal.timeout(12000) }).catch(e => ({ status: e.name }));
  ok("§3 the next gift, for somebody else, is saved", r.status === 200 && (await look([next])).gifts === 1, r);
  ok("§3 no lock is left held", (await locksLeft()) === 0);
}
async function hungUp() {
  const o = await org(), ps = Array.from({ length: 16 }, (_, i) => payment(o, { cents: 3000 + i * 100 })), stop = new AbortController();
  const rs = Promise.allSettled(ps.map((p, i) => tell(p, { signal: i % 4 ? stop.signal : undefined })));
  await sleep(700); stop.abort(); await rs;
  const got = await settled(ps, whole(16));
  ok("§4 Stripe hung up on 12 of 16: all 16 are saved, with their receipts", same(got, whole(16)), got);
  const again = await Promise.all(ps.map(p => tell(p)));
  ok("§4 told again, each is a duplicate and nothing is added", again.every(r => r.status === 200 && /"duplicate":true/.test(r.body)) && same(await look(ps), whole(16)), again.find(r => !/duplicate/.test(r.body)));
}
async function declined() {
  const o = await org(), stop = new AbortController();
  const no = Array.from({ length: 12 }, () => { const p = payment(o); Object.assign(p.event, { type: "payment_intent.payment_failed" });
    Object.assign(p.event.data.object, { amount: 2500, last_payment_error: { code: "card_declined" } }); Object.assign(p.event.data.object.metadata, { org_id: o, donor_email: p.email }); return p; });
  const yes = Array.from({ length: 6 }, (_, i) => payment(o, { cents: 6000 + i * 100 }));
  const rs = Promise.allSettled([...no, ...yes].map(p => tell(p, { signal: stop.signal })));
  await sleep(700); stop.abort(); await rs;
  const got = await settled(yes, whole(6));
  const n = (await one("SELECT COUNT(*)::int n FROM gift_starts WHERE org_id=$1 AND declined_at IS NOT NULL", [o])).n;
  ok("§4 twelve declined cards and six gifts at once, and Stripe hung up on all of them: 12 declines and 6 gifts on file", n === 12 && same(got, whole(6)), { n, got });
  ok("§4 no lock is left held", (await locksLeft()) === 0);
}
async function toldAgain() {
  const o = await org(), early = payment(o), late = payment(o, { cents: 4100 });
  let r = await failing("gifts", "INSERT", `NEW.stripe_payment_id = '${early.id}'`, () => tell(early));
  ok("§5 a payment that couldn't be saved answers 500, and says nothing about why", r.status === 500 && !/fail|fix157|busy/i.test(r.body), r);
  const three = await Promise.all([tell(early), tell(early), tell(early)]);
  ok("§5 told three times at once, it is one gift, one person, one receipt and one email", three.every(x => x.status === 200) && same(await settled([early], whole(1)), whole(1)), { three, got: await look([early]) });
  // The stage update is the first write after recordGift: the gift is on file, the rest is not.
  r = await failing("donors", "UPDATE", `NEW.email = '${late.email}' AND NEW.gift_count > 0 AND OLD.gift_count = NEW.gift_count`, () => tell(late));
  const kept = (await look([late])).gifts, dup = await tell(late), got = await look([late]);
  ok("§5 one that failed after the save answers 500, then duplicate, and is still one gift", r.status === 500 && kept === 1 && dup.status === 200 && /"duplicate":true/.test(dup.body) && got.gifts === 1 && got.people === 1 && got.ledger === 1, { r, kept, dup, got });
}
async function whoseCharge() {
  const o = await org();
  const p = payment(o, { email: null, customer: "cus_monthly", created: Date.UTC(YEAR + 1, 0, 1, 4, 50) / 1000 }); p.email = "cus_monthly@rush.test";
  stripeSays.down = true;
  const r = await tell(p); stripeSays.down = false;
  ok("§6 Stripe can't say whose monthly charge it is: 500, and nothing is written", r.status === 500 && (await look([p])).gifts === 0, r);
  const r2 = await tell(p);
  ok("§6 once it can, the charge is saved on that person", r2.status === 200 && same(await settled([p], whole(1)), whole(1)), r2);
  ok("§6 and it keeps the day it was paid", (await dated(p)).gift === DEC31, await dated(p));
  const slow = payment(o, { email: null, customer: "cus_slow" }); slow.email = "cus_slow@rush.test";
  stripeSays.hang.add("cus_slow");
  const r3 = await tell(slow); stripeSays.hang.delete("cus_slow");
  ok("§6 Stripe never answers whose it is: 500 after about ten seconds", r3.status === 500 && r3.ms > 8000 && r3.ms < 20000, r3);
  const gone = payment(o, { email: null, customer: "cus_gone" }), r4 = await tell(gone);
  ok("§6 Stripe says there is nobody: 200, as before", r4.status === 200 && (await look([gone])).gifts === 0, r4);
}
async function newYear() {
  const ny = await org(), la = await org("America/Los_Angeles");
  // 11:50 PM in New York, and 11:50 PM in Los Angeles (2:50 AM on 1 January in New York).
  const late = Date.UTC(YEAR + 1, 0, 1, 4, 50) / 1000, later = Date.UTC(YEAR + 1, 0, 1, 7, 50) / 1000;
  const cases = [["New York, paid 11:50 PM on 31 December", payment(ny, { created: late }), DEC31], ["Los Angeles, paid 11:50 PM on 31 December", payment(la, { created: later }), DEC31],
    ["New York, paid ten minutes to three on 1 January", payment(ny, { created: later, cents: 7700 }), NEWYEAR]];
  for (const [what, p, day] of cases) {
    await tell(p); await settled([p], whole(1));
    const d = await dated(p);
    ok(`§7 ${what}, told on 1 January: the gift, its ledger line and its receipt say ${day}`, d.gift === day && d.ledger === day && String(d.receipt).slice(0, 10) === day, d);
  }
  const noTime = payment(ny, { cents: 8800 }); delete noTime.event.created;
  await tell(noTime);
  ok("§7 a message with no time on it is dated today, as before", (await dated(noTime)).gift === NEWYEAR, await dated(noTime));
  // "Same gift?" asks about the day it was paid too: a check typed on 31 December, 45 days from nothing.
  await q("INSERT INTO donors (id,org_id,name,email,created_by,created_by_name) VALUES ('d_f157_q',$1,'Quinn Ask','quinn@rush.test','system:test','t')", [ny]);
  await q("INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,created_by) VALUES ('g_f157_q',$1,'d_f157_q',61,$2,'cash','Card','u_x')", [ny, DEC31]);
  await tell(payment(ny, { email: "quinn@rush.test", cents: 6100, created: late }));
  const asked = await one("SELECT occurred_at::text d FROM gift_duplicate_questions WHERE org_id=$1", [ny]);
  ok("§7 a Same gift? question shows the day it was paid", !!asked && asked.d.slice(0, 10) === DEC31, asked);
}
async function neverAnswers() {
  const o = await org(), other = await org();
  const stuck = Array.from({ length: 4 }, (_, i) => payment(o, { cents: 5100 + i * 100 })), rest = Array.from({ length: 4 }, (_, i) => payment(other, { cents: 9100 + i * 100 }));
  for (const p of stuck) stripeSays.hang.add(`ch_${p.id}`);
  const held = Promise.all(stuck.map(p => tell(p)));
  for (let i = 0; i < 100 && !stuck.every(p => stripeSays.asked.has(`ch_${p.id}`)); i++) await sleep(50);
  const rs = await Promise.all(rest.map(p => tell(p))), got = await settled(rest, whole(4));
  ok("§8 Stripe never answers for four gifts: the next four, for somebody else, are saved", same(got, whole(4)) && rs.every(r => r.status === 200 && r.ms < 25000), { got, rs });
  await held;
  ok("§8 and those four are saved too, their fee not known", same(await settled(stuck, whole(4)), whole(4)) && (await one("SELECT COUNT(*)::int n FROM gifts WHERE org_id=$1 AND processor_fee_source IS NULL", [o])).n === 4);
}
async function mailNeverAnswers() {
  const o = await org(), other = await org();
  await q("INSERT INTO events (id,org_id,name,event_type,date,status,public_slug,created_by,created_by_name) VALUES ($1,$2,'Shore Run','other',$3,'upcoming',$1,'system:test','t')", [`ev_${o}`, o, `${YEAR + 1}-02-01`]);
  await q("INSERT INTO event_levels (id,org_id,event_id,kind,name,price,fmv,position,created_by,created_by_name) VALUES ($1,$2,$3,'ticket','Adult entry',40,10,0,'system:test','t')", [`el_${o}`, o, `ev_${o}`]);
  await q(`INSERT INTO workflows (id,org_id,recipe_key,name,trigger,conditions,actions,config,enabled) VALUES ($1,$2,'failed_recurring_recovery','Card failed','recurring_failed','[]','[{"type":"notify_owner","title":"Call {donor}"}]','{}',true)`, [`wr_${o}`, o]);
  await q("UPDATE users SET notify_task_assignments=true WHERE org_id=$1", [o]); await q("UPDATE orgs SET staff_mail_enabled=true WHERE id=$1", [o]);
  const plan = async (sub, status) => { const d = `d_${sub}`, email = `${sub}@rush.test`;
    await q("INSERT INTO donors (id,org_id,name,email,created_by,created_by_name) VALUES ($1,$2,'Monthly Giver',$3,'system:test','t')", [d, o, email]);
    await q(`INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,stripe_customer_id,amount,interval,status,failure_count) VALUES ($1,$2,$3,$4,'cus_m',25,'month',$5,1)`, [`rs_${sub}`, o, d, sub, status]);
    return email; };
  const said = (type, object) => ({ event: { id: `evt_${object.id}_${type}`, object: "event", type, account: `acct_${o}`, created: now(), data: { object } } });
  const five = [1, 2, 3, 4, 5], wonBack = [];
  for (const i of five) { wonBack.push(await plan(`sub_back${i}`, "past_due")); wonBack.push(await plan(`sub_upd${i}`, "past_due")); await plan(`sub_bad${i}`, "active"); await plan(`sub_si-${o}-${i}`, "past_due"); stripeSays.hang.add(`sub_si-${o}-${i}`); }
  const tickets = five.map(() => payment(o, { cents: 4000, metadata: { event_level_id: `el_${o}`, event_qty: "1" } })), rest = Array.from({ length: 5 }, (_, i) => payment(other, { cents: 9300 + i * 100 }));
  const before = [[...tickets], five.map(i => said("invoice.payment_succeeded", { id: `in_back${i}`, object: "invoice", subscription: `sub_back${i}`, amount_paid: 2500, lines: { data: [] } })),
    five.map(i => said("customer.subscription.updated", { id: `sub_upd${i}`, object: "subscription", status: "active", items: { data: [] } })),
    five.map(i => said("invoice.payment_failed", { id: `in_bad${i}`, object: "invoice", subscription: `sub_bad${i}`, amount_due: 2500, metadata: {}, subscription_details: { metadata: { x: "1" } }, lines: { data: [] } })),
    five.map(i => said("checkout.session.completed", { id: `cs_${o}_${i}`, object: "checkout.session", mode: "setup", setup_intent: `si-${o}-${i}`, metadata: {} }))];
  mailDown = true;
  const names = ["tickets", "monthly gifts won back", "monthly gifts won back, told the other way", "failed cards", "changed cards, Stripe silent"], slow = [];
  for (const [n, kind] of before.entries()) {
    for (const p of kind) tell(p).catch(() => {}); await sleep(1500);
    const r = await Promise.race([tell(rest[n]), sleep(8000).then(() => null)]);
    if (!r || r.status !== 200) slow.push(names[n]);
    if (!r) { while (unanswered.length) unanswered.shift()(); await sleep(500); }   // let this kind go, so the next is judged alone
  }
  ok("§8 the email service never answers tickets, monthly gifts won back or failed cards, nor Stripe a changed card: the next person's gift is saved at once each time", !slow.length && (await look(rest)).gifts === 5, slow);
  mailDown = false; while (unanswered.length) unanswered.shift()();
  await settled([...tickets, ...rest], whole(10));
  const to = (e, what) => mail.filter(m => [].concat(m.to).includes(e) && what.test(m.subject)).length;
  for (let i = 0; i < 100 && !(tickets.every(p => to(p.email, /ticket/i)) && wonBack.every(e => to(e, /all set/i)) && to(`${o}@staff.rush.test`, /Call Monthly|task/i) >= 5); i++) await sleep(200);
  const n = { tickets: tickets.map(p => to(p.email, /ticket/i)), wonBack: wonBack.map(e => to(e, /all set/i)), tasks: to(`${o}@staff.rush.test`, /Call Monthly|task/i), places: (await one("SELECT COUNT(*)::int n FROM event_attendees WHERE org_id=$1 AND status='registered'", [o])).n };
  ok("§8 once it answers, each ticket, each note that a card worked and each task's email has gone, once", n.tickets.every(x => x === 1) && n.wonBack.every(x => x === 1) && n.tasks === 5 && n.places === 5, n);
}
async function places() {
  let P; try { P = require("../server/shared/places"); } catch { return ok("§9 the two lines' sizes come from the pool", false, "no server/shared/places.js"); }
  const bad = [];
  for (let max = 2; max <= 60; max++) for (let reserve = 0; reserve <= 4; reserve++) {
    const { gifts, after } = P.sizes(max, reserve);
    if (gifts < 1 || after < 1 || (max - reserve > 2 && gifts + after >= max - reserve)) bad.push({ max, reserve, gifts, after });
  }
  const ten = P.sizes(10, 2);
  ok("§9 the two lines' sizes come from the pool: together under what background work may use, never less than one each", !bad.length && ten.gifts === 4 && ten.after === 3, { ten, bad: bad.slice(0, 3) });
  const line = P.places(1), order = [];
  await line(async () => { throw new Error("x"); }).catch(() => order.push("threw"));
  await Promise.all([1, 2, 3].map(n => line(async () => { order.push(`in${n}`); await sleep(5); order.push(`out${n}`); })));
  const two = P.places(2), at = []; let most = 0, held = 0;
  await Promise.all([1, 2, 1, 2, 9].map((takes, i) => two(async () => { held += Math.min(takes, 2); most = Math.max(most, held); at.push(i); await sleep(5); held -= Math.min(takes, 2); }, takes)));
  ok("§9 work that keeps two connections takes two places, in its turn", most === 2 && at.join() === "0,1,2,3,4", { most, at });
  ok("§9 one that throws gives its place back, and the rest go one at a time in the order they came", order.join() === "threw,in1,out1,in2,out2,in3,out3", order);
}

(async () => {
  await admin(`CREATE DATABASE ${DB}`);
  db = openDb();
  try {
    // The database's now() is the server's, as tests/shard.sh has it.
    await q(`CREATE SCHEMA testclock; CREATE FUNCTION testclock.now() RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT pg_catalog.now() + interval '${OFFSET} milliseconds' $$;
             ALTER DATABASE ${DB} SET search_path = public, testclock, pg_catalog`);
    await db.end(); db = openDb();
    await boot();
    const only = process.env.F157_ONLY;   // one part, while looking at a failure
    for (const part of [rush, sameAmount, members, joining, hungUp, declined, toldAgain, whoseCharge, newYear, neverAnswers, mailNeverAnswers, places])
      if (!only || only.split(",").includes(part.name)) await part();
    const kept = log.match(/\[kept\].*/g) || [];
    ok("§10 no message kept more connections than the places it took", !kept.length, kept);
  } catch (e) { ok(`ran to the end: ${e.message}`, false, log.slice(-1200)); }
  finally {
    if (process.env.F157_LOG) require("fs").writeFileSync(process.env.F157_LOG, log);
    if (child && child.exitCode === null) { const gone = new Promise(r => child.once("exit", r)); child.kill("SIGKILL"); await gone; }
    for (const c of open) c.destroy();
    stripeStub.close(); mailSink.close();
    await db.end().catch(() => {});
    await admin(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`).catch(() => {});
    await closeDb();
  }
  summary();
})();
