#!/usr/bin/env node
// scripts/ops/fix61-stale-draft-gifts.js · FIX-61 item 6. THANK-YOU DRAFTS THAT STILL NAME A GIFT THAT IS GONE.
//
// One thank-you can cover a day's gifts: thank_you_drafts.gift_id is the first and also_gift_ids the rest. A gift refunded in
// full or lost to a dispute in Stripe was deleted without its draft being told, so also_gift_ids kept its id, and deleting the
// draft's first gift then moved the draft onto a gift that no longer exists: "internal error" (500). FIX-61 tells the draft
// and ignores ids no longer on file, so an old row cannot cause it again; this tidies the open drafts that still hold one.
//
//   node scripts/ops/fix61-stale-draft-gifts.js            DRY RUN: says how many, and which draft ids; writes nothing
//   node scripts/ops/fix61-stale-draft-gifts.js --apply    takes the missing ids off them (no words, status or gift change),
//                                                          through prodGuard.writerDbUrl. Jonathan runs it.
// Never runs at deploy. Prints ids and counts, never a name.
"use strict";

const apply = process.argv.includes("--apply");
if (apply) process.env.DATABASE_URL = require("../lib/prodGuard").writerDbUrl();

const FIND = `SELECT d.id, d.org_id, ARRAY(SELECT x FROM unnest(d.also_gift_ids) x WHERE NOT EXISTS (SELECT 1 FROM gifts g WHERE g.id = x AND g.org_id = d.org_id)) AS gone
                FROM thank_you_drafts d
               WHERE d.sent_at IS NULL AND d.skipped_at IS NULL
                 AND EXISTS (SELECT 1 FROM unnest(d.also_gift_ids) x WHERE NOT EXISTS (SELECT 1 FROM gifts g WHERE g.id = x AND g.org_id = d.org_id))
               ORDER BY d.org_id, d.id`;

async function main() {
  const { query, run } = require("../../db");
  const rows = await query(FIND);
  console.log(`[fix61-stale-draft-gifts] ${apply ? "APPLY" : "DRY RUN"} · ${rows.length} open thank-you draft${rows.length === 1 ? "" : "s"} naming a gift that is gone, in ${new Set(rows.map(r => r.org_id)).size} organizations`);
  for (const r of rows.slice(0, 100)) console.log(`  ${r.org_id} ${r.id}: ${r.gone.length} missing`);
  if (!apply) { console.log("  Nothing written. Run with --apply to take the missing ids off."); return; }
  let n = 0;
  for (const r of rows) {
    const out = await run(`UPDATE thank_you_drafts SET also_gift_ids = ARRAY(SELECT x FROM unnest(also_gift_ids) x WHERE x <> ALL(?::text[])) WHERE id = ? AND org_id = ?`, [r.gone, r.id, r.org_id]);
    n += (out && out.changes) || 0;
  }
  console.log(`  Tidied ${n}.`);
}

if (require.main === module) main().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
module.exports = { FIND };
