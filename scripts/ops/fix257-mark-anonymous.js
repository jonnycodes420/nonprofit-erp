#!/usr/bin/env node
// FIX-257 item 2 · GIFTS A FILE CALLED ANONYMOUS, IMPORTED BEFORE STEWARD KNEW THE FILE'S HEADING FOR IT.
//
// "Make Donation Anonymous: Yes" went into the gift's note and the gift was never marked, so only the annual report's names
// kept the giver to itself. This marks those gifts Anonymous, once.
//   which gifts   an import made it (import_id), and its note keeps one of the headings the importer itself reads as the
//                 mark, with a yes (shared/numbers/anonymousGifts.js NOTE_SAYS_ANON_SQL)
//   never         a note typed by hand; a "no" or "Not Anonymous: Yes"; a gift this already marked, or whose Anonymous somebody
//                 has changed by hand, so one she has unticked stays unticked (its timeline says so: if somebody deletes
//                 both of those lines and runs this again, it is marked again); somebody who was erased
//   counted only  a note that could be read two ways, and people whose own record keeps the column (a file with one gift a
//                 person was read that way, and the gift's note says nothing). A person looks at those
// Each person gets one timeline line with the gift ids, and each organization one audit row, by system:fix257. Nothing is sent.
//
// Dry run by default, in one READ ONLY transaction. --apply runs in one transaction through prodGuard.writerDbUrl (a
// remote database also needs --i-know-this-is-prod). Prints organization ids and counts, never a name or a note. Skips
// org_creo and org_b72demo. Running it twice changes nothing the second time.
// Jonathan runs it on staging, then prod after Ship (docs/needs-jonathan/FIX-257.md).
//
// Usage:
//   node scripts/ops/fix257-mark-anonymous.js                    # every org, dry run
//   node scripts/ops/fix257-mark-anonymous.js --org=<org_id>
//   node scripts/ops/fix257-mark-anonymous.js --org=<org_id> --apply [--i-know-this-is-prod]
"use strict";
const { Pool } = require("pg");
const { NOTE_SAYS_ANON_SQL, ANON_IN_NOTE_SQL, SETTLED, MARKED_BY } = require("../../shared/numbers/anonymousGifts");

const SKIP_ORGS = ["org_creo", "org_b72demo"];
// "--org x" with a space would read as no organization, so as every one: anything not understood stops the script
function options(argv) {
  const out = { apply: false, org: null };
  for (const a of argv) {
    if (a === "--apply") out.apply = true;
    else if (a.startsWith("--org=") && a.length > 6 && out.org === null) out.org = a.slice(6);
    else if (a !== "--i-know-this-is-prod") throw new Error(`REFUSED: "${a}" isn't understood. Use --org=<org_id>, with the "=" and no space, --apply and --i-know-this-is-prod. Nothing was changed.`);
  }
  return out;
}
const n = (k, one, many) => `${k} ${k === 1 ? one : many}`;

const FROM_FILE = `g.anonymous IS NOT TRUE AND g.import_id IS NOT NULL AND NOT (g.org_id = ANY($1)) AND ($2::text IS NULL OR g.org_id = $2)
  AND EXISTS (SELECT 1 FROM donors d WHERE d.id = g.donor_id AND d.org_id = g.org_id AND d.erased_at IS NULL)`;
const HIT = `${FROM_FILE} AND ${NOTE_SAYS_ANON_SQL("g")} AND NOT ${SETTLED("g")}`;

async function scan(client, orgId = null) {
  const by = new Map(), at = id => { if (!by.has(id)) by.set(id, { org_id: id, gifts: 0, people: 0, unsure: 0, onPerson: 0 }); return by.get(id); };
  const q = (sql, params = [SKIP_ORGS, orgId]) => client.query(sql, params).then(r => r.rows);
  for (const r of await q(`SELECT g.org_id, COUNT(*)::int AS gifts, COUNT(DISTINCT g.donor_id)::int AS people FROM gifts g WHERE ${HIT} GROUP BY 1`)) Object.assign(at(r.org_id), r);
  for (const r of await q(`SELECT g.org_id, COUNT(*)::int AS k FROM gifts g WHERE ${FROM_FILE} AND ${ANON_IN_NOTE_SQL("g")} AND NOT ${NOTE_SAYS_ANON_SQL("g")} GROUP BY 1`)) at(r.org_id).unsure = r.k;
  // the column, kept as a field on the person: found by its label, with the headings and the yes words the importer reads
  const { anonymousHeading, ANON_YES } = require("../../shared/anonymousWords.js");
  const fields = (await q(`SELECT f.org_id, f.key, f.label FROM custom_field_defs f WHERE f.entity = 'donor' AND NOT (f.org_id = ANY($1)) AND ($2::text IS NULL OR f.org_id = $2)`)).filter(f => anonymousHeading(f.label));
  for (const f of fields) {
    const [r] = await q(`SELECT COUNT(*)::int AS k FROM donors d WHERE d.org_id = $1 AND d.erased_at IS NULL AND d.deleted_at IS NULL AND LOWER(TRIM(d.custom_fields ->> $2)) = ANY($3)
        AND EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = d.org_id AND g.donor_id = d.id AND g.import_id IS NOT NULL AND g.anonymous IS NOT TRUE)`, [f.org_id, f.key, ANON_YES]);
    if (r.k) at(f.org_id).onPerson += r.k;
  }
  return [...by.values()].sort((a, b) => (a.org_id < b.org_id ? -1 : 1));
}

async function apply(client, orgId = null) {
  const { rows } = await client.query(`
    WITH hit AS (UPDATE gifts g SET anonymous = TRUE WHERE ${HIT} RETURNING g.id, g.org_id, g.donor_id),
    line AS (INSERT INTO interactions (id, org_id, donor_id, type, note, date, created_by, logged_by_name, metadata)
      SELECT 'int_' || LEFT(REPLACE(gen_random_uuid()::text, '-', ''), 20), h.org_id, h.donor_id, 'activity',
             CASE WHEN h.k = 1 THEN '1 gift' ELSE h.k || ' gifts' END || ' marked anonymous, as the file ' || CASE WHEN h.k = 1 THEN 'it' ELSE 'they' END || ' came from said.',
             steward_day_in(o.timezone), $3, 'Steward', jsonb_build_object('via', 'fix257', 'gift_ids', h.ids)
        FROM (SELECT org_id, donor_id, COUNT(*)::int AS k, jsonb_agg(id ORDER BY id) AS ids FROM hit GROUP BY 1, 2) h JOIN orgs o ON o.id = h.org_id RETURNING org_id),
    total AS (SELECT org_id, COUNT(*)::int AS gifts, COUNT(DISTINCT donor_id)::int AS people FROM hit GROUP BY 1),
    audit AS (INSERT INTO fin_audit_log (id, org_id, user_id, user_name, actor_kind, action, entity_type, after_fields, summary)
      SELECT 'aud_' || LEFT(REPLACE(gen_random_uuid()::text, '-', ''), 20), org_id, $3, 'Steward', 'system', 'marked imported gifts anonymous', 'gift',
             jsonb_build_object('gifts', gifts, 'people', people), 'Marked ' || gifts || CASE WHEN gifts = 1 THEN ' imported gift' ELSE ' imported gifts' END || ' anonymous, as the file said' FROM total)
    SELECT t.*, (SELECT COUNT(*)::int FROM line l WHERE l.org_id = t.org_id) AS lines FROM total t ORDER BY 1`, [SKIP_ORGS, orgId, MARKED_BY]);
  return rows;
}

async function main() {
  const { apply: doApply, org } = options(process.argv.slice(2));
  if (doApply) process.env.DATABASE_URL = require("../lib/prodGuard").writerDbUrl();
  if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const local = /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" || local ? false : { rejectUnauthorized: false } });
  const client = await pool.connect();
  try {
    await client.query(doApply ? "BEGIN" : "BEGIN READ ONLY");   // a dry run writes nothing, and its transaction can't
    if (org && (SKIP_ORGS.includes(org) || !(await client.query("SELECT 1 FROM orgs WHERE id = $1", [org])).rows.length)) throw new Error("REFUSED: --org names no organization this may mark. Nothing was changed.");
    const found = await scan(client, org), done = doApply ? await apply(client, org) : found.filter(r => r.gifts);
    await client.query(doApply ? "COMMIT" : "ROLLBACK");
    for (const r of done) console.log(`${r.org_id}: ${n(r.gifts, "gift", "gifts")} from ${n(r.people, "person", "people")}`);
    const sum = done.reduce((k, r) => k + r.gifts, 0);
    console.log(doApply ? `applied: ${n(sum, "gift", "gifts")} marked anonymous in ${n(done.length, "org", "orgs")}.`
      : `dry run: ${n(sum, "gift", "gifts")} in ${n(done.length, "org", "orgs")} would be marked anonymous. Nothing was changed. Run with --apply to mark them.`);
    for (const r of found) {
      if (r.unsure) console.log(`${r.org_id}: ${n(r.unsure, "gift has a note", "gifts have notes")} that could be read two ways. Not marked: a person reads each one.`);
      if (r.onPerson) console.log(`${r.org_id}: ${n(r.onPerson, "person keeps", "people keep")} an anonymous column from a file on their own record, saying yes. Their gifts are not marked: a person opens each one.`);
    }
  } catch (e) { await client.query("ROLLBACK").catch(() => {}); throw e; }
  finally { client.release(); await pool.end(); }
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { scan, apply };
