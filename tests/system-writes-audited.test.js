// tests/system-writes-audited.test.js · AUDIT-3. NOTHING CHANGES A PERSON'S TASKS WITHOUT A LINE IN THE AUDIT
// SAYING WHO OR WHAT DID IT.
//
// The fleet (Jarvis, 13 to 14 Dec): "the two Tasks due Today were silently replaced ... a full Settings
// Audit diagnostic found no actor, job, or entry that explains it", and the audit's "background job actor
// filters ... and record types (background job, sweep, run auto lapse) all return zero".
// Staging's own rows named the job: giftStartSteps, registered straight on jobQueue.define (no recordTick,
// so no tick_log and no audit row), voided W303 Decline's "Their card was declined ... Reach out?" task in
// raw SQL at 05:47 UTC. A voided task is in no view and no search.
//
//   §A the job from item 1, through the real seam (jobTick, as jobQueue.define runs it): every task row it
//      writes carries a system: actor and an audit row; it CLOSES a task a person can see (Done, with the
//      reason), never voids it; the job's "Who" filter and the "background job" record type find its rows.
//   §B a task a job opens by moving a Thread step (the database mirrors the step as a task) has its row.
//   §C a person pressing "run it now" on a job is a "background job" row, old route-word rows included, and
//      the filter offers no type nothing can fill ("sweep", "run auto lapse").
//   §D every periodic job is classified, and the seam refuses one that is not.
//   §E a job that closes a task through its Thread step, or deletes one, has its rows (server/db/jobActor.js
//      carries the job on its statements; the task trigger writes them), and its run row with no org list.
//
// Planted defect (PR): closeTasks with its insertAuditRow removed. §A's "every row it wrote has an audit
// row" and the Who-filter assertions go red; restored, green. On main §A is red outright (the task is
// voided, no row, no tick_log).
const bcrypt = require("bcryptjs");
const fs = require("fs");
const path = require("path");
const { ok, summary, q, closeDb, login, api, civilToday } = require("./helpers");

const ORG = "org_audit3t";
const ADMIN = "admin@audit3t.local";
const P = id => `d_a3_${id}`;
const JOB_WHO = "Steward (background job: giftStartSteps)";

async function wipe() {
  const orgTables = (await q(`SELECT table_name FROM information_schema.columns
                                WHERE table_schema='public' AND column_name='org_id' AND table_name NOT IN ('orgs','fin_audit_log')`)).map(r => r.table_name);
  for (let pass = 0; pass < 6; pass++) {
    for (const t of orgTables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [ORG]).catch(() => {});
    const gone = await q(`DELETE FROM orgs WHERE id=$1 AND NOT EXISTS (SELECT 1 FROM fin_audit_log WHERE org_id=$1)`, [ORG]).then(() => true).catch(() => false);
    if (gone) break;
  }
}
const taskSnap = async () => Object.fromEntries((await q(
  `SELECT id, title, done, voided_at, closed_reason, created_by, completed_by_name FROM tasks WHERE org_id=$1`, [ORG])).map(r => [r.id, r]));

(async () => {
  // Audit rows are append-only, so the org stays and its people are made fresh each run.
  await wipe();
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone)
           VALUES ($1,'Audit Three Fixture','audit-three-t',1,'active','team','America/New_York') ON CONFLICT (id) DO NOTHING`, [ORG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_audit3t',$1,$2,$3,'Audit Admin','admin')
           ON CONFLICT (id) DO NOTHING`, [ORG, ADMIN, bcrypt.hashSync("loadtest1234", 10)]);
  const run = (await q(`SELECT substr(md5(random()::text),1,6) AS r`))[0].r;   // this run's people, apart from earlier runs' audit rows
  const R = id => P(id) + "_" + run;
  for (const [id, name] of [["decline", "A3 Decline"], ["opener", "A3 Opener"], ["aside", "A3 Aside"]]) {
    await q(`INSERT INTO donors (id,org_id,name,email,created_by,created_by_name) VALUES ($1,$2,$3,$4,'system:test','test')`,
      [R(id), ORG, name, `${id}-${run}@audit3t.local`]);
  }
  const tok = await login(ADMIN);
  const T = civilToday();

  // ── §A THE JOB FROM ITEM 1 ──────────────────────────────────────────────
  // The fleet's shape: a declined $10 card, the webhook's "Reach out?" task on that start, then a gift from
  // them; one start left unfinished a day (the sweep opens a step); one set aside (its step closes).
  await q(`INSERT INTO gift_starts (id,org_id,form_name,form_path,amount,email,first_name,started_at,declined_at,created_by,created_by_name) VALUES
             ($1,$4,'Giving page','/give/audit-three-t',10,$5,'A3',NOW() - interval '3 hours',NOW() - interval '3 hours','system:give-form','Giving form'),
             ($2,$4,'Year-End','/give/audit-three-t/year-end',100,$6,'A3',NOW() - interval '25 hours',NULL,'system:give-form','Giving form'),
             ($3,$4,'Spring','/give/audit-three-t/spring',40,$7,'A3',NOW() - interval '30 hours',NULL,'system:give-form','Giving form')`,
    [`gs_a3d_${run}`, `gs_a3o_${run}`, `gs_a3a_${run}`, ORG, `decline-${run}@audit3t.local`, `opener-${run}@audit3t.local`, `aside-${run}@audit3t.local`]);
  await q(`INSERT INTO tasks (id,org_id,title,due,priority,type,done,donor_id,created_by,created_by_name,gift_start_id)
           VALUES ($1,$2,'Their card was declined today. Reach out?',$3,'high','call',0,$4,'system:stripe-webhook','Stripe (online)',$5),
                  ($6,$2,'Started a $40 gift on the Spring page and didn''t finish',$3,'medium','email',0,$7,'system:job:giftStartSteps',$8,$9)`,
    [`t_a3d_${run}`, ORG, T, R("decline"), `gs_a3d_${run}`, `t_a3a_${run}`, R("aside"), JOB_WHO, `gs_a3a_${run}`]);
  await q(`UPDATE gift_starts SET dismissed_at = NOW() WHERE id=$1`, [`gs_a3a_${run}`]);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,created_by,created_by_name) VALUES ($1,$2,$3,10,$4,'system:test','test')`,
    [`g_a3_${run}`, ORG, R("decline"), T]);

  const before = await taskSnap();
  const [{ m: mark }] = await q(`SELECT NOW() AS m`);
  // The run the queue makes: jobQueue.define wraps every periodic job in jobTick.tick.
  const JT = require("../server/jobs/jobTick");
  const res = await JT.tick("giftStartSteps", () => require("../server/give/giftStartSteps").sweep(ORG));
  const after = await taskSnap();
  const wrote = Object.keys(after).filter(id => JSON.stringify(after[id]) !== JSON.stringify(before[id]));
  const audit = await q(`SELECT entity_id, user_id, user_name, action, entity_type, summary FROM fin_audit_log
                          WHERE org_id=$1 AND created_at >= $2`, [ORG, mark]);
  ok("§A the job changed three tasks (one opened, two closed)", res.opened === 1 && res.closed === 2 && wrote.length === 3, { res, wrote });
  ok("§A every task it wrote is stamped by a system: actor",
     wrote.every(id => /^system:/.test(after[id].created_by) && (!after[id].done || after[id].completed_by_name === JOB_WHO)), wrote.map(id => after[id]));
  ok("§A every task it wrote has an audit row by a system: actor",
     wrote.every(id => audit.some(a => a.entity_id === id && a.entity_type === "task" && /^system:/.test(a.user_id))),
     { wrote, audit: audit.map(a => [a.entity_id, a.user_id, a.action]) });
  const dec = after[`t_a3d_${run}`];
  ok("§A the declined card's task is CLOSED with the reason, never voided",
     dec.done === 1 && !dec.voided_at && dec.closed_reason === `Closed by ${JOB_WHO}: a gift came from them after it was opened`, dec);
  ok("§A the one set aside says so", after[`t_a3a_${run}`].closed_reason === `Closed by ${JOB_WHO}: someone set the unfinished gift aside`, after[`t_a3a_${run}`]);
  const tick = await q(`SELECT ok FROM tick_log WHERE name='giftStartSteps' AND started_at >= $1`, [mark]);
  ok("§A the run is in tick_log and the audit has its 'background job' row for this org",
     tick.length === 1 && tick[0].ok === true && audit.some(a => a.entity_type === "background job" && a.user_id === "system:job:giftStartSteps"), { tick, audit });
  const done = await api("GET", "/tasks?view=done&scope=all", tok);
  const shown = (done.body || []).find(t => t.id === `t_a3d_${run}`);
  ok("§A a person sees it in Done, with the reason", !!shown && shown.closed_reason === dec.closed_reason, (done.body || []).map(t => t.id));
  const byWho = await api("GET", `/audit/log?actor=${encodeURIComponent(JOB_WHO)}&limit=500`, tok);
  const whoIds = new Set((byWho.body.rows || []).map(r => r.entity_id));
  ok("§A the job's Who filter finds its run and every task it closed",
     whoIds.has("giftStartSteps") && whoIds.has(`t_a3d_${run}`) && whoIds.has(`t_a3a_${run}`) && (byWho.body.facets.actors || []).includes(JOB_WHO),
     [...whoIds]);
  const opened = wrote.find(id => !before[id]);
  ok("§A the task it opened is found by its person", !!opened && (await api("GET", `/audit/log?person=${R("opener")}`, tok)).body.rows.some(r => r.entity_id === opened), opened);
  const byType = await api("GET", "/audit/log?entityType=background%20job&limit=500", tok);
  ok("§A the 'background job' record type finds the run", (byType.body.rows || []).some(r => r.entity_id === "giftStartSteps" && r.user_id === "system:job:giftStartSteps"),
     (byType.body.rows || []).map(r => [r.entity_id, r.user_id]));
  // Reopened by a person: back in Today, and the reason goes with the close.
  const re = await api("POST", `/tasks/t_a3d_${run}/complete`, tok, { done: false });
  const [reo] = await q(`SELECT done, closed_reason FROM tasks WHERE id=$1`, [`t_a3d_${run}`]);
  ok("§A Reopen brings it back without the close reason", re.status === 200 && reo.done === 0 && reo.closed_reason === null, { s: re.status, reo });

  // ── §B A TASK A JOB OPENS BY MOVING A THREAD STEP ───────────────────────
  // The journey sweep opens a step on a person's Thread (threads.created_by system:journey); the database
  // mirrors it as their task. That task has its row, by the journey.
  const [{ m: markB }] = await q(`SELECT NOW() AS m`);
  await q(`INSERT INTO threads (id,org_id,donor_id,next_step_type,next_step_label,due_date,opened_on,created_by,created_by_name)
           VALUES ($1,$2,$3,'follow_up','Send the pledge reminder',$4,$4,'system:journey','Steward (journey)')`, [`th_a3_${run}`, ORG, R("opener"), T]);
  const [mirror] = await q(`SELECT id, created_by FROM tasks WHERE thread_id=$1`, [`th_a3_${run}`]);
  const rowB = mirror && (await q(`SELECT user_id, user_name, entity_type, action FROM fin_audit_log WHERE org_id=$1 AND entity_id=$2 AND created_at >= $3`,
    [ORG, mirror.id, markB]))[0];
  ok("§B the Thread's task has a row by the journey that opened it", !!rowB && rowB.user_id === "system:journey" && rowB.entity_type === "task" && rowB.action === "created",
     { mirror, rowB });

  // ── §E A JOB THAT CHANGES A TASK THROUGH ITS THREAD, OR DELETES ONE ─────
  // Most jobs never touch tasks: they close a Thread step (journeys, the mailbox read, auto-send) and the
  // database mirrors it, or they purge a person's rows (the trash). Inside the job those statements carry it
  // (server/db/jobActor.js) and the task trigger writes the row. The job returns no org list, so its "ran"
  // row comes from the orgs the trigger noted. A person's own close carries nothing and writes no job row.
  const { run: dbRun } = require("../db");
  await q(`INSERT INTO threads (id,org_id,donor_id,next_step_type,next_step_label,due_date,opened_on,created_by,created_by_name)
           VALUES ($1,$2,$3,'follow_up','A3 thank them',$4,$4,'u_audit3t','Audit Admin'),
                  ($5,$2,$6,'follow_up','A3 person closes',$4,$4,'u_audit3t','Audit Admin')`, [`th_a3e_${run}`, ORG, R("aside"), T, `th_a3p_${run}`, R("decline")]);
  await q(`INSERT INTO tasks (id,org_id,title,due,priority,type,done,donor_id,created_by,created_by_name)
           VALUES ($1,$2,'A3 old reminder',$3,'low','todo',0,$4,'u_audit3t','Audit Admin')`, [`t_a3x_${run}`, ORG, T, R("aside")]);
  const [{ m: markE }] = await q(`SELECT NOW() AS m`);
  await JT.tick("runJourneySweep", async () => {
    await dbRun(`UPDATE threads SET closed_at=NOW(), close_kind='dismissed', close_reason='A3 replaced by the next step' WHERE id=? AND org_id=?`, [`th_a3e_${run}`, ORG]);
    await dbRun(`DELETE FROM tasks WHERE id=? AND org_id=?`, [`t_a3x_${run}`, ORG]);
    return 1;   // a count, as the journey sweep returns: no org list
  });
  await dbRun(`UPDATE threads SET closed_at=NOW(), close_kind='dismissed', close_reason='A3 done by hand' WHERE id=? AND org_id=?`, [`th_a3p_${run}`, ORG]);   // a person's, outside any job
  const [mirE] = await q(`SELECT id, done FROM tasks WHERE thread_id=$1`, [`th_a3e_${run}`]);
  const [mirP] = await q(`SELECT id FROM tasks WHERE thread_id=$1`, [`th_a3p_${run}`]);
  const rowsE = await q(`SELECT entity_id, user_id, user_name, action, entity_type FROM fin_audit_log WHERE org_id=$1 AND created_at >= $2`, [ORG, markE]);
  const JOURNEY = "system:job:runJourneySweep";
  ok("§E the step a job closed: its task is closed, with a row by the job",
     mirE && mirE.done === 1 && rowsE.some(a => a.entity_id === mirE.id && a.action === "closed" && a.user_id === JOURNEY), { mirE, rowsE });
  ok("§E the task a job deleted has a row by the job", rowsE.some(a => a.entity_id === `t_a3x_${run}` && a.action === "deleted" && a.user_id === JOURNEY), rowsE);
  ok("§E the job returned no orgs and still has its 'ran' row here", rowsE.some(a => a.entity_type === "background job" && a.user_id === JOURNEY), rowsE);
  ok("§E a person's own close writes no system row", !rowsE.some(a => mirP && a.entity_id === mirP.id), rowsE);
  const byJourney = await api("GET", `/audit/log?actor=${encodeURIComponent("Steward (background job: runJourneySweep)")}&limit=500`, tok);
  ok("§E the journey job's Who filter finds both", ["closed", "deleted"].every(a => (byJourney.body.rows || []).some(r => r.action === a)),
     (byJourney.body.rows || []).map(r => [r.entity_id, r.action]));

  // ── §C THE FILTERS FIND SYSTEM WORK ─────────────────────────────────────
  const [{ m: markC }] = await q(`SELECT NOW() AS m`);
  const hand = await api("POST", "/gift-starts/sweep", tok, {});
  // SQUARE-1: the audit row is written once the answer has gone out, so a busy runner read before it landed.
  let handRow = null;
  for (let i = 0; i < 25 && !handRow; i++) {
    [handRow] = await q(`SELECT entity_type, action FROM fin_audit_log WHERE org_id=$1 AND request_path LIKE '/gift-starts/sweep%' AND created_at >= $2`, [ORG, markC]);
    if (!handRow) await new Promise(r => setTimeout(r, 200));
  }
  ok("§C 'run it now' is a background job the person ran", hand.status === 200 && !!handRow && handRow.entity_type === "background job" && handRow.action === "ran", handRow);
  // A row written before AUDIT-3 named the route's last word.
  await q(`INSERT INTO fin_audit_log (id,org_id,user_id,actor_kind,action,entity_type,request_method,request_path,status_code,created_at)
           VALUES ($1,$2,'u_audit3t','user','created','run auto lapse','POST','/pipeline/run-auto-lapse',200,NOW())`, [`al_a3old_${run}`, ORG]);
  const all = await api("GET", "/audit/log?limit=1", tok);
  const types = all.body.facets.entityTypes || [];
  ok("§C the filter offers no type nothing can fill ('sweep', 'run auto lapse')", types.includes("background job") && !types.includes("sweep") && !types.includes("run auto lapse"), types);
  const old = await api("GET", "/audit/log?entityType=background%20job&limit=500", tok);
  ok("§C and the old row is found as a background job", (old.body.rows || []).some(r => r.id === `al_a3old_${run}` && r.entity_type === "background job" && r.action === "ran"));

  // ── §D EVERY PERIODIC JOB PASSES THE SEAM ───────────────────────────────
  const JA = require("../server/jobs/jobAudit");
  const ROOT = path.join(__dirname, "..");
  const names = new Set();
  const walk = d => { for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    if (f.name === "node_modules" || f.name.startsWith(".")) continue;
    const p = path.join(d, f.name);
    if (f.isDirectory()) walk(p); else if (/\.js$/.test(f.name)) {
      for (const m of fs.readFileSync(p, "utf8").matchAll(/(?:\.define|\bevery)\(\s*"([A-Za-z0-9_]+)"/g)) names.add(m[1]);
    } } };
  for (const d of ["server", "routes"]) walk(path.join(ROOT, d));
  const loose = [...names].filter(n => !JA.jobKind(n));
  ok(`§D every one of the ${names.size} periodic jobs is classified in jobAudit.js`, names.size > 40 && loose.length === 0, loose);
  const src = fs.readFileSync(path.join(ROOT, "server/jobs/jobQueue.js"), "utf8");
  ok("§D jobQueue.define runs each job through jobTick", /function define\([^)]*\)\s*\{[^]*?require\("\.\/jobTick"\)\.tick\(name/.test(src));
  let refused = false;
  await JT.tick("audit3NeverClassified", async () => null).catch(e => { refused = /not classified/.test(e.message); });
  ok("§D the seam refuses a job nobody classified", refused);

  await closeDb();
  summary("system-writes-audited");
})().catch(async e => { console.error(e); await closeDb().catch(() => {}); process.exit(1); });
