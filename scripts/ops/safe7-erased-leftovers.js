#!/usr/bin/env node
// SAFE-7 item 5 · WHAT STILL POINTS AT AN ERASED PERSON, FROM BEFORE SAFE-7.
//
// Before SAFE-7 the server took writes to an erased record (fleet, Dec 10 to 13: Log a touch, Add a task, Add email
// or phone, a journey, a pledge), a gift's thank-you step could open after the erasure, and erasure left a few kinds
// of waiting outreach behind. From SAFE-7 none of that can happen (middleware/erasedGuard.js, personData.js). Rows
// from before still carry it. For each erased person (donors.erased_at set) this counts:
//   open_tasks       tasks not done and not voided
//   open_threads     Thread steps (a thank-you step, a follow-up)
//   drafts           thank-you, milestone and agent drafts
//   journeys         journey plans and sequence enrollments
//   journey_sends    journey emails not yet sent
//   links            give or change-card links not used, video thank-yous
//   week_five        this week's five
//   notes_after      notes, touches and emails logged after the erasure
//   contact          an email, phone or address put back on the record after the erasure
// The money (gifts, pledges, receipts, ledger) is never touched: the books keep it.
//
// Dry run by default, in one READ ONLY transaction. --apply closes every row in one transaction (deletes the waiting
// rows, clears the contact fields again), through prodGuard.writerDbUrl (a remote database also needs
// --i-know-this-is-prod). Prints org ids, person ids and counts, never a name or an address. Skips org_creo and
// org_b72demo. Jonathan runs it on prod (docs/needs-jonathan/SAFE-7.md); never at deploy.
//
// Usage:
//   node scripts/ops/safe7-erased-leftovers.js                          # every org, dry run
//   node scripts/ops/safe7-erased-leftovers.js --org=<org_id>
//   node scripts/ops/safe7-erased-leftovers.js --org=<org_id> --apply [--i-know-this-is-prod]
"use strict";
const { Pool } = require("pg");

const SKIP_ORGS = ["org_creo", "org_b72demo"];
const arg = name => { const a = process.argv.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };
const apply = process.argv.includes("--apply");
if (apply) process.env.DATABASE_URL = require("../lib/prodGuard").writerDbUrl();

// [key, count SQL, close SQL]. $1 org, $2 person, $3 erased_at. Each is per person, so one missing table skips one line.
const KINDS = [
  ["open_tasks", `SELECT COUNT(*)::int AS n FROM tasks WHERE org_id=$1 AND donor_id=$2 AND COALESCE(done,0)=0 AND voided_at IS NULL`,
                 `DELETE FROM tasks WHERE org_id=$1 AND donor_id=$2 AND COALESCE(done,0)=0 AND voided_at IS NULL`],
  ["open_threads", `SELECT COUNT(*)::int AS n FROM threads WHERE org_id=$1 AND donor_id=$2`, `DELETE FROM threads WHERE org_id=$1 AND donor_id=$2`],
  ["drafts", `SELECT (SELECT COUNT(*) FROM thank_you_drafts WHERE org_id=$1 AND donor_id=$2) + (SELECT COUNT(*) FROM milestone_drafts WHERE org_id=$1 AND donor_id=$2)
                   + (SELECT COUNT(*) FROM agent_drafts WHERE org_id=$1 AND donor_id=$2) AS n`,
             [`DELETE FROM thank_you_drafts WHERE org_id=$1 AND donor_id=$2`, `DELETE FROM milestone_drafts WHERE org_id=$1 AND donor_id=$2`, `DELETE FROM agent_drafts WHERE org_id=$1 AND donor_id=$2`]],
  ["journeys", `SELECT (SELECT COUNT(*) FROM cultivation_plans WHERE org_id=$1 AND donor_id=$2) + (SELECT COUNT(*) FROM sequence_enrollments WHERE org_id=$1 AND donor_id=$2) AS n`,
               [`DELETE FROM cultivation_plans WHERE org_id=$1 AND donor_id=$2`, `DELETE FROM sequence_enrollments WHERE org_id=$1 AND donor_id=$2`]],
  ["journey_sends", `SELECT COUNT(*)::int AS n FROM journey_sends WHERE org_id=$1 AND donor_id=$2 AND sent_at IS NULL`,
                    `DELETE FROM journey_sends WHERE org_id=$1 AND donor_id=$2 AND sent_at IS NULL`],
  ["links", `SELECT (SELECT COUNT(*) FROM recurring_proposals WHERE org_id=$1 AND donor_id=$2) + (SELECT COUNT(*) FROM video_thanks WHERE org_id=$1 AND donor_id=$2) AS n`,
            [`DELETE FROM recurring_proposals WHERE org_id=$1 AND donor_id=$2`, `DELETE FROM video_thanks WHERE org_id=$1 AND donor_id=$2`]],
  ["week_five", `SELECT COUNT(*)::int AS n FROM home_week_five WHERE org_id=$1 AND donor_id=$2`, `DELETE FROM home_week_five WHERE org_id=$1 AND donor_id=$2`],
  ["notes_after", `SELECT COUNT(*)::int AS n FROM interactions WHERE org_id=$1 AND donor_id=$2 AND created_at > $3`,
                  `DELETE FROM interactions WHERE org_id=$1 AND donor_id=$2 AND created_at > $3`],
  ["contact", `SELECT (CASE WHEN COALESCE(email,'') || COALESCE(email2,'') || COALESCE(phone,'') || COALESCE(mobile,'') || COALESCE(address,'') || COALESCE(city,'') <> '' THEN 1 ELSE 0 END) AS n
                 FROM donors WHERE org_id=$1 AND id=$2`,
              `UPDATE donors SET email=NULL, email2=NULL, phone=NULL, mobile=NULL, address=NULL, address2=NULL, city=NULL, state=NULL, zip=NULL, country=NULL WHERE org_id=$1 AND id=$2`],
];

async function one(client, sql, args) {
  await client.query("SAVEPOINT k");
  try { const r = await client.query(sql, args); await client.query("RELEASE SAVEPOINT k"); return r; }
  catch (e) { await client.query("ROLLBACK TO SAVEPOINT k"); if (e.code === "42P01" || e.code === "42703") return null; throw e; }
}

async function scan(client, orgId = null) {
  const { rows: people } = await client.query(
    `SELECT id, org_id, erased_at FROM donors WHERE erased_at IS NOT NULL AND NOT (org_id = ANY($1)) AND ($2::text IS NULL OR org_id = $2) ORDER BY org_id, id`, [SKIP_ORGS, orgId]);
  const out = [];
  for (const p of people) {
    const counts = {};
    for (const [key, sql] of KINDS) { const r = await one(client, sql, [p.org_id, p.id, p.erased_at].slice(0, (sql.match(/\$3/) ? 3 : 2))); counts[key] = r ? Number(r.rows[0].n) || 0 : 0; }
    if (Object.values(counts).some(n => n > 0)) out.push({ ...p, counts });
  }
  return out;
}

async function main() {
  if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const local = /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" || local ? false : { rejectUnauthorized: false } });
  const client = await pool.connect();
  try {
    await client.query(apply ? "BEGIN" : "BEGIN READ ONLY");   // a dry run writes nothing, and its transaction can't
    const found = await scan(client, arg("org"));
    const total = {};
    for (const f of found) {
      console.log(`${f.org_id} ${f.id}: ${Object.entries(f.counts).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(", ")}`);
      for (const [k, n] of Object.entries(f.counts)) total[k] = (total[k] || 0) + n;
    }
    const line = Object.entries(total).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(", ") || "nothing";
    if (!apply) {
      await client.query("ROLLBACK");
      console.log(`dry run: ${found.length} erased ${found.length === 1 ? "person" : "people"} with rows still pointing at them (${line}). Nothing was changed. Run with --apply to close them.`);
      return;
    }
    for (const f of found) for (const [key, , close] of KINDS) {
      if (!f.counts[key]) continue;
      for (const sql of [].concat(close)) await one(client, sql, [f.org_id, f.id, f.erased_at].slice(0, (sql.match(/\$3/) ? 3 : 2)));
    }
    await client.query("COMMIT");
    console.log(`applied: closed ${line} for ${found.length} erased ${found.length === 1 ? "person" : "people"}. The money was not touched.`);
  } catch (e) { await client.query("ROLLBACK").catch(() => {}); throw e; }
  finally { client.release(); await pool.end(); }
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { scan, KINDS };
