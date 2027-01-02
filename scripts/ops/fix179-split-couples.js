#!/usr/bin/env node
// FIX-179 · COUPLES ALREADY SPLIT WHOSE SECOND PERSON IS MISSING A "DO NOT", COUNTED BY ORG AND MARK.
//
// Until FIX-179, Data health's Fix for a couple written as one name gave the second person the address and none of the marks.
// Every split is kept in name_fixes, so this counts exactly: a split nobody undid, both people on file, the first with a mark
// the second hasn't. In two columns:
//   lost        the mark was on the couple's record when it was split
//   set since   somebody marked the first person after the split, so it may be about one of them only. Counted, never copied
// A mark a person has changed on the second person since is left out: that was a decision. "Mail came back" is about an address,
// so it is counted only while both are at the same one. Deceased is counted by the number of couples alone.
// It also counts, and only counts: second people whose couple had pressed the unsubscribe link before the split while nobody was
// marked (before FIX-146), and erased people whose old name an Undo wrote back.
//
// FOR JONATHAN; NOTHING RUNS IT. Once, after Ship and before FIX-123 ships: from then on staff can take a mark off.
//
// READ ONLY unless --apply is given: the session is set read-only before the first SELECT. It prints org ids, marks and counts:
// no names and no emails. --apply writes through scripts/lib/prodGuard's writerDbUrl (a remote database needs
// --i-know-this-is-prod), sets only the lost marks on the second person, never clears one, never deceased, stamps
// 'system:fix179', and a second run finds nothing. org_creo and the demo are left out. --org=<id> does one organization.
//
//   DATABASE_URL=… node scripts/ops/fix179-split-couples.js
//   DATABASE_URL=… node scripts/ops/fix179-split-couples.js --apply [--i-know-this-is-prod]
"use strict";
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");
const { NOS } = require("../../server/dataHealth/mergeMarks");

const WHO = "system:fix179", WHO_NAME = "Steward (FIX-179 repair)";
// A person's own history has a mark from FIX-71 on, and the audit log from before it. Only a change to the mark itself counts: an
// ordinary save of a profile writes the whole record to the audit log. An empty, absent or false mark is the same no.
const SAID = side => `COALESCE(NULLIF(${side} ->> k, 'false'), '')`;
const audited = (id, keys, more = "") => `EXISTS (SELECT 1 FROM fin_audit_log a WHERE a.org_id = f.org_id AND a.entity_id = ${id} AND a.created_at > f.split_at AND COALESCE(a.status_code, 200) < 400${more}
    AND EXISTS (SELECT 1 FROM UNNEST(ARRAY[${keys.map(k => `'${k}'`)}]) k WHERE a.before_fields ? k AND a.after_fields ? k AND ${SAID("a.before_fields")} <> ${SAID("a.after_fields")}))`;
const BY_A_PERSON = " AND COALESCE(a.user_id, '') NOT LIKE 'system:%'";
const clientMarked = (id, words) => `(EXISTS (SELECT 1 FROM fin_audit_log a WHERE a.org_id = f.org_id AND a.entity_id = ${id} AND a.created_at > f.split_at AND a.action IN (${words.map(w => `'${w}'`)}))
    OR EXISTS (SELECT 1 FROM client_marks c WHERE c.org_id = f.org_id AND c.created_at > f.split_at AND c.donor_ids::jsonb ? ${id}))`;

// Each mark: its words, was it set on the first since, has a person decided it on the second since, and what sets it.
const plain = (col, words) => ({ col, words,
  since: `(EXISTS (SELECT 1 FROM person_changes p WHERE p.org_id = f.org_id AND p.donor_id = f.a_id AND p.created_at > f.split_at AND p.after ->> '${col}' = 'true') OR ${audited("f.a_id", [col])})`,
  decided: `(EXISTS (SELECT 1 FROM person_changes p WHERE p.org_id = f.org_id AND p.donor_id = f.b_id AND p.created_at > f.split_at AND p.created_by NOT LIKE 'system:%' AND p.after ? '${col}') OR ${audited("f.b_id", [col], BY_A_PERSON)})`,
  set: `${col} = true` });
const OWN = {
  auto_email_never: { since: "COALESCE((f.a ->> 'auto_email_at')::timestamptz > f.split_at, false)", decided: "(f.b ->> 'auto_email_at') IS NOT NULL",
    set: "auto_email_never = true, auto_email = false, auto_email_by = a.auto_email_by, auto_email_by_name = a.auto_email_by_name, auto_email_at = a.auto_email_at" },
  is_client: { since: clientMarked("f.a_id", ["marked as a client"]), decided: clientMarked("f.b_id", ["marked as a client", "unmarked as a client"]) },
};
const MARKS = [
  ...Object.entries(NOS).map(([col, words]) => ({ ...plain(col, words || "client"), ...(OWN[col] || {}) })),
  { col: "address_unmailable", words: "mail came back", since: "COALESCE((f.a ->> 'address_unmailable_at')::timestamptz > f.split_at, false)",
    decided: "(COALESCE(f.a ->> 'address', ''), COALESCE(f.a ->> 'zip', '')) IS DISTINCT FROM (COALESCE(f.b ->> 'address', ''), COALESCE(f.b ->> 'zip', ''))",
    set: "address_unmailable = true, address_unmailable_reason = a.address_unmailable_reason, address_unmailable_at = a.address_unmailable_at" },
];

// $1 one org or NULL. A split that stands, and both people on file.
const FILE = "n.kind = 'comma_couple' AND n.org_id <> 'org_creo' AND COALESCE(o.org_kind, '') <> 'demo' AND ($1::text IS NULL OR n.org_id = $1)";
const SPLIT = `WITH f AS (
  SELECT n.org_id, n.created_at AS split_at, to_jsonb(a.*) AS a, to_jsonb(b.*) AS b, a.id AS a_id, b.id AS b_id
    FROM name_fixes n JOIN orgs o ON o.id = n.org_id JOIN donors a ON a.id = n.donor_id AND a.org_id = n.org_id JOIN donors b ON b.id = n.created_donor_id AND b.org_id = n.org_id
   WHERE ${FILE} AND n.undone_at IS NULL AND a.deleted_at IS NULL AND a.erased_at IS NULL AND b.deleted_at IS NULL AND b.erased_at IS NULL)`;
const MISSING = m => `${SPLIT} SELECT f.org_id, f.a_id, f.b_id, ${m.since} AS since, ${m.decided} AS decided FROM f
   WHERE f.a ->> '${m.col}' = 'true' AND COALESCE(f.b ->> '${m.col}', 'false') <> 'true' ORDER BY f.org_id, f.b_id`;
const COUNTS = [
  ["Couples split, and how many were undone (organization, split, undone):",
    `SELECT n.org_id, COUNT(*)::int AS n, COUNT(n.undone_at)::int AS m FROM name_fixes n JOIN orgs o ON o.id = n.org_id WHERE ${FILE} GROUP BY 1 ORDER BY 1`],
  ["Second people, not marked, whose couple pressed the unsubscribe link before the split and wasn't marked either (counted only):",
    `${SPLIT} SELECT f.org_id, COUNT(*)::int AS n FROM f WHERE COALESCE(f.a ->> 'do_not_email', 'false') <> 'true' AND COALESCE(f.b ->> 'do_not_email', 'false') <> 'true'
       AND EXISTS (SELECT 1 FROM email_suppressions s WHERE (s.org_id = f.org_id OR s.org_id IS NULL) AND s.reason = 'unsubscribed' AND s.source NOT LIKE 'import:%' AND s.created_at < f.split_at
         AND LOWER(s.email) IN (LOWER(TRIM(f.a ->> 'email')), LOWER(TRIM(f.a ->> 'email2')))) GROUP BY 1 ORDER BY 1`],
  ["Couples marked deceased when they were split, so the second person was made a living one (counted only):",
    `${SPLIT} SELECT f.org_id, COUNT(*)::int AS n FROM f WHERE f.a ->> 'deceased' = 'true' AND COALESCE(f.b ->> 'deceased', 'false') <> 'true' AND COALESCE((f.a ->> 'deceased_marked_at')::timestamptz < f.split_at, true) GROUP BY 1 ORDER BY 1`],
  ["Erased people whose old name an Undo in Data health wrote back (counted only):",
    `SELECT n.org_id, COUNT(DISTINCT d.id)::int AS n FROM name_fixes n JOIN orgs o ON o.id = n.org_id JOIN donors d ON d.id = n.donor_id AND d.org_id = n.org_id
      WHERE ${FILE.replace("n.kind = 'comma_couple' AND ", "")} AND d.erased_at IS NOT NULL AND n.undone_at > d.erased_at AND d.name = n.before_name GROUP BY 1 ORDER BY 1`],
];

async function putBack(c, m, rows) {
  // The first words are how the person's own history knows who changed them (server/db/changeActor.js).
  const done = await c.query(`/*steward who=${WHO} row= */ UPDATE donors b SET ${m.set}, updated_at = NOW() FROM UNNEST($1::text[], $2::text[]) AS t(b_id, a_id) JOIN donors a ON a.id = t.a_id
     WHERE b.id = t.b_id AND a.org_id = b.org_id AND b.deleted_at IS NULL AND b.erased_at IS NULL AND COALESCE(b.${m.col}, false) = false AND a.${m.col} = true RETURNING b.id, b.org_id`, [rows.map(r => r.b_id), rows.map(r => r.a_id)]);
  // The client mark is private (FIX-104), so the audit line doesn't name it.
  const said = m.col !== "is_client";
  await c.query(`INSERT INTO fin_audit_log (id, org_id, user_id, user_name, actor_kind, action, entity_type, entity_id, before_fields, after_fields, summary)
    SELECT 'aud_' || LEFT(REPLACE(gen_random_uuid()::text, '-', ''), 20), t.org_id, $3, $4, 'system', 'put back a mark a split lost', 'donor', t.id, $5::jsonb, $6::jsonb, $7 FROM UNNEST($1::text[], $2::text[]) AS t(id, org_id)`,
  [done.rows.map(r => r.id), done.rows.map(r => r.org_id), WHO, WHO_NAME, said ? JSON.stringify({ [m.col]: false }) : null, said ? JSON.stringify({ [m.col]: true }) : null,
    said ? `Marked ${m.words}: the couple's record they were split from had it.` : "A mark the couple's record had was put back."]);
  return done.rows.length;
}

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
    const by = (rows, f) => rows.reduce((m, r) => m.set(r.org_id, (m.get(r.org_id) || 0) + (f(r) ? 1 : 0)), new Map());
    let all = 0, since = 0, left = 0, done = 0;
    console.log("Second people missing a mark the first has (organization, mark, lost at the split, set since):");
    for (const m of MARKS) {
      const found = (await c.query(MISSING(m), [org])).rows, rows = found.filter(r => !r.decided), lost = rows.filter(r => !r.since);
      const lostBy = by(rows, r => !r.since), sinceBy = by(rows, r => r.since);
      for (const o of lostBy.keys()) console.log(`  ${o}  ${m.words}  ${lostBy.get(o)}  ${sinceBy.get(o)}`);
      all += lost.length; since += rows.length - lost.length; left += found.length - rows.length;
      if (apply && lost.length) done += await putBack(c, m, lost);
    }
    if (!all && !since) console.log("  none");
    console.log(`\n${all} lost, ${since} set since. ${left} left out: changed on the second person since, or another address.`);
    for (const [title, sql] of COUNTS) {
      const rows = (await c.query(sql, [org])).rows;
      console.log(`\n${title}`);
      for (const r of rows) console.log(`  ${r.org_id}  ${r.n}${r.m === undefined ? "" : `  ${r.m}`}`);
      if (!rows.length) console.log("  none");
    }
    await c.query("COMMIT");
    console.log(apply ? `\nApplied: ${done} put back.` : "\nNothing was changed.");
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
