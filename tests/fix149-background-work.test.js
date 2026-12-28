// FIX-149 · WHEN BACKGROUND WORK PILES UP IT NEVER FREEZES.
//
// The worker has 5 connections. On main two organizations making year-end statements at once kept all five, each waiting
// for one more, and nothing in the background moved again until a restart. A real worker on 5 connections, on this
// suite's own database (the shard's server would run some of the jobs and hide a freeze):
//   §1 told to run 6 jobs at once it runs 4, says so once, and /health says 4; 24 organizations' full rescorings finish
//   §2 two organizations make their year-end statements at once: exactly one statement a person, for their own gifts
//   §3 one organization makes its statements while 24 others are rescored
//   §4 four organizations undo a history import at once: the imported gifts go, the others stay
//   §5 the connection rule (server/jobs/connectionRule.js): no job above, nor the journey sweep, nor a lock inside a
//      lock inside a lock, keeps two connections while it asks for a third; a job that does is named in the log
//   §6 work a job started and didn't wait for: it never runs beside the job under the job's own lock, and what it had
//      asked on the job's connection is done before anybody else gets that connection
//
// NOTHING HERE IS TIMED. A freeze is no row changing for STUCK_MS while jobs wait; a slow machine only takes longer.
//
// Proven able to fail (docs/history/FIX-149.md). On main every freeze is red. Taken out one at a time: the limit in
// CONCURRENCY(), §1; withPinnedLock in statementIssue.js, §2, §3 and §5; asJob in runOne or lockOn's sharing, §5. The full
// rescoring's withPinnedLock isn't red alone, because the limit covers it: with that out too §1 freezes, with lockOn's
// sharing out, §4.
// §6: s.keys.add(k) out of keepLock, its first line; endSession releasing without waiting its turn, its last (10 of 10 stay).
const { spawn } = require("child_process");
const path = require("path");
const net = require("net");
const { Pool } = require("pg");
const { ok, summary, q: admin, closeDb } = require("./helpers");
const { civilDay, dayOffset } = require("./clock");

const ROOT = path.join(__dirname, "..");
const DB = `steward_f149_${Math.random().toString(36).slice(2, 8)}`;
const URL_ = (process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest").replace(/\/[^/?]+(\?|$)/, `/${DB}$1`);
const STUCK_MS = 45000, RESCORED = 24, PEOPLE = 120;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });
const kids = [];
let db;
const q = async (sql, params) => (await db.query(sql, params)).rows;
const one = async (sql, params) => (await q(sql, params))[0];

async function boot(role, extra = {}) {
  const port = await freePort(), dead = await freePort();
  const child = spawn(process.execPath, ["server.js"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env,
    DATABASE_URL: URL_, PORT: String(port), STEWARD_PROCESS: role, TEST_MODE: "1", DISABLE_BACKGROUND_TICKS: "1", STEWARD_TEST_PROBE: "1",
    DB_POOL_MAX: "5", WORKER_CONCURRENCY: "4", JOB_ORG_CAP: "2", JOB_POLL_MS: "100", JOB_BACKOFF_MS: "50", SHUTDOWN_GRACE_MS: "2000",
    JWT_SECRET: process.env.JWT_SECRET || "local-test-secret", RESEND_API_KEY: "re_dummy_local", RESEND_BASE_URL: `http://localhost:${dead}`,
    STRIPE_API_BASE: `http://localhost:${dead}`, STRIPE_BILLING_API_BASE: `http://localhost:${dead}`, SENTRY_DSN: "", ...extra } });
  let log = "";
  child.stdout.on("data", d => { log += d; }); child.stderr.on("data", d => { log += d; });
  const p = { child, base: `http://localhost:${port}`, log: () => log };
  kids.push(p);
  for (let i = 0; i < 480; i++) {
    if ((await fetch(`${p.base}/ready`).catch(() => null))?.status === 200) return p;
    if (child.exitCode !== null) break;
    await sleep(250);
  }
  throw new Error(`${role} did not start: ${log.slice(-1500)}`);
}
async function kill(p, signal = "SIGKILL") {
  if (p.child.exitCode !== null || p.child.signalCode) return;
  const gone = new Promise(r => p.child.once("exit", r));
  p.child.kill(signal); await gone;
}
const ruleLines = p => p.log().split("\n").filter(l => l.includes("[conn-rule]"));

let n = 0;
async function org(people = 0, { gift = i => 10 + i, date = "2025-06-05" } = {}) {
  const id = `org_f149_${++n}`;
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,legal_name,ein,receipt_address,receipt_signature_name,receipt_signature_title,receipts_enabled)
           VALUES ($1,$1,$1,1,'active','team','UTC','Test Org','84-2917365','1 Main St, Town, NY 10001','A Person','Director',true)`, [id]);
  if (people) await q(`INSERT INTO donors (id,org_id,name,person_types) SELECT $1||'_'||i,$1,'Person '||i,'["donor"]'::jsonb FROM generate_series(1,$2::int) i`, [id, people]);
  for (let i = 1; i <= people; i++) await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method) VALUES ($1,$2,$3,$4,$5,'cash','Check')`, [`g_${id}_${i}`, id, `${id}_${i}`, gift(i), date]);
  return id;
}
const job = (name, orgId, key, payload, { priority = 5 } = {}) => q(
  `INSERT INTO job_queue (id,name,org_id,key,payload,status,priority,run_after,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'waiting',$6,NOW(),'system:test','fix149')`,
  [`job_f149_${++n}`, name, orgId, key, JSON.stringify(payload), priority]);
const rescore = o => job("handler:scores", o, `scores:${o}`, { orgId: o, full: true, donorIds: [] });
async function statements(o, people) {
  const run = `yer_${o}`;
  await q(`INSERT INTO statement_runs (id,org_id,tax_year,include_hours,total,created_by,created_by_name) VALUES ($1,$2,2025,false,$3,'u_test','Test')`, [run, o, people]);
  await job("yearEndRun", o, `yearEndRun:${run}`, { orgId: o, runId: run }, { priority: 3 });
}
// Until these jobs are finished, or nothing they do has moved for STUCK_MS.
async function drained(names) {
  let last = "", since = performance.now();
  for (;;) {
    const left = await q(`SELECT name, status, COUNT(*)::int n FROM job_queue WHERE name = ANY($1) AND status IN ('waiting','running') GROUP BY 1,2 ORDER BY 1,2`, [names]);
    if (!left.length) return { ok: true, dead: await q(`SELECT name, last_error FROM job_queue WHERE name = ANY($1) AND status = 'dead'`, [names]) };
    const seen = JSON.stringify([left, await one(`SELECT (SELECT COUNT(*) FROM receipts) r, (SELECT COUNT(*) FROM donor_scores) s, (SELECT COUNT(*) FROM gifts) g, (SELECT MAX(xmin::text::bigint) FROM job_queue) j`)]);
    if (seen !== last) { last = seen; since = performance.now(); }
    if (performance.now() - since > STUCK_MS) return { ok: false, stuck: left };
    await sleep(200);
  }
}
const finished = (what, r) => ok(what, r.ok && !r.dead.length, r);
async function oneEach(label, o, people) {
  const r = await one(`SELECT COUNT(*)::int made, COUNT(DISTINCT r.donor_id)::int people, COUNT(DISTINCT r.receipt_number)::int numbers,
      COUNT(*) FILTER (WHERE r.amount = (SELECT SUM(g.amount) FROM gifts g WHERE g.donor_id = r.donor_id))::int right_total, COALESCE(SUM(r.amount),0)::text total
    FROM receipts r WHERE r.org_id = $1 AND r.voided_at IS NULL AND r.tax_year = 2025`, [o]);
  const want = (Array.from({ length: people }, (_, i) => 11 + i).reduce((a, b) => a + b, 0)).toFixed(2);
  ok(`${label}: ${people} people, one statement each, its own number, for what that person gave`,
    r.made === people && r.people === people && r.numbers === people && r.right_total === people && Number(r.total).toFixed(2) === want, { ...r, want });
}

(async () => {
  await admin(`CREATE DATABASE ${DB}`);
  db = new Pool({ connectionString: URL_, ssl: false, max: 4 });
  db.on("error", () => {});   // the database goes at the end, with whatever is still open
  try {
    const web = await boot("web");
    const many = await Promise.all(Array.from({ length: RESCORED }, () => org(60)));

    // ── §1 · more jobs asked for than the connections allow ────────────────
    let worker = await boot("worker", { WORKER_CONCURRENCY: "6" });
    const says = worker.log().split("\n").filter(l => /^\[jobs\] worker/.test(l));
    ok("§1 told 6 jobs on 5 connections, the worker runs 4 and says so, once", says.length === 1 && /: 4 lanes/.test(says[0]) && /asks for 6; 5 connections allow 4/.test(says[0]), says);
    let jobs = null;
    for (let i = 0; i < 160 && jobs == null; i++) { jobs = ((await (await fetch(`${web.base}/health`)).json()).worker?.pool || {}).jobs ?? null; if (jobs == null) await sleep(250); }
    ok("§1 /health says how many it really runs", jobs === 4, jobs);
    await Promise.all(many.map(rescore));
    finished(`§1 ${RESCORED} organizations' full rescorings finish`, await drained(["handler:scores"]));
    const scored = await one(`SELECT COUNT(*)::int n FROM donor_scores WHERE org_id = ANY($1)`, [many]);
    ok("§1 and everybody has a score", scored.n === RESCORED * 60, scored.n);
    const logs = [ruleLines(worker)];
    await kill(worker);

    // ── §2 · two organizations' year-end statements at once ────────────────
    worker = await boot("worker");
    const [a, b] = [await org(PEOPLE), await org(PEOPLE)];
    await Promise.all([statements(a, PEOPLE), statements(b, PEOPLE)]);
    finished("§2 two organizations' statements finish side by side", await drained(["yearEndRun"]));
    await oneEach("§2 the first", a, PEOPLE); await oneEach("§2 the second", b, PEOPLE);
    logs.push(ruleLines(worker)); await kill(worker);

    // ── §3 · statements beside rescorings ──────────────────────────────────
    worker = await boot("worker");
    const c = await org(PEOPLE);
    await q(`DELETE FROM donor_scores`);
    await Promise.all([statements(c, PEOPLE), ...many.map(rescore)]);
    finished(`§3 one organization's statements and ${RESCORED} rescorings finish`, await drained(["yearEndRun", "handler:scores"]));
    await oneEach("§3 its statements", c, PEOPLE);
    logs.push(ruleLines(worker)); await kill(worker);

    // ── §4 · four history undos at once ────────────────────────────────────
    worker = await boot("worker");
    const undone = many.slice(0, 4);
    for (const o of undone) {
      await q(`INSERT INTO imports (id,org_id,name,shape,committed_at) VALUES ($1,$2,'History','history',NOW())`, [`imp_${o}`, o]);
      await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,import_id) SELECT 'h_'||id,org_id,id,500,'2019-03-04','cash','Check',$2 FROM donors WHERE org_id=$1`, [o, `imp_${o}`]);
    }
    await Promise.all(undone.map(o => job("importUndo", o, `importUndo:imp_${o}`, { orgId: o, importId: `imp_${o}`, who: { id: "u_test", name: "Test" } }, { priority: 2 })));
    finished("§4 four history undos finish side by side", await drained(["importUndo"]));
    const left = await one(`SELECT (SELECT COUNT(*) FROM imports WHERE org_id = ANY($1) AND reversed_at IS NOT NULL)::int undone,
      (SELECT COUNT(*) FROM gifts WHERE org_id = ANY($1) AND import_id IS NOT NULL)::int imported,
      (SELECT COUNT(*) FROM gifts WHERE org_id = ANY($1) AND import_id IS NULL)::int typed`, [undone]);
    ok("§4 what the imports brought is gone and every other gift stays", left.undone === 4 && left.imported === 0 && left.typed === 4 * 60, left);
    finished("§4 and the rescorings they ask for", await drained(["handler:scores"]));
    logs.push(ruleLines(worker)); await kill(worker);

    // ── §5 · the rule itself ───────────────────────────────────────────────
    const o5 = many[5];
    await q(`UPDATE orgs SET timezone = 'America/New_York' WHERE id = $1`, [o5]);
    await q(`UPDATE orgs SET run_background_work = true WHERE id = $1`, [o5]);   // the sweep is for organizations in use
    await q(`INSERT INTO cultivation_templates (id,org_id,name,steps,trigger_key,journey_enabled,ever_enabled) VALUES ('tpl_f149',$1,'Birthdays','[{"type":"thank","label":"Say happy birthday","offsetDays":0}]'::jsonb,'birthday',true,true)`, [o5]);
    // Half born today and half tomorrow, so it is 30 people even when the day turns here.
    for (const [day, half] of [[civilDay(), 0], [dayOffset(1), 1]])
      await q(`UPDATE donors SET birth_month=$2, birth_day=$3 WHERE org_id=$1 AND split_part(id, '_', 4)::int % 2 = $4`, [o5, Number(day.slice(5, 7)), Number(day.slice(8, 10)), half]);
    // The hourly journey sweep is a timed job, so this worker has its timers on.
    worker = await boot("worker", { DISABLE_BACKGROUND_TICKS: "" });
    await job("runJourneySweep", null, "runJourneySweep", {}, { priority: 0 });
    await job("testProbe", o5, "f149:locks", { locks: ["f149:a", "f149:b", "f149:c"] });
    finished("§5 the journey sweep and a job with a lock inside a lock finish", await drained(["runJourneySweep", "testProbe"]));
    const begun = await one(`SELECT COUNT(*)::int n FROM cultivation_plans WHERE org_id=$1`, [o5]);
    ok("§5 the sweep started the 30 birthday journeys, each under that person's own lock", begun.n === 30, begun.n);
    logs.push(ruleLines(worker));
    ok("§5 no job here kept two connections while it asked for a third", logs.flat().length === 0, logs.flat());
    await job("testProbe", o5, "f149:keep", { keep: 2 });
    finished("§5 a job that does", await drained(["testProbe"]));
    ok("§5 is named in the log", ruleLines(worker).some(l => /job testProbe kept 2 connections/.test(l)), ruleLines(worker));

    // ── §6 · work a job started and didn't wait for ────────────────────────
    await job("testProbe", o5, "f149:leftlock", { leftLock: "f149:own" });
    finished("§6 it never runs beside the job under the job's own lock, however the lock is taken", await drained(["testProbe"]));
    await q(`DELETE FROM job_queue WHERE name = 'testProbe'`);
    await job("testProbe", o5, "f149:leftwrites", { leftWrites: { tag: "f149w",
      stamped: "UPDATE tasks SET title = title WHERE id = (SELECT 'none' FROM pg_sleep(0.01))" } });
    finished("§6 a job that leaves writes behind on its connection finishes", await drained(["testProbe"]));
    const wrote = await one(`SELECT COUNT(*) FILTER (WHERE name='f149w:kept')::int kept, COUNT(*) FILTER (WHERE name='f149w:undone')::int undone FROM tick_log`);
    ok("§6 those writes all stay, and what the connection's next owner rolls back is gone", wrote.kept === 10 && wrote.undone === 0, wrote);
  } catch (e) { ok("the suite ran to its end", false, e.stack); }
  for (const p of kids) await kill(p);
  await db.end().catch(() => {});
  await admin(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`).catch(e => console.error("drop", e.message));
  await closeDb();
  summary();
})();
