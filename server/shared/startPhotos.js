// server/shared/startPhotos.js · FIX-68. EVERY PHOTO SLOT STARTS WITH A REAL PHOTO, AND THE SAME ONE SHOWS EVERYWHERE.
//
// Two things every public page and email share:
//   pickStartPhotos   the photos a NEW page or email starts with, in order: the org's
//                     own photo library first, then Steward's bundled photos from the
//                     org's mission group (routes/stockPhotos.js), marked `stock` until
//                     she replaces them. So an org with an empty library still never
//                     sees an empty slot.
//   pageThumb         the one photo a page is known by on a list or a card: its cover,
//                     else its photo block's, else the first of its look's photos. A
//                     draft that has never been live is known by its draft.
//
// Until FIX-68 a look, a thumbnail and a card each dropped a stock photo ("never a
// stranger's face"), while the editor's panel still showed it as chosen: the panel
// said one thing and the canvas, Preview and the live page drew a flat dark field.
// The photo she sees chosen is the photo drawn, on every surface.
//
// store: true keeps each bundled photo as this org's own asset (a write, so only where
// a row is being made or saved). store: false names the bundled thumbnail instead, for
// a GET, which never writes; `base` is this server's own address.
"use strict";
const obj = v => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const PF = require("./publicFacts");
const stock = () => require("../../routes/stockPhotos");

let SP = null;
async function stockMod() { return SP || (SP = await import("../../shared/stockPhotos.js")); }

async function pickStartPhotos(orgId, seed, n, { store = false, base = "", skip = [] } = {}) {
  const S = await stockMod();
  const have = new Set(skip.filter(Boolean));
  const out = [];
  // Her library, starting at the photo the seed names, so two pages or two emails don't open on the same one.
  const lib = await PF.libraryPhotos(orgId, 24).catch(() => []);
  const from = lib.length ? [...String(seed || "")].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % lib.length : 0;
  for (const m of [...lib.slice(from), ...lib.slice(0, from)]) {
    if (out.length >= n) return out;
    if (!m.url || have.has(m.url)) continue;
    have.add(m.url);
    out.push({ url: m.url, alt: m.alt || m.title || "", fx: 0.5, fy: 0.5 });
  }
  if (out.length >= n) return out;
  const group = await stock().orgGroup(orgId).catch(() => S.FALLBACK_GROUP);
  // The org's group, starting at the photo its seed names, then the community group.
  const inGroup = S.STOCK_PHOTOS.filter(p => p.group === group);
  const at = Math.max(0, inGroup.findIndex(p => p.id === S.pickStock(group, seed).id));
  const list = [...inGroup.slice(at), ...inGroup.slice(0, at), ...S.STOCK_PHOTOS.filter(p => p.group === S.FALLBACK_GROUP && p.group !== group)];
  for (const p of list) {
    if (out.length >= n) break;
    const pic = store ? await stock().useStockPhoto(orgId, p.id).catch(() => null)
      : { url: `${base}/stock-photos/thumb/${encodeURIComponent(p.id)}`, alt: p.alt, fx: 0.5, fy: 0.5 };
    if (!pic || have.has(pic.url)) continue;
    have.add(pic.url);
    out.push({ url: pic.url, alt: pic.alt || "", fx: pic.fx ?? 0.5, fy: pic.fy ?? 0.5, stock: true });
  }
  return out;
}

// A page's or an email's blocks with every empty photo slot filled, in order: the photo at the top,
// a photo block, the two side by side. Blocks with no slot come back as they are.
async function fillEmailPhotos(blocks, orgId, seed, opts) {
  const list = Array.isArray(blocks) ? blocks : [];
  const slots = b => !b ? 0 : (b.type === "hero" || b.type === "image") && !b.image ? 1
    : b.type === "photos2" ? [0, 1].filter(i => !(b.images && b.images[i] && b.images[i].src)).length : 0;
  const need = list.reduce((s, b) => s + slots(b), 0);
  if (!need) return list;
  const pics = await pickStartPhotos(orgId, seed, need, opts).catch(() => []);
  const next = () => pics.shift() || null;
  return list.map(b => {
    if (!slots(b)) return b;
    if (b.type === "photos2") {
      const images = [0, 1].map(i => {
        const had = b.images && b.images[i];
        if (had && had.src) return had;
        const p = next();
        return p ? { src: p.url, alt: p.alt } : had || null;
      }).filter(Boolean);
      return { ...b, images };
    }
    const p = next();
    return p ? { ...b, image: p.url, alt: p.alt } : b;
  });
}

// The SQL a list reads beside a giving_pages row so pageThumb needs no second read.
const THUMB_COLS = gp => `${gp}.image_url, ${gp}.image_meta, ${gp}.design->'photos'->0 AS look_photo, ${gp}.published_at,
  ${gp}.draft_settings->>'imageUrl' AS draft_image, ${gp}.draft_settings->'imageMeta' AS draft_image_meta, ${gp}.draft_settings->'design'->'photos'->0 AS draft_look_photo,
  (SELECT w FROM jsonb_array_elements(CASE WHEN jsonb_typeof(COALESCE(${gp}.published, ${gp}.draft)) = 'array' THEN COALESCE(${gp}.published, ${gp}.draft) ELSE '[]'::jsonb END) w
    WHERE w->>'type' = 'hero' AND COALESCE(w->>'image', '') <> '' LIMIT 1) AS hero_block`;

function pageThumb(r) {
  if (!r) return null;
  const pic = (url, m) => ({ url, alt: String(obj(m).alt || ""), fx: obj(m).fx ?? 0.5, fy: obj(m).fy ?? 0.5 });
  const blockPage = r.page_kind === "volunteer" || r.page_kind === "membership";
  const neverLive = r.status === "draft" || (blockPage && !r.published_at);
  if (neverLive && r.draft_image) return pic(r.draft_image, r.draft_image_meta);
  if (r.image_url) return pic(r.image_url, r.image_meta);
  const h = obj(r.hero_block);
  if (typeof h.image === "string" && h.image) return pic(h.image, h);
  const p = obj(r.look_photo || r.draft_look_photo);
  return p.url ? pic(p.url, p) : null;
}

// A design whose page starts wearing a look: its photos (the portrait, the tiles, the
// quote, and the top photo when the page has no cover) are chosen once, here, so the
// panel lists the very photos the canvas, Preview and the live page draw. Asked only at
// the moment a page is born in a look or changes into one; a set she has edited is hers.
async function lookStartPhotos(orgId, seed, coverUrl) {
  return pickStartPhotos(orgId, seed, coverUrl ? 4 : 5, { store: true, skip: [coverUrl] });
}

// What the picture draws: the page's own look, headline, words and photo, from its draft
// while it has never been live, as the photo is (pageThumb).
const CTA = { volunteer: "Pick a shift", membership: "Become a member" };
function pictureOf(r) {
  const unseen = r.status === "draft" || ((r.page_kind === "volunteer" || r.page_kind === "membership") && !r.published_at);
  const ds = unseen ? obj(r.draft_settings) : {};
  const d = { ...obj(r.design), ...obj(ds.design) }, words = obj(d.lookWords), hero = obj(r.hero_block);
  return { look: d.look || "classic", headline: words.headline || hero.heading || ds.title || r.title || "", lede: words.lede || hero.sub || ds.story || r.story || "",
    cta: words.cta || CTA[r.page_kind] || "Give now", photo: pageThumb(r) };
}
const PICTURE_COLS = gp => `${gp}.title, ${gp}.story, ${gp}.slug, ${gp}.status, ${gp}.page_kind, ${gp}.p2p_enabled, ${gp}.design, ${gp}.draft_settings, to_char(${gp}.ends_on,'YYYY-MM-DD') AS ends_on, ${THUMB_COLS(gp)}`;

module.exports = { pictureOf, PICTURE_COLS, lookStartPhotos, pickStartPhotos, fillEmailPhotos, pageThumb, THUMB_COLS };
