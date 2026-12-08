// tests/race2-stored-totals.test.js · RACE-2. TWO RECOMPUTES FOR ONE PERSON
// NEVER LOSE A GIFT FROM THE STORED TOTAL.
//
// CI, 8 Dec (#672, shard 5): after race1's ten gifts at once, the after-battery
// check found d_race1_gift stored at $151.00 over 9 gifts; its rows say $185.00
// over 11. The stored total is one UPDATE whose SUM reads the snapshot taken
// when the statement starts. A recompute that started before another gift
// committed waited on the row the other recompute held, then wrote its older
// sum over the newer one. server/donors/donorSummary.js now locks the people
// first (SELECT ... FOR UPDATE, in a transaction), so the UPDATE after it reads
// a snapshot taken once every earlier writer committed.
//
// This forces that interleaving with a second real connection, both ways a
// recompute is called:
//   §1 THE POOL'S OWN run (the single gift add): gift A is committed on the
//      pool. B adds a gift and recomputes in an open transaction, holding the
//      person. Gift A's recompute starts; once Postgres shows it waiting on B,
//      B commits. The stored total must count all three gifts.
//   §2 A CALLER'S OWN TRANSACTION (an import, a merge's client): the same, with
//      gift A's recompute inside an explicit transaction of its own.
//
// Gift A is committed before B opens because a gift insert waits on another
// open transaction's gift insert in the same org (the org-level statement
// triggers on gifts, trg_org_change_insert), so the two inserts cannot overlap;
// the two recomputes can, and that is the race.
//
// PLANTED: with the lock taken out (recomputeSummaries back to the bare UPDATE,
// 8 Dec) both sections are red: §1 stores $125.00 over 2 gifts and §2 $135.00
// over 2, each missing B's $40 gift. With the lock, both green.
//
// Its own fixture org (org_race2), made-up people, never the demo org.
"use strict";

process.env.DATABASE_URL = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
if (/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL)) process.env.DB_SSL = "disable";
const { Client } = require("pg");
const { ok, summary, q, closeDb } = require("./helpers");
const Q = require("../server/db/query");
const { pool } = require("../server/db/pool");
const { recomputeSummaries } = require("../server/donors/donorSummary");

const ORG = "org_race2";
const WHO = "d_race2_person";
const today = require("./clock").civilDay();

async function freshOrg() {
  for (const t of ["gifts", "interactions", "donors", "users"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).catch(() => {});
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone)
           VALUES ($1,'Race Two Fixture','race-two-t',1,'active','team','America/New_York')`, [ORG]);
}

async function startOver() {
  await q(`DELETE FROM gifts WHERE org_id=$1`, [ORG]);
  await q(`DELETE FROM donors WHERE org_id=$1`, [ORG]);
  await q(`INSERT INTO donors (id,org_id,name,email,created_by,created_by_name)
           VALUES ($1,$2,'Wren Halloway','wren.halloway@example.org','system:test','test')`, [WHO, ORG]);
  await gift(q, "g_race2_first", 100);
  await recomputeSummaries(Q.run, ORG, [WHO]);
}
const gift = (run, id, amount) => run(
  `INSERT INTO gifts (id,org_id,donor_id,amount,date) VALUES ($1,$2,$3,$4,$5)`, [id, ORG, WHO, amount, today]);

async function stored() {
  const [r] = await q(`SELECT total_giving::numeric AS total, gift_count AS n FROM donors WHERE org_id=$1 AND id=$2`, [ORG, WHO]);
  const [g] = await q(`SELECT COALESCE(SUM(amount),0)::numeric AS total, COUNT(*)::int AS n FROM gifts WHERE org_id=$1 AND donor_id=$2`, [ORG, WHO]);
  return { stored: `${Number(r.total).toFixed(2)} over ${r.n}`, rows: `${Number(g.total).toFixed(2)} over ${g.n}` };
}

// Until Postgres shows a backend other than `holder` waiting on a lock in this database.
async function waitsOn(holder) {
  for (let i = 0; i < 200; i++) {
    const w = await q(`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND pid <> $1
                         AND wait_event_type = 'Lock'`, [holder]);
    if (w.length) return true;
    await new Promise(r => setTimeout(r, 25));
  }
  return false;
}

async function holdingB() {
  const B = new Client({ connectionString: process.env.DATABASE_URL });
  await B.connect();
  const [{ pid }] = (await B.query("SELECT pg_backend_pid() AS pid")).rows;
  const runB = (sql, p) => B.query(sql, p).then(r => r.rows);
  await B.query("BEGIN");
  await gift(runB, "g_race2_b", 40);
  await recomputeSummaries(runB, ORG, [WHO]);   // B holds the person until it commits
  return { B, pid };
}

(async () => {
  await freshOrg();

  // §1 the pool's own run
  await startOver();
  {
    await gift(q, "g_race2_a", 25);                                   // committed on the pool
    const { B, pid } = await holdingB();
    const a = recomputeSummaries(Q.run, ORG, [WHO]);                   // the gift's own recompute
    const waited = await waitsOn(pid);
    await B.query("COMMIT"); await B.end();
    await a;
    const s = await stored();
    ok("§1 a gift's recompute that waited on another's keeps both gifts (the pool's run)",
       waited && s.stored === "165.00 over 3" && s.stored === s.rows, { waited, ...s });
  }

  // §2 a caller's own transaction
  await startOver();
  {
    await gift(q, "g_race2_a2", 35);                                  // committed on the pool
    const { B, pid } = await holdingB();
    const A = new Client({ connectionString: process.env.DATABASE_URL });
    await A.connect();
    const runA = (sql, p) => A.query(sql, p).then(r => r.rows);
    await A.query("BEGIN");
    const a = recomputeSummaries(runA, ORG, [WHO]);
    const waited = await waitsOn(pid);
    await B.query("COMMIT"); await B.end();
    await a;
    await A.query("COMMIT"); await A.end();
    const s = await stored();
    ok("§2 a recompute inside a caller's transaction that waited on another's keeps both gifts",
       waited && s.stored === "175.00 over 3" && s.stored === s.rows, { waited, ...s });
  }

  await freshOrg().catch(() => {});
  await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).catch(() => {});
  await pool.end().catch(() => {});
  await closeDb();
  summary();
})().catch(async e => { console.error(e); try { await pool.end(); } catch {} try { await closeDb(); } catch {} process.exit(1); });
