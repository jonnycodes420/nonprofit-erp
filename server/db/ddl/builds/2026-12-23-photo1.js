// server/db/ddl/builds/2026-12-23-photo1.js · PHOTO-1 item 2. AN ORG'S OWN PHOTO IS CUT WHEN IT IS UPLOADED.
//
// Additive only, on part7's DDL session. A nullable column with no default rewrites no row.
//
//   media_items.home_cuts   every size Home draws of a library photo, made and stored when it was uploaded
//                           (routes/media.js homeCutsOf) or by scripts/ops/photo1-home-cuts.js:
//                           { cuts: { "800": "pa_…", … "3840": "pa_…" }, blur: "data:image/webp;base64,…",
//                             width, height }. Each cut is its own asset, public exactly when the photo is.
//                           Null = not cut yet: Home asks for the photo the old way.
"use strict";
async function run(pool) {
  await pool.query(`ALTER TABLE media_items ADD COLUMN IF NOT EXISTS home_cuts JSONB`);
}

module.exports = { run };
