// tests/auto1/wholeStep.js · FIX-258. A JOURNEY'S STEP OPENS, FINISHES AND MOVES ON IN ONE SAVE, AND STEWARD NEVER EMAILS SOMEBODY
// WHOSE STEP A PERSON ALREADY FINISHED OR SKIPPED. Touches the promises INV-6 and INV-12; no sentence of theirs changes.
//
// Part of tests/auto1-send.test.js, in a process of its own: it kills servers, on a database nobody else uses, with a mail sink of its
// own. The journey is "Send a spring note" (an email that sends itself on the next weekday morning), then "Ask how it went".
//   §7  a step opening is cut off after each save: it is open whole, or not at all. And the Undo of that add leaves nothing
//   §8  the five ways to finish a step (Done, the tick, the step's own Done, Skip, Dismiss), cut off as its Thread closes, before the
//       save and after it: the next step is there, no email goes, and a Done's Undo puts everything back
//   §9  the automatic email, cut off at each save after it went and while it was going: one email, one line, and nobody is stuck
//   §10 a sooner journey takes the Thread over, cut off at each save
//   §11 no stop: what a person reads when they finished first, when it may have gone, and when a save fails
//   §12 what a door that moves no journey leaves (bulk Done), and who the check leaves alone
//   §14 an email's own row outlives its step: a step that opens again, an add undone after an email that may have gone, and a send run
//       that meets an Undo half saved
//   §13 three connections (one a request) are enough for every one of these, and ten people at once all land; a press keeps one
//       connection, so somebody's slow save never makes the others wait for it
// A stop that never happened fails here: each one checks that its server really died (SIGKILL).
// Proven able to fail: docs/history/FIX-258.md has the counts on main and with each part taken out.
"use strict";
const { spawn, execFileSync } = require("child_process");
const fs = require("fs"), http = require("http"), os = require("os"), path = require("path");
const { Client, Pool } = require("pg");
const bcrypt = require("bcryptjs");
const clock = require("../clock");

const ROOT = path.join(__dirname, "..", "..");
const DB = `steward_f258_${Math.random().toString(36).slice(2, 8)}`;
const ADMIN_URL = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
const URL_ = ADMIN_URL.replace(/\/[^/?]+(\?|$)/, `/${DB}$1`);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const admin = async sql => { const c = new Client({ connectionString: ADMIN_URL, ssl: false }); await c.connect(); try { await c.query(sql); } finally { await c.end(); } };
const ok = (name, cond, extra) => process.send({ name, cond: !!cond, extra: extra === undefined ? undefined : JSON.stringify(extra).slice(0, 700) });
const PW = "loadtest1234", hash = bcrypt.hashSync(PW, 4);
const kids = new Set();

// The mail company: counts what it was asked to send, and sends nothing. `meet` is called instead of answering.
const mailed = [], meet = new Map();
let sinkPort = 0;
const sink = http.createServer((req, res) => {
  let body = ""; req.on("data", c => (body += c));
  req.on("end", () => {
    let to = ""; try { to = [].concat(JSON.parse(body).to || []).join(); } catch { /* not json */ }
    mailed.push(to);
    const how = [...meet].find(([who]) => to.includes(who));
    if (how) { meet.delete(how[0]); return how[1](res); }
    res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ id: `sink_${mailed.length}` }));
  });
});

async function boot(extra = {}) {
  const [port, dead] = await require("../lib/freePorts")(2), arm = path.join(os.tmpdir(), `f258-${process.pid}-${port}`);
  const child = spawn(process.execPath, ["server.js"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env,
    DATABASE_URL: URL_, DB_SSL: "disable", PORT: String(port), STEWARD_PROCESS: "web", TEST_MODE: "1", DISABLE_RATE_LIMIT: "1", DISABLE_BACKGROUND_TICKS: "1", SESSION_CACHE_TTL_MS: "0",
    JWT_SECRET: process.env.JWT_SECRET || "local-test-secret", STEWARD_CREDENTIAL_KEY: process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789",
    RESEND_API_KEY: "re_dummy_local", RESEND_BASE_URL: `http://localhost:${sinkPort}`, FOUNDER_EMAIL: "ops@fleet.test",
    STRIPE_API_BASE: `http://localhost:${dead}`, STRIPE_BILLING_API_BASE: `http://localhost:${dead}`, SENTRY_DSN: "",
    KILL_AT_COMMIT: arm, NODE_OPTIONS: `-r ${path.join(__dirname, "..", "lib", "killAtCommit.js")}`, ...extra } });
  const s = { child, log: "", arm: a => fs.writeFileSync(arm, JSON.stringify(a)), exited: null };
  for (const io of [child.stdout, child.stderr]) io.on("data", d => { s.log += d; });
  s.exited = new Promise(r => child.once("exit", r));
  s.end = async () => { if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL"); await s.exited; kids.delete(s); fs.rmSync(arm, { force: true }); };
  s.died = async () => { await Promise.race([s.exited, sleep(8000)]); return child.signalCode === "SIGKILL"; };
  s.call = async (method, p, body, tok) => {
    try {
      const r = await fetch(`http://localhost:${port}${p}`, { method, headers: { "Content-Type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(40000) });
      return { status: r.status, body: await r.json().catch(() => null) };
    } catch (e) { return { status: "no answer", body: null, why: String((e.cause && e.cause.code) || e.message) }; }
  };
  kids.add(s);
  for (let i = 0; i < 480; i++) {
    if (s.log.includes("[port] not ours")) { await s.end(); return boot(extra); }   // somebody took it first, and would answer for this one
    if (s.log.includes(`running on port ${port}`) && (await fetch(`http://localhost:${port}/ready`).catch(() => null))?.status === 200) return s;
    if (child.exitCode !== null) break;
    await sleep(100);
  }
  throw new Error(`the server did not start: ${s.log.slice(-1200)}`);
}

const db = new Pool({ connectionString: URL_, ssl: false, max: 8 });
db.on("error", () => {});   // the DROP at the end closes connections the pool is still letting go of
const q = (sql, args) => db.query(sql, args).then(r => r.rows);
const MAIL_TYPES = require("../../server/mail/mailTypes").TYPES.map(t => t.key);

// An organization of its own with one person (or `people`), the journey, and the server that is going to be stopped.
let made = 0;
async function world(tag, { auto = true, people = 1, server = null } = {}) {
  const org = `org_f258_${++made}`, w = { tag, org, s: server || await boot(), day: 0 };
  const mail = i => `${org}-p${i}@people.test`;
  await q("INSERT INTO orgs (id,name,org_slug,onboarding_complete,onboarded_at,subscription_status,plan,timezone,timezone_confirmed_at,receipt_address,emails_enabled) VALUES ($1,$1,$2,1,NOW(),'active','team','America/New_York',NOW(),'1 Main St, Town, NY 10001',true)", [org, org.replace(/_/g, "-")]);
  await q("INSERT INTO org_mail_types (org_id,type_key,is_on,audience,set_at,created_by) SELECT $1,k,true,'everyone',NOW(),'system:test' FROM unnest($2::text[]) k", [org, MAIL_TYPES]);
  await q("INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Rae Dunn','admin')", [`u_${org}`, org, `${org}@fleet.test`, hash]);
  for (let i = 1; i <= people; i++) await q("INSERT INTO donors (id,org_id,name,email,phone,created_by,created_by_name,auto_email) VALUES ($1,$2,$3,$4,'555-0101','system:test','t',true)", [`${org}_p${i}`, org, `Nora Vale ${i}`, mail(i)]);
  w.who = `${org}_p1`;
  w.login = async () => { w.tok = (await w.s.call("POST", "/auth/login", { email: `${org}@fleet.test`, password: PW })).body.token; };
  w.api = (m, p, b) => w.s.call(m, p, b, w.tok);
  await w.login();
  const made1 = await w.api("POST", "/email-templates", { starterKey: "first_gift_welcome" }), t = (made1.body || {}).template;
  if (!t) throw new Error(`the template was not made: ${made1.status} ${JSON.stringify(made1.body)} ${w.s.log.slice(-1500)}`);
  await w.api("PUT", `/email-templates/${t.id}`, { subject: "Hello {{first_name}}", publish: true });
  const journey = (id, name, steps) => q("INSERT INTO cultivation_templates (id,org_id,name,steps,trigger_key,journey_enabled,ever_enabled,created_by,created_by_name) VALUES ($1,$2,$3,$4::jsonb,'by_hand',true,true,'system:test','t')", [`${id}_${org}`, org, name, JSON.stringify(steps)]);
  await journey("jA", "Spring note", [{ type: "send", label: "Send a spring note", offsetDays: 0, draft: `template:${t.id}` }, { type: "follow_up", label: "Ask how it went", offsetDays: 14 }]);
  await journey("jB", "Tour visit", [{ type: "follow_up", label: "Plan the tour", offsetDays: 30 }, { type: "follow_up", label: "Say how the tour went", offsetDays: 60 }]);
  await journey("jC", "Second note", [{ type: "send", label: "Send a second note", offsetDays: 0, draft: `template:${t.id}` }]);
  for (const j of auto ? ["jA", "jC"] : []) { const a = await w.api("POST", `/journeys/${j}_${org}/steps/0/auto`, { on: true, confirm: true }); if (a.status !== 200) throw new Error(`auto: ${JSON.stringify(a)} ${w.s.log.slice(-800)}`); }
  // An INSERT must be this organization's: a booting server writes its fixture organization's drafts. The UPDATEs here name a row by its id.
  w.arm = how => w.s.arm(/^INSERT/.test(Object.values(how)[0]) ? { ...how, only: org } : how);
  w.add = (j = "jA", ids = [w.who]) => w.api("POST", `/journeys/${j}_${org}/apply`, { donorIds: ids, joinOthers: true });
  w.mails = (i = 1) => mailed.filter(m => m.includes(mail(i))).length;
  w.mail = mail;
  // The person's journeys as they are saved.
  w.now = async (who = w.who) => {
    const steps = await q(`SELECT s.id, s.label, s.status, s.thread_id, s.skip_reason, s.draft_kind, t.closed_at AS shut, t.next_step_label AS said,
        (SELECT status || COALESCE(':' || split_part(error, ':', 1), '') FROM journey_sends j WHERE j.step_id = s.id) AS send, (SELECT status FROM milestone_drafts m WHERE m.milestone_key = 'journey-step:' || s.id) AS draft,
        (SELECT COUNT(*)::int FROM interactions i WHERE i.metadata->>'line_key' = 'journey-step:' || s.id) AS lines
      FROM cultivation_plan_steps s JOIN cultivation_plans p ON p.id = s.plan_id LEFT JOIN threads t ON t.id = s.thread_id WHERE p.donor_id = $1 ORDER BY p.template_name, s.seq`, [who]);
    const threads = await q("SELECT id, next_step_label AS label FROM threads WHERE donor_id=$1 AND closed_at IS NULL", [who]);
    const notes = (await q("SELECT note FROM interactions WHERE donor_id=$1 ORDER BY created_at, id", [who])).map(r => r.note);
    const tasks = await q("SELECT id, title, thread_id FROM tasks WHERE donor_id=$1 AND COALESCE(done,0)=0 AND voided_at IS NULL", [who]);
    return { steps, threads, notes, tasks, is: Object.fromEntries(steps.map(s => [s.label, s.status])) };
  };
  // What must hold after any stop: the open step, its Thread, its line and its email or draft agree, and no Thread is anybody's orphan.
  w.agree = n => {
    const off = [], open = n.steps.filter(s => s.status === "open");
    for (const s of open) {
      if (!s.thread_id || s.shut || s.said !== s.label) off.push(`${s.label} is open and its Thread isn't`);
      if (s.lines !== 1) off.push(`${s.label} has ${s.lines} lines`);
      if (s.draft_kind && !s.send && !s.draft) off.push(`${s.label} has neither an email nor a draft`);
    }
    for (const t of n.threads) if (!open.some(s => s.thread_id === t.id)) off.push(`"${t.label}" is on the list and no step is open for it`);
    if (n.threads.length !== n.tasks.length) off.push(`${n.threads.length} on the list, ${n.tasks.length} tasks`);
    return off;
  };
  // The server is gone: another one starts, a quarter of an hour passes, and the hourly check comes round.
  w.restart = async () => { const died = await w.s.died(); await w.s.end(); w.s = await boot(); await w.login(); return died; };
  w.later = async (min = 15, run = q) => {
    for (const [t, c] of [["cultivation_plans", "created_at"], ["threads", "closed_at"], ["cultivation_plan_steps", "closed_at"], ["journey_sends", "updated_at"], ["journey_sends", "sent_at"]])
      await run(`UPDATE ${t} SET ${c} = ${c} - $2 * INTERVAL '1 minute' WHERE org_id=$1`, [org, min]);
  };
  w.check = async () => { await w.later(); return w.api("POST", "/journeys/run-sweep", {}); };
  // The next `n` weekday mornings at 9:30 in New York, each with its send run and its check.
  w.mornings = async (n = 1) => {
    while (n > 0) {
      const d = new Date(clock.testNow()); d.setUTCDate(d.getUTCDate() + ++w.day);
      const day = clock.civilDay(d, "America/New_York"), wd = new Date(`${day}T12:00:00Z`).getUTCDay();
      if (wd === 0 || wd === 6) continue;
      n--;
      await w.api("POST", "/journey-sends/run", { now: at(day) });
      await w.api("POST", "/journeys/run-sweep", {});
    }
  };
  w.end = () => w.s.end();
  return w;
}
// 9:30 that morning in New York.
const at = day => [13, 14].map(h => new Date(`${day}T${h}:30:00Z`)).find(d => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(d) === "09").toISOString();
const tidy = n => ({ is: n.is, threads: n.threads.map(t => t.label), sends: n.steps.map(s => s.send), drafts: n.steps.map(s => s.draft), notes: n.notes.map(x => x.slice(0, 110)) });
const SPRING = "Send a spring note", ASK = "Ask how it went", TOUR = "Plan the tour";
const DONE_LINE = "Journey email not sent automatically: the step was already done.", SKIP_LINE = "Journey email not sent automatically: the step was already skipped.";
const MAY = "Steward may have sent the email for this step. The email service didn't confirm it, so check with them before you write again.";

// Where a save can be cut. Each says "after this is saved"; in one save they are all the same moment.
const THREAD = "INSERT INTO threads", STEP = "UPDATE cultivation_plan_steps SET status='open'", LINE = "INSERT INTO interactions[\\s\\S]*journey-step:", SEND = "INSERT INTO journey_sends", DRAFT = "INSERT INTO milestone_drafts";
const SHUT = "UPDATE threads\\s+SET closed_at\\s*=\\s*NOW", STEPDONE = "UPDATE cultivation_plan_steps SET status=(\\$1|'done')", MAILLINE = "INSERT INTO interactions[\\s\\S]*journey_auto", WENT = "UPDATE journey_sends SET status='sent'";

const cases = [];
const it = (name, fn) => cases.push({ name, fn });

// ── §7 opening ─────────────────────────────────────────────────────────────
for (const [what, stop, auto] of [["its Thread", THREAD, true], ["the step", STEP, true], ["its line", LINE, true], ["its email", SEND, true], ["its Thread, draft only", THREAD, false], ["its draft", DRAFT, false]])
  it(`§7 opening, cut off after ${what} is saved`, async name => {
    const w = await world(name, { auto });
    w.arm({ after: stop });
    await w.add();
    ok(`${name}: the server really died`, await w.restart());
    const cut = await w.now();
    ok(`${name}: the step, its Thread, its line and its ${auto ? "email" : "draft"} agree`, cut.steps.length === 2 && !w.agree(cut).length, { off: w.agree(cut), ...tidy(cut) });
    await w.check();
    const then = await w.now();
    ok(`${name}: one check later the first step is open, once, whole`, then.is[SPRING] === "open" && then.is[ASK] === "pending" && !w.agree(then).length && (auto ? /^scheduled/.test(then.steps[0].send) : then.steps[0].draft === "pending_review"), tidy(then));
    await w.mornings(3);
    const end = await w.now();
    ok(`${name}: three mornings later ${auto ? "one email went and the next step is open" : "no email went, and the draft waits for a person"}`, w.mails() === (auto ? 1 : 0) && end.is[auto ? ASK : SPRING] === "open" && !w.agree(end).length, { mails: w.mails(), ...tidy(end) });
    await w.end();
  });
it("§7 opening, cut off, and the add is undone", async name => {
  const w = await world(name);
  w.arm({ after: THREAD }); await w.add();
  ok(`${name}: the server really died`, await w.restart());
  const [p] = await q("SELECT id FROM cultivation_plans WHERE org_id=$1", [w.org]);
  const un = await w.api("POST", `/journeys/jA_${w.org}/apply/undo`, { planIds: [p.id] }), n = await w.now();
  ok(`${name}: "1 person was taken back out", and nothing is left on the list, the timeline or waiting to send`, un.status === 200 && /^1 person was taken back out/.test(un.body.sentence)
    && !n.steps.length && !n.threads.length && !n.tasks.length && !n.notes.some(x => /^Journey step/.test(x)) && !(await q("SELECT 1 FROM journey_sends WHERE org_id=$1 AND status='scheduled' AND step_id IN (SELECT id FROM cultivation_plan_steps)", [w.org])).length, { said: un.body, ...tidy(n) });
  await w.mornings(2);
  ok(`${name}: and nobody is emailed`, w.mails() === 0, w.mails());
  await w.end();
});

// ── §8 finishing ───────────────────────────────────────────────────────────
const DOORS = {
  Done: { ask: n => [`/threads/${n.threads[0].id}/done`, {}], undo: n => [`/threads/${n.steps[0].thread_id}/done`, { done: false }], ends: "done" },
  "the tick": { ask: n => [`/tasks/${n.tasks[0].id}/complete`, { done: true }], undo: (n, was) => [`/tasks/${was.tasks[0].id}/complete`, { done: false }], ends: "done" },
  "the step's own Done": { ask: n => [`/plan-steps/${n.steps[0].id}/done`, { note: "Wrote to them" }], undo: n => [`/plan-steps/${n.steps[0].id}/reopen`, {}], ends: "done" },
  Skip: { ask: n => [`/plan-steps/${n.steps[0].id}/skip`, { reason: "Not now" }], ends: "skipped" },
  Dismiss: { ask: n => [`/threads/${n.threads[0].id}/dismiss`, { reason: "handled_outside" }], ends: "skipped" },
};
for (const [door, d] of Object.entries(DOORS)) {
  it(`§8 ${door}, cut off as the Thread closes`, async name => {
    const w = await world(name); await w.add();
    const was = await w.now();
    w.arm({ after: SHUT });
    const r = await w.api("POST", ...d.ask(was));
    ok(`${name}: the server really died, and nobody was told it was done`, (await w.restart()) && r.status === "no answer", r);
    const cut = await w.now();
    ok(`${name}: the step reads ${d.ends} and the next one is open, whole`, cut.is[SPRING] === d.ends && cut.is[ASK] === "open" && !w.agree(cut).length, { off: w.agree(cut), ...tidy(cut) });
    await w.check(); await w.mornings(3);
    const end = await w.now();
    ok(`${name}: three mornings later no email went, and the timeline says why`, w.mails() === 0 && end.is[SPRING] === d.ends && end.is[ASK] === "open" && !w.agree(end).length && end.notes.includes(d.ends === "done" ? DONE_LINE : SKIP_LINE), { mails: w.mails(), ...tidy(end) });
    if (d.undo) {
      const u = await w.api("POST", ...d.undo(end, was)), back = await w.now();
      ok(`${name}: its Undo opens the step again and the next one waits, with no line left`, u.status === 200 && back.is[SPRING] === "open" && back.is[ASK] === "pending" && back.threads.length === 1 && back.threads[0].label === SPRING
        && !back.notes.some(x => x.startsWith(`Journey step: ${ASK}`)), { said: u.body && (u.body.sentence || u.body.error), ...tidy(back) });
    }
    await w.end();
  });
  it(`§8 ${door}, cut off before the save`, async name => {
    const w = await world(name); await w.add();
    w.arm({ before: SHUT });
    const r = await w.api("POST", ...d.ask(await w.now()));
    ok(`${name}: the server really died`, (await w.restart()) && r.status === "no answer", r);
    const cut = await w.now();
    ok(`${name}: nothing changed: the step is open, whole`, cut.is[SPRING] === "open" && cut.is[ASK] === "pending" && !w.agree(cut).length && !(await q("SELECT 1 FROM write_effects WHERE org_id=$1", [w.org])).length, { off: w.agree(cut), ...tidy(cut) });
    const again = await w.api("POST", ...d.ask(cut)), n = await w.now();
    ok(`${name}: pressed again, it is ${d.ends} and the next one is open`, again.status === 200 && n.is[SPRING] === d.ends && n.is[ASK] === "open" && !w.agree(n).length, { again: again.status, ...tidy(n) });
    await w.end();
  });
}
for (const [what, stop] of [["the step is done", STEPDONE], ["the next Thread is made", THREAD], ["the next step is open", STEP]])
  it(`§8 Done, cut off after ${what}`, async name => {
    const w = await world(name); await w.add();
    const was = await w.now();
    w.arm({ after: stop });
    await w.api("POST", ...DOORS.Done.ask(was));
    ok(`${name}: the server really died`, await w.restart());
    await w.check();
    const n = await w.now();
    ok(`${name}: the next step is open, whole`, n.is[SPRING] === "done" && n.is[ASK] === "open" && !w.agree(n).length, { off: w.agree(n), ...tidy(n) });
    const u = await w.api("POST", ...DOORS.Done.undo(n)), back = await w.now();
    ok(`${name}: and its Undo takes everything back`, u.status === 200 && back.is[SPRING] === "open" && back.is[ASK] === "pending" && !w.agree(back).length, { said: u.body && u.body.sentence, ...tidy(back) });
    await w.end();
  });

// ── §9 the email that sends itself ─────────────────────────────────────────
for (const [what, stop] of [["it is saved as sent", WENT], ["its line is saved", MAILLINE], ["the Thread closes", SHUT], ["the step is done", STEPDONE]])
  it(`§9 the automatic email, cut off after ${what}`, async name => {
    const w = await world(name); await w.add();
    w.arm({ after: stop });
    await w.mornings(1);
    ok(`${name}: the server really died`, await w.restart());
    await w.check(); await w.mornings(3);
    const n = await w.now(), line = n.notes.findIndex(x => /sent automatically, turned on by Rae Dunn/.test(x)), next = n.notes.findIndex(x => x.startsWith(`Journey step: ${ASK}`));
    ok(`${name}: one email, one line, and the next step is open`, w.mails() === 1 && n.is[SPRING] === "done" && n.is[ASK] === "open" && !w.agree(n).length && n.notes.filter(x => /sent automatically/.test(x)).length === 1, { mails: w.mails(), off: w.agree(n), ...tidy(n) });
    ok(`${name}: the email's line comes before the next step's`, line >= 0 && next > line, tidy(n));
    await w.end();
  });
it("§9 the automatic email, cut off while it was going", async name => {
  const w = await world(name); await w.add();
  meet.set(w.mail(1), () => { w.s.child.kill("SIGKILL"); });
  await w.mornings(1);
  ok(`${name}: the server really died`, await w.restart());
  await w.api("POST", "/journey-sends/run", {});
  ok(`${name}: a minute later nothing is said yet: it may still be going`, !(await w.now()).notes.includes(MAY));
  await w.check(); await w.mornings(3);
  const n = await w.now();
  ok(`${name}: it never goes again, and one line says to check with them first`, w.mails() === 1 && n.notes.filter(x => x === MAY).length === 1 && n.steps[0].send === "failed:unsure" && n.is[SPRING] === "open" && !w.agree(n).length, { mails: w.mails(), ...tidy(n) });
  await w.api("POST", ...DOORS.Done.ask(n)); await w.add("jC"); await w.mornings(2);
  ok(`${name}: and it counts as this week's email: another journey doesn't write to them the next day`, w.mails() === 1 && (await q("SELECT reason FROM journey_sends WHERE org_id=$1 AND template_id LIKE 'jC%'", [w.org])).map(r => r.reason).join() === "touched_this_week", { mails: w.mails(), sends: await q("SELECT status, reason FROM journey_sends WHERE org_id=$1", [w.org]) });
  await w.end();
});

// ── §10 a sooner journey takes over ────────────────────────────────────────
for (const [what, stop] of [["the Thread has the new words", "UPDATE threads SET next_step_type"], ["the other step waits", "SET status='pending', thread_id=NULL"], ["the sooner step is open", STEP]])
  it(`§10 a sooner journey takes the Thread over, cut off after ${what}`, async name => {
    const w = await world(name); await w.add("jB");
    w.arm({ after: stop }); await w.add("jA");
    ok(`${name}: the server really died`, await w.restart());
    await w.check();
    const n = await w.now();
    ok(`${name}: the sooner step is open and the other waits`, n.is[SPRING] === "open" && n.is[TOUR] === "pending" && n.threads.length === 1 && !w.agree(n).length, { off: w.agree(n), ...tidy(n) });
    await w.api("POST", ...DOORS.Done.ask(n));
    const then = await w.now();
    ok(`${name}: Done finishes that step, and never the one nobody did`, then.is[SPRING] === "done" && then.is[TOUR] !== "done", tidy(then));
    await w.end();
  });

// ── §11 no stop ────────────────────────────────────────────────────────────
// A write that fails every time, for this organization only.
const refuse = async (w, table, when = "true") => {
  const f = `${w.org}_no_${table}`;
  await q(`CREATE FUNCTION ${f}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.org_id = '${w.org}' AND (${when}) THEN RAISE EXCEPTION 'refused for a test'; END IF; RETURN NEW; END $$`);
  await q(`CREATE TRIGGER ${f} BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION ${f}()`);
  return () => q(`DROP TRIGGER ${f} ON ${table}`);
};
for (const [door, d] of Object.entries(DOORS))
  it(`§11 ${door} before the email goes`, async name => {
    const w = await world(name); await w.add();
    const r = await w.api("POST", ...d.ask(await w.now()));
    await w.mornings(1);
    const n = await w.now();
    ok(`${name}: no email goes, and the line never says the step is still on the Thread`, r.status === 200 && w.mails() === 0 && n.is[SPRING] === d.ends && n.notes.includes(d.ends === "done" ? DONE_LINE : SKIP_LINE) && !n.notes.some(x => /stays on the Thread/.test(x)), { status: r.status, mails: w.mails(), ...tidy(n) });
    await w.end();
  });
it("§11 the email gave its place to a sooner step", async name => {
  const w = await world(name); await w.add();
  await q("UPDATE cultivation_plan_steps SET due_date=(due_date::date + 20)::text WHERE org_id=$1 AND label=$2", [w.org, SPRING]);
  await w.add("jC"); await q("DELETE FROM journey_sends WHERE org_id=$1 AND template_id LIKE 'jC%'", [w.org]);
  await w.mornings(1);
  const n = await w.now();
  ok(`${name}: it waits, and the line says so`, n.is[SPRING] === "pending" && w.mails() === 0 && n.notes.includes("Journey email not sent automatically: another step comes first for them. When this one's turn comes, it waits as a draft for you to send."), tidy(n));
  await w.api("POST", ...DOORS.Done.ask(n));
  const then = await w.now();
  ok(`${name}: and when its turn comes it is the draft it said`, then.is[SPRING] === "open" && then.steps.find(s => s.label === SPRING).draft === "pending_review" && !w.agree(then).length, tidy(then));
  await w.end();
});
it("§11 the mail company never answers", async name => {
  const w = await world(name); await w.add();
  meet.set(w.mail(1), res => res.destroy());
  await w.mornings(3);
  const n = await w.now();
  ok(`${name}: it isn't tried again, and the timeline says to check with them`, w.mails() === 1 && n.notes.filter(x => x === MAY).length === 1 && n.is[SPRING] === "open", { mails: w.mails(), ...tidy(n) });
  await w.end();
});
it("§11 the email can't be scheduled", async name => {
  const w = await world(name); const undo = await refuse(w, "journey_sends");
  await w.add();
  const n = await w.now();
  ok(`${name}: the step opens with a draft for a person instead`, n.is[SPRING] === "open" && n.steps[0].draft === "pending_review" && !n.steps[0].send && !w.agree(n).length, tidy(n));
  await undo(); await w.end();
});
it("§11 neither the email nor the draft can be written", async name => {
  const w = await world(name);
  await q("UPDATE cultivation_templates SET steps=(SELECT jsonb_agg(e ORDER BY n DESC) FROM jsonb_array_elements(steps) WITH ORDINALITY x(e,n)) WHERE id=$1", [`jA_${w.org}`]);   // the plain step first, then the email
  await q("UPDATE cultivation_templates SET steps=jsonb_set(jsonb_set(steps,'{0,offsetDays}','0'),'{1,offsetDays}','1') WHERE id=$1", [`jA_${w.org}`]);
  await w.add();
  const a = await refuse(w, "journey_sends"), b = await refuse(w, "milestone_drafts");
  const r = await w.api("POST", ...DOORS.Done.ask(await w.now())), n = await w.now();
  ok(`${name}: she reads "Done: Ask how it went.", that step is done, and the next one waits rather than open with nothing`, r.status === 200 && r.body.sentence === `Done: ${ASK}.` && n.is[ASK] === "done" && n.is[SPRING] === "pending" && !n.threads.length && !n.notes.some(x => x.startsWith(`Journey step: ${SPRING}`)), { said: r.body, ...tidy(n) });
  await a(); await b(); await w.check();
  const then = await w.now();
  ok(`${name}: the next check opens it with its draft or its email`, then.is[SPRING] === "open" && !w.agree(then).length, tidy(then));
  await w.end();
});
for (const [door, d] of Object.entries(DOORS))
  it(`§11 ${door}, and the journey can't move on`, async name => {
    const w = await world(name); await w.add();
    const before = await w.now(), undo = await refuse(w, "threads");
    const r = await w.api("POST", ...d.ask(before)), n = await w.now();
    ok(`${name}: she is told nothing was saved, and nothing was`, r.status === 500 && r.body.sentence === "Steward couldn't save that, so nothing changed. Try again in a moment." && JSON.stringify(n) === JSON.stringify(before)
      && !(await q("SELECT 1 FROM write_effects WHERE org_id=$1", [w.org])).length, { status: r.status, said: r.body, ...tidy(n) });
    await undo();
    ok(`${name}: pressed again, it is saved`, (await w.api("POST", ...d.ask(n))).status === 200 && (await w.now()).is[ASK] === "open");
    await w.end();
  });
it("§11 a line that can't be saved", async name => {
  const w = await world(name); await w.add();
  const undo = await refuse(w, "interactions", "NEW.type = 'email' OR NEW.metadata->>'via' = 'journey_step'");
  await w.mornings(2);
  const n = await w.now();
  ok(`${name}: never keeps the step stuck or sends the email twice`, w.mails() === 1 && n.is[SPRING] === "done" && n.is[ASK] === "open" && n.threads.length === 1, { mails: w.mails(), ...tidy(n) });
  await undo(); await w.end();
});

// ── §12 a door that moves no journey, and who is left alone ────────────────
it("§12 bulk Done", async name => {
  const w = await world(name, { people: 2 }); await w.add("jA", [w.who, `${w.org}_p2`]);
  const was = [await w.now(), await w.now(`${w.org}_p2`)];
  const r = await w.api("POST", "/tasks/bulk", { action: "done", ids: was.map(n => n.tasks[0].id) });
  await w.mornings(1);
  const n = await w.now();
  ok(`${name}: no email goes, and the journey moves on`, r.status === 200 && w.mails() + w.mails(2) === 0 && n.is[SPRING] === "done" && n.is[ASK] === "open" && n.notes.includes(DONE_LINE) && !w.agree(n).length, { status: r.status, said: r.body, ...tidy(n) });
  const u = await w.api("POST", `/tasks/${was[0].tasks[0].id}/complete`, { done: false }), back = await w.now();
  ok(`${name}: taken back after that, the step is open and the next one waits`, u.status === 200 && back.is[SPRING] === "open" && back.is[ASK] === "pending" && back.threads.length === 1, { said: u.body && u.body.sentence, ...tidy(back) });
  await w.end();
});
it("§12 who the check leaves alone", async name => {
  const w = await world(name, { people: 6 }), ids = [1, 2, 3, 4, 5, 6].map(i => `${w.org}_p${i}`);
  await w.add("jA", ids);
  // In one save, the pause too: adding them asks for a check of its own a moment later, and on a slow machine that check came
  // while these were half written and the journey still ran, and rightly moved people on.
  const c = await db.connect(), put = (sql, args) => c.query(sql, args);
  try {
    await put("BEGIN");
    await put("UPDATE threads SET closed_at=NOW(), close_kind='dismissed', close_reason='done' WHERE org_id=$1", [w.org]);   // as an older version left it
    await put("UPDATE journey_sends SET send_on='2999-01-01' WHERE org_id=$1", [w.org]);
    await w.later(15, put);
    await put("UPDATE threads SET closed_at=NOW() - INTERVAL '3 days' WHERE donor_id=$1", [ids[1]]);
    await put("UPDATE donors SET deleted_at=NOW() WHERE id=$1", [ids[2]]);
    await put("UPDATE threads SET closed_at=NOW() WHERE donor_id=$1", [ids[3]]);
    await put("INSERT INTO threads (id,org_id,donor_id,next_step_type,next_step_label,due_date,opened_on,created_by,created_by_name) VALUES ($1,$2,$3,'follow_up','Her own plan','2999-01-01','2026-01-01','system:test','t')", [`th_${w.org}`, w.org, ids[4]]);
    await put("UPDATE threads SET close_reason='no_longer_prospect' WHERE donor_id=$1", [ids[5]]);
    await put("UPDATE cultivation_templates SET journey_enabled=false WHERE id=$1", [`jA_${w.org}`]);
    await put("COMMIT");
  } finally { c.release(true); }
  const sweep = () => w.api("POST", "/journeys/run-sweep", {}), is = async i => (await w.now(ids[i])).is;
  await sweep();
  ok(`${name}: nobody in a paused journey is moved`, (await is(0))[SPRING] === "open", await is(0));
  await q("UPDATE cultivation_templates SET journey_enabled=true WHERE id=$1", [`jA_${w.org}`]); await sweep();
  const got = await Promise.all(ids.map((_, i) => is(i)));
  ok(`${name}: one whose step closed an hour ago moves on`, got[0][SPRING] === "done" && got[0][ASK] === "open", got[0]);
  ok(`${name}: three days ago, in the Trash, a moment ago, or with a next step of their own: left as they were`, [1, 2, 3, 4].every(i => got[i][SPRING] === "open" && got[i][ASK] === "pending"), got.slice(1, 5));
  ok(`${name}: one somebody decided against reads skipped, with the reason`, got[5][SPRING] === "skipped" && (await w.now(ids[5])).steps[0].skip_reason === "No longer a prospect", (await w.now(ids[5])).steps[0]);
  await w.end();
});

// ── §13 connections, and many at once ──────────────────────────────────────
it("§13 a server with three connections", async name => {
  const w = await world(name, { people: 6, server: await boot({ DB_POOL_MAX: "3" }) }), ids = [1, 2, 3, 4, 5, 6].map(i => `${w.org}_p${i}`);
  await w.add("jB", ids); await w.add("jA", ids);
  const out = [];
  for (const [i, d] of Object.values(DOORS).entries()) out.push((await w.api("POST", ...d.ask(await w.now(ids[i])))).status);
  await w.mornings(1); await w.check();
  const sixth = await w.now(ids[5]), plans = await q("SELECT id FROM cultivation_plans WHERE org_id=$1 AND template_id LIKE 'jA%'", [w.org]);
  const un = await w.api("POST", `/journeys/jA_${w.org}/apply/undo`, { planIds: plans.map(p => p.id) });
  ok(`${name}: opening, every way to finish, the automatic email, the check and the Undo all end`, out.every(s => s === 200) && sixth.is[SPRING] === "done" && w.mails(6) === 1 && un.status === 200, { out, sixth: tidy(sixth), un: un.body && (un.body.sentence || un.body.error) });
  ok(`${name}: and nobody was kept waiting for a connection`, !/not free after|timeout exceeded when trying to connect|\[conn-rule\]/.test(w.s.log), (w.s.log.match(/.*(not free after|timeout exceeded|conn-rule).*/g) || []).slice(0, 3));
  await w.end();
});
it("§13 two connections, and one Done not finished yet", async name => {
  // Each press keeps one connection. When its turn kept one and its save asked for another, as many people pressing at once as there
  // are connections each waited for the others, and all were told "Steward is busy" (ten people at once, on a slow machine).
  const w = await world(name, { people: 6, server: await boot({ DB_POOL_MAX: "2", WEB_RESERVED_CONNECTIONS: "0" }) }), ids = [1, 2, 3, 4, 5, 6].map(i => `${w.org}_p${i}`);
  await w.add("jA", ids);
  const was = await Promise.all(ids.map(id => w.now(id))), key = `test-hold:journey-close:${ids[5]}`;
  const c = new Client({ connectionString: URL_, ssl: false }); await c.connect();
  await c.query("SELECT pg_advisory_lock(hashtext($1))", [key]);
  const slow = w.api("POST", `/threads/${was[5].threads[0].id}/done`, {});
  const waits = async () => (await q("SELECT 1 FROM pg_locks WHERE locktype='advisory' AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())")).length > 0;
  let met = false; for (let i = 0; i < 100 && !(met = await waits()); i++) await sleep(50);
  const out = [];
  for (const [i, d] of Object.values(DOORS).entries()) out.push((await w.api("POST", ...d.ask(was[i]))).status);
  const still = await waits();
  await c.query("SELECT pg_advisory_unlock(hashtext($1))", [key]); await c.end();
  const end = [await slow, await Promise.all(ids.map(id => w.now(id)))];
  ok(`${name}: everybody else's press is saved meanwhile, and then that one`, met && still && out.every(s => s === 200) && end[0].status === 200 && end[1].every(n => n.is[ASK] === "open" && !w.agree(n).length), { met, still, out, slow: end[0].status, bad: end[1].filter(n => n.is[ASK] !== "open").map(tidy) });
  await w.end();
});
it("§13 ten people at once", async name => {
  const w = await world(name, { people: 10 }), ids = Array.from({ length: 10 }, (_, i) => `${w.org}_p${i + 1}`);
  await w.add("jA", ids);
  const was = await Promise.all(ids.map(id => w.now(id))), doors = Object.values(DOORS);
  const d = new Date(clock.testNow()); do d.setUTCDate(d.getUTCDate() + 1); while ([0, 6].includes(new Date(`${clock.civilDay(d, "America/New_York")}T12:00:00Z`).getUTCDay()));
  const all = await Promise.all([...was.flatMap((n, i) => [w.api("POST", ...doors[i % 5].ask(n)), w.api("POST", ...doors[(i + 1) % 5].ask(n))]),
    w.api("POST", "/journey-sends/run", { now: at(clock.civilDay(d, "America/New_York")) }), w.api("POST", "/journeys/run-sweep", {})]);
  const end = await Promise.all(ids.map(id => w.now(id)));
  ok(`${name}: pressed twice each, beside the send run and the check: no error, and everybody is on the next step, whole`, all.every(r => r.status < 500) && end.every(n => n.is[ASK] === "open" && ["done", "skipped"].includes(n.is[SPRING]) && !w.agree(n).length), { statuses: all.map(r => r.status), bad: end.filter(n => n.is[ASK] !== "open" || w.agree(n).length).map(tidy) });
  ok(`${name}: an email went to nobody whose step a person had finished first`, (await q(`SELECT COUNT(*)::int AS n FROM journey_sends j JOIN cultivation_plan_steps s ON s.id=j.step_id WHERE j.org_id=$1 AND j.status='sent' AND j.sent_at > s.closed_at + INTERVAL '5 seconds'`, [w.org]))[0].n === 0 && ids.every((_, i) => w.mails(i + 1) <= 1));
  await w.end();
});

// ── §14 the review's three (each was red at 1df1c2d2) ──────────────────────
const both = s => /^scheduled/.test(s.send || "") && s.draft === "pending_review";
it("§14 Done, Undo and Done again before the next step's email goes", async name => {
  const w = await world(name);
  const [j] = await q("SELECT steps FROM cultivation_templates WHERE id=$1", [`jA_${w.org}`]);
  await q("INSERT INTO cultivation_templates (id,org_id,name,steps,trigger_key,journey_enabled,ever_enabled,created_by,created_by_name) VALUES ($1,$2,'Call then note',$3::jsonb,'by_hand',true,true,'system:test','t')",
    [`jD_${w.org}`, w.org, JSON.stringify([{ type: "follow_up", label: "Check in", offsetDays: 0 }, { ...j.steps[0], offsetDays: 0 }, j.steps[1]])]);
  const on = await w.api("POST", `/journeys/jD_${w.org}/steps/1/auto`, { on: true, confirm: true });
  await w.add("jD");
  const was = await w.now(), th = was.threads[0].id;
  await w.api("POST", `/threads/${th}/done`, {}); await w.api("POST", `/threads/${th}/done`, { done: false });
  const again = await w.api("POST", ...DOORS.Done.ask(await w.now())), n = await w.now(), s = n.steps.find(x => x.label === SPRING);
  ok(`${name}: the step has its email, and no draft beside it`, on.status === 200 && again.status === 200 && s.status === "open" && /^scheduled/.test(s.send) && !both(s) && !w.agree(n).length, tidy(n));
  await w.mornings(3);
  const end = await w.now();
  ok(`${name}: one email goes, and the next step opens`, w.mails() === 1 && end.is[ASK] === "open", { mails: w.mails(), ...tidy(end) });
  await w.end();
});
it("§14 a sooner journey takes the email's place and gives it back the same day", async name => {
  const w = await world(name); await w.add();
  await q("UPDATE cultivation_plan_steps SET due_date=(due_date::date + 20)::text WHERE org_id=$1 AND label=$2", [w.org, SPRING]);
  await w.add("jC");
  const mid = await w.now(), open = mid.steps.find(s => s.status === "open");
  await w.api("POST", `/plan-steps/${open.id}/skip`, { reason: "Not now" });
  const n = await w.now(), s = n.steps.find(x => x.label === SPRING);
  ok(`${name}: the email still waits, and no draft beside it`, mid.is[SPRING] === "pending" && s.status === "open" && /^scheduled/.test(s.send) && !both(s), tidy(n));
  await w.end();
});
for (const [how, undo] of [["taken back out", async (w, p) => w.api("POST", `/journeys/jA_${w.org}/apply/undo`, { planIds: [p.id] })], ["the whole add undone", async (w, p) => w.api("POST", `/journeys/batches/${p.batch_id}/undo`, {})]])
  it(`§14 an email that may have gone, ${how}, and added again`, async name => {
    const w = await world(name);
    if (how === "taken back out") await w.add();
    else {
      await w.api("POST", `/journeys/jA_${w.org}/batch`, { donorIds: [w.who], keep: true, audience: { donorIds: [w.who] }, joinOthers: true });
      for (let i = 0; i < 40 && (await w.now()).is[SPRING] !== "open"; i++) await sleep(100);
    }
    meet.set(w.mail(1), res => res.destroy()); await w.mornings(1);
    const [p] = await q("SELECT id, batch_id FROM cultivation_plans WHERE org_id=$1", [w.org]);
    const un = await undo(w, p), said = execFileSync(process.execPath, ["-e", `require("./server/outreach/takeBack"); require("./server/core/takeBack").part("sentBy")(${JSON.stringify(w.org)}, [${JSON.stringify(p.id)}])
      .then(r => { console.log("SAID" + require("./server/atlas/undo").goneSentence(r.map(x => ({ ...x, who: "Nora" })))); process.exit(0); })`], { cwd: ROOT, encoding: "utf8", env: { ...process.env, DATABASE_URL: URL_, DB_SSL: "disable" } }).split("SAID")[1].trim();
    await w.add(); await w.mornings(3);
    const sends = await q("SELECT status, reason, error FROM journey_sends WHERE org_id=$1 ORDER BY created_at", [w.org]);
    ok(`${name}: it is still known, so nothing more goes to them that week`, un.status === 200 && w.mails() === 1 && /^unsure:/.test(sends[0].error || "") && sends[0].status === "failed", { un: un.body, mails: w.mails(), sends });
    ok(`${name}: and Undo says one may have gone`, said === "An email may have gone to Nora, so check with them before you write again.", said);
    await w.end();
  });
it("§14 the send run comes while an Undo is half saved", async name => {
  const w = await world(name); await w.add();
  const th = (await w.now()).threads[0].id; await w.api("POST", `/threads/${th}/done`, {});
  const c = new Client({ connectionString: URL_, ssl: false }); await c.connect();
  await c.query("SELECT pg_advisory_lock(hashtext($1))", [`test-hold:journey-reopen:${th}`]);
  const undo = w.api("POST", `/threads/${th}/done`, { done: false });
  for (let i = 0; i < 50 && (await w.now()).is[SPRING] !== "open"; i++) await sleep(50);
  const half = await w.now(), run = w.mornings(1); await sleep(700);
  await c.query("SELECT pg_advisory_unlock(hashtext($1))", [`test-hold:journey-reopen:${th}`]); await c.end();
  const u = await undo; await run; await w.mornings(2);
  const n = await w.now();
  ok(`${name}: the run really met it`, half.is[SPRING] === "open" && !half.threads.length && u.status === 200, tidy(half));
  ok(`${name}: the step is open again, so its email goes, and nothing says it was done`, w.mails() === 1 && n.is[ASK] === "open" && !n.notes.includes(DONE_LINE), { mails: w.mails(), ...tidy(n) });
  await w.end();
});

(async () => {
  await admin(`CREATE DATABASE ${DB}`);
  await new Promise(r => sink.listen(0, r)); sinkPort = sink.address().port;
  await (await boot()).end();   // the schema, once
  const only = process.env.FIX258_ONLY && new RegExp(process.env.FIX258_ONLY), todo = cases.filter(c => !only || only.test(c.name));
  await Promise.all(Array.from({ length: Number(process.env.FIX258_LANES) || 4 }, async () => {
    for (let c; (c = todo.shift());) await c.fn(c.name).catch(e => ok(`${c.name}: ran to the end`, false, e.stack));
  }));
})().catch(e => ok("the whole-step checks ran", false, e.stack)).finally(async () => {
  for (const s of [...kids]) await s.end();
  sink.closeAllConnections(); sink.close();
  await db.end().catch(() => {});
  await admin(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`).catch(() => {});
  process.exit(0);
});
