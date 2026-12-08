// routes/give.js — Steward Give: giving pages, forms, the donor portal, donor accounts, recurring gifts and giving sources.
//
// FIX-1 split: these routes and the helpers only they use were moved here
// VERBATIM from server.js. Nothing in them changed.
//
// SPLIT-3: the routes are moving on, family by family, VERBATIM into
// server/give/<family>.js (each marked "SPLIT-3: moved VERBATIM"). A new
// giving route goes in its family's file, never here.
//
// How it is wired, so it behaves exactly as it did inside server.js:
//   * server.js mounts routers.r0 and routers.r1 at the place their first
//     route used to be declared, so they keep their place in the stack.
//   * Inside them, the SPLIT-3 layout below puts each family's routers and
//     the stretches still written here in the order the routes had in the
//     one file, so Express tries every route in the same order
//     (scripts/ci/route-diff.js checks it against main).
//   * server.js calls mount() once, at the end of boot, when every binding the
//     code reads exists. It mounts the moved modules, then what is still here.
//     `app` is the current router, so the unchanged `app.get(...)` lines
//     register on it.
//   * `__dirname` is server.js's own, so every path built from it resolves as
//     before; a relative require()/import() reads "../x" because it resolves
//     against this file, one folder down (readSource reads it back as "./x").
// Tests read this file through readSource("server.js") (scripts/lib/readSource.js);
// readSource("routes/give.js") reads it whole, as it was before SPLIT-3.
const express = require("express");
const { requireAuth404 } = require("../server/auth/auth");      // FIX-20 Part 0: the file doors
const { getAssetMeta, ASSET_CSP } = require("../server/shared/assetStore");
const { newId, randomHex } = require("../server/shared/newId");   // IDS-1: every new row id is prefix + 20 hex

const routers = {
  r0: express.Router(),
  r1: express.Router(),
  // SPLIT-3: the stretches of r0 and r1 still written in this file, each placed below
  r1_1: express.Router(),
};
// SPLIT-3 layout: the order Express tries them in. Each family's routes sit at
// the place they held in the one file, so two routes that can answer the same
// request keep their order (scripts/ci/route-diff.js checks it against main).
routers.r0.use(require("../server/give/public").routers.r0);
routers.r1.use(require("../server/give/sources").routers.r1);
routers.r1.use(require("../server/give/public").routers.r1);
routers.r1.use(require("../server/give/pages").routers.r1);
routers.r1.use(require("../server/give/p2p").routers.r1);
routers.r1.use(require("../server/give/checkout").routers.r1);
routers.r1.use(require("../server/give/public").routers.r1_2);
routers.r1.use(require("../server/give/recurring").routers.r1);
routers.r1.use(require("../server/give/portal").routers.r1);
routers.r1.use(routers.r1_1);
routers.r1.use(require("../server/give/accounts").routers.r1);
// SPLIT-3 end

// Allowlisted video providers, server-side ID parsing ONLY (§4). Module scope
// and exported: the media library (routes/media.js) adds videos through it.
function parseVideoRef(url) {
  const s = String(url || "").trim().slice(0, 300);
  let m = /^https?:\/\/(?:www\.)?youtube\.com\/watch\?(?:.*&)?v=([A-Za-z0-9_-]{6,20})/.exec(s)
    || /^https?:\/\/youtu\.be\/([A-Za-z0-9_-]{6,20})/.exec(s)
    || /^https?:\/\/(?:www\.)?youtube\.com\/embed\/([A-Za-z0-9_-]{6,20})/.exec(s);
  if (m) return { provider: "youtube", videoId: m[1] };
  m = /^https?:\/\/(?:www\.)?vimeo\.com\/(\d{6,12})/.exec(s);
  if (m) return { provider: "vimeo", videoId: m[1] };
  return null;
}

function mount(ctx) {
const {
  ASSET_ID_RE, checkThemeImageDimensions, checkWriteAccess, displayNameCase, getThemeAsset,
  GIVE_MONTHLY_DEFAULT, GIVE_ONETIME_DEFAULT, normalizeAccent, normalizeTint, normalizeUploadImage, orgOwns,
  parseCrop, PORTAL_CARD_STYLES, PORTAL_STARTERS, PORTAL_TYPE_PAIRINGS, pruneThemeAssets,
  pruneUnreferencedAssets, pruneWidgetAssets, publicAppUrl, purgeExpiredAssets, putThemeAsset, query,
  recordAssetPointerHistory, requireAdmin, requireAuth, run, uploadImageError, validateWidgets,
  widgetPathsOrNull, wrap,
} = ctx;

// ══ Staff-side portal admin (portal settings + impact updates) ═════════════
// Org admins configure the portal in the existing CRM (staff JWT auth — the
// OTHER side of the P-4 wall).

// BUILD-51 — the public theme-asset URL. Content-addressed ids make these
// immutable: new bytes mint a new id, so aggressive caching can never serve
// a stale image (the Vercel /portal-assets proxy + any CDN honor these
// headers). Carries no donor data — theme imagery is public by definition
// (it renders on the public portal/give pages).
// BUILD-59 — responsive delivery: ?w=<n> serves a width-resized variant so a
// phone gets a ~400–800px banner instead of the 2400px master (srcset/sizes
// on the render). Widths are a fixed whitelist (an open param would be a
// resize-DoS + a cache-cardinality blowout); the id is content-addressed so
// (id,w) is a stable, immutable URL — the CDN caches each width once. SVGs and
// non-raster types pass through untouched (they scale losslessly).
const PORTAL_ASSET_WIDTHS = [400, 800, 1280, 1920, 2560];
// FIX-20 Part 0: only an asset an admin placed on a public page is served to
// anyone. Any other asset needs a signed-in user of the org that owns it, and
// every refusal is the same 404 as a missing id.
async function assetDoor(req, res, next) {
  const meta = await getAssetMeta(req.params.id);
  if (!meta) return res.status(404).json({ error: "not_found" });
  req.assetMeta = meta;
  if (meta.isPublic) return next();
  return requireAuth404(req, res, (err) => {
    if (err) return next(err);
    if (!req.user || req.user.orgId !== meta.orgId) return res.status(404).json({ error: "not_found" });
    next();
  });
}
let app = routers.r1_1;
app.get("/portal-assets/:id", wrap(assetDoor), wrap(async (req, res) => {
  const asset = await getThemeAsset(req.params.id);
  if (!asset || asset.orgId !== req.assetMeta.orgId) return res.status(404).json({ error: "not_found" });
  let buffer = asset.buffer, contentType = asset.contentType, variantTag = "";
  const w = parseInt(req.query.w, 10);
  const EI = require("../server/mail/emailImages");
  if (req.query.fmt === "jpeg" && EI.needsJpeg(contentType)) {
    // SENDS-3 item 7: the JPEG an email points at (server/mail/emailImages.js); a WebP never reaches an inbox.
    try { buffer = await EI.jpegRendition(asset, PORTAL_ASSET_WIDTHS.includes(w) ? w : null); contentType = "image/jpeg"; variantTag = `-jpeg${PORTAL_ASSET_WIDTHS.includes(w) ? w : ""}`; }
    catch (e) { console.error("[portal-assets] jpeg rendition failed, serving master:", e.message); }
  } else if (PORTAL_ASSET_WIDTHS.includes(w) && contentType !== "image/svg+xml" && contentType !== "image/gif") {
    try {
      const sharp = require("sharp");
      const meta = await sharp(asset.buffer).metadata();
      // Never UPSCALE — a 900px master asked for 2560 stays 900 (upscaling is
      // the grain complaint). Re-encode as WebP for the resized variants.
      if (meta.width && meta.width > w) {
        buffer = await sharp(asset.buffer).resize({ width: w, withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
        contentType = "image/webp";
        variantTag = `-w${w}`;
      }
    } catch (e) { console.error("[portal-assets] resize failed, serving master:", e.message); }
  }
  res.set("Content-Type", contentType);
  res.set("Cache-Control", asset.isPublic ? "public, max-age=31536000, immutable" : "private, no-store");
  // SECURE-1 · served as an image and nothing else, even an SVG stored before
  // SVG was refused: opened on its own, it cannot run script on this domain.
  res.set("X-Content-Type-Options", "nosniff");
  res.set("Content-Security-Policy", ASSET_CSP);
  res.set("ETag", `"${asset.id}${variantTag}"`);
  res.set("Vary", "Accept");
  res.send(buffer);
}));

// BUILD-56 Part 4 — ops/test hook for the retention purge (drives the exact
// sweep path for the caller's org NOW; same bar as /workflows/run-sweeps).
// The scheduled sweep runs org-wide on the 6-hour tick below.
app.post("/assets/run-purge", requireAuth, requireAdmin, wrap(async (req, res) => {
  res.json(await purgeExpiredAssets({ orgId: req.user.orgId }));
}));

app.get("/portal-settings", requireAuth, wrap(async (req, res) => {
  await run(`INSERT INTO portal_settings (org_id) VALUES (?) ON CONFLICT (org_id) DO NOTHING`, [req.user.orgId]);
  const [ps] = await query(`SELECT * FROM portal_settings WHERE org_id = ?`, [req.user.orgId]);
  const [org] = await query(`SELECT org_slug, ein FROM orgs WHERE id = ?`, [req.user.orgId]);
  // MONEY-4: the footer's EIN line is the org's EIN (Settings, Tax Receipts), never a copy kept here.
  res.json({ ...ps, ein_line: require("../server/org/einLine").einLineOf(org?.ein), org_slug: org?.org_slug || null, portal_url: `${publicAppUrl()}/portal/${org?.org_slug}` });
}));

// BUILD-56 — a legacy IN-ROW base64 image (a pre-BUILD-51 row that never
// re-saved through the asset seam) being replaced or cleared would be
// destroyed with the old row value, outside the retention window entirely.
// Rescue it into the asset store first — it lands unreferenced, so the very
// next prune soft-deletes it into the 90-day window — and record ITS path as
// the history from-value.
async function rescueLegacyImageValue(orgId, kind, dataUri) {
  const m = typeof dataUri === "string" ? dataUri.match(/^data:([^;]+);base64,(.*)$/s) : null;
  if (!m) return null;
  try {
    const asset = await putThemeAsset({ orgId, kind, buffer: Buffer.from(m[2], "base64"), contentType: m[1], isPublic: true });
    return asset.path;
  } catch (e) { console.error("[assets] legacy-image rescue failed:", e.message); return "legacy:unrecoverable"; }
}

// BUILD-51b — impact-update photos ride the same asset seam as theme images.
// Content-photo rules (not the 5:1 banner rule): must parse as an image (or
// be SVG), <=6000px per side, ANY orientation. A stored /portal-assets/ path
// passes through untouched (the Settings edit form echoes existing photos);
// a data URI is validated + stored and becomes a path. Cap: 4 per update.
const MAX_IMPACT_PHOTOS = 4;
// BUILD-65 Part 3 — cropsIn is optional, index-aligned with photosIn. We zip
// them, drop falsy photos (keeping crops aligned), cap at 4, and emit a `crops`
// array aligned with the stored `photos` (each a validated {x,y,w,h} or null →
// center focal fallback). The bytes are never touched.
async function storeImpactPhotos(orgId, photosIn, cropsIn) {
  const pairs = (Array.isArray(photosIn) ? photosIn : [])
    .map((p, i) => ({ p, c: Array.isArray(cropsIn) ? cropsIn[i] : null }))
    .filter(x => x.p).slice(0, MAX_IMPACT_PHOTOS);
  const out = [], crops = [];
  for (const { p, c } of pairs) {
    const crop = (c == null || c === "") ? null : parseCrop(c);
    if (typeof p === "string" && p.startsWith("/portal-assets/")) { out.push(p); crops.push(crop); continue; }
    const uerr = uploadImageError(p);
    if (uerr) return { error: "bad_image", message: uerr };
    const m = String(p).match(/^data:([^;]+);base64,(.*)$/s);
    let buffer;
    try { buffer = Buffer.from(m[2], "base64"); } catch { return { error: "bad_image" }; }
    const dims = checkThemeImageDimensions("impact", m[1], buffer);
    if (!dims.ok) return { error: "bad_image_dimensions", message: dims.message };
    const norm = await normalizeUploadImage("impact", m[1], buffer);
    if (norm.error) return norm;
    const asset = await putThemeAsset({ orgId, kind: "impact", buffer: norm.buffer, contentType: norm.contentType, width: norm.width ?? dims.width, height: norm.height ?? dims.height, isPublic: true });
    out.push(asset.path); crops.push(crop);
  }
  return { photos: out, crops };
}
// Keep = every photo id ANY of the org's updates still references (content
// addressing means one photo can legitimately back several updates).
async function pruneImpactAssets(orgId) {
  const rows = await query(`SELECT photos FROM impact_updates WHERE org_id = ?`, [orgId]);
  const keep = [];
  for (const r of rows) {
    for (const p of (Array.isArray(r.photos) ? r.photos : [])) {
      const m = /^\/portal-assets\/(pa_[a-f0-9]{24})$/.exec(String(p));
      if (m) keep.push(m[1]);
    }
  }
  await pruneUnreferencedAssets(orgId, "impact", keep);
}

// ── §4 CRM editor routes — admin-only, org-scoped BY the staff session (the
// org id comes from req.user only; no cross-org id exists in this API), and
// they carry ZERO donor data: edit mode renders SAMPLE donor data client-side.
app.get("/portal-page", requireAuth, requireAdmin, wrap(async (req, res) => {
  const [row] = await query(`SELECT * FROM portal_pages WHERE org_id = ?`, [req.user.orgId]);
  res.json({
    draft: row?.draft || null, published: row?.published || null,
    draftUpdatedAt: row?.draft_updated_at || null, publishedAt: row?.published_at || null,
    starters: Object.entries(PORTAL_STARTERS).map(([key, s]) => ({ key, label: s.label })),
  });
}));

// Autosave target — writes the DRAFT only; donors never see it.
app.put("/portal-page/draft", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const v = await validateWidgets(req.body?.widgets, req.user.orgId);
  if (v.error) return res.status(400).json({ error: "bad_widgets", message: v.error });
  const [prev] = await query(`SELECT draft FROM portal_pages WHERE org_id = ?`, [req.user.orgId]);
  await run(
    `INSERT INTO portal_pages (org_id, draft, draft_updated_at) VALUES (?,?,NOW())
     ON CONFLICT (org_id) DO UPDATE SET draft = EXCLUDED.draft, draft_updated_at = NOW()`,
    [req.user.orgId, JSON.stringify(v.widgets)]);
  await pruneWidgetAssets(req.user.orgId);
  await recordAssetPointerHistory(req.user.orgId, "portal_page.draft", req.user.orgId,
    widgetPathsOrNull(prev?.draft), widgetPathsOrNull(v.widgets), req.user);
  res.json({ draft: v.widgets, draftUpdatedAt: new Date().toISOString() });
}));

app.post("/portal-page/publish", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const [row] = await query(`SELECT draft, published FROM portal_pages WHERE org_id = ?`, [req.user.orgId]);
  if (!row || !Array.isArray(row.draft)) return res.status(400).json({ error: "nothing_to_publish", sentence: await require("../server/give/nothingToPublish").nothingToPublish(query, req.user.orgId, null) });   // FLOWS-16 item 6
  await run(`UPDATE portal_pages SET published = draft, published_at = NOW() WHERE org_id = ?`, [req.user.orgId]);
  await recordAssetPointerHistory(req.user.orgId, "portal_page.published", req.user.orgId,
    widgetPathsOrNull(row.published), widgetPathsOrNull(row.draft), req.user);
  res.json({ published: row.draft, publishedAt: new Date().toISOString() });
}));

app.post("/portal-page/revert", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const [row] = await query(`SELECT draft, published FROM portal_pages WHERE org_id = ?`, [req.user.orgId]);
  await run(`UPDATE portal_pages SET draft = published, draft_updated_at = NOW() WHERE org_id = ?`, [req.user.orgId]);
  await pruneWidgetAssets(req.user.orgId);
  await recordAssetPointerHistory(req.user.orgId, "portal_page.draft", req.user.orgId,
    widgetPathsOrNull(row?.draft), widgetPathsOrNull(row?.published), req.user);
  res.json({ draft: row?.published || null });
}));

app.post("/portal-page/starter", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const starter = PORTAL_STARTERS[req.body?.key];
  if (!starter) return res.status(400).json({ error: "unknown_starter" });
  const v = await validateWidgets(starter.widgets, req.user.orgId);
  if (v.error) return res.status(400).json({ error: "bad_widgets", message: v.error });
  const [prev] = await query(`SELECT draft FROM portal_pages WHERE org_id = ?`, [req.user.orgId]);
  await run(
    `INSERT INTO portal_pages (org_id, draft, draft_updated_at) VALUES (?,?,NOW())
     ON CONFLICT (org_id) DO UPDATE SET draft = EXCLUDED.draft, draft_updated_at = NOW()`,
    [req.user.orgId, JSON.stringify(v.widgets)]);
  await recordAssetPointerHistory(req.user.orgId, "portal_page.draft", req.user.orgId,
    widgetPathsOrNull(prev?.draft), widgetPathsOrNull(v.widgets), req.user);
  res.json({ draft: v.widgets });
}));

app.put("/portal-settings", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const b = req.body || {};
  await run(`INSERT INTO portal_settings (org_id) VALUES (?) ON CONFLICT (org_id) DO NOTHING`, [req.user.orgId]);
  const updates = [], params = [];
  const setStr = (col, v, cap) => { updates.push(`${col} = ?`); params.push(v == null || v === "" ? null : String(v).slice(0, cap)); };
  let adjusted = false, tintAdjusted = false;
  if (b.enabled !== undefined) { updates.push("enabled = ?"); params.push(b.enabled === true); }
  if (b.poweredBy !== undefined) { updates.push("powered_by = ?"); params.push(b.poweredBy === true); }
  // BUILD-46 §2.2 — "list this organization in donor dashboards". Default OFF
  // for existing CRM orgs (opt-in); the network-approval path flips it on.
  if (b.networkListed !== undefined) { updates.push("network_listed = ?"); params.push(b.networkListed === true); }
  if (b.displayName !== undefined) setStr("display_name", b.displayName, 120);
  // BUILD-47 directory card fields — shown only in the donor-side directory,
  // only while the org is listed.
  if (b.directoryDescription !== undefined) setStr("directory_description", b.directoryDescription, 160);
  if (b.directoryCity !== undefined) setStr("directory_city", b.directoryCity, 80);
  if (b.directoryState !== undefined) setStr("directory_state", b.directoryState, 40);
  if (b.footerText !== undefined) setStr("footer_text", b.footerText, 500);
  if (b.contactEmail !== undefined) setStr("contact_email", b.contactEmail, 200);
  // BUILDER-2A: the org's social links, which an email's Social block reads. https only; "" clears one.
  if (b.socialLinks !== undefined) {
    const { cleanSocialLinks, SOCIAL_NETWORKS } = await import("../shared/emailMoreBlocks.js");
    const given = b.socialLinks && typeof b.socialLinks === "object" ? b.socialLinks : {};
    const clean = cleanSocialLinks(given);
    const bad = SOCIAL_NETWORKS.filter(n => String(given[n.key] || "").trim() && !clean[n.key]);
    if (bad.length) return res.status(400).json({ error: "bad_social_link", message: `Use a full link starting with https:// for ${bad.map(n => n.key === "website" ? "your website" : n.label).join(", ")}.` });
    updates.push("social_links = ?"); params.push(Object.keys(clean).length ? JSON.stringify(clean) : null);
  }
  // MONEY-4: the EIN is set in Settings, Tax Receipts (orgs.ein) only; einLine is no longer saved here.
  // BUILD-60 Part 2 — per-frequency, org-configurable amount ladders. A valid
  // ladder is 3–6 positive whole-dollar tiers; null/"" clears back to the
  // built-in default. Stored as a JSON array of ints.
  for (const [key, col, dflt] of [["onetimeAmounts", "onetime_amounts", GIVE_ONETIME_DEFAULT], ["monthlyAmounts", "monthly_amounts", GIVE_MONTHLY_DEFAULT]]) {
    if (b[key] === undefined) continue;
    if (b[key] === "" || b[key] == null) { updates.push(`${col} = NULL`); continue; }
    if (!Array.isArray(b[key])) return res.status(400).json({ error: "bad_ladder", message: `${key} must be an array of dollar amounts.` });
    const clean = b[key].map(n => Math.round(Number(n))).filter(n => Number.isFinite(n) && n >= 1 && n <= 1000000);
    if (clean.length < 3 || clean.length > 6 || clean.length !== b[key].length) return res.status(400).json({ error: "bad_ladder", message: `${key} must be 3–6 whole-dollar amounts between $1 and $1,000,000.` });
    updates.push(`${col} = ?`); params.push(JSON.stringify([...clean].sort((x, y) => x - y)));   // HONEST-2 item 5: ascending, always
    void dflt;
  }
  if (b.minRecurringCents !== undefined) {
    const c = Number(b.minRecurringCents);
    if (!Number.isInteger(c) || c < 100 || c > 1000000) return res.status(400).json({ error: "bad_min" });
    updates.push("min_recurring_cents = ?"); params.push(c);
  }
  // §5 contrast guard — the ONE normalizeAccent implementation (branding.js):
  // an illegible brand color is deepened along its own hue to WCAG AA, and the
  // admin is told why, rather than shipping an unreadable portal.
  for (const [key, col] of [["primaryColor", "primary_color"], ["accentColor", "accent_color"], ["buttonColor", "button_color"]]) {
    if (b[key] !== undefined) {
      if (b[key] === "" || b[key] == null) { updates.push(`${col} = NULL`); continue; }
      const norm = normalizeAccent(String(b[key]));
      if (!norm) return res.status(400).json({ error: "bad_color", message: `${key} is not a valid hex color.` });
      if (norm.adjusted) adjusted = true;
      updates.push(`${col} = ?`); params.push(norm.accent);
    }
  }
  // BUILD-48 — background tint rides the mirror-image guard: a too-dark tint
  // is LIGHTENED (text sits on it) rather than deepened, admin told either way.
  if (b.backgroundTint !== undefined) {
    if (b.backgroundTint === "" || b.backgroundTint == null) { updates.push("background_tint = NULL"); }
    else {
      const norm = normalizeTint(String(b.backgroundTint));
      if (!norm) return res.status(400).json({ error: "bad_color", message: "backgroundTint is not a valid hex color." });
      if (norm.adjusted) { adjusted = true; tintAdjusted = true; }
      updates.push("background_tint = ?"); params.push(norm.tint);
    }
  }
  // Type pairing + card style are ENUMS — a curated set, never free CSS or
  // font URLs (the whole point: Wix-like without a CSS-injection surface).
  for (const [key, col, allowed] of [["typePairing", "type_pairing", PORTAL_TYPE_PAIRINGS], ["cardStyle", "card_style", PORTAL_CARD_STYLES]]) {
    if (b[key] !== undefined) {
      if (b[key] === "" || b[key] == null) { updates.push(`${col} = NULL`); continue; }
      if (!allowed.includes(b[key])) return res.status(400).json({ error: `bad_${col}`, message: `${key} must be one of: ${allowed.join(", ")}.` });
      updates.push(`${col} = ?`); params.push(b[key]);
    }
  }
  // BUILD-51 — theme images are stored as ASSETS, never in the row. A data
  // URI upload is validated (type + size + dimensions), written through
  // assetStore, and the row keeps only the /portal-assets/<id> URL path; the
  // legacy *_data column is nulled. The client may echo back the stored URL
  // on an unrelated save — that's a no-op, not a re-upload. "" clears.
  // BUILD-59 — header focal point (normalized 0..1; the org sets it by clicking
  // the crop preview). Clamped; stored on the header pointer.
  for (const [key, col] of [["headerFocalX", "header_focal_x"], ["headerFocalY", "header_focal_y"]]) {
    if (b[key] === undefined) continue;
    const n = Number(b[key]);
    if (!Number.isFinite(n)) return res.status(400).json({ error: "bad_focal", message: "Focal point must be a number between 0 and 1." });
    updates.push(`${col} = ?`); params.push(Math.min(1, Math.max(0, n)));
  }
  // BUILD-61 — the non-destructive crop rectangle (normalized {x,y,w,h}).
  // null/"" clears it back to the focal fallback. Validated identically to the
  // read side (parseCrop) so a malformed rect can never be stored.
  if (b.headerCrop !== undefined) {
    if (b.headerCrop === "" || b.headerCrop == null) { updates.push("header_crop = NULL"); }
    else {
      const c = parseCrop(b.headerCrop);
      if (!c) return res.status(400).json({ error: "bad_crop", message: "Crop must be a rectangle {x,y,w,h} within the image." });
      updates.push("header_crop = ?"); params.push(JSON.stringify(c));
    }
  }
  const assetOps = []; // deferred until after the row UPDATE
  // BUILD-56 — the current pointers, read up front so every change appends a
  // pointer-history row (the from-half of recovery).
  const [curPtr] = await query(`SELECT logo_url, logo_data, header_image_url, header_image_data FROM portal_settings WHERE org_id = ?`, [req.user.orgId]);
  for (const [key, colBase, kind] of [["logoData", "logo", "logo"], ["headerImageData", "header_image", "header"]]) {
    const v = b[key];
    if (v === undefined) continue;
    // The pointer being replaced: the stored URL, or a legacy in-row base64
    // rescued into the store so the old bytes land in the retention window.
    let fromVal = curPtr?.[`${colBase}_url`] || null;
    if (typeof v === "string" && (v.startsWith("/portal-assets/") || ASSET_ID_RE.test(v.replace("/portal-assets/", "")))) {
      const path = v.startsWith("/portal-assets/") ? v : "/portal-assets/" + v;
      if (path === fromVal) continue; // echo of the stored URL — keep
      // EMAIL-1: Undo of a brand change puts the PREVIOUS logo back by its
      // path. Only an asset this org already owns, of this kind; the old bytes
      // sit in the retention window, so pointing at them again un-deletes them.
      const [own] = await query(`SELECT id FROM portal_assets WHERE id = ? AND org_id = ? AND kind = ?`, [path.replace("/portal-assets/", ""), req.user.orgId, kind]);
      if (!own) continue;
      await run(`UPDATE portal_assets SET deleted_at = NULL WHERE id = ?`, [own.id]);
      updates.push(`${colBase}_url = ?`); params.push(path);
      updates.push(`${colBase}_data = ?`); params.push(null);
      assetOps.push({ kind, keepId: own.id, entity: `portal_settings.${colBase}`, fromVal, toVal: path });
      continue;
    }
    if (!fromVal && curPtr?.[`${colBase}_data`]) fromVal = await rescueLegacyImageValue(req.user.orgId, kind, curPtr[`${colBase}_data`]);
    if (v == null || v === "") {
      updates.push(`${colBase}_data = ?`); params.push(null);
      updates.push(`${colBase}_url = ?`); params.push(null);
      assetOps.push({ kind, keepId: null, entity: `portal_settings.${colBase}`, fromVal, toVal: null });
      continue;
    }
    const uerr = uploadImageError(v);
    if (uerr) return res.status(400).json({ error: "bad_image", message: uerr });
    const m = v.match(/^data:([^;]+);base64,(.*)$/s);
    const contentType = m[1];
    let buffer;
    try { buffer = Buffer.from(m[2], "base64"); } catch { return res.status(400).json({ error: "bad_image" }); }
    const dims = checkThemeImageDimensions(kind, contentType, buffer);
    if (!dims.ok) return res.status(400).json({ error: "bad_image_dimensions", message: dims.message });
    const norm = await normalizeUploadImage(kind, contentType, buffer);
    if (norm.error) return res.status(400).json({ error: norm.error, message: norm.message });
    const asset = await putThemeAsset({ orgId: req.user.orgId, kind, buffer: norm.buffer, contentType: norm.contentType, width: norm.width ?? dims.width, height: norm.height ?? dims.height, isPublic: true });
    updates.push(`${colBase}_url = ?`); params.push(asset.path);
    updates.push(`${colBase}_data = ?`); params.push(null);
    assetOps.push({ kind, keepId: asset.id, entity: `portal_settings.${colBase}`, fromVal, toVal: asset.path });
  }
  if (updates.length) {
    updates.push("updated_at = NOW()");
    await run(`UPDATE portal_settings SET ${updates.join(", ")} WHERE org_id = ?`, [...params, req.user.orgId]);
  }
  // Prune stale assets only AFTER the row points at the replacement (a serve
  // of the old URL during the window is fine; a dangling row URL is not).
  // BUILD-56: prune = soft delete; the pointer change is history-logged.
  for (const op of assetOps) {
    await pruneThemeAssets(req.user.orgId, op.kind, op.keepId);
    await recordAssetPointerHistory(req.user.orgId, op.entity, req.user.orgId, op.fromVal, op.toVal, req.user);
  }
  const [ps] = await query(`SELECT * FROM portal_settings WHERE org_id = ?`, [req.user.orgId]);
  res.json({ ...ps, adjusted, ...(adjusted ? { message: tintAdjusted
    ? "Your colors were adjusted slightly so text stays readable (WCAG AA), light accents are deepened, dark backgrounds lightened."
    : "Your color was deepened slightly so text stays readable (WCAG AA)." } : {}) });
}));

// Impact Updates CRUD (§6.1) — same upload validation + org-scoping rules.
app.get("/impact-updates", requireAuth, wrap(async (req, res) => {
  res.json(await query(`SELECT * FROM impact_updates WHERE org_id = ? ORDER BY created_at DESC`, [req.user.orgId]));
}));

async function validImpactTargets(targets, orgId) {
  if (targets === undefined) return [];
  if (!Array.isArray(targets) || targets.length > 20) return null;
  const out = [];
  for (const t of targets) {
    if (!t || typeof t !== "object") return null;
    if (t.kind === "fund") {
      if (!(await orgOwns("fin_funds", t.id, orgId))) return null;
    } else if (t.kind === "campaign") {
      if (!(await orgOwns("campaigns", t.id, orgId))) return null;
    } else return null;
    out.push({ kind: t.kind, id: t.id });
  }
  return out;
}

app.post("/impact-updates", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const b = req.body || {};
  const title = String(b.title || "").trim().slice(0, 200);
  if (!title) return res.status(400).json({ error: "title_required" });
  const body = String(b.body || "").slice(0, 20000);
  const stored = await storeImpactPhotos(req.user.orgId, b.photos, b.photoCrops);
  if (stored.error) return res.status(400).json({ error: stored.error, message: stored.message });
  const photos = stored.photos, photoCrops = stored.crops;
  const targets = await validImpactTargets(b.targets, req.user.orgId);
  if (targets === null) return res.status(404).json({ error: "bad_targets", message: "Each target must be a fund or campaign in your organization." });
  const id = newId("imp");
  await run(
    `INSERT INTO impact_updates (id,org_id,title,body,photos,photo_crops,targets,org_wide,status,created_by)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [id, req.user.orgId, title, body, JSON.stringify(photos), JSON.stringify(photoCrops), JSON.stringify(targets),
     b.orgWide === true || targets.length === 0, b.status === "draft" ? "draft" : "published", req.user.userId]);
  await recordAssetPointerHistory(req.user.orgId, "impact_update.photos", id, null, photos.length ? photos : null, req.user);
  res.status(201).json((await query(`SELECT * FROM impact_updates WHERE id = ?`, [id]))[0]);
}));

// BUILD-56 — the history from-value for an impact photo list: stored paths
// pass through; a legacy in-row data URI is rescued into the store first so
// the bytes land in the retention window instead of vanishing with the row.
async function impactPhotosHistoryValue(orgId, photosList) {
  const out = [];
  for (const p of (Array.isArray(photosList) ? photosList : [])) {
    if (typeof p === "string" && p.startsWith("data:")) out.push(await rescueLegacyImageValue(orgId, "impact", p) || "legacy:unrecoverable");
    else out.push(p);
  }
  return out.length ? out : null;
}

app.put("/impact-updates/:id", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const [ex] = await query(`SELECT * FROM impact_updates WHERE id = ? AND org_id = ?`, [req.params.id, req.user.orgId]);
  if (!ex) return res.status(404).json({ error: "not_found" });
  const b = req.body || {};
  const title = b.title !== undefined ? String(b.title || "").trim().slice(0, 200) : ex.title;
  if (!title) return res.status(400).json({ error: "title_required" });
  const body = b.body !== undefined ? String(b.body || "").slice(0, 20000) : ex.body;
  let photos = ex.photos, photoCrops = Array.isArray(ex.photo_crops) ? ex.photo_crops : [];
  if (b.photos !== undefined) {
    const stored = await storeImpactPhotos(req.user.orgId, b.photos, b.photoCrops);
    if (stored.error) return res.status(400).json({ error: stored.error, message: stored.message });
    photos = stored.photos; photoCrops = stored.crops;
  }
  let targets = ex.targets;
  if (b.targets !== undefined) {
    targets = await validImpactTargets(b.targets, req.user.orgId);
    if (targets === null) return res.status(404).json({ error: "bad_targets" });
  }
  await run(
    `UPDATE impact_updates SET title=?, body=?, photos=?, photo_crops=?, targets=?, org_wide=?, status=?, updated_at=NOW()
     WHERE id=? AND org_id=?`,
    [title, body, JSON.stringify(photos), JSON.stringify(photoCrops), JSON.stringify(targets),
     b.orgWide !== undefined ? b.orgWide === true : ex.org_wide,
     b.status !== undefined ? (b.status === "draft" ? "draft" : "published") : ex.status,
     req.params.id, req.user.orgId]);
  // Removed/replaced photos leave no orphaned assets (cross-update refs kept).
  await pruneImpactAssets(req.user.orgId);
  if (b.photos !== undefined) {
    await recordAssetPointerHistory(req.user.orgId, "impact_update.photos", req.params.id,
      await impactPhotosHistoryValue(req.user.orgId, ex.photos), photos.length ? photos : null, req.user);
  }
  res.json((await query(`SELECT * FROM impact_updates WHERE id = ?`, [req.params.id]))[0]);
}));

// BUILD-54 §3 — the hub's engagement card: the portal's EXISTING quiet
// signals (portal_audit_log), aggregated org-side. No new tracking. `recent`
// includes only rows resolved to a real donor of THIS org (a bare
// link-request email from a stranger is never surfaced to staff).
app.get("/portal-engagement", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [countRows, recent] = await Promise.all([
    query(
      `SELECT action, COUNT(*)::int AS c FROM portal_audit_log
       WHERE org_id = ? AND created_at > NOW() - INTERVAL '30 days' GROUP BY action`, [orgId]),
    query(
      `SELECT pal.action, pal.created_at, d.name AS donor_name
       FROM portal_audit_log pal
       JOIN donors d ON d.id = pal.donor_id AND d.org_id = pal.org_id AND d.deleted_at IS NULL
       WHERE pal.org_id = ? AND pal.action IN
         ('session_created','dashboard_viewed','impact_view','receipt_downloaded',
          'recurring_cancel','recurring_pause','recurring_amount','recurring_resume')
       ORDER BY pal.created_at DESC LIMIT 12`, [orgId]),
  ]);
  res.json({
    counts: Object.fromEntries(countRows.map(r => [r.action, r.c])),
    recent: recent.map(r => ({ action: r.action, donorName: displayNameCase(r.donor_name), createdAt: r.created_at })),
  });
}));

app.delete("/impact-updates/:id", requireAuth, requireAdmin, wrap(async (req, res) => {
  const [ex] = await query(`SELECT photos FROM impact_updates WHERE id = ? AND org_id = ?`, [req.params.id, req.user.orgId]);
  const result = await run(`DELETE FROM impact_updates WHERE id = ? AND org_id = ?`, [req.params.id, req.user.orgId]);
  if (!result.changes) return res.status(404).json({ error: "not_found" });
  await pruneImpactAssets(req.user.orgId);
  await recordAssetPointerHistory(req.user.orgId, "impact_update.photos", req.params.id,
    await impactPhotosHistoryValue(req.user.orgId, ex?.photos), null, req.user);
  res.json({ ok: true });
}));

// Staff read of the portal audit trail (P-7 visibility).
app.get("/portal-audit", requireAuth, requireAdmin, wrap(async (req, res) => {
  res.json(await query(
    `SELECT * FROM portal_audit_log WHERE org_id = ? ORDER BY created_at DESC LIMIT 200`, [req.user.orgId]));
}));
}
// SPLIT-3 mountAll: the modules moved out of this file, mounted before what is
// still here, each handing back what the ones after it read (helpers first).
const MODULES = [
  "../server/give/helpers",
  "../server/give/public",
  "../server/give/p2p",
  "../server/give/sources",
  "../server/give/checkout",
  "../server/give/recurring",
  "../server/give/pages",
  "../server/give/portal",
  "../server/give/accounts",
];
function mountAll(ctx) {
  const shared = Object.assign({}, ctx, { parseVideoRef });
  for (const m of MODULES) Object.assign(shared, require(m).mount(shared));
  mount(shared);
}
// SPLIT-3 end

module.exports = { routers, mount: mountAll, parseVideoRef };
