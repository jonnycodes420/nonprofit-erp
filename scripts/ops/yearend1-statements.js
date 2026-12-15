#!/usr/bin/env node
// YEAREND-1 · STATEMENTS MADE BEFORE THIS BUILD THAT STILL NAME SOMEONE ERASED.
//
// A household's year-end statement names every member. Before YEAREND-1, erasing a member who isn't the primary one left
// their name on it, in the PDF too; and Reissue could make a new statement for someone already erased. From YEAREND-1
// erasing takes them off and neither can be made. For each org this counts, and --apply puts right:
//   household   a household statement naming somebody no record in the org is called any more, in a tax year someone
//               since erased gave in: voided, its PDF dropped, that name replaced by "Erased person"
//   own         a statement for an erased person, never emailed or mailed, still standing: voided, its PDF dropped
// Money is never touched, nothing is deleted and nothing is sent. The household's statement can be made again at once.
// A wrong total on an older unsent statement needs no repair: the next run replaces it, and the review says so.
//
// Dry run by default, in one READ ONLY transaction. --apply is one transaction, by `system:yearend-1`, one audit row per
// org, through prodGuard.writerDbUrl (a remote database also needs --i-know-this-is-prod). Prints org ids, receipt ids
// and counts, never a name. Skips org_creo and org_b72demo. A second run finds nothing. Never at deploy.
//
//   node scripts/ops/yearend1-statements.js [--org=<org_id>] [--apply [--i-know-this-is-prod]]
"use strict";
const crypto = require("crypto");
const { Pool } = require("pg");
const GP = require("../../shared/numbers/giftPerson");

const SKIP_ORGS = ["org_creo", "org_b72demo"];
const ACTOR = { id: "system:yearend-1", name: "Steward (year-end statements)" };
const REASON = "Someone on this statement was erased. Make it again for who is left.";
const arg = name => { const a = process.argv.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };
const IN = "NOT (r.org_id = ANY($1)) AND ($2::text IS NULL OR r.org_id = $2)";

async function scan(client, orgId = null) {
  const own = (await client.query(`SELECT r.org_id, r.id FROM receipts r JOIN donors d ON d.id = r.donor_id AND d.org_id = r.org_id
      WHERE ${IN} AND r.type = 'year_end' AND r.voided_at IS NULL AND r.sent_at IS NULL AND r.mailed_at IS NULL AND d.erased_at IS NOT NULL ORDER BY 1, 2`, [SKIP_ORGS, orgId])).rows;
  const household = (await client.query(`SELECT r.org_id, r.id, r.snapshot, ARRAY_AGG(m ->> 'name') AS gone
      FROM receipts r CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(r.snapshot -> 'members') = 'array' THEN r.snapshot -> 'members' ELSE '[]'::jsonb END) m
     WHERE ${IN} AND r.type = 'household_year_end' AND COALESCE(m ->> 'name', '') NOT IN ('', $3)
       AND NOT EXISTS (SELECT 1 FROM donors d WHERE d.org_id = r.org_id AND d.erased_at IS NULL AND d.name = m ->> 'name')
       AND EXISTS (SELECT 1 FROM donors e JOIN gifts g ON g.donor_id = e.id AND g.org_id = e.org_id
                    WHERE e.org_id = r.org_id AND e.erased_at IS NOT NULL AND LEFT(g.date::text, 4) = r.tax_year::text)
     GROUP BY r.org_id, r.id, r.snapshot ORDER BY 1, 2`, [SKIP_ORGS, orgId, GP.STORED_ERASED_NAME])).rows;
  return { household, own };
}

async function repair(client, found) {
  const VOID = `pdf_data = NULL, voided_at = COALESCE(voided_at, NOW()), void_reason = COALESCE(void_reason, $3)`;
  for (const r of found.own) await client.query(`UPDATE receipts SET ${VOID} WHERE org_id = $1 AND id = $2`, [r.org_id, r.id, REASON]);
  for (const r of found.household) {
    const s = typeof r.snapshot === "string" ? JSON.parse(r.snapshot) : r.snapshot, swap = v => (r.gone.includes(v) ? GP.STORED_ERASED_NAME : v);
    const clean = { ...s, donorName: "A household", members: s.members.map(m => ({ ...m, name: swap(m.name) })), lineItems: (s.lineItems || []).map(l => (l.giver ? { ...l, giver: swap(l.giver) } : l)) };
    delete clean.customMessage; delete clean.donorAddress; delete clean.donorEmail;
    await client.query(`UPDATE receipts SET ${VOID}, sent_to = NULL, snapshot = $4::jsonb WHERE org_id = $1 AND id = $2`, [r.org_id, r.id, REASON, JSON.stringify(clean)]);
  }
  const byOrg = new Map();
  for (const r of [...found.own, ...found.household]) byOrg.set(r.org_id, [...(byOrg.get(r.org_id) || []), r.id]);
  for (const [orgId, ids] of byOrg) await client.query(
    `INSERT INTO fin_audit_log (id, org_id, user_id, user_name, actor_kind, action, entity_type, entity_id, changes, summary, record_count, request_path)
     VALUES ($1,$2,$3,$4,'system','voided','receipt',NULL,$5,$6,$7,$3)`,
    ["al_" + crypto.randomBytes(10).toString("hex"), orgId, ACTOR.id, ACTOR.name, JSON.stringify({ reason: REASON, ids }), `${ids.length} year-end ${ids.length === 1 ? "statement" : "statements"} voided: someone on ${ids.length === 1 ? "it" : "each"} was erased.`, ids.length]);
}

async function main() {
  const apply = process.argv.includes("--apply");
  if (apply) process.env.DATABASE_URL = require("../lib/prodGuard").writerDbUrl();
  if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const local = /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" || local ? false : { rejectUnauthorized: false } });
  const client = await pool.connect();
  try {
    await client.query(apply ? "BEGIN" : "BEGIN READ ONLY");
    const found = await scan(client, arg("org"));
    for (const [k, rows] of Object.entries(found)) for (const r of rows) console.log(`${r.org_id} ${k} ${r.id}`);
    const line = Object.entries(found).map(([k, rows]) => `${k} ${rows.length}`).join(", ");
    if (apply) await repair(client, found);
    await client.query(apply ? "COMMIT" : "ROLLBACK");
    console.log(apply ? `applied: ${line}. Money was not touched and nothing was sent.` : `dry run: ${line}. Nothing was changed. Run with --apply to void them.`);
  } catch (e) { await client.query("ROLLBACK").catch(() => {}); throw e; }
  finally { client.release(); await pool.end(); }
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { scan, repair };
