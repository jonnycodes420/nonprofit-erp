#!/usr/bin/env node
// scripts/ops/fix61-stale-draft-gifts.js · FIX-61 item 6. THANK-YOU DRAFTS THAT STILL NAME A GIFT THAT IS GONE.
//
// One thank-you can cover a day's gifts: thank_you_drafts.gift_id is the first and also_gift_ids the rest. A gift refunded in
// full or lost to a dispute in Stripe was deleted without its draft being told, so also_gift_ids kept its id, and deleting the
// draft's first gift then moved the draft onto a gift that no longer exists: "internal error" (500). FIX-61 tells the draft
// and ignores ids no longer on file, so an old row cannot cause it again; this tidies the open drafts that still hold one.
//
// Dry run by default, in one READ ONLY transaction. --apply takes the missing ids off in one transaction (no words, status
// or gift change), through prodGuard.writerDbUrl (a remote database also needs --i-know-this-is-prod). Prints org ids,
// draft ids and counts, never a name. Skips org_creo and org_b72demo. Never at deploy. Jonathan runs it.
//
// Usage:
//   node scripts/ops/fix61-stale-draft-gifts.js                          # every org, dry run
//   node scripts/ops/fix61-stale-draft-gifts.js --org=<org_id>
//   node scripts/ops/fix61-stale-draft-gifts.js --org=<org_id> --apply [--i-know-this-is-prod]
"use strict";
const { Pool } = require("pg");

const SKIP_ORGS = ["org_creo", "org_b72demo"];
const arg = name => { const a = process.argv.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };
const apply = process.argv.includes("--apply");
if (apply) process.env.DATABASE_URL = require("../lib/prodGuard").writerDbUrl();

const FIND = `
  SELECT t.org_id, t.id, t.gone FROM (
    SELECT d.org_id, d.id, ARRAY(SELECT x FROM unnest(d.also_gift_ids) x WHERE NOT EXISTS (SELECT 1 FROM gifts g WHERE g.id = x AND g.org_id = d.org_id)) AS gone
      FROM thank_you_drafts d
     WHERE d.sent_at IS NULL AND d.skipped_at IS NULL AND cardinality(d.also_gift_ids) > 0
       AND NOT (d.org_id = ANY($1)) AND ($2::text IS NULL OR d.org_id = $2)) t
   WHERE cardinality(t.gone) > 0
   ORDER BY t.org_id, t.id`;
const scan = async (client, orgId = null) => (await client.query(FIND, [SKIP_ORGS, orgId])).rows;

async function main() {
  if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const local = /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" || local ? false : { rejectUnauthorized: false } });
  const client = await pool.connect();
  try {
    await client.query(apply ? "BEGIN" : "BEGIN READ ONLY");   // a dry run writes nothing, and its transaction can't
    const rows = await scan(client, arg("org"));
    for (const r of rows) console.log(`${r.org_id} ${r.id}: ${r.gone.length} missing`);
    const line = `${rows.length} open thank-you draft${rows.length === 1 ? "" : "s"} naming a gift that is gone, in ${new Set(rows.map(r => r.org_id)).size} org(s)`;
    if (!apply) {
      await client.query("ROLLBACK");
      console.log(`dry run: ${line}. Nothing was changed. Run with --apply to take the missing ids off.`);
      return;
    }
    let n = 0;
    for (const r of rows) n += (await client.query(`UPDATE thank_you_drafts SET also_gift_ids = ARRAY(SELECT x FROM unnest(also_gift_ids) x WHERE x <> ALL($1::text[]))
                                                     WHERE org_id = $2 AND id = $3 AND sent_at IS NULL AND skipped_at IS NULL`, [r.gone, r.org_id, r.id])).rowCount;
    await client.query("COMMIT");
    console.log(`applied: ${line}; ${n} tidied. No words, gift or amount was touched.`);
  } catch (e) { await client.query("ROLLBACK").catch(() => {}); throw e; }
  finally { client.release(); await pool.end(); }
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { scan, FIND };
