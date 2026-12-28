// tests/lib/fix145Checks.js · FIX-145, run by tests/scores1-recompute.test.js §6.
//
// THE TWO KINDS OF RESCORING TAKE TURNS. The full pass reads the whole org and writes at its end. One held at its write,
// five things happen: a gift, a call, a new person with a gift, a gift deleted, a person moved to Trash. Once everything has
// settled, each of them has the score a full pass made afterwards gives them.
//
// NOTHING HERE IS TIMED. The pass is held by a lock on the row it writes first, and the check waits until the write is seen
// waiting. The changes are let run, or found to have been put back, before the pass is let go.
//
// HOW IT GOES RED: take the lock out of recomputePeople (server/donors/handlers/scores.js), which is main before
// FIX-145: all five end on the old score, no score, or a score back from the Trash. Drop the schedule() there: the people are
// lost. Put withTryAdvisoryLock back round it, which holds a second connection: the one-connection check. Drop the throw: the last.
"use strict";
const bcrypt = require("bcryptjs");
const { Client } = require("pg");
const { login, api, q, drainQueue } = require("../helpers");
const { civilDay, dayOffset } = require("../clock");

const ORG = "org_scores1b", KEY = `scores:${ORG}`;
const TABLES = ["job_queue", "donor_scores", "donor_rhythm", "donor_drift", "interactions", "tasks", "threads", "fin_transactions", "gifts", "donors", "fin_funds", "accounts", "users"];
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function reset() {
  for (const t of TABLES) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
  for (let i = 0; i < 25; i++) {
    const err = await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).then(() => null, e => e);
    if (!err) return;
    const t = err.table || (/on table "(\w+)"/.exec(err.message || "") || [])[1];
    if (!t || t === "orgs") throw err;
    await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]);
  }
}
async function until(what, fn, ms = 30000) {
  const t0 = performance.now();
  for (;;) {
    const r = await fn();
    if (r) return r;
    if (performance.now() - t0 > ms) throw new Error(`§6: never saw ${what}`);
    await sleep(40);
  }
}
const jobs = () => q(`SELECT id, status, payload FROM job_queue WHERE key=$1 ORDER BY created_at`, [KEY]);
const due = when => q(`UPDATE job_queue SET run_after = ${when} WHERE key=$1 AND status='waiting'`, [KEY]);
const scoreOf = async id => (await q(`SELECT generosity, engagement FROM donor_scores WHERE org_id=$1 AND donor_id=$2`, [ORG, id]))[0] || null;
const names = (job, id) => ((job.payload || {}).donorIds || []).includes(id);
async function connect() {
  const c = new Client({ connectionString: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest",
    ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } });
  await c.connect();
  return c;
}

async function takeTurns(ok) {
  await reset();
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ($1,'Scores Two','scores1b',1,'active','team')`, [ORG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Scores Admin','admin')`,
    ["u_" + ORG, ORG, "scores1b@test.local", bcrypt.hashSync("loadtest1234", 4)]);
  await q(`INSERT INTO donors (id,org_id,name,person_types,created_by) SELECT 's1b_'||lpad(i::text,2,'0'),$1,'Person '||i,'["donor"]'::jsonb,'system:test' FROM generate_series(0,19) i`, [ORG]);
  for (let k = 0; k < 4; k++)
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,created_by) SELECT 's1bg_'||i||'_'||$3::int,$1,'s1b_'||lpad(i::text,2,'0'),20+i*10,$2,'cash','Check','system:test' FROM generate_series(0,19) i`,
      [ORG, dayOffset(-(400 + 90 * k)), k]);
  const T = await login("scores1b@test.local");
  const did = async (m, p, b) => { const r = await api(m, p, T, b); if (r.status >= 300) throw new Error(`§6 ${m} ${p}: ${r.status} ${r.text.slice(0, 200)}`); return r.body; };
  const pass = () => did("POST", "/scores/recompute");
  await pass();

  // Whoever the pass writes first is held (the pass's own read, engagement.js scoreOrg); the changes are to people it writes later.
  const order = (await q(`SELECT id FROM donors WHERE org_id = $1 AND deleted_at IS NULL AND erased_at IS NULL`, [ORG])).map(r => r.id);
  const first = order[0], [gives, called, loses, trashed] = order.slice(-4);
  const before = { [gives]: await scoreOf(gives), [called]: await scoreOf(called), [loses]: await scoreOf(loses), [trashed]: await scoreOf(trashed) };

  const x = await connect();
  let fresh, held;
  try {
    await x.query("BEGIN");
    await x.query(`SELECT 1 FROM donor_scores WHERE org_id=$1 AND donor_id=$2 FOR UPDATE`, [ORG, first]);
    held = pass();
    held.catch(() => {});
    await until("the full pass waiting at its write", async () => (await q(
      `SELECT COUNT(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'INSERT INTO donor_scores%'`))[0].n);
    const free = await q(`SELECT donor_id FROM donor_scores WHERE org_id=$1 AND donor_id = ANY($2) FOR UPDATE SKIP LOCKED`, [ORG, Object.keys(before)]);
    ok("§6 a full rescoring is held after its read and before it wrote any of these people", free.length === 4, free);

    await did("POST", `/donors/${gives}/gifts`, { amount: 9000, date: civilDay(), type: "cash", paymentMethod: "Check", confirmed: true, confirmOutlier: true });
    await did("POST", `/donors/${called}/interactions`, { type: "call", note: "Talked about the pantry", date: civilDay() });
    const made = await did("POST", "/donors", { name: "Brand New", email: "new@scores1b.test" });
    fresh = made.id || made.donor.id;
    await did("POST", `/donors/${fresh}/gifts`, { amount: 50, date: civilDay(), type: "cash", paymentMethod: "Check" });
    const [lost] = await q(`SELECT id FROM gifts WHERE org_id=$1 AND donor_id=$2 ORDER BY date DESC LIMIT 1`, [ORG, loses]);
    await did("DELETE", `/gifts/${lost.id}`);
    await did("DELETE", `/donors/${trashed}`);
    await drainQueue({ orgId: ORG });

    // Their rescoring has had its go (one that names each of them is done), and the pass still hasn't written.
    const five = [gives, called, fresh, loses, trashed];
    await due("NOW()");
    await until("a rescoring of the five that has had its go", async () => { const js = await jobs(); return five.every(id => js.some(j => j.status === "done" && names(j, id))); });
    const again = await until("the five put back", async () => {
      const w = (await jobs()).filter(j => j.status === "waiting");
      return w.length && five.every(id => names(w[0], id)) ? w : null;
    }, 8000).catch(() => []);
    await due("NOW() + INTERVAL '10 minutes'");
    ok("§6 while a full rescoring runs, one person's leaves exactly one waiting job with everybody in it", again.length === 1, (await jobs()).map(j => [j.status, j.payload]));
  } finally { await x.query("ROLLBACK").catch(() => {}); await x.end(); }
  await held;
  await due("NOW()");
  await drainQueue({ orgId: ORG, scores: true, timeout: 60000 });

  const ends = {}, right = {};
  for (const id of [gives, called, fresh, loses, trashed]) ends[id] = await scoreOf(id);
  await pass();
  for (const id of [gives, called, fresh, loses, trashed]) right[id] = await scoreOf(id);
  // Each on the score the change moved: everybody else's place waits for a full pass, by SCORES-1's rule.
  const same = (id, k) => !!ends[id] && !!right[id] && ends[id][k] === right[id][k];
  const seen = id => ({ before: before[id], ends: ends[id], right: right[id] });
  ok("§6 a gift saved while everybody is rescored: Giving strength keeps the gift", right[gives].generosity > before[gives].generosity && same(gives, "generosity"), seen(gives));
  ok("§6 a call logged then: closeness keeps the call", right[called].engagement > before[called].engagement && same(called, "engagement"), seen(called));
  ok("§6 a new person added then, with a gift: they have a score", same(fresh, "generosity") && right[fresh].generosity > 0, seen(fresh));
  ok("§6 a gift deleted then: Giving strength stays without it", right[loses].generosity < before[loses].generosity && same(loses, "generosity"), seen(loses));
  ok("§6 a person moved to Trash then: their score doesn't come back", !!before[trashed] && ends[trashed] === null && right[trashed] === null, seen(trashed));

  // One connection is enough: with all the others taken it still finishes. A second one asked for while the first holds the lock
  // is how a worker's jobs all waited for each other. The limit is only for the red run, which would wait for ever.
  const { pool, POOL_MAX } = require("../../server/db/pool"), { recomputePeople } = require("../../server/donors/handlers/scores");
  await q(`DELETE FROM donor_scores WHERE org_id=$1 AND donor_id=$2`, [ORG, gives]);
  const role = process.env.STEWARD_PROCESS, taken = [];
  process.env.STEWARD_PROCESS = "worker";   // as where these jobs run: the web keeps two connections back for its readers
  for (let i = 0; i < POOL_MAX - 1; i++) taken.push(await pool.connect());
  const alone = recomputePeople(ORG, [gives]).then(() => "finished", e => e.message);
  const got = await Promise.race([alone, sleep(8000).then(() => "still waiting for a second connection")]);
  for (const c of taken) c.release();
  await alone;
  if (role === undefined) delete process.env.STEWARD_PROCESS; else process.env.STEWARD_PROCESS = role;
  const back = await scoreOf(gives), look = await connect();
  const [lock] = (await look.query("SELECT pg_try_advisory_lock(hashtext($1)) AS free", [`donor_scores:${ORG}`])).rows;
  await look.end();
  ok("§6 one person's rescoring needs one connection, and gives the lock back", got === "finished" && !!back && lock.free === true, { got, back, lock, POOL_MAX });

  // When the people can't be put back on the queue, the run fails, and a job that fails is tried again (jobs1-outbox §1).
  const JQ = require("../../server/jobs/jobQueue");
  const enqueue = JQ.enqueue, holder = await connect();
  try {
    await holder.query("SELECT pg_advisory_lock(hashtext($1))", [`donor_scores:${ORG}`]);
    JQ.enqueue = async () => { throw new Error("planted: the queue can't be written"); };
    const r = await recomputePeople(ORG, [gives]).then(() => "ended as if done", e => e.message);
    ok("§6 people who can't be put back make the job fail, so it is tried again", /could not be queued again/.test(r), r);
  } finally { JQ.enqueue = enqueue; await holder.end(); }
  await reset();
}

module.exports = { takeTurns };
