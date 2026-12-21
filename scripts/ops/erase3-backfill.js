#!/usr/bin/env node
// ERASE-3 item 1 · A RECORD FOR EVERY ERASURE FROM BEFORE ERASE-3, MARKED "RECORDED AFTER THE FACT".
//
// From ERASE-3 an erasure writes its own record (server/erasure/records.js, inside erasePerson's transaction). People
// erased before it have none, so Privacy's list would be shorter than its count. For each erased person with no record
// this writes one, from what ERASE-2 kept:
//   when        donors.erased_at (the org's own day)
//   who erased  the audit row "erased a person at their request" for that record (its user's name and current role),
//               else "Steward"
//   who asked   "Not recorded"
//   counts      the gifts kept and their total, by Finance's erased rule; everything that was deleted is gone, so the
//               other counts are left unknown (the row says "not counted"), never written as 0
// Nothing else is changed, and nothing is ever deleted.
//
// Dry run by default, in one READ ONLY transaction. --apply runs in one transaction through prodGuard.writerDbUrl (a
// remote database also needs --i-know-this-is-prod). Prints org ids, record ids and numbers, never a name (an erased
// record has none). Skips org_creo and org_b72demo. Running it twice finds nothing the second time.
// Jonathan runs it on staging, then prod after Ship (docs/needs-jonathan/ERASE-3.md).
//
// Usage:
//   node scripts/ops/erase3-backfill.js                          # every org, dry run
//   node scripts/ops/erase3-backfill.js --org=<org_id>
//   node scripts/ops/erase3-backfill.js --org=<org_id> --apply [--i-know-this-is-prod]
"use strict";
const { Pool } = require("pg");
const RECORDS = require("../../server/erasure/records");

const SKIP_ORGS = ["org_creo", "org_b72demo"];
const arg = name => { const a = process.argv.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };

const FIND = `SELECT d.org_id, d.id, d.erased_at,
       a.user_id, a.user_name, u.role
  FROM donors d
  LEFT JOIN LATERAL (SELECT l.user_id, l.user_name FROM fin_audit_log l
                      WHERE l.org_id = d.org_id AND l.entity_id = d.id AND l.action ILIKE 'erased a person%'
                      ORDER BY l.created_at DESC LIMIT 1) a ON TRUE
  LEFT JOIN users u ON u.id = a.user_id
 WHERE d.erased_at IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM erasure_records r WHERE r.org_id = d.org_id AND r.person_id = d.id)
   AND NOT (d.org_id = ANY($1)) AND ($2::text IS NULL OR d.org_id = $2)
 ORDER BY d.org_id, d.erased_at, d.id`;

async function scan(client, orgId = null) {
  return (await client.query(FIND, [SKIP_ORGS, orgId])).rows;
}

async function apply(client, rows) {
  const out = [];
  for (const r of rows) {
    const who = r.user_id ? { id: r.user_id, name: r.user_name || "A member of staff", role: r.role } : { id: "system:erase-3", name: "Steward" };
    const rec = await RECORDS.write(client, r.org_id, r.id, { who, asked: "not_recorded", before: {}, at: r.erased_at, afterTheFact: true });
    out.push({ ...r, ...rec });
  }
  return out;
}

async function main() {
  const doApply = process.argv.includes("--apply");
  if (doApply) process.env.DATABASE_URL = require("../lib/prodGuard").writerDbUrl();
  if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const local = /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" || local ? false : { rejectUnauthorized: false } });
  const client = await pool.connect();
  try {
    await client.query(doApply ? "BEGIN" : "BEGIN READ ONLY");   // a dry run writes nothing, and its transaction can't
    const rows = await scan(client, arg("org"));
    const done = doApply ? await apply(client, rows) : rows;
    for (const r of done) console.log(`${r.org_id} ${r.id}${r.number ? " " + r.number : ""} erased ${new Date(r.erased_at).toISOString().slice(0, 10)}`);
    await client.query(doApply ? "COMMIT" : "ROLLBACK");
    const orgs = new Set(rows.map(r => r.org_id)).size;
    console.log(doApply ? `applied: ${rows.length} records written in ${orgs} orgs, each "${RECORDS.AFTER_THE_FACT}".`
      : `dry run: ${rows.length} erased people in ${orgs} orgs have no record. Nothing was changed. Run with --apply to write them.`);
  } catch (e) { await client.query("ROLLBACK").catch(() => {}); throw e; }
  finally { client.release(); await pool.end(); }
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { scan, apply, FIND };
