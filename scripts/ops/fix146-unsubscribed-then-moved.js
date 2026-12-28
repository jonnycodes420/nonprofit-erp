#!/usr/bin/env node
// FIX-146 · PEOPLE WHO UNSUBSCRIBED BY THE LINK BEFORE FIX-146, COUNTED BY ORGANIZATION.
//
// Until FIX-146 the link stopped the address and never marked the person. This counts everybody it should have marked who isn't:
//   still at that address   nobody new is stopped by marking them: their address already is. In the Trash too.
//   at another address      on file, and their main email isn't stopped, so they may be getting campaigns now.
// Who an address is, is the link's own rule (server/core/whoseAddress.js): somebody else who has it as their main email now is
// the one who unsubscribed, so a mistyped address that was corrected never counts the wrong person.
// Only an organization's own rows with the reason unsubscribed count: not a bounce, not a complaint, and not a file's row
// (source import:…), which that import's own Undo looks after. Anybody a person has unmarked since they last unsubscribed is left
// out. A mark that went because a merge, an import or a memo was undone is nobody's decision, so they are counted.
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
const { whose, follow } = require("../../server/core/whoseAddress");

const WHO = "system:fix146", WHO_NAME = "Steward (FIX-146 repair)";
const GROUPS = [["still", "still at that address"], ["moved", "at another address"]];

// An Undo's own address (/data-health/merges/:id/undo, /imports/:id/reverse, /voice/memos/:id/undo), or a merge undone that minute.
const UNDONE = `(EXISTS (SELECT 1 FROM fin_audit_log a WHERE a.id = p.audit_id AND a.request_path ~ '/(undo|reverse)$')
    OR EXISTS (SELECT 1 FROM donor_merges m WHERE m.org_id = p.org_id AND p.donor_id IN (m.kept_id, m.merged_id) AND p.created_at BETWEEN m.undone_at AND m.undone_at + INTERVAL '1 minute'))`;

// One row for each person nobody has marked: which group, and whether a person took the mark off since they last unsubscribed.
async function find(q, only) {
  const presses = await q(`SELECT s.org_id, LOWER(TRIM(s.email)) AS e, MAX(s.created_at)::text AS since FROM email_suppressions s JOIN orgs o ON o.id = s.org_id
     WHERE s.reason IN ('unsubscribed', 'unsubscribe') AND COALESCE(s.source, '') NOT LIKE 'import:%'
       AND s.org_id <> 'org_creo' AND COALESCE(o.org_kind, '') <> 'demo' AND (?::text IS NULL OR s.org_id = ?) GROUP BY 1, 2 ORDER BY 1, 2`, [only, only]);
  const orgs = new Map(), rows = [];
  for (const r of presses) orgs.set(r.org_id, [...(orgs.get(r.org_id) || []), r]);
  for (const [org, list] of orgs) {
    const who = await whose(q, org, list.map(r => r.e)), ends = await follow(q, org, [...new Set([...who.values()].flat())]), people = new Map();
    for (const { e, since } of list) for (const id of who.get(e) || []) {
      const end = ends.get(id).at(-1), at = people.get(end) || { id: end, ids: [], es: [], sinces: [] };
      at.ids.push(...ends.get(id)); at.es.push(e); at.sinces.push(since); people.set(end, at);
    }
    rows.push(...await q(`SELECT d.org_id, d.id, CASE WHEN LOWER(TRIM(d.email)) = ANY(h.es) THEN 'still' ELSE 'moved' END AS grp,
         EXISTS (SELECT 1 FROM person_changes p WHERE p.org_id = d.org_id AND p.donor_id = ANY(h.ids) AND p.created_at > (SELECT MAX(x::timestamptz) FROM UNNEST(h.sinces) x) AND p.created_by NOT LIKE 'system:%'
                   AND p.before ->> 'do_not_email' = 'true' AND COALESCE(p.after ->> 'do_not_email', 'false') = 'false' AND jsonb_exists(p.after, 'do_not_email') AND NOT ${UNDONE}) AS decided
        FROM jsonb_to_recordset(?::jsonb) AS h(id text, ids text[], es text[], sinces text[]) JOIN donors d ON d.id = h.id AND d.org_id = ?
       WHERE d.erased_at IS NULL AND COALESCE(d.do_not_email, false) = false
         AND (LOWER(TRIM(d.email)) = ANY(h.es) OR (d.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM email_suppressions s WHERE LOWER(s.email) = LOWER(TRIM(d.email)) AND (s.org_id = d.org_id OR s.org_id IS NULL))))
       ORDER BY d.id`, [JSON.stringify([...people.values()]), org]));
  }
  return rows;
}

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
    const q = async (text, args) => { let n = 0; return (await c.query(text.replace(/\?/g, () => `$${++n}`), args)).rows; };   // as server/db/query.js
    const rows = await find(q, org), open = rows.filter(r => !r.decided);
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
