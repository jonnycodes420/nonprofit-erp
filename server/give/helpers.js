// server/give/helpers.js — what more than one giving family reads: the recurring product, the portal's cookies, impact matching, the widget checks and the portal's starters.
//
// SPLIT-3: moved VERBATIM from routes/give.js. Nothing in it changed.
//
// routes/give.js mounts it before the route modules, and what its mount()
// returns is on ctx for every module mounted after it.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") (scripts/lib/readSource.js).
const { newId, randomHex } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex

function mount(ctx) {
const {
  checkThemeImageDimensions, crypto, normalizeUploadImage, orgOwns, orgTime, orgToday, orgTz, parseCrop, parseVideoRef,
  pruneUnreferencedAssets, putThemeAsset, query, resolveWidgetsPublic, stripe, uploadImageError,
  validateStoryBlocks, widgetMod,
} = ctx;

// BUILD-57 §2a (real-Stripe finding): a Checkout-born subscription's product
// is auto-created, INACTIVE, and IMMUTABLE ("created by Stripe automatically
// and cannot be updated") — so a reprice can never reuse it. Every reprice
// instead rides ONE durable, metadata-tagged product per connected account,
// found by search (create-on-miss; search lag can mint a rare duplicate
// product, which is harmless catalog clutter, never money).
async function ensureRecurringGiftProduct(stripeAccount, orgName) {
  try {
    const found = await stripe.products.search(
      { query: "active:'true' AND metadata['steward']:'recurring_gift'", limit: 1 },
      { stripeAccount });
    if (found?.data?.[0]?.id) return found.data[0].id;
  } catch { /* search unsupported/lagging — create below */ }
  const p = await stripe.products.create(
    { name: `${orgName} recurring gift`, metadata: { steward: "recurring_gift" } },
    { stripeAccount });
  return p?.id;
}

// ══════════════════════════════════════════════════════════════════════════
// BUILD-45 — DONOR PORTAL (public, money-moving, PII-bearing; §2–§6)
//
// Tenancy is path-based: /portal/:orgSlug (production reaches these routes
// same-origin through the vercel.json /portal-api proxy, so the SameSite=Lax
// HttpOnly session cookie flows; custom CNAME domains are a deferred-
// domains.md). Donors never get passwords — magic link only (P-1). Portal
// sessions are a separate cookie + separate table from staff JWTs (P-4):
// requirePortalSession reads ONLY the cookie (never Authorization), and every
// staff route reads ONLY Authorization (never a cookie), so neither credential
// can cross. Every session-create, link-request, and mutation writes a
// portal_audit_log row (P-7). No donor-facing route ever logs email/token to
// console (S-7).
// ══════════════════════════════════════════════════════════════════════════

const PORTAL_COOKIE = "steward_portal";
const PORTAL_HINT_COOKIE = "steward_portal_in";
const sha256hex = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");

function parsePortalCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function setPortalCookie(res, token, maxAgeSec) {
  // HttpOnly + Secure + SameSite=Lax, 30-day max-age (P-4). Path=/ because in
  // production the browser-visible path is /portal-api/* (the proxy prefix).
  // Secure is unconditional: browsers treat the loopback origin as trustworthy,
  // so local dev still works, and production can never downgrade.
  res.append("Set-Cookie",
    [`${PORTAL_COOKIE}=${encodeURIComponent(token)}`, "HttpOnly", "Secure", "SameSite=Lax", "Path=/",
     `Max-Age=${maxAgeSec}`].join("; "));
  // FIX-57: a hint the giving page CAN read, holding no secret, only "a donor
  // session may be here". Without it the page asked give-default on every
  // anonymous visit and took a 401 into the console. The session itself is
  // still only the HttpOnly cookie above; the hint opens nothing.
  res.append("Set-Cookie",
    [`${PORTAL_HINT_COOKIE}=1`, "Secure", "SameSite=Lax", "Path=/", `Max-Age=${maxAgeSec}`].join("; "));
}
function clearPortalCookie(res) {
  res.append("Set-Cookie", `${PORTAL_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
  res.append("Set-Cookie", `${PORTAL_HINT_COOKIE}=; SameSite=Lax; Path=/; Max-Age=0`);
}

// ── §6.2 — deterministic impact matching over EXISTING gift attribution ────
async function matchImpactUpdates(orgId, donorIds) {
  const updates = await query(
    `SELECT id, title, body, photos, photo_crops, targets, org_wide, created_at
     FROM impact_updates WHERE org_id = ? AND status = 'published' ORDER BY created_at DESC LIMIT 50`, [orgId]);
  if (!updates.length) return [];
  const attrib = await query(
    `SELECT DISTINCT fund_id, campaign_id FROM gifts
     WHERE org_id = ? AND donor_id = ANY(?) AND date >= ?`,
    // ORG_TZ_SEAM_OK — a civil-date lookback window in the org's calendar.
    [orgId, donorIds, orgTime.addDays(orgToday(await orgTz(orgId)), -730)]);
  const funds = new Set(attrib.map(a => a.fund_id).filter(Boolean));
  const camps = new Set(attrib.map(a => a.campaign_id).filter(Boolean));
  const targeted = [], orgWide = [];
  for (const u of updates) {
    const targets = Array.isArray(u.targets) ? u.targets : [];
    const hit = targets.some(tg => (tg.kind === "fund" && funds.has(tg.id)) || (tg.kind === "campaign" && camps.has(tg.id)));
    const row = { id: u.id, title: u.title, body: u.body, photos: Array.isArray(u.photos) ? u.photos : [], photoCrops: Array.isArray(u.photo_crops) ? u.photo_crops : [], date: u.created_at, matched: hit };
    if (hit) targeted.push(row);
    else if (u.org_wide) orgWide.push(row);
  }
  return [...targeted, ...orgWide].slice(0, 12);
}


async function storeWidgetImage(orgId, v) {
  if (v == null || v === "") return { url: null };
  if (typeof v === "string" && v.startsWith("/portal-assets/")) return { url: v };
  const uerr = uploadImageError(v);
  if (uerr) return { error: uerr };
  const m = String(v).match(/^data:([^;]+);base64,(.*)$/s);
  let buffer;
  try { buffer = Buffer.from(m[2], "base64"); } catch { return { error: "That image didn't decode." }; }
  const dims = checkThemeImageDimensions("widget", m[1], buffer);
  if (!dims.ok) return { error: dims.message };
  const norm = await normalizeUploadImage("widget", m[1], buffer);
  if (norm.error) return { error: norm.message };
  const asset = await putThemeAsset({ orgId, kind: "widget", buffer: norm.buffer, contentType: norm.contentType, width: norm.width ?? dims.width, height: norm.height ?? dims.height, isPublic: true });
  return { url: asset.path };
}

const wStr = (v, cap) => (v == null ? "" : String(v)).trim().slice(0, cap);

// Validates ONE widget's typed fields → { widget } or { error }.
async function validateWidget(raw, orgId) {
  const { WIDGET_TYPES } = await widgetMod();
  if (!raw || typeof raw !== "object" || !WIDGET_TYPES.includes(raw.type)) return { error: "Unknown widget type." };
  const w = { id: /^wid_(?:[a-f0-9]{8}|[a-f0-9]{20})$/.test(raw.id || "") ? raw.id : newId("wid"), type: raw.type };
  const img = async (v) => { const r = await storeWidgetImage(orgId, v); if (r.error) throw new Error(r.error); return r.url; };
  try {
    switch (raw.type) {
      case "hero":
        w.heading = wStr(raw.heading, 120); w.sub = wStr(raw.sub, 300);
        w.image = await img(raw.image);
        w.alt = wStr(raw.alt, 300);                             // EMAIL-1: the photo's words, from the library or typed
        w.imageCrop = parseCrop(raw.imageCrop);                 // BUILD-65 Part 3 — non-destructive crop
        w.size = raw.size === "tall" ? "tall" : "standard";     // resize-where-sensible
        break;
      case "richtext": {
        const v = validateStoryBlocks(raw.blocks);
        if (v.error) return { error: "Rich text must be paragraphs, headings, and lists, no HTML." };
        w.blocks = v.blocks || [];
        // WALKB-1: the starter's prompt rides beside the words, for the editor only.
        if (typeof raw.hint === "string" && raw.hint.trim()) w.hint = wStr(raw.hint, 400);
        break;
      }
      case "image":
        w.image = await img(raw.image);
        if (!w.image) return { error: "The image widget needs an image." };
        w.alt = wStr(raw.alt, 300);
        w.imageCrop = parseCrop(raw.imageCrop);                 // BUILD-65 Part 3 — non-destructive crop
        w.caption = wStr(raw.caption, 300);
        break;
      case "gallery": {
        const list = Array.isArray(raw.images) ? raw.images.slice(0, 8) : [];
        w.images = [];
        for (const v of list) { const u = await img(v); if (u) w.images.push(u); }
        if (!w.images.length) return { error: "The gallery needs at least one image." };
        break;
      }
      case "stats": {
        const items = Array.isArray(raw.items) ? raw.items.slice(0, 4) : [];
        w.items = items.map(i => ({ value: wStr(i?.value, 40), label: wStr(i?.label, 80) })).filter(i => i.value && i.label);
        if (!w.items.length) return { error: "Stats need at least one value + label (your own numbers, nothing is computed for you)." };
        break;
      }
      case "funds": {
        w.heading = wStr(raw.heading, 120);
        const KEPT = require("../core/keptFund");   // FIX-170
        const ids = KEPT.keptIds(await KEPT.awayMap(query, orgId), Array.isArray(raw.fundIds) ? raw.fundIds : []).slice(0, 6);
        for (const id of ids) { if (!(await orgOwns("fin_funds", id, orgId))) return { error: "Each fund must be one of your organization's funds." }; }
        w.fundIds = ids;
        break;
      }
      case "campaign":
        w.campaignId = await require("../core/keptFund").keptCampaign(query, orgId, raw.campaignId);   // FIX-170
        if (!w.campaignId || !(await orgOwns("campaigns", w.campaignId, orgId))) return { error: "Pick one of your own campaigns." };
        break;
      case "impact":
        w.heading = wStr(raw.heading, 120);
        break;
      case "quote":
        w.text = wStr(raw.text, 500);
        // EDITOR-1: a quote just added from the editor's "+" has no words yet,
        // and the draft must still save (it is typed in the preview). An empty
        // quote draws nothing on the page (PortalWidgets), so none is published.
        w.attribution = wStr(raw.attribution, 120);
        break;
      case "staff": {
        const members = Array.isArray(raw.members) ? raw.members.slice(0, 6) : [];
        w.members = [];
        for (const m of members) {
          const name = wStr(m?.name, 80); if (!name) continue;
          w.members.push({ name, role: wStr(m?.role, 80), photo: await img(m?.photo) });
        }
        if (!w.members.length) return { error: "Add at least one person." };
        w.contactEmail = wStr(raw.contactEmail, 200);
        break;
      }
      case "faq": {
        const items = Array.isArray(raw.items) ? raw.items.slice(0, 10) : [];
        w.items = items.map(i => ({ q: wStr(i?.q, 200), a: wStr(i?.a, 1000) })).filter(i => i.q && i.a);
        if (!w.items.length) return { error: "Add at least one question and answer." };
        break;
      }
      case "video": {
        // Accept a stored ref back unchanged, or parse a fresh URL.
        if (raw.provider && raw.videoId && parseVideoRef(
          raw.provider === "youtube" ? `https://youtu.be/${raw.videoId}` : `https://vimeo.com/${raw.videoId}`)) {
          w.provider = raw.provider === "vimeo" ? "vimeo" : "youtube"; w.videoId = wStr(raw.videoId, 20);
        } else {
          const ref = parseVideoRef(raw.url);
          if (!ref) return { error: "Videos must be a YouTube or Vimeo link." };
          w.provider = ref.provider; w.videoId = ref.videoId;
        }
        w.caption = wStr(raw.caption, 200);
        break;
      }
      case "give":
        w.heading = wStr(raw.heading, 120);
        w.buttonLabel = wStr(raw.buttonLabel, 40) || "Give";
        break;
      // VOL-PAGE-1 · the volunteer blocks. Places, numbers and roles are read
      // when the page opens; a block stores only which roles and its words.
      case "opportunities":
      case "shiftpicker": {
        w.heading = wStr(raw.heading, 120);
        const ids = Array.isArray(raw.opportunityIds) ? raw.opportunityIds.slice(0, 12) : [];
        for (const id of ids) { if (!(await orgOwns("volunteer_opportunities", id, orgId))) return { error: "Each role must be one of your own volunteer roles." }; }
        w.opportunityIds = ids;
        break;
      }
      case "volsignup": {
        w.heading = wStr(raw.heading, 120);
        w.askPhone = raw.askPhone !== false; w.askAvailability = !!raw.askAvailability; w.askInterests = !!raw.askInterests;
        const qs = Array.isArray(raw.questions) ? raw.questions : [];
        if (qs.length > 5) return { error: "A sign-up form takes up to five of your own questions." };
        w.questions = qs.map(x => wStr(typeof x === "string" ? x : x && x.label, 200)).filter(Boolean);
        break;
      }
      case "volwaiver":
      case "volimpact":
        w.heading = wStr(raw.heading, 120);
        break;
      case "volquote":
        // Shown on the public page only with words, a name and permission.
        w.text = wStr(raw.text, 500); w.name = wStr(raw.name, 120); w.permission = raw.permission === true;
        if (w.permission && (!w.text || !w.name)) return { error: "A volunteer quote needs their words and their name." };
        break;
      case "groupsignup":
        w.heading = wStr(raw.heading, 120); w.text = wStr(raw.text, 500);
        break;
      // EDITOR-1: CAMPAIGN-2's three give-only blocks had no case here, so a
      // page carrying them (the campaign wizard's, the demo's year-end page)
      // could not be saved again from the editor: "Unknown widget type."
      case "recentgifts":
        w.heading = wStr(raw.heading, 120) || "Recent gifts";
        w.count = Math.min(20, Math.max(1, Math.round(Number(raw.count) || 8)));
        w.showAmounts = raw.showAmounts === true;
        break;
      case "countdown":
        w.heading = wStr(raw.heading, 120);
        break;
      case "matchchallenge":
        break;      // no fields: it reads the campaign's own match
      // PAGES-1: the page system's own blocks. The header and footer have no
      // fields (the brand and the org's facts fill them); the goal bar's only
      // number is a membership page's target, and what counts toward it is
      // always read from records.
      case "pageheader":
      case "pagefooter":
        break;
      case "goalbar": {
        w.heading = wStr(raw.heading, 120);
        const t = raw.target == null || raw.target === "" ? null : Math.round(Number(raw.target));
        if (t != null && !(Number.isFinite(t) && t >= 1 && t <= 1000000)) return { error: "A goal is a whole number from 1 to 1,000,000." };
        w.target = t;
        break;
      }
      case "memberlevels":
        w.heading = wStr(raw.heading, 120);
        break;
      case "mygiving":
        break;      // no fields — renders the signed-in donor's own data,
                    // degrades to a sign-in prompt on a public view
      default:
        return { error: "Unknown widget type." };
    }
  } catch (e) { return { error: e.message }; }
  // DONOR-2: a block hidden in Layers stays on the page, dimmed in the tree, and
  // is left out of every render by resolveWidgetsPublic.
  if (raw.hidden === true) w.hidden = true;
  return { widget: w };
}

async function validateWidgets(rawList, orgId) {
  if (!Array.isArray(rawList) || rawList.length > 30) return { error: "A page is up to 30 widgets." };
  const out = [];
  for (const raw of rawList) {
    const v = await validateWidget(raw, orgId);
    if (v.error) return { error: v.error };
    out.push(v.widget);
  }
  return { widgets: out };
}

// Every asset path a widget list references (BUILD-56: also the pointer-
// history value for portal_pages — the paths, not the whole JSONB, so history
// rows stay tiny while still recording which hashes were on the page).
// EMAIL-1: an email block's photo may sit in `images` as { src, alt } (two
// photos) or in `photo` (the signature), so both shapes are read here.
function extractWidgetAssetPaths(list) {
  const out = [];
  for (const w of (Array.isArray(list) ? list : [])) {
    if (!w || typeof w !== "object") continue;
    const imgs = (Array.isArray(w.images) ? w.images : []).map(u => (u && typeof u === "object" ? u.src : u));
    for (const u of [w.image, w.photo, ...imgs, ...((w.members || []).map(m => m && m.photo))]) {
      if (/^\/portal-assets\/pa_[a-f0-9]{24}$/.test(String(u || ""))) out.push(u);
    }
  }
  return out;
}
const widgetPathsOrNull = (list) => { const p = extractWidgetAssetPaths(list); return p.length ? p : null; };

// Widget images are reference-counted across BOTH draft and published (one
// photo can back several widgets and both generations).
async function pruneWidgetAssets(orgId) {
  // BUILD-95 §5B — EVERY page of the org, not just the portal's one row.
  // `portal_pages` is org_id-keyed (one page); giving pages are many, and a
  // sweep that only read the portal would destroy a photo a live giving page
  // was still showing. The 90-day soft delete would have hidden it for a
  // quarter and then made it permanent.
  const rows = [
    ...await query(`SELECT draft, published FROM portal_pages WHERE org_id = ?`, [orgId]),
    ...await query(`SELECT draft, published FROM giving_pages WHERE org_id = ?`, [orgId]),
    // EMAIL-1: a photo used only in an email template is still live.
    ...(await query(`SELECT blocks FROM email_templates WHERE org_id = ?`, [orgId])).map(r => ({ draft: r.blocks, published: null })),
  ];
  // GIVE-EDIT-1: a page's own photo, its drafted photo and every kept
  // version are live too: a version that can be restored must keep its photos.
  for (const r of await query(`SELECT image_url, draft_settings->>'imageUrl' AS draft_image FROM giving_pages WHERE org_id = ?`, [orgId]))
    rows.push({ draft: [{ image: r.image_url }, { image: r.draft_image }], published: null });
  for (const r of await query(`SELECT snapshot FROM giving_page_versions WHERE org_id = ?`, [orgId])) {
    const snap = typeof r.snapshot === "string" ? JSON.parse(r.snapshot) : (r.snapshot || {});
    rows.push({ draft: [...(Array.isArray(snap.widgets) ? snap.widgets : []), { image: snap.settings && snap.settings.imageUrl }], published: null });
  }
  const keep = rows
    .flatMap(r => [...extractWidgetAssetPaths(r.draft), ...extractWidgetAssetPaths(r.published)])
    .map(p => p.replace("/portal-assets/", ""));
  await pruneUnreferencedAssets(orgId, "widget", keep);
}

// Starter layouts (§4) — an empty org never faces a blank canvas. Content
// slots are EMPTY or clearly placeholder-labeled; nothing is invented.
const PORTAL_STARTERS = {
  story_first: {
    label: "Story first",
    widgets: [
      { type: "hero", heading: "", sub: "", image: null, size: "tall" },
      { type: "richtext", blocks: [{ type: "p", text: "Tell the story of your work here, in your own words." }] },
      { type: "mygiving" }, { type: "impact", heading: "What your giving made possible" },
      { type: "give", heading: "Make a new gift", buttonLabel: "Give" },
    ],
  },
  giving_first: {
    label: "Giving first",
    widgets: [
      { type: "hero", heading: "", sub: "", image: null, size: "standard" },
      { type: "mygiving" }, { type: "impact", heading: "What your giving made possible" },
      { type: "funds", heading: "Where you can give", fundIds: [] },
      { type: "give", heading: "Make a new gift", buttonLabel: "Give" },
    ],
  },
  campaign_first: {
    label: "Campaign spotlight",
    widgets: [
      { type: "hero", heading: "", sub: "", image: null, size: "standard" },
      { type: "mygiving" },
      { type: "richtext", blocks: [{ type: "p", text: "Introduce your current campaign here, then add the Campaign widget and pick it." }] },
      { type: "impact", heading: "What your giving made possible" },
      { type: "give", heading: "Make a new gift", buttonLabel: "Give" },
    ],
  },
};

// Resolve the PUBLISHED page for donor-facing render. `sessionless` public
// resolution carries no donor data by construction; the signed-in client
// layers its own /me data onto the mygiving/impact widgets.
async function resolvePortalPagePublic(org) {
  const [row] = await query(`SELECT published FROM portal_pages WHERE org_id = ?`, [org.id]);
  const widgets = row && Array.isArray(row.published) ? row.published : null;
  if (!widgets || !widgets.length) return null;
  return { widgets: await resolveWidgetsPublic(org, widgets), giveSlug: org.org_slug };
}
return { clearPortalCookie, ensureRecurringGiftProduct, matchImpactUpdates, parsePortalCookies, PORTAL_COOKIE, PORTAL_STARTERS, pruneWidgetAssets, resolvePortalPagePublic, setPortalCookie, sha256hex, validateWidget, validateWidgets, widgetPathsOrNull };
}

module.exports = { mount };
