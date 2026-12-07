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
const { storedCentsOr0 } = require("../server/money/money");   // IMPORT-11: a stored amount, read exactly; none is 0
const express = require("express");
const NUMBERS = require("../shared/numbers");   // NUMBERS-3: one core, many faces (the portal's numbers are the profile's)
const ItemRefs = require("../server/donors/itemRefs");   // THREAD-2: names in staff email are links
const { requireAuth404 } = require("../server/auth/auth");      // FIX-20 Part 0: the file doors
const { getAssetMeta, ASSET_CSP } = require("../server/shared/assetStore");
const VP = require("../server/volunteers/volunteerPage");   // VOL-PAGE-1: a volunteer page is a giving_pages row of kind volunteer
const MP = require("../server/memberships/membershipPage");  // PAGES-1: so is a membership page, of kind membership
const GPE = require("../server/give/givingPageEdit");  // GIVE-EDIT-1: a page's own fields, drafted and published in the one editor
const PL = require("../server/give/pageLive");   // SAFE-2 item 1: born a Draft; Publish refuses while Stripe can't take a gift
const { CAMPAIGN_GIFT_MATCH, PUBLIC_BAR_GRANTS, NOT_DELETED } = require("../server/money/campaignMatch");   // NUMBERS-1: which gifts count toward a campaign
const { newId, randomHex } = require("../server/shared/newId");   // IDS-1: every new row id is prefix + 20 hex

const routers = {
  r0: express.Router(),
  r1: express.Router(),
  // SPLIT-3: the stretches of r0 and r1 still written in this file, each placed below
  r1_1: express.Router(),
  r1_2: express.Router(),
  r1_3: express.Router(),
};
// SPLIT-3 layout: the order Express tries them in. Each family's routes sit at
// the place they held in the one file, so two routes that can answer the same
// request keep their order (scripts/ci/route-diff.js checks it against main).
routers.r0.use(require("../server/give/public").routers.r0);
routers.r1.use(require("../server/give/sources").routers.r1);
routers.r1.use(require("../server/give/public").routers.r1);
routers.r1.use(routers.r1_1);
routers.r1.use(require("../server/give/p2p").routers.r1);
routers.r1.use(require("../server/give/checkout").routers.r1);
routers.r1.use(require("../server/give/public").routers.r1_2);
routers.r1.use(routers.r1_2);
routers.r1.use(require("../server/give/recurring").routers.r1);
routers.r1.use(routers.r1_3);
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
  accountEmailLimiter, accountIpLimiter, actor, addOrgLimiter, ASSET_ID_RE, bcrypt, brandEmailHeaderHtml,
  buildCardUpdateUrl, bumpFormEvent, campaignPageMod, checkThemeImageDimensions, checkWriteAccess,
  clearPortalCookie, consumerEmailHtml, coverFeePayload, crypto, directorySearchLimiter, displayNameCase,
  donateLimiter, DONOR_ACCOUNTS_ENABLED, DONOR_MAIL_ADDR, donorAudit, donorFacingOrgName, donorMailDecision,
  donorSendOpts, einLookup, ensureOrgLedger, ensureRecurringGiftProduct, escapeHtml, escHtmlWf, foldEmail,
  formConfigMod, fromWithDisplayName, getThemeAsset, GIVE_MONTHLY_DEFAULT, GIVE_ONETIME_DEFAULT,
  GIVE_THEME_COLS, giveThemePayload, linkAccountEmail, logRecurringChange, matchImpactUpdates,
  NETWORK_SIGNUP_ENABLED, networkSignupLimiter, normalizeAccent, normalizeTint, normalizeUploadImage,
  notifyUserOnce, orgOwns, orgSendingIdentity, orgTime, orgToday, orgTz, parseCrop, parsePortalCookies,
  PORTAL_CARD_STYLES, PORTAL_COOKIE, PORTAL_STARTERS, PORTAL_TYPE_PAIRINGS, portalCardTheme,
  portalLinkEmailLimiter, portalLinkIpLimiter, portalMutationLimiter, portalTimeline, pruneThemeAssets,
  pruneUnreferencedAssets, pruneWidgetAssets, publicAppUrl, purgeExpiredAssets, putThemeAsset, query,
  ratesMod, recordAssetPointerHistory, RECOVERY_SECRET, requireAdmin, requireAuth, requireFlag, resend,
  resolvePortalPagePublic, run, sendDonorLifecycleEmail, setPortalCookie, sha256hex, signToken,
  slugifyGivingPage, smartAmountsMod, stripe, stripeChargesEnabled, toCents, toDollars, uploadImageError,
  uuid, validateWidget, validateWidgets, widgetMod, widgetPathsOrNull, withAdvisoryLock, withSmartAmounts,
  wrap,
} = ctx;
async function uniqueGivingPageSlug(orgId, base, excludeId) {
  let slug = base, n = 1;
  while (true) {
    const rows = excludeId
      ? await query("SELECT id FROM giving_pages WHERE org_id=? AND slug=? AND id<>?", [orgId, slug, excludeId])
      : await query("SELECT id FROM giving_pages WHERE org_id=? AND slug=?", [orgId, slug]);
    if (!rows.length) return slug;
    n++;
    slug = `${base}-${n}`;
  }
}
let app = routers.r1_1;

// Admin list — includes the same real, live SUM(gifts.amount) used by the
// public page's progress bar, so the manager list never shows a number that
// could drift from the public one.
app.get("/giving-pages", requireAuth, wrap(async (req, res) => {
  // raised_amount counts the full gift the donor paid (FIX-49, Jonathan 25 Oct:
  // a covered fee is part of the gift); Finance alone works in net. campaign_* expose the "counts toward" linkage
  // (attribution FIX): a linked page's public thermometer tracks the CAMPAIGN's
  // progress (one goal concept), so the manager list carries the same figures.
  const rows = await query(
    `SELECT gp.*, f.name AS fund_name, c.name AS campaign_name, c.goal_amount AS campaign_goal,
       COALESCE((SELECT SUM(amount) FROM gifts WHERE giving_page_id = gp.id AND ${NOT_DELETED("gifts")}), 0) AS raised_amount,
       CASE WHEN gp.campaign_id IS NOT NULL THEN
         COALESCE((SELECT SUM(g.amount) FROM gifts g WHERE g.org_id = gp.org_id AND ${CAMPAIGN_GIFT_MATCH("g", "c")}), 0)
       END AS campaign_raised
     FROM giving_pages gp
     LEFT JOIN fin_funds f ON f.id = gp.fund_id
     LEFT JOIN campaigns c ON c.id = gp.campaign_id AND c.org_id = gp.org_id
     WHERE gp.org_id = ?
     ORDER BY gp.created_at DESC`,
    [req.user.orgId]
  );
  // REPORTS-4: each raised figure opens its gifts: the page's own through
  // `page-raised`, a linked campaign's through `goal-raised` (the campaign's
  // one definition, grants awarded toward it included). The list shows the
  // sources' values, so the number and its rows are one computation.
  const FS = require("../server/figures");
  const [orgRow] = await query("SELECT org_slug FROM orgs WHERE id=?", [req.user.orgId]);
  for (const r of rows) {
    // VOL-PAGE-1: a volunteer page shows its views, sign-ups and shifts
    // filled, each opening its rows, where a giving page shows money.
    r.has_draft = !!r.draft_settings || (Array.isArray(r.draft) && JSON.stringify(r.draft) !== JSON.stringify(r.published || null));
    delete r.draft_settings;
    if (r.page_kind === VP.KIND) {
      r.public_url = `/volunteer-page/${orgRow && orgRow.org_slug}/${r.slug}`;
      r.short_url = r.published_at ? await require("../server/public/shortLinks").shortVolunteerUrl(query, req.user.orgId, r.slug) : null;   // HONEST-3 item 5
      for (const [k, key] of [["vol_views", "volpage-views"], ["vol_signups", "volpage-signups"], ["vol_shifts_filled", "volpage-shifts"]]) {
        r[k + "_source"] = { key, params: { vpage: r.id } };
        r[k] = (await FS.figureValue(req.user.orgId, r[k + "_source"])).value;
      }
      continue;
    }
    // PAGES-1: a membership page's card shows its link; its money is the
    // membership gifts Memberships already counts, so no second figure here.
    if (r.page_kind === MP.KIND) { r.public_url = `/membership-page/${orgRow && orgRow.org_slug}/${r.slug}`; continue; }
    r.raised_source = { key: "page-raised", params: { page: r.id } };
    r.raised_amount = (await FS.figureValue(req.user.orgId, r.raised_source)).value;
    // GIVE-EDIT-1: a giving card shows raised, gifts and views like the
    // volunteer card, each opening its rows, and whether edits wait.
    r.public_url = `/give/${orgRow && orgRow.org_slug}/${r.slug}`;
    r.gifts_source = { key: "page-gifts", params: { gpage: r.id } };
    r.gifts_count = (await FS.figureValue(req.user.orgId, r.gifts_source)).value;
    r.views_source = { key: "page-views", params: { gpage: r.id } };
    r.views = (await FS.figureValue(req.user.orgId, r.views_source)).value;
    if (r.campaign_id) {
      r.campaign_raised_source = { key: "goal-raised", params: { campaign: r.campaign_id } };
      r.campaign_raised = (await FS.figureValue(req.user.orgId, r.campaign_raised_source)).value;
    }
    require("../shared/numbers/pageCard").sayCard(r);   // FLOWS-12 item 3: the card counts the page, and says so
  }
  res.json(rows);
}));

// Same length/amount limits as the public peer-fundraiser creation route
// below (POST /org/:orgSlug/giving-page/:pageSlug/fundraisers) — that
// sibling route validates these; this one didn't, which was an
// inconsistency within the same feature rather than a real exposure (this
// route is admin+org-scoped, so a bad value only ever lands in the caller's
// own org), but a negative/non-finite goalAmount would still render a
// nonsensical progress-bar percentage on the public page.
function validateGivingPageFields(title, story, imageUrl, goalAmount) {
  if (title !== undefined && title.trim().length > 200) return "Title is too long.";
  if (story && story.length > 5000) return "Story is too long (5,000 character max).";
  if (imageUrl && imageUrl.length > 2000) return "Image URL is too long.";
  if (goalAmount && (!Number.isFinite(parseFloat(goalAmount)) || parseFloat(goalAmount) <= 0)) return "Goal amount must be a positive number.";
  return null;
}

app.post("/giving-pages", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  // FIX-7 Part 4 — `p2pEnabled` on the way IN. Creating a campaign with
  // "let supporters fundraise for this" ticked comes through HERE, the one
  // page-creation path, rather than through a second one written beside it.
  const { goalAmount, story, imageUrl, fundId, slug, campaignId, p2pEnabled } = req.body;
  let { title } = req.body;
  // GIVE-EDIT-1: "New giving page" starts from a template, in its own words,
  // and opens in the editor. A title she typed wins over the template's.
  const blockKind = req.body.page_kind === VP.KIND || req.body.page_kind === MP.KIND;   // PAGES-1: built from blocks
  const tpl = !blockKind && req.body.template ? GPE.TEMPLATES[req.body.template] : null;
  if (!blockKind && req.body.template && !tpl) return res.status(400).json({ error: "unknown_template" });
  if (tpl && !(title && String(title).trim())) title = tpl.title;
  if (!title || !title.trim()) return res.status(400).json({ error: "title required" });
  const validationErr = validateGivingPageFields(title, story, imageUrl, goalAmount);
  if (validationErr) return res.status(400).json({ error: validationErr });
  if (fundId) {
    const fundRow = await query("SELECT id FROM fin_funds WHERE id=? AND org_id=?", [fundId, req.user.orgId]);
    if (!fundRow.length) return res.status(400).json({ error: "Invalid fund" });
  }
  // Attribution FIX — org-scoped validation so a page from org A can never
  // attribute to org B's campaign. Optional: a general page stays unattributed.
  if (campaignId) {
    const campRow = await query("SELECT id FROM campaigns WHERE id=? AND org_id=?", [campaignId, req.user.orgId]);
    if (!campRow.length) return res.status(400).json({ error: "Invalid campaign" });
  }
  // FIX-28: the Peer-to-peer tab's own "New peer-to-peer campaign" sends the
  // end date and the approval setting here too, so a campaign is one request.
  let endsOn = null;
  if (req.body.endsOn !== undefined && req.body.endsOn !== null && req.body.endsOn !== "") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(req.body.endsOn))) return res.status(400).json({ error: "The end date must be a date written 2026-05-31." });
    endsOn = String(req.body.endsOn);
  }
  const base = slugifyGivingPage(slug || title);
  const finalSlug = await uniqueGivingPageSlug(req.user.orgId, base);
  const id = newId("gp");
  // VOL-PAGE-1: a volunteer page is the same row, born with its template's
  // blocks as its draft (through the one validator) and no gift fields.
  if (blockKind) {
    const K = req.body.page_kind === MP.KIND ? MP : VP;
    const st = K.STARTERS[req.body.template] || (K === MP ? MP.STARTERS.story_first : VP.STARTERS.ongoing);
    const v = await validateWidgets(await withStockPhotos(st.widgets, req.user.orgId, id), req.user.orgId);
    if (v.error) return res.status(400).json({ error: v.error });
    await run(`INSERT INTO giving_pages (id, org_id, slug, title, story, image_url, status, page_kind, draft, draft_updated_at, created_by, created_by_name)
               VALUES (?,?,?,?,'','','active',?,?,NOW(),?,?)`,
      [id, req.user.orgId, finalSlug, title.trim(), K.KIND, JSON.stringify(v.widgets), actor(req).id, actor(req).name]);
    const [row] = await query("SELECT * FROM giving_pages WHERE id=?", [id]);
    return res.status(201).json(row);
  }
  let tplForm = null;
  if (tpl) {
    const F = await formConfigMod();
    const v = F.validateFormConfig(tpl.form, { orgFundIds: [] });
    if (!v.ok) return res.status(500).json({ error: "template_invalid", message: v.errors[0].message });
    tplForm = v.config;
  }
  await run(
    `INSERT INTO giving_pages (id, org_id, slug, title, goal_amount, story, image_url, fund_id, status, campaign_id, p2p_enabled, p2p_requires_approval, ends_on, created_by, created_by_name, form_config)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?::date,?,?,?)`,
    // SAFE-2 item 1: a new giving page is born a Draft; Publish is its own step (server/give/pageLive.js).
    [id, req.user.orgId, finalSlug, title.trim(), goalAmount ? parseFloat(goalAmount) : null, story || (tpl ? tpl.story : ""), imageUrl || "", fundId || null, PL.NEW_PAGE_STATUS, campaignId || null, p2pEnabled === true, req.body.p2pRequiresApproval === true, endsOn, actor(req).id, actor(req).name, tplForm ? JSON.stringify(tplForm) : null]
  );
  // EDITOR-1 · THERE IS ALWAYS A PHOTO. A new page with no photo of its own
  // starts with one of Steward's, matched to the org's mission, marked stock
  // until somebody replaces it. Only here, at creation; never on an old page.
  if (!imageUrl) {
    const pic = await require("./stockPhotos").stockPictureForOrg(req.user.orgId, id);
    if (pic) await run(`UPDATE giving_pages SET image_url = ?, image_meta = ?::jsonb WHERE id = ? AND org_id = ?`,
      [pic.url, JSON.stringify({ alt: pic.alt, fx: pic.fx, fy: pic.fy, stock: true }), id, req.user.orgId]);
  }
  const rows = await query("SELECT *, 0 AS raised_amount FROM giving_pages WHERE id=?", [id]);
  res.status(201).json(rows[0]);
}));

// GIVE-EDIT-1: the templates "New giving page" offers.
app.get("/giving-page-templates", requireAuth, requireAdmin, wrap(async (req, res) => {
  res.json({ templates: GPE.templateList() });
}));

app.put("/giving-pages/:id", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const existingRows = await query("SELECT *, to_char(ends_on,'YYYY-MM-DD') AS ends_on_text FROM giving_pages WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
  if (!existingRows.length) return res.status(404).json({ error: "Not found" });
  const existing = existingRows[0];
  const { title, goalAmount, story, imageUrl, fundId, slug, status, campaignId } = req.body;
  const validationErr = validateGivingPageFields(title, story, imageUrl, goalAmount);
  if (validationErr) return res.status(400).json({ error: validationErr });
  if (fundId) {
    const fundRow = await query("SELECT id FROM fin_funds WHERE id=? AND org_id=?", [fundId, req.user.orgId]);
    if (!fundRow.length) return res.status(400).json({ error: "Invalid fund" });
  }
  // Attribution FIX — set / change / clear (campaignId:"" → NULL), org-scoped.
  if (campaignId) {
    const campRow = await query("SELECT id FROM campaigns WHERE id=? AND org_id=?", [campaignId, req.user.orgId]);
    if (!campRow.length) return res.status(400).json({ error: "Invalid campaign" });
  }
  // Only touches the slug when the request actually included one (the full
  // edit form always sends it; a partial update like the archive toggle,
  // which sends only {status}, must not silently regenerate a custom slug
  // from the title).
  // PARITY-2 Part 2: the countdown's date on a page with no campaign. A
  // date written 2026-05-31, or "" to clear it; anything else is refused.
  let endsOnValue = null;
  if (req.body.endsOn !== undefined && req.body.endsOn !== null && req.body.endsOn !== "") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(req.body.endsOn))) return res.status(400).json({ error: "The end date must be a date written 2026-05-31." });
    endsOnValue = String(req.body.endsOn);
  }
  // SAFE-2 item 1: making a giving page live (Draft or Archived to Active) is refused,
  // in one sentence, while Stripe can't take a gift for the org.
  if (status === "active" && existing.status !== "active" && (existing.page_kind || "give") === "give") {
    const no = await PL.publishRefusal({ query, run, stripeChargesEnabled }, req.user.orgId);
    if (no) return res.status(409).json(no);
  }
  let finalSlug = existing.slug;
  if (slug !== undefined) {
    const requestedSlug = slugifyGivingPage(slug || title || existing.title);
    if (requestedSlug !== existing.slug) {
      finalSlug = await uniqueGivingPageSlug(req.user.orgId, requestedSlug, existing.id);
    }
  }
  await run(
    // BUILD-103 — `p2p_enabled` is what makes this page a peer-to-peer
    // campaign. A partial update that does not mention it leaves it exactly
    // as it was: the archive toggle must not turn a live walk off.
    // PARITY-2 Part 2: `p2p_requires_approval` and `ends_on` move the same
    // way: only when the request names them.
    `UPDATE giving_pages SET title=?, goal_amount=?, story=?, image_url=?, fund_id=?, slug=?, status=?, campaign_id=?, p2p_enabled=?,
            p2p_requires_approval=?, ends_on=?::date, updated_at=NOW()
     WHERE id=? AND org_id=?`,
    [
      title?.trim() || existing.title,
      goalAmount !== undefined ? (goalAmount ? parseFloat(goalAmount) : null) : existing.goal_amount,
      story !== undefined ? story : existing.story,
      imageUrl !== undefined ? imageUrl : existing.image_url,
      fundId !== undefined ? (fundId || null) : existing.fund_id,
      finalSlug,
      status && ["active", "archived", "draft"].includes(status) ? status : existing.status,   // POLISH-8: draft = unpublished
      campaignId !== undefined ? (campaignId || null) : existing.campaign_id,
      req.body.p2pEnabled !== undefined ? !!req.body.p2pEnabled : existing.p2p_enabled,
      req.body.p2pRequiresApproval !== undefined ? !!req.body.p2pRequiresApproval : existing.p2p_requires_approval === true,
      req.body.endsOn !== undefined ? endsOnValue : existing.ends_on_text,
      req.params.id, req.user.orgId,
    ]
  );
  const rows = await query(
    `SELECT gp.*, COALESCE((SELECT SUM(amount) FROM gifts WHERE giving_page_id = gp.id AND ${NOT_DELETED("gifts")}), 0) AS raised_amount
     FROM giving_pages gp WHERE gp.id=?`,
    [req.params.id]
  );
  res.json(rows[0]);
}));

// Hard delete — separate from archive (status='active'|'archived' above),
// which is the reversible day-to-day "stop accepting gifts on this page"
// action. This is for removing a mistake/duplicate/test page outright.
// gifts.giving_page_id has no FK constraint (see db.js), so this never
// errors on existing gifts; a gift that already came through a deleted page
// simply keeps a giving_page_id that no longer resolves, same tolerated
// pattern as other dangling-reference cases in this codebase (see "Admin
// data integrity" in CLAUDE.md). DELETE routes are intentionally never
// checkWriteAccess-gated, consistent with every other DELETE in this app.
// ── BUILD-95 §5B — THE GIVING-PAGE BUILDER ─────────────────────────────────
// The SAME widgets, the SAME renderer, the SAME draft/published rule the
// portal has had since BUILD-54 — and the surface is a filter, not a fork.
//
// The form is NOT among the widgets. A giving page whose one job is taking a
// gift must not be able to lose it, so it is always rendered and she chooses
// only which side of the page it leads from.
// Two starting points, and NEITHER INVENTS CONTENT — the portal starters'
// rule (tests/portal-page.test.js pins it there): a starter lays out empty
// widgets and prompts, never a fabricated number, quote or testimonial.
const GIVE_STARTERS = GPE.GIVE_STARTERS;   // PAGES-1: Story first, Campaign, Simple (givingPageEdit.js)

// VOL-PAGE-1: which registry surface and which templates a page uses.
const surfaceOf = pg => (pg && pg.page_kind === VP.KIND ? VP.KIND : pg && pg.page_kind === MP.KIND ? MP.KIND : "give");
const startersOf = pg => (surfaceOf(pg) === VP.KIND ? VP.STARTERS : surfaceOf(pg) === MP.KIND ? MP.STARTERS : GIVE_STARTERS);
const KIND_WORD = { give: "giving", volunteer: "volunteer", membership: "membership" };
const publicPathOf = (pg, orgSlug) => (surfaceOf(pg) === VP.KIND ? `/volunteer-page/${orgSlug}/${pg.slug}`
  : surfaceOf(pg) === MP.KIND ? `/membership-page/${orgSlug}/${pg.slug}` : `/give/${orgSlug}/${pg.slug}`);

const withStockPhotos = (w, orgId, pageId) => require("./stockPhotos").withStockPhotos(w, orgId, pageId);   // PAGES-1

const givingPageOr404 = async (id, orgId) => {
  const [p] = await query(`SELECT * FROM giving_pages WHERE id = ? AND org_id = ?`, [id, orgId]);
  return p || null;
};

// POST /forms/:id/event — the public counter. A view and a start are the only two
// things the PAGE may report; a COMPLETION is counted from the gift itself in the
// webhook, because a page cannot be trusted to know whether money actually moved
// and a completion nobody paid for is the one number that would matter.

// ═══════════════════════════════════════════════════════════════════════════
//  CAMPAIGN-2 · A CAMPAIGN PAGE IN TEN MINUTES, AND A PLAN INSTEAD OF A BLANK
// ═══════════════════════════════════════════════════════════════════════════
//
// These live HERE, beside the giving pages, because what a campaign template
// creates IS a giving page: BUILD-95 §5B settled that a public page is
// `giving_pages` plus a widget list, `giving_pages.campaign_id` already makes
// the thermometer the campaign's, and BUILD-103's peer-to-peer fundraisers
// already roll into the page's own total. There is no second page system and no
// second thermometer; linking the page is what makes every one of those gifts
// count toward the same bar with no aggregation written anywhere.
//
// NOTHING IN HERE SENDS ANYTHING. A template's steps are dated staff tasks:
// "draft the appeal", "line up the match", "thank everyone within 48 hours".
// They are reminders on somebody's list, and the standing rule — she wrote
// every word, she turned it on, each send is hers — is exactly what a campaign
// template is most likely to quietly break.

// A DATED STEP IS A TASK AND NOT A THREAD, and that is a decision rather than a
// convenience. A Thread is ONE PERSON's list and requires a donor by
// construction (`threads.donor_id NOT NULL`); "write the three social posts"
// belongs to the campaign and to nobody in particular until somebody takes it.
app.get("/campaign-templates", requireAuth, wrap(async (req, res) => {
  const CP = await campaignPageMod();
  const today = orgToday(await orgTz(req.user.orgId));          // ORG_TZ_SEAM_OK
  const [org] = await query("SELECT name FROM orgs WHERE id=?", [req.user.orgId]);
  const orgName = await donorFacingOrgName(req.user.orgId, org?.name || "");
  const templates = CP.TEMPLATE_KEYS.map(k => CP.planFor(k, { today, orgName })).filter(Boolean);
  // WHETHER IT HAS ALREADY BEEN RUN. Standing one up twice is the mistake this
  // screen makes easiest, and the answer is a fact the server already holds.
  for (const t of templates) {
    const [existing] = await query(
      "SELECT id FROM campaigns WHERE org_id=? AND lower(name)=lower(?)", [req.user.orgId, t.campaign.name]);
    t.existingCampaignId = existing ? existing.id : null;
  }
  res.json({
    templates,
    definition: "A template stands up the campaign, its public page and a plan of dated reminders. Every step is a task for somebody here. Steward sends none of them.",
  });
}));

// EMAIL-1 — the same path starts an EMAIL campaign from one of the org's email
// templates when the body names `templateId` (emailCompose.campaignFromTemplate).
// Anybody who can write may start a draft that way; it sends nothing, and a
// person who is not an admin then asks an admin to approve it. The
// campaign-page starters below stay admin-only.
function adminUnlessEmailTemplate(req, res, next) {
  if (req.body && req.body.templateId) return next();
  return requireAdmin(req, res, next);
}
app.post("/campaigns/from-template", requireAuth, adminUnlessEmailTemplate, checkWriteAccess, wrap(async (req, res) => {
  if (req.body && req.body.templateId) return require("../server/mail/emailCompose").campaignFromTemplate(req, res, { run, uuid, actor });
  const CP = await campaignPageMod();
  const orgId = req.user.orgId;
  const today = orgToday(await orgTz(orgId));                    // ORG_TZ_SEAM_OK
  // `req.user` carries no org slug, and the public URL below is the one thing
  // somebody copies straight out of this response.
  const [org] = await query("SELECT name, org_slug FROM orgs WHERE id=?", [orgId]);
  const orgName = await donorFacingOrgName(orgId, org?.name || "");
  const plan = CP.planFor(req.body?.template, { today, orgName });
  if (!plan) return res.status(400).json({ error: "That is not a template.", code: "unknown_template" });

  // ONE CAMPAIGN PER TEMPLATE PER YEAR. Pressing the button twice is the
  // likeliest thing to happen to this route, and two GivingTuesday 2026
  // campaigns is two thermometers measuring the same money.
  const [clash] = await query(
    "SELECT id FROM campaigns WHERE org_id=? AND lower(name)=lower(?)", [orgId, plan.campaign.name]);
  if (clash) {
    return res.status(409).json({ error: `${plan.campaign.name} already exists.`, code: "already_exists", campaignId: clash.id });
  }

  const goal = req.body?.goalAmount != null && req.body.goalAmount !== ""
    ? parseFloat(req.body.goalAmount) : null;
  if (goal != null && (!Number.isFinite(goal) || goal < 0)) {
    return res.status(400).json({ error: "A goal is a number of dollars, or nothing at all." });
  }

  const campaignId = newId("camp");
  await run(
    `INSERT INTO campaigns (id, org_id, name, type, status, goal_amount, start_date, end_date, donor_facing_name, goal_progress_public)
     VALUES (?,?,?,'appeal','draft',?,?::date,?::date,?,TRUE)`,
    [campaignId, orgId, plan.campaign.name, goal, plan.campaign.startDate, plan.campaign.endDate, plan.campaign.name]);

  // THE PAGE. A starter widget list, published straight away — a campaign page
  // that exists only as a draft is a campaign page nobody can give through, and
  // "ten minutes" is the whole promise.
  const slug = await uniqueGivingPageSlug(orgId, slugifyGivingPage(plan.page.slug));
  const pageId = newId("gp");
  const widgets = [
    { type: "hero", heading: plan.page.headline, sub: "", image: null, size: "standard" },
    { type: "richtext", blocks: plan.page.story.split("\n\n").filter(Boolean).map(t => ({ type: "p", text: t })), hint: plan.page.hint },
    { type: "countdown", heading: "" },
    { type: "matchchallenge" },
    { type: "recentgifts", count: 8, showAmounts: false, heading: "Recent gifts" },
  ];
  await run(
    `INSERT INTO giving_pages
       (id, org_id, slug, title, goal_amount, story, status, campaign_id, is_campaign_page,
        form_position, published, published_at, draft, draft_updated_at, created_by, created_by_name,
        form_config)
     VALUES (?,?,?,?,?,?,?,?,TRUE,'top',?::jsonb,NOW(),?::jsonb,NOW(),?,?,?::jsonb)`,
    // SAFE-2 item 1: written and ready, but a Draft until someone presses Publish.
    [pageId, orgId, slug, plan.page.title, goal, plan.page.story, PL.NEW_PAGE_STATUS, campaignId,
     JSON.stringify(widgets), JSON.stringify(widgets), actor(req).id, actor(req).name,
     JSON.stringify(plan.formConfig)]);
  // EDITOR-1 · THERE IS ALWAYS A PHOTO: the new page's cover is one of
  // Steward's, matched to the org's mission, until somebody replaces it.
  const pagePic = await require("./stockPhotos").stockPictureForOrg(orgId, pageId);
  if (pagePic) await run(`UPDATE giving_pages SET image_url = ?, image_meta = ?::jsonb WHERE id = ? AND org_id = ?`,
    [pagePic.url, JSON.stringify({ alt: pagePic.alt, fx: pagePic.fx, fy: pagePic.fy, stock: true }), pageId, orgId]);

  // THE PLAN. Dated tasks, unassigned: whoever picks one up owns it, which is
  // how a two-person shop actually divides a fortnight.
  const steps = [];
  for (const s of plan.steps) {
    const id = newId("t");
    await run(
      `INSERT INTO tasks (id, org_id, title, due, priority, type, done, campaign_id, created_by, created_by_name)
       VALUES (?,?,?,?,'medium',?,0,?,?,?)`,
      [id, orgId, s.title, s.due, s.type || "donor", campaignId, actor(req).id, actor(req).name]);
    steps.push({ id, title: s.title, due: s.due, detail: s.detail, type: s.type || "donor" });
  }

  req.audit.entity("campaign", campaignId, plan.campaign.name);
  req.audit.action(`started ${plan.label} from a template`);
  res.status(201).json({
    campaignId, pageId, slug,
    publicUrl: `${publicAppUrl()}/give/${encodeURIComponent(org?.org_slug || "")}/${slug}`,
    campaign: plan.campaign, steps,
    sentence: `${plan.campaign.name} is live, with a page donors can give through and ${steps.length} dated reminders. Nothing has been sent.`,
  });
}));

// THE PLAN, READ BACK. The same tasks, in date order, with whether they are
// done — so the campaign screen shows a plan rather than a list of tasks mixed
// in with everything else somebody has to do this fortnight.
app.get("/campaigns/:id/plan", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [c] = await query("SELECT id, name, start_date, end_date FROM campaigns WHERE id=? AND org_id=?", [req.params.id, orgId]);
  if (!c) return res.status(404).json({ error: "not_found" });
  const rows = await query(
    `SELECT id, title, due, done, type, assigned_to_name FROM tasks
      WHERE org_id=? AND campaign_id=? AND voided_at IS NULL
      ORDER BY due ASC NULLS LAST, id ASC`, [orgId, req.params.id]);
  const today = orgToday(await orgTz(orgId));                    // ORG_TZ_SEAM_OK
  res.json({
    campaignId: c.id, campaignName: c.name,
    steps: rows.map(r => ({
      id: r.id, title: r.title, due: r.due, done: r.done === 1,
      type: r.type, owner: r.assigned_to_name || null,
      // Brass, not red: an overdue step is "look here", and red is only for a
      // destructive confirm.
      late: r.done !== 1 && !!r.due && r.due < today,
    })),
    definition: "The steps this campaign's plan put on somebody's list. Each one is a task here; Steward sends nothing.",
  });
}));

// THE MATCHING CHALLENGE. Entered by a person, shown only once entered, and
// cleared by sending nothing.
app.put("/campaigns/:id/match", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [c] = await query("SELECT id, name FROM campaigns WHERE id=? AND org_id=?", [req.params.id, orgId]);
  if (!c) return res.status(404).json({ error: "not_found" });
  const raw = req.body?.matchCents;
  if (raw === null || raw === "" || raw === undefined) {
    await run(`UPDATE campaigns SET match_cents=NULL, match_sponsor=NULL, match_started_at=NULL WHERE id=? AND org_id=?`,
      [req.params.id, orgId]);
    return res.json({ match: null, sentence: "The matching challenge is off. The page stops mentioning it." });
  }
  const cents = Number(raw);
  if (!Number.isInteger(cents) || cents <= 0) {
    return res.status(400).json({ error: "A match is a whole number of cents above zero, or nothing at all." });
  }
  const sponsor = String(req.body?.sponsor || "").trim().slice(0, 120) || null;
  // THE CLOCK STARTS WHEN THE MATCH DOES, and an existing one keeps its own
  // start: money that arrived before anybody promised to double it was never
  // part of the promise, and re-saving the sponsor's name must not re-claim it.
  await run(
    `UPDATE campaigns SET match_cents=?, match_sponsor=?, match_started_at=COALESCE(match_started_at, NOW())
      WHERE id=? AND org_id=?`, [cents, sponsor, req.params.id, orgId]);
  const CP = await campaignPageMod();
  res.json({
    match: { potCents: cents, sponsor },
    sentence: CP.matchSentence({ matchCents: cents, raisedSinceMatchCents: 0, sponsor: sponsor || "" }),
    definition: CP.MATCH_DEFINITION,
  });
}));

app.post("/forms/:id/event", donateLimiter, wrap(async (req, res) => {
  const kind = String(req.body && req.body.kind || "");
  if (!["view", "start"].includes(kind)) {
    return res.status(400).json({ error: "bad_event", code: "bad_event" });
  }
  const [page] = await query("SELECT id, org_id, status FROM giving_pages WHERE id=?", [req.params.id]);
  // An unknown or archived form counts nothing, and answers 204 either way: this is
  // called from a public page and must never leak whether an id exists.
  if (!page || page.status !== "active") return res.status(204).end();
  const variant = req.body && (req.body.variant === "b" ? "b" : req.body.variant === "a" ? "a" : null);
  await bumpFormEvent(page.org_id, page.id, kind === "view" ? "views" : "starts", { variant })
    .catch(e => console.error("[forms] counting a " + kind + ":", e.message));
  // NO BODY, EVER. There is nothing to tell the page, and a response with content
  // is a response somebody will eventually read something into.
  res.status(204).end();
}));

// GET /giving-pages/:id/funnel — the numbers, each with its definition.
app.get("/giving-pages/:id/funnel", requireAuth, wrap(async (req, res) => {
  const F = await formConfigMod();
  const pg = await givingPageOr404(req.params.id, req.user.orgId);
  if (!pg) return res.status(404).json({ error: "not_found" });
  const days = Math.max(1, Math.min(365, Number(req.query.days) || 90));
  const org = await orgTz(req.user.orgId);
  const today = orgToday(org);                                         // ORG_TZ_SEAM_OK
  const from = orgTime.addDays(today, -(days - 1));
  const rows = await query(
    `SELECT variant, COALESCE(SUM(views),0)::int AS views, COALESCE(SUM(starts),0)::int AS starts,
            COALESCE(SUM(completions),0)::int AS completions, COALESCE(SUM(completed_cents),0)::bigint AS cents
       FROM form_events WHERE org_id=? AND form_id=? AND day >= ? AND day <= ?
      GROUP BY variant`, [req.user.orgId, pg.id, from, today]);
  const pick = v => {
    const r = rows.find(x => (x.variant || null) === v) || {};
    return F.funnelFor({ views: r.views, starts: r.starts, completions: r.completions,
                         completedCents: Number(r.cents || 0) });
  };
  // The whole form is every variant together — an A/B splits the SAME traffic, so
  // the total is what the org actually received.
  const all = F.funnelFor(rows.reduce((acc, r) => ({
    views: acc.views + Number(r.views || 0), starts: acc.starts + Number(r.starts || 0),
    completions: acc.completions + Number(r.completions || 0),
    completedCents: acc.completedCents + Number(r.cents || 0),
  }), { views: 0, starts: 0, completions: 0, completedCents: 0 }));
  const ab = pg.ab_test && typeof pg.ab_test === "object" ? pg.ab_test : null;
  const a = pick("a"), b = pick("b");
  res.json({
    formId: pg.id, formTitle: pg.title, from, to: today, days,
    funnel: all,
    money: { completed: toDollars(all.completedCents),
             averageGift: all.averageGiftCents == null ? null : toDollars(all.averageGiftCents) },
    // EVERY FIGURE CARRIES ITS DEFINITION, one string from the registry to the
    // hover — never a copy (BUILD-86 C.3).
    metrics: F.FUNNEL_METRICS,
    definitions: Object.fromEntries(F.FUNNEL_METRICS.map(m => [m.key, m.definition])),
    // A clamped figure is SAID, so a reader knows they are looking at a floor.
    note: all.clamped
      ? "Some counts arrived out of order, so these are a floor rather than an exact figure."
      : null,
    abTest: ab ? {
      running: ab.running !== false, b: ab.b || null,
      minViews: F.AB_MIN_VIEWS,
      a, bFunnel: b,
      verdict: F.abVerdict(a, b),
    } : null,
    // NOTHING ABOUT WHO, and the screen says so rather than leaving somebody to
    // wonder what Steward knows about their donors' browsing.
    privacyNote: "Steward counts how many times this form was opened and finished. "
      + "It records nothing about who opened it, no names, no addresses, no cookies.",
  });
}));

// PUT /giving-pages/:id/ab-test — start, change or stop a test.
app.put("/giving-pages/:id/ab-test", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const F = await formConfigMod();
  const pg = await givingPageOr404(req.params.id, req.user.orgId);
  if (!pg) return res.status(404).json({ error: "not_found" });
  const orgFundIds = await orgFundIdsFor(req.user.orgId);
  const v = F.validateAbTest(req.body && req.body.abTest === undefined ? null : req.body.abTest, { orgFundIds });
  if (!v.ok) return res.status(400).json({ error: v.errors[0].message, code: "bad_ab_test", errors: v.errors });
  await run("UPDATE giving_pages SET ab_test=?, updated_at=NOW() WHERE id=? AND org_id=?",
    [v.test ? JSON.stringify(v.test) : null, pg.id, req.user.orgId]);
  res.json({ formId: pg.id, abTest: v.test, fields: F.AB_FIELDS, minViews: F.AB_MIN_VIEWS });
}));

// ── BUILD-102 (Steward Give) Part 4 — THE EMBED ────────────────────────────
// One public read, by FORM ID, so `embed.js` needs nothing but the id the org
// pasted into its own page. It is the same payload shape the giving page's own
// public route returns — the same `formSpec`, the same theme — because an embedded
// form that differed from the hosted one would be a second product.
//
// AN ARCHIVED FORM ANSWERS 200 WITH `closed: true`, NOT 404. The embed is sitting
// on somebody else's website: a 404 there renders as a broken box or a console
// error on a page the org is judged by, where a quiet "this form is closed" line
// is the truth and costs them nothing.
app.get("/forms/:id/public", wrap(async (req, res) => {
  const F = await formConfigMod();
  const [page] = await query(
    `SELECT gp.*, o.id AS org_id, o.name AS org_name, o.org_slug, o.cover_fees_enabled, o.receipts_enabled,
            o.form_upsell_threshold_cents, o.form_upsell_monthly_cents,
            o.fee_rate_card_pct, o.fee_rate_card_flat_cents,
            o.fee_rate_ach_pct, o.fee_rate_ach_flat_cents, o.fee_rate_ach_cap_cents,
            ${GIVE_THEME_COLS}
       FROM giving_pages gp
       JOIN orgs o ON o.id = gp.org_id
       LEFT JOIN portal_settings ps ON ps.org_id = o.id
      WHERE gp.id = ?`, [req.params.id]);
  // An id that never existed is a 404 — there is nothing honest to render for it.
  if (!page) return res.status(404).json({ error: "form_not_found" });
  const orgName = await donorFacingOrgName(page.org_id, page.org_name || "").catch(() => page.org_name || "");
  if (page.status !== "active") {
    return res.json({
      closed: true,
      // Enough to render the line in the org's own colours rather than Steward's.
      org: { name: orgName, slug: page.org_slug, theme: giveThemePayload(page) },
      message: page.status === "draft" ? PL.DRAFT_PUBLIC_SENTENCE : "This form is closed.",   // SAFE-2: a Draft is not live yet, not closed
    });
  }
  const funds = await query("SELECT id, name FROM fin_funds WHERE org_id=? AND retired_at IS NULL ORDER BY name ASC", [page.org_id]);
  res.json({
    closed: false,
    org: { name: orgName, slug: page.org_slug,
           coverFeesEnabled: page.cover_fees_enabled !== false,
           // GIVE-2 §5 — the org's own rate, so the sentence under the box is
           // this organisation's number rather than a constant copied into two
           // client files (`coverFeePayload`, server.js).
           ...(await coverFeePayload(page)),
           theme: giveThemePayload(page) },
    form: {
      id: page.id, slug: page.slug, title: page.title,
      // BUILD-102 Part 6 — the variant the caller was assigned. The SPLIT is the
      // page's (a cookie it sets itself); the SPEC for each side comes from here,
      // through one function, so A and B cannot drift into two forms.
      spec: await withSmartAmounts(
        F.specForVariant(page.form_config, page.ab_test, req.query.v,
          { funds: funds.map(f => ({ id: f.id, name: f.name })), orgName }),
        { orgId: page.org_id, givingPageId: page.id, personalToken: req.query.reconnect || req.query.r || null }),
      abRunning: !!(page.ab_test && page.ab_test.running !== false && page.ab_test.b),
      upsellThresholdCents: page.form_upsell_threshold_cents != null
        ? Number(page.form_upsell_threshold_cents)
        : F.UPSELL_DEFAULT_THRESHOLD_CENTS,
      // GIVE-2 §6 — null means "a third of the gift", which is what every org
      // had before this build.
      upsellMonthlyCents: page.form_upsell_monthly_cents != null
        ? Number(page.form_upsell_monthly_cents) : null,
    },
  });
}));

// GET /giving-pages/:id/embed — the two snippets, for Settings. Generated HERE so
// the script URL, the id and the fallback cannot drift from each other in three
// places of copy (the BUILD-95 registry lesson, applied to two lines of HTML).
app.get("/giving-pages/:id/embed", requireAuth, requireAdmin, wrap(async (req, res) => {
  const pg = await givingPageOr404(req.params.id, req.user.orgId);
  if (!pg) return res.status(404).json({ error: "not_found" });
  const base = publicAppUrl();
  if (pg.page_kind === MP.KIND) {
    const [o] = await query("SELECT org_slug FROM orgs WHERE id=?", [req.user.orgId]);
    const url = `${base}${publicPathOf(pg, o.org_slug)}`;
    return res.json({ pageId: pg.id, status: pg.status, url, previewUrl: url,
      iframe: `<iframe src="${url}" width="100%" height="1100" style="border:0" title="Membership" loading="lazy"></iframe>` });
  }
  if (pg.page_kind === VP.KIND) {
    // A volunteer page embeds as itself: the form posts to Steward, never to the site it sits on.
    const [o] = await query("SELECT org_slug FROM orgs WHERE id=?", [req.user.orgId]);
    const url = `${base}/volunteer-page/${o.org_slug}/${pg.slug}`;
    return res.json({ pageId: pg.id, status: pg.status, url, previewUrl: url,
      iframe: `<iframe src="${url}" width="100%" height="1100" style="border:0" title="Volunteer sign-up" loading="lazy"></iframe>` });
  }
  res.json({
    pageId: pg.id, status: pg.status,
    // ONE LINE, which is the whole promise of the product's first page.
    script: `<script src="${base}/embed.js" data-form="${pg.id}"></script>`,
    // The fallback, for a site that refuses third-party script tags (a Squarespace
    // or Wix plan without code injection). It cannot self-size, so it carries a
    // height somebody may change.
    iframe: `<iframe src="${base}/embed/${pg.id}" width="100%" height="720" style="border:0" `
      + `title="Donation form" loading="lazy"></iframe>`,
    previewUrl: `${base}/embed/${pg.id}`,
    // NO CARD FIELD EVER LIVES ON THE ORG'S SITE, and the screen says so rather
    // than leaving somebody to wonder what their PCI exposure is.
    note: "Payment always finishes on Stripe's own page. No card details are ever "
      + "typed on your website, and the form cannot read the page it sits on.",
  });
}));

// The org's own funds, which is what makes "a fund from another org is refused"
// a fact rather than a hope (BUILD-37 B9: the caller does not get to assert what
// it owns).
async function orgFundIdsFor(orgId) {
  return (await query("SELECT id FROM fin_funds WHERE org_id=?", [orgId])).map(r => r.id);
}
async function orgFundsForSpec(orgId) {
  return query("SELECT id, name FROM fin_funds WHERE org_id=? ORDER BY name ASC", [orgId]);
}

// GET /giving-pages/:id/form — the stored config, the spec the editor renders,
// and the registry the editor's own labels come from (never a copy of them).
app.get("/giving-pages/:id/form", requireAuth, requireAdmin, wrap(async (req, res) => {
  const F = await formConfigMod();
  const pg = await givingPageOr404(req.params.id, req.user.orgId);
  if (!pg) return res.status(404).json({ error: "not_found" });
  const funds = await orgFundsForSpec(req.user.orgId);
  const [org] = await query("SELECT name FROM orgs WHERE id=?", [req.user.orgId]);
  const orgName = await donorFacingOrgName(req.user.orgId, (org && org.name) || "").catch(() => (org && org.name) || "");
  res.json({
    pageId: pg.id, pageTitle: pg.title, pageSlug: pg.slug, status: pg.status,
    config: F.normalizeFormConfig(pg.form_config, { orgFundIds: funds.map(f => f.id) }),
    // THE SAME SPEC THE DONOR GETS, through the SAME function — including the
    // A/B, so an admin running a test can preview either side with `?v=b` and the
    // preview is still the donor's own form rather than a near-copy of it.
    //
    // Part 6 broke this for one commit: the public read moved to `specForVariant`
    // (which stamps `variant`) while this one stayed on `formSpec`, and the
    // byte-identical guard in build102-form-config §5 caught the divergence
    // immediately. That is the guard doing exactly what it was written for.
    spec: F.specForVariant(pg.form_config, pg.ab_test, req.query.v, { funds, orgName }),
    abTest: pg.ab_test || null,
    funds: funds.map(f => ({ id: f.id, name: f.name })),
    // The registry, so the editor's copy is ONE string from here to the screen.
    designationModes: F.DESIGNATION_MODES,
    questionTypes: F.QUESTION_TYPES,
    frequencies: F.FREQUENCIES,
    limits: F.LIMITS,
    defaults: F.DEFAULT_CONFIG,
  });
}));

// PUT /giving-pages/:id/form — save it. The validator is the SAME one the editor
// read, so a field the editor offered cannot be a field the server refuses.
app.put("/giving-pages/:id/form", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const F = await formConfigMod();
  const pg = await givingPageOr404(req.params.id, req.user.orgId);
  if (!pg) return res.status(404).json({ error: "not_found" });
  const orgFundIds = await orgFundIdsFor(req.user.orgId);
  const v = F.validateFormConfig(req.body && req.body.config, { orgFundIds });
  // EVERY BAD FIELD IS NAMED, not just the first — an editor that reports one
  // problem at a time makes somebody press save five times to learn five things.
  if (!v.ok) return res.status(400).json({ error: v.errors[0].message, code: "bad_form_config", errors: v.errors });

  await run("UPDATE giving_pages SET form_config=?, updated_at=NOW() WHERE id=? AND org_id=?",
    [JSON.stringify(v.config), pg.id, req.user.orgId]);

  // A CUSTOM QUESTION IS A CUSTOM FIELD ON THE PERSON, created here so an answer
  // is queryable in the report builder like any other field (Part 3 writes the
  // answers). Created, never renamed and never deleted: a field somebody already
  // answered is data, and a form edit must not take it away.
  const failedQuestions = [];
  // `custom_field_defs` is the BUILD-78 table the report builder reads
  // (`rbCustomDefs`), keyed by `key` — NOT the older `custom_fields`, which has
  // no key column at all and which nothing in the report builder can see. A
  // question written into the wrong table would be an answer nobody can filter
  // on, which is the whole promise of Part 3.
  //
  // AND THE ENTITY IS `donor`, NOT `person`. `CF_ENTITIES` is ["donor","gift"]
  // and reportBuilder's people entity declares `custom: { entity: "donor" }`, so
  // `person` would have stored a definition the catalogue cannot see — a field
  // that exists and is invisible, which is worse than one that does not exist.
  // The suite caught it by asking the catalogue rather than trusting the insert.
  const created = [];
  for (const q of v.config.questions) {
    const [existing] = await query(
      "SELECT id FROM custom_field_defs WHERE org_id=? AND entity='donor' AND key=?", [req.user.orgId, q.key]);
    if (existing) continue;
    const t = F.questionType(q.type);
    const [maxPos] = await query(
      "SELECT MAX(position) AS mp FROM custom_field_defs WHERE org_id=? AND entity='donor'", [req.user.orgId]);
    const id = newId("cfd");
    try {
      await run(
        `INSERT INTO custom_field_defs (id,org_id,entity,key,label,type,options,position,created_by,created_by_name,created_source)
         VALUES (?,?,'donor',?,?,?,?,?,?,?,'donation_form')`,
        [id, req.user.orgId, q.key, q.label, t ? t.cfType : "text",
         JSON.stringify(q.options || []), Number((maxPos && maxPos.mp) || 0) + 1,
         actor(req).id, actor(req).name]);
      created.push({ key: q.key, label: q.label, type: t ? t.cfType : "text" });
    } catch (e) {
      // A field that cannot be created is a question whose answers would go
      // nowhere, so it is REPORTED rather than swallowed — the form still saves,
      // because refusing the whole save over one field would lose her other work.
      console.error("[form] custom field for question", q.key, e.message);
      failedQuestions.push({ key: q.key, label: q.label, why: e.message });
    }
  }

  const funds = await orgFundsForSpec(req.user.orgId);
  const [org] = await query("SELECT name FROM orgs WHERE id=?", [req.user.orgId]);
  const orgName = await donorFacingOrgName(req.user.orgId, (org && org.name) || "").catch(() => (org && org.name) || "");
  res.json({
    pageId: pg.id, config: v.config,
    spec: F.formSpec(v.config, { funds, orgName }),
    customFieldsCreated: created,
    // Said out loud rather than swallowed (BUILD-37 H2).
    questionsWithoutAField: failedQuestions,
  });
}));

app.get("/giving-pages/:id/page", requireAuth, requireAdmin, wrap(async (req, res) => {
  const pg = await givingPageOr404(req.params.id, req.user.orgId);
  if (!pg) return res.status(404).json({ error: "not_found" });
  const { DEFAULT_FORM_POSITION, normalizeFormPosition, typesForSurface } = await widgetMod();
  res.json({
    draft: Array.isArray(pg.draft) ? pg.draft : null,
    published: Array.isArray(pg.published) ? pg.published : null,
    draftUpdatedAt: pg.draft_updated_at, publishedAt: pg.published_at,
    formPosition: normalizeFormPosition(pg.form_position) || DEFAULT_FORM_POSITION,
    // So the editor can name what she is arranging rather than saying "portal".
    pageTitle: pg.title, pageSlug: pg.slug,
    // VOL-PAGE-1: the page's kind picks its surface, its palette and its templates.
    pageKind: surfaceOf(pg), surface: surfaceOf(pg), status: pg.status,
    // The palette the editor may offer for THIS surface, from the one registry.
    widgetTypes: typesForSurface(surfaceOf(pg)),
    starters: Object.entries(startersOf(pg)).map(([key, st]) => ({ key, label: st.label, blurb: st.blurb || "" })),
    // GIVE-EDIT-1: the page's own fields, live and drafted, beside the blocks.
    ...(await pageSettingsPayload(pg, req.user.orgId)),
    ...(await require("../server/give/takesGifts").takesGiftsPayload({ query }, req.user.orgId, surfaceOf(pg))),   // FLOWS-8 (W-35)
  });
}));

// ── GIVE-EDIT-1 · THE PAGE'S OWN FIELDS, DRAFTED ─────────────────────────
async function orgIdsFor(orgId) {
  const [funds, camps] = await Promise.all([
    query("SELECT id, name FROM fin_funds WHERE org_id=? ORDER BY name", [orgId]),
    query("SELECT id, name FROM campaigns WHERE org_id=? ORDER BY name", [orgId]),
  ]);
  const D = await import("../shared/givingPageDesign.js");   // GIVE-3: the page's design rules
  return { funds, camps, D, orgFundIds: funds.map(f => String(f.id)), orgCampaignIds: camps.map(c => String(c.id)) };
}
async function pageSettingsPayload(pg, orgId) {
  const F = await formConfigMod();
  const ids = await orgIdsFor(orgId);
  const [o] = await query("SELECT org_slug FROM orgs WHERE id=?", [orgId]);
  const slug = o && o.org_slug;
  const draft = pg.draft_settings && typeof pg.draft_settings === "object" ? GPE.currentSettings(pg, F, ids.orgFundIds) : null;
  return {
    settings: GPE.settingsOf(pg, F, ids.orgFundIds),
    draftSettings: draft,
    formConfigured: !!(pg.form_config && typeof pg.form_config === "object" && Object.keys(pg.form_config).length),
    publicUrl: publicPathOf(pg, slug),
    funds: ids.funds, campaigns: ids.camps,
  };
}

// PUT /giving-pages/:id/page/settings — a DRAFT of the page's own fields. The
// live page does not change until somebody presses Publish.
app.put("/giving-pages/:id/page/settings", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const pg = await givingPageOr404(req.params.id, req.user.orgId);
  if (!pg) return res.status(404).json({ error: "not_found" });
  // FIX-41: a volunteer page has no Details rail, but it has a cover photo,
  // drafted and published the same way. Only the cover is taken from it.
  // PAGES-1: a volunteer or membership page drafts its cover and its theme
  // (design.theme) here too; its other gift fields do not apply.
  const volunteerCover = surfaceOf(pg) === VP.KIND || surfaceOf(pg) === MP.KIND;
  if (surfaceOf(pg) !== "give" && !volunteerCover) return res.status(400).json({ error: "not_a_giving_page" });
  const F = await formConfigMod();
  const ids = await orgIdsFor(req.user.orgId);
  const sent = (req.body && req.body.settings) || {};
  const patch = volunteerCover
    ? Object.fromEntries(["imageUrl", "imageData", "imageMeta", "design"].filter(k => sent[k] !== undefined).map(k => [k, sent[k]]))
    : { ...sent };
  // A new photo arrives as a data: URI and is stored through the same widget
  // validator every page photo goes through, so it becomes an asset path.
  if (patch.imageData) {
    const v = await validateWidget({ type: "image", image: patch.imageData, caption: "" }, req.user.orgId);
    if (v.error || !v.widget || !GPE.IMAGE_PATH.test(String(v.widget.image || ""))) return res.status(400).json({ error: (v && v.error) || "That photo could not be read.", errors: [{ field: "imageUrl", message: (v && v.error) || "That photo could not be read." }] });
    patch.imageUrl = v.widget.image;
  }
  delete patch.imageData;
  const base = GPE.currentSettings(pg, F, ids.orgFundIds);
  const v = GPE.validateSettings(base, patch, F, ids);
  if (!v.ok) return res.status(400).json({ error: v.errors[0].message, code: "bad_page_settings", errors: v.errors });
  // GIFTS-3 item 4: she set the form (a frequency, the amounts, a choice), so the
  // form she set is the page's form, even when its values happen to be Steward's
  // defaults. Without this the preview and Publish kept a never-set-up page's old
  // form (monthly first, an Annual button, the org's $10 to $500 ladder).
  if (sent.formSet === true || base.formSet === true) v.settings.formSet = true;
  // EDITOR-1: "stock" is believed only of a photo that IS one of Steward's.
  if (v.settings.imageMeta && v.settings.imageMeta.stock && !(await require("./stockPhotos").isStockUrl(req.user.orgId, v.settings.imageUrl))) delete v.settings.imageMeta.stock;
  await run(`UPDATE giving_pages SET draft_settings = ?, draft_updated_at = NOW(), updated_at = NOW() WHERE id = ? AND org_id = ?`,
    [JSON.stringify(v.settings), pg.id, req.user.orgId]);
  // FIX-41: a drafted cover is a pointer too, and its history says who saved
  // it. Until now only Publish wrote a row, so a cover saved and then replaced
  // before publishing left no trace of who had put it there.
  if ((base.imageUrl || "") !== (v.settings.imageUrl || "")) {
    await recordAssetPointerHistory(req.user.orgId, "giving_page.draft_image", pg.id, base.imageUrl || null, v.settings.imageUrl || null, req.user);
  }
  res.json({ ok: true, draftSettings: v.settings });
}));

// One version row: who put this on the page, and when.
async function addPageVersion(orgId, pageId, snapshot, who, restoredFrom = null) {
  const [m] = await query("SELECT COALESCE(MAX(number),0)::int AS n FROM giving_page_versions WHERE org_id=? AND page_id=?", [orgId, pageId]);
  const id = newId("gpv");
  await run(`INSERT INTO giving_page_versions (id, org_id, page_id, number, snapshot, restored_from, created_by, created_by_name)
             VALUES (?,?,?,?,?,?,?,?)`, [id, orgId, pageId, m.n + 1, JSON.stringify(snapshot), restoredFrom, who.id, who.name]);
  return { id, number: m.n + 1 };
}
// The first publish under the editor keeps what was live before it, so even
// the first edit can be undone.
async function ensureBaselineVersion(orgId, pg, snapshot) {
  const [c] = await query("SELECT COUNT(*)::int AS n FROM giving_page_versions WHERE org_id=? AND page_id=?", [orgId, pg.id || pg]);
  if (c.n) return;
  await addPageVersion(orgId, pg.id || pg, snapshot, { id: "system:give-edit-1-baseline", name: "As it was before" });
}
async function versionsFor(orgId, pageId) {
  const rows = await query(
    `SELECT v.id, v.number, v.created_at, v.restored_from, v.created_by, v.created_by_name, u.name AS user_name
       FROM giving_page_versions v LEFT JOIN users u ON u.id = v.created_by
      WHERE v.org_id = ? AND v.page_id = ? ORDER BY v.number DESC LIMIT 100`, [orgId, pageId]);
  return rows.map(r => ({ id: r.id, number: r.number, createdAt: r.created_at, restoredFrom: r.restored_from,
    baseline: r.created_by === "system:give-edit-1-baseline",
    byName: r.user_name || r.created_by_name || "Someone on your team" }));
}
async function versionPayload(orgId, pageId, id) {
  return (await versionsFor(orgId, pageId)).find(v => v.id === id) || null;
}

app.get("/giving-pages/:id/page/history", requireAuth, requireAdmin, wrap(async (req, res) => {
  const pg = await givingPageOr404(req.params.id, req.user.orgId);
  if (!pg) return res.status(404).json({ error: "not_found" });
  res.json({ versions: await versionsFor(req.user.orgId, pg.id) });
}));

// Restore puts an earlier version live again in one step. It is itself kept
// as a version, so a restore can be undone the same way.
app.post("/giving-pages/:id/page/history/:vid/restore", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const pg = await givingPageOr404(req.params.id, req.user.orgId);
  if (!pg) return res.status(404).json({ error: "not_found" });
  const [ver] = await query("SELECT * FROM giving_page_versions WHERE id=? AND org_id=? AND page_id=?", [req.params.vid, req.user.orgId, pg.id]);
  if (!ver) return res.status(404).json({ error: "not_found" });
  const snap = typeof ver.snapshot === "string" ? JSON.parse(ver.snapshot) : ver.snapshot;
  const st = snap.settings || {};
  const ids = await orgIdsFor(req.user.orgId);
  // A fund or campaign deleted since is left off rather than pointing nowhere.
  const fundId = st.fundId && ids.orgFundIds.includes(String(st.fundId)) ? st.fundId : null;
  const campaignId = st.campaignId && ids.orgCampaignIds.includes(String(st.campaignId)) ? st.campaignId : null;
  const widgets = Array.isArray(snap.widgets) ? snap.widgets : null;
  await run(`UPDATE giving_pages SET published = ?, draft = ?, form_position = COALESCE(?, form_position),
               title = ?, story = ?, image_url = ?, image_meta = ?::jsonb, show_goal = ?, goal_amount = ?, fund_id = ?, campaign_id = ?, form_config = ?,
               design = COALESCE(?::jsonb, design), draft_settings = NULL, published_at = NOW(), draft_updated_at = NOW(), updated_at = NOW()
             WHERE id = ? AND org_id = ?`,
    [widgets ? JSON.stringify(widgets) : null, widgets ? JSON.stringify(widgets) : null, snap.formPosition || null,
     st.title || pg.title, st.story || "", st.imageUrl || "", JSON.stringify(GPE.readImageMeta(st.imageMeta)), st.showGoal !== false, st.goalAmount != null ? st.goalAmount : null,
     fundId, campaignId, st.formConfig ? JSON.stringify(st.formConfig) : null,
     st.design ? JSON.stringify(ids.D.normalizeDesign(st.design)) : null, pg.id, req.user.orgId]);
  await recordAssetPointerHistory(req.user.orgId, "giving_page.published", pg.id,
    widgetPathsOrNull(pg.published), widgetPathsOrNull(widgets), req.user);
  const v = await addPageVersion(req.user.orgId, pg.id, snap, actor(req), ver.number);
  await pruneWidgetAssets(req.user.orgId);
  res.json({ ok: true, version: await versionPayload(req.user.orgId, pg.id, v.id) });
}));

app.put("/giving-pages/:id/page/draft", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const pg = await givingPageOr404(req.params.id, req.user.orgId);
  if (!pg) return res.status(404).json({ error: "not_found" });
  const { typesForSurface, normalizeFormPosition } = await widgetMod();

  const v = await validateWidgets(req.body?.widgets, req.user.orgId);
  if (v.error) return res.status(400).json({ error: "bad_widget", message: v.error });
  // THE SURFACE IS A FILTER AT BOTH ENDS. The palette offers what belongs here
  // and the server REFUSES the rest — a hand-rolled request cannot put My
  // Giving on a page a stranger opens from a flyer.
  const allowed = new Set(typesForSurface(surfaceOf(pg)));
  const stray = v.widgets.find(w => !allowed.has(w.type));
  if (stray) return res.status(400).json({ error: "wrong_surface",
    message: `A "${stray.type}" widget does not belong on a ${KIND_WORD[surfaceOf(pg)]} page.` });

  const pos = normalizeFormPosition(req.body?.formPosition ?? pg.form_position);
  await run(`UPDATE giving_pages SET draft = ?, draft_updated_at = NOW(), form_position = ?, updated_at = NOW()
             WHERE id = ? AND org_id = ?`,
    [JSON.stringify(v.widgets), pos, pg.id, req.user.orgId]);
  await recordAssetPointerHistory(req.user.orgId, "giving_page.draft", pg.id,
    widgetPathsOrNull(pg.draft), widgetPathsOrNull(v.widgets), req.user);
  await pruneWidgetAssets(req.user.orgId);
  res.json({ ok: true, draft: v.widgets, formPosition: pos });
}));

app.post("/giving-pages/:id/page/starter", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const pg = await givingPageOr404(req.params.id, req.user.orgId);
  if (!pg) return res.status(404).json({ error: "not_found" });
  const st = startersOf(pg)[req.body?.key];
  if (!st) return res.status(400).json({ error: "unknown_starter" });
  // Through the SAME validator every other draft goes through — a starter is
  // not a privileged path into the page.
  const v = await validateWidgets(await withStockPhotos(st.widgets, req.user.orgId, pg.id), req.user.orgId);
  if (v.error) return res.status(400).json({ error: "bad_widget", message: v.error });
  await run(`UPDATE giving_pages SET draft = ?, draft_updated_at = NOW(), updated_at = NOW()
             WHERE id = ? AND org_id = ?`, [JSON.stringify(v.widgets), pg.id, req.user.orgId]);
  // PAGES-1: a giving page's starter picks its layout too, as a draft.
  let draftSettings;
  if (st.design && surfaceOf(pg) === "give") {
    const F = await formConfigMod();
    const ids = await orgIdsFor(req.user.orgId);
    const base = GPE.currentSettings(pg, F, ids.orgFundIds);
    const sv = GPE.validateSettings(base, { design: st.design }, F, ids);
    if (sv.ok) {
      await run(`UPDATE giving_pages SET draft_settings = ? WHERE id = ? AND org_id = ?`, [JSON.stringify(sv.settings), pg.id, req.user.orgId]);
      draftSettings = sv.settings;
    }
  }
  res.json({ ok: true, draft: v.widgets, ...(draftSettings ? { draftSettings } : {}) });
}));

app.post("/giving-pages/:id/page/publish", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const pg = await givingPageOr404(req.params.id, req.user.orgId);
  if (!pg) return res.status(404).json({ error: "not_found" });
  // GIVE-EDIT-1: a publish carries the blocks, the page's own fields, or both.
  const hasBlocks = Array.isArray(pg.draft) && pg.draft.length > 0;
  const ds = pg.draft_settings && typeof pg.draft_settings === "object" ? pg.draft_settings : null;
  // SAFE-2 item 1: Publish on a Draft page makes it live, so it asks Stripe first.
  const goesLive = pg.status === "draft" && (pg.page_kind || "give") === "give";
  if (goesLive) {
    const no = await PL.publishRefusal({ query, run, stripeChargesEnabled }, req.user.orgId);
    if (no) return res.status(409).json(no);
  }
  if (!hasBlocks && !ds && !goesLive) return res.status(400).json({ error: "nothing_to_publish", sentence: await require("../server/give/nothingToPublish").nothingToPublish(query, req.user.orgId, pg.id) });   // FLOWS-16 item 6
  await ensureBaselineVersion(req.user.orgId, pg, GPE.snapshotOf(pg));
  if (goesLive) await run(`UPDATE giving_pages SET status = 'active', updated_at = NOW() WHERE id = ? AND org_id = ? AND status = 'draft'`, [pg.id, req.user.orgId]);
  if (hasBlocks) {
    await run(`UPDATE giving_pages SET published = draft, published_at = NOW(), updated_at = NOW()
               WHERE id = ? AND org_id = ?`, [pg.id, req.user.orgId]);
    await recordAssetPointerHistory(req.user.orgId, "giving_page.published", pg.id,
      widgetPathsOrNull(pg.published), widgetPathsOrNull(pg.draft), req.user);
  }
  if (ds) {
    const F = await formConfigMod();
    const ids = await orgIdsFor(req.user.orgId);
    const live = GPE.settingsOf(pg, F, ids.orgFundIds);
    const next = GPE.currentSettings(pg, F, ids.orgFundIds);
    // The form is written only when it changed, so a page that never had its
    // form set up keeps the form it always had after a headline edit.
    const formChanged = !GPE.sameJson(live.form, next.form) || ds.formSet === true;   // GIFTS-3: a form she set is written
    await run(`UPDATE giving_pages SET title = ?, story = ?, image_url = ?, image_meta = ?::jsonb, show_goal = ?, goal_amount = ?, fund_id = ?, campaign_id = ?,
                 form_config = CASE WHEN ? THEN ?::jsonb ELSE form_config END, design = ?::jsonb,
                 draft_settings = NULL, published_at = NOW(), updated_at = NOW()
               WHERE id = ? AND org_id = ?`,
      [next.title, next.story, next.imageUrl, JSON.stringify(GPE.readImageMeta(next.imageMeta)), next.showGoal !== false, next.goalAmount, next.fundId, next.campaignId,
       formChanged, JSON.stringify(next.form), JSON.stringify(ids.D.normalizeDesign(next.design)), pg.id, req.user.orgId]);
    if (live.imageUrl !== next.imageUrl) await recordAssetPointerHistory(req.user.orgId, "giving_page.image", pg.id, live.imageUrl || null, next.imageUrl || null, req.user);
  }
  const [after] = await query("SELECT * FROM giving_pages WHERE id = ? AND org_id = ?", [pg.id, req.user.orgId]);
  const v = await addPageVersion(req.user.orgId, pg.id, GPE.snapshotOf(after), actor(req));
  await pruneWidgetAssets(req.user.orgId);
  res.json({ ok: true, version: await versionPayload(req.user.orgId, pg.id, v.id) });
}));

app.post("/giving-pages/:id/page/revert", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const pg = await givingPageOr404(req.params.id, req.user.orgId);
  if (!pg) return res.status(404).json({ error: "not_found" });
  await run(`UPDATE giving_pages SET draft = published, draft_settings = NULL, draft_updated_at = NOW(), updated_at = NOW()
             WHERE id = ? AND org_id = ?`, [pg.id, req.user.orgId]);
  await recordAssetPointerHistory(req.user.orgId, "giving_page.draft", pg.id,
    widgetPathsOrNull(pg.draft), widgetPathsOrNull(pg.published), req.user);
  // The reverted-away draft's photos are no longer referenced by anything.
  await pruneWidgetAssets(req.user.orgId);
  res.json({ ok: true });
}));

// ── GIVE-EDIT-1 · THE ORG-WIDE DONATION FORM, IN THE SAME EDITOR ─────────
// /give/<org> is not a giving_pages row; its amounts are the two ladders on
// portal_settings. They are drafted, published and kept the same way, under
// the page id 'org_form'.
const ORG_FORM = "org_form";
const ladderOf = (raw, dflt) => {
  try { const a = typeof raw === "string" ? JSON.parse(raw) : raw; return Array.isArray(a) && a.length ? a.map(Number).sort((x, y) => x - y) : [...dflt]; }   // HONEST-2 item 5
  catch { return [...dflt]; }
};
async function orgFormRow(orgId) {
  await run(`INSERT INTO portal_settings (org_id) VALUES (?) ON CONFLICT (org_id) DO NOTHING`, [orgId]);
  const [ps] = await query(`SELECT ps.onetime_amounts, ps.monthly_amounts, ps.form_draft, ps.form_published_at, ps.display_name, o.name, o.org_slug
                              FROM portal_settings ps JOIN orgs o ON o.id = ps.org_id WHERE ps.org_id = ?`, [orgId]);
  const live = { onetimeAmounts: ladderOf(ps.onetime_amounts, GIVE_ONETIME_DEFAULT), monthlyAmounts: ladderOf(ps.monthly_amounts, GIVE_MONTHLY_DEFAULT) };
  const draft = ps.form_draft && typeof ps.form_draft === "object" ? { ...live, ...ps.form_draft } : null;
  return { ps, live, draft };
}
const orgFormSnapshot = live => ({ widgets: null, formPosition: null, settings: { onetimeAmounts: live.onetimeAmounts, monthlyAmounts: live.monthlyAmounts } });

app.get("/org-form/page", requireAuth, requireAdmin, wrap(async (req, res) => {
  const { ps, live, draft } = await orgFormRow(req.user.orgId);
  res.json({ surface: "orgform", pageKind: "orgform", pageTitle: String(ps.display_name || "").trim() || ps.name,
    publicUrl: `/give/${ps.org_slug}`, settings: live, draftSettings: draft, publishedAt: ps.form_published_at || null,
    draft: [], widgetTypes: [], starters: [] });
}));
app.put("/org-form/page/settings", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const { live, draft } = await orgFormRow(req.user.orgId);
  const v = GPE.validateOrgForm(draft || live, req.body && req.body.settings);
  if (!v.ok) return res.status(400).json({ error: v.errors[0].message, code: "bad_page_settings", errors: v.errors });
  await run(`UPDATE portal_settings SET form_draft = ? WHERE org_id = ?`, [JSON.stringify(v.settings), req.user.orgId]);
  res.json({ ok: true, draftSettings: v.settings });
}));
app.post("/org-form/page/publish", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const { live, draft } = await orgFormRow(req.user.orgId);
  if (!draft) return res.status(400).json({ error: "nothing_to_publish", sentence: await require("../server/give/nothingToPublish").nothingToPublish(query, req.user.orgId, ORG_FORM) });   // FLOWS-16 item 6
  await ensureBaselineVersion(req.user.orgId, ORG_FORM, orgFormSnapshot(live));
  await run(`UPDATE portal_settings SET onetime_amounts = ?, monthly_amounts = ?, form_draft = NULL, form_published_at = NOW() WHERE org_id = ?`,
    [JSON.stringify(draft.onetimeAmounts), JSON.stringify(draft.monthlyAmounts), req.user.orgId]);
  const v = await addPageVersion(req.user.orgId, ORG_FORM, orgFormSnapshot(draft), actor(req));
  res.json({ ok: true, version: await versionPayload(req.user.orgId, ORG_FORM, v.id) });
}));
app.post("/org-form/page/revert", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  await run(`UPDATE portal_settings SET form_draft = NULL WHERE org_id = ?`, [req.user.orgId]);
  res.json({ ok: true });
}));
app.get("/org-form/page/history", requireAuth, requireAdmin, wrap(async (req, res) => {
  res.json({ versions: await versionsFor(req.user.orgId, ORG_FORM) });
}));
app.post("/org-form/page/history/:vid/restore", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const [ver] = await query("SELECT * FROM giving_page_versions WHERE id=? AND org_id=? AND page_id=?", [req.params.vid, req.user.orgId, ORG_FORM]);
  if (!ver) return res.status(404).json({ error: "not_found" });
  const snap = typeof ver.snapshot === "string" ? JSON.parse(ver.snapshot) : ver.snapshot;
  const v0 = GPE.validateOrgForm({}, snap.settings || {});
  if (!v0.ok) return res.status(400).json({ error: v0.errors[0].message });
  await orgFormRow(req.user.orgId);
  await run(`UPDATE portal_settings SET onetime_amounts = ?, monthly_amounts = ?, form_draft = NULL, form_published_at = NOW() WHERE org_id = ?`,
    [JSON.stringify(v0.settings.onetimeAmounts), JSON.stringify(v0.settings.monthlyAmounts), req.user.orgId]);
  const v = await addPageVersion(req.user.orgId, ORG_FORM, snap, actor(req), ver.number);
  res.json({ ok: true, version: await versionPayload(req.user.orgId, ORG_FORM, v.id) });
}));

app.delete("/giving-pages/:id", requireAuth, requireAdmin, wrap(async (req, res) => {
  // FIX-41: a page with gifts, fundraisers or sign-ups is archived, never
  // deleted, whichever door asks (removal.js decides; POST /removals archives).
  const [pk] = await query("SELECT COALESCE(page_kind,'give') AS k FROM giving_pages WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
  if (pk) {
    const plan = await require("../server/removal/removal").plan(query, pk.k === "volunteer" ? "volunteer_page" : "giving_page", req.user.orgId, req.params.id);
    if (plan.mode === "archive") return res.status(409).json({ error: "page_in_use", message: plan.body });
  }
  const { changes } = await run("DELETE FROM giving_pages WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
  if (!changes) return res.status(404).json({ error: "Not found" }); // BUILD-75 B: a foreign/unknown id answers 404, never a false success — one answer everywhere
  res.json({ success: true });
}));

// One org lookup for every portal route: slug → org row + portal settings.
// Returns null for unknown slug OR a disabled portal (indistinguishable).
// FIX-20 Part 7: { membership: true } is the membership page's sign-in, which
// works whether or not the org's donor portal is on. It opens only the routes
// that pass it (request-link with a membership return path, verify of a
// membership link, give-default); every portal screen keeps the default.
async function portalOrgBySlug(slug, { membership = false } = {}) {
  if (!slug || typeof slug !== "string" || slug.length > 120) return null;
  const rows = await query(
    `SELECT o.*, ps.enabled AS portal_enabled, ps.display_name AS portal_display_name,
            COALESCE(ps.logo_url, ps.logo_data) AS portal_logo, COALESCE(ps.header_image_url, ps.header_image_data) AS portal_header_image,
            ps.primary_color, ps.accent_color, ps.footer_text AS portal_footer,
            ps.contact_email AS portal_contact, o.ein AS portal_ein,
            ps.powered_by, ps.min_recurring_cents, ps.network_listed,
            ps.background_tint, ps.button_color, ps.type_pairing, ps.card_style,
            ps.header_focal_x, ps.header_focal_y, ps.header_crop
     FROM orgs o ${membership ? "LEFT JOIN" : "JOIN"} portal_settings ps ON ps.org_id = o.id
     WHERE o.org_slug = ?${membership ? "" : " AND ps.enabled = true"}`, [slug]);
  return rows[0] || null;
}

// FIX-20 Part 7: where a membership sign-in link brings the member back to.
// Never an address from the request: the only answer is this org's own
// membership page, built here from the slug, or null.
function membershipReturnPath(slug, raw) {
  const own = `/give/${slug}?memberships`;
  return raw === own ? own : null;
}

function portalThemePayload(org) {
  const clean = (v, cap) => (typeof v === "string" ? v.slice(0, cap) : null);
  return {
    orgSlug: org.org_slug,
    displayName: clean(org.portal_display_name, 120) || displayNameCase(org.name),
    logo: org.portal_logo || org.logo_data || null,
    headerImage: org.portal_header_image || null,
    // BUILD-59 — normalized focal point (0..1, center default) honored by the
    // banner render via object-position. Clamped defensively.
    headerFocal: {
      x: Math.min(1, Math.max(0, Number(org.header_focal_x ?? 0.5) || 0.5)),
      y: Math.min(1, Math.max(0, Number(org.header_focal_y ?? 0.5) || 0.5)),
    },
    // BUILD-61 — non-destructive crop rect (or null → focal fallback).
    headerCrop: parseCrop(org.header_crop),
    ...portalCardTheme(org),
    footerText: clean(org.portal_footer, 500),
    contactEmail: clean(org.portal_contact, 200),
    einLine: require("../server/org/einLine").einLineOf(org.portal_ein),   // MONEY-4: orgs.ein, the one EIN
    poweredBy: org.powered_by === true,
    minRecurringCents: Number(org.min_recurring_cents) || 500,
    giveSlug: org.stripe_account_id ? org.org_slug : null, // R-6: reuse the existing public giving page
  };
}

async function portalAudit(orgId, donorId, email, action, req, meta) {
  await run(
    `INSERT INTO portal_audit_log (id,org_id,donor_id,email,action,ip,meta) VALUES (?,?,?,?,?,?,?)`,
    [newId("pal"), orgId, donorId || null, email || null, action,
     (req && req.ip) || null, meta ? JSON.stringify(meta) : null]
  ).catch(e => console.error("[portal] audit write failed:", e.message));
}

// The donor records a portal session may see: exact-email matches in THAT org
// only (P-6). Multiple records for one email all belong to the session.
async function portalDonorsFor(orgId, email) {
  return query(
    `SELECT * FROM donors WHERE org_id = ? AND LOWER(email) = ? AND deleted_at IS NULL ORDER BY created_at ASC`,
    [orgId, String(email).toLowerCase()]);
}

// ── Session middleware (P-4) ───────────────────────────────────────────────
// Cookie-only. A staff JWT in Authorization is IGNORED here, exactly as the
// portal cookie is ignored by requireAuth — proven by the differential sweep.
const requirePortalSession = portalSession();
// FIX-20 Part 7: the membership page reads its member through this one, so a
// member signed in from the membership page is known there with the portal off.
const requireMembershipSession = portalSession({ membership: true });
function portalSession(opts = {}) { return (req, res, next) => {
  (async () => {
    const raw = parsePortalCookies(req)[PORTAL_COOKIE];
    if (!raw || raw.length > 300) return res.status(401).json({ error: "portal_auth" });
    const rows = await query(
      `SELECT * FROM portal_sessions WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > NOW()`,
      [sha256hex(raw)]);
    if (!rows.length) return res.status(401).json({ error: "portal_auth" });
    const sess = rows[0];
    const org = await portalOrgBySlug(req.params.orgSlug, opts);
    if (!org) return res.status(401).json({ error: "portal_auth" });
    if (sess.org_id) {
      // Tenant pinning: an org-scoped session is scoped to ONE org — a valid
      // session used against another org's slug is a 401, never a data leak (S-2).
      if (org.id !== sess.org_id) return res.status(401).json({ error: "portal_auth" });
      req.portal = { session: sess, org, email: sess.email };
    } else if (sess.donor_account_id && DONOR_ACCOUNTS_ENABLED) {
      // BUILD-46: an account-wide session (org_id NULL) opens an org's portal
      // ONLY when (a) the account holds an ACTIVE link to that org and (b) the
      // org is network-listed (an opted-out org keeps its standalone portal —
      // reachable by magic link — but is invisible to dashboard sessions).
      // The link's via_email drives the same donor resolution the org-scoped
      // path uses, so the org portal behaves identically either way.
      const links = await query(
        `SELECT via_email FROM donor_account_links
         WHERE account_id = ? AND org_id = ? AND unlinked_at IS NULL LIMIT 1`,
        [sess.donor_account_id, org.id]);
      if (!links.length || org.network_listed !== true) return res.status(401).json({ error: "portal_auth" });
      req.portal = { session: sess, org, email: links[0].via_email, accountId: sess.donor_account_id };
    } else {
      return res.status(401).json({ error: "portal_auth" });
    }
    run(`UPDATE portal_sessions SET last_seen_at = NOW() WHERE id = ?`, [sess.id]).catch(() => {});
    next();
  })().catch(next);
}; }

// ── Magic-link email ───────────────────────────────────────────────────────
async function sendPortalMagicLinkEmail(org, email, token, returnTo = null) {
  const theme = portalThemePayload(org);
  // FIX-20 Part 7: a membership sign-in lands back on the membership page it
  // was asked from (returnTo is only ever membershipReturnPath's answer). The
  // token rides the fragment either way, and the page POSTs it.
  const link = returnTo
    ? `${publicAppUrl()}${returnTo}#signin=${token}`
    : `${publicAppUrl()}/portal/${org.org_slug}/verify#token=${token}`; // fragment: never sent in Referer (S-4)
  const orgName = escHtmlWf(theme.displayName);
  const html = await brandEmailHeaderHtml(org.id) + `
    <div style="font-family:Georgia,'Times New Roman',serif;max-width:520px;margin:0 auto;padding:24px;color:#0f1a12;">
      <p>Here is your secure sign-in link for your ${returnTo ? "membership" : "giving history"} with ${orgName}:</p>
      <p style="text-align:center;margin:28px 0;">
        <a href="${link}" style="background:${theme.primary};color:${theme.primaryFg};text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:700;display:inline-block;">${returnTo ? "Back to membership" : "View my giving"}</a>
      </p>
      <p style="font-size:13px;color:#555;">This link works once and expires in 15 minutes. If you didn't request it, you can safely ignore this email.</p>
      ${theme.contactEmail ? `<p style="font-size:13px;color:#555;">Questions? Write to <a href="mailto:${escHtmlWf(theme.contactEmail)}">${escHtmlWf(theme.contactEmail)}</a>.</p>` : ""}
    </div>`;
  // BUILD-46 §1.1: magic-link sends ride the queued, failure-visible path
  // (retried on the tick, surfaced on /health) — no more console-only failure.
  // The stored html is final-rendered, so a retry resends it verbatim; a link
  // that expires before a retry lands is harmless (the donor re-requests).
  await sendDonorLifecycleEmail("magic_link", email, `Your sign-in link · ${theme.displayName}`, html, fromWithDisplayName(theme.displayName, DONOR_MAIL_ADDR())); // BUILD-64: org name in the inbox
}

// Donor-facing confirmation for every money mutation (R-8). Transactional —
// sent on the ORG's letterhead, no unsubscribe footer, suppression does not
// block it (a donor must always learn their schedule changed).
async function sendPortalMutationEmail(org, email, subject, bodyText) {
  if (!process.env.RESEND_API_KEY) return;
  const theme = portalThemePayload(org);
  const html = await brandEmailHeaderHtml(org.id) + `
    <div style="font-family:Georgia,'Times New Roman',serif;max-width:520px;margin:0 auto;padding:24px;color:#0f1a12;">
      <p>${escHtmlWf(bodyText)}</p>
      <p style="font-size:13px;color:#555;">You can review your giving anytime: <a href="${publicAppUrl()}/portal/${org.org_slug}">${escHtmlWf(theme.displayName)} donor portal</a>.</p>
      ${theme.contactEmail ? `<p style="font-size:13px;color:#555;">Questions? Write to <a href="mailto:${escHtmlWf(theme.contactEmail)}">${escHtmlWf(theme.contactEmail)}</a>.</p>` : ""}
    </div>`;
  try {
    // BUILD-88c C.1 — the org's own identity, resolved once.
    const ident = await orgSendingIdentity(org.id);
    const { error: sendErr } = await resend.emails.send({
      from: ident.from,
      ...(ident.replyTo ? { replyTo: ident.replyTo } : {}),
      to: email, subject: `${subject} · ${theme.displayName}`, html,
      _stewardOrgId: org.id, _stewardKind: "portal_change",   // MAIL-1: the org's mail policy applies
    });
    if (sendErr) console.error("[portal] mutation email error:", sendErr.message);
  } catch (e) { console.error("[portal] mutation email failed:", e.message); }
}

// ── §6.3 drift wire — cancel/pause → the org hears about it in minutes ─────
async function portalDriftAlert(org, donor, sub, action, detail) {
  try {
    const officers = await query(
      `SELECT id, name, email FROM users WHERE org_id = ? AND id = ?`, [org.id, donor.assigned_to || ""]);
    let officer = officers[0];
    if (!officer) {
      const admins = await query(
        `SELECT id, name, email FROM users WHERE org_id = ? AND role = 'admin' ORDER BY created_at ASC LIMIT 1`, [org.id]);
      officer = admins[0];
    }
    if (!officer) return;
    const verb = action === "recurring_cancel" ? "canceled" : "paused";
    const amt = sub.amount != null ? `$${Number(sub.amount).toLocaleString()}/${sub.interval || "month"}` : "a recurring gift";
    // High-priority task due TODAY, donor-linked — the "needs you today" item.
    // ORG_TZ_SEAM_OK — "today" here MUST be the ORG's civil date, because
    // /dashboard/today filters tasks with orgToday(org). This used to be
    // localDateKey(new Date()) (the PROCESS zone, UTC in prod), so a cancel
    // between UTC midnight and the org's midnight — 20:00–00:00 EDT — stamped
    // the task with TOMORROW's org date and the officer's day view did not
    // show it on the evening it was created. That is precisely the save window
    // this wire exists to open. Guarded under TZ=UTC in tests/date-seam.js §7.
    await run(
      `INSERT INTO tasks (id,org_id,title,due,priority,type,donor_id,assigned_to,assigned_to_name,created_by,created_by_name)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [newId("t"), org.id,
       `${donor.name} ${verb} their ${amt} recurring gift: reach out today`,
       orgToday(await orgTz(org.id)), "high", "donor", donor.id, officer.id, officer.name || "",
       "system:portal-drift", "Donor portal"]);
    const subj = `${donor.name} ${verb} their recurring gift`;
    // THREAD-2: the person and the monthly gift are links, one button opens
    // her. The detail used to print " Not set " where an em dash had been
    // codemodded out; it is in brackets now.
    const L = await ItemRefs.links(), base = publicAppUrl();
    const person = { kind: "person", id: donor.id, name: donor.name, email: donor.email };
    const body = `<p><strong>${L.refLinkHtml(person, base)}</strong> just ${verb} their ${L.refLinkHtml({ kind: "plan", id: sub.id, donorId: donor.id }, base, { label: amt })} recurring gift from the donor portal${detail ? " (" + escHtmlWf(detail) + ")" : ""}.</p>
      <p>A cancellation the org learns about in minutes is a save opportunity. Suggested next step: a personal call or note today, thank them for their giving, ask nothing, and learn what changed.</p>
      ${L.refButtonHtml(person, base)}`;
    await notifyUserOnce({
      org, userId: officer.id, email: officer.email,
      eventKey: `portal:${action}:${sub.id}`, channel: "portal_drift",
      prefKind: "portfolio_gifts", subject: subj, bodyHtml: body,
    });
  } catch (e) { console.error("[portal] drift alert:", e.message); }
}
app = routers.r1_3;

// ── Public: portal config (the login page's theme) ─────────────────────────
app.get("/portal/:orgSlug/config", wrap(async (req, res) => {
  const org = await portalOrgBySlug(req.params.orgSlug);
  if (!org) {
    // POLISH-4: a portal switched off still names the org and points to its
    // giving page (both already public on that page), never a bare refusal.
    const [o] = typeof req.params.orgSlug === "string" && req.params.orgSlug.length <= 120
      ? await query("SELECT name, org_slug FROM orgs WHERE org_slug = ?", [req.params.orgSlug]) : [];
    return res.status(404).json({ error: "portal_not_found", ...(o ? { orgName: o.name, give: `/give/${o.org_slug}` } : {}) });
  }
  // BUILD-54 §4 — the PUBLISHED page, resolved for public view. Null when the
  // org never published one (client renders the BUILD-45 fixed layout).
  // Public resolution carries ZERO donor data by construction: the mygiving
  // widget resolves to nothing (client shows a sign-in prompt) and the impact
  // widget resolves org-wide updates only.
  const page = await resolvePortalPagePublic(org);
  res.json({ theme: portalThemePayload(org), page });
}));

// ── P-1/P-2/P-3: request a magic link ──────────────────────────────────────
app.post("/portal/:orgSlug/request-link", portalLinkIpLimiter, portalLinkEmailLimiter, wrap(async (req, res) => {
  // FIX-20 Part 7: asked from the membership page, the link is a membership
  // link: it works with the portal off and brings the member back there.
  const returnTo = membershipReturnPath(req.params.orgSlug, req.body?.returnTo);
  const org = await portalOrgBySlug(req.params.orgSlug, { membership: !!returnTo });
  if (!org) return res.status(404).json({ error: "portal_not_found" });
  const email = String(req.body?.email || "").trim().toLowerCase();
  // P-2 — identical response AND timing for known and unknown emails: respond
  // first, do the lookup + send asynchronously.
  res.json({ received: true, message: "If we have this address on file, a sign-in link is on its way." });
  if (!email || email.length > 320 || !email.includes("@")) return;
  (async () => {
    const donors = await portalDonorsFor(org.id, email);
    await portalAudit(org.id, donors[0]?.id || null, email, "link_requested", req, { matched: donors.length > 0 });
    if (!donors.length) return;
    // Re-request invalidates any live prior link (P-1).
    await run(
      `UPDATE portal_magic_links SET superseded_at = NOW()
       WHERE org_id = ? AND email = ? AND used_at IS NULL AND superseded_at IS NULL
         AND purpose IN ('portal','membership')`, [org.id, email]);
    const token = crypto.randomBytes(32).toString("base64url"); // 256-bit CSPRNG
    await run(
      // GIVE-2 §4 — the purpose is stamped rather than defaulted, so the one
      // table's two kinds of link are explicit at both ends.
      `INSERT INTO portal_magic_links (id,org_id,email,token_hash,expires_at,requested_ip,purpose)
       VALUES (?,?,?,?, NOW() + INTERVAL '15 minutes', ?, ?)`,
      [newId("pml"), org.id, email, sha256hex(token), req.ip || null, returnTo ? "membership" : "portal"]);
    await sendPortalMagicLinkEmail(org, email, token, returnTo);
  })().catch(e => console.error("[portal] link request failed:", e.message));
}));


// ═══════════════════════════════════════════════════════════════════════════
//  GIVE-2 §4 · EXPRESS GIVING — A RETURNING DONOR GIVES IN ONE TAP
// ═══════════════════════════════════════════════════════════════════════════
//
// A donor who ticked "Remember me" has a payment method saved on THE ORG'S OWN
// Stripe account (the webhook wrote down which one). This is the path that lets
// them use it again without typing a card number, and the whole of its security
// model is: prove you still control the address the card was saved under.
//
//   1. POST /express/:orgSlug/request-link   an email, and the same answer for
//      every address whether or not Steward has it on file.
//   2. POST /express/:orgSlug/open           the link's token, consumed ONCE.
//      A POST and not a GET because consuming a single-use token is a change of
//      state, and every link in an email must survive GET and HEAD with zero
//      writes.
//   3. POST /express/:orgSlug/charge         the amount, against the saved
//      method, on the org's own account.
//
// WHY THE LINKS LIVE IN `portal_magic_links`. Expiry, single use and
// supersede-on-re-request are three things to get wrong and that table already
// gets them right. `purpose` keeps the two kinds apart at both ends: an express
// link can never open the portal and a portal link can never charge a card.
//
// WHAT STEWARD NEVER HAS. A card number, an expiry or a CVC, at any point in
// this flow. It holds Stripe's id for the customer and Stripe's id for the
// method, and the brand and last four digits so a person can recognise their
// own card. The charge is made by handing those ids back to Stripe.
//
// AND IT IS STILL ONE GIFT PATH. This route creates a PaymentIntent and nothing
// else. The gift is written by the same `/stripe/webhook` handler that writes
// every other online gift, from the same metadata, through `recordGift`. No
// second writer, and a redelivered event is still a no-op on the payment
// intent's id.

// A twenty-minute, signed, server-only claim that THIS browser just proved it
// controls the donor's email. Same HMAC construction as the recovery and
// reconnect tokens. It is deliberately not a cookie and not a session row: it
// buys exactly one thing (giving again to the org that saved the card) and it
// expires on its own, so there is nothing to revoke and nothing to leave behind.
const EXPRESS_SESSION_MINUTES = 20;
function signExpressSession(donorId, orgId) {
  const payload = Buffer.from(JSON.stringify({
    donorId, orgId, k: "express",
    exp: Math.floor(Date.now() / 1000) + EXPRESS_SESSION_MINUTES * 60,
  })).toString("base64url");
  const sig = crypto.createHmac("sha256", RECOVERY_SECRET).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}
function verifyExpressSession(token) {
  if (!token || typeof token !== "string" || !token.includes(".")) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = crypto.createHmac("sha256", RECOVERY_SECRET).update(payload).digest("base64url");
  const a = Buffer.from(sig), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const d = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (d.k !== "express" || !d.donorId || !d.orgId) return null;
    if (!Number.isFinite(d.exp) || d.exp * 1000 < Date.now()) return null;
    return d;
  } catch { return null; }
}

// The org, and the five rate columns the gross-up needs. One query, because a
// donation path is not a place to make two.
async function expressOrg(orgSlug) {
  const [org] = await query(
    `SELECT id, name, org_slug, plan, stripe_account_id, stripe_connected, cover_fees_enabled,
            fee_rate_card_pct, fee_rate_card_flat_cents,
            fee_rate_ach_pct, fee_rate_ach_flat_cents, fee_rate_ach_cap_cents
       FROM orgs WHERE org_slug = ?`, [orgSlug]);
  if (!org || !org.stripe_connected || !org.stripe_account_id) return null;
  return org;
}

// A donor is eligible for express giving when they have a saved method on THIS
// org's account. Matched on exact email, the one way this codebase links a
// person, and never on a name.
async function expressDonorByEmail(orgId, email) {
  // `donors` carries ONE name column and a salutation; there is no `first_name`
  // and the first cut of this query asked for one, which 500'd the whole open.
  const [d] = await query(
    `SELECT id, name, salutation, email, stripe_customer_id, express_pm_id, express_pm_brand,
            express_pm_last4, last_gift_amount
       FROM donors
      WHERE org_id = ? AND LOWER(email) = LOWER(?) AND deleted_at IS NULL
        AND stripe_customer_id IS NOT NULL AND express_pm_id IS NOT NULL
      ORDER BY updated_at DESC LIMIT 1`, [orgId, email]);
  return d || null;
}

app.post("/express/:orgSlug/request-link", portalLinkIpLimiter, portalLinkEmailLimiter, wrap(async (req, res) => {
  const org = await expressOrg(req.params.orgSlug);
  if (!org) return res.status(404).json({ error: "not_found" });
  const email = String(req.body?.email || "").trim().toLowerCase();
  // IDENTICAL RESPONSE AND IDENTICAL TIMING for an address on file and one that
  // is not — the portal's own P-2 rule. "We have no card for you" is a fact
  // about somebody else's giving that this route is not entitled to disclose.
  res.json({ received: true,
    message: "If there is a saved card for this address, a one-tap giving link is on its way." });
  if (!email || email.length > 320 || !email.includes("@")) return;
  (async () => {
    const donor = await expressDonorByEmail(org.id, email);
    if (!donor) return;
    await run(
      `UPDATE portal_magic_links SET superseded_at = NOW()
        WHERE org_id = ? AND email = ? AND used_at IS NULL AND superseded_at IS NULL
          AND purpose = 'express'`, [org.id, email]);
    const token = crypto.randomBytes(32).toString("base64url");   // 256-bit CSPRNG
    await run(
      `INSERT INTO portal_magic_links (id,org_id,email,token_hash,expires_at,requested_ip,purpose)
       VALUES (?,?,?,?, NOW() + INTERVAL '15 minutes', ?, 'express')`,
      [newId("pml"), org.id, email, sha256hex(token), req.ip || null]);
    await sendExpressLinkEmail(org, donor, token);
  })().catch(e => console.error("[give] express link request failed:", e.message));
}));

// THE LINK GOES TO THE APP, not to the API. A provider or a mail client follows
// an https link with no bearer token and lands on a page; the page then calls
// the API. (INT-OAUTH learned this the hard way in the other direction.)
async function sendExpressLinkEmail(org, donor, token) {
  if (!process.env.RESEND_API_KEY) return false;
  const decision = await donorMailDecision("express_link", donor.email, org.id, { donorId: donor.id });
  if (!decision.send) { console.log(`[give] express link refused (${decision.reason})`); return false; }
  const orgName = await donorFacingOrgName(org.id, org.name);
  const url = `${publicAppUrl()}/give/${encodeURIComponent(org.org_slug)}?express=${encodeURIComponent(token)}`;
  const first = String(donor.name || "").trim().split(/\s+/)[0] || "there";
  const card = donor.express_pm_last4
    ? `${donor.express_pm_brand ? displayNameCase(donor.express_pm_brand) : "card"} ending ${donor.express_pm_last4}`
    : "the card you saved";
  const body = `Hello ${first},\n\nHere is your one-tap giving link for ${orgName}. It uses the ${card}, and it works once, for the next fifteen minutes.\n\n${url}\n\nIf you did not ask for this, nothing has happened and you can ignore it.`;
  try {
    // FIX-15 Part 3: this spread a Promise (donorSendOpts is async and takes
    // the org id, not an identity), so the message carried no From and no org
    // tag, and the provider refused every one while the result went unread.
    const out = await resend.emails.send({
      ...(await donorSendOpts(org.id, donor.email, "express_link")),
      to: donor.email,
      subject: `Your one-tap giving link for ${orgName}`,
      html: `${await brandEmailHeaderHtml(org.id)}<div style="font-family:Georgia,serif;font-size:16px;line-height:1.6;color:#0F1A12">
        <p>Hello ${escapeHtml(first)},</p>
        <p>Here is your one-tap giving link for ${escapeHtml(orgName)}. It uses the ${escapeHtml(card)}, and it works once, for the next fifteen minutes.</p>
        <p><a href="${escapeHtml(url)}" style="display:inline-block;background:#0D5C3A;color:#FFFFFF;padding:12px 20px;border-radius:6px;text-decoration:none">Give again</a></p>
        <p style="color:#5a6b5f;font-size:14px">If you did not ask for this, nothing has happened and you can ignore it.</p>
      </div>`,
      text: body,
    });
    if (out && out.error) { console.error("[give] express link refused:", out.error.message); return false; }
    return true;
  } catch (e) { console.error("[give] express link email failed:", e.message); return false; }
}

// A POST, because it CONSUMES the single-use link. The answer carries what the
// one-tap screen needs and nothing else: a first name, the card the donor will
// recognise, and their own amount ladder.
app.post("/express/:orgSlug/open", portalLinkIpLimiter, wrap(async (req, res) => {
  const org = await expressOrg(req.params.orgSlug);
  if (!org) return res.status(404).json({ error: "not_found" });
  const token = String(req.body?.token || "");
  if (!token || token.length > 300) return res.status(400).json({ error: "invalid_link" });
  const rows = await query(
    `UPDATE portal_magic_links SET used_at = NOW()
      WHERE token_hash = ? AND org_id = ? AND used_at IS NULL AND superseded_at IS NULL
        AND expires_at > NOW() AND purpose = 'express'
      RETURNING email`,
    [sha256hex(token), org.id]);
  if (!rows.length) {
    return res.status(400).json({ error: "invalid_link",
      message: "That link has expired or was already used. Ask for a fresh one." });
  }
  const donor = await expressDonorByEmail(org.id, rows[0].email);
  if (!donor) return res.status(400).json({ error: "no_saved_card", message: "There is no saved card for this address any more." });
  const S = await smartAmountsMod();
  const R = await ratesMod();
  const ladder = S.ladderFromLastGift(storedCentsOr0(donor.last_gift_amount));
  res.json({
    session: signExpressSession(donor.id, org.id),
    expiresInMinutes: EXPRESS_SESSION_MINUTES,
    firstName: String(donor.name || "").trim().split(/\s+/)[0] || "",
    orgName: await donorFacingOrgName(org.id, org.name),
    card: { brand: donor.express_pm_brand || null, last4: donor.express_pm_last4 || null },
    amountsCents: ladder ? ladder.amountsCents : S.ladderFromDistribution([]).amountsCents,
    amountsSentence: ladder ? ladder.sentence : "",
    defaultIndex: ladder ? ladder.defaultIndex : 0,
    coverFeesEnabled: org.cover_fees_enabled !== false,
    coverFeeRateSentence: R.rateSentence(R.orgRates(org).card),
    definition: "One tap uses the card you saved with this organization. Steward never sees your card number.",
  });
}));

app.post("/express/:orgSlug/charge", donateLimiter, wrap(async (req, res) => {
  if (!stripe) return res.status(503).json({ error: "Stripe not configured" });
  const org = await expressOrg(req.params.orgSlug);
  if (!org) return res.status(404).json({ error: "not_found" });
  const sess = verifyExpressSession(req.body?.session);
  if (!sess || sess.orgId !== org.id) {
    return res.status(401).json({ error: "expired", message: "That one-tap window has closed. Ask for a fresh link." });
  }
  const [donor] = await query(
    `SELECT id, name, email, stripe_customer_id, express_pm_id
       FROM donors WHERE id = ? AND org_id = ? AND deleted_at IS NULL`, [sess.donorId, org.id]);
  if (!donor || !donor.stripe_customer_id || !donor.express_pm_id) {
    return res.status(400).json({ error: "no_saved_card" });
  }
  const baseCents = toCents(req.body?.amount);
  if (baseCents === null || baseCents < 100) return res.status(400).json({ error: "Minimum donation is $1" });
  const R = await ratesMod();
  const feesCovered = req.body?.coverFees === true && org.cover_fees_enabled !== false;
  const amountCents = feesCovered ? R.grossUpCents(baseCents, R.orgRates(org).card) : baseCents;

  // A FUND THE REQUEST NAMES IS CHECKED AGAINST THIS ORG, and a donor who
  // designated nothing has designated nothing (`defaultFund: false` is the
  // webhook's own rule and it still applies).
  let fundId = req.body?.fundId ? String(req.body.fundId) : null;
  if (fundId) {
    const ok = await query("SELECT id FROM fin_funds WHERE id=? AND org_id=?", [fundId, org.id]);
    if (!ok.length) fundId = null;
  }
  const metadata = {
    donor_email: donor.email || "",
    donor_name: donor.name || "",
    fund_id: fundId || "",
    frequency: "once",
    campaign_id: "",
    giving_page_id: "",
    peer_fundraiser_id: "",
    org_id: org.id,
    cover_fees: feesCovered ? "true" : "",
    base_amount_cents: feesCovered ? String(baseCents) : "",
    event_level_id: "", event_qty: "", event_hold_id: "", event_member_price: "",
    event_guests: "", event_dietary: "", membership_level_id: "",
    show_name_to_fundraiser: "",
    utm_medium: "express",
    remember_me: "",
  };
  try {
    const pi = await stripe.paymentIntents.create({
      amount: amountCents,
      currency: "usd",
      customer: donor.stripe_customer_id,
      payment_method: donor.express_pm_id,
      // ON SESSION: the donor is sitting in front of the page. Stripe may still
      // ask their bank for a step-up, and the branch below hands that case back
      // to the ordinary form rather than pretending the gift went through.
      off_session: false,
      confirm: true,
      // A one-tap gift may not silently open a hosted page in a context that
      // cannot show one.
      automatic_payment_methods: { enabled: true, allow_redirects: "never" },
      receipt_email: donor.email || undefined,
      description: `Donation to ${await donorFacingOrgName(org.id, org.name)}`,   // POLISH-9
      metadata,
      statement_descriptor_suffix: undefined,
    }, { stripeAccount: org.stripe_account_id });

    if (pi.status === "succeeded" || pi.status === "processing") {
      // THE GIFT IS NOT WRITTEN HERE. `payment_intent.succeeded` on the
      // connected account writes it, through `recordGift`, from this metadata —
      // one gift path, and a redelivery is a no-op on the payment intent's id.
      return res.json({ ok: true, status: pi.status, amountCents,
        message: pi.status === "processing"
          ? "Thank you. Your gift is on its way; your bank takes a few days to settle it."
          : "Thank you." });
    }
    // requires_action / requires_payment_method — the saved card needs the
    // donor's bank to say yes, or has stopped working. Either way the ordinary
    // form is where that conversation happens.
    return res.status(409).json({ error: "needs_card", status: pi.status,
      message: "Your bank needs to confirm this one. Please give the usual way just this once." });
  } catch (e) {
    console.error("[give] express charge failed:", e.message);
    return res.status(400).json({ error: "charge_failed",
      message: "That card did not go through. Please give the usual way and it will save the new one." });
  }
}));

// ── S-4: token is POST-consumed, atomically single-use ─────────────────────
app.post("/portal/:orgSlug/verify", portalLinkIpLimiter, wrap(async (req, res) => {
  const org = await portalOrgBySlug(req.params.orgSlug, { membership: true });
  if (!org) return res.status(404).json({ error: "portal_not_found" });
  const token = String(req.body?.token || "");
  if (!token || token.length > 300) return res.status(400).json({ error: "invalid_link" });
  // Atomic consume: UPDATE … RETURNING wins exactly once even under a
  // parallel replay of the same link.
  const rows = await query(
    // GIVE-2 §4 — AND IT IS A PORTAL LINK. An express-giving link is in the
    // same table and must never open the portal: it was emailed to prove that
    // somebody controls an address well enough to charge a card they already
    // saved, which is not the same claim as "show me my giving history".
    `UPDATE portal_magic_links SET used_at = NOW()
     WHERE token_hash = ? AND org_id = ? AND used_at IS NULL AND superseded_at IS NULL AND expires_at > NOW()
       AND (purpose = 'membership' OR (purpose = 'portal' AND ?::boolean))
     RETURNING email`,
    // FIX-20 Part 7: a membership link (asked from the membership page) signs
    // in with the portal off; a portal link still needs the portal on.
    [sha256hex(token), org.id, org.portal_enabled === true]);
  if (!rows.length) return res.status(400).json({ error: "invalid_link", message: "That link has expired or was already used. Request a fresh one." });
  const email = rows[0].email;
  const sessToken = crypto.randomBytes(32).toString("base64url");
  const maxAgeSec = 30 * 24 * 3600;
  // BUILD-46: both auth paths mint the same session — a magic-link sign-in by
  // an email that belongs to a verified donor account (primary or verified
  // alias) carries the account id, so the one cookie also opens the dashboard.
  // Flag-gated; with accounts off this is exactly the BUILD-45 session.
  let sessAccountId = null;
  if (DONOR_ACCOUNTS_ENABLED) {
    const acct = await query(
      `SELECT id FROM donor_accounts WHERE email = ? AND email_verified_at IS NOT NULL
       UNION
       SELECT account_id AS id FROM donor_account_aliases WHERE email = ? AND verified_at IS NOT NULL
       LIMIT 1`, [email, email]);
    sessAccountId = acct[0]?.id || null;
  }
  await run(
    `INSERT INTO portal_sessions (id,org_id,email,token_hash,expires_at,ip,donor_account_id)
     VALUES (?,?,?,?, NOW() + INTERVAL '30 days', ?, ?)`,
    [newId("psn"), org.id, email, sha256hex(sessToken), req.ip || null, sessAccountId]);
  setPortalCookie(res, sessToken, maxAgeSec);
  const donors = await portalDonorsFor(org.id, email);
  await portalAudit(org.id, donors[0]?.id || null, email, "session_created", req);
  for (const d of donors) await portalTimeline(org.id, d.id, "Portal: donor signed in", "login");
  res.json({ ok: true });
}));

app.post("/portal/:orgSlug/logout", wrap(async (req, res) => {
  const raw = parsePortalCookies(req)[PORTAL_COOKIE];
  if (raw) await run(`UPDATE portal_sessions SET revoked_at = NOW() WHERE token_hash = ?`, [sha256hex(raw)]).catch(() => {});
  clearPortalCookie(res);
  res.json({ ok: true });
}));

app.get("/portal/:orgSlug/session", requirePortalSession, wrap(async (req, res) => {
  res.json({ email: req.portal.email });
}));

// BUILD-61 Part 4 — the returning-donor default, done SAFELY. This is
// requirePortalSession-authed: identity is already established (the donor is
// signed in to THEIR OWN portal for THIS org) and the arrangement returned is
// their own. The anonymous /give page never calls a donor-varying endpoint, so
// a public give page is byte-identical whether or not the email behind it has
// ever given (pinned in tests/org-blindness.test.js). Returns the donor's
// current recurring arrangement (frequency + intended base amount) or null.
app.get("/portal/:orgSlug/give-default", requireMembershipSession, wrap(async (req, res) => {
  const { org, email } = req.portal;
  const donors = await portalDonorsFor(org.id, email);
  // PARITY-1 E: the give form says who is signed in. The donor's OWN first
  // name, read through their own session, or their email when no record has a
  // name. Nothing here is anybody else's.
  const firstName = donors.length ? String(donors[0].first_name || String(donors[0].name || "").split(" ")[0] || "").trim() : "";
  const signedInAs = firstName || email;
  if (!donors.length) return res.json({ arrangement: null, signedInAs, membership: null, prefill: { firstName: "", lastName: "", email } });
  // PARITY-2 Part 1: the membership page asks who is here so a member sees
  // their own level and expiry on its card, and Join or Renew needs no typing.
  // Every value is this session's own: the email it signed in with, and the
  // record(s) that email already is in this org.
  const d0 = donors[0];
  const nameParts = String(d0.name || "").trim().split(/\s+/);
  const prefill = { firstName: nameParts[0] || "", lastName: nameParts.slice(1).join(" "), email };
  const [mem] = await query(
    `SELECT m.level_id, m.status, m.expires_on, l.name AS level_name, l.term, l.active,
            EXISTS (SELECT 1 FROM recurring_subscriptions rs WHERE rs.org_id=m.org_id AND rs.donor_id=m.donor_id
                     AND rs.membership_level_id=m.level_id AND rs.status IN ('active','recovered','past_due','recovering')) AS auto_renew
       FROM memberships m JOIN membership_levels l ON l.id=m.level_id AND l.org_id=m.org_id
      WHERE m.org_id = ? AND m.donor_id = ANY(?) AND m.status IN ('active','grace')
      ORDER BY m.starts_on DESC LIMIT 1`, [org.id, donors.map(d => d.id)]);
  const membership = mem ? { levelId: mem.level_id, levelName: mem.level_name, status: mem.status,
                             expiresOn: mem.expires_on || null, term: mem.term, autoRenew: mem.auto_renew === true,
                             forSale: mem.active !== false } : null;
  const rows = await query(
    `SELECT amount, cover_fee_amount, interval FROM recurring_subscriptions
     WHERE org_id = ? AND donor_id = ANY(?) AND status IN ('active','recovered','past_due','recovering')
     ORDER BY updated_at DESC NULLS LAST, created_at DESC LIMIT 1`,
    [org.id, donors.map(d => d.id)]);
  if (!rows.length) return res.json({ arrangement: null, signedInAs, membership, prefill });
  const s = rows[0];
  // BUILD-73 Part 2 — was Math.max(1, Math.round(amount - cover_fee_amount)).
  // This figure is shown to the DONOR as what they currently give, and it seeds
  // the change-my-amount form, so rounding it told a $33.33/mo donor they give
  // $33 and would then have changed their subscription to exactly that. Cents
  // are kept; the floor stays $1.00, expressed in cents.
  const baseCentsNow = Math.max(100, (storedCentsOr0(s.amount)) - (storedCentsOr0(s.cover_fee_amount)));
  res.json({ signedInAs, membership, prefill, arrangement: { frequency: s.interval === "year" ? "annual" : "monthly", amount: toDollars(baseCentsNow) } });
}));

// ── §3 — the dashboard: every figure from the SAME gifts ledger the CRM
//    reports read (org-scoped, live SUMs; no parallel computation) ──────────
app.get("/portal/:orgSlug/me", requirePortalSession, wrap(async (req, res) => {
  const { org, email } = req.portal;
  const donors = await portalDonorsFor(org.id, email);
  if (!donors.length) return res.json({ email, theme: portalThemePayload(org), empty: true });
  const donorIds = donors.map(d => d.id);

  // BUILD-54 §1 — impact matching, the account nudge, and the audit write
  // ride the same parallel batch as the data reads (they only need donorIds/
  // email, all known here). This endpoint is the donor's first paint.
  // ORG_TZ_SEAM_OK — the portal's lookback windows are civil dates in the
  // ORG's calendar, not the Postgres session zone.
  const _portalToday = orgToday(await orgTz(org.id));
  const [totals, , gifts, receipts, recurring, pledges, household, impact, accountNudge, , campaignSpotlights, thankYouRows] = await Promise.all([
    // NUMBERS-3: one core, many faces (shared/numbers/donorTotals.js). Every
    // figure here is the one the profile shows: money is hard credit only,
    // Lifetime carries an imported total, the first gift counts the old
    // system's, and This year is the org's fiscal year to today.
    (async () => NUMBERS.donorTotals.donorTotals(query, { ...(await orgTz(org.id)), id: org.id }, donorIds, { byYear: true }))(),
    null,
    query(
      `SELECT g.id, g.date, g.amount, g.type, COALESCE(c.donor_facing_name, c.name, g.campaign) AS campaign,
              f.name AS fund, g.stripe_payment_id IS NOT NULL AS online,
              g.recurring_subscription_id IS NOT NULL AS recurring,
              r.id AS receipt_id, r.receipt_number
       FROM gifts g
       LEFT JOIN campaigns c ON c.id = g.campaign_id AND c.org_id = g.org_id
       LEFT JOIN fin_funds f ON f.id = g.fund_id AND f.org_id = g.org_id
       LEFT JOIN receipts r ON r.gift_id = g.id AND r.org_id = g.org_id AND r.voided_at IS NULL AND r.type = 'gift'
       WHERE g.org_id = ? AND g.donor_id = ANY(?) AND ${NUMBERS.money.MONEY("g")}
       ORDER BY g.date DESC NULLS LAST, g.created_at DESC NULLS LAST, g.id DESC LIMIT 500`,
      [org.id, donorIds]),
    query(
      `SELECT id, type, receipt_number, amount, tax_year, created_at, gift_id
       FROM receipts WHERE org_id = ? AND donor_id = ANY(?) AND voided_at IS NULL
       ORDER BY created_at DESC LIMIT 100`,
      [org.id, donorIds]),
    query(
      `SELECT id, donor_id, amount, interval, status, failure_count, paused_at, resume_at,
              canceled_at, stripe_subscription_id, created_at
       FROM recurring_subscriptions WHERE org_id = ? AND donor_id = ANY(?) ORDER BY created_at DESC`,
      [org.id, donorIds]),
    query(
      `SELECT p.id, p.amount, p.due_date, p.status, p.notes,
              COALESCE(pp.paid,0) AS paid_amount, GREATEST(p.amount - COALESCE(pp.paid,0), 0) AS balance
       FROM pledges p
       LEFT JOIN (SELECT pledge_id, SUM(amount) AS paid FROM gifts WHERE org_id = ? AND pledge_id IS NOT NULL AND ${NUMBERS.money.MONEY("gifts")} GROUP BY pledge_id) pp
         ON pp.pledge_id = p.id
       WHERE p.org_id = ? AND p.donor_id = ANY(?) ORDER BY p.due_date ASC`,
      [org.id, org.id, donorIds]),
    (async () => {
      // P-6 — household/soft-credit renders in a SEPARATE labeled section:
      // the family's combined giving, never mixed into the donor's own totals.
      const hhIds = [...new Set(donors.map(d => d.household_id).filter(Boolean))];
      if (!hhIds.length) return null;
      const [hh] = await query(`SELECT id, name FROM households WHERE id = ? AND org_id = ?`, [hhIds[0], org.id]);
      if (!hh) return null;
      const [sum] = await query(
        `SELECT COALESCE(SUM(g.amount),0) AS combined
         FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
         WHERE g.org_id = ? AND d.household_id = ? AND d.deleted_at IS NULL AND ${NUMBERS.money.MONEY("g")}`,
        [org.id, hh.id]);
      return { name: hh.name, combined: parseFloat(sum.combined) || 0 };
    })(),
    matchImpactUpdates(org.id, donorIds),
    // BUILD-46 §1.3 — the migration nudge, never a wall: a magic-link donor is
    // PROMPTED to create an account/password; ignoring it forever is fine.
    // null when the flag is off (prod default) so BUILD-45 clients see nothing,
    // AND null when the org hasn't opted into donor-dashboard listing
    // (network_listed) — an unlisted org's portal stays entirely its own page,
    // with no mention of a cross-org account. `email` is the donor's own
    // verified session address, returned so the signup link can carry it.
    DONOR_ACCOUNTS_ENABLED && org.network_listed === true ? (async () => {
      const em = foldEmail(email);
      const acct = await query(
        `SELECT id, password_hash FROM donor_accounts WHERE email = ? AND email_verified_at IS NOT NULL
         UNION SELECT a.id, a.password_hash FROM donor_accounts a JOIN donor_account_aliases al ON al.account_id = a.id
         WHERE al.email = ? AND al.verified_at IS NOT NULL LIMIT 1`, [em, em]);
      return { exists: acct.length > 0, hasPassword: !!acct[0]?.password_hash, email };
    })() : Promise.resolve(null),
    portalAudit(org.id, donorIds[0], email, "dashboard_viewed", req),
    // BUILD-54 §2 — campaign spotlights: campaigns THIS donor gave to (same
    // 24-month window + campaign_id-OR-name attribution rule as the impact
    // matcher — extended, not forked) that carry ORG-AUTHORED donor-facing
    // content. A campaign with no content never appears here (never
    // fabricate); goal figures are computed ONLY when the org opted that
    // campaign's thermometer public, and are goal/raised only — never donor
    // counts, never other donors' gifts.
    query(
      `SELECT c.id, COALESCE(c.donor_facing_name, c.name) AS name, c.donor_description, c.donor_story,
              c.hero_image_url, c.hero_crop, c.hero_focal_x, c.hero_focal_y, c.goal_progress_public, c.goal_amount,
              CASE WHEN c.goal_progress_public THEN
                COALESCE((SELECT SUM(g2.amount) FROM gifts g2
                          WHERE g2.org_id = c.org_id AND ${CAMPAIGN_GIFT_MATCH("g2", "c")}), 0)
              + ${PUBLIC_BAR_GRANTS("c")}
              END AS raised
       FROM campaigns c
       WHERE c.org_id = ?
         AND (c.donor_description IS NOT NULL OR c.donor_story IS NOT NULL OR c.hero_image_url IS NOT NULL)
         AND EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = c.org_id AND g.donor_id = ANY(?)
                     AND (g.campaign_id = c.id OR g.campaign = c.name)
                     AND g.date >= ?)
       ORDER BY c.created_at DESC LIMIT 6`,
      [org.id, donorIds, orgTime.addDays(_portalToday, -730)]),   // ORG_TZ_SEAM_OK
    // §2 thank-you state — the donor's most recent campaign-attributed gift
    // in the last 30 days, shown ONLY when the campaign carries org-authored
    // copy (no content → the gift shows the campaign name and nothing more).
    query(
      `SELECT g.amount, g.date, COALESCE(c.donor_facing_name, c.name) AS campaign_name, c.donor_description
       FROM gifts g JOIN campaigns c ON c.org_id = g.org_id AND (g.campaign_id = c.id OR g.campaign = c.name)
       WHERE g.org_id = ? AND g.donor_id = ANY(?) AND c.donor_description IS NOT NULL
         AND g.date >= ?
       ORDER BY g.date DESC NULLS LAST, g.id DESC LIMIT 1`,
      [org.id, donorIds, orgTime.addDays(_portalToday, -30)]),    // ORG_TZ_SEAM_OK
  ]);

  // Stripe display details (card last-4, next charge) — display-only, and the
  // dashboard degrades gracefully when Stripe is unreachable. One live Stripe
  // API call per active-ish subscription — in PARALLEL (BUILD-54 §1: these
  // were serial, ~300ms each on the donor's first paint).
  const recurringOut = await Promise.all(recurring.map(async (s) => {
    let last4 = null, nextCharge = null;
    if (stripe && org.stripe_account_id && ["active", "past_due", "recovering", "recovered", "paused"].includes(s.status)) {
      try {
        const sub = await stripe.subscriptions.retrieve(s.stripe_subscription_id,
          { expand: ["default_payment_method"] }, { stripeAccount: org.stripe_account_id });
        last4 = sub.default_payment_method?.card?.last4 || null;
        if (sub.current_period_end && !["canceled", "paused"].includes(s.status)) {
          nextCharge = new Date(sub.current_period_end * 1000).toISOString().slice(0, 10);
        }
      } catch { /* display-only — omit */ }
    }
    return {
      id: s.id, amount: parseFloat(s.amount) || 0, interval: s.interval || "month",
      status: s.status, pausedAt: s.paused_at, resumeAt: s.resume_at, canceledAt: s.canceled_at,
      cardLast4: last4, nextChargeDate: nextCharge,
      paymentHistory: gifts.filter(g => g.online).slice(0, 12)
        .map(g => ({ date: g.date, amount: parseFloat(g.amount) || 0 })),
    };
  }));

  const byYear = totals.byYear;
  res.json({
    email,
    theme: portalThemePayload(org),
    donorName: displayNameCase(donors[0].name),
    giving: {
      ytd: totals.thisYear,
      byYear,
      lifetime: totals.lifetime,
      giftCount: totals.gifts,
      firstGiftDate: totals.first,
      largestGift: totals.largest,
    },
    gifts: gifts.map(g => ({
      id: g.id, date: g.date, amount: parseFloat(g.amount) || 0, type: g.type,
      campaign: g.campaign || null, fund: g.fund || null, online: g.online === true,
      recurring: g.recurring === true, // BUILD-64 Part 4 — mark recurring gifts in the history
      receiptId: g.receipt_id || null, receiptNumber: g.receipt_number || null,
    })),
    receipts: receipts.map(r => ({
      id: r.id, type: r.type, number: r.receipt_number, amount: parseFloat(r.amount) || 0,
      taxYear: r.tax_year, date: r.created_at,
    })),
    recurring: recurringOut,
    pledges: pledges.map(p => ({
      id: p.id, amount: parseFloat(p.amount) || 0, dueDate: p.due_date, status: p.status,
      paid: parseFloat(p.paid_amount) || 0, balance: parseFloat(p.balance) || 0,
    })),
    household,
    impact,
    // §2 — org-authored campaign content only; empty array when none.
    campaigns: campaignSpotlights.map(c => ({
      id: c.id, name: c.name,
      description: c.donor_description || null,
      story: Array.isArray(c.donor_story) ? c.donor_story : null,
      heroImage: c.hero_image_url || null,
      heroCrop: parseCrop(c.hero_crop),
      heroFocal: { x: Math.min(1, Math.max(0, Number(c.hero_focal_x ?? 0.5) || 0.5)), y: Math.min(1, Math.max(0, Number(c.hero_focal_y ?? 0.5) || 0.5)) },
      // Goal figures ONLY when the org opted this campaign public — and only
      // goal/raised/percent, never donor counts.
      goal: c.goal_progress_public === true ? {
        amount: parseFloat(c.goal_amount) || 0,
        raised: parseFloat(c.raised) || 0,
        percent: (parseFloat(c.goal_amount) || 0) > 0
          ? Math.min(100, Math.round(((parseFloat(c.raised) || 0) / parseFloat(c.goal_amount)) * 100)) : null,
      } : null,
    })),
    thankYou: thankYouRows.length ? {
      amount: parseFloat(thankYouRows[0].amount) || 0,
      date: thankYouRows[0].date,
      campaignName: thankYouRows[0].campaign_name,
      description: thankYouRows[0].donor_description,
    } : null,
    account: accountNudge,
  });
}));

// Engagement signal: viewed an impact update — timeline only, never an alert.
app.post("/portal/:orgSlug/impact/:updateId/viewed", requirePortalSession, wrap(async (req, res) => {
  const { org, email } = req.portal;
  const [u] = await query(`SELECT id, title FROM impact_updates WHERE id = ? AND org_id = ?`, [req.params.updateId, org.id]);
  if (!u) return res.status(404).json({ error: "not_found" });
  const donors = await portalDonorsFor(org.id, email);
  for (const d of donors) await portalTimeline(org.id, d.id, `Portal: viewed impact update · ${u.title}`, "impact_view");
  res.json({ ok: true });
}));

// ── S-9 — receipts stream the EXISTING stored PDF, session-scoped ──────────
app.get("/portal/:orgSlug/receipts/:id/pdf", requirePortalSession, wrap(async (req, res) => {
  const { org, email } = req.portal;
  const donors = await portalDonorsFor(org.id, email);
  const donorIds = donors.map(d => d.id);
  const [r] = await query(
    `SELECT * FROM receipts WHERE id = ? AND org_id = ? AND donor_id = ANY(?) AND voided_at IS NULL`,
    [req.params.id, org.id, donorIds.length ? donorIds : [""]]);
  if (!r || !r.pdf_data) return res.status(404).json({ error: "not_found" });
  await portalAudit(org.id, r.donor_id, email, "receipt_downloaded", req, { receiptId: r.id });
  const buf = Buffer.from(r.pdf_data, "base64");
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="receipt-${r.receipt_number || r.id}.pdf"`);
  res.send(buf);
}));

// ── §4 — recurring self-service. Every mutation is a D-series money path:
//    Stripe-FIRST (if Stripe fails the mutation fails — Steward must never
//    claim a schedule changed while Stripe keeps charging), serialized per
//    subscription (R-7), audit-logged, confirmed by email, mirrored into the
//    CRM timeline, drift-wired to the org (§6.3). ─────────────────────────
async function portalOwnedSub(req) {
  const { org, email } = req.portal;
  const donors = await portalDonorsFor(org.id, email);
  const donorIds = donors.map(d => d.id);
  if (!donorIds.length) return { error: 404 };
  const [sub] = await query(
    `SELECT * FROM recurring_subscriptions WHERE id = ? AND org_id = ? AND donor_id = ANY(?)`,
    [req.params.subId, org.id, donorIds]);
  if (!sub) return { error: 404 }; // foreign/unknown → indistinguishable 404 (S-2)
  const donor = donors.find(d => d.id === sub.donor_id) || donors[0];
  return { sub, donor };
}

// R-2 — pause (optional auto-resume date). Stripe pause_collection produces
// zero charges while paused; dunning already excludes non-past_due statuses.
app.post("/portal/:orgSlug/recurring/:subId/pause", portalMutationLimiter, requirePortalSession, wrap(async (req, res) => {
  const { org, email } = req.portal;
  const found = await portalOwnedSub(req);
  if (found.error) return res.status(404).json({ error: "not_found" });
  const { sub, donor } = found;
  let resumeAt = null;
  if (req.body?.resumeDate) {
    const d = new Date(String(req.body.resumeDate));
    if (isNaN(d) || d <= new Date() || d > new Date(Date.now() + 366 * 86400e3)) {
      return res.status(400).json({ error: "bad_resume_date", message: "Resume date must be in the next 12 months." });
    }
    resumeAt = d;
  }
  await withAdvisoryLock(`portal-sub:${sub.id}`, async () => {
    const [cur] = await query(`SELECT status FROM recurring_subscriptions WHERE id = ?`, [sub.id]);
    if (!cur || !["active", "recovered", "past_due", "recovering"].includes(cur.status)) {
      return res.status(409).json({ error: "not_pausable", message: "This gift can't be paused in its current state." });
    }
    if (!stripe || !org.stripe_account_id) return res.status(503).json({ error: "stripe_unavailable" });
    await stripe.subscriptions.update(sub.stripe_subscription_id, {
      pause_collection: { behavior: "void", ...(resumeAt ? { resumes_at: Math.floor(resumeAt.getTime() / 1000) } : {}) },
    }, { stripeAccount: org.stripe_account_id });
    await run(
      `UPDATE recurring_subscriptions SET status='paused', paused_at=NOW(), resume_at=?, next_dunning_at=NULL, updated_at=NOW() WHERE id=?`,
      [resumeAt, sub.id]);
    await portalAudit(org.id, donor.id, email, "recurring_pause", req, { subId: sub.id, resumeAt });
    await logRecurringChange(org.id, sub.id, donor.id, "paused",
      { oldAmount: parseFloat(sub.amount) || null, interval: sub.interval, actor: "donor" });
    await portalTimeline(org.id, donor.id, `Portal: paused their $${Number(sub.amount).toLocaleString()}/${sub.interval || "month"} recurring gift${resumeAt ? ` until ${resumeAt.toISOString().slice(0, 10)}` : ""}`, "recurring_pause");
    portalDriftAlert(org, donor, sub, "recurring_pause", resumeAt ? `auto-resumes ${resumeAt.toISOString().slice(0, 10)}` : "no resume date set").catch(() => {});
    sendPortalMutationEmail(org, email, "Your recurring gift is paused",
      `Your $${Number(sub.amount).toLocaleString()}/${sub.interval || "month"} recurring gift is paused${resumeAt ? ` and will resume automatically on ${resumeAt.toISOString().slice(0, 10)}` : ""}. No charges will occur while paused.`).catch(() => {});
    res.json({ ok: true, status: "paused", resumeAt });
  });
}));

// R-3 — resume (explicit; Stripe-side auto-resume also lands here via webhook).
app.post("/portal/:orgSlug/recurring/:subId/resume", portalMutationLimiter, requirePortalSession, wrap(async (req, res) => {
  const { org, email } = req.portal;
  const found = await portalOwnedSub(req);
  if (found.error) return res.status(404).json({ error: "not_found" });
  const { sub, donor } = found;
  await withAdvisoryLock(`portal-sub:${sub.id}`, async () => {
    const [cur] = await query(`SELECT status FROM recurring_subscriptions WHERE id = ?`, [sub.id]);
    if (!cur || cur.status !== "paused") return res.status(409).json({ error: "not_paused" });
    if (!stripe || !org.stripe_account_id) return res.status(503).json({ error: "stripe_unavailable" });
    await stripe.subscriptions.update(sub.stripe_subscription_id, { pause_collection: "" }, { stripeAccount: org.stripe_account_id });
    await run(`UPDATE recurring_subscriptions SET status='active', paused_at=NULL, resume_at=NULL, updated_at=NOW() WHERE id=?`, [sub.id]);
    await portalAudit(org.id, donor.id, email, "recurring_resume", req, { subId: sub.id });
    await logRecurringChange(org.id, sub.id, donor.id, "resumed",
      { newAmount: parseFloat(sub.amount) || null, interval: sub.interval, actor: "donor" });
    await portalTimeline(org.id, donor.id, `Portal: resumed their $${Number(sub.amount).toLocaleString()}/${sub.interval || "month"} recurring gift`, "recurring_resume");
    sendPortalMutationEmail(org, email, "Your recurring gift has resumed",
      `Your $${Number(sub.amount).toLocaleString()}/${sub.interval || "month"} recurring gift is active again. Thank you for your continued support.`).catch(() => {});
    res.json({ ok: true, status: "active" });
  });
}));

// R-1 — change amount. Server re-prices authoritatively: integer minor units
// end-to-end, floored at the org's configured minimum; effective next charge
// (proration_behavior none — no proration in v1).
app.post("/portal/:orgSlug/recurring/:subId/amount", portalMutationLimiter, requirePortalSession, wrap(async (req, res) => {
  const { org, email } = req.portal;
  const found = await portalOwnedSub(req);
  if (found.error) return res.status(404).json({ error: "not_found" });
  const { sub, donor } = found;
  const cents = Number(req.body?.amountCents);
  const minCents = Number(org.min_recurring_cents) || 500;
  if (!Number.isInteger(cents) || cents < minCents || cents > 10000000) {
    return res.status(400).json({ error: "bad_amount", message: `Amount must be at least $${(minCents / 100).toFixed(2)}.` });
  }
  await withAdvisoryLock(`portal-sub:${sub.id}`, async () => {
    const [cur] = await query(`SELECT status, amount FROM recurring_subscriptions WHERE id = ?`, [sub.id]);
    if (!cur || !["active", "recovered", "paused"].includes(cur.status)) {
      return res.status(409).json({ error: "not_editable", message: "This gift can't be changed in its current state." });
    }
    if (!stripe || !org.stripe_account_id) return res.status(503).json({ error: "stripe_unavailable" });
    const stripeSub = await stripe.subscriptions.retrieve(sub.stripe_subscription_id, {}, { stripeAccount: org.stripe_account_id });
    const item = stripeSub.items?.data?.[0];
    if (!item) return res.status(409).json({ error: "not_editable" });
    // BUILD-57 §2a (real-Stripe finding): subscription updates take price_data
    // with an existing PRODUCT id — product_data is Checkout-only sugar and
    // real Stripe rejects it (the local mock accepted anything, so this
    // donor-facing reprice had never actually worked against real Stripe).
    const productId = await ensureRecurringGiftProduct(org.stripe_account_id, await donorFacingOrgName(org.id, org.name));   // POLISH-9
    await stripe.subscriptions.update(sub.stripe_subscription_id, {
      items: [{ id: item.id, price_data: {
        currency: item.price?.currency || "usd",
        product: productId,
        recurring: { interval: (sub.interval === "year" ? "year" : "month") },
        unit_amount: cents,
      } }],
      proration_behavior: "none",
    }, { stripeAccount: org.stripe_account_id });
    const oldAmt = parseFloat(cur.amount) || 0;
    const newAmt = cents / 100;
    await run(`UPDATE recurring_subscriptions SET amount=?, updated_at=NOW() WHERE id=?`, [newAmt, sub.id]);
    await portalAudit(org.id, donor.id, email, "recurring_amount", req, { subId: sub.id, from: oldAmt, to: newAmt });
    if (Math.abs(newAmt - oldAmt) >= 0.005) {
      await logRecurringChange(org.id, sub.id, donor.id, newAmt > oldAmt ? "amount_up" : "amount_down",
        { oldAmount: oldAmt, newAmount: newAmt, interval: sub.interval, actor: "donor" });
    }
    await portalTimeline(org.id, donor.id, `Portal: changed their recurring gift from $${oldAmt.toLocaleString()} to $${newAmt.toLocaleString()}/${sub.interval || "month"}`, "recurring_amount");
    sendPortalMutationEmail(org, email, "Your recurring gift amount changed",
      `Your recurring gift is now $${newAmt.toLocaleString()}/${sub.interval || "month"} (was $${oldAmt.toLocaleString()}). The new amount takes effect on your next scheduled charge.`).catch(() => {});
    res.json({ ok: true, amount: newAmt });
  });
}));

// R-4 — cancel. One optional, skippable reason; NO retention dark patterns.
// The org hears about it in minutes (§6.3) — that is the retention mechanism.
app.post("/portal/:orgSlug/recurring/:subId/cancel", portalMutationLimiter, requirePortalSession, wrap(async (req, res) => {
  const { org, email } = req.portal;
  const found = await portalOwnedSub(req);
  if (found.error) return res.status(404).json({ error: "not_found" });
  const { sub, donor } = found;
  const reason = String(req.body?.reason || "").trim().slice(0, 500) || null;
  await withAdvisoryLock(`portal-sub:${sub.id}`, async () => {
    const [cur] = await query(`SELECT status FROM recurring_subscriptions WHERE id = ?`, [sub.id]);
    if (!cur || cur.status === "canceled") return res.status(409).json({ error: "already_canceled" });
    if (!stripe || !org.stripe_account_id) return res.status(503).json({ error: "stripe_unavailable" });
    await stripe.subscriptions.update(sub.stripe_subscription_id, { cancel_at_period_end: true }, { stripeAccount: org.stripe_account_id });
    await run(
      `UPDATE recurring_subscriptions SET status='canceled', canceled_at=NOW(), next_dunning_at=NULL, updated_at=NOW() WHERE id=?`,
      [sub.id]);
    await run(`UPDATE donors SET stripe_subscription_status='canceled', updated_at=NOW() WHERE id=? AND org_id=?`, [donor.id, org.id]).catch(() => {});
    await portalAudit(org.id, donor.id, email, "recurring_cancel", req, { subId: sub.id, reason });
    await logRecurringChange(org.id, sub.id, donor.id, "canceled_voluntary",
      { oldAmount: parseFloat(sub.amount) || null, interval: sub.interval, actor: "donor" });
    await portalTimeline(org.id, donor.id, `Portal: canceled their $${Number(sub.amount).toLocaleString()}/${sub.interval || "month"} recurring gift${reason ? ` reason: ${reason}` : ""}`, "recurring_cancel");
    portalDriftAlert(org, donor, sub, "recurring_cancel", reason).catch(() => {});
    sendPortalMutationEmail(org, email, "Your recurring gift is canceled",
      `Your $${Number(sub.amount).toLocaleString()}/${sub.interval || "month"} recurring gift is canceled. You won't be charged again. Thank you for everything you've given.`).catch(() => {});
    res.json({ ok: true, status: "canceled" });
  });
}));

// R-5 — update payment method: the EXISTING setup-mode Checkout flow (card
// data never touches Steward). Returns the signed card-update URL.
app.post("/portal/:orgSlug/recurring/:subId/update-card", portalMutationLimiter, requirePortalSession, wrap(async (req, res) => {
  const { org, email } = req.portal;
  const found = await portalOwnedSub(req);
  if (found.error) return res.status(404).json({ error: "not_found" });
  const { sub, donor } = found;
  await portalAudit(org.id, donor.id, email, "card_update_started", req, { subId: sub.id });
  res.json({ url: buildCardUpdateUrl(sub.stripe_subscription_id, org.id) });
}));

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

// Consumer-surface brand string — placeholder pending the founder decision
// (GivingDashboard.jsx's header comment lists every place this lives).
const CONSUMER_BRAND = "Steward"; // consumer surface = plain Steward (go-live decision 2026-08-12; a rename is still one commit — GivingDashboard.jsx lists the places)
const EMAIL_RX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// All of an account's verified emails (primary + verified aliases).
async function accountVerifiedEmails(accountId) {
  const a = await query(`SELECT email, email_verified_at FROM donor_accounts WHERE id = ?`, [accountId]);
  if (!a.length) return [];
  const out = a[0].email_verified_at ? [a[0].email] : [];
  const al = await query(`SELECT email FROM donor_account_aliases WHERE account_id = ? AND verified_at IS NOT NULL`, [accountId]);
  return out.concat(al.map(r => r.email));
}
async function linkDonorAccount(accountId) {
  let n = 0;
  for (const em of await accountVerifiedEmails(accountId)) n += await linkAccountEmail(accountId, em);
  return n;
}

// ── session helpers ────────────────────────────────────────────────────────
async function mintAccountSession(res, accountId, email, req) {
  const sessToken = crypto.randomBytes(32).toString("base64url");
  await run(
    `INSERT INTO portal_sessions (id,org_id,email,token_hash,expires_at,ip,donor_account_id)
     VALUES (?,NULL,?,?, NOW() + INTERVAL '30 days', ?, ?)`,
    [newId("psn"), email, sha256hex(sessToken), (req && req.ip) || null, accountId]);
  setPortalCookie(res, sessToken, 30 * 24 * 3600);
}
async function revokeAccountSessions(accountId, exceptTokenHash) {
  await run(
    `UPDATE portal_sessions SET revoked_at = NOW()
     WHERE donor_account_id = ? AND revoked_at IS NULL ${exceptTokenHash ? "AND token_hash <> ?" : ""}`,
    exceptTokenHash ? [accountId, exceptTokenHash] : [accountId]);
}
function requireDonorAccount(req, res, next) {
  (async () => {
    if (!DONOR_ACCOUNTS_ENABLED) return res.status(404).json({ error: "Not found" });
    const raw = parsePortalCookies(req)[PORTAL_COOKIE];
    if (!raw || raw.length > 300) return res.status(401).json({ error: "account_auth" });
    const rows = await query(
      `SELECT * FROM portal_sessions WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > NOW()`,
      [sha256hex(raw)]);
    if (!rows.length || !rows[0].donor_account_id) return res.status(401).json({ error: "account_auth" });
    const acct = await query(`SELECT * FROM donor_accounts WHERE id = ?`, [rows[0].donor_account_id]);
    if (!acct.length) return res.status(401).json({ error: "account_auth" });
    req.donorAccount = acct[0];
    req.donorSession = rows[0];
    run(`UPDATE portal_sessions SET last_seen_at = NOW() WHERE id = ?`, [rows[0].id]).catch(() => {});
    next();
  })().catch(next);
}

// ── §1.1 signup — no enumeration anywhere (identical response + async work) ─
app.post("/account/signup", requireFlag(DONOR_ACCOUNTS_ENABLED), accountIpLimiter, accountEmailLimiter, wrap(async (req, res) => {
  const email = foldEmail(req.body?.email);
  const password = String(req.body?.password || "");
  if (!EMAIL_RX.test(email) || email.length > 320) return res.status(400).json({ error: "That email doesn't look right" });
  if (password.length < 8 || password.length > 200) return res.status(400).json({ error: "Password must be at least 8 characters" });
  // Interim legal posture (go-live 2026-08-12): explicit consent to the Terms
  // + Privacy Policy is required and audit-recorded. INTERIM pages pending the
  // attorney pass (NEEDS-JONATHAN.md §7).
  if (req.body?.consent !== true) return res.status(400).json({ error: "consent_required", message: "Please agree to the Terms and Privacy Policy." });
  // Identical response whether or not the account exists (P-2 discipline).
  res.json({ received: true, message: "Check your email to verify your account." });
  (async () => {
    const existing = await query(`SELECT id, email_verified_at FROM donor_accounts WHERE email = ?`, [email]);
    if (existing.length) {
      await donorAudit(existing[0].id, email, "signup_existing", req);
      await sendDonorLifecycleEmail("signup_existing", email, `Your ${CONSUMER_BRAND} account`,
        consumerEmailHtml(`<p>Someone (hopefully you) tried to create a ${escHtmlWf(CONSUMER_BRAND)} account with this address, but you already have one.</p>
          <p>You can sign in at <a href="${publicAppUrl()}/giving">${publicAppUrl()}/giving</a>. Forgot your password? Use "Reset password" there. If this wasn't you, you can safely ignore this email.</p>`));
      return;
    }
    const id = newId("da");
    const token = crypto.randomBytes(32).toString("base64url");
    await run(
      `INSERT INTO donor_accounts (id,email,password_hash,verify_token_hash,verify_expires_at)
       VALUES (?,?,?,?, NOW() + INTERVAL '60 minutes')`,
      [id, email, bcrypt.hashSync(password, 12), sha256hex(token)]);
    await donorAudit(id, email, "signup", req, { consent: true, consentAt: new Date().toISOString() });
    const link = `${publicAppUrl()}/giving/verify#token=${token}`;
    await sendDonorLifecycleEmail("verify", email, `Verify your email · ${CONSUMER_BRAND}`,
      consumerEmailHtml(`<p>Welcome. Confirm this email address to see your giving in one place:</p>
        <p style="text-align:center;margin:28px 0;"><a href="${link}" style="background:#c9a84c;color:#0f1a12;text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:700;display:inline-block;">Verify my email</a></p>
        <p style="font-size:13px;color:#555;">This link works once and expires in 60 minutes. Each nonprofit sees only its own relationship with you, we never share your giving at one organization with another.</p>`));
  })().catch(e => console.error("[account] signup async failed:", e.message));
}));

// Verification is proof of email control — linking happens HERE, never before.
app.post("/account/verify", requireFlag(DONOR_ACCOUNTS_ENABLED), accountIpLimiter, wrap(async (req, res) => {
  const token = String(req.body?.token || "");
  if (!token || token.length > 300) return res.status(400).json({ error: "invalid_link" });
  const rows = await query(
    `UPDATE donor_accounts SET email_verified_at = NOW(), verify_token_hash = NULL, verify_expires_at = NULL
     WHERE verify_token_hash = ? AND verify_expires_at > NOW() AND email_verified_at IS NULL
     RETURNING id, email`, [sha256hex(token)]);
  if (!rows.length) return res.status(400).json({ error: "invalid_link", message: "That link has expired or was already used." });
  const acct = rows[0];
  await donorAudit(acct.id, acct.email, "email_verified", req);
  const linked = await linkAccountEmail(acct.id, acct.email);
  await mintAccountSession(res, acct.id, acct.email, req);
  res.json({ ok: true, linkedOrgs: linked });
}));

app.post("/account/login", requireFlag(DONOR_ACCOUNTS_ENABLED), accountIpLimiter, accountEmailLimiter, wrap(async (req, res) => {
  const email = foldEmail(req.body?.email);
  const password = String(req.body?.password || "");
  const fail = () => res.status(401).json({ error: "invalid_credentials", message: "That email and password don't match." });
  if (!EMAIL_RX.test(email) || !password) return fail();
  const rows = await query(`SELECT * FROM donor_accounts WHERE email = ?`, [email]);
  // One generic failure for: unknown email, wrong password, passwordless
  // account, unverified email — never an enumeration oracle. The unverified
  // case quietly re-sends the verification email.
  if (!rows.length || !rows[0].password_hash || !bcrypt.compareSync(password, rows[0].password_hash)) {
    await donorAudit(rows[0]?.id || null, email, "login_failed", req);
    return fail();
  }
  const acct = rows[0];
  if (!acct.email_verified_at) {
    (async () => {
      const token = crypto.randomBytes(32).toString("base64url");
      await run(`UPDATE donor_accounts SET verify_token_hash=?, verify_expires_at=NOW()+INTERVAL '60 minutes' WHERE id=?`, [sha256hex(token), acct.id]);
      await sendDonorLifecycleEmail("verify", email, `Verify your email · ${CONSUMER_BRAND}`,
        consumerEmailHtml(`<p>Confirm this email address to sign in:</p>
          <p style="text-align:center;margin:28px 0;"><a href="${publicAppUrl()}/giving/verify#token=${token}" style="background:#c9a84c;color:#0f1a12;text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:700;display:inline-block;">Verify my email</a></p>`));
    })().catch(() => {});
    return fail();
  }
  await donorAudit(acct.id, email, "login", req);
  await mintAccountSession(res, acct.id, email, req);
  res.json({ ok: true });
}));

app.post("/account/logout", requireFlag(DONOR_ACCOUNTS_ENABLED), wrap(async (req, res) => {
  const raw = parsePortalCookies(req)[PORTAL_COOKIE];
  if (raw) await run(`UPDATE portal_sessions SET revoked_at = NOW() WHERE token_hash = ?`, [sha256hex(raw)]).catch(() => {});
  clearPortalCookie(res);
  res.json({ ok: true });
}));

// ── BUILD-49 — account sign-in link (the password-free alternate on /giving) ─
// Same discipline as the portal magic link + resets: identical response for
// known/unknown emails (work happens async), supersede-on-re-request, 15-min
// hash-at-rest single-use token, atomic consume. A verified alias signs in to
// the account it belongs to; an UNVERIFIED account quietly gets its
// verification email re-sent instead (mirrors the login route) — a sign-in
// link must never become an email-verification bypass.
app.post("/account/request-link", requireFlag(DONOR_ACCOUNTS_ENABLED), accountIpLimiter, accountEmailLimiter, wrap(async (req, res) => {
  const email = foldEmail(req.body?.email);
  res.json({ received: true, message: "If that address has an account, a sign-in link is on its way." });
  if (!EMAIL_RX.test(email)) return;
  (async () => {
    const accts = await query(
      `SELECT id, email, email_verified_at FROM donor_accounts WHERE email = ?
       UNION
       SELECT a.id, a.email, a.email_verified_at FROM donor_accounts a
         JOIN donor_account_aliases al ON al.account_id = a.id
       WHERE al.email = ? AND al.verified_at IS NOT NULL
       LIMIT 1`, [email, email]);
    if (!accts.length) { await donorAudit(null, email, "signin_link_unknown", req); return; }
    const acct = accts[0];
    if (!acct.email_verified_at) {
      const vtoken = crypto.randomBytes(32).toString("base64url");
      await run(`UPDATE donor_accounts SET verify_token_hash=?, verify_expires_at=NOW()+INTERVAL '60 minutes' WHERE id=?`, [sha256hex(vtoken), acct.id]);
      await sendDonorLifecycleEmail("verify", acct.email, `Verify your email · ${CONSUMER_BRAND}`,
        consumerEmailHtml(`<p>Confirm this email address to sign in:</p>
          <p style="text-align:center;margin:28px 0;"><a href="${publicAppUrl()}/giving/verify#token=${vtoken}" style="background:#c9a84c;color:#0f1a12;text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:700;display:inline-block;">Verify my email</a></p>`));
      return;
    }
    await run(`UPDATE donor_account_signin_links SET superseded_at = NOW() WHERE account_id = ? AND used_at IS NULL AND superseded_at IS NULL`, [acct.id]);
    const token = crypto.randomBytes(32).toString("base64url"); // 256-bit CSPRNG
    await run(
      `INSERT INTO donor_account_signin_links (id,account_id,token_hash,expires_at)
       VALUES (?,?,?, NOW() + INTERVAL '15 minutes')`,
      [newId("dsl"), acct.id, sha256hex(token)]);
    await donorAudit(acct.id, email, "signin_link_requested", req);
    const link = `${publicAppUrl()}/giving/signin#token=${token}`; // fragment: never sent in a Referer
    await sendDonorLifecycleEmail("signin_link", email, `Your sign-in link · ${CONSUMER_BRAND}`,
      consumerEmailHtml(`<p>Here is your secure sign-in link for your giving account:</p>
        <p style="text-align:center;margin:28px 0;"><a href="${link}" style="background:#c9a84c;color:#0f1a12;text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:700;display:inline-block;">See my giving</a></p>
        <p style="font-size:13px;color:#555;">This link works once and expires in 15 minutes. If you didn't request it, you can safely ignore this email.</p>`));
  })().catch(e => console.error("[account] signin-link request failed:", e.message));
}));

app.post("/account/link-verify", requireFlag(DONOR_ACCOUNTS_ENABLED), accountIpLimiter, wrap(async (req, res) => {
  const token = String(req.body?.token || "");
  if (!token || token.length > 300) return res.status(400).json({ error: "invalid_link" });
  // Atomic consume — wins exactly once even under a parallel replay.
  const rows = await query(
    `UPDATE donor_account_signin_links SET used_at = NOW()
     WHERE token_hash = ? AND used_at IS NULL AND superseded_at IS NULL AND expires_at > NOW()
     RETURNING account_id`, [sha256hex(token)]);
  if (!rows.length) return res.status(400).json({ error: "invalid_link", message: "That link has expired or was already used. Request a fresh one." });
  const accountId = rows[0].account_id;
  const [acct] = await query(`SELECT email FROM donor_accounts WHERE id = ?`, [accountId]);
  if (!acct) return res.status(400).json({ error: "invalid_link" });
  await donorAudit(accountId, acct.email, "login_link", req);
  await linkDonorAccount(accountId); // freshness pass, same as reset
  await mintAccountSession(res, accountId, acct.email, req);
  res.json({ ok: true });
}));

// ── §1.1 password reset (BUILD-37 §1 checklist) ────────────────────────────
app.post("/account/request-reset", requireFlag(DONOR_ACCOUNTS_ENABLED), accountIpLimiter, accountEmailLimiter, wrap(async (req, res) => {
  const email = foldEmail(req.body?.email);
  res.json({ received: true, message: "If that address has an account, a reset link is on its way." });
  if (!EMAIL_RX.test(email)) return;
  (async () => {
    const rows = await query(`SELECT id FROM donor_accounts WHERE email = ?`, [email]);
    if (!rows.length) return;
    const acct = rows[0];
    await run(`UPDATE donor_account_resets SET superseded_at = NOW() WHERE account_id = ? AND used_at IS NULL AND superseded_at IS NULL`, [acct.id]);
    const token = crypto.randomBytes(32).toString("base64url"); // 256-bit CSPRNG
    await run(
      `INSERT INTO donor_account_resets (id,account_id,token_hash,expires_at)
       VALUES (?,?,?, NOW() + INTERVAL '60 minutes')`,
      [newId("dar"), acct.id, sha256hex(token)]);
    await donorAudit(acct.id, email, "reset_requested", req);
    await sendDonorLifecycleEmail("reset", email, `Reset your password · ${CONSUMER_BRAND}`,
      consumerEmailHtml(`<p>Set a new password for your giving account:</p>
        <p style="text-align:center;margin:28px 0;"><a href="${publicAppUrl()}/giving/reset#token=${token}" style="background:#c9a84c;color:#0f1a12;text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:700;display:inline-block;">Reset password</a></p>
        <p style="font-size:13px;color:#555;">This link works once and expires in 60 minutes. If you didn't request it, you can safely ignore this email.</p>`));
  })().catch(e => console.error("[account] reset request failed:", e.message));
}));

app.post("/account/reset", requireFlag(DONOR_ACCOUNTS_ENABLED), accountIpLimiter, wrap(async (req, res) => {
  const token = String(req.body?.token || "");
  const password = String(req.body?.password || "");
  if (password.length < 8 || password.length > 200) return res.status(400).json({ error: "Password must be at least 8 characters" });
  if (!token || token.length > 300) return res.status(400).json({ error: "invalid_link" });
  const rows = await query(
    `UPDATE donor_account_resets SET used_at = NOW()
     WHERE token_hash = ? AND used_at IS NULL AND superseded_at IS NULL AND expires_at > NOW()
     RETURNING account_id`, [sha256hex(token)]);
  if (!rows.length) return res.status(400).json({ error: "invalid_link", message: "That link has expired or was already used." });
  const accountId = rows[0].account_id;
  // A reset by email-receipt is ALSO proof of email control — it verifies the
  // account (the BUILD-45 magic-link-only migration path: request a reset,
  // set a password, done).
  await run(
    `UPDATE donor_accounts SET password_hash = ?, email_verified_at = COALESCE(email_verified_at, NOW()), updated_at = NOW() WHERE id = ?`,
    [bcrypt.hashSync(password, 12), accountId]);
  // Invalidate every outstanding reset token AND every session (password change).
  await run(`UPDATE donor_account_resets SET superseded_at = NOW() WHERE account_id = ? AND used_at IS NULL AND superseded_at IS NULL`, [accountId]);
  await revokeAccountSessions(accountId, null);
  const [acct] = await query(`SELECT email FROM donor_accounts WHERE id = ?`, [accountId]);
  await donorAudit(accountId, acct?.email, "password_reset", req);
  await linkDonorAccount(accountId);
  await mintAccountSession(res, accountId, acct.email, req);
  res.json({ ok: true });
}));

app.post("/account/change-password", requireDonorAccount, wrap(async (req, res) => {
  const acct = req.donorAccount;
  const current = String(req.body?.current || "");
  const next = String(req.body?.next || "");
  if (next.length < 8 || next.length > 200) return res.status(400).json({ error: "Password must be at least 8 characters" });
  // An account with a password requires it; a passwordless (magic-link-era)
  // account may set one — the session itself is proof of email control.
  if (acct.password_hash && !bcrypt.compareSync(current, acct.password_hash)) {
    return res.status(401).json({ error: "invalid_credentials", message: "Current password is incorrect." });
  }
  await run(`UPDATE donor_accounts SET password_hash = ?, updated_at = NOW() WHERE id = ?`, [bcrypt.hashSync(next, 12), acct.id]);
  await revokeAccountSessions(acct.id, req.donorSession.token_hash); // every OTHER session dies
  await donorAudit(acct.id, acct.email, "password_changed", req);
  res.json({ ok: true });
}));

// ── §1.1 email change — confirmed at the OLD address first, then the new
// address must independently verify before it links anything.
app.post("/account/change-email", requireDonorAccount, accountIpLimiter, wrap(async (req, res) => {
  const acct = req.donorAccount;
  const newEmail = foldEmail(req.body?.email);
  if (!EMAIL_RX.test(newEmail) || newEmail.length > 320) return res.status(400).json({ error: "That email doesn't look right" });
  res.json({ received: true, message: "Check your CURRENT email address to confirm this change." });
  (async () => {
    const token = crypto.randomBytes(32).toString("base64url");
    await run(
      `UPDATE donor_accounts SET pending_email = ?, email_change_token_hash = ?, email_change_expires_at = NOW() + INTERVAL '60 minutes' WHERE id = ?`,
      [newEmail, sha256hex(token), acct.id]);
    await donorAudit(acct.id, acct.email, "email_change_requested", req, { to: newEmail });
    await sendDonorLifecycleEmail("email_change", acct.email, `Confirm your email change · ${CONSUMER_BRAND}`,
      consumerEmailHtml(`<p>You asked to change your account email to <strong>${escHtmlWf(newEmail)}</strong>. To confirm, use this link (sent to your CURRENT address on purpose):</p>
        <p style="text-align:center;margin:28px 0;"><a href="${publicAppUrl()}/giving/confirm-email#token=${token}" style="background:#c9a84c;color:#0f1a12;text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:700;display:inline-block;">Confirm change</a></p>
        <p style="font-size:13px;color:#555;">If this wasn't you, change your password now, this link expires in 60 minutes and works once.</p>`));
  })().catch(e => console.error("[account] email change failed:", e.message));
}));

app.post("/account/change-email/confirm", requireFlag(DONOR_ACCOUNTS_ENABLED), accountIpLimiter, wrap(async (req, res) => {
  const token = String(req.body?.token || "");
  if (!token || token.length > 300) return res.status(400).json({ error: "invalid_link" });
  const rows = await query(
    `SELECT id, email, pending_email FROM donor_accounts
     WHERE email_change_token_hash = ? AND email_change_expires_at > NOW()`, [sha256hex(token)]);
  if (!rows.length || !rows[0].pending_email) return res.status(400).json({ error: "invalid_link", message: "That link has expired or was already used." });
  const acct = rows[0];
  const taken = await query(
    `SELECT id FROM donor_accounts WHERE email = ? UNION SELECT account_id FROM donor_account_aliases WHERE email = ? AND verified_at IS NOT NULL`,
    [acct.pending_email, acct.pending_email]);
  if (taken.length) return res.status(400).json({ error: "email_taken", message: "That address is already in use on another account." });
  const verifyToken = crypto.randomBytes(32).toString("base64url");
  // The new email is NOT verified yet — links only after its own verification.
  await run(
    `UPDATE donor_accounts SET email = ?, pending_email = NULL, email_change_token_hash = NULL, email_change_expires_at = NULL,
       email_verified_at = NULL, verify_token_hash = ?, verify_expires_at = NOW() + INTERVAL '60 minutes', updated_at = NOW()
     WHERE id = ?`,
    [acct.pending_email, sha256hex(verifyToken), acct.id]);
  await revokeAccountSessions(acct.id, null); // email changed → every session dies
  await donorAudit(acct.id, acct.pending_email, "email_changed", req, { from: acct.email });
  await sendDonorLifecycleEmail("verify", acct.pending_email, `Verify your new email · ${CONSUMER_BRAND}`,
    consumerEmailHtml(`<p>Almost done: verify your new address to finish the change:</p>
      <p style="text-align:center;margin:28px 0;"><a href="${publicAppUrl()}/giving/verify#token=${verifyToken}" style="background:#c9a84c;color:#0f1a12;text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:700;display:inline-block;">Verify my email</a></p>`));
  res.json({ ok: true, message: "Confirmed. Now verify the new address from its own inbox." });
}));

// ── §1.2 aliases — proof of control of the ALIAS address, single-use, no
// enumeration, no cross-account claim (S-12).
app.post("/account/aliases", requireDonorAccount, accountIpLimiter, accountEmailLimiter, wrap(async (req, res) => {
  const acct = req.donorAccount;
  const email = foldEmail(req.body?.email);
  if (!EMAIL_RX.test(email) || email.length > 320) return res.status(400).json({ error: "That email doesn't look right" });
  res.json({ received: true, message: "Check that inbox for a confirmation link." });
  (async () => {
    const taken = await query(
      `SELECT id FROM donor_accounts WHERE email = ? UNION SELECT account_id FROM donor_account_aliases WHERE email = ? AND verified_at IS NOT NULL`,
      [email, email]);
    if (taken.length && !(taken.length === 1 && taken[0].id === acct.id)) {
      await donorAudit(acct.id, email, "alias_conflict", req);
      return; // identical outward response — no oracle for "someone else owns this"
    }
    const token = crypto.randomBytes(32).toString("base64url");
    await run(
      `INSERT INTO donor_account_aliases (id,account_id,email,token_hash,token_expires_at)
       VALUES (?,?,?,?, NOW() + INTERVAL '60 minutes')
       ON CONFLICT (account_id,email) DO UPDATE SET token_hash = EXCLUDED.token_hash, token_expires_at = EXCLUDED.token_expires_at`,
      [newId("dal"), acct.id, email, sha256hex(token)]);
    await donorAudit(acct.id, email, "alias_requested", req);
    await sendDonorLifecycleEmail("alias", email, `Confirm this email · ${CONSUMER_BRAND}`,
      consumerEmailHtml(`<p>Confirm that this address is yours to see the giving recorded under it in your dashboard:</p>
        <p style="text-align:center;margin:28px 0;"><a href="${publicAppUrl()}/giving/confirm-alias#token=${token}" style="background:#c9a84c;color:#0f1a12;text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:700;display:inline-block;">Yes, this is my email</a></p>
        <p style="font-size:13px;color:#555;">This link works once and expires in 60 minutes. If you didn't request it, ignore this email, nothing will be linked.</p>`));
  })().catch(e => console.error("[account] alias request failed:", e.message));
}));

app.post("/account/aliases/verify", requireFlag(DONOR_ACCOUNTS_ENABLED), accountIpLimiter, wrap(async (req, res) => {
  const token = String(req.body?.token || "");
  if (!token || token.length > 300) return res.status(400).json({ error: "invalid_link" });
  // Atomic single-use consume; the partial-unique index on verified emails is
  // the last line against a cross-account race.
  const rows = await query(
    `UPDATE donor_account_aliases SET verified_at = NOW(), token_hash = NULL, token_expires_at = NULL
     WHERE token_hash = ? AND token_expires_at > NOW() AND verified_at IS NULL
     RETURNING id, account_id, email`, [sha256hex(token)]).catch(() => []);
  if (!rows.length) return res.status(400).json({ error: "invalid_link", message: "That link has expired or was already used." });
  const al = rows[0];
  await donorAudit(al.account_id, al.email, "alias_verified", req);
  const linked = await linkAccountEmail(al.account_id, al.email);
  res.json({ ok: true, linkedOrgs: linked });
}));

app.delete("/account/aliases/:id", requireDonorAccount, wrap(async (req, res) => {
  const r = await run(`DELETE FROM donor_account_aliases WHERE id = ? AND account_id = ?`, [req.params.id, req.donorAccount.id]);
  if (!r.changes) return res.status(404).json({ error: "not_found" });
  await donorAudit(req.donorAccount.id, req.donorAccount.email, "alias_removed", req, { aliasId: req.params.id });
  res.json({ ok: true });
}));

// ── §1.2 unlink / relink — donor-initiated, immediate, audit-rowed ─────────
app.post("/account/links/:id/unlink", requireDonorAccount, wrap(async (req, res) => {
  const r = await query(
    `UPDATE donor_account_links SET unlinked_at = NOW()
     WHERE id = ? AND account_id = ? AND unlinked_at IS NULL RETURNING org_id`, [req.params.id, req.donorAccount.id]);
  if (!r.length) return res.status(404).json({ error: "not_found" });
  await donorAudit(req.donorAccount.id, req.donorAccount.email, "unlinked", req, { orgId: r[0].org_id });
  res.json({ ok: true });
}));
app.post("/account/links/:id/relink", requireDonorAccount, wrap(async (req, res) => {
  const r = await query(
    `UPDATE donor_account_links SET unlinked_at = NULL
     WHERE id = ? AND account_id = ? AND unlinked_at IS NOT NULL RETURNING org_id`, [req.params.id, req.donorAccount.id]);
  if (!r.length) return res.status(404).json({ error: "not_found" });
  await donorAudit(req.donorAccount.id, req.donorAccount.email, "relinked", req, { orgId: r[0].org_id });
  res.json({ ok: true });
}));

// ── account deletion — links + account PII gone; each org's own donor
// records untouched (their data about their donor is theirs).
app.delete("/account", requireDonorAccount, wrap(async (req, res) => {
  const acct = req.donorAccount;
  await revokeAccountSessions(acct.id, null);
  await donorAudit(acct.id, null, "account_deleted", req);
  await run(`UPDATE donor_account_audit SET email = NULL WHERE account_id = ?`, [acct.id]); // PII scrub, trail kept
  await run(`DELETE FROM donor_accounts WHERE id = ?`, [acct.id]); // CASCADE: aliases, links, resets
  clearPortalCookie(res);
  res.json({ ok: true });
}));

// ── §2 the dashboard — read-time aggregation, donor's eyes only ────────────
// No cross-org rollup is ever stored; every figure is a live SUM over the same
// per-org ledgers the org portal reads. Display filter: linked AND listed.
app.get("/account/me", requireDonorAccount, wrap(async (req, res) => {
  const acct = req.donorAccount;
  await linkDonorAccount(acct.id); // lazy idempotent re-link (freshness)
  const aliases = await query(`SELECT id, email, verified_at FROM donor_account_aliases WHERE account_id = ? ORDER BY created_at`, [acct.id]);
  const links = await query(
    `SELECT l.id, l.org_id, l.donor_id, l.via_email, l.unlinked_at, o.name AS org_name, o.org_slug,
            ps.network_listed, ps.display_name, ps.primary_color, ps.accent_color, COALESCE(ps.logo_url, ps.logo_data) AS logo_data
     FROM donor_account_links l
     JOIN orgs o ON o.id = l.org_id
     JOIN portal_settings ps ON ps.org_id = l.org_id AND ps.enabled = true
     WHERE l.account_id = ?`, [acct.id]);
  // BUILD-47: follows the account manages (an org with any link row renders
  // through the link, so those follows are informational here).
  const follows = await query(
    `SELECT f.id, f.org_id, o.org_slug, COALESCE(ps.display_name, o.name) AS name
     FROM donor_org_follows f
     JOIN orgs o ON o.id = f.org_id
     JOIN portal_settings ps ON ps.org_id = f.org_id AND ps.enabled = true AND ps.network_listed = true
     WHERE f.account_id = ? ORDER BY f.created_at DESC`, [acct.id]);
  const linkedOrgIds = new Set(links.map(l => l.org_id));
  res.json({
    brand: CONSUMER_BRAND,
    email: acct.email,
    verified: !!acct.email_verified_at,
    hasPassword: !!acct.password_hash,
    aliases: aliases.map(a => ({ id: a.id, email: a.email, verified: !!a.verified_at })),
    links: links.map(l => ({
      id: l.id, orgSlug: l.org_slug, orgName: displayNameCase(l.display_name || l.org_name),
      viaEmail: l.via_email, unlinked: !!l.unlinked_at, listed: l.network_listed === true,
      accent: l.accent_color || null, primary: l.primary_color || null, logo: l.logo_data || null,
    })),
    follows: follows.map(f => ({
      id: f.id, orgSlug: f.org_slug, orgName: displayNameCase(f.name), converted: linkedOrgIds.has(f.org_id),
    })),
  });
}));

app.get("/account/dashboard", requireDonorAccount, wrap(async (req, res) => {
  const acct = req.donorAccount;
  await linkDonorAccount(acct.id);
  const links = await query(
    `SELECT l.org_id, l.donor_id, l.via_email, o.name AS org_name, o.org_slug,
            ps.display_name, ps.primary_color, ps.accent_color, COALESCE(ps.logo_url, ps.logo_data) AS logo_data,
            COALESCE(ps.header_image_url, ps.header_image_data) AS header_image_data, ps.background_tint, ps.button_color,
            ps.type_pairing, ps.card_style, ps.footer_text, o.ein AS ein_line, ps.contact_email
     FROM donor_account_links l
     JOIN orgs o ON o.id = l.org_id
     JOIN portal_settings ps ON ps.org_id = l.org_id AND ps.enabled = true AND ps.network_listed = true
     WHERE l.account_id = ? AND l.unlinked_at IS NULL`, [acct.id]);
  const byOrg = new Map(); // org_id → { donorIds, meta }
  for (const l of links) {
    if (!byOrg.has(l.org_id)) byOrg.set(l.org_id, { donorIds: [], meta: l });
    byOrg.get(l.org_id).donorIds.push(l.donor_id);
  }
  const orgCards = [];
  let totalYtd = 0, totalLifetime = 0;
  const impactMerged = [];
  // BUILD-54 §1 — this was the FINDINGS-flagged N+1: 4 sequential queries per
  // linked org on every dashboard view. Donor ids are globally unique (one
  // org each), so one GROUP BY org_id over the full donor-id list is exactly
  // the per-org loop's result; impact matching and the follows read join the
  // same parallel batch.
  const allOrgIds = [...byOrg.keys()];
  const allDonorIds = links.map(l => l.donor_id);
  const [aggRows, recRows, impactPerOrg, followRows] = await Promise.all([
    // NUMBERS-3: one core, many faces (shared/numbers/donorTotals.js). Each
    // org's card is the profile's Lifetime and last gift, and This year is
    // that org's own fiscal year to its today, not the server's calendar year.
    NUMBERS.donorTotals.totalsByOrg(query, links),

    allOrgIds.length ? query(
      `SELECT org_id, COUNT(*)::int n FROM recurring_subscriptions
       WHERE org_id = ANY(?) AND donor_id = ANY(?) AND status IN ('active','past_due','recovering','recovered','paused')
       GROUP BY org_id`,
      [allOrgIds, allDonorIds]) : Promise.resolve([]),
    Promise.all(allOrgIds.map(orgId => matchImpactUpdates(orgId, byOrg.get(orgId).donorIds))),
    query(
      `SELECT f.id, f.org_id, o.org_slug, COALESCE(ps.display_name, o.name) AS name,
              COALESCE(ps.logo_url, ps.logo_data) AS logo_data, ps.primary_color, ps.accent_color, ps.directory_description,
              COALESCE(ps.header_image_url, ps.header_image_data) AS header_image_data, ps.background_tint, ps.button_color,
              ps.type_pairing, ps.card_style, ps.footer_text, o.ein AS ein_line, ps.contact_email
       FROM donor_org_follows f
       JOIN orgs o ON o.id = f.org_id
       JOIN portal_settings ps ON ps.org_id = f.org_id AND ps.enabled = true AND ps.network_listed = true
       WHERE f.account_id = ?
         AND NOT EXISTS (SELECT 1 FROM donor_account_links l WHERE l.account_id = f.account_id AND l.org_id = f.org_id)
       ORDER BY f.created_at DESC`, [acct.id]),
  ]);
  const aggByOrg = aggRows;
  const recByOrg = new Map(recRows.map(r => [r.org_id, r.n]));
  let orgIdx = 0;
  for (const [orgId, { meta }] of byOrg) {
    const t = aggByOrg.get(orgId) || { lifetime: 0, thisYear: 0, last: null };
    const card = {
      orgSlug: meta.org_slug,
      orgName: displayNameCase(meta.display_name || meta.org_name),
      primary: meta.primary_color || null, accent: meta.accent_color || null, logo: meta.logo_data || null,
      // BUILD-48 — the full presentation theme, for the single-org TAKEOVER
      // and the multi-org card's own theming (banner, card style, fonts).
      // Same donor-eyes-only surface; nothing here is org-side-visible.
      theme: {
        ...portalCardTheme(meta),
        headerImage: meta.header_image_data || null,
        logo: meta.logo_data || null,
        displayName: displayNameCase(meta.display_name || meta.org_name),
        footerText: meta.footer_text || null,
        einLine: require("../server/org/einLine").einLineOf(meta.ein_line),   // MONEY-4: orgs.ein
        contactEmail: meta.contact_email || null,
      },
      ytd: t.thisYear, lifetime: t.lifetime,
      lastGiftDate: t.last, recurringCount: recByOrg.get(orgId) || 0,
    };
    totalYtd += card.ytd; totalLifetime += card.lifetime;
    orgCards.push(card);
    for (const u of impactPerOrg[orgIdx++]) impactMerged.push({ ...u, orgSlug: meta.org_slug, orgName: card.orgName, logo: card.logo });
  }
  orgCards.sort((a, b) => b.ytd - a.ytd || b.lifetime - a.lifetime);
  // BUILD-47 followed cards — display precedence: an org with ANY link row is
  // excluded here (an active link renders with full history above; an
  // unlinked row means the donor hid the org, and a follow must not
  // resurface it). A followed card carries NO history figures at all — no $0
  // rows pretending to be history — just identity, the give path, and
  // org-wide impact updates.
  const followedCards = [];
  // Org-wide impact updates only — a follow has no gift attribution to match
  // against, and must never borrow anyone else's. Fetched in parallel.
  const followImpact = await Promise.all(followRows.map(f => matchImpactUpdates(f.org_id, [])));
  let followIdx = 0;
  for (const f of followRows) {
    followedCards.push({
      followId: f.id, orgSlug: f.org_slug, orgName: displayNameCase(f.name),
      primary: f.primary_color || null, accent: f.accent_color || null, logo: f.logo_data || null,
      description: f.directory_description || null,
      // BUILD-48 — identity theming only; a follow still carries ZERO history.
      theme: {
        ...portalCardTheme(f),
        headerImage: f.header_image_data || null,
        logo: f.logo_data || null,
        displayName: displayNameCase(f.name),
        footerText: f.footer_text || null,
        einLine: require("../server/org/einLine").einLineOf(f.ein_line),   // MONEY-4: orgs.ein
        contactEmail: f.contact_email || null,
      },
    });
    for (const u of followImpact[followIdx++]) impactMerged.push({ ...u, orgSlug: f.org_slug, orgName: displayNameCase(f.name), logo: f.logo_data || null });
  }
  // BUILD-62 Part 5 — DEDUP the donor's impact feed. An org can publish two
  // updates with the SAME title — e.g. one TARGETED to a fund the donor gave to
  // (which carries a photo) and one ORG-WIDE (photoless) — and matchImpactUpdates
  // returns both, so the same story rendered TWICE on the donor's home surface:
  // once with the photograph, once photoless. Collapse by (org, normalized
  // title), keeping the richest entry — a photo'd one beats a photoless one,
  // then a matched (targeted) one, then the most recent.
  const normImpactTitle = t => String(t || "").trim().toLowerCase().replace(/\s+/g, " ");
  const impactScore = u => ((u.photos && u.photos.length) ? 2 : 0) + (u.matched ? 1 : 0);
  const impactBest = new Map();
  for (const u of impactMerged) {
    const key = `${u.orgSlug}::${normImpactTitle(u.title)}`;
    const prev = impactBest.get(key);
    if (!prev
      || impactScore(u) > impactScore(prev)
      || (impactScore(u) === impactScore(prev) && new Date(u.date) > new Date(prev.date))) {
      impactBest.set(key, u);
    }
  }
  const impactDeduped = [...impactBest.values()];
  // Millisecond-precision newest-first: String(Date) stringifies at SECOND
  // precision, so a string sort tie-broke same-second updates arbitrarily and
  // the deterministic-order assertion caught it on CI (2026-08-12).
  impactDeduped.sort((a, b) => new Date(b.date) - new Date(a.date));
  await donorAudit(acct.id, acct.email, "dashboard_viewed", req);
  res.json({
    brand: CONSUMER_BRAND,
    totals: { ytd: totalYtd, lifetime: totalLifetime, orgCount: orgCards.length },
    orgs: orgCards,
    followed: followedCards,
    impact: impactDeduped.slice(0, 20),
  });
}));

app.get("/account/recurring", requireDonorAccount, wrap(async (req, res) => {
  const acct = req.donorAccount;
  const rows = await query(
    `SELECT rs.id, rs.org_id, rs.amount, rs.interval, rs.status, rs.paused_at, rs.resume_at, rs.canceled_at,
            o.org_slug, COALESCE(ps.display_name, o.name) AS org_name
     FROM recurring_subscriptions rs
     JOIN donor_account_links l ON l.org_id = rs.org_id AND l.donor_id = rs.donor_id
       AND l.account_id = ? AND l.unlinked_at IS NULL
     JOIN orgs o ON o.id = rs.org_id
     JOIN portal_settings ps ON ps.org_id = rs.org_id AND ps.enabled = true AND ps.network_listed = true
     ORDER BY rs.created_at DESC`, [acct.id]);
  res.json({
    recurring: rows.map(r => ({
      id: r.id, orgSlug: r.org_slug, orgName: displayNameCase(r.org_name),
      amount: parseFloat(r.amount) || 0, interval: r.interval || "month", status: r.status,
      pausedAt: r.paused_at, resumeAt: r.resume_at, canceledAt: r.canceled_at,
    })),
  });
}));

// Tax-summary: per-year totals per org + receipt pointers. "For your records —
// consult your tax preparer" — nothing tax-specific beyond ledger totals.
app.get("/account/tax-summary", requireDonorAccount, wrap(async (req, res) => {
  const acct = req.donorAccount;
  const rows = await query(
    `SELECT LEFT(g.date,4) AS year, g.org_id, o.org_slug, COALESCE(ps.display_name, o.name) AS org_name,
            ${NUMBERS.money.MONEY_SUM("g")} AS total, (COUNT(*) FILTER (WHERE g.amount > 0))::int AS gifts
     FROM gifts g
     JOIN donor_account_links l ON l.org_id = g.org_id AND l.donor_id = g.donor_id
       AND l.account_id = ? AND l.unlinked_at IS NULL
     JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id AND ${NUMBERS.money.LIVE("d")}
     JOIN orgs o ON o.id = g.org_id
     JOIN portal_settings ps ON ps.org_id = g.org_id AND ps.enabled = true AND ps.network_listed = true
     -- NUMBERS-4: money (shared/numbers/money.js): a soft or matching credit row is not a gift they gave.
     -- NUMBERS-5: a record the org deleted is not theirs, and an undated gift is in no year.
     WHERE ${NUMBERS.money.MONEY("g")} AND g.date IS NOT NULL AND g.date <> ''
     GROUP BY LEFT(g.date,4), g.org_id, o.org_slug, org_name
     ORDER BY year DESC, total DESC`, [acct.id]);
  const receipts = await query(
    `SELECT r.id, r.org_id, r.type, r.receipt_number, r.amount, r.tax_year, r.created_at, o.org_slug
     FROM receipts r
     JOIN donor_account_links l ON l.org_id = r.org_id AND l.donor_id = r.donor_id
       AND l.account_id = ? AND l.unlinked_at IS NULL
     JOIN orgs o ON o.id = r.org_id
     JOIN portal_settings ps ON ps.org_id = r.org_id AND ps.enabled = true AND ps.network_listed = true
     WHERE r.voided_at IS NULL ORDER BY r.created_at DESC LIMIT 300`, [acct.id]);
  res.json({
    note: "For your records, consult your tax preparer.",
    years: rows.map(r => ({ year: r.year, orgSlug: r.org_slug, orgName: displayNameCase(r.org_name), total: parseFloat(r.total) || 0, gifts: r.gifts })),
    receipts: receipts.map(r => ({ id: r.id, orgSlug: r.org_slug, type: r.type, number: r.receipt_number, amount: parseFloat(r.amount) || 0, taxYear: r.tax_year, date: r.created_at })),
  });
}));

app.get("/network/directory", requireDonorAccount, directorySearchLimiter, wrap(async (req, res) => {
  const qRaw = String(req.query.q || "").trim().slice(0, 120);
  const page = Math.min(200, Math.max(0, parseInt(req.query.page, 10) || 0));
  const pageSize = 20;
  if (qRaw.length < 2) return res.json({ results: [], total: 0, page: 0, pageSize });
  const like = "%" + qRaw.toLowerCase().replace(/[\\%_]/g, "\\$&") + "%";
  const einQ = qRaw.replace(/\D/g, "");
  // EIN search is exact-9-digit only — no prefix probing of the registry.
  const einClause = einQ.length === 9 ? "OR REGEXP_REPLACE(COALESCE(o.ein,''),'\\D','','g') = ?" : "";
  const params = [like, like, like];
  if (einClause) params.push(einQ);
  const rows = await query(
    `SELECT o.org_slug, o.id AS org_id,
            COALESCE(ps.display_name, o.name) AS name,
            ps.directory_description, ps.directory_city, ps.directory_state,
            COALESCE(ps.logo_url, ps.logo_data) AS logo_data, ps.primary_color, ps.accent_color,
            COUNT(*) OVER() AS total
     FROM portal_settings ps
     JOIN orgs o ON o.id = ps.org_id
     WHERE ps.enabled = true AND ps.network_listed = true
       AND (LOWER(COALESCE(ps.display_name, o.name)) LIKE ? ESCAPE '\\'
            OR LOWER(COALESCE(ps.directory_city,'')) LIKE ? ESCAPE '\\'
            OR LOWER(COALESCE(ps.directory_state,'')) LIKE ? ESCAPE '\\'
            ${einClause})
     ORDER BY COALESCE(ps.display_name, o.name), o.org_slug
     LIMIT ${pageSize} OFFSET ${page * pageSize}`, params);
  // Annotate with the CALLER'S OWN state only (their links/follows) so the
  // client can label "In your dashboard" / "Following" — donor's data, no
  // one else's.
  const orgIds = rows.map(r => r.org_id);
  const mine = orgIds.length ? await query(
    `SELECT org_id, 'link' AS kind FROM donor_account_links WHERE account_id = ? AND org_id = ANY(?) AND unlinked_at IS NULL
     UNION SELECT org_id, 'follow' AS kind FROM donor_org_follows WHERE account_id = ? AND org_id = ANY(?)`,
    [req.donorAccount.id, orgIds, req.donorAccount.id, orgIds]) : [];
  const linked = new Set(mine.filter(m => m.kind === "link").map(m => m.org_id));
  const followed = new Set(mine.filter(m => m.kind === "follow").map(m => m.org_id));
  res.json({
    total: rows.length ? parseInt(rows[0].total, 10) : 0, page, pageSize,
    results: rows.map(r => ({
      orgSlug: r.org_slug,
      name: displayNameCase(r.name),
      city: r.directory_city || null, state: r.directory_state || null,
      description: r.directory_description || null,
      logo: r.logo_data || null, primary: r.primary_color || null, accent: r.accent_color || null,
      linked: linked.has(r.org_id), followed: followed.has(r.org_id) && !linked.has(r.org_id),
    })),
  });
}));

// The add flow — exactly three outcomes, decided server-side, ONE code path:
//   1. a verified email matches a donor record there → the existing link job
//      creates the link; the dashboard shows full history.
//   2. no match → the follow row is what remains; the dashboard shows a
//      followed card with zero history.
//   3. (later) any verified email match — alias verify runs the same link
//      job — converts the follow to a link automatically via display
//      precedence.
// Every branch does the same work and returns the same body — no timing or
// shape oracle for "we found a record under another email".
app.post("/account/orgs/add", requireDonorAccount, addOrgLimiter, wrap(async (req, res) => {
  const acct = req.donorAccount;
  const slug = String(req.body?.orgSlug || "").slice(0, 120);
  const [org] = await query(
    `SELECT o.id, o.org_slug FROM orgs o
     JOIN portal_settings ps ON ps.org_id = o.id AND ps.enabled = true AND ps.network_listed = true
     WHERE o.org_slug = ?`, [slug]);
  if (!org) return res.status(404).json({ error: "not_found" });
  await run(
    `INSERT INTO donor_org_follows (id,account_id,org_id) VALUES (?,?,?)
     ON CONFLICT (account_id, org_id) DO NOTHING`,
    [newId("dof"), acct.id, org.id]);
  // An explicit re-add of an org the donor previously hid is donor-initiated
  // — the one sanctioned relink outside the /links/:id/relink route.
  const relinked = await query(
    `UPDATE donor_account_links SET unlinked_at = NULL
     WHERE account_id = ? AND org_id = ? AND unlinked_at IS NOT NULL RETURNING id`, [acct.id, org.id]);
  // The existing idempotent link job — the same lazy pass every dashboard
  // read runs; a verified-email match links, no match is a strict no-op.
  await linkDonorAccount(acct.id);
  await donorAudit(acct.id, acct.email, "org_added", req, { orgId: org.id, relinked: relinked.length > 0 });
  res.json({ ok: true });
}));

// Unfollow — remove the card. Audit-rowed, zero org-side effect (the row is
// dashboard-side state; no org table is touched).
app.delete("/account/follows/:id", requireDonorAccount, wrap(async (req, res) => {
  const r = await query(
    `DELETE FROM donor_org_follows WHERE id = ? AND account_id = ? RETURNING org_id`,
    [req.params.id, req.donorAccount.id]);
  if (!r.length) return res.status(404).json({ error: "not_found" });
  await donorAudit(req.donorAccount.id, req.donorAccount.email, "unfollowed", req, { orgId: r[0].org_id });
  res.json({ ok: true });
}));

// ═══ §3 — nonprofit self-serve signup, GATED ═══════════════════════════════
const einDigits = (raw) => String(raw || "").replace(/\D/g, "").slice(0, 9); // registry stores digits-only (distinct from receipts' XX-XXXXXXX normalizeEin)
// Informational name-similarity for the review screen — token overlap only,
// NEVER an auto-approve signal (nothing auto-approves in v1).
function einNameScore(a, b) {
  const toks = s => new Set(String(s || "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(w => w.length > 2));
  const A = toks(a), B = toks(b);
  if (!A.size || !B.size) return 0;
  let hit = 0; for (const w of A) if (B.has(w)) hit++;
  return Math.round((hit / Math.min(A.size, B.size)) * 100);
}

app.get("/network/config", (req, res) => {
  // Non-secret feature-flag booleans for the client surfaces.
  res.json({ donorAccounts: DONOR_ACCOUNTS_ENABLED, networkSignup: NETWORK_SIGNUP_ENABLED });
});

app.post("/network/signup", requireFlag(NETWORK_SIGNUP_ENABLED), networkSignupLimiter, wrap(async (req, res) => {
  const { orgName, ein: rawEin, email, password, website } = req.body || {};
  const name = String(orgName || "").trim().slice(0, 200);
  const ein = einDigits(rawEin);
  const em = foldEmail(email);
  if (!name || !EMAIL_RX.test(em) || String(password || "").length < 8) return res.status(400).json({ error: "Name, email, and a password of 8+ characters are required" });
  if (ein.length !== 9) return res.status(400).json({ error: "EIN must be 9 digits" });
  if (req.body?.consent !== true) return res.status(400).json({ error: "consent_required", message: "Please agree to the Terms and Privacy Policy." });
  // SECURE-1: the website is shown to the super admin as a link, so it is a
  // web address or nothing (webAddress.js); "javascript:…" is refused here.
  const site = require("../server/shared/webAddress").webAddress(website);
  if (site === null) return res.status(400).json({ error: "bad_website", message: "The website should be a web address, like yourorg.org." });
  const existingUser = await query(`SELECT id FROM users WHERE email = ?`, [em]);
  if (existingUser.length) return res.status(409).json({ error: "email_in_use", message: "That email already has a Steward login." });

  const einResult = await einLookup(ein);
  const emailDomain = em.split("@")[1] || "";
  const siteDomain = String(website || "").replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0].toLowerCase();
  const domainCheck = {
    emailDomain, websiteDomain: siteDomain || null,
    plausible: !!siteDomain && (emailDomain === siteDomain || emailDomain.endsWith("." + siteDomain) || siteDomain.endsWith("." + emailDomain)),
    freeMail: ["gmail.com", "yahoo.com", "outlook.com", "hotmail.com", "aol.com", "icloud.com"].includes(emailDomain),
  };

  // S-15: a second signup on a claimed EIN becomes a DISPUTE row that touches
  // nothing about the existing holder — never a duplicate listing, and the
  // dispute can only ever be resolved by a human in the review queue.
  const einHolder = await query(
    `SELECT id, org_id, status FROM network_applications WHERE ein = ? AND status IN ('pending','approved','held') LIMIT 1`, [ein]);

  const orgId = newId("org");
  const slugBase = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "org";
  const orgSlug = `${slugBase}-${randomHex(4)}`;
  await run(
    `INSERT INTO orgs (id, name, org_slug, plan, subscription_status, onboarding_complete, ein, emails_enabled, staff_mail_enabled)
     VALUES (?,?,?,?,?,1,?,false,false)`,
    [orgId, name, orgSlug, "portal", "active", ein]);
  // BUILD-58 W-3: /network/signup mints onboarding_complete=1 and never runs
  // the onboarding step that used to (incidentally) provision the chart of
  // accounts — the exact hole the BUILD-57 walk found. Provision at birth.
  await ensureOrgLedger(orgId).catch(e => console.error("[network] ledger provisioning:", e.message));
  const userId = newId("user");
  await run(
    `INSERT INTO users (id, org_id, email, password_hash, name, role) VALUES (?,?,?,?,?,'admin')`,
    [userId, orgId, em, bcrypt.hashSync(String(password), 12), name + " admin"]);
  // Portal row exists but DISABLED + unlisted: an unapproved org is invisible
  // and un-giftable on every route (S-14) until a human approves.
  await run(
    `INSERT INTO portal_settings (org_id, enabled, network_listed, display_name) VALUES (?, false, false, ?)
     ON CONFLICT (org_id) DO NOTHING`, [orgId, name]);
  const appId = newId("napp");
  const status = einHolder.length ? "dispute" : "pending";
  const decision = [{ at: new Date().toISOString(), by: "system", action: "created", consent: true, detail: einHolder.length ? `EIN already claimed by ${einHolder[0].org_id}: routed to dispute queue` : "application created" }];
  await run(
    `INSERT INTO network_applications (id, org_id, ein, status, ein_result, domain_check, website, disputed_org_id, decisions)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [appId, orgId, ein, status, JSON.stringify({ ...einResult, nameScore: einResult.found ? einNameScore(name, einResult.name) : null }),
     JSON.stringify(domainCheck), site || null,
     einHolder[0]?.org_id || null, JSON.stringify(decision)]);

  // Same staff JWT the normal login mints — the org admin proceeds to Stripe
  // Connect onboarding from Settings; the listing stays gated regardless.
  const { token } = await require("../server/auth/twoFactor").issueSession({ id: userId, org_id: orgId, email: em, role: "admin" }, req, signToken);
  res.status(201).json({
    token,
    user: { id: userId, email: em, role: "admin", orgId },
    org: { id: orgId, name, org_slug: orgSlug, plan: "portal" },
    application: { id: appId, status },
    nextSteps: ["Complete Stripe onboarding (Settings → Giving)", "We verify your EIN against the IRS list", "A human reviews and approves your listing"],
  });
}));

// The org's own gate checklist (staff view of where they stand).
app.get("/network/application", requireAuth, wrap(async (req, res) => {
  const [appRow] = await query(`SELECT * FROM network_applications WHERE org_id = ?`, [req.user.orgId]);
  if (!appRow) return res.status(404).json({ error: "not_found" });
  const [org] = await query(`SELECT stripe_account_id, stripe_connected FROM orgs WHERE id = ?`, [req.user.orgId]);
  // W-1: show the org the TRUTH from Stripe (charges_enabled), not the
  // link-created flag; null = Stripe unreachable right now.
  const chk = await stripeChargesEnabled(org?.stripe_account_id);
  res.json({
    status: appRow.status, ein: appRow.ein, einResult: appRow.ein_result, domainCheck: appRow.domain_check,
    stripeConnected: !!(org?.stripe_connected && org?.stripe_account_id),
    chargesEnabled: chk.definitive ? chk.ok : null,
    website: appRow.website,
  });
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
];
function mountAll(ctx) {
  const shared = Object.assign({}, ctx, { parseVideoRef });
  for (const m of MODULES) Object.assign(shared, require(m).mount(shared));
  mount(shared);
}
// SPLIT-3 end

module.exports = { routers, mount: mountAll, parseVideoRef };
