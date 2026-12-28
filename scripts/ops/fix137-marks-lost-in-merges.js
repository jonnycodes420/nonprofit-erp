#!/usr/bin/env node
// FIX-137 · MERGES THAT ALREADY LOST A "DO NOT CALL" OR A "NEVER SEND AUTOMATIC EMAIL", COUNTED BY ORG AND MARK.
//
// Until FIX-137 a merge dropped both of those marks when only the record being merged in had them. This counts what is on
// file: a merge that was not undone, whose merged record had the mark, where the record it all ended up in (a kept record may
// have been merged again) is live and doesn't have it. Somebody whose mark a person changed after the merge is left out: that
// was a decision, whichever way it went (a mark lost again by a later merge still counts). It is read from the audit log and
// from each person's own history of changes, and only a change to the mark itself counts: an ordinary save of a profile
// writes the whole record to the audit log, "do_not_call: false" included, and says nothing about it.
//
// FOR JONATHAN; NOTHING RUNS IT. Run the count after Ship and before FIX-123 ships: from then on staff can take a mark off.
//
// READ ONLY unless --apply is given: the session is set read-only before the SELECT. It prints org ids, marks and counts: no
// names and no emails. --apply writes through scripts/lib/prodGuard's writerDbUrl (a remote database needs
// --i-know-this-is-prod), sets only those marks, never clears one, stamps 'system:fix137', and a second run finds nothing.
// org_creo and the demo are left out. --org=<id> does one organization.
//
//   DATABASE_URL=… node scripts/ops/fix137-marks-lost-in-merges.js
//   DATABASE_URL=… node scripts/ops/fix137-marks-lost-in-merges.js --apply [--i-know-this-is-prod]
"use strict";
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");

const WHO = "system:fix137", WHO_NAME = "Steward (FIX-137 repair)";
// The mark, its words, how the audit log spells it, and what sets it.
const MARKS = [
  { col: "do_not_call", words: "do not call", keys: ["do_not_call"], set: "do_not_call = true" },
  { col: "auto_email_never", words: "never send automatic email", keys: ["auto_email_never", "automatic_emails"],
    set: `auto_email_never = true, auto_email = false, auto_email_by = '${WHO}', auto_email_by_name = '${WHO_NAME}', auto_email_at = NOW()` },
];

// A mark that is empty, absent or false is the same no.
const SAID = side => `COALESCE(NULLIF(${side} ->> k, 'false'), '')`;
// $1 the audit log's keys for the mark, $2 one org or NULL. One row for each record at the end of a chain.
const LOST = col => `
  WITH RECURSIVE chain AS (
    SELECT m.id AS first_id, m.org_id, m.created_at AS since, m.kept_id AS at_id, ARRAY[m.merged_id, m.kept_id] AS seen
      FROM donor_merges m JOIN orgs o ON o.id = m.org_id
     WHERE m.undone_at IS NULL AND (m.merged_before ->> '${col}') = 'true' AND m.org_id <> 'org_creo' AND COALESCE(o.org_kind, '') <> 'demo' AND ($2::text IS NULL OR m.org_id = $2)
    UNION ALL
    SELECT c.first_id, c.org_id, c.since, n.kept_id, c.seen || n.kept_id
      FROM chain c JOIN donor_merges n ON n.org_id = c.org_id AND n.merged_id = c.at_id AND n.undone_at IS NULL
     WHERE NOT (n.kept_id = ANY(c.seen))
  ), ends AS (SELECT DISTINCT ON (first_id) * FROM chain ORDER BY first_id, cardinality(seen) DESC)
  SELECT e.org_id, d.id, BOOL_AND(
      EXISTS (SELECT 1 FROM fin_audit_log a WHERE a.org_id = e.org_id AND a.entity_id = ANY(e.seen) AND a.created_at > e.since AND COALESCE(a.user_id, '') NOT LIKE 'system:%'
                AND COALESCE(a.status_code, 200) < 400 AND EXISTS (SELECT 1 FROM UNNEST($1::text[]) k WHERE a.before_fields ? k AND a.after_fields ? k AND ${SAID("a.before_fields")} <> ${SAID("a.after_fields")}))
      OR EXISTS (SELECT 1 FROM person_changes p WHERE p.org_id = e.org_id AND p.donor_id = ANY(e.seen) AND p.created_at > e.since AND p.created_by NOT LIKE 'system:%' AND p.after ?| $1::text[])
    ) AS decided
    FROM ends e JOIN donors d ON d.id = e.at_id AND d.org_id = e.org_id
   WHERE d.deleted_at IS NULL AND d.erased_at IS NULL AND COALESCE(d.${col}, false) = false
   GROUP BY e.org_id, d.id ORDER BY e.org_id, d.id`;

async function main() {
  const apply = process.argv.includes("--apply"), org = (process.argv.find(a => a.startsWith("--org=")) || "").slice(6) || null;
  const url = apply ? require("../lib/prodGuard").writerDbUrl() : process.env.DATABASE_URL;
  if (!url) { console.error("Set DATABASE_URL."); process.exit(1); }
  const pool = new Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    console.log(`Target DB: ${dbHost(url)}`);
    console.log(apply ? "MODE: APPLY\n" : "MODE: READ ONLY (no writes)\n");
    if (!apply) await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    await c.query("BEGIN");
    let all = 0, left = 0;
    console.log("Merged records that lost a mark (organization, mark, people):");
    for (const m of MARKS) {
      const rows = (await c.query(LOST(m.col), [m.keys, org])).rows, lost = rows.filter(r => !r.decided), by = new Map();
      left += rows.length - lost.length; all += lost.length;
      for (const r of lost) by.set(r.org_id, (by.get(r.org_id) || 0) + 1);
      for (const [o, n] of by) console.log(`  ${o}  ${m.words}  ${n}`);
      if (apply && lost.length) {
        // The first words are how the person's own history knows who changed them (server/db/changeActor.js).
        const done = await c.query(`/*steward who=${WHO} row= */ UPDATE donors SET ${m.set}, updated_at = NOW() WHERE id = ANY($1) AND deleted_at IS NULL AND erased_at IS NULL AND COALESCE(${m.col}, false) = false RETURNING id, org_id`, [lost.map(r => r.id)]);
        await c.query(`INSERT INTO fin_audit_log (id, org_id, user_id, user_name, actor_kind, action, entity_type, entity_id, before_fields, after_fields, summary)
          SELECT 'aud_' || LEFT(REPLACE(gen_random_uuid()::text, '-', ''), 20), t.org_id, $3, $4, 'system', 'put back a mark a merge lost', 'donor', t.id, jsonb_build_object($5::text, false), jsonb_build_object($5::text, true), $6
            FROM UNNEST($1::text[], $2::text[]) AS t(id, org_id)`, [done.rows.map(r => r.id), done.rows.map(r => r.org_id), WHO, WHO_NAME, m.col, `Marked ${m.words}: a record merged into this one had it.`]);
      }
    }
    if (!all) console.log("  none");
    console.log(`\n${left} left out: a person changed that mark after the merge.`);
    await c.query("COMMIT");
    console.log(apply ? `Applied: ${all} put back.` : "Nothing was changed.");
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
