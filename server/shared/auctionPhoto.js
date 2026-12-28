// server/shared/auctionPhoto.js · AN AUCTION ITEM'S PHOTO, checked, sized and stored.
// SPLIT-2: moved VERBATIM from server.js, by way of server/boot/helpers-9.js (FIX-173). Each "SPLIT-2 server.js piece N"
// block is server.js's own text; tests read the whole through readSource("server.js"). New code goes INSIDE a block.
const __boot = require("../boot/share");
const __share = __boot.share;
let ASSET_ID_RE, checkThemeImageDimensions, normalizeUploadImage, putThemeAsset, query, uploadImageError;
__boot.register(c => {
  if ("ASSET_ID_RE" in c) ASSET_ID_RE = c.ASSET_ID_RE;
  if ("checkThemeImageDimensions" in c) checkThemeImageDimensions = c.checkThemeImageDimensions;
  if ("normalizeUploadImage" in c) normalizeUploadImage = c.normalizeUploadImage;
  if ("putThemeAsset" in c) putThemeAsset = c.putThemeAsset;
  if ("query" in c) query = c.query;
  if ("uploadImageError" in c) uploadImageError = c.uploadImageError;
});

// SPLIT-2 server.js piece 788
// PARITY-2 Part 4: an auction item's photo, on the BUILD-51 asset seam
// (kind 'auction', the campaign-photo rules). A stored /portal-assets/ path
// echoes through unchanged; a data URI is checked, normalised and stored.
async function storeAuctionPhoto(orgId, v) {
  if (typeof v !== "string" || !v) return { url: null };
  if (v.startsWith("/portal-assets/")) {
    const id = v.slice("/portal-assets/".length);
    if (!ASSET_ID_RE.test(id)) return { error: "bad_image", message: "That photo could not be read." };
    const [own] = await query(`SELECT id FROM portal_assets WHERE id=? AND org_id=?`, [id, orgId]);
    return own ? { url: v } : { error: "bad_image", message: "That photo could not be read." };
  }
  const uerr = uploadImageError(v);
  if (uerr) return { error: "bad_image", message: uerr };
  const m = String(v).match(/^data:([^;]+);base64,(.*)$/s);
  let buffer;
  try { buffer = Buffer.from(m[2], "base64"); } catch { return { error: "bad_image", message: "That photo could not be read." }; }
  const dims = checkThemeImageDimensions("campaign", m[1], buffer);
  if (!dims.ok) return { error: "bad_image_dimensions", message: dims.message };
  const norm = await normalizeUploadImage("campaign", m[1], buffer);
  if (norm.error) return { error: norm.error, message: norm.message || "That photo could not be read." };
  const asset = await putThemeAsset({ orgId, kind: "auction", isPublic: true, buffer: norm.buffer, contentType: norm.contentType,
    width: norm.width ?? dims.width, height: norm.height ?? dims.height });
  return { url: asset.path };
}
// SPLIT-2 end

__share({ storeAuctionPhoto });
