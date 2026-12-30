// tests/dates1/addStops.js · FIX-206. "ADD TO A JOURNEY" STOPPED PARTWAY, AND ITS UNDO.
// Touches the promises INV-2, INV-6, INV-12 and INV-15; no sentence of theirs changes. Their listed guards are elsewhere.
//
// Part of tests/dates1.test.js, in a process of its own: it kills web servers and workers, on a database nobody else uses.
//   §1 the web server dies inside a group, the worker that takes over dies inside another, and the next one finishes: everybody
//      is counted as started, Undo leaves nobody, and the next automatic email run mails the one person added by hand and nobody else
//   §2 the request and the job on one add at the same moment: nobody is counted twice, and nobody left out, even when somebody one
//      of them passed over can start by the time the other gets there
//   §3 one person who always fails is one line; everybody after the 60th failing is "It stopped partway", with both numbers opening
//   §4 stopped between ending a journey and starting the one that replaces it: the old one is still running
//   §5 an Undo stopped partway, for people in two journeys: pressed again it says the whole number, and everybody has their other step
//   §6 the same id twice is one add; for other people, another journey or another organization it is refused, telling nothing
//   §7 "Apply to people who already qualify": the same add and the same Undo, and an old tab's undo closes it
//   §8 an add an older version left stuck: Undo finds the people it never marked, and leaves the one it can't be sure of
//   §9 a worker told to stop hands the add back between two people, and it costs no try
//   §10 how long: 40 people, and with FIX206_BIG=1 also 2,000 and 20,000
// From its separate review (docs/history/FIX-206.md):
//   §11 an Undo cut off, and nobody presses again: nothing of that add's is mailed, scheduled or drafted
//   §12 somebody whose first step can't open did start, and is counted as started; three in a row still stop the add
//   §13 one person who can't be taken out: everybody else is, and the answer names who is left
//   §14 undoing a second add never puts people back into a journey whose own add was undone
//   §15 a call somebody planned while the add ran is theirs, and Undo leaves it
//   §16 the hourly check's rows in the change log carry its own name
//
// Proven able to fail (2026-12-29): against main 4a8627b, see docs/history/FIX-206.md for the counts and the planted faults.
"use strict";
const { spawn } = require("child_process");
const path = require("path"), net = require("net"), http = require("http");
const { Client, Pool } = require("pg");
const bcrypt = require("bcryptjs");

const ROOT = path.join(__dirname, "..", "..");
const DB = `steward_f206_${Math.random().toString(36).slice(2, 8)}`;
const ADMIN_URL = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
const URL_ = ADMIN_URL.replace(/\/[^/?]+(\?|$)/, `/${DB}$1`);
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const admin = async sql => { const c = new Client({ connectionString: ADMIN_URL, ssl: false }); await c.connect(); try { await c.query(sql); } finally { await c.end(); } };
const kids = [];
const ok = (name, cond, extra) => process.send({ name, cond: !!cond, extra: extra === undefined ? undefined : JSON.stringify(extra).slice(0, 600) });

const mailed = [];
let sinkPort = 0;
function startSink() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      let body = ""; req.on("data", c => (body += c));
      req.on("end", () => {
        let j = {}; try { j = JSON.parse(body); } catch { /* not json */ }
        for (const m of [].concat(j)) mailed.push([].concat(m.to || []).join(","));
        res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ id: "sink_" + mailed.length }));
      });
    });
    srv.listen(0, () => { sinkPort = srv.address().port; resolve(srv); });
  });
}

async function boot(role, extra = {}) {
  const port = await freePort(), dead = await freePort();
  const child = spawn(process.execPath, ["server.js"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env,
    DATABASE_URL: URL_, PORT: String(port), STEWARD_PROCESS: role, TEST_MODE: "1", DISABLE_RATE_LIMIT: "1", DISABLE_BACKGROUND_TICKS: "1",
    JOB_POLL_MS: "50", JOB_BACKOFF_MS: "50", JOB_STALE_MS: "1000", OUTBOX_STALE_MS: "500", OUTBOX_SWEEP_MS: "250",
    JOURNEY_ADD_TAKEOVER_MS: "300", JOURNEY_ADD_INLINE_MS: "60000",
    JWT_SECRET: process.env.JWT_SECRET || "local-test-secret", RESEND_API_KEY: "re_dummy_local", RESEND_BASE_URL: `http://localhost:${sinkPort}`,
    STRIPE_API_BASE: `http://localhost:${dead}`, STRIPE_BILLING_API_BASE: `http://localhost:${dead}`, SENTRY_DSN: "", ...extra } });
  let log = "";
  child.stdout.on("data", d => { log += d; }); child.stderr.on("data", d => { log += d; });
  const p = { child, base: `http://localhost:${port}`, log: () => log, exited: new Promise(r => child.once("exit", code => r(code))) };
  kids.push(p);
  for (let i = 0; i < 480; i++) {
    if ((await fetch(`${p.base}/ready`).catch(() => null))?.status === 200) return p;
    if (child.exitCode !== null) throw new Error(`${role} stopped: ${log.slice(-1500)}`);
    await sleep(100);
  }
  throw new Error(`${role} did not start: ${log.slice(-1500)}`);
}
async function kill(p, signal = "SIGKILL") { if (p && p.child.exitCode === null && !p.child.signalCode) p.child.kill(signal); if (p) await p.exited; }

(async () => {
  await admin(`CREATE DATABASE ${DB}`);
  await startSink();
  const web = await boot("web");
  Object.assign(process.env, { DATABASE_URL: URL_, BASE: web.base });   // read by helpers and the holds as they load
  const H = require("../helpers"), R = require("../lib/raceHold"), { waiters, until } = R;
  const holds = [];   // a section that stops early lets go of what it held
  const hold = async name => { const h = await R.hold(name); holds.push(h); return h; };
  // These organizations keep UTC's day, so "today" here is UTC's too. New York's is a day behind from 7 PM to midnight there, and
  // "the next morning" was then this morning, already past.
  const clock = require("../clock"), civilDay = () => clock.civilDay(clock.testNow(), "UTC");
  H.queueAutoDrain(false);
  const db = new Pool({ connectionString: URL_, ssl: false, max: 4 });
  db.on("error", () => {});
  const q = async (sql, params) => (await db.query(sql, params)).rows, one = async (sql, params) => (await q(sql, params))[0];
  const call = async (p, method, url, tok, body) => {
    const r = await fetch(p.base + url, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}` }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const addDays = (day, n) => { const d = new Date(day + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

  let n = 0;
  async function org() {
    const id = `org_f206_${++n}`, em = `admin@f206-${n}.example`;
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,onboarded_at,subscription_status,plan,timezone,timezone_confirmed_at,receipt_address,emails_enabled)
             VALUES ($1,$1,$2,1,NOW(),'active','team','UTC',NOW(),'12 Harbor Rd, Wilmington, NC 28401',true)`, [id, id.replace(/_/g, "-")]);
    await q("INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Rosa Admin','admin')", [`u_${id}`, id, em, bcrypt.hashSync("loadtest1234", 4)]);
    return { id, n, tok: await H.login(em) };
  }
  // `count` made-up people, each with a gift a year ago. Ids sort in the order they are added.
  async function people(o, count, k = "p") {
    const ids = Array.from({ length: count }, (_, i) => `d_f206_${o.n}_${k}${String(i).padStart(5, "0")}`);
    await q(`INSERT INTO donors (id,org_id,name,email,stage,person_types,created_by,created_by_name,auto_email)
             SELECT x, $2, 'Person ' || x, x || '@f206.example', 'active', '["donor"]'::jsonb, 'system:test','test', true FROM unnest($1::text[]) x`, [ids, o.id]);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name)
             SELECT 'g_' || x, $2, x, 100, $3, 'cash', 'system:test','test' FROM unnest($1::text[]) x`, [ids, o.id, addDays(civilDay(), -365)]);
    return ids;
  }
  async function journey(o, name, more = {}) {
    const id = `ct_f206_${o.n}_${name.toLowerCase().replace(/\W/g, "")}`;
    await q(`INSERT INTO cultivation_templates (id,org_id,name,steps,trigger_key,journey_enabled,ever_enabled,exclusive,priority,created_by,created_by_name)
             VALUES ($1,$2,$3,$4::jsonb,'by_hand',true,true,$5,$6,'system:test','test')`,
      [id, o.id, name, JSON.stringify(more.steps || [{ type: "follow_up", label: "Say thank you", offsetDays: 3 }, { type: "check_in_ask", label: "Ask them in", offsetDays: 30 }]), !!more.exclusive, more.priority || 10]);
    return id;
  }
  const batchOf = async (o, jid) => one("SELECT * FROM journey_batches WHERE org_id=$1 AND template_id=$2 ORDER BY created_at DESC LIMIT 1", [o.id, jid]);
  const read = async (o, id) => (await call(web, "GET", `/journeys/batches/${id}`, o.tok)).body;
  const inIt = async (o, jid) => (await one("SELECT COUNT(*)::int AS n FROM cultivation_plans WHERE org_id=$1 AND template_id=$2 AND status='active'", [o.id, jid])).n;
  const held = async h => until(async () => (await waiters(q, h.key)) > 0, 20000);
  const settled = async (o, id, ms = 30000) => { await until(async () => !["running"].includes((await read(o, id)).status), ms, 50); return read(o, id); };
  const undo = (p, o, id) => call(p, "POST", `/journeys/batches/${id}/undo`, o.tok);
  const failFor = async (name, cond) => q(`CREATE OR REPLACE FUNCTION f206_${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF ${cond} THEN RAISE EXCEPTION 'a made-up fault'; END IF; RETURN NEW; END $$`)
    .then(() => q(`CREATE TRIGGER f206_${name} BEFORE INSERT ON cultivation_plans FOR EACH ROW EXECUTE FUNCTION f206_${name}()`));
  const dropFail = name => q(`DROP TRIGGER IF EXISTS f206_${name} ON cultivation_plans`);
  const only = (process.env.FIX206_ONLY || "").split(",").filter(Boolean);   // a few sections by hand: FIX206_ONLY=§11,§13
  const section = async (name, fn) => { if (only.length && !only.includes(name.split(" ")[0])) return; try { await fn(); } catch (e) { ok(`FIX-206 ${name} ran to the end`, false, String(e && e.stack || e).slice(0, 500)); } for (const h of holds.splice(0)) await h.release().catch(() => {}); };
  const fig = async (o, source, id) => (await call(web, "GET", `/figures/${source}/rows?batch=${id}`, o.tok)).body;
  let worker = only.length ? await boot("worker") : null;   // §1 leaves one running for the sections after it

  // ── §1 ────────────────────────────────────────────────────────────────────
  await section("§1", async () => {
    const o = await org(), ids = await people(o, 60), [hand] = await people(o, 1, "z");
    await H.mailTypesOn(o.id);
    const mk = await call(web, "POST", "/email-templates", o.tok, { starterKey: "first_gift_welcome" });
    const tid = mk.body.template.id;
    await call(web, "PUT", `/email-templates/${tid}`, o.tok, { subject: "Thank you, {{first_name}}", publish: true });
    const j = await journey(o, "Spring note", { steps: [{ type: "send", label: "Send the note", offsetDays: 0, draft: `template:${tid}` }] });
    const on = await call(web, "POST", `/journeys/${j}/steps/0/auto`, o.tok, { on: true, confirm: true });
    ok("FIX-206 §1 setup: the journey sends its first step by itself", on.status === 200, on.body);
    const web2 = await boot("web");
    let h = await hold(`journey-open:${ids[9]}:${j}`);
    const press = call(web2, "POST", `/journeys/${j}/batch`, o.tok, { donorIds: ids }).catch(() => null);
    ok("FIX-206 §1 the web server is stopped at the tenth person", await held(h));
    await kill(web2); await press; await h.release();
    const b = await batchOf(o, j);
    const h2 = await hold(`journey-open:${ids[34]}:${j}`);
    worker = await boot("worker");
    ok("FIX-206 §1 the job takes over by itself, and is stopped inside its second group",
      await until(async () => (await one("SELECT COUNT(*)::int AS n FROM cultivation_plans WHERE batch_id=$1 AND donor_id=$2", [b.id, ids[34]])).n === 1, 20000) && (await batchOf(o, j)).done === 25);
    await kill(worker); await h2.release();
    worker = await boot("worker");
    const r = await settled(o, b.id);
    ok("FIX-206 §1 all 60 are counted as started and nobody as \"already in this journey\"", r.status === "done" && r.started === 60 && r.skipped === 0 && r.done === 60 && r.lines.length === 0, r);
    ok("FIX-206 §1 every one of them carries the add's mark and has an open step",
      (await one("SELECT COUNT(*)::int AS n FROM cultivation_plans p WHERE batch_id=$1 AND EXISTS (SELECT 1 FROM cultivation_plan_steps s WHERE s.plan_id=p.id AND s.status='open')", [b.id])).n === 60);
    await call(web, "POST", `/journeys/${j}/apply`, o.tok, { donorIds: [hand] });
    const u = await undo(web, o, b.id);
    ok("FIX-206 §1 Undo says 60 and leaves only the person added by hand", u.body.sentence === "60 people were taken out of Spring note." && (await inIt(o, j)) === 1, { u: u.body, left: await inIt(o, j) });
    let day = addDays(civilDay(undefined, "UTC"), 1); while ([0, 6].includes(new Date(day + "T12:00:00Z").getUTCDay())) day = addDays(day, 1);
    const before = mailed.length;
    await call(web, "POST", "/journey-sends/run", o.tok, { now: `${day}T09:30:00Z`, cap: 500 });
    const got = mailed.slice(before);
    ok("FIX-206 §1 the next automatic email run mails the person added by hand and none of the 60", got.length === 1 && got[0].includes(hand), got.slice(0, 5));
  });

  // ── §2 ────────────────────────────────────────────────────────────────────
  await section("§2", async () => {
    const o = await org(), ids = await people(o, 60), j = await journey(o, "Both at once");
    const h = await hold(`journey-open:${ids[4]}:${j}`);
    const press = call(web, "POST", `/journeys/${j}/batch`, o.tok, { donorIds: ids });
    await held(h);
    // The job starts on the same people while the request stands still: it waits for the same person.
    const both = await until(async () => (await one("SELECT COUNT(*)::int AS n FROM job_queue WHERE name='journeyBatch' AND org_id=$1 AND status='running'", [o.id])).n > 0, 5000);
    await sleep(300);
    await h.release();
    await press;
    const r = await settled(o, (await batchOf(o, j)).id);
    ok("FIX-206 §2 the request and the job were on it together", both);
    ok("FIX-206 §2 60 people started, counted once each", r.status === "done" && r.started === 60 && r.skipped === 0 && r.done === 60 && (await inIt(o, j)) === 60, r);
    ok("FIX-206 §2 each has one line on the timeline", (await one("SELECT COUNT(*)::int AS n FROM interactions WHERE org_id=$1 AND note LIKE 'Journey started: Both at once%'", [o.id])).n === 60);
  });

  await section("§2b", async () => {
    const o = await org(), ids = await people(o, 30), j = await journey(o, "Changed its mind"), h = await hold(`journey-open:${ids[10]}:${j}`);
    const by = await call(web, "POST", `/journeys/${j}/apply`, o.tok, { donorIds: [ids[2]] });
    const press = call(web, "POST", `/journeys/${j}/batch`, o.tok, { donorIds: ids });
    await held(h);   // the request has passed the third person as already in it; now they are taken out, and the job, behind it, starts them
    await call(web, "POST", `/journeys/${j}/apply/undo`, o.tok, { planIds: by.body.planIds });
    await until(async () => (await inIt(o, j)) === 11, 5000);
    await h.release(); await press;
    const r = await settled(o, (await batchOf(o, j)).id), m = (await one("SELECT COUNT(*)::int AS n FROM cultivation_plans WHERE batch_id=$1", [r.batchId])).n;
    ok("FIX-206 §2 somebody one of them passed over and the other started is counted as started", r.started === m && r.started + r.skipped === 30 && r.lines.reduce((n, l) => n + l.count, 0) === r.skipped, { started: r.started, marks: m, lines: r.lines });
  });

  // ── §3 ────────────────────────────────────────────────────────────────────
  await section("§3", async () => {
    const o = await org(), ids = await people(o, 100), j = await journey(o, "One fails"), k = await journey(o, "Many fail");
    await failFor("one", `NEW.donor_id = '${ids[30]}' AND NEW.template_id = '${j}'`);
    const a = await call(web, "POST", `/journeys/${j}/batch`, o.tok, { donorIds: ids });
    const ra = a.body.batchId ? await settled(o, a.body.batchId) : a.body;
    ok("FIX-206 §3 one person who always fails is one line, and the other 99 start",
      ra.status === "done" && ra.started === 99 && ra.skipped === 1 && ra.lines[0].sentence === "1 could not start.", ra);
    await dropFail("one");
    await failFor("many", `NEW.donor_id >= '${ids[60]}' AND NEW.template_id = '${k}'`);
    await call(web, "POST", `/journeys/${k}/batch`, o.tok, { donorIds: ids });
    const b = await batchOf(o, k), rb = await settled(o, b.id);
    ok("FIX-206 §3 everybody after the 60th failing reads as stopped, with both numbers",
      rb.status === "stopped" && rb.started === 60 && rb.sentence === "It stopped partway. 60 people started Many fail, and 40 people weren't reached. To finish, add the same people again. Nobody starts twice.", rb);
    const s = await fig(o, "journey-add-started", b.id), l = await fig(o, "journey-add-not-reached", b.id);
    ok("FIX-206 §3 each number opens that many people", s.value === 60 && l.value === 40 && (l.rows || []).length > 0 && l.rows.every(x => (x.donorId || x.donor_id) >= ids[60]), { s: s.value, l: l.value, body: l.error });
    ok("FIX-206 §3 reading it wrote nothing", (await batchOf(o, k)).status === "running");
    ok("FIX-206 §3 the journey's page lists it, with Undo", ((await call(web, "GET", "/journeys/batches", o.tok)).body.batches || []).some(x => x.batchId === b.id && x.status === "stopped" && x.canUndo));
    await dropFail("many");
    const u = await undo(web, o, b.id);
    ok("FIX-206 §3 Undo takes out all 60", u.body.sentence === "60 people were taken out of Many fail." && (await inIt(o, k)) === 0, u.body);
    // To finish, add the same people again.
    const c = await call(web, "POST", `/journeys/${j}/batch`, o.tok, { donorIds: ids });
    const rc = await settled(o, c.body.batchId);
    ok("FIX-206 §3 adding the same people again starts only the one who was missing", rc.started === 1 && rc.skipped === 99, rc);
  });

  // ── §4 ────────────────────────────────────────────────────────────────────
  await section("§4", async () => {
    const o = await org(), [id] = await people(o, 1), low = await journey(o, "Old one", { exclusive: true, priority: 10 }), high = await journey(o, "New one", { exclusive: true, priority: 90 });
    await call(web, "POST", `/journeys/${low}/apply`, o.tok, { donorIds: [id] });
    await q(`CREATE OR REPLACE FUNCTION f206_wait() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.template_id = '${high}' THEN PERFORM pg_advisory_xact_lock(hashtext('test-hold:f206-replace')); END IF; RETURN NEW; END $$`);
    await q("CREATE TRIGGER f206_wait BEFORE INSERT ON cultivation_plans FOR EACH ROW EXECUTE FUNCTION f206_wait()");
    const web2 = await boot("web"), h = await hold("f206-replace");
    const press = call(web2, "POST", `/journeys/${high}/apply`, o.tok, { donorIds: [id] }).catch(() => null);
    await held(h);
    await kill(web2); await press; await h.release();
    await q("DROP TRIGGER f206_wait ON cultivation_plans");
    await until(async () => (await one("SELECT COUNT(*)::int AS n FROM pg_locks l WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database())")).n === 0, 5000);
    const rows = await q("SELECT p.template_name, p.status, (SELECT COUNT(*)::int FROM cultivation_plan_steps s WHERE s.plan_id=p.id AND s.status='open') AS open FROM cultivation_plans p WHERE donor_id=$1 AND p.status='active'", [id]);
    ok("FIX-206 §4 stopped between ending the old journey and starting the new one, the old one is still running, on its step",
      rows.length === 1 && rows[0].template_name === "Old one" && rows[0].open === 1, rows);
  });

  // ── §5 ────────────────────────────────────────────────────────────────────
  await section("§5", async () => {
    const o = await org(), ids = await people(o, 60);
    const first = await journey(o, "First one", { steps: [{ type: "follow_up", label: "Call them", offsetDays: 20 }] }), sec = await journey(o, "Second one", { steps: [{ type: "thank", label: "Write to them", offsetDays: 1 }] });
    const a = await call(web, "POST", `/journeys/${first}/batch`, o.tok, { donorIds: ids }); await settled(o, a.body.batchId);
    const b0 = await call(web, "POST", `/journeys/${sec}/batch`, o.tok, { donorIds: ids }); const b = await settled(o, b0.body.batchId);
    ok("FIX-206 §5 setup: 60 people in both, the second one's step open", b.started === 60 && (await one("SELECT COUNT(*)::int AS n FROM cultivation_plan_steps s JOIN cultivation_plans p ON p.id=s.plan_id WHERE p.template_id=$1 AND s.status='open'", [sec])).n === 60, b);
    const web2 = await boot("web"), h = await hold(`journey-open:${ids[39]}:${first}`);
    const press = undo(web2, o, b.batchId).catch(() => null);
    ok("FIX-206 §5 the Undo is stopped at the fortieth person", await held(h));
    await kill(web2); await press; await h.release();
    await until(async () => (await one("SELECT COUNT(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND state='idle in transaction'")).n === 0, 5000);
    const mid = await one("SELECT COUNT(*)::int AS n FROM cultivation_plans p WHERE p.template_id=$1 AND p.status='active' AND NOT EXISTS (SELECT 1 FROM cultivation_plans x WHERE x.donor_id=p.donor_id AND x.template_id=$2) AND NOT EXISTS (SELECT 1 FROM cultivation_plan_steps s WHERE s.plan_id=p.id AND s.status='open')", [first, sec]);
    ok("FIX-206 §5 nobody taken out so far is left without their other journey's step", mid.n === 0, mid);
    const w = await read(o, b.batchId);
    ok("FIX-206 §5 the page says how far Undo got, and it can be pressed", w.canUndo === true && /^Undo has taken out 25 of 60 people so far\./.test(w.sentence), w);
    const u = await undo(web, o, b.batchId);
    ok("FIX-206 §5 pressed again, it says the whole number", u.status === 200 && u.body.sentence === "60 people were taken out of Second one.", u.body);
    ok("FIX-206 §5 all 60 have the other journey's step open", (await inIt(o, sec)) === 0
      && (await one("SELECT COUNT(*)::int AS n FROM cultivation_plan_steps s JOIN cultivation_plans p ON p.id=s.plan_id JOIN threads t ON t.id=s.thread_id AND t.closed_at IS NULL WHERE p.template_id=$1 AND p.status='active' AND s.status='open'", [first])).n === 60);
    const again = await undo(web, o, b.batchId);
    ok("FIX-206 §5 a third press is refused in words", again.status === 409 && again.body.sentence === "This batch has already been undone.", again.body);
  });

  // ── §6 ────────────────────────────────────────────────────────────────────
  await section("§6", async () => {
    const o = await org(), other = await org(), ids = await people(o, 5), theirs = await people(other, 5), j = await journey(o, "Same id"), k = await journey(o, "Another"), tj = await journey(other, "Theirs");
    const id = "jb_f206aaaabbbbccccdddd";
    const [a, b] = await Promise.all([1, 2].map(() => call(web, "POST", `/journeys/${j}/batch`, o.tok, { donorIds: ids, batchId: id })));
    const r = await settled(o, id);
    ok("FIX-206 §6 the same id pressed twice is one add", a.body.batchId === id && b.body.batchId === id && r.started === 5 && r.skipped === 0 && (await q("SELECT 1 FROM journey_batches WHERE org_id=$1", [o.id])).length === 1, { a: a.body, b: b.body, r });
    const later = await call(web, "POST", `/journeys/${j}/batch`, o.tok, { donorIds: [...ids].reverse(), batchId: id });
    ok("FIX-206 §6 pressed again later, it answers with that add's counts", later.status === 200 && later.body.started === 5 && later.body.job === false, later.body);
    const no = [await call(web, "POST", `/journeys/${j}/batch`, o.tok, { donorIds: ids.slice(1), batchId: id }), await call(web, "POST", `/journeys/${k}/batch`, o.tok, { donorIds: ids, batchId: id }),
      await call(web, "POST", `/journeys/${tj}/batch`, other.tok, { donorIds: theirs, batchId: id })];
    ok("FIX-206 §6 for other people, another journey or another organization it is refused, in the same words, and nobody starts",
      no.every(x => x.status === 409 && x.body.error === "id_taken" && x.body.sentence === no[0].body.sentence && !JSON.stringify(x.body).includes("Same id")) && (await inIt(o, k)) === 0 && (await inIt(other, tj)) === 0, no.map(x => [x.status, x.body]));
    ok("FIX-206 §6 an id of the wrong shape is refused", (await call(web, "POST", `/journeys/${j}/batch`, o.tok, { donorIds: ids, batchId: "x'; --" })).status === 400);
    // The add and its job are one save: when the job can't be written there is no add either, and nobody starts.
    await q("CREATE OR REPLACE FUNCTION f206_nojob() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.name = 'journeyBatch' THEN RAISE EXCEPTION 'a made-up fault'; END IF; RETURN NEW; END $$");
    await q("CREATE TRIGGER f206_nojob BEFORE INSERT ON job_queue FOR EACH ROW EXECUTE FUNCTION f206_nojob()");
    const lost = await call(web, "POST", `/journeys/${k}/batch`, o.tok, { donorIds: ids });
    await q("DROP TRIGGER f206_nojob ON job_queue");
    ok("FIX-206 §6 an add whose job can't be saved is not made at all", lost.status >= 500 && !(await batchOf(o, k)) && (await inIt(o, k)) === 0, lost);
    ok("FIX-206 §6 another organization can't read or undo it", (await call(web, "GET", `/journeys/batches/${id}`, other.tok)).status === 404 && (await undo(web, other, id)).status === 404);
  });

  // ── §7 ────────────────────────────────────────────────────────────────────
  await section("§7", async () => {
    const o = await org(), ids = await people(o, 30), j = await journey(o, "Page add"), k = await journey(o, "Why add");
    // As in the app, where the job waits half a minute: the shared server's 0.3 s lets it take over a press that is only slow.
    const calm = await boot("web", { JOURNEY_ADD_TAKEOVER_MS: "30000" });
    const a = await call(calm, "POST", `/journeys/${j}/apply`, o.tok, { donorIds: ids });
    ok("FIX-206 §7 more than one person makes an add, and the answer keeps every field", a.status === 200 && !!a.body.batchId && a.body.started === 30 && a.body.skipped === 0 && a.body.planIds.length === 30
      && a.body.detail.started.length === 30 && a.body.detail.started.every(x => x.donorId && x.planId) && a.body.sentence === "30 people joined Page add.", a.body);
    const list = ((await call(web, "GET", "/journeys/batches", o.tok)).body.batches || []).find(x => x.batchId === a.body.batchId);
    ok("FIX-206 §7 the journey's page says where it came from", !!list && list.from === "Added from Ask why.", list);
    const u = await undo(web, o, a.body.batchId);
    ok("FIX-206 §7 its Undo takes out all 30", u.body.undone === 30 && (await inIt(o, j)) === 0, u.body);
    const b = await call(calm, "POST", `/journeys/${k}/apply`, o.tok, { donorIds: ids });
    const old = await call(web, "POST", `/journeys/${k}/apply/undo`, o.tok, { planIds: b.body.planIds });
    ok("FIX-206 §7 an older tab's undo works, and closes the add", old.status === 200 && old.body.undone === 30 && (await read(o, b.body.batchId)).status === "undone", { old: old.body });
    const p = await call(web, "POST", `/journeys/${k}/apply`, o.tok, { donorIds: [ids[0]] });
    ok("FIX-206 §7 one person, from a profile, stays as it is", p.status === 200 && p.body.started === 1 && !p.body.batchId && p.body.planIds.length === 1, p.body);
    await kill(calm);
  });

  // ── §8 ────────────────────────────────────────────────────────────────────
  await section("§8", async () => {
    const o = await org(), ids = await people(o, 100), j = await journey(o, "Stuck one");
    await call(web, "POST", `/journeys/${j}/batch`, o.tok, { donorIds: ids.slice(0, 61) });
    const b = await batchOf(o, j); await settled(o, b.id);
    await until(async () => !(await q("SELECT 1 FROM job_queue WHERE org_id=$1 AND status IN ('waiting','running')", [o.id])).length, 10000);   // its job has looked, and gone
    // As main leaves it: 50 marked and saved, 11 of the next group started with no mark, no job, and the list still there.
    await q("UPDATE journey_batches SET status='running', asked=100, done=50, started=50, skipped=0, donor_ids=$2::jsonb, plan_ids='[]', ask_key=NULL, finished_at=NULL WHERE id=$1", [b.id, JSON.stringify(ids)]);
    await q("UPDATE cultivation_plans SET batch_id=NULL WHERE org_id=$1 AND donor_id = ANY($2::text[])", [o.id, ids.slice(50, 61)]);
    // One of the eleven was started by hand an hour later, and one was started by a rule. They are not this add's.
    await q("UPDATE cultivation_plans SET created_at = NOW() + INTERVAL '1 hour' WHERE org_id=$1 AND donor_id=$2", [o.id, ids[60]]);
    await q("UPDATE cultivation_plans SET trigger_event='first_gift' WHERE org_id=$1 AND donor_id=$2", [o.id, ids[59]]);
    const r = await read(o, b.id);
    ok("FIX-206 §8 a stuck add from before reads as stopped, counting the nine it never marked", r.status === "stopped" && r.started === 59
      && /^It stopped partway\. 59 people started Stuck one, and 41 people weren't reached\./.test(r.sentence), r);
    ok("FIX-206 §8 both numbers open that many people", (await fig(o, "journey-add-started", b.id)).value === 59 && (await fig(o, "journey-add-not-reached", b.id)).value === 41);
    const u = await undo(web, o, b.id);
    const left = (await q("SELECT donor_id FROM cultivation_plans WHERE org_id=$1 AND status='active' ORDER BY 1", [o.id])).map(x => x.donor_id);
    ok("FIX-206 §8 Undo takes out the 59 and leaves the two that aren't its own", u.body.sentence === "59 people were taken out of Stuck one." && left.join() === ids.slice(59, 61).join(), { u: u.body, left });
  });

  // ── §9 ────────────────────────────────────────────────────────────────────
  await section("§9", async () => {
    const o = await org(), ids = await people(o, 60), j = await journey(o, "Deploy");
    const quick = await boot("web", { JOURNEY_ADD_INLINE_MS: "1", JOURNEY_ADD_TAKEOVER_MS: "600000" });
    const h = await hold(`journey-open:${ids[29]}:${j}`);
    const a = await call(quick, "POST", `/journeys/${j}/batch`, o.tok, { donorIds: ids });
    ok("FIX-206 §9 a list that takes longer than the request may answers 202, and the job carries on at once", a.status === 202 && a.body.job === true && a.body.status === "running", a.body);
    await held(h);
    ok("FIX-206 §9 while it is going, Undo is refused in today's words", (await undo(web, o, a.body.batchId)).body.sentence === "It is still starting people. Undo it when it finishes.");
    worker.child.kill("SIGTERM");
    await until(() => /SIGTERM|shutting down|stopping/i.test(worker.log()), 3000);
    await sleep(200); await h.release();
    await until(async () => (await one("SELECT status FROM job_queue WHERE name='journeyBatch' AND org_id=$1 ORDER BY created_at DESC LIMIT 1", [o.id])).status !== "running", 15000);
    const job = await one("SELECT status, attempts, failed_at FROM job_queue WHERE name='journeyBatch' AND org_id=$1 ORDER BY created_at DESC LIMIT 1", [o.id]), at = await batchOf(o, j);
    ok("FIX-206 §9 it handed itself back after that person, with its place saved and no try spent", job.status === "waiting" && Number(job.attempts) === 0 && !job.failed_at && at.done === 30 && at.started === 30, { job, done: at.done });
    await worker.exited; worker = await boot("worker");
    const r = await settled(o, a.body.batchId);
    ok("FIX-206 §9 the next worker finishes it", r.status === "done" && r.started === 60 && r.skipped === 0, r);
    await kill(quick);
  });

  // ── §10 ───────────────────────────────────────────────────────────────────
  for (const size of process.env.FIX206_BIG === "1" ? [40, 2000, 20000] : [40]) await section(`§10 ${size}`, async () => {
    const o = await org(), ids = await people(o, size), j = await journey(o, "Big one");
    let t = performance.now();
    const a = await call(web, "POST", `/journeys/${j}/batch`, o.tok, { donorIds: ids });
    const r = await settled(o, a.body.batchId, 1800000), took = Math.round((performance.now() - t) / 100) / 10;
    t = performance.now();
    const u = await undo(web, o, a.body.batchId);
    ok(`FIX-206 §10 ${size.toLocaleString("en-US")} people: added in ${took} s (${a.status}), taken out in ${Math.round((performance.now() - t) / 100) / 10} s, nobody left`,
      r.status === "done" && r.started === size && u.body.undone === size && (await inIt(o, j)) === 0, { r, u: u.body });
  });

  // ── §11 ───────────────────────────────────────────────────────────────────
  await section("§11", async () => {
    const o = await org(), ids = await people(o, 60), [hand] = await people(o, 1, "z");
    await H.mailTypesOn(o.id);
    const tid = (await call(web, "POST", "/email-templates", o.tok, { starterKey: "first_gift_welcome" })).body.template.id;
    await call(web, "PUT", `/email-templates/${tid}`, o.tok, { subject: "Thank you, {{first_name}}", publish: true });
    const note = { type: "send", label: "Send the note", offsetDays: 0, draft: `template:${tid}` };
    const j = await journey(o, "Two notes", { steps: [note, { ...note, label: "Send the second" }] }), first = await journey(o, "First one", { steps: [{ type: "follow_up", label: "Call them", offsetDays: 20 }] });
    for (const i of [0, 1]) await call(web, "POST", `/journeys/${j}/steps/${i}/auto`, o.tok, { on: true, confirm: true });
    await settled(o, (await call(web, "POST", `/journeys/${first}/batch`, o.tok, { donorIds: ids })).body.batchId);
    const id = (await call(web, "POST", `/journeys/${j}/batch`, o.tok, { donorIds: ids })).body.batchId; await settled(o, id);
    await call(web, "POST", `/journeys/${j}/apply`, o.tok, { donorIds: [hand] });
    const web2 = await boot("web"), h = await hold(`journey-open:${ids[39]}:${first}`), press = undo(web2, o, id).catch(() => null);
    await held(h); await kill(web2); await press; await h.release();
    await until(async () => (await one("SELECT COUNT(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND state='idle in transaction'")).n === 0, 5000);
    // One of those still in finishes the first step by hand: the second opens, and is neither scheduled nor written for review.
    const step = await one("SELECT s.id, s.thread_id FROM cultivation_plan_steps s JOIN cultivation_plans p ON p.id=s.plan_id WHERE p.batch_id=$1 AND p.donor_id=$2 AND s.status='open'", [id, ids[59]]);
    await q("UPDATE cultivation_plan_steps SET status='done', closed_at=NOW() WHERE id=$1", [step.id]);
    await q("DELETE FROM threads WHERE id=$1", [step.thread_id]);
    await q("UPDATE cultivation_plan_steps SET status='pending', thread_id=NULL WHERE org_id=$1 AND status='open' AND plan_id IN (SELECT id FROM cultivation_plans WHERE donor_id=$2)", [o.id, ids[59]]);
    await call(web, "POST", `/journeys/${await journey(o, "Nudge", { steps: [{ type: "follow_up", label: "Look in", offsetDays: 90 }] })}/apply`, o.tok, { donorIds: [ids[59]] });
    const opened = await one("SELECT s.id, s.status FROM cultivation_plan_steps s JOIN cultivation_plans p ON p.id=s.plan_id WHERE p.batch_id=$1 AND p.donor_id=$2 AND s.seq=2", [id, ids[59]]);
    ok("FIX-206 §11 setup: the second email's step opened for somebody still waiting to come out", opened.status === "open", opened);
    ok("FIX-206 §11 it is neither waiting to send nor written as a draft", !(await q("SELECT 1 FROM journey_sends WHERE step_id=$1 AND status IN ('scheduled','failed')", [opened.id])).length
      && !(await q("SELECT 1 FROM milestone_drafts WHERE org_id=$1 AND milestone_key=$2", [o.id, `journey-step:${opened.id}`])).length);
    // And one an older server scheduled in the same moment: the sender itself refuses it.
    await q("UPDATE journey_sends SET status='scheduled', reason=NULL WHERE org_id=$1 AND donor_id=$2", [o.id, ids[58]]);
    let day = addDays(civilDay(undefined, "UTC"), 1); while ([0, 6].includes(new Date(day + "T12:00:00Z").getUTCDay())) day = addDays(day, 1);
    const before = mailed.length;
    await call(web, "POST", "/journey-sends/run", o.tok, { now: `${day}T09:30:00Z`, cap: 500 });
    const got = mailed.slice(before);
    ok("FIX-206 §11 an Undo cut off partway, and nobody presses again: the next morning's run mails the person added by hand and none of the 35 still in",
      (await inIt(o, j)) >= 35 && got.length === 1 && got[0].includes(hand), { in: await inIt(o, j), got: got.length, first: got.slice(0, 3) });
    const u = await undo(web, o, id);
    ok("FIX-206 §11 pressed again, all 60 are out", u.body.undone === 60 && (await inIt(o, j)) <= 1, u.body);
  });

  // ── §12 ───────────────────────────────────────────────────────────────────
  const failThreads = async cond => { await q(`CREATE OR REPLACE FUNCTION f206_t() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF ${cond} THEN RAISE EXCEPTION 'a made-up fault'; END IF; RETURN NEW; END $$`);
    await q("DROP TRIGGER IF EXISTS f206_t ON threads"); await q("CREATE TRIGGER f206_t BEFORE INSERT ON threads FOR EACH ROW EXECUTE FUNCTION f206_t()"); };
  await section("§12", async () => {
    const o = await org(), ids = await people(o, 60), j = await journey(o, "Step fails"), k = await journey(o, "Steps fail");
    await failThreads(`NEW.donor_id = '${ids[4]}'`);
    const a = (await call(web, "POST", `/journeys/${j}/batch`, o.tok, { donorIds: ids.slice(0, 10) })).body.batchId, r = await settled(o, a);
    ok("FIX-206 §12 somebody whose start is saved and whose first step can't open is counted as started", r.status === "done" && r.started === 10 && r.skipped === 0 && r.lines.length === 0 && (await inIt(o, j)) === 10, r);
    await failThreads(`NEW.donor_id >= '${ids[30]}'`);
    await call(web, "POST", `/journeys/${k}/batch`, o.tok, { donorIds: ids.slice(10) });
    const b = (await batchOf(o, k)).id, rb = await settled(o, b);
    ok("FIX-206 §12 three in a row still stop the add, and those three are counted as started", rb.status === "stopped" && rb.started === 23 && /27 people weren't reached/.test(rb.sentence) && (await inIt(o, k)) === 23, rb);
    await q("DROP TRIGGER f206_t ON threads");
  });

  // ── §13 ───────────────────────────────────────────────────────────────────
  await section("§13", async () => {
    const o = await org(), ids = await people(o, 60);
    const first = await journey(o, "First one", { steps: [{ type: "follow_up", label: "Call them", offsetDays: 20 }] }), sec = await journey(o, "Second one", { steps: [{ type: "thank", label: "Write to them", offsetDays: 1 }] });
    await settled(o, (await call(web, "POST", `/journeys/${first}/batch`, o.tok, { donorIds: ids })).body.batchId);
    const b = (await call(web, "POST", `/journeys/${sec}/batch`, o.tok, { donorIds: ids })).body.batchId; await settled(o, b);
    await failThreads(`NEW.donor_id = '${ids[4]}'`);
    const u = await undo(web, o, b);
    ok("FIX-206 §13 one person who can't be taken out: the other 59 are, and it says who is left", u.status === 503 && u.body.undone === 59 && (await inIt(o, sec)) === 1
      && u.body.sentence === `Undo took out 59 of 60 people. Person ${ids[4]} is still in Second one, because taking them out failed. Press Undo again to try again.`, { u: u.body, left: await inIt(o, sec) });
    ok("FIX-206 §13 the add stays open to press again", (await read(o, b)).canUndo === true);
    await failThreads(`NEW.donor_id < '${ids[0]}'`);
    const v = await undo(web, o, b);
    ok("FIX-206 §13 pressed once that person can be saved, it says all 60", v.status === 200 && v.body.sentence === "60 people were taken out of Second one." && (await inIt(o, sec)) === 0, v.body);
    await q("DROP TRIGGER f206_t ON threads");
  });

  // ── §14 ───────────────────────────────────────────────────────────────────
  await section("§14", async () => {
    const o = await org(), ids = await people(o, 10), [A, B, D] = [await journey(o, "Aone", { exclusive: true, priority: 5 }), await journey(o, "Btwo", { exclusive: true, priority: 10 }), await journey(o, "Dthree", { exclusive: true, priority: 90 })];
    const add = async j => { const id = (await call(web, "POST", `/journeys/${j}/batch`, o.tok, { donorIds: ids })).body.batchId; await settled(o, id); return id; };
    const a = await add(A), b = await add(B), d = await add(D);
    await undo(web, o, b); await undo(web, o, d);
    const now = [await inIt(o, A), await inIt(o, B), await inIt(o, D)];
    ok("FIX-206 §14 undoing a second add doesn't put people back into a journey whose own add was undone: they go back to the one before it", now.join() === "10,0,0", now);
    ok("FIX-206 §14 the one left out says why, not that a journey that is gone replaced it",
      (await q("SELECT DISTINCT replaced_reason FROM cultivation_plans WHERE org_id=$1 AND template_id=$2", [o.id, B])).map(x => x.replaced_reason).join() === "Stopped when the batch that started it was undone.");
    ok("FIX-206 §14 each has that journey's step open", (await one("SELECT COUNT(*)::int AS n FROM cultivation_plan_steps s JOIN cultivation_plans p ON p.id=s.plan_id JOIN threads t ON t.id=s.thread_id AND t.closed_at IS NULL WHERE p.template_id=$1 AND p.status='active' AND s.status='open'", [A])).n === 10);
    ok("FIX-206 §14 and that one's Undo takes them out", (await undo(web, o, a)).body.undone === 10 && (await one("SELECT COUNT(*)::int AS n FROM cultivation_plans WHERE org_id=$1 AND status='active'", [o.id])).n === 0);
  });

  // ── §15 ───────────────────────────────────────────────────────────────────
  await section("§15", async () => {
    const o = await org(), ids = await people(o, 20), j = await journey(o, "Slow add"), h = await hold(`journey-open:${ids[5]}:${j}`);
    const press = call(web, "POST", `/journeys/${j}/batch`, o.tok, { donorIds: ids }); await held(h);
    const t = await call(web, "POST", "/threads/plan", o.tok, { donorIds: [ids[15]], label: "Call about the gala", due: addDays(civilDay(), 2) });
    await h.release(); await press; const id = (await batchOf(o, j)).id; await settled(o, id);
    // Somebody else's Thread that a journey step let go of is still the add's to clear, whoever's press opened it.
    const s = await one("SELECT s.id, s.thread_id FROM cultivation_plan_steps s JOIN cultivation_plans p ON p.id=s.plan_id WHERE p.batch_id=$1 AND p.donor_id=$2 AND s.status='open'", [id, ids[2]]);
    await q("UPDATE cultivation_plan_steps SET thread_id=NULL WHERE id=$1", [s.id]); await q("UPDATE threads SET created_by=$2 WHERE id=$1", [s.thread_id, `u_${o.id}`]);
    const u = await undo(web, o, id), left = await q("SELECT donor_id, next_step_label FROM threads WHERE org_id=$1 AND closed_at IS NULL", [o.id]);
    ok("FIX-206 §15 a call somebody planned while the add ran is still there after Undo, and nothing of the add's is", t.status < 300 && u.body.undone === 20 && left.length === 1 && left[0].donor_id === ids[15] && left[0].next_step_label === "Call about the gala", { t: t.body, u: u.body, left });
  });

  // ── §16 ───────────────────────────────────────────────────────────────────
  await section("§16", async () => {
    const o = await org(), ids = await people(o, 3), j = await journey(o, "Every year"), [, m, d] = civilDay(undefined, "UTC").split("-").map(Number);
    await q("UPDATE cultivation_templates SET trigger_key='yearly_date', trigger_filters=$2::jsonb WHERE id=$1", [j, JSON.stringify({ month: m, day: d })]);
    await q("UPDATE orgs SET run_background_work=TRUE WHERE id=$1", [o.id]);
    const w = await boot("worker", { DISABLE_BACKGROUND_TICKS: "" });
    await until(async () => (await q("SELECT 1 FROM job_schedule WHERE name='runJourneySweep'")).length, 10000);
    await q("UPDATE job_schedule SET next_run_at=NOW() WHERE name='runJourneySweep'");
    await until(async () => (await one("SELECT COUNT(*)::int AS n FROM cultivation_plan_steps WHERE org_id=$1 AND status='open'", [o.id])).n === ids.length, 25000);
    const rows = async () => q("SELECT user_id, action, entity_type FROM fin_audit_log WHERE org_id=$1 AND actor_kind='system'", [o.id]);
    await until(async () => (await rows()).some(x => /ran/i.test(x.action)), 5000);
    const log = await rows();
    ok("FIX-206 §16 the hourly check's own rows still carry its name", log.length > 0 && log.every(x => x.user_id === "system:job:runJourneySweep") && log.some(x => /ran/i.test(x.action)), log);
    await kill(w);
  });

  await db.end(); await H.closeDb();
})().catch(e => ok("FIX-206 ran to the end", false, String(e && e.stack || e).slice(0, 600))).finally(async () => {
  if (process.env.FIX206_LOGS) for (const p of kids) require("fs").appendFileSync(process.env.FIX206_LOGS, p.log() + "\n=====\n");
  for (const p of kids) await kill(p).catch(() => {});
  await admin(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`).catch(() => {});
  process.disconnect(); process.exit(0);
});
