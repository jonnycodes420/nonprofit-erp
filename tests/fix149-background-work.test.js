// FIX-149 · WHEN BACKGROUND WORK FAILS, STOPS OR PILES UP, NOBODY IS FORGOTTEN AND IT NEVER FREEZES.
//
// The worker has 5 connections. On main two organizations making year-end statements at once kept all five, each waiting
// for one more, and nothing in the background moved again until a restart. A real worker on 5 connections, on this
// suite's own database (the shard's server would run some of the jobs and hide a freeze):
//   §1 told to run 6 jobs at once it runs 4, says so once, and /health says 4; 24 organizations' full rescorings finish
//   §2 two organizations make their year-end statements at once: exactly one statement a person, for their own gifts
//      FIX-192: a statement, the one it replaces and its line in the run are saved in one step, on the lane's one connection.
//      PLANTED: take inOneStep out of statementIssue.js, and "nobody was ever between two statements" is red.
//   §3 one organization makes its statements while 24 others are rescored
//   §4 four organizations undo a history import at once: the imported gifts go, the others stay
//   §5 the connection rule (server/jobs/connectionRule.js): no job above, nor the journey sweep, nor a lock inside a
//      lock inside a lock, keeps two connections while it asks for a third; a job that does is named in the log
//   §6 work a job started and didn't wait for: it never runs beside the job under the job's own lock, and what it had
//      asked on the job's connection is done before anybody else gets that connection
//   §7 a rescoring of 20 people fails, is cut off by a deploy, loses its worker or is retried while one person's waits
//      behind it: all 20 are scored (main: 1 of 20), a failure counts as a try and a deploy doesn't
//   §8 one that always fails, a new ask arriving behind it each time, stops at five tries and is listed
//   §9 two jobs of one key: other work and no rule, the first is stopped and listed and the other runs; the same work, it
//      is closed and the one waiting keeps the more urgent place; past 2,000 people between them, everybody
//   §10 Retry while the job changes under it: already running again, it is left alone; a new ask in the middle takes its work
//
// NOTHING HERE IS TIMED. A freeze is no row changing for STUCK_MS while jobs wait; a slow machine only takes longer. §7 and
// §8 hold a rescoring at its write with a table lock this suite owns.
//
// Proven able to fail (docs/history/FIX-149.md). On main every freeze and every way of stopping is red. Taken out one at a
// time: the limit in CONCURRENCY(), §1; withPinnedLock in statementIssue.js, §2, §3 and §5; asJob in runOne or lockOn's
// sharing, §5; in giveBack, `handed`'s payload, §7 and §9, its attempts, §7 and §8, 'dead', §9. The full rescoring's
// withPinnedLock isn't red alone, because the limit covers it: with that out too §1 freezes, with lockOn's sharing out, §4.
// §6: s.keys.add(k) out of keepLock, its first line; endSession releasing without waiting its turn, its last (10 of 10 stay).
const { spawn, execFileSync } = require("child_process");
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
async function statements(o, people, again = "") {
  const run = `yer_${o}${again}`;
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
async function until(f, ms = 120000) {
  for (const t = performance.now(); performance.now() - t < ms; await sleep(50)) { const v = await f(); if (v) return v; }
  throw new Error(`waited ${ms / 1000} s for ${f}`);
}
// A rescoring reads, works everybody out, then writes: held at the write until the function that comes back is called.
async function holdWrites() {
  const c = await db.connect();
  await c.query("BEGIN"); await c.query("LOCK TABLE donor_scores IN SHARE MODE");
  return async () => { await c.query("ROLLBACK"); c.release(); };
}
const writing = async () => (await q(`SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE 'INSERT INTO donor_scores%'`)).map(r => r.pid);
const running = key => one(`SELECT id FROM job_queue WHERE key = $1 AND status = 'running'`, [key]);
const atWrite = key => until(async () => (await running(key)) && (await writing()).length);
// The held write is refused, and the queue has dealt with that run.
async function failNow(key) {
  const { id } = await running(key);
  for (const pid of await writing()) await q("SELECT pg_cancel_backend($1)", [pid]);
  await until(async () => (await one(`SELECT status FROM job_queue WHERE id=$1`, [id])).status !== "running");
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
    // FIX-192: as each write COMMITS the database itself says whether it left a gap. Looking from outside can miss one.
    await q(`CREATE TABLE f192_gap (what text, donor_id text)`);
    await q(`CREATE FUNCTION f192_look() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP = 'INSERT' AND NOT EXISTS (SELECT 1 FROM statement_run_items i WHERE i.receipt_id = NEW.id) THEN INSERT INTO f192_gap VALUES ('no run', NEW.donor_id); END IF;
      IF TG_OP = 'UPDATE' AND NEW.voided_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM receipts r WHERE r.donor_id = NEW.donor_id AND r.tax_year = NEW.tax_year AND r.voided_at IS NULL) THEN INSERT INTO f192_gap VALUES ('none standing', NEW.donor_id); END IF;
      RETURN NULL; END $$`);
    await q(`CREATE CONSTRAINT TRIGGER f192_look AFTER INSERT OR UPDATE ON receipts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION f192_look()`);
    const gaps = () => q(`SELECT what, COUNT(*)::int n FROM f192_gap GROUP BY 1 ORDER BY 1`);
    worker = await boot("worker");
    const [a, b] = [await org(PEOPLE), await org(PEOPLE)];
    await Promise.all([statements(a, PEOPLE), statements(b, PEOPLE)]);
    finished("§2 two organizations' statements finish side by side", await drained(["yearEndRun"]));
    await oneEach("§2 the first", a, PEOPLE); await oneEach("§2 the second", b, PEOPLE);
    ok("§2 FIX-192 no statement was ever on file without the run that made it", !(await gaps()).length, await gaps());

    // FIX-192 · run again after every gift changed: the old statement goes and the new one comes at the same instant. And
    // one person's run line can't be saved: nothing of theirs changes, and the run names them.
    await q(`UPDATE gifts SET amount = amount + 1 WHERE org_id = $1`, [a]);
    const stuck = `${a}_7`, stood = await one(`SELECT id FROM receipts WHERE donor_id = $1 AND voided_at IS NULL`, [stuck]);
    await q(`CREATE FUNCTION f192_refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF EXISTS (SELECT 1 FROM receipts r WHERE r.id = NEW.receipt_id AND r.donor_id = '${stuck}') THEN RAISE EXCEPTION 'the run line could not be saved'; END IF; RETURN NEW; END $$`);
    await q(`CREATE TRIGGER f192_refuse BEFORE INSERT ON statement_run_items FOR EACH ROW EXECUTE FUNCTION f192_refuse()`);
    await statements(a, PEOPLE, "_2");
    finished("§2 FIX-192 the second run finishes", await drained(["yearEndRun"]));
    ok("§2 FIX-192 nobody was ever between two statements, and none was without its run", !(await gaps()).length, await gaps());
    const theirs = await q(`SELECT id, voided_at FROM receipts WHERE donor_id = $1`, [stuck]);
    const second = await one(`SELECT result, failed FROM statement_runs WHERE id = $1`, [`yer_${a}_2`]);
    ok("§2 FIX-192 a run line that can't be saved leaves that person's old statement standing and no new one, and the run names them",
      theirs.length === 1 && theirs[0].id === stood.id && !theirs[0].voided_at && second.failed.length === 1 && second.failed[0].donorId === stuck, { theirs, failed: second.failed });
    const rest = await one(`SELECT COUNT(*) FILTER (WHERE r.voided_at IS NULL AND r.amount = g.amount)::int now, COUNT(*) FILTER (WHERE r.voided_at IS NOT NULL)::int old,
        (SELECT COUNT(*)::int FROM statement_run_items WHERE run_id = $2) AS lines FROM receipts r JOIN gifts g ON g.donor_id = r.donor_id WHERE r.org_id = $1 AND r.donor_id <> $3`, [a, `yer_${a}_2`, stuck]);
    ok("§2 FIX-192 everybody else has the new one, counted by the run", rest.now === PEOPLE - 1 && rest.old === PEOPLE - 1 && rest.lines === PEOPLE - 1 && second.result.changed === PEOPLE - 1, { rest, result: second.result });
    await q(`DROP TRIGGER f192_refuse ON statement_run_items`);

    // By hand, from a profile: no run line, and the same instant.
    await q(`DELETE FROM f192_gap`);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_f192',$1,'f192@test.local',$2,'F192 Admin','admin')`, [a, require("bcryptjs").hashSync("loadtest1234", 4)]);
    const ask = async (path, body, token) => { const r = await fetch(web.base + path, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
    const { body: me } = await ask("/auth/login", { email: "f192@test.local", password: "loadtest1234" });
    const hand = await ask(`/donors/${stuck}/year-end-statement`, { year: 2025 }, me.token);
    const after = await one(`SELECT COUNT(*) FILTER (WHERE voided_at IS NULL)::int now, COUNT(*)::int n FROM receipts WHERE donor_id = $1`, [stuck]);
    ok("§2 FIX-192 one made by hand takes the old one's place in one step, and still belongs to no run", hand.status < 300 && after.now === 1 && after.n === 2 && JSON.stringify(await gaps()) === JSON.stringify([{ what: "no run", n: 1 }]), { hand, after, gaps: await gaps() });
    await q(`DROP TRIGGER f192_look ON receipts`);

    // FIX-192 review · somebody is erased, or trashed, while their statement is being saved. Those writers take the person,
    // then the receipts. Held here the way they hold it, so on the wrong order Postgres has to stop one of the two.
    const [c1, house] = [await org(4), "hh_f192"];
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) SELECT 'u_f192c',$1,'f192c@test.local',password_hash,'F192 Admin','admin' FROM users WHERE id = 'u_f192'`, [c1]);
    await q(`INSERT INTO households (id, org_id, name) VALUES ($1, $2, 'The Persons')`, [house, c1]);
    await q(`UPDATE donors SET household_id = $1, address = '1 Elm St', city = 'Town', state = 'NY', zip = '10001' WHERE id = ANY($2)`, [house, [`${c1}_3`, `${c1}_4`]]);
    const { body: her } = await ask("/auth/login", { email: "f192c@test.local", password: "loadtest1234" });
    const waitingOn = () => one(`SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ~ '(receipts|donors)'`);
    for (const [how, who, path, gone] of [["erased", `${c1}_1`, `/donors/${c1}_1/year-end-statement`, "erased_at"], ["moved to the Trash", `${c1}_2`, `/donors/${c1}_2/year-end-statement`, "deleted_at"],
      ["moved to the Trash out of a household", `${c1}_3`, `/households/${house}/year-end-statement`, "deleted_at"]]) {
      const first = await ask(path, { year: 2025 }, her.token);
      await q(`UPDATE gifts SET amount = amount + 1 WHERE donor_id = $1`, [who]);
      const c = await db.connect();
      let went = "fine", made;
      try {
        await c.query("BEGIN"); await c.query("SELECT id FROM donors WHERE id = $1 FOR UPDATE", [who]);
        made = ask(path, { year: 2025 }, her.token);
        await until(waitingOn, 30000);
        await c.query("UPDATE receipts SET voided_at = NOW(), void_reason = 'gone' WHERE id = $1 AND voided_at IS NULL", [first.body.id]);
        await c.query(`UPDATE donors SET ${gone} = NOW() WHERE id = $1`, [who]); await c.query("COMMIT");
      } catch (e) { went = e.message; await c.query("ROLLBACK").catch(() => {}); } finally { c.release(); }
      const got = await made, left = await one(`SELECT COUNT(*)::int n FROM receipts WHERE (donor_id = $1 OR household_id = $2) AND voided_at IS NULL`, [who, path.includes(house) ? house : ""]);
      ok(`§2 FIX-192 somebody ${how} while their statement is saved: that goes through, no statement is made or left standing, and she reads why`,
        first.status === 201 && went === "fine" && got.status >= 400 && got.status < 500 && /^(Erased\.|Their record|Somebody in this household)/.test(got.body.sentence || "") && left.n === 0, { first: first.status, went, got, left });
    }

    // FIX-192 review · a worker that froze wakes beside the one that took its run over, and every gift changes in between:
    // the second leaves whoever the run already has. Both have read the run as empty when they are let go.
    const two = await org(10), key2 = `yer_${two}`;
    await q(`CREATE FUNCTION f192_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN UPDATE gifts SET amount = amount + 1 WHERE donor_id = NEW.donor_id; RETURN NULL; END $$`);
    await q(`CREATE TRIGGER f192_change AFTER INSERT ON receipts FOR EACH ROW WHEN (NEW.org_id = '${two}') EXECUTE FUNCTION f192_change()`);
    const h = await db.connect();
    await h.query("BEGIN");
    await q(`INSERT INTO statement_runs (id,org_id,tax_year,include_hours,total,created_by,created_by_name) VALUES ($1,$2,2025,false,10,'u_test','Test')`, [key2, two]);
    await h.query("SELECT id FROM statement_runs WHERE id = $1 FOR UPDATE", [key2]);
    for (const k of ["one", "two"]) await job("yearEndRun", two, `yearEndRun:${key2}:${k}`, { orgId: two, runId: key2 }, { priority: 3 });
    await until(async () => (await q(`SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE 'UPDATE statement_runs%'`)).length === 2);
    await h.query("COMMIT"); h.release();
    finished("§2 FIX-192 two workers' shares of one run finish", await drained(["yearEndRun"]));
    const both = await one(`SELECT COUNT(*)::int made, COUNT(*) FILTER (WHERE r.voided_at IS NULL)::int now, COUNT(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM statement_run_items i WHERE i.receipt_id = r.id))::int no_run,
        (SELECT jsonb_array_length(failed) FROM statement_runs WHERE id = $2) AS failed FROM receipts r WHERE r.org_id = $1`, [two, key2]);
    ok("§2 FIX-192 ...and each person has one statement, the run's own, and nobody is called a failure", both.made === 10 && both.now === 10 && both.no_run === 0 && both.failed === 0, both);
    await q(`DROP TRIGGER f192_change ON receipts`);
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
    await kill(worker);

    // ── §7 · a rescoring of 20 people stops while one person's waits ───────
    const TRIES = { fail: 2, deploy: 1, crash: 2, retry: 1 };   // the waiting job's own run, and the failed try it took over
    for (const how of ["fail", "deploy", "crash", "retry"]) {
      const o = await org(20), key = `scores:${o}`;
      const onePerson = () => job("handler:scores", o, key, { orgId: o, full: false, donorIds: [`${o}_1`] });
      if (how === "retry") {
        await rescore(o);
        const { id } = await one(`UPDATE job_queue SET status='dead', attempts=5, finished_at=NOW(), failed_at=NOW(), last_error='planted' WHERE key=$1 RETURNING id`, [key]);
        await onePerson();
        execFileSync(process.execPath, ["-e", `require("./server/jobs/jobQueue").retry(${JSON.stringify(id)}).then(() => process.exit(0), e => { console.error(e); process.exit(1); })`],
          { cwd: ROOT, env: { ...process.env, DATABASE_URL: URL_, STEWARD_PROCESS: "web", TEST_MODE: "1" } });
        worker = await boot("worker");
      } else {
        const letGo = await holdWrites();
        worker = await boot("worker", { JOB_STALE_MS: "3000", JOB_REAP_MS: "500" });
        await rescore(o);
        await atWrite(key);
        await onePerson();
        if (how === "fail") await failNow(key);
        else {
          await kill(worker, how === "crash" ? "SIGKILL" : "SIGTERM");
          for (const pid of await writing()) await q("SELECT pg_terminate_backend($1)", [pid]);   // what it had sent goes with it
        }
        await letGo();
        if (how !== "fail") worker = await boot("worker", { JOB_STALE_MS: "3000", JOB_REAP_MS: "500" });
      }
      finished(`§7 ${how}: nothing is left running or stopped`, await drained(["handler:scores"]));
      const s6 = await one(`SELECT COUNT(*)::int n FROM donor_scores WHERE org_id=$1 AND engagement IS NOT NULL`, [o]);
      ok(`§7 ${how}: all 20 people have a score`, s6.n === 20, s6.n);
      const last = await one(`SELECT attempts, payload FROM job_queue WHERE key=$1 ORDER BY finished_at DESC, created_at DESC LIMIT 1`, [key]);
      const ran = await one(`SELECT MAX(attempts)::int n FROM job_queue WHERE key=$1 AND last_error IS NULL`, [key]);
      ok(`§7 ${how}: ${how === "deploy" || how === "retry" ? "not counted as a failed try" : "the failed try is counted"}`, ran.n === TRIES[how], { ran, last });
      await kill(worker);
    }

    // ── §8 · always fails, always with a new ask behind it ─────────────────
    {
      const o = await org(5), key = `scores:${o}`, letGo = await holdWrites();
      worker = await boot("worker");
      await rescore(o);
      for (let i = 0; i < 5; i++) {
        await atWrite(key);
        await job("handler:scores", o, key, { orgId: o, full: false, donorIds: [`${o}_1`] });
        await failNow(key);
      }
      const dead = await q(`SELECT attempts, payload->>'full' AS full FROM job_queue WHERE key=$1 AND status='dead'`, [key]);
      ok("§8 the rescoring that always fails stops at five tries and is listed, still for everybody", dead.length === 1 && dead[0].attempts === 5 && dead[0].full === "true", dead);
      await letGo();
      await until(async () => !(await one(`SELECT 1 FROM job_queue WHERE key=$1 AND status IN ('waiting','running')`, [key])));
      await kill(worker);
    }

    // ── §9 · two jobs of one key ───────────────────────────────────────────
    {
      const o = await org(3);
      const pair = async (name, key, a, b, prio = [5, 5]) => {
        const ids = [];
        for (const [payload, p] of [[a, prio[0]], [b, prio[1]]]) {
          await job(name, o, key, payload, { priority: p });
          ids.push((await one(`UPDATE job_queue SET status = $2, attempts = $3, started_at = NOW() - $4::interval, heartbeat_at = NOW() - $4::interval, locked_by = $5 WHERE key = $1 AND status = 'waiting' RETURNING id`,
            [key, ids.length ? "waiting" : "running", ids.length ? 0 : 1, ids.length ? null : "20 minutes", ids.length ? null : "gone#1"])).id);
        }
        return ids;
      };
      const undo = voidReceipts => ({ orgId: o, importId: "imp_gone", voidReceipts });
      const other = await pair("importUndo", "importUndo:f149a", undo(true), undo(false));
      const same = await pair("importUndo", "importUndo:f149b", undo(true), undo(true), [0, 7]);
      const ids = from => Array.from({ length: 1200 }, (_, i) => `nobody_${from + i}`);
      const big = await pair("handler:scores", `scores:${o}`, { orgId: o, full: false, donorIds: ids(0) }, { orgId: o, full: false, donorIds: ids(1200) });
      worker = await boot("worker", { JOB_REAP_MS: "500" });
      const row = id => one(`SELECT status, priority, last_error, payload->>'full' AS full, jsonb_array_length(payload->'donorIds') n FROM job_queue WHERE id=$1`, [id]);
      await until(async () => !(await one(`SELECT 1 FROM job_queue WHERE id = ANY($1) AND status IN ('waiting','running')`, [[...other, ...same, ...big]])));
      const [o1, o2, s1, s2, b1, b2] = await Promise.all([...other, ...same, ...big].map(row));
      ok("§9 other work and no rule: the first is stopped and says why, the one waiting runs", o1.status === "dead" && /stopped: the run waiting behind it has other work/.test(o1.last_error) && o2.status === "done", [o1, o2]);
      ok("§9 the same work: the first is closed into the one waiting, which keeps the more urgent place", s1.status === "done" && s2.status === "done" && s2.priority === 0, [s1, s2]);
      ok("§9 2,400 people between two rescorings become one of everybody", b1.status === "done" && b2.status === "done" && b2.full === "true" && b2.n === 2400, [b1, b2]);
      await kill(worker);
    }

    // ── §10 · Retry, while something else changes the job ──────────────────
    {
      const o = await org(3), key = `scores:${o}`, person = i => ({ orgId: o, full: false, donorIds: [`${o}_${i}`] });
      const put = async (payload, status, attempts) => {
        const id = `job_f149_${++n}`;
        await q(`INSERT INTO job_queue (id,name,org_id,key,payload,status,attempts,run_after,failed_at,last_error,created_by,created_by_name)
                 VALUES ($1,'handler:scores',$2,$3,$4,$5,$6,NOW(),NOW(),'planted','system:test','fix149')`, [id, o, key, JSON.stringify(payload), status, attempts]);
        return id;
      };
      const row = id => one(`SELECT status, attempts, last_error, jsonb_array_length(payload->'donorIds') n FROM job_queue WHERE id=$1`, [id]);
      // Retry reads the job as stopped, then has to wait for `change`, which another session has made and not yet committed.
      const retryDuring = async (id, change) => {
        const c = await db.connect();
        try {
          await c.query("BEGIN"); await change(c);
          const kid = spawn(process.execPath, ["-e", `require("./server/jobs/jobQueue").retry(${JSON.stringify(id)}).then(() => process.exit(0), e => { console.error(e); process.exit(1); })`],
            { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, DATABASE_URL: URL_, STEWARD_PROCESS: "web", TEST_MODE: "1" } });
          const code = new Promise(r => kid.once("exit", r));
          const held = await until(async () => one(`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%UPDATE job_queue%'`));
          await c.query("COMMIT");
          return { held: !!held, code: await code };
        } finally { c.release(); }
      };
      const a = await put(person(1), "dead", 5);
      const r1 = await retryDuring(a, c => c.query(`UPDATE job_queue SET status='running', attempts=1, locked_by='other#1', heartbeat_at=NOW() WHERE id=$1`, [a]));
      ok("§10 pressed again when the first press already has it running: it is left running, not put back to run twice", r1.held && r1.code === 0 && (await row(a)).status === "running", [r1, await row(a)]);
      await q(`UPDATE job_queue SET status='done', finished_at=NOW() WHERE id=$1`, [a]);

      const b = await put(person(1), "dead", 5); let w;
      const r2 = await retryDuring(b, c => { w = `job_f149_${++n}`; return c.query(`INSERT INTO job_queue (id,name,org_id,key,payload,status,attempts,run_after,created_by,created_by_name) VALUES ($1,'handler:scores',$2,$3,$4,'waiting',4,NOW(),'system:test','fix149')`, [w, o, key, JSON.stringify(person(2))]); });
      const [b2, w2] = [await row(b), await row(w)];
      ok("§10 a new ask that lands in the middle takes the work, and starts its tries again", r2.held && r2.code === 0 && b2.status === "done" && w2.status === "waiting" && w2.n === 2 && w2.attempts === 0, [r2, b2, w2]);
      await q(`DELETE FROM job_queue WHERE key=$1`, [key]);
    }
  } catch (e) { ok("the suite ran to its end", false, e.stack); }
  for (const p of kids) await kill(p);
  await db.end().catch(() => {});
  await admin(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`).catch(e => console.error("drop", e.message));
  await closeDb();
  summary();
})();
