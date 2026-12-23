// server/shared/homeCuts.js · PHOTO-1 items 2 and 3. EVERY SIZE HOME DRAWS OF AN ORG'S OWN PHOTO, CUT ONCE.
//
// Home used to cut an org's photo on every request (GET /portal-assets/:id?w= read the master from storage and ran
// sharp each time; only the browser kept the result). Now the sizes are made when the photo is uploaded to Brand and
// photos (routes/media.js), or by scripts/ops/photo1-home-cuts.js for a photo already chosen for Home, and stored
// as assets of their own. Home then reads a stored file.
//
//   cutForHome(buffer, { orgId, isPublic, put })  -> { cuts: { "800": "pa_…", … }, blur, width, height }
//
// Each size is cut from the master (the bytes uploaded, or the stored photo), never from another cut, and never
// enlarged: a 1,600 px photo gets 800 and 1600 and nothing bigger (a photo can't gain detail). The long edge is at
// most 3,840 (MAX_LONG_EDGE). WebP at 82: AVIF looked the same on a sky and was smaller, but takes about five
// seconds a cut at 3,840, too long for an upload to wait; Steward's own photos, cut once in the repo, are AVIF.
// Each cut is stored exactly as public as the photo is, so a photo that needs a sign-in still does at every size.
"use strict";

const WIDTHS = [800, 1600, 2400, 2880, 3840];
const MAX_LONG_EDGE = 3840;
const QUALITY = 82;
const BLUR_WIDTH = 32;
const KIND = "media";

async function cutForHome(buffer, { orgId, isPublic = true, put }) {
  const sharp = require("sharp");
  const meta = await sharp(buffer, { failOn: "none" }).rotate().metadata();
  // .rotate() reports the stored orientation; an EXIF 5-8 photo is drawn turned a quarter.
  const turned = meta.orientation >= 5;
  const w0 = turned ? meta.height : meta.width, h0 = turned ? meta.width : meta.height;
  if (!w0 || !h0) return null;
  const scale = Math.min(1, MAX_LONG_EDGE / Math.max(w0, h0));
  const width = Math.round(w0 * scale), height = Math.round(h0 * scale);
  const widths = WIDTHS.filter(w => w <= width);
  if (!widths.length) widths.push(width);
  const cuts = {};
  await Promise.all(widths.map(async w => {
    const out = await sharp(buffer, { failOn: "none" }).rotate().resize({ width: w, withoutEnlargement: true })
      .flatten({ background: "#ffffff" }).webp({ quality: QUALITY }).toBuffer({ resolveWithObject: true });
    const asset = await put({ orgId, kind: KIND, buffer: out.data, contentType: "image/webp", width: out.info.width, height: out.info.height, isPublic });
    cuts[String(w)] = asset.id;
  }));
  const blur = "data:image/webp;base64," + (await sharp(buffer, { failOn: "none" }).rotate().resize({ width: BLUR_WIDTH })
    .flatten({ background: "#ffffff" }).webp({ quality: 40 }).toBuffer()).toString("base64");
  return { cuts, blur, width, height };
}

module.exports = { cutForHome, WIDTHS, MAX_LONG_EDGE };
