// FIX-97 · A GIFT, ITS LINE IN THE BOOKS AND ITS LINE ON THE TIMELINE ARE SAVED TOGETHER.
//
// recordGift wrote the gift, then its ledger row, then its timeline row. A server that stopped in between left a gift the
// books never heard of, and a ledger write that failed once was a line in the log. This proves:
//   §1 the server stops right after the save (a plain gift, a pledge payment, a split, an online gift): one ledger line and
//      one timeline line each, the same as a gift saved normally, and still one each after Save is pressed again
//   §2 Postgres refuses the ledger line: the gift is saved whatever the books say. Refused once, it is on the books anyway;
//      refused every time, it is under Waiting to post and its event says the line is owed. The same inside an open transaction
//   §3 only what is owed is posted: a new organization gets its chart and the line; one that turned posting off gets none
//   §4 the database connection is lost as the gift saves, and the answer with it: never two gifts, and never saved a second time
//   §5 a dispute lost and won back: the gift and its ledger line stay, and a refused line doesn't lose what the bank took
//   §6 the same Save sent ten times at once: one gift, one line of each
//
// Proven able to fail: docs/history/FIX-97.md says which checks are red on main, and with which part taken out.
const { spawn } = require("child_process");
const path = require("path");
const net = require("net");
const bcrypt = require("bcryptjs");
const stripeLib = require("stripe")("sk_test_dummy");
const { ok, summary, q, closeDb, waitFor, login, api, BASE } = require("./helpers");
const { civilDay, testNow } = require("./clock");

const ROOT = path.join(__dirname, ".."), PW = "loadtest1234", TODAY = civilDay();
const RUN = Math.random().toString(36).slice(2, 8), ORG = `org_f97_${RUN}`, OFF = `org_f97off_${RUN}`, NEW = `org_f97new_${RUN}`;
const SECRET = process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest";
const DB_URL = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });
const children = [];

async function boot(extra = {}) {
  const port = await freePort();
  const child = spawn(process.execPath, ["server.js"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, DATABASE_URL: DB_URL, PORT: String(port), TEST_MODE: "1", DISABLE_BACKGROUND_TICKS: "1", DISABLE_RATE_LIMIT: "1",
      JWT_SECRET: process.env.JWT_SECRET || "local-test-secret", RESEND_API_KEY: "re_dummy_local", RESEND_BASE_URL: "http://localhost:9",
      STRIPE_SECRET_KEY: "sk_test_dummy", STRIPE_WEBHOOK_SECRET: SECRET, STRIPE_API_BASE: `http://localhost:${process.env.STRIPE_MOCK_PORT || 5603}`, SENTRY_DSN: "", ...extra } });
  let log = "";
  child.stdout.on("data", d => { log += d; }); child.stderr.on("data", d => { log += d; });
  const exited = new Promise(res => child.on("exit", code => res(code)));
  children.push(child);
  const base = `http://localhost:${port}`;
  const up = await waitFor(async () => (await fetch(`${base}/ready`).then(r => r.json()).catch(() => ({}))).ready === true, { timeout: 180000, interval: 250 });
  if (!up) throw new Error(`a server did not start: ${log.slice(-1500)}`);
  return { base, exited };
}
const post = (base, url, tok, body) => fetch(base + url, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}` },
  body: JSON.stringify(body), signal: AbortSignal.timeout(60000) }).then(async r => ({ status: r.status, body: await r.json().catch(() => null) }), () => ({ status: "no answer" }));
let bank;   // what Stripe says of a dispute (FIX-207 asks)
const stripe = (base, type, object, acct) => {
  if (/^charge\.dispute\./.test(type)) bank.put(object);
  const payload = JSON.stringify({ id: `evt_${object.id}_${type}`, object: "event", type, created: Math.floor(testNow() / 1000), account: acct, data: { object } });
  return fetch(`${base}/stripe/webhook`, { method: "POST", body: payload, signal: AbortSignal.timeout(60000), headers: { "Content-Type": "application/json",
    "stripe-signature": stripeLib.webhooks.generateTestHeaderString({ payload, secret: SECRET, timestamp: Math.floor(testNow() / 1000) }) } }).then(r => r.status, () => "no answer");
};

async function org(id, more = {}) {
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,stripe_account_id,ledger_posting_enabled)
           VALUES ($1,'Books Test',$2,1,'active','team','America/New_York',NOW(),$3,$4)`, [id, id.replace(/_/g, "-"), `acct_${id}`, more.posting !== false]);
  await q("INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Rowan Ash','admin')", [`u_${id}`, id, `a@${id.replace(/_/g, "-")}.example`, bcrypt.hashSync(PW, 4)]);
  return login(`a@${id.replace(/_/g, "-")}.example`, PW);
}
async function donor(name, orgId = ORG) {
  const id = `d_f97_${Math.random().toString(36).slice(2, 10)}`;
  await q("INSERT INTO donors (id,org_id,name,email,created_by,created_by_name) VALUES ($1,$2,$3,$4,'system:test','fix97')", [id, orgId, name, `${id.replace(/_/g, "-")}@f97.example`]);
  return id;
}
// What the save itself must leave: the gifts, and each line beside them.
const kept = async d => (await q(`SELECT (SELECT count(*) FROM gifts WHERE donor_id=$1)::int AS gifts, (SELECT count(*) FROM fin_transactions WHERE donor_id=$1)::int AS books,
  (SELECT count(*) FROM interactions WHERE donor_id=$1 AND type='gift')::int AS timeline`, [d]))[0];
const is = (k, gifts, books, timeline) => !!k && k.gifts === gifts && k.books === books && k.timeline === timeline;
// The two lines as somebody reads them, with what differs between two gifts taken out.
const lines = async d => {
  const [b] = await q(`SELECT f.org_id, f.date, replace(f.description, d.name, 'NAME') AS description, f.vendor_donor = d.name AS named, f.amount::float = g.amount::float AS amount, f.type, a.code,
      f.fund_id = COALESCE(g.fund_id, f.fund_id) AS fund, f.source, f.gift_id = g.id AS gift, f.created_by, f.created_by_name
    FROM fin_transactions f JOIN gifts g ON g.id = f.gift_id JOIN donors d ON d.id = f.donor_id JOIN accounts a ON a.id = f.account_id WHERE f.donor_id = $1`, [d]);
  const [t] = await q(`SELECT i.org_id, i.note, i.date, i.created_by, i.logged_by_name, i.metadata, i.gift_id = g.id AS gift FROM interactions i JOIN gifts g ON g.id = i.gift_id WHERE i.donor_id = $1 AND i.type = 'gift'`, [d]);
  return JSON.stringify({ b, t });
};
const event = async d => (await q("SELECT payload FROM events_outbox WHERE type='gift.recorded' AND payload->>'donorId'=$1 ORDER BY created_at DESC LIMIT 1", [d]))[0]?.payload || {};
// Postgres refuses this person's ledger line (or timeline line) `times` times (a sequence keeps counting through a rollback).
let trigs = 0;
async function refuse(donorId, times, table = "fin_transactions") {
  const n = `f97_${RUN}_${++trigs}`;
  await q(`CREATE SEQUENCE ${n}`);
  await q(`CREATE FUNCTION ${n}_no() RETURNS trigger AS $$ BEGIN IF NEW.donor_id = '${donorId}' AND nextval('${n}') <= ${times} THEN RAISE EXCEPTION 'a made-up refusal'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`);
  await q(`CREATE TRIGGER ${n} BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION ${n}_no()`);
  return async () => { await q(`DROP TRIGGER IF EXISTS ${n} ON ${table}`); await q(`DROP FUNCTION IF EXISTS ${n}_no`); await q(`DROP SEQUENCE IF EXISTS ${n}`); };
}

(async () => {
  const tok = await org(ORG), acct = `acct_${ORG}`;
  const normal = await donor("Normal Nell");
  ok("§0 a gift saved normally has one line in the books and one on the timeline",
    (await api("POST", `/donors/${normal}/gifts`, tok, { amount: 75, date: TODAY, notes: "At the door" })).status === 201 && is(await kept(normal), 1, 1, 1), await kept(normal));
  const [gen] = await q("SELECT id FROM fin_funds WHERE org_id=$1 AND restricted IS NOT TRUE LIMIT 1", [ORG]);
  const second = `ff_f97_${RUN}`;
  await q("INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ($1,$2,'Second',true)", [second, ORG]);

  // §1 ─ four servers, each stopped by its first gift.
  const plain = await donor("Plain Pat"), pledger = await donor("Pledge Pru"), split = await donor("Split Sam"), other = await donor("Other Ola"), online = await donor("Online Oz");
  const pl = await api("POST", `/donors/${pledger}/pledges`, tok, { amount: 100, dueDate: TODAY });
  const pledgeId = (pl.body.pledge || pl.body).id;
  const forms = { plain: [plain, { amount: 75, notes: "At the door" }], pledge: [pledger, { amount: 100, pledgeId }],
    split: [split, { amount: 90, fundLines: [{ fundId: gen.id, amount: 45 }, { fundId: second, amount: 45 }], softCredits: [{ donorId: other, amount: 90 }] }] };
  const [oz] = await q("SELECT email FROM donors WHERE id=$1", [online]);
  const pi = { id: `pi_f97_${RUN}`, object: "payment_intent", receipt_email: oz.email, amount_received: 2500, metadata: { donor_name: "Online Oz" } };
  const press = (base, k) => (k === "online" ? stripe(base, "payment_intent.succeeded", pi, acct)
    : post(base, `/donors/${forms[k][0]}/gifts`, tok, { date: TODAY, idempotencyKey: `f97-${RUN}-${k}`, ...forms[k][1] }).then(r => r.status));
  const who = k => (k === "online" ? online : forms[k][0]);
  const kinds = [...Object.keys(forms), "online"];
  await Promise.all(kinds.map(async k => {
    const s = await boot({ JOBS_TEST_CRASH_AFTER_OUTBOX: "1", STEWARD_PROCESS: "web" });
    const answered = await press(s.base, k), code = await s.exited;
    ok(`§1 ${k}: the server stopped as it saved`, answered === "no answer" && code === 86, { answered, code });
  }));
  for (const k of kinds) ok(`§1 ${k}: the gift has its line in the books and on the timeline`, is(await kept(who(k)), 1, 1, 1), await kept(who(k)));
  ok("§1 the two lines are what a normal save writes, word for word", await lines(plain) === await lines(normal), [await lines(plain), await lines(normal)]);
  for (const k of kinds) { const st = await press(BASE, k); ok(`§1 ${k}: sent again, still one of each`, is(await kept(who(k)), 1, 1, 1), { st, k: await kept(who(k)) }); }

  // §2 ─ the ledger line is refused.
  const once = await donor("Once Olive"), never = await donor("Never Ned"), aside = await donor(`Aside Ada ${RUN}`);
  let undo = await refuse(once, 1);
  let r = await api("POST", `/donors/${once}/gifts`, tok, { amount: 60, date: TODAY });
  await undo();
  ok("§2 refused once: the gift is saved and on the books", r.status === 201 && is(await kept(once), 1, 1, 1), { st: r.status, k: await kept(once) });
  ok("§2 …and nothing is owed", (await event(once)).ledgerOwed === false, await event(once));
  const waiting = async () => (await api("GET", "/finance/ledger-post", tok)).body.waiting;
  const before = await waiting();
  undo = await refuse(never, 1e6);
  r = await api("POST", `/donors/${never}/gifts`, tok, { amount: 61, date: TODAY });
  ok("§2 refused every time: the gift and its timeline line are saved", r.status === 201 && is(await kept(never), 1, 0, 1), { st: r.status, k: await kept(never) });
  ok("§2 …its event says the line is owed", (await event(never)).ledgerOwed === true, await event(never));
  const after = await waiting();
  ok("§2 …and it is under Waiting to post", after.n === before.n + 1 && after.cents === before.cents + 6100, { before, after });
  await undo();
  const mute = await donor("Mute Mia");
  undo = await refuse(mute, 1e6, "interactions");
  r = await api("POST", `/donors/${mute}/gifts`, tok, { amount: 64, date: TODAY });
  await undo();
  ok("§2 the timeline line refused every time: the gift is saved and on the books, and its event says which line is owed",
    r.status === 201 && is(await kept(mute), 1, 1, 0) && (await event(mute)).timelineOwed === true && (await event(mute)).ledgerOwed === false, { st: r.status, k: await kept(mute) });
  // A row an import set aside is saved inside the fix's own transaction, where a refusal spoils everything after it.
  undo = await refuse(aside, 1);
  await q("INSERT INTO imports (id,org_id,name,summary_json) VALUES ($1,$2,'people.csv',$3::jsonb)", [`imp_f97_${RUN}`, ORG,
    JSON.stringify({ aside: [{ sheet: "", line: 2, who: `Aside Ada ${RUN}`, cents: 6200, reason: "unreadable date", unreadableDate: "3/14/2O24" }] })]);
  r = await api("POST", `/imports/imp_f97_${RUN}/set-aside/fix`, tok, { rows: [{ sheet: "", line: 2 }] });
  await undo();
  ok("§2 refused once inside an open transaction: saved, and on the books", r.status === 201 && is(await kept(aside), 1, 1, 1), { st: r.status, body: r.body, k: await kept(aside) });

  // On a bank slip a refused line stops the deposit (FIX-255): every other door saves the gift without it, this one saves nothing.
  const first = await donor(`Slip Sol ${RUN}`), last = await donor(`Slip Sky ${RUN}`), slip = { paste: `Slip Sol ${RUN}\t63.00\tSecond\nSlip Sky ${RUN}\t64.00\tSecond`, depositDate: TODAY, slipTotal: "127.00" };
  undo = await refuse(last, 1);
  r = await api("POST", "/deposits/commit", tok, slip);
  await undo();
  ok("§2 refused once on a bank slip: nothing of the deposit is saved", r.status >= 500 && is(await kept(first), 0, 0, 0) && is(await kept(last), 0, 0, 0), { st: r.status, body: r.body, k: [await kept(first), await kept(last)] });
  r = await api("POST", "/deposits/commit", tok, slip);
  ok("§2 …and Record pressed again saves all of it", r.status === 201 && is(await kept(first), 1, 1, 1) && is(await kept(last), 1, 1, 1), { st: r.status, body: r.body, k: [await kept(first), await kept(last)] });

  // An online gift that names no fund goes on the books under the default one. Merged at that moment (here: just before), its line follows (FIX-170).
  const away = `ff_f97away_${RUN}`, follower = await donor("Follow Fay");
  await q("INSERT INTO fin_funds (id,org_id,name,restricted,retired_at) VALUES ($1,$2,'Put away',false,NOW())", [away, ORG]);
  await q("INSERT INTO fund_merges (id,org_id,keeper_id,merged_ids,created_by) VALUES ($1,$2,$3,$4::jsonb,'system:test')", [`fm_f97_${RUN}`, ORG, gen.id, JSON.stringify([away])]);
  const [was] = await q("SELECT default_fund_id FROM orgs WHERE id=$1", [ORG]);
  await q("UPDATE orgs SET default_fund_id=$1 WHERE id=$2", [away, ORG]);
  r = await stripe(BASE, "payment_intent.succeeded", { id: `pi_f97m_${RUN}`, object: "payment_intent", receipt_email: (await q("SELECT email FROM donors WHERE id=$1", [follower]))[0].email, amount_received: 4300, metadata: {} }, acct);
  await waitFor(async () => (await kept(follower)).gifts === 1 && (await q("SELECT 1 FROM events_outbox WHERE org_id=$1 AND NOT ready AND payload->>'donorId'=$2", [ORG, follower])).length === 0, { timeout: 20000, interval: 20 });
  const [fay] = await q("SELECT fund_id FROM fin_transactions WHERE donor_id=$1", [follower]);
  await q("UPDATE orgs SET default_fund_id=$1 WHERE id=$2", [was.default_fund_id, ORG]);
  ok("§2 its fund was merged as it saved: the line in the books is on the fund that was kept", is(await kept(follower), 1, 1, 1) && !!fay && fay.fund_id === gen.id, { r, k: await kept(follower), fay, kept: gen.id });

  // §3 ─ only what is owed.
  const offTok = await org(OFF, { posting: false }), newTok = await org(NEW);
  const offD = await donor("Off Otto", OFF), newD = await donor("New Nia", NEW);
  await api("POST", `/donors/${offD}/gifts`, offTok, { amount: 40, date: TODAY });
  ok("§3 posting turned off: no line, and none owed", is(await kept(offD), 1, 0, 1) && (await event(offD)).ledgerOwed === false, { k: await kept(offD), owed: (await event(offD)).ledgerOwed });
  await q("DELETE FROM accounts WHERE org_id=$1", [NEW]); await q("UPDATE orgs SET default_fund_id=NULL WHERE id=$1", [NEW]); await q("DELETE FROM fin_funds WHERE org_id=$1", [NEW]);
  r = await stripe(BASE, "payment_intent.succeeded", { id: `pi_f97n_${RUN}`, object: "payment_intent", receipt_email: (await q("SELECT email FROM donors WHERE id=$1", [newD]))[0].email, amount_received: 4100, metadata: {} }, `acct_${NEW}`);
  const [stamped] = await q("SELECT default_fund_id FROM orgs WHERE id=$1", [NEW]);
  ok("§3 no chart yet: the chart is made, the gift is on the books and nothing is owed",
    is(await kept(newD), 1, 1, 1) && !!stamped.default_fund_id && (await event(newD)).ledgerOwed === false, { r, k: await kept(newD), stamped, e: await event(newD) });

  // The chart is still being made (its lock is held here) when somebody deletes the gift: a gift that is gone is owed nothing.
  const goneD = await donor("Gone Gus", NEW), held = new (require("pg").Client)({ connectionString: DB_URL, ssl: false });
  await q("DELETE FROM fin_transactions WHERE org_id=$1", [NEW]); await q("DELETE FROM accounts WHERE org_id=$1", [NEW]);
  await held.connect(); await held.query("SELECT pg_advisory_lock(hashtext($1))", [`orgledger:${NEW}`]);
  const [gus] = await q("SELECT email FROM donors WHERE id=$1", [goneD]);
  const saving = stripe(BASE, "payment_intent.succeeded", { id: `pi_f97g_${RUN}`, object: "payment_intent", receipt_email: gus.email, amount_received: 4200, metadata: {} }, `acct_${NEW}`);
  const [gone] = await waitFor(async () => { const g = await q("SELECT id FROM gifts WHERE donor_id=$1", [goneD]); return g.length ? g : null; }, { timeout: 20000, interval: 20 }) || [{}];
  const deleted = await api("DELETE", `/gifts/${gone.id}`, newTok);
  await held.end(); await saving;
  await waitFor(async () => (await q("SELECT 1 FROM accounts WHERE org_id=$1 AND code='4010'", [NEW])).length > 0, { timeout: 20000, interval: 20 });
  await waitFor(async () => (await event(goneD)).ledgerOwed !== undefined && (await q("SELECT 1 FROM events_outbox WHERE org_id=$1 AND NOT ready", [NEW])).length === 0, { timeout: 20000, interval: 20 });
  const leftover = await q("SELECT id FROM fin_transactions WHERE gift_id=$1", [gone.id]);
  ok("§3 deleted while its line is still owed: no line is left behind", !!gone.id && deleted.status === 200 && (await kept(goneD)).gifts === 0 && leftover.length === 0, { gone, st: deleted.status, k: await kept(goneD), leftover });

  // §4 ─ the connection goes after Postgres saved the gift and before Steward heard. A wire between the two is cut there:
  // from the moment this person's gift goes down it, no answer comes back up (the wire is told by what it carries, never by its port).
  const lost = await donor("Lost Lou"), wires = new Set();
  const target = new URL(DB_URL), pg = [Number(target.port) || 5432, target.hostname];
  const wire = net.createServer(a => {
    const b = net.connect(...pg);
    const w = { a, b }; wires.add(w);
    a.on("data", x => { if (x.includes("INSERT INTO gifts") && x.includes(lost)) w.deaf = true; b.write(x); }); b.on("data", x => { if (!w.deaf) a.write(x); });
    const end = () => { a.destroy(); b.destroy(); wires.delete(w); };
    for (const s of [a, b]) { s.on("close", end); s.on("error", end); }
  });
  await new Promise(res => wire.listen(0, "127.0.0.1", res));
  target.hostname = "127.0.0.1"; target.port = String(wire.address().port);
  for (const [k, n] of [["with a key", 1], ["without one", 2]]) {
    const body = { amount: 62 + n, date: TODAY, ...(n === 1 ? { idempotencyKey: `f97-${RUN}-lost` } : {}) };
    const far = await boot({ DATABASE_URL: target.toString(), DB_SSL: "disable", STEWARD_PROCESS: "web" });   // a server each: today one stops when its connection drops
    const saving = post(far.base, `/donors/${lost}/gifts`, tok, body);
    await waitFor(async () => (await kept(lost)).gifts === n, { timeout: 20000, interval: 20 });
    const cut = [...wires].filter(w => w.deaf);
    for (const w of cut) { w.a.destroy(); w.b.destroy(); }
    const said = await saving;
    ok(`§4 ${k}: nobody is told it was saved`, cut.length === 1 && (said.status === "no answer" || said.status >= 500), { cut: cut.length, said });
    ok(`§4 ${k}: there is one gift, with one line of each`, is(await kept(lost), n, n, n), await kept(lost));
  }
  const { refused } = require("../server/money/giftSave"), say = (code, message = "x") => Object.assign(new Error(message), code ? { code } : {});
  const again = ["P0001", "22P02", "23503", "23514", "42703", "40P01"], blind = ["57014", "57P01", "08006", "40003", "ECONNRESET", "EPIPE", "ETIMEDOUT", null];
  ok("§4 a gift is saved a second time only when Postgres itself refused it, never after a lost connection or a timeout",
    typeof refused === "function" && again.every(c => refused(say(c))) && !blind.some(c => refused(say(c))), again.concat(blind));
  r = await api("POST", `/donors/${lost}/gifts`, tok, { amount: 63, date: TODAY, idempotencyKey: `f97-${RUN}-lost` });
  ok("§4 pressing Save again after it: still those two", r.body && r.body.duplicate === true && is(await kept(lost), 2, 2, 2), { st: r.status, k: await kept(lost) });
  wire.close();

  // §5 ─ a dispute lost, then won back.
  const lose = async (d, id) => {
    const [p] = await q("SELECT email FROM donors WHERE id=$1", [d]);
    await stripe(BASE, "payment_intent.succeeded", { id, object: "payment_intent", receipt_email: p.email, amount_received: 3000, metadata: {} }, acct);
    await stripe(BASE, "charge.dispute.closed", { id: `dp_${id}`, object: "dispute", payment_intent: id, amount: 3000, status: "lost", reason: "general" }, acct);
    return waitFor(async () => { const [x] = await q("SELECT COUNT(*)::int AS n, SUM(amount)::float AS left FROM gifts WHERE donor_id=$1", [d]); return x.n === 2 && x.left === 0; }, { timeout: 20000, interval: 100 });
  };
  const win = async (d, id) => {
    await stripe(BASE, "charge.dispute.funds_reinstated", { id: `dp_${id}`, object: "dispute", payment_intent: id, amount: 3000, status: "won" }, acct);
    await waitFor(async () => (await q("SELECT 1 FROM interactions WHERE donor_id=$1 AND note LIKE 'Dispute won: the bank returned $30%'", [d])).length > 0, { timeout: 20000, interval: 100 });
    return (await q(`SELECT g.id, g.amount::float AS amount, g.dispute_status, f.amount::float AS booked, f.source, f.description, f.created_by, (SELECT total_giving::float FROM donors WHERE id=$1) AS total, (SELECT SUM(amount)::float FROM fin_transactions WHERE donor_id=$1) AS books
      FROM gifts g LEFT JOIN fin_transactions f ON f.gift_id = g.id WHERE g.donor_id=$1`, [d]));
  };
  const won = await donor("Won Wes"), hard = await donor("Hard Hal");
  bank = await require("./lib/disputeStand").start();
  ok("§5 a lost dispute leaves the gift with nothing of it left", await lose(won, `pi_f97w_${RUN}`));
  let back = await win(won, `pi_f97w_${RUN}`);
  ok("§5 won back: one gift and its ledger line, as they were", back.length === 1 && back[0].booked === 30 && back[0].total === 30 && back[0].books === 30 && back[0].source === "online"
    && back[0].description === "Online gift via Stripe" && !!back[0].created_by && back[0].dispute_status === "won", back);
  await stripe(BASE, "payment_intent.succeeded", { id: `pi_f97h_${RUN}`, object: "payment_intent", receipt_email: (await q("SELECT email FROM donors WHERE id=$1", [hard]))[0].email, amount_received: 3000, metadata: {} }, acct);
  await waitFor(async () => (await kept(hard)).books === 1, { timeout: 20000, interval: 100 });
  undo = await refuse(hard, 1);
  const took = await lose(hard, `pi_f97h_${RUN}`);
  await undo();
  back = await win(hard, `pi_f97h_${RUN}`);
  ok("§5 a loss whose own line is refused still comes off the gift, and won back both are whole", took && back.length === 1 && back[0].amount === 30 && back[0].total === 30 && back[0].books === 30, [took, back]);
  await bank.stop();

  // §6 ─ ten at once.
  const ten = await donor("Ten Tess");
  const all = await Promise.all(Array.from({ length: 10 }, () => post(BASE, `/donors/${ten}/gifts`, tok, { amount: 41, date: TODAY, idempotencyKey: `f97-${RUN}-ten` })));
  ok("§6 the same Save ten times at once: one gift and one line of each", all.filter(x => x.status === 201).length === 1 && is(await kept(ten), 1, 1, 1), { st: all.map(x => x.status), k: await kept(ten) });

  // The queue takes an interrupted gift's event a minute after the save, and brings the person's totals up to date. That
  // minute is made to have passed, so the suite leaves nobody whose stored total disagrees with their gifts.
  await q("UPDATE events_outbox SET created_at = created_at - INTERVAL '5 minutes' WHERE org_id=$1 AND relayed_at IS NULL", [ORG]);
  const behind = () => q(`SELECT d.name FROM donors d LEFT JOIN gifts g ON g.donor_id = d.id WHERE d.org_id=$1 GROUP BY d.id HAVING d.total_giving <> COALESCE(SUM(g.amount), 0) OR d.gift_count <> COUNT(g.id)`, [ORG]);
  await waitFor(async () => (await behind()).length === 0, { timeout: 60000, interval: 100 });
  ok("the queue brings every interrupted person's totals up to date", (await behind()).length === 0, await behind());
})().catch(e => ok("the suite ran to its end", false, e.stack)).finally(async () => {
  for (const c of children) if (c.exitCode === null) c.kill("SIGKILL");
  await closeDb();
  summary();
});
