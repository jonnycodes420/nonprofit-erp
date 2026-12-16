#!/usr/bin/env node
// SQUARE-1 item 2 · A SQUARE WHOSE FIRST READ NEVER HAPPENED, FROM BEFORE SQUARE-1.
//
// A connected Square with no location chosen reads nothing, and that empty check still marked its history as read
// (giving_sources.backfilled_at). From SQUARE-1 it doesn't. The sources marked before are counted here:
//   no_location     no location (and no note phrase) was ever saved. --apply clears `backfilled_at`, so the screen
//                   offers the preview the moment a location is saved. (The app reads such a source this way even
//                   without the repair: server/connections/firstRead.js. This makes the row say so.)
//   saved_later     a location IS saved, and no gift from this source is dated more than three days before its
//                   history was marked as read: its older payments may never have been read. Counted only. With
//                   --saved-later as well, --apply clears these too: the source then waits for somebody to look at
//                   the preview and press Import, and reads nothing new until they do.
// No gift, person or question is touched, and nothing is imported by this script.
//
// Dry run by default, in one READ ONLY transaction. --apply runs in one transaction, by `system:square-1`, with one
// audit row for each source, through prodGuard.writerDbUrl (a remote database also needs --i-know-this-is-prod).
// Prints counts only. Skips org_creo and org_b72demo. Running it twice finds nothing the second time. Jonathan runs
// it on prod (docs/needs-jonathan/SQUARE-1.md); never at deploy.
//
// Usage:
//   node scripts/ops/square1-first-read.js                        # every org, dry run
//   node scripts/ops/square1-first-read.js --org=<org_id>
//   node scripts/ops/square1-first-read.js --apply [--saved-later] [--i-know-this-is-prod]
"use strict";
const crypto = require("crypto");
const { Pool } = require("pg");

const SKIP_ORGS = ["org_creo", "org_b72demo"];
const ACTOR = { id: "system:square-1", name: "Steward (first read of Square)" };
const REASON = "Its history was marked as read by a check that could read nothing.";
const arg = name => { const a = process.argv.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };

const FIND = `SELECT s.id, s.org_id,
    (COALESCE(jsonb_array_length(CASE WHEN jsonb_typeof(s.config->'locationIds') = 'array' THEN s.config->'locationIds' END), 0) > 0) AS has_location,
    EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = s.org_id AND g.giving_source_id = s.id
             AND LEFT(g.date, 10) < TO_CHAR(s.backfilled_at - INTERVAL '3 days', 'YYYY-MM-DD')) AS has_history
  FROM giving_sources s
 WHERE s.provider = 'square' AND s.status <> 'disconnected' AND s.backfilled_at IS NOT NULL
   AND NOT (COALESCE(s.config, '{}'::jsonb) @> '{"historyReadFor": []}'::jsonb)
   AND COALESCE(TRIM(s.config->>'onlyNoteContains'), '') = ''
   AND NOT (s.org_id = ANY($1)) AND ($2::text IS NULL OR s.org_id = $2)
 ORDER BY s.org_id, s.id`;

async function scan(client, orgId = null) {
  const rows = (await client.query(FIND, [SKIP_ORGS, orgId])).rows;
  return { no_location: rows.filter(r => !r.has_location), saved_later: rows.filter(r => r.has_location && !r.has_history) };
}

async function repair(client, rows) {
  for (const r of rows) {
    await client.query(`UPDATE giving_sources SET backfilled_at = NULL, updated_at = NOW() WHERE id = $1 AND org_id = $2`, [r.id, r.org_id]);
    await client.query(
      `INSERT INTO fin_audit_log (id, org_id, user_id, user_name, actor_kind, action, entity_type, entity_id, changes, summary, record_count, request_path)
       VALUES ($1,$2,$3,$4,'system','updated','giving_source',$5,$6,$7,1,$3)`,
      ["al_" + crypto.randomBytes(10).toString("hex"), r.org_id, ACTOR.id, ACTOR.name, r.id, JSON.stringify({ reason: REASON }), REASON]);
  }
}

async function main() {
  const apply = process.argv.includes("--apply"), later = process.argv.includes("--saved-later");
  if (apply) process.env.DATABASE_URL = require("../lib/prodGuard").writerDbUrl();
  if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const local = /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" || local ? false : { rejectUnauthorized: false } });
  const client = await pool.connect();
  try {
    await client.query(apply ? "BEGIN" : "BEGIN READ ONLY");   // a dry run writes nothing, and its transaction can't
    const found = await scan(client, arg("org"));
    if (apply) await repair(client, [...found.no_location, ...(later ? found.saved_later : [])]);
    await client.query(apply ? "COMMIT" : "ROLLBACK");
    const line = `no_location ${found.no_location.length}, saved_later ${found.saved_later.length}`;
    console.log(apply ? `applied: ${line}${later ? "" : " (saved_later was counted, not changed)"}. No gift was touched.`
      : `dry run: ${line}. Nothing was changed. Run with --apply to clear them.`);
  } catch (e) { await client.query("ROLLBACK").catch(() => {}); throw e; }
  finally { client.release(); await pool.end(); }
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { scan, repair };
