// BUILD-51 — theme-asset storage: the base64 theme images (portal header,
// portal logo) move OUT of the portal_settings row and out of every payload.
// Payloads carry a stable, content-addressed URL PATH (/portal-assets/<id>)
// served by GET /portal-assets/:id with immutable cache headers; the BYTES
// live behind this module's driver seam:
//
//   • S3 driver — when the PORTAL_ASSETS_S3_* env is set (a Railway bucket:
//     S3-compatible endpoint + key/secret; objects are PRIVATE, the backend
//     route is the public URL). Hand-rolled SigV4 over fetch — no AWS SDK
//     dependency for three verbs on one bucket.
//   • DB driver — no env set (scratch stack, CI, a fresh deploy before the
//     bucket exists): bytes live in the portal_assets table. Same URLs, same
//     behavior, zero infra. With S3 configured, an S3 PUT that fails every
//     try refuses the upload with a 503 (FIX-58); it never lands here.
//
// Ids are content-addressed per org (sha256 over org+type+bytes → pa_<24hex>),
// so a re-upload of identical bytes is a no-op and any new bytes mint a NEW
// URL — immutable caching can never serve a stale image.
//
// Follows the stripeKeys.js/publicUrl.js convention: pure config resolution,
// testable without a server.
const crypto = require("crypto");
const Sentry = require("@sentry/node"); // no-op if the server never init'd it
const { query, run } = require("../../db");
const SEALED = require("../mail/sealedMail");
const { newId } = require("./newId");   // IDS-1: every new row id is prefix + 20 hex

function s3Config(env = process.env) {
  const endpoint = env.PORTAL_ASSETS_S3_ENDPOINT;
  if (!endpoint || !env.PORTAL_ASSETS_S3_KEY || !env.PORTAL_ASSETS_S3_SECRET || !env.PORTAL_ASSETS_S3_BUCKET) return null;
  return {
    endpoint: endpoint.replace(/\/+$/, ""),
    key: env.PORTAL_ASSETS_S3_KEY,
    secret: env.PORTAL_ASSETS_S3_SECRET,
    bucket: env.PORTAL_ASSETS_S3_BUCKET,
    region: env.PORTAL_ASSETS_S3_REGION || "auto",
    // Railway buckets report urlStyle "virtual-host" (bucket in the
    // hostname); path style is the fallback for stores that prefer it.
    urlStyle: env.PORTAL_ASSETS_S3_URL_STYLE || "virtual-host",
  };
}

const sha256hex = (x) => crypto.createHash("sha256").update(x).digest("hex");
const hmac = (key, x) => crypto.createHmac("sha256", key).update(x).digest();

// Minimal AWS Signature V4 for S3 path-style requests (PUT/GET/DELETE object).
function signedS3Request(cfg, method, objectKey, body) {
  const url = cfg.urlStyle === "virtual-host"
    ? new URL(`${cfg.endpoint.replace("://", `://${cfg.bucket}.`)}/${objectKey}`)
    : new URL(`${cfg.endpoint}/${cfg.bucket}/${objectKey}`);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256hex(body || "");
  const headers = {
    host: url.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };
  const signedHeaderNames = Object.keys(headers).sort();
  const canonicalHeaders = signedHeaderNames.map(h => `${h}:${headers[h]}\n`).join("");
  const canonicalRequest = [
    method, url.pathname, "", canonicalHeaders, signedHeaderNames.join(";"), payloadHash,
  ].join("\n");
  const scope = `${dateStamp}/${cfg.region}/s3/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256hex(canonicalRequest)].join("\n");
  const kSigning = hmac(hmac(hmac(hmac("AWS4" + cfg.secret, dateStamp), cfg.region), "s3"), "aws4_request");
  const signature = crypto.createHmac("sha256", kSigning).update(stringToSign).digest("hex");
  const authorization = `AWS4-HMAC-SHA256 Credential=${cfg.key}/${scope}, SignedHeaders=${signedHeaderNames.join(";")}, Signature=${signature}`;
  return { url: url.toString(), headers: { ...headers, Authorization: authorization } };
}

async function s3Put(cfg, objectKey, buffer, contentType) {
  // Content-Type deliberately unsigned (kept out of SignedHeaders) — the
  // stored content type of record lives in the portal_assets row.
  const { url, headers } = signedS3Request(cfg, "PUT", objectKey, buffer);
  const r = await fetch(url, { method: "PUT", headers: { ...headers, "content-type": contentType }, body: buffer });
  if (!r.ok) throw new Error(`s3 put ${r.status}: ${(await r.text()).slice(0, 300)}`);
}
// FIX-51 · A PUT IS TRIED THREE TIMES. One failed S3 put used to send the
// upload to Postgres for good (s3_fallback), which held /health guardsOk false
// on prod: a single reset connection or a 5xx from the bucket was enough. A
// bucket that answers on the second or third try now keeps the bytes. Only
// a put that fails every time falls back, and the sweep below moves it later.
const S3_PUT_TRIES = 3;
const S3_RETRY_MS = 250;
async function s3PutWithRetry(cfg, objectKey, buffer, contentType, { tries = S3_PUT_TRIES, waitMs = S3_RETRY_MS } = {}) {
  let last = null;
  for (let i = 0; i < tries; i++) {
    try { await s3Put(cfg, objectKey, buffer, contentType); return; }
    catch (e) {
      last = e;
      console.warn(`[assetStore] S3 put try ${i + 1} of ${tries} failed: ${e.message}`);
      if (i < tries - 1) await new Promise(r => setTimeout(r, waitMs * (i + 1)));
    }
  }
  throw last;
}
async function s3Get(cfg, objectKey) {
  const { url, headers } = signedS3Request(cfg, "GET", objectKey, "");
  const r = await fetch(url, { headers });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`s3 get ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}
async function s3Delete(cfg, objectKey) {
  const { url, headers } = signedS3Request(cfg, "DELETE", objectKey, "");
  const r = await fetch(url, { method: "DELETE", headers });
  if (!r.ok && r.status !== 404) throw new Error(`s3 delete ${r.status}`);
}

const ASSET_ID_RE = /^pa_[a-f0-9]{24}$/;
// BUILD-56 — the id is salted by KIND too. Pre-BUILD-56 ids weren't, so
// byte-identical uploads across kinds (one SVG as both logo and impact photo)
// shared a single row whose `kind` was whichever came first — and the per-kind
// prune could then 404 the OTHER kind's live pointer, or (post-retention)
// resurrect a row outside its pruner's scope. Kind-salting removes sharing
// for new writes; the global live-reference guard in pruneUnreferencedAssets
// protects legacy shared rows. Existing stored ids keep serving unchanged (a
// re-upload of the same bytes mints a kind-salted id and the old row retires
// into the retention window).
function assetIdFor(orgId, kind, contentType, buffer) {
  return "pa_" + sha256hex(orgId + "|" + kind + "|" + contentType + "|").slice(0, 8) + sha256hex(buffer).slice(0, 16);
}
const assetPath = (id) => `/portal-assets/${id}`;

// FIX-58: an upload S3 would not take. The error handler answers it with a 503
// and this sentence; nothing was stored.
class AssetStoreUnavailable extends Error {
  constructor() {
    super("The file could not be saved just now. Nothing was stored; please try again in a minute.");
    this.name = "AssetStoreUnavailable"; this.code = "asset_store_unavailable"; this.status = 503;
  }
}

// Store a validated theme image; returns { id, path }. Content-addressed:
// identical bytes for the same org+type return the existing asset untouched.
// FIX-20 Part 0: `isPublic` is passed ONLY where an admin places the asset on
// a public page (the logo, a campaign hero, an event photo, a recruitment page
// image). Everything else is private: a waiver, an application upload, a
// conversation attachment, a grant document, a cheque, a face, a video.
// SECURE-3: `seal` is passed for an attachment a mailbox read kept (a grant
// document, a pledge form): the bytes are sealed (server/mail/sealedMail.js)
// before they reach Postgres or the bucket, under an id of their own so they
// never share a row with an unsealed upload of the same file.
async function putThemeAsset({ orgId, kind, buffer, contentType, width, height, isPublic = false, seal = false }) {
  const id = assetIdFor(orgId, seal ? kind + ":sealed" : kind, contentType, buffer);
  const existing = await query(`SELECT id, deleted_at, is_public FROM portal_assets WHERE id = ?`, [id]);
  if (existing.length) {
    if (isPublic && !existing[0].is_public) await run(`UPDATE portal_assets SET is_public = TRUE WHERE id = ?`, [id]);
    // BUILD-56 — re-uploading bytes that are sitting in the retention window
    // RESURRECTS the soft-deleted object (content addressing makes this free).
    if (existing[0].deleted_at != null) {
      await run(`UPDATE portal_assets SET deleted_at = NULL WHERE id = ?`, [id]);
      refreshRetentionCounts().catch(() => {});
    }
    return { id, path: assetPath(id) };
  }
  const cfg = s3Config();
  let storage = "db", s3Key = null, data = null, sealedHeader = null, sealedKeyId = null, stored = buffer;
  if (seal) {   // throws MailKeyMissing with no key: nothing is stored, never the plain bytes
    const s = SEALED.sealBytes(buffer, { aad: SEALED.assetAad(orgId, id) });
    stored = s.ct; sealedHeader = s.header; sealedKeyId = s.keyId;
  }
  if (cfg) {
    // FIX-58 · WITH S3 CONFIGURED, EVERY UPLOAD GOES TO S3 OR FAILS. A put
    // that failed every try used to be written to Postgres (s3_fallback), and
    // those rows held /health guardsOk false (themeAssets.dbFallbackRows) until
    // something moved them. Now the upload fails, loudly: a CRITICAL log, a
    // Sentry event, the since-boot counter on /health, and a 503 the person
    // uploading sees ("try again"). Nothing is written, so there is nothing to
    // move later. Postgres storage is only for a stack with no bucket at all.
    s3Key = `${orgId}/${kind}/${id}`;
    try {
      await s3PutWithRetry(cfg, s3Key, stored, contentType);
    } catch (e) {
      console.error("[assetStore] CRITICAL: S3 put failed every try; the upload is refused:", e.message);
      s3PutFailedSinceBoot++;
      try { Sentry.captureException(e, { tags: { area: "assetStore" }, extra: { orgId, kind, note: "S3 put failed; upload refused" } }); } catch { /* Sentry not init'd */ }
      throw new AssetStoreUnavailable();
    }
    storage = "s3";
  }
  if (storage === "db") data = stored.toString("base64");
  await run(
    `INSERT INTO portal_assets (id, org_id, kind, content_type, bytes, width, height, storage, s3_key, data, is_public, s3_fallback, sealed_header, sealed_key_id)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,FALSE,?,?) ON CONFLICT (id) DO NOTHING`,
    [id, orgId, kind, contentType, buffer.length, width || null, height || null, storage, s3Key, data, isPublic === true, sealedHeader, sealedKeyId]);
  return { id, path: assetPath(id) };
}

// `mustRead` (FIX-241): a file that is there and can't be fetched now is an error, and not the same answer as one that is gone.
async function getThemeAsset(id, { mustRead = false } = {}) {
  if (!ASSET_ID_RE.test(String(id || ""))) return null;
  // BUILD-56 — a soft-deleted object 404s like a destroyed one: a removed
  // image must disappear from the public URL; restore is the only way back.
  const [row] = await query(`SELECT * FROM portal_assets WHERE id = ? AND deleted_at IS NULL`, [id]);
  if (!row) return null;
  let buffer = null;
  if (row.storage === "s3") {
    const cfg = s3Config();
    if (cfg) {
      try { buffer = await s3Get(cfg, row.s3_key); } catch (e) { console.error("[assetStore] S3 get failed:", e.message); if (mustRead && !row.data) throw new AssetStoreUnavailable(); }
    } else if (mustRead && !row.data) throw new AssetStoreUnavailable();
    if (!buffer && row.data) buffer = Buffer.from(row.data, "base64");
    if (!buffer) return null;
  } else {
    buffer = Buffer.from(row.data || "", "base64");
  }
  // SECURE-3: a sealed attachment opens here, the one reader every door uses
  // after its own check. A wrong or missing key throws: never the ciphertext.
  if (row.sealed_header) {
    try { buffer = SEALED.openBytes(row.sealed_header, buffer, { aad: SEALED.assetAad(row.org_id, row.id) }); }
    catch (e) { console.error(`[assetStore] CRITICAL: sealed asset ${row.id} did not open (${e.code || e.name})`); throw e; }
  }
  return { id: row.id, orgId: row.org_id, isPublic: row.is_public === true, contentType: row.content_type, buffer };
}

// FIX-20 Part 0: who may read an asset, without touching its bytes. The
// door checks this first, so a probe for a private id costs one row read.
async function getAssetMeta(id) {
  if (!ASSET_ID_RE.test(String(id || ""))) return null;
  const [row] = await query(`SELECT id, org_id, kind, is_public FROM portal_assets WHERE id = ? AND deleted_at IS NULL`, [id]);
  return row ? { id: row.id, orgId: row.org_id, kind: row.kind, isPublic: row.is_public === true } : null;
}

// BUILD-56 — the retention window. Rationale (decided, don't re-litigate):
// the realistic failure is a mis-click or a bad run noticed days-to-weeks
// later; the storage cost of a few hundred images for 90 days is pennies
// against a permanent, unrecoverable loss of a customer's logo.
const ASSET_RETENTION_DAYS = 90;

// Soft-delete every stored asset of one kind for an org except the ids in
// keep — called on replace/clear (theme: keep ≤1) and after impact/campaign/
// widget writes (keep = every id still referenced). BUILD-56: this MARKS
// deleted_at and KEEPS the bytes (DB row and S3 object). Nothing here
// destroys anything — destruction happens only in the seam below, and only
// past ASSET_RETENTION_DAYS.
async function pruneUnreferencedAssets(orgId, kind, keepIds) {
  // Legacy (pre-kind-salt) rows can be SHARED across kinds; a row ANY live
  // pointer still references is never pruned, whatever its recorded kind.
  const liveRefs = await collectLiveAssetRefs(orgId);
  const keep = [...new Set([...(keepIds || []), ...liveRefs])];
  const r = await run(
    `UPDATE portal_assets SET deleted_at = NOW()
     WHERE org_id = ? AND kind = ? AND deleted_at IS NULL AND NOT (id = ANY(?))`,
    [orgId, kind, keep]);
  if (r.changes) refreshRetentionCounts().catch(() => {});
  return r.changes || 0;
}
const pruneThemeAssets = (orgId, kind, keepId) => pruneUnreferencedAssets(orgId, kind, keepId ? [keepId] : []);

// Every id currently referenced by a LIVE pointer, across every pointer
// table an asset kind is stored into (portal_settings logo/header ·
// impact_updates photos · campaigns hero · portal_pages draft+published
// widget images · donors photo_asset_id · gifts cheque_asset_id ·
// interaction_attachments asset_id). The purge guard reads this — an asset on this list is
// never destroyed no matter how old its deleted_at is. Kept in ONE place on
// purpose; the asset-retention battery pins that all four tables are here.
async function collectLiveAssetRefs(orgId) {
  const refs = new Set();
  const add = (v) => { const m = /^\/portal-assets\/(pa_[a-f0-9]{24})$/.exec(String(v || "")); if (m) refs.add(m[1]); };
  const w = orgId ? ` WHERE org_id = ?` : ``;
  const p = orgId ? [orgId] : [];
  for (const r of await query(`SELECT logo_url, header_image_url FROM portal_settings${w}`, p)) { add(r.logo_url); add(r.header_image_url); }
  // BUILD-94 Part 1 — donor photos are the first pointer in the product that
  // stores a BARE asset id rather than a /portal-assets/ path (they are served
  // through the signed /person-photos front door instead). If they were not
  // on this list the 90-day purge would destroy the face on a live profile,
  // which is exactly the class of loss this guard exists to make impossible.
  for (const r of await query(`SELECT photo_asset_id FROM donors${w}`, p)) {
    if (ASSET_ID_RE.test(String(r.photo_asset_id || ""))) refs.add(r.photo_asset_id);
  }
  // BUILD-95 — a photographed cheque is EVIDENCE. If it were not on this list
  // the retention sweep would destroy the only record of what a donor actually
  // wrote, which is the opposite of why it was photographed.
  for (const r of await query(`SELECT cheque_asset_id FROM gifts${w}`, p)) {
    if (ASSET_ID_RE.test(String(r.cheque_asset_id || ""))) refs.add(r.cheque_asset_id);
  }
  // CAPTURE-1: a card's check photo or letter, and a batch's deposit slip,
  // waiting in To confirm (once confirmed the gift's cheque_asset_id holds it too).
  for (const r of await query(`SELECT asset_id FROM capture_items${w}`, p)) {
    if (ASSET_ID_RE.test(String(r.asset_id || ""))) refs.add(r.asset_id);
  }
  for (const r of await query(`SELECT slip_asset_id FROM capture_batches${w}`, p)) {
    if (ASSET_ID_RE.test(String(r.slip_asset_id || ""))) refs.add(r.slip_asset_id);
  }
  // BUILD-100 (grants) Part 3 — a signed grant agreement and every report
  // submitted are the EVIDENCE a funder audit asks for, and they are the most
  // consequential files this product holds: an org that cannot produce the
  // agreement it signed has a problem no screen can fix. Same rule as the
  // cheque photo above, higher stakes — without this line the 90-day sweep
  // would destroy them.
  for (const r of await query(`SELECT asset_id FROM grant_documents${w}`, p)) {
    if (ASSET_ID_RE.test(String(r.asset_id || ""))) refs.add(r.asset_id);
  }
  // SHEETS-1: the original file behind a stored board report or a grant
  // tracker brought in. Kept while the row exists (a removed one can be put
  // back), because the file is the record of what the board was shown.
  for (const r of await query(`SELECT asset_id FROM stored_sheets${w}`, p).catch(() => [])) {
    if (ASSET_ID_RE.test(String(r.asset_id || ""))) refs.add(r.asset_id);
  }
  // PARITY-1 Part B — a file attached to a conversation or a note. A live
  // attachment row keeps its bytes; a soft-deleted one lets them age out.
  for (const r of await query(`SELECT asset_id FROM interaction_attachments WHERE deleted_at IS NULL${orgId ? " AND org_id = ?" : ""}`, p)) {
    if (ASSET_ID_RE.test(String(r.asset_id || ""))) refs.add(r.asset_id);
  }
  // PARITY-1 Part F: a video thank-you is a donor's own message from this
  // office, linked from an email they may open months later. Same rule as the
  // grant documents above: a live pointer is never purged.
  for (const r of await query(`SELECT asset_id FROM video_thanks${w}`, p)) {
    if (ASSET_ID_RE.test(String(r.asset_id || ""))) refs.add(r.asset_id);
  }
  // PARITY-2 Part 4: an auction item's photos are on a public page and in a
  // winner's pay page; a live item keeps them.
  for (const r of await query(`SELECT photos FROM auction_items${w}`, p)) {
    // FIX-41: a photo is { url, alt, fx, fy } now; an older row holds a bare path.
    for (const ph of (Array.isArray(r.photos) ? r.photos : [])) add(ph && typeof ph === "object" ? ph.url : ph);
  }
  // FIX-41: the small picture on a ticket type, sponsorship level, membership
  // level or volunteer role, and the membership page's cover.
  for (const t of ["event_levels", "membership_levels", "volunteer_slot_roles"]) {
    for (const r of await query(`SELECT picture FROM ${t}${w}`, p).catch(() => [])) add(r.picture && r.picture.url);
  }
  for (const r of await query(`SELECT membership_cover FROM portal_settings${w}`, p).catch(() => [])) add(r.membership_cover && r.membership_cover.url);
  for (const r of await query(`SELECT image_url FROM peer_fundraisers${w}`, p).catch(() => [])) add(r.image_url);
  for (const r of await query(`SELECT photos FROM impact_updates${w}`, p)) {
    for (const ph of (Array.isArray(r.photos) ? r.photos : [])) add(ph);
  }
  for (const r of await query(`SELECT hero_image_url FROM campaigns${w}`, p)) add(r.hero_image_url);
  // PARITY-2 Part 3: an event's hero and every photograph in its gallery.
  // The gallery is the record of a night that will not happen again: a live
  // pointer here is never purged, whatever kind the asset was stored under.
  for (const r of await query(`SELECT hero_image_url, gallery FROM events${w}`, p)) {
    add(r.hero_image_url);
    for (const ph of (Array.isArray(r.gallery) ? r.gallery : [])) add(ph && ph.path);
  }
  // EMAIL-1: a giving page's widgets are the same blocks as the portal's, and
  // an email template's blocks are the same widgets again, where a photo may
  // sit as { src, alt } (two photos) or in `photo` (the signature).
  const pageRows = [
    ...await query(`SELECT draft, published FROM portal_pages${w}`, p),
    ...await query(`SELECT draft, published FROM giving_pages${w}`, p),
    ...(await query(`SELECT blocks FROM email_templates${w}`, p)).map(r => ({ draft: r.blocks, published: null })),
  ];
  // GIVE-EDIT-1: a giving page's own photo, its drafted photo, and every kept
  // version of a page (a version that can be restored keeps its photos).
  // FIX-68: and the photos its look draws (the portrait, the tiles, the quote), live and drafted.
  const lookPhotos = d => { for (const ph of (d && Array.isArray(d.photos) ? d.photos : [])) add(ph && ph.url); };
  for (const r of await query(`SELECT image_url, draft_settings->>'imageUrl' AS draft_image, design, draft_settings->'design' AS draft_design FROM giving_pages${w}`, p)) {
    add(r.image_url); add(r.draft_image); lookPhotos(r.design); lookPhotos(r.draft_design);
  }
  for (const r of await query(`SELECT snapshot FROM giving_page_versions${w}`, p).catch(() => [])) {
    const snap = typeof r.snapshot === "string" ? JSON.parse(r.snapshot) : (r.snapshot || {});
    add(snap.settings && snap.settings.imageUrl); lookPhotos(snap.settings && snap.settings.design);
    pageRows.push({ draft: Array.isArray(snap.widgets) ? snap.widgets : [], published: null });
  }
  for (const r of pageRows) {
    for (const list of [r.draft, r.published]) {
      for (const wd of (Array.isArray(list) ? list : [])) {
        if (!wd || typeof wd !== "object") continue;
        add(wd.image); add(wd.photo);
        for (const u of (Array.isArray(wd.images) ? wd.images : [])) add(u && typeof u === "object" ? u.src : u);
        for (const m of (Array.isArray(wd.members) ? wd.members : [])) add(m && m.photo);
      }
    }
  }
  // EMAIL-1: the media library. Kept while the row exists, removed or not,
  // because a removed item can be put back and its photo may already be in
  // an email somebody opens next month.
  // PHOTO-1: and every size of it Home draws (media_items.home_cuts), kept as long as the photo is.
  for (const r of await query(`SELECT asset_id, thumb_asset_id, home_cuts FROM media_items${w}`, p)) {
    if (ASSET_ID_RE.test(String(r.asset_id || ""))) refs.add(r.asset_id);
    if (ASSET_ID_RE.test(String(r.thumb_asset_id || ""))) refs.add(r.thumb_asset_id);
    for (const id of Object.values((r.home_cuts && r.home_cuts.cuts) || {})) if (ASSET_ID_RE.test(String(id || ""))) refs.add(id);
  }
  return refs;
}

// ── DESTRUCTION SEAM ────────────────────────────────────────────────────────
// destroyAsset() is the ONLY code path, anywhere in the product, that removes
// asset BYTES (the DB row and the S3 object). Everything else soft-deletes
// through pruneUnreferencedAssets above. The asset-retention battery fails
// the build on any destruction primitive outside this block.
async function destroyAsset(row) {
  const cfg = s3Config();
  if (row.storage === "s3" && cfg && row.s3_key) {
    await s3Delete(cfg, row.s3_key); // throws → row survives, retried next sweep
  }
  await run(`DELETE FROM portal_assets WHERE id = ?`, [row.id]);
}
// ── END DESTRUCTION SEAM ────────────────────────────────────────────────────

// BUILD-56 Part 4 — the purge sweep: destroys objects soft-deleted longer
// than ASSET_RETENTION_DAYS ago. Guards, in order:
//   • an object still referenced by a live pointer is NEVER destroyed — it is
//     restored (self-heal: a referenced-but-soft-deleted object was serving
//     404s to a live pointer, which is itself a bug) and logged CRITICAL;
//   • every destruction writes an asset_purge_log row;
//   • an S3 delete failure keeps the DB row so the next sweep retries.
async function purgeExpiredAssets({ orgId = null } = {}) {
  const rows = await query(
    `SELECT id, org_id, kind, bytes, storage, s3_key, deleted_at FROM portal_assets
     WHERE deleted_at IS NOT NULL AND deleted_at < NOW() - INTERVAL '${ASSET_RETENTION_DAYS} days'
     ${orgId ? "AND org_id = ?" : ""}`,
    orgId ? [orgId] : []);
  let purged = 0, restoredReferenced = 0, failed = 0;
  if (rows.length) {
    const refs = await collectLiveAssetRefs(orgId);
    for (const r of rows) {
      if (refs.has(r.id)) {
        console.error(`[assetStore] CRITICAL: soft-deleted asset ${r.id} is still referenced by a live pointer — restoring it, never purging`);
        await run(`UPDATE portal_assets SET deleted_at = NULL WHERE id = ?`, [r.id]);
        restoredReferenced++;
        continue;
      }
      try {
        await destroyAsset(r);
        await run(
          `INSERT INTO asset_purge_log (id, asset_id, org_id, kind, bytes, storage, soft_deleted_at) VALUES (?,?,?,?,?,?,?)`,
          [newId("apl"), r.id, r.org_id, r.kind, r.bytes, r.storage, r.deleted_at]);
        purged++;
      } catch (e) {
        failed++;
        console.error(`[assetStore] purge of ${r.id} failed (row kept; retried next sweep):`, e.message);
      }
    }
    console.log(`[assetStore] purge: ${purged} destroyed past ${ASSET_RETENTION_DAYS}d retention, ${restoredReferenced} referenced→restored, ${failed} failed`);
  }
  await refreshRetentionCounts().catch(() => {});
  return { purged, restoredReferenced, failed };
}

// BUILD-51b — fallback visibility for /health. dbFallbackRows counts assets
// that landed in Postgres because an S3 put FAILED (s3_fallback, set only by
// the catch above); null when S3 isn't configured (DB storage is then by
// design, not a fault). INT-PROD-1: it used to count every storage='db' row,
// and the demo seed writes 28 of those on purpose, so every prod re-seed held
// guardsOk false with no failed put anywhere.
// Cached so /health stays synchronous; refreshed on boot + the 5-min tick +
// bumped live by the fallback path above.
let dbFallbackSinceBoot = 0;   // FIX-58: stays 0; nothing falls back any more
let s3PutFailedSinceBoot = 0;  // FIX-58: uploads refused because S3 failed every try
let dbFallbackRows = null;
async function refreshAssetFallbackCount() {
  if (!s3Config()) { dbFallbackRows = null; return null; }
  // BUILD-56 — soft-deleted rows sit in Postgres BY DESIGN (the retention
  // window), not as failed S3 puts; they must not trip the fallback alarm.
  // BUILD-92 A1 — same fresh-database rule as refreshRetentionCounts below.
  let r;
  try {
    [r] = await query(`SELECT COUNT(*)::int AS n FROM portal_assets WHERE storage = 'db' AND s3_fallback AND deleted_at IS NULL`);
  } catch (e) {
    if (e && e.code === "42P01") { dbFallbackRows = null; return null; }
    throw e;
  }
  dbFallbackRows = r ? r.n : 0;
  return dbFallbackRows;
}
// BUILD-56 — /health surfaces how many retained objects are restorable
// (there is something to restore ⇒ someone can notice a bad overwrite).
// Cached like dbFallbackRows; bumped inline by prune/restore/purge.
let softDeletedRows = null;
async function refreshRetentionCounts() {
  // BUILD-92 A1 — on a GENUINELY FRESH database this runs at module load,
  // before initSchema has created portal_assets, and printed a full 42P01
  // stack on the first boot of every new database. The honest answer while
  // the table does not exist yet is "not known" (null), which is exactly what
  // this counter already means before its first successful read — not an
  // error. Any OTHER failure still throws to the caller's own handler.
  let r;
  try {
    [r] = await query(`SELECT COUNT(*)::int AS n FROM portal_assets WHERE deleted_at IS NOT NULL`);
  } catch (e) {
    if (e && e.code === "42P01") { softDeletedRows = null; return null; }
    throw e;
  }
  softDeletedRows = r ? r.n : 0;
  return softDeletedRows;
}
// FIX-51 · THE ROWS A FAILED PUT LEFT IN POSTGRES GO TO S3. Each asset that
// fell back (s3_fallback, not deleted) is put to the bucket at the key a
// first-time put would have used, read back, and only when the bytes read back
// are the same is the row switched to S3 and its Postgres copy cleared. The
// id and URL never change, so no page, email or pointer moves. A row whose
// put still fails stays exactly as it is and is tried on the next pass.
// ORG-1: run by scripts/ops/move-theme-assets-to-s3.js only. Since FIX-58 an upload
// goes to S3 or fails, so no new row falls back and the half-hour job is gone. The
// script says which orgs to leave out. Returns counts by kind and the oldest and
// newest day moved, never a name or an id.
async function moveFallbackAssetsToS3({ limit = 50, skipOrgs = [] } = {}) {
  const cfg = s3Config();
  if (!cfg) return { configured: false, moved: 0, failed: 0, byKind: {}, orgs: [] };
  let rows;
  try {
    rows = await query(
      `SELECT id, org_id, kind, content_type, data, created_at FROM portal_assets
        WHERE storage = 'db' AND s3_fallback AND deleted_at IS NULL AND NOT (org_id = ANY(?))
        ORDER BY created_at LIMIT ?`, [skipOrgs, limit]);
  } catch (e) {
    if (e && e.code === "42P01") return { configured: true, moved: 0, failed: 0, byKind: {}, orgs: [] };
    throw e;
  }
  const out = { configured: true, moved: 0, failed: 0, byKind: {}, orgs: [], oldest: null, newest: null };
  const orgs = new Set();
  for (const r of rows) {
    const buffer = Buffer.from(r.data || "", "base64");
    if (!buffer.length) { out.failed++; continue; }
    const key = `${r.org_id}/${r.kind}/${r.id}`;
    try {
      await s3PutWithRetry(cfg, key, buffer, r.content_type);
      const back = await s3Get(cfg, key);
      if (!back || !back.equals(buffer)) throw new Error("the bytes read back from S3 are not the bytes stored");
      const done = await run(
        `UPDATE portal_assets SET storage = 's3', s3_key = ?, data = NULL, s3_fallback = FALSE
          WHERE id = ? AND storage = 'db' AND s3_fallback`, [key, r.id]);
      if (done && done.changes === 0) continue;
      out.moved++;
      out.byKind[r.kind] = (out.byKind[r.kind] || 0) + 1;
      orgs.add(r.org_id);
      const day = new Date(r.created_at).toISOString().slice(0, 10);
      if (!out.oldest || day < out.oldest) out.oldest = day;
      if (!out.newest || day > out.newest) out.newest = day;
    } catch (e) {
      out.failed++;
      console.error(`[assetStore] moving a fallback asset to S3 failed (kind=${r.kind}): ${e.message}`);
    }
  }
  out.orgs = [...orgs];
  if (out.moved || out.failed) {
    console.log(`[assetStore] fallback assets moved to S3: ${out.moved} (${Object.entries(out.byKind).map(([k, n]) => `${k} ${n}`).join(", ") || "none"}), `
      + `uploaded ${out.oldest || "-"} to ${out.newest || "-"}, orgs ${out.orgs.join(", ") || "none"}; still in Postgres after a failed try: ${out.failed}`);
    await refreshAssetFallbackCount().catch(() => {});
  }
  return out;
}

// SECURE-3 · the backfill (scripts/ops/seal-synced-mail.js). Seals one stored
// file in place: same id, same URL. In Postgres it is one UPDATE; in S3 the
// sealed bytes go to a new key, are read back and compared, and only then does
// the row switch to them (the old object is deleted after), so a reader never
// meets ciphertext without its header. Returns "sealed", "already" or "missing".
async function sealAssetInPlace(id) {
  const [row] = await query(`SELECT id, org_id, kind, content_type, storage, s3_key, data, sealed_header FROM portal_assets WHERE id = ?`, [id]);
  if (!row) return "missing";
  if (row.sealed_header) return "already";
  const cfg = row.storage === "s3" ? s3Config() : null;
  if (row.storage === "s3" && !cfg) throw new Error("a file is in S3 and PORTAL_ASSETS_S3_* is not set here");
  const buffer = cfg ? await s3Get(cfg, row.s3_key) : Buffer.from(row.data || "", "base64");
  if (!buffer || !buffer.length) return "missing";
  const s = SEALED.sealBytes(buffer, { aad: SEALED.assetAad(row.org_id, row.id) });
  if (!cfg) {
    const r = await run(`UPDATE portal_assets SET data = ?, sealed_header = ?, sealed_key_id = ? WHERE id = ? AND sealed_header IS NULL`,
      [s.ct.toString("base64"), s.header, s.keyId, row.id]);
    return r && r.changes === 0 ? "already" : "sealed";
  }
  const key = `${row.s3_key}.sealed`;
  await s3PutWithRetry(cfg, key, s.ct, row.content_type);
  const back = await s3Get(cfg, key);
  if (!back || !back.equals(s.ct)) throw new Error("the sealed bytes read back from S3 are not the bytes written");
  const r = await run(`UPDATE portal_assets SET s3_key = ?, sealed_header = ?, sealed_key_id = ? WHERE id = ? AND sealed_header IS NULL`,
    [key, s.header, s.keyId, row.id]);
  if (r && r.changes === 0) return "already";
  await s3Delete(cfg, row.s3_key).catch(e => console.error("[assetStore] the unsealed S3 object was not deleted:", e.message));
  return "sealed";
}
// Rotation: the same bytes under the current mail key (only the data key is rewrapped).
async function rewrapAsset(id) {
  const [row] = await query(`SELECT id, org_id, sealed_header FROM portal_assets WHERE id = ? AND sealed_header IS NOT NULL`, [id]);
  if (!row) return "missing";
  const s = SEALED.rewrap(row.sealed_header, { aad: SEALED.assetAad(row.org_id, row.id) });
  if (SEALED.keyIdOf(row.sealed_header) === s.keyId) return "already";
  await run(`UPDATE portal_assets SET sealed_header = ?, sealed_key_id = ? WHERE id = ? AND sealed_header = ?`, [s.sealed, s.keyId, row.id, row.sealed_header]);
  return "rewrapped";
}

function assetHealth() {
  return { s3: !!s3Config(), dbFallbackRows, dbFallbackSinceBoot, s3PutFailedSinceBoot, softDeleted: softDeletedRows };
}

// SECURE-1 · the headers every stored file is served with: an image is only
// ever an image. Opened on its own, nothing in it runs (sandbox) or loads.
const ASSET_CSP = "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox";

module.exports = {
  ASSET_CSP,
  s3Config, putThemeAsset, getThemeAsset, getAssetMeta, pruneThemeAssets, pruneUnreferencedAssets,
  refreshAssetFallbackCount, refreshRetentionCounts, assetHealth, moveFallbackAssetsToS3,
  collectLiveAssetRefs, purgeExpiredAssets, ASSET_RETENTION_DAYS,
  assetIdFor, assetPath, ASSET_ID_RE, AssetStoreUnavailable, sealAssetInPlace, rewrapAsset,
};
