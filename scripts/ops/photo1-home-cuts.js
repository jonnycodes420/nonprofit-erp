#!/usr/bin/env node
// scripts/ops/photo1-home-cuts.js · PHOTO-1 item 2. HOME'S SIZES FOR A PHOTO CHOSEN BEFORE PHOTO-1.
//
// From PHOTO-1 a photo uploaded to Brand and photos is cut into every size Home draws when it is uploaded
// (routes/media.js, server/shared/homeCuts.js). A photo already chosen for Home (orgs.home_photo = 'media:<id>') has
// none, and Home asks for it the old way (sharp on every request). This makes them, from the stored photo, which is
// the master it has: a photo can't gain detail, so a 1,600 px photo gets 800 and 1600 and nothing bigger.
// A GET never writes, so this script (or the next upload) is the only thing that does.
//
// Dry run by default (reads only). --apply stores the cuts (through assetStore, S3 when a bucket is configured,
// exactly as public as the photo) and sets media_items.home_cuts; a remote database also needs --i-know-this-is-prod
// (scripts/lib/prodGuard.js). Prints org ids, photo ids and sizes, never a name. Running it twice finds nothing the
// second time.
//
// Usage:
//   node scripts/ops/photo1-home-cuts.js                       # every org, dry run
//   node scripts/ops/photo1-home-cuts.js --org=<org_id>
//   node scripts/ops/photo1-home-cuts.js --apply [--i-know-this-is-prod]
"use strict";

const arg = name => { const a = process.argv.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };

const FIND = `SELECT o.id AS org_id, m.id AS media_id, m.asset_id, m.width, m.height
  FROM orgs o JOIN media_items m ON m.org_id = o.id AND m.id = substring(o.home_photo from 7)
 WHERE o.home_photo LIKE 'media:%' AND m.kind = 'photo' AND m.removed_at IS NULL AND m.home_cuts IS NULL
   AND (?::text IS NULL OR o.id = ?)
 ORDER BY o.id`;

async function main() {
  const doApply = process.argv.includes("--apply");
  if (doApply) process.env.DATABASE_URL = require("../lib/prodGuard").writerDbUrl();
  if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const { query, run } = require("../../db");
  const store = require("../../server/shared/assetStore");
  const { cutForHome, WIDTHS } = require("../../server/shared/homeCuts");
  const org = arg("org");
  const rows = await query(FIND, [org, org]);
  let done = 0, failed = 0;
  for (const r of rows) {
    const sizes = WIDTHS.filter(w => w <= (r.width || 0));
    if (!doApply) { console.log(`${r.org_id} ${r.media_id} ${r.width}x${r.height}: would cut ${sizes.join(", ") || r.width}`); continue; }
    try {
      const asset = await store.getThemeAsset(r.asset_id);
      if (!asset || !asset.buffer) { console.log(`${r.org_id} ${r.media_id}: the stored photo did not load; skipped`); failed++; continue; }
      const meta = await store.getAssetMeta(r.asset_id);
      const hc = await cutForHome(asset.buffer, { orgId: r.org_id, isPublic: !!(meta && meta.isPublic), put: store.putThemeAsset });
      await run(`UPDATE media_items SET home_cuts = ? WHERE id = ? AND org_id = ? AND home_cuts IS NULL`, [JSON.stringify(hc), r.media_id, r.org_id]);
      console.log(`${r.org_id} ${r.media_id} ${hc.width}x${hc.height}: cut ${Object.keys(hc.cuts).join(", ")}`);
      done++;
    } catch (e) { console.log(`${r.org_id} ${r.media_id}: ${e.message}`); failed++; }
  }
  console.log(doApply ? `applied: ${done} photos cut, ${failed} skipped, of ${rows.length} chosen for Home without Home's sizes.`
    : `dry run: ${rows.length} photos chosen for Home have no Home sizes. Nothing was changed. Run with --apply to cut them.`);
}

if (require.main === module) main().then(() => process.exit(0)).catch(e => { console.error(e.message); process.exit(1); });
module.exports = { FIND };
