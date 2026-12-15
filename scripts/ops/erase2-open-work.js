#!/usr/bin/env node
// ERASE-2 item 5 · OPEN WORK THAT STILL POINTS AT AN ERASED PERSON, FROM BEFORE ERASE-2.
//
// Fleet (14 to 15 Dec): the Thread and the Calendar still held a thank-you step and a reminder for an erased person.
// The work a gift starts runs a moment after the gift, and some of it landed after the erasure. From ERASE-2 the
// database stores such a row closed (server/db/ddl/builds/2026-12-15-erase2.js) and no screen reads one. The rows from
// before are still open in the tables. For each org this counts, and --apply closes (nothing is deleted):
//   tasks             open tasks about an erased person
//   threads           open Thread steps (a thank-you step, a reminder, a follow-up)
//   thank_yous        thank-you drafts waiting to be sent
//   drafts            birthday, milestone and note drafts waiting to be sent
//   journeys          journeys still running
//   grant_tasks       open tasks (a grant's deadline, a report) whose title holds an erased funder's stored name:
//                     the task stays open and its title reads "Anonymous funder"
// Closing one also takes its words out (a draft can still open "Dear" and the old name): ERASE-2b.
// The money (gifts, pledges, receipts, ledger) is never touched: the books keep it.
//
// Dry run by default, in one READ ONLY transaction. --apply runs in one transaction, by `system:erase-2`, with one audit
// row for each task and one for each other kind in each org, through prodGuard.writerDbUrl (a remote database also needs
// --i-know-this-is-prod). Prints org ids, row ids and counts, never a name. Skips org_creo and org_b72demo. Running it
// twice finds nothing the second time. Jonathan runs it on prod (docs/needs-jonathan/ERASE-2.md); never at deploy.
//
// Usage:
//   node scripts/ops/erase2-open-work.js                          # every org, dry run
//   node scripts/ops/erase2-open-work.js --org=<org_id>
//   node scripts/ops/erase2-open-work.js --org=<org_id> --apply [--i-know-this-is-prod]
"use strict";
const crypto = require("crypto");
const { Pool } = require("pg");
const GP = require("../../shared/numbers/giftPerson");
const { REASON, TITLE } = require("../../server/db/ddl/builds/2026-12-15-erase2");

const SKIP_ORGS = ["org_creo", "org_b72demo"];
const ACTOR = { id: "system:erase-2", name: "Steward (erased people)" };
const arg = name => { const a = process.argv.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };

const OPEN = {   // [table, what makes a row open, what closing it writes]
  tasks: ["tasks", "COALESCE(x.done, 0) = 0 AND x.voided_at IS NULL", `done = 1, completed_at = NOW(), completed_by_name = 'Steward', closed_reason = $3, updated_at = NOW(), title = '${TITLE}', notes = NULL`],
  threads: ["threads", "x.closed_at IS NULL", `closed_at = NOW(), close_kind = 'dismissed', close_reason = $3, next_step_label = '${TITLE}', draft_note = NULL, followon_type = NULL, followon_label = NULL, followon_due = NULL`],
  thank_yous: ["thank_you_drafts", "x.sent_at IS NULL AND x.skipped_at IS NULL", "skipped_at = NOW(), skipped_by = 'system:erase-2', skipped_by_name = 'Steward', retired_reason = 'erased', body = ''"],
  drafts: ["milestone_drafts", "x.sent_at IS NULL AND x.archived_at IS NULL", "status = 'archived', archived_at = NOW(), archived_by = 'system:erase-2', archived_by_name = 'Steward', body = '', subject = ''"],
  journeys: ["cultivation_plans", "x.status = 'active'", "status = 'abandoned', closed_at = NOW(), end_reason = $3"],
};
const FIND = kind => `SELECT x.org_id, x.id, x.donor_id FROM ${OPEN[kind][0]} x JOIN donors d ON d.id = x.donor_id AND d.org_id = x.org_id
   WHERE d.erased_at IS NOT NULL AND ${OPEN[kind][1]} AND NOT (x.org_id = ANY($1)) AND ($2::text IS NULL OR x.org_id = $2) ORDER BY x.org_id, x.id`;
const GRANT_TASKS = `SELECT x.org_id, x.id, x.donor_id FROM tasks x LEFT JOIN donors d ON d.id = x.donor_id AND d.org_id = x.org_id
   WHERE d.erased_at IS NULL AND COALESCE(x.done, 0) = 0 AND x.voided_at IS NULL AND POSITION($3 IN x.title) > 0
     AND NOT (x.org_id = ANY($1)) AND ($2::text IS NULL OR x.org_id = $2) ORDER BY x.org_id, x.id`;

async function scan(client, orgId = null) {
  const found = {};
  for (const kind of Object.keys(OPEN)) found[kind] = (await client.query(FIND(kind), [SKIP_ORGS, orgId])).rows;
  found.grant_tasks = (await client.query(GRANT_TASKS, [SKIP_ORGS, orgId, GP.STORED_ERASED_NAME])).rows;
  return found;
}

const audit = (client, orgId, f) => client.query(
  `INSERT INTO fin_audit_log (id, org_id, user_id, user_name, actor_kind, action, entity_type, entity_id, changes, summary, record_count, request_path)
   VALUES ($1,$2,$3,$4,'system',$5,$6,$7,$8,$9,$10,$3)`,
  ["al_" + crypto.randomBytes(10).toString("hex"), orgId, ACTOR.id, ACTOR.name, f.action, f.type, f.id, JSON.stringify(f.changes || {}), f.summary, f.count]);

async function close(client, found) {
  for (const kind of Object.keys(OPEN)) {
    const [table, open, set] = OPEN[kind], byOrg = new Map();
    for (const r of found[kind]) byOrg.set(r.org_id, [...(byOrg.get(r.org_id) || []), r]);
    for (const [orgId, rows] of byOrg) {
      await client.query(`UPDATE ${table} x SET ${set} WHERE x.org_id = $1 AND x.id = ANY($2::text[]) AND ${open}`, [orgId, rows.map(r => r.id), ...(set.includes("$3") ? [REASON] : [])]);
      if (kind === "tasks") for (const r of rows) await audit(client, orgId, { action: "closed", type: "task", id: r.id, changes: { reason: REASON, record: { donor_id: r.donor_id, type: "task" } }, summary: REASON, count: 1 });
      else await audit(client, orgId, { action: "closed", type: table, id: null, changes: { reason: REASON, ids: rows.map(r => r.id) }, summary: `${REASON} ${rows.length} of ${table}.`, count: rows.length });
    }
  }
  for (const r of found.grant_tasks) {
    await client.query(`UPDATE tasks SET title = REPLACE(title, $3, $4), updated_at = NOW() WHERE org_id = $1 AND id = $2`, [r.org_id, r.id, GP.STORED_ERASED_NAME, GP.ANON_FUNDER]);
    await audit(client, r.org_id, { action: "updated", type: "task", id: r.id, changes: { reason: "The funder's record was erased." }, summary: "Took an erased funder's name out of a task's title.", count: 1 });
  }
}

async function main() {
  const apply = process.argv.includes("--apply");
  if (apply) process.env.DATABASE_URL = require("../lib/prodGuard").writerDbUrl();
  if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const local = /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" || local ? false : { rejectUnauthorized: false } });
  const client = await pool.connect();
  try {
    await client.query(apply ? "BEGIN" : "BEGIN READ ONLY");   // a dry run writes nothing, and its transaction can't
    const found = await scan(client, arg("org"));
    for (const [k, rows] of Object.entries(found)) for (const r of rows) console.log(`${r.org_id} ${k} ${r.id}`);
    const line = Object.entries(found).map(([k, rows]) => `${k} ${rows.length}`).join(", ");
    if (apply) await close(client, found);
    await client.query(apply ? "COMMIT" : "ROLLBACK");
    console.log(apply ? `applied: ${line}. The money was not touched.` : `dry run: ${line}. Nothing was changed. Run with --apply to close them.`);
  } catch (e) { await client.query("ROLLBACK").catch(() => {}); throw e; }
  finally { client.release(); await pool.end(); }
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { scan, close, OPEN, GRANT_TASKS };
