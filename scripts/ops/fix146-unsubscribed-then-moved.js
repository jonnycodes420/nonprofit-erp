#!/usr/bin/env node
// FIX-146 · PEOPLE WHO UNSUBSCRIBED BY THE LINK BEFORE FIX-146, COUNTED BY ORGANIZATION.
//
// Until FIX-146 the link stopped the address and never marked the person. This counts everybody it should have marked who isn't:
//   still at that address   nobody new is stopped by marking them: their address already is. In the Trash too.
//   at another address      on file, and their main email isn't stopped, so they may be getting campaigns now. The address that
//                           unsubscribed is their second email, in the before-copies of a merge that wasn't undone, or an earlier
//                           email in their own history (person_changes). A second email that is somebody else's main one is theirs, not this person's.
// Only an organization's own rows with the reason unsubscribed count: not a bounce, not a complaint, and not a file's row
// (source import:…), which that import's own Undo looks after. Anybody a person has unmarked since is left out.
//
// The first group is here, and not in server/db/changes/, because a change there runs by itself on production and never writes
// saved rows (its README; scripts/ci/schema-changes.js refuses it).
//
// FOR JONATHAN; NOTHING RUNS IT. Run the count after Ship and before FIX-123 ships.
//
// READ ONLY unless --apply is given: the session is set read-only before the SELECT. It prints org ids and counts: no names and
// no emails. --apply marks the first group; --apply --moved marks both. It writes through scripts/lib/prodGuard's writerDbUrl
// (a remote database needs --i-know-this-is-prod), only ever sets do_not_email, stamps 'system:fix146', and a second run finds
// nothing. org_creo and the demo are left out. --org=<id> does one organization.
//
//   DATABASE_URL=… node scripts/ops/fix146-unsubscribed-then-moved.js
//   DATABASE_URL=… node scripts/ops/fix146-unsubscribed-then-moved.js --apply [--moved] [--i-know-this-is-prod]
"use strict";
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");

const WHO = "system:fix146", WHO_NAME = "Steward (FIX-146 repair)";
const GROUPS = [["still", "still at that address"], ["moved", "at another address"]];

// $1 one org or NULL. One row for each person: which group, and whether a person took the mark off since.
const FIND = `
  WITH RECURSIVE unsub AS (
    SELECT s.org_id, LOWER(TRIM(s.email)) AS e, MIN(s.created_at) AS since FROM email_suppressions s JOIN orgs o ON o.id = s.org_id
     WHERE s.reason IN ('unsubscribed', 'unsubscribe') AND COALESCE(s.source, '') NOT LIKE 'import:%'
       AND s.org_id <> 'org_creo' AND COALESCE(o.org_kind, '') <> 'demo' AND ($1::text IS NULL OR s.org_id = $1)
     GROUP BY 1, 2
  ), chain AS (   -- each merge that stands, to the record at its end
    SELECT m.org_id, m.kept_before, m.merged_before, m.kept_id AS at_id, ARRAY[m.merged_id, m.kept_id] AS seen
      FROM donor_merges m WHERE m.undone_at IS NULL AND m.org_id IN (SELECT org_id FROM unsub)
    UNION ALL
    SELECT c.org_id, c.kept_before, c.merged_before, n.kept_id, c.seen || n.kept_id
      FROM chain c JOIN donor_merges n ON n.org_id = c.org_id AND n.merged_id = c.at_id AND n.undone_at IS NULL WHERE NOT (n.kept_id = ANY(c.seen))
  ), had AS (   -- every address a person has or had, with the records it was on; second: only ever listed as their second
    SELECT org_id, id, email AS addr, false AS second, ARRAY[id] AS on_ids FROM donors WHERE org_id IN (SELECT org_id FROM unsub)
    UNION ALL SELECT org_id, id, email2, true, ARRAY[id] FROM donors WHERE org_id IN (SELECT org_id FROM unsub)
    UNION ALL SELECT c.org_id, c.at_id, a.addr, a.second, c.seen FROM chain c CROSS JOIN LATERAL (VALUES (c.kept_before ->> 'email', false), (c.kept_before ->> 'email2', true), (c.merged_before ->> 'email', false), (c.merged_before ->> 'email2', true)) a(addr, second)
    UNION ALL SELECT p.org_id, COALESCE(c.at_id, p.donor_id), a.addr, a.second, COALESCE(c.seen, ARRAY[p.donor_id])
      FROM person_changes p LEFT JOIN chain c ON c.org_id = p.org_id AND p.donor_id = ANY(c.seen) CROSS JOIN LATERAL (VALUES (p.before ->> 'email', false), (p.before ->> 'email2', true)) a(addr, second)
     WHERE p.org_id IN (SELECT org_id FROM unsub)
       -- an address a merge gave them, and its Undo took back, was the other person's
       AND NOT EXISTS (SELECT 1 FROM donor_merges m WHERE m.org_id = p.org_id AND m.kept_id = p.donor_id AND m.undone_at IS NOT NULL
             AND LOWER(TRIM(a.addr)) IN (LOWER(TRIM(m.merged_before ->> 'email')), LOWER(TRIM(m.merged_before ->> 'email2')))
             AND LOWER(TRIM(a.addr)) NOT IN (COALESCE(LOWER(TRIM(m.kept_before ->> 'email')), ''), COALESCE(LOWER(TRIM(m.kept_before ->> 'email2')), '')))
  ), hit AS (
    SELECT h.org_id, h.id, MIN(u.since) AS since, BOOL_OR(LOWER(TRIM(d.email)) = u.e) AS still, d.deleted_at IS NULL AS live,
           ARRAY(SELECT DISTINCT x FROM had h2, UNNEST(h2.on_ids) x WHERE h2.org_id = h.org_id AND h2.id = h.id) AS ids
      FROM had h JOIN unsub u ON u.org_id = h.org_id AND u.e = LOWER(TRIM(h.addr)) JOIN donors d ON d.id = h.id AND d.org_id = h.org_id
     WHERE d.erased_at IS NULL AND COALESCE(d.do_not_email, false) = false
       -- a second email that is somebody else's main one: it was them who unsubscribed (as server/webhooks/markUnsubscribed.js)
       AND NOT (h.second AND EXISTS (SELECT 1 FROM donors o WHERE o.org_id = h.org_id AND o.id <> h.id AND LOWER(o.email) = u.e AND o.deleted_at IS NULL))
       AND NOT EXISTS (SELECT 1 FROM donor_merges m WHERE m.org_id = d.org_id AND m.merged_id = d.id AND m.undone_at IS NULL)
     GROUP BY h.org_id, h.id, d.deleted_at
  )
  SELECT h.org_id, h.id, CASE WHEN h.still THEN 'still' ELSE 'moved' END AS grp,
         EXISTS (SELECT 1 FROM person_changes p WHERE p.org_id = h.org_id AND p.donor_id = ANY(h.ids) AND p.created_at > h.since AND p.created_by NOT LIKE 'system:%'
                   AND p.before ->> 'do_not_email' = 'true' AND COALESCE(p.after ->> 'do_not_email', 'false') = 'false' AND p.after ? 'do_not_email') AS decided
    FROM hit h JOIN donors d ON d.id = h.id
   WHERE h.still OR (h.live AND NOT EXISTS (SELECT 1 FROM email_suppressions s WHERE LOWER(s.email) = LOWER(TRIM(d.email)) AND (s.org_id = h.org_id OR s.org_id IS NULL)))
   ORDER BY h.org_id, h.id`;

async function main() {
  const apply = process.argv.includes("--apply"), moved = process.argv.includes("--moved"), org = (process.argv.find(a => a.startsWith("--org=")) || "").slice(6) || null;
  if (moved && !apply) { console.error("--moved goes with --apply. Without it, both groups are only counted."); process.exit(1); }
  const url = apply ? require("../lib/prodGuard").writerDbUrl() : process.env.DATABASE_URL;
  if (!url) { console.error("Set DATABASE_URL."); process.exit(1); }
  const pool = new Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    console.log(`Target DB: ${dbHost(url)}`);
    console.log(apply ? `MODE: APPLY (${moved ? "both groups" : "still at that address only"})\n` : "MODE: READ ONLY (no writes)\n");
    if (!apply) await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    await c.query("BEGIN");
    const rows = (await c.query(FIND, [org])).rows, open = rows.filter(r => !r.decided);
    let set = 0;
    console.log("People who unsubscribed by the link and aren't marked do not email (organization, group, people):");
    for (const [key, words] of GROUPS) {
      const mine = open.filter(r => r.grp === key), by = new Map();
      for (const r of mine) by.set(r.org_id, (by.get(r.org_id) || 0) + 1);
      for (const [o, n] of by) console.log(`  ${o}  ${words}  ${n}`);
      if (!apply || !mine.length || (key === "moved" && !moved)) continue;
      // The first words are how the person's own history knows who changed them (server/db/changeActor.js).
      const done = await c.query(`/*steward who=${WHO} row= */ UPDATE donors SET do_not_email = true, updated_at = NOW() WHERE id = ANY($1) AND erased_at IS NULL AND COALESCE(do_not_email, false) = false RETURNING id, org_id`, [mine.map(r => r.id)]);
      await c.query(`INSERT INTO fin_audit_log (id, org_id, user_id, user_name, actor_kind, action, entity_type, entity_id, before_fields, after_fields, summary)
        SELECT 'aud_' || LEFT(REPLACE(gen_random_uuid()::text, '-', ''), 20), t.org_id, $3, $4, 'system', 'marked do not email', 'donor', t.id, '{"do_not_email":false}'::jsonb, '{"do_not_email":true}'::jsonb, 'Marked do not email: they unsubscribed by the link in an email.'
          FROM UNNEST($1::text[], $2::text[]) AS t(id, org_id)`, [done.rows.map(r => r.id), done.rows.map(r => r.org_id), WHO, WHO_NAME]);
      set += done.rows.length;
    }
    if (!open.length) console.log("  none");
    console.log(`\n${rows.length - open.length} left out: a person took that mark off since.`);
    console.log("Somebody's earlier emails are only known from 19 December 2026. An address changed before that, and not kept as a second email or in a merge, can't be seen.");
    await c.query("COMMIT");
    console.log(apply ? `Applied: ${set} marked.` : "Nothing was changed.");
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
