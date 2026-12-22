#!/usr/bin/env node
// scripts/ops/thread4-walk-kind.js · THREAD-4 item 5. STAGING'S WALK ORG IS KIND FIXTURE, SO NO MORNING EMAIL GOES FROM IT.
//
// The morning email never goes from an org whose Kind is set to Demo or Fixture (server/mail/morningToday.js
// neverSends; ORG-1: a difference is a setting, never an id in app code). The demo and org_creo are Kind Demo already.
// Staging's walk org had no Kind set, so this sets it to Fixture, once, with one audit row. staging-seed.js sets it on
// every rebuild from now on. Its background work is unchanged: that is its own switch (run_background_work).
// "Send me a test" still goes from it, to the signed-in person's own address only: that is how the walk sees the email.
//
//   DATABASE_URL=… node scripts/ops/thread4-walk-kind.js            dry run (reads only)
//   DATABASE_URL=… node scripts/ops/thread4-walk-kind.js --apply    writes (through writerDbUrl)
"use strict";
const { Pool } = require("pg");
const { newId } = require("../../server/shared/newId");

const WALK = "org_stagewalk";
const BY = "system:thread4-walk-kind";

async function run(pool, { apply = false, log = console.log } = {}) {
  const q = (s, a = []) => pool.query(s, a).then(r => r.rows);
  const [org] = await q("SELECT id, org_kind FROM orgs WHERE id = $1", [WALK]);
  if (!org) { log(`${WALK}: not in this database. Nothing to do.`); return { wrote: 0 }; }
  if (org.org_kind === "fixture") { log(`${WALK}: Kind is Fixture already. Nothing to change.`); return { wrote: 0 }; }
  log(`${WALK}: Kind is ${org.org_kind || "not set"}. ${apply ? "Setting it to Fixture." : "Would set it to Fixture."}`);
  if (!apply) return { wrote: 0 };
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const done = await c.query("UPDATE orgs SET org_kind = 'fixture' WHERE id = $1 AND org_kind IS DISTINCT FROM 'fixture'", [WALK]);
    if (done.rowCount) {
      await c.query(`INSERT INTO fin_audit_log (id, org_id, user_id, user_name, actor_kind, action, entity_type, entity_id, entity_label, before_fields, after_fields, summary, record_count)
                     VALUES ($1,$2,$3,'Steward','system','org kind','org setting',$2,'Kind',$4::jsonb,$5::jsonb,$6,1)`,
        [newId("al"), WALK, BY, JSON.stringify({ kind: org.org_kind || null }), JSON.stringify({ kind: "fixture" }), "Staging's walk org is Kind Fixture, so no morning email goes from it."]);
    }
    await c.query("COMMIT");
    log(`Applied: ${done.rowCount} org changed.`);
    return { wrote: done.rowCount };
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }
}

async function main() {
  const apply = process.argv.includes("--apply");
  const url = apply ? require("../lib/prodGuard").writerDbUrl() : process.env.DATABASE_PUBLIC_URL || process.env.DATABASE_URL;
  if (!url) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const pool = new Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false } });
  try { await run(pool, { apply }); } finally { await pool.end(); }
}
if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { run };
