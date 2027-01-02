// server/give/pages.js — giving pages and the page builder: pages, campaign templates and plans, forms, the embed, the page editor and the org-wide form.
//
// SPLIT-3: moved VERBATIM from routes/give.js. Nothing in it changed.
//
// routes/give.js mounts it: each router below sits inside give.js's r0 or r1 at the
// place its routes held in the one file, so Express tries them in the same order.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") (scripts/lib/readSource.js).
const express = require("express");
const VP = require("../volunteers/volunteerPage");   // VOL-PAGE-1: a volunteer page is a giving_pages row of kind volunteer
const MP = require("../memberships/membershipPage");  // PAGES-1: so is a membership page, of kind membership
const GPE = require("./givingPageEdit");  // GIVE-EDIT-1: a page's own fields, drafted and published in the one editor
const PD = require("./pageDraft");   // FIX-165: a change made in Settings is in the waiting draft too
const PV = require("./pageVersion");   // FIX-165: which version of a page a save started from, and the refusal
const { withAmbientTransaction } = require("../../db");
const KEPT = require("../core/keptFund");   // FIX-170: a page, and what a page saves, on the fund a merged one is now
const SPH = require("../shared/startPhotos");   // FIX-68: the photos a new page starts with
const PL = require("./pageLive");   // SAFE-2 item 1: born a Draft; Publish refuses while Stripe can't take a gift
const PROG = require("../../shared/numbers/pageProgress");   // FIX-70 item 6: a page's goal, raised and givers, once
const { newId, randomHex } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex

const routers = {
  r1: express.Router(),
};

function mount(ctx) {
const {
  actor, bumpFormEvent, campaignPageMod, checkWriteAccess, coverFeePayload, donateLimiter,
  donorFacingOrgName, formConfigMod, GIVE_MONTHLY_DEFAULT, GIVE_ONETIME_DEFAULT, GIVE_THEME_COLS,
  giveThemePayload, orgTime, orgToday, orgTz, pruneWidgetAssets, publicAppUrl, query,
  recordAssetPointerHistory, requireAdmin, requireAuth, resolveWidgetsPublic, run, slugifyGivingPage, stripeChargesEnabled,
  toDollars, uuid, validateWidget, validateWidgets, widgetMod, widgetPathsOrNull, withSmartAmounts, wrap,
} = ctx;
const onKept = async (orgId, sent) => KEPT.remap(await KEPT.awayMap(query, orgId), sent).doc;   // FIX-170: saved from a screen opened before a merge
// A campaign has one page of its own. A page given a campaign that has one already is an ordinary page that counts toward it, never a save
// the database refuses: two campaigns merged since a draft was written, above all. One `?`: the campaign it is given.
const OWN_PAGE = `is_campaign_page = (is_campaign_page AND NOT EXISTS (SELECT 1 FROM giving_pages o WHERE o.org_id = giving_pages.org_id AND o.campaign_id = ? AND o.is_campaign_page AND o.id <> giving_pages.id))`;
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
let app = routers.r1;

// ATLAS-29: the giving pages a question can name, and one page's goal and raised as this list prints them, for Atlas.
Object.assign(require("../numbers/screenTotals").screens, {
  givingPageNames: orgId => query(`SELECT id, title AS name, status FROM giving_pages WHERE org_id = ? AND COALESCE(title, '') <> '' AND COALESCE(page_kind, 'give') = 'give'`, [orgId]),
  givingPageProgress: async (orgId, pageId) => {
    const rows = await query("SELECT * FROM giving_pages WHERE id = ? AND org_id = ?", [pageId, orgId]);
    return rows.length ? { ...(await PROG.progressFor(query, orgId, rows)).get(String(pageId)), status: rows[0].status } : null;
  },
});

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
       0 AS raised_amount   -- filled below from the one computation (pageProgress.js)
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
  const FS = require("../figures");
  const progress = await PROG.progressFor(query, req.user.orgId, rows.filter(r => (r.page_kind || "give") === "give"));   // FIX-70 item 6
  const [orgRow] = await query("SELECT org_slug, org_kind, stripe_connected, stripe_account_id, stripe_charges_enabled, stripe_refused_at FROM orgs WHERE id=?", [req.user.orgId]);
  for (const r of rows) {
    r.is_live = PL.isLivePage(r, orgRow);   // HONEST-10 item 3: the card's Live badge is the overview tile's rule
    // VOL-PAGE-1: a volunteer page shows its views, sign-ups and shifts
    // filled, each opening its rows, where a giving page shows money.
    r.has_draft = !!r.draft_settings || (Array.isArray(r.draft) && JSON.stringify(r.draft) !== JSON.stringify(r.published || null));
    delete r.draft_settings;
    if (r.page_kind === VP.KIND) {
      r.public_url = `/volunteer-page/${orgRow && orgRow.org_slug}/${r.slug}`;
      r.short_url = r.published_at ? await require("../public/shortLinks").shortVolunteerUrl(query, req.user.orgId, r.slug) : null;   // HONEST-3 item 5
      for (const [k, key] of [["vol_views", "volpage-views"], ["vol_signups", "volpage-signups"], ["vol_shifts_filled", "volpage-shifts"]]) {
        r[k + "_source"] = { key, params: { vpage: r.id } };
        r[k] = (await FS.figureValue(req.user.orgId, r[k + "_source"])).value;
      }
      continue;
    }
    // PAGES-1: a membership page's card shows its link; its money is the
    // membership gifts Memberships already counts, so no second figure here.
    if (r.page_kind === MP.KIND) { r.public_url = `/membership-page/${orgRow && orgRow.org_slug}/${r.slug}`; continue; }
    r.raised_source = { key: "page-raised", params: { gpage: r.id } };   // MONEY-2 item 4
    r.progress = progress.get(String(r.id));   // the goal, raised and givers the public page and the editor show
    r.raised_amount = r.progress.own.raised;
    // GIVE-EDIT-1: a giving card shows raised, gifts and views like the
    // volunteer card, each opening its rows, and whether edits wait.
    r.public_url = `/give/${orgRow && orgRow.org_slug}/${r.slug}`;
    r.gifts_source = { key: "page-gifts", params: { gpage: r.id } };
    r.gifts_count = r.progress.own.gifts;
    r.views_source = { key: "page-views", params: { gpage: r.id } };
    r.views = (await FS.figureValue(req.user.orgId, r.views_source)).value;
    if (r.campaign_id) {
      r.campaign_raised_source = { key: "goal-raised", params: { campaign: r.campaign_id } };
      r.campaign_raised = (await FS.figureValue(req.user.orgId, r.campaign_raised_source)).value;
    }
    require("../../shared/numbers/pageCard").sayCard(r);   // FLOWS-12 item 3: the card counts the page, and says so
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
  const { goalAmount, story, imageUrl, slug, p2pEnabled } = req.body;
  const { fundId, campaignId } = await onKept(req.user.orgId, { fundId: req.body.fundId, campaignId: req.body.campaignId });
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
  // FIX-69 item 3: a new page starts with finished words written for the org (shared/starterWords.js), never a grey prompt.
  const voiceRow = await require("../org/pageLook").orgVoiceRow(req.user.orgId);
  const voiceName = await donorFacingOrgName(req.user.orgId, (voiceRow && voiceRow.name) || "").catch(() => (voiceRow && voiceRow.name) || "");
  const starter = (await import("../../shared/starterWords.js")).pageStarterWords(blockKind ? req.body.page_kind : "give", { ...(voiceRow || {}), name: voiceName });
  // VOL-PAGE-1: a volunteer page is the same row, born with its template's
  // blocks as its draft (through the one validator) and no gift fields.
  if (blockKind) {
    const K = req.body.page_kind === MP.KIND ? MP : VP;
    const st = K.STARTERS[req.body.template] || (K === MP ? MP.STARTERS.story_first : VP.STARTERS.ongoing);
    const startWidgets = st.widgets.map(w => (w && w.type === "hero" && !String(w.sub || "").trim() ? { ...w, sub: starter.lede } : w));   // FIX-69 item 3
    const v = await validateWidgets(await withStockPhotos(startWidgets, req.user.orgId, id), req.user.orgId);
    if (v.error) return res.status(400).json({ error: v.error });
    await run(`INSERT INTO giving_pages (id, org_id, slug, title, story, image_url, status, page_kind, draft, draft_updated_at, created_by, created_by_name)
               VALUES (?,?,?,?,'','','active',?,?,NOW(),?,?)`,
      [id, req.user.orgId, finalSlug, title.trim(), K.KIND, JSON.stringify(v.widgets), actor(req).id, actor(req).name]);
    if (req.body.look !== undefined && req.body.look !== "classic") {   // FIX-68: started from Templates, it wears the look its picture showed
      if (!(await import("../../shared/looks.js")).isNewLook(req.body.look)) return res.status(400).json({ error: "unknown_look", message: "Choose Classic, Evening, Morning, Editorial or Bold." });
      const own = (v.widgets.find(w => w && w.type === "hero" && w.image) || {}).image || "";
      await run(`UPDATE giving_pages SET design = COALESCE(design, '{}'::jsonb) || ?::jsonb WHERE id = ? AND org_id = ?`, [JSON.stringify({ look: req.body.look, photos: await SPH.lookStartPhotos(req.user.orgId, id, own) }), id, req.user.orgId]);
    }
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
    [id, req.user.orgId, finalSlug, title.trim(), goalAmount ? parseFloat(goalAmount) : null, story || (tpl ? tpl.story : starter.story), imageUrl || "", fundId || null, PL.NEW_PAGE_STATUS, campaignId || null, p2pEnabled === true, req.body.p2pRequiresApproval === true, endsOn, actor(req).id, actor(req).name, tplForm ? JSON.stringify(tplForm) : null]
  );
  // EDITOR-1 · THERE IS ALWAYS A PHOTO. A new page with no photo of its own
  // starts with one of Steward's, matched to the org's mission, marked stock
  // until somebody replaces it. Only here, at creation; never on an old page.
  // FIX-68: her own photo library first, then one of Steward's.
  let coverUrl = imageUrl || "";
  if (!imageUrl) {
    const [pic] = await SPH.pickStartPhotos(req.user.orgId, id, 1, { store: true });
    if (pic) { coverUrl = pic.url; await run(`UPDATE giving_pages SET image_url = ?, image_meta = ?::jsonb WHERE id = ? AND org_id = ?`,
      [pic.url, JSON.stringify({ alt: pic.alt, fx: pic.fx, fy: pic.fy, ...(pic.stock ? { stock: true } : {}) }), id, req.user.orgId]); }
  }
  // DONOR-1: a page started from a look in Templates is born wearing it. A look
  // is part of the page's design, drafted and published like the rest of it.
  const look = req.body.look !== undefined ? req.body.look : await require("../org/pageLook").orgLook(req.user.orgId);   // COMMS-4: with none named, the org's own look
  if (look && look !== "classic") {
    const LK = await import("../../shared/looks.js");
    if (!LK.isNewLook(look)) return res.status(400).json({ error: "unknown_look", message: "Choose Classic, Evening, Morning, Editorial or Bold." });
    await run(`UPDATE giving_pages SET design = COALESCE(design, '{}'::jsonb) || ?::jsonb WHERE id = ? AND org_id = ?`, [JSON.stringify({ look, photos: await SPH.lookStartPhotos(req.user.orgId, id, coverUrl) }), id, req.user.orgId]);
  }
  await run(`UPDATE giving_pages SET design = COALESCE(design, '{}'::jsonb) || ?::jsonb WHERE id = ? AND org_id = ?`, [JSON.stringify({ lookWords: starter.lookWords }), id, req.user.orgId]);   // FIX-69 item 3
  // MONEY-5 item 2: a peer-to-peer campaign is a row in the one campaigns list too.
  if (p2pEnabled === true && !campaignId) await require("./p2pCampaign").ensureP2pCampaign({ query, run, newId, actor: actor(req) }, req.user.orgId, id);
  const rows = await query("SELECT *, 0 AS raised_amount FROM giving_pages WHERE id=?", [id]);
  res.status(201).json(rows[0]);
}));

// GIVE-EDIT-1: the templates "New giving page" offers.
app.get("/giving-page-templates", requireAuth, requireAdmin, wrap(async (req, res) => {
  res.json({ templates: GPE.templateList() });
}));

app.put("/giving-pages/:id", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const seen = await givingPageOr404(req.params.id, req.user.orgId);
  if (!seen) return res.status(404).json({ error: "Not found" });
  const { title, goalAmount, story, imageUrl, slug, status } = req.body;
  const { fundId, campaignId } = await onKept(req.user.orgId, { fundId: req.body.fundId, campaignId: req.body.campaignId });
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
  if (status === "active" && seen.status !== "active" && (seen.page_kind || "give") === "give") {
    const no = await PL.publishRefusal({ query, run, stripeChargesEnabled }, req.user.orgId);
    if (no) return res.status(409).json(no);
  }
  // FIX-165: the save and what it puts into the waiting draft are one change, read and written with the row locked.
  const found = await withAmbientTransaction(async () => {
    // FIX-170: no campaign or fund is merged until this is saved, and one merged since the look above is read as the one kept.
    await require("../core/keptFund").holdFor(query, req.user.orgId);
    const { fundId, campaignId } = await onKept(req.user.orgId, { fundId: req.body.fundId, campaignId: req.body.campaignId });
    const existing = await PD.lockedPage(query, req.params.id, req.user.orgId);
    if (!existing) return false;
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
              p2p_requires_approval=?, ends_on=?::date, ${OWN_PAGE}, updated_at=NOW()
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
        campaignId !== undefined ? (campaignId || null) : existing.campaign_id,
        req.params.id, req.user.orgId,
      ]
    );
    // MONEY-5 item 2: peer-to-peer turned on for a page with no campaign and no gifts yet gets its campaign
    // row. A page that already took gifts is left to scripts/ops/money5-p2p-campaigns.js (its gifts carry no
    // campaign, so attaching one here would move its public bar).
    if (req.body.p2pEnabled === true && existing.p2p_enabled !== true && !existing.campaign_id && campaignId === undefined) {
      const [had] = await query(`SELECT 1 FROM gifts WHERE giving_page_id = ? AND org_id = ? LIMIT 1`, [req.params.id, req.user.orgId]);
      if (!had) await require("./p2pCampaign").ensureP2pCampaign({ query, run, newId, actor: actor(req) }, req.user.orgId, req.params.id);
    }
    // FIX-150: a giving page made live from its card is dated. Never a volunteer or membership page: those are
    // drafts until the editor publishes them, and a date would put one in front of the public.
    if (status === "active" && existing.status !== "active" && (existing.page_kind || "give") === "give")
      await run(`UPDATE giving_pages SET published_at = COALESCE(published_at, NOW()) WHERE id = ? AND org_id = ?`, [req.params.id, req.user.orgId]);
    await PD.carryLiveChange({ query, run }, existing, { steward: campaignId === undefined ? ["campaignId"] : [] });
    return true;
  });
  if (!found) return res.status(404).json({ error: "Not found" });
  const rows = await query(
    `SELECT gp.*, ${PROG.PAGE_RAISED("gp")} AS raised_amount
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

const withStockPhotos = (w, orgId, pageId) => require("../../routes/stockPhotos").withStockPhotos(w, orgId, pageId);   // PAGES-1

const givingPageOr404 = async (id, orgId) => {
  const [p] = await query(`SELECT * FROM giving_pages WHERE id = ? AND org_id = ?`, [id, orgId]);
  return KEPT.rowOnKept(query, orgId, p || null);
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
  if (req.body && req.body.templateId) return require("../mail/emailCompose").campaignFromTemplate(req, res, { run, uuid, actor });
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
  await withAmbientTransaction(async () => {
    await run(
      `INSERT INTO campaigns (id, org_id, name, type, status, goal_amount, start_date, end_date, donor_facing_name, goal_progress_public)
       VALUES (?,?,?,'appeal','draft',?,?::date,?::date,?,TRUE)`,
      [campaignId, orgId, plan.campaign.name, goal, plan.campaign.startDate, plan.campaign.endDate, plan.campaign.name]);
    await require("../money/campaignByName").made({ query, run }, orgId, campaignId, plan.campaign.name);   // FIX-124
  });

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
  const [pagePic] = await SPH.pickStartPhotos(orgId, pageId, 1, { store: true });
  if (pagePic) await run(`UPDATE giving_pages SET image_url = ?, image_meta = ?::jsonb WHERE id = ? AND org_id = ?`,
    [pagePic.url, JSON.stringify({ alt: pagePic.alt, fx: pagePic.fx, fy: pagePic.fy, ...(pagePic.stock ? { stock: true } : {}) }), pageId, orgId]);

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
  const [c] = await query("SELECT id, name, start_date, end_date, match_cents::float8 AS match_cents, match_sponsor FROM campaigns WHERE id=? AND org_id=?", [req.params.id, orgId]);
  if (!c) return res.status(404).json({ error: "not_found" });
  const rows = await query(
    `SELECT id, title, due, done, type, assigned_to_name FROM tasks
      WHERE org_id=? AND campaign_id=? AND voided_at IS NULL
      ORDER BY due ASC NULLS LAST, id ASC`, [orgId, req.params.id]);
  const today = orgToday(await orgTz(orgId));                    // ORG_TZ_SEAM_OK
  res.json({
    campaignId: c.id, campaignName: c.name,
    match: c.match_cents ? { matchCents: c.match_cents, sponsor: c.match_sponsor || "" } : null,   // FIX-320: the boxes start from what is saved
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
  const [c] = await query("SELECT id, name, match_sponsor, to_char(end_date,'YYYY-MM-DD') AS ends FROM campaigns WHERE id=? AND org_id=?", [req.params.id, orgId]);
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
  // FIX-320: a sponsor not sent stays as saved; an empty one clears it.
  const sent = req.body?.sponsor, sponsor = sent === undefined ? c.match_sponsor : String(sent || "").trim().slice(0, 120) || null;
  // THE CLOCK STARTS WHEN THE MATCH DOES, and an existing one keeps its own
  // start: money that arrived before anybody promised to double it was never
  // part of the promise, and re-saving the sponsor's name must not re-claim it.
  await run(
    `UPDATE campaigns SET match_cents=?, match_sponsor=?, match_started_at=COALESCE(match_started_at, NOW())
      WHERE id=? AND org_id=?`, [cents, sponsor, req.params.id, orgId]);
  // FIX-299: staff read what donors now read, worked out by the same code; when the campaign is over or hasn't begun, that donors read nothing.
  const today = orgToday(await orgTz(orgId));                    // ORG_TZ_SEAM_OK
  const [w] = await resolveWidgetsPublic({ id: orgId }, [{ type: "matchchallenge" }], { campaignId: c.id, campaignEndDate: c.ends, today });
  const { displayDayLong } = await import("../../shared/displayDate.js");
  res.json({
    match: { potCents: cents, sponsor, state: w.match.state },
    sentence: w.match.sentence || "The match is saved. This campaign " + (w.match.state === "early"
      ? `starts ${displayDayLong(w.match.startDate)}, so donors see the match from that day.` : `ended ${displayDayLong(c.ends)}, so donors don't see it.`),
    definition: w.match.definition,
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
  let [page] = await query(
    `SELECT gp.*, o.id AS org_id, o.name AS org_name, o.org_slug, o.cover_fees_enabled, o.cover_fees_start_checked, o.receipts_enabled,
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
  page = await KEPT.rowOnKept(query, page.org_id, page);
  const orgName = await donorFacingOrgName(page.org_id, page.org_name || "").catch(() => page.org_name || "");
  if (page.status !== "active") {
    return res.json({
      closed: true,
      // Enough to render the line in the org's own colours rather than Steward's.
      org: { name: orgName, slug: page.org_slug, theme: giveThemePayload(page) },
      message: page.status === "draft" ? PL.DRAFT_PUBLIC_SENTENCE : "This form is closed.",   // SAFE-2: a Draft is not live yet, not closed
    });
  }
  const funds = await require("../shared/publicFacts").fundsForDonors(page.org_id, { retired: false });   // FIX-82 item 3: the names a donor reads
  // FIX-322: the page's own address says this when no gift can be taken. The framed form drew every box, and refused at the end.
  const notOpen = await require("./websiteBox").embedNotOpen(query, page.org_id, await require("../shared/publicFacts").orgPayState(page.org_id));
  res.json({
    closed: false, ...(notOpen ? { notOpen } : {}),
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

// The org's own funds, which is what makes "a fund from another org is refused"
// a fact rather than a hope (BUILD-37 B9: the caller does not get to assert what
// it owns).
async function orgFundIdsFor(orgId) {
  return (await query("SELECT id FROM fin_funds WHERE org_id=?", [orgId])).map(r => r.id);
}
async function orgFundsForSpec(orgId) {   // FIX-82 item 3: the editor's preview shows what a donor sees
  return require("../shared/publicFacts").fundsForDonors(orgId);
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
  // FIX-165: read and saved with the row locked. `change` names only the choices to change, on the form as it is saved
  // now (Settings, Form options), so a screen opened a while ago can't put its old copy of the rest back.
  const v = await withAmbientTransaction(async () => {
    const was = await PD.lockedPage(query, pg.id, req.user.orgId);
    if (!was) return null;
    const sent = await onKept(req.user.orgId, { change: req.body && req.body.change, config: req.body && req.body.config });
    const had = F.normalizeFormConfig(was.form_config, { orgFundIds }), change = sent.change;
    const checked = F.validateFormConfig(change && typeof change === "object" && !Array.isArray(change) ? { ...had, ...change } : sent.config, { orgFundIds });
    if (!checked.ok) return checked;
    await run("UPDATE giving_pages SET form_config=?, updated_at=NOW() WHERE id=? AND org_id=?", [JSON.stringify(checked.config), pg.id, req.user.orgId]);
    await PD.carryFormChange(run, was, had, checked.config);
    return checked;
  });
  if (!v) return res.status(404).json({ error: "not_found" });
  // EVERY BAD FIELD IS NAMED, not just the first — an editor that reports one
  // problem at a time makes somebody press save five times to learn five things.
  if (!v.ok) return res.status(400).json({ error: v.errors[0].message, code: "bad_form_config", errors: v.errors });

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
    pageState: await require("./pageCards").stateForEditor(req.user.orgId, pg.id),   // FIX-150: Live, Draft and the rest, as the list says it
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
    ...(await require("./takesGifts").takesGiftsPayload({ query }, req.user.orgId, surfaceOf(pg))),   // FLOWS-8 (W-35)
  });
}));

// ── GIVE-EDIT-1 · THE PAGE'S OWN FIELDS, DRAFTED ─────────────────────────
async function orgIdsFor(orgId) {
  const [funds, camps] = await Promise.all([
    query("SELECT id, name, retired_at FROM fin_funds WHERE org_id=? ORDER BY name", [orgId]),
    query("SELECT id, name FROM campaigns WHERE org_id=? ORDER BY name", [orgId]),
  ]);
  const D = await import("../../shared/givingPageDesign.js");   // GIVE-3: the page's design rules
  const L = await import("../../shared/looks.js");   // DONOR-1: the look, its words and photos, normalized where they are saved
  const { normalizeLayers } = await import("../../shared/pageLayers.js");
  return { funds, camps, D, L, normalizeLayers, orgFundIds: funds.map(f => String(f.id)), orgCampaignIds: camps.map(c => String(c.id)) };
}
// FIX-165: a page's two marks, of the row as it is read (under the lock, when a save asks).
async function marksOf(pg, ids) {
  const F = await formConfigMod(), { normalizeFormPosition } = await widgetMod();
  return { settings: PV.settingsMark(GPE.currentSettings(pg, F, ids.orgFundIds), ids), blocks: PV.blocksMark(pg.draft, normalizeFormPosition(pg.form_position)) };
}
// For the acts on a whole page: what is newer than the version she sent, or null when there is nothing newer.
async function newerThan(from, pg, ids) {
  const marks = await marksOf(pg, ids);
  return PV.anyNewer(from, marks) ? newerPage(from, pg, marks, ids) : null;
}
async function newerPage(from, pg, marks, ids) {
  const F = await formConfigMod();
  return { from, marks, st: GPE.currentSettings(pg, F, ids.orgFundIds), funds: ids.funds, id: pg.id, updatedAt: pg.updated_at };
}
const fromOf = req => { const f = req.body && req.body.from; return f && typeof f === "object" ? f : {}; };
async function pageSettingsPayload(pg, orgId) {
  const F = await formConfigMod();
  const ids = await orgIdsFor(orgId);
  const [o] = await query("SELECT org_slug FROM orgs WHERE id=?", [orgId]);
  const slug = o && o.org_slug;
  const draft = pg.draft_settings && typeof pg.draft_settings === "object" ? GPE.currentSettings(pg, F, ids.orgFundIds) : null;
  return {
    settings: GPE.settingsOf(pg, F, ids.orgFundIds),
    draftSettings: draft, marks: await marksOf(pg, ids),
    formConfigured: !!(pg.form_config && typeof pg.form_config === "object" && Object.keys(pg.form_config).length),
    publicUrl: publicPathOf(pg, slug),
    funds: ids.funds, campaigns: ids.camps,
  };
}

// FIX-68: a page that changes from Classic into a look with no photos chosen is given a
// full set, in the draft, so nothing opens on a flat dark field. "Stock" is believed only
// of a photo that IS one of Steward's, and only a photo new to the page is checked.
async function designPhotos(pg, was, next) {
  const LK = await import("../../shared/looks.js");
  const d = next.design;
  if (LK.isNewLook(d.look) && !LK.isNewLook(was.look) && !(d.photos || []).length) {
    const hero = (Array.isArray(pg.draft) ? pg.draft : Array.isArray(pg.published) ? pg.published : []).find(w => w && w.type === "hero" && w.image);
    d.photos = await SPH.lookStartPhotos(pg.org_id, pg.id, next.imageUrl || (hero && hero.image) || "").catch(() => []);
    return;
  }
  const had = new Set((was.photos || []).filter(p => p.stock).map(p => p.url));
  for (const p of d.photos || []) if (p.stock && !had.has(p.url) && !(await require("../../routes/stockPhotos").isStockUrl(pg.org_id, p.url))) delete p.stock;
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
  const sent = await onKept(req.user.orgId, (req.body && req.body.settings) || {});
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
  // A look's photos are chosen (and stored, maybe over the network) before the row is locked.
  let photos;
  if (patch.design && (patch.design.look !== undefined || patch.design.photos !== undefined)) {
    const base = GPE.currentSettings(pg, F, ids.orgFundIds), first = GPE.validateSettings(base, patch, F, ids);
    if (first.ok) { await designPhotos(pg, base.design || {}, first.settings); photos = first.settings.design.photos; }
  }
  // FIX-165: merged onto the draft as it is now, with the row locked, so a fund saved in Settings meanwhile stays.
  // A save from an older version writes nothing (server/give/pageVersion.js).
  const from = fromOf(req);
  const v = await withAmbientTransaction(async () => {
    const now = await PD.lockedPage(query, pg.id, req.user.orgId);
    if (!now) return null;
    const ids = await orgIdsFor(req.user.orgId);   // read here, so a fund made a moment ago is known
    const base = GPE.currentSettings(now, F, ids.orgFundIds);
    const v = GPE.validateSettings(base, patch, F, ids);
    if (!v.ok) return v;
    // GIFTS-3 item 4: she set the form (a frequency, the amounts, a choice), so the
    // form she set is the page's form, even when its values happen to be Steward's
    // defaults. Without this the preview and Publish kept a never-set-up page's old
    // form (monthly first, an Annual button, the org's $10 to $500 ladder).
    if (sent.formSet === true || base.formSet === true) v.settings.formSet = true;
    if (sent.formSet === false) delete v.settings.formSet;   // FIX-165: she undid the change that set it
    // EDITOR-1: "stock" is believed only of a photo that IS one of Steward's.
    if (v.settings.imageMeta && v.settings.imageMeta.stock && !(await require("../../routes/stockPhotos").isStockUrl(req.user.orgId, v.settings.imageUrl))) delete v.settings.imageMeta.stock;
    if (photos) v.settings.design.photos = photos;
    const marks = await marksOf(now, ids);
    const said = PV.verdict("settings", from.settings, marks.settings, PV.settingsMark(v.settings, ids), PV.sentParts(patch));
    if (said === "newer") return { newer: await newerPage({ settings: from.settings }, now, { settings: marks.settings }, ids) };
    if (said !== "save") return { ok: true, settings: base, ...(said === "older" ? { older: true } : { mark: marks.settings }) };
    const [saved] = await query(`UPDATE giving_pages SET draft_settings = ?, draft_updated_at = NOW(), updated_at = NOW() WHERE id = ? AND org_id = ? RETURNING *`,
      [JSON.stringify(v.settings), pg.id, req.user.orgId]);
    v.mark = (await marksOf(saved, ids)).settings;
    // FIX-41: a drafted cover is a pointer too, and its history says who saved
    // it. Until now only Publish wrote a row, so a cover saved and then replaced
    // before publishing left no trace of who had put it there.
    if ((base.imageUrl || "") !== (v.settings.imageUrl || "")) {
      await recordAssetPointerHistory(req.user.orgId, "giving_page.draft_image", pg.id, base.imageUrl || null, v.settings.imageUrl || null, req.user);
    }
    return v;
  });
  if (!v) return res.status(404).json({ error: "not_found" });
  if (v.newer) return PV.refuseOlder(req, res, query, v.newer);
  if (!v.ok) return res.status(400).json({ error: v.errors[0].message, code: "bad_page_settings", errors: v.errors });
  res.json(v.older ? { ok: true, older: true } : { ok: true, draftSettings: v.settings, marks: { settings: v.mark } });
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
  const snap = await onKept(req.user.orgId, typeof ver.snapshot === "string" ? JSON.parse(ver.snapshot) : ver.snapshot);
  const st = snap.settings || {};
  const widgets = Array.isArray(snap.widgets) ? snap.widgets : null;
  req.audit.entity("giving page", pg.id, pg.title);   // the page, not the version's own id
  const v = await withAmbientTransaction(async () => {   // FIX-165: with the row locked, and never over a newer version
    const now = await PD.lockedPage(query, pg.id, req.user.orgId);
    if (!now) return null;
    const ids = await orgIdsFor(req.user.orgId);
    const newer = await newerThan(fromOf(req), now, ids);
    if (newer) return { newer };
    // A fund or campaign deleted since is left off rather than pointing nowhere.
    const fundId = st.fundId && ids.orgFundIds.includes(String(st.fundId)) ? st.fundId : null;
    const campaignId = st.campaignId && ids.orgCampaignIds.includes(String(st.campaignId)) ? st.campaignId : null;
    await run(`UPDATE giving_pages SET published = ?, draft = ?, form_position = COALESCE(?, form_position),
                 title = ?, story = ?, image_url = ?, image_meta = ?::jsonb, show_goal = ?, goal_amount = ?, fund_id = ?, campaign_id = ?, form_config = ?,
                 design = COALESCE(?::jsonb, design), ${OWN_PAGE}, draft_settings = NULL, published_at = NOW(), draft_updated_at = NOW(), updated_at = NOW()
               WHERE id = ? AND org_id = ?`,
      [widgets ? JSON.stringify(widgets) : null, widgets ? JSON.stringify(widgets) : null, snap.formPosition || null,
       st.title || now.title, st.story || "", st.imageUrl || "", JSON.stringify(GPE.readImageMeta(st.imageMeta)), st.showGoal !== false, st.goalAmount != null ? st.goalAmount : null,
       fundId, campaignId, st.formConfig ? JSON.stringify(st.formConfig) : null,
       st.design ? JSON.stringify(ids.L.withLook(ids.D.normalizeDesign(st.design), st.design)) : null, campaignId, pg.id, req.user.orgId]);
    await recordAssetPointerHistory(req.user.orgId, "giving_page.published", pg.id,
      widgetPathsOrNull(now.published), widgetPathsOrNull(widgets), req.user);
    return addPageVersion(req.user.orgId, pg.id, snap, actor(req), ver.number);
  });
  if (!v) return res.status(404).json({ error: "not_found" });
  if (v.newer) return PV.refuseOlder(req, res, query, v.newer);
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

  // FIX-165: with the row locked. Blocks saved from an older version write nothing (server/give/pageVersion.js).
  const from = fromOf(req);
  const out = await withAmbientTransaction(async () => {
    const now = await PD.lockedPage(query, pg.id, req.user.orgId);
    if (!now) return null;
    const pos = normalizeFormPosition(req.body?.formPosition ?? now.form_position), next = PV.blocksMark(v.widgets, pos);
    const mark = PV.blocksMark(now.draft, normalizeFormPosition(now.form_position)), said = PV.verdict("blocks", from.blocks, mark, next);
    if (said === "newer") return { newer: await newerPage({ blocks: from.blocks }, now, { blocks: mark }, await orgIdsFor(req.user.orgId)) };
    if (said !== "save") return { draft: now.draft || [], pos, mark };   // the same blocks: her own save, sent twice
    await run(`UPDATE giving_pages SET draft = ?, draft_updated_at = NOW(), form_position = ?, updated_at = NOW()
               WHERE id = ? AND org_id = ?`,
      [JSON.stringify(v.widgets), pos, pg.id, req.user.orgId]);
    await recordAssetPointerHistory(req.user.orgId, "giving_page.draft", pg.id,
      widgetPathsOrNull(now.draft), widgetPathsOrNull(v.widgets), req.user);
    return { draft: v.widgets, pos, mark: next };
  });
  if (!out) return res.status(404).json({ error: "not_found" });
  if (out.newer) return PV.refuseOlder(req, res, query, out.newer);
  await pruneWidgetAssets(req.user.orgId);
  res.json({ ok: true, draft: out.draft, formPosition: out.pos, marks: { blocks: out.mark } });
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
  const F = await formConfigMod();
  // FIX-165: the blocks and the layout are one change, onto the draft as it is now, and never over a newer version.
  const out = await withAmbientTransaction(async () => {
    const now = await PD.lockedPage(query, pg.id, req.user.orgId);
    if (!now) return null;
    const ids = await orgIdsFor(req.user.orgId), newer = await newerThan(fromOf(req), now, ids);
    if (newer) return { newer };
    await run(`UPDATE giving_pages SET draft = ?, draft_updated_at = NOW(), updated_at = NOW()
               WHERE id = ? AND org_id = ?`, [JSON.stringify(v.widgets), pg.id, req.user.orgId]);
    // PAGES-1: a giving page's starter picks its layout too, as a draft.
    let draftSettings;
    if (st.design && surfaceOf(pg) === "give") {
      const sv = GPE.validateSettings(GPE.currentSettings(now, F, ids.orgFundIds), { design: st.design }, F, ids);
      if (sv.ok) {
        await run(`UPDATE giving_pages SET draft_settings = ? WHERE id = ? AND org_id = ?`, [JSON.stringify(sv.settings), pg.id, req.user.orgId]);
        draftSettings = sv.settings;
      }
    }
    const marks = await marksOf({ ...now, draft: v.widgets, draft_settings: draftSettings || now.draft_settings }, ids);
    return { marks, ...(draftSettings ? { draftSettings } : {}) };
  });
  if (!out) return res.status(404).json({ error: "not_found" });
  if (out.newer) return PV.refuseOlder(req, res, query, out.newer);
  res.json({ ok: true, draft: v.widgets, ...out });
}));

app.post("/giving-pages/:id/page/publish", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const pg = await givingPageOr404(req.params.id, req.user.orgId);
  if (!pg) return res.status(404).json({ error: "not_found" });
  req.audit.entity("giving page", pg.id, pg.title);   // the page, not the version it made: the trail says who published it
  // FIX-165: a Publish from an older version is told so first, before anything else that could stop it (and asked again
  // under the lock below, where it counts).
  const from = fromOf(req), before = await newerThan(from, pg, await orgIdsFor(req.user.orgId));
  if (before) return PV.refuseOlder(req, res, query, before);
  // GIVE-EDIT-1: a publish carries the blocks, the page's own fields, or both.
  const hasBlocks = Array.isArray(pg.draft) && pg.draft.length > 0;
  const ds = pg.draft_settings && typeof pg.draft_settings === "object" ? pg.draft_settings : null;
  // FIX-121: an archived page is brought back first (as a Draft), so nothing puts it online by surprise.
  if (pg.status === "archived") { const s = "This page is archived. Bring it back as a draft first."; return res.status(409).json({ error: "archived", sentence: s, message: s }); }
  // SAFE-2 item 1: Publish on a Draft page makes it live, so it asks Stripe first.
  // FIX-121: a page of any kind can be a Draft (an archived volunteer or membership page comes back as one), and
  // Publish takes each out of it. Stripe is asked for a giving page only, as before; the other two need blocks,
  // now or from an earlier publish, because their public address serves only what was published.
  const isGive = (pg.page_kind || "give") === "give";
  const goesLive = pg.status === "draft" && (isGive || hasBlocks || !!pg.published);
  if (goesLive && isGive) {
    const no = await PL.publishRefusal({ query, run, stripeChargesEnabled }, req.user.orgId);
    if (no) return res.status(409).json(no);
  }
  if (!hasBlocks && !ds && !goesLive) return res.status(400).json({ error: "nothing_to_publish", sentence: await require("./nothingToPublish").nothingToPublish(query, req.user.orgId, pg.id) });   // FLOWS-16 item 6
  // DONOR-2: a page that would print an untrue line (the tax line with no EIN on file) is refused, as the editor's list says.
  const untrue = await require("./publishCheck").publishRefusalForLines(req.user.orgId, pg);
  if (untrue) return res.status(409).json(untrue);
  // FIX-165: what goes live is the draft as it is now, read and written with the row locked, so a fund saved in Settings
  // while this was asking Stripe is published with it, not undone by it.
  const v = await withAmbientTransaction(async () => {
    const PLACES = require("../core/fundPlaces"), merged = await PLACES.draftsOf(query, req.user.orgId, "giving_pages", pg.id);   // FIX-170: held before the page
    const now = await PD.lockedPage(query, pg.id, req.user.orgId);
    if (!now) return null;
    const ids = await orgIdsFor(req.user.orgId), newer = await newerThan(from, now, ids);
    if (newer) return { newer };
    await ensureBaselineVersion(req.user.orgId, now, GPE.snapshotOf(now));
    if (goesLive) await run(`UPDATE giving_pages SET status = 'active', updated_at = NOW() WHERE id = ? AND org_id = ? AND status = 'draft'`, [pg.id, req.user.orgId]);
    // FIX-150: a giving page that goes live is dated, whether or not anything was drafted.
    if (goesLive && isGive) await run(`UPDATE giving_pages SET published_at = COALESCE(published_at, NOW()) WHERE id = ? AND org_id = ? AND status = 'active'`, [pg.id, req.user.orgId]);
    if (Array.isArray(now.draft) && now.draft.length > 0) {
      await run(`UPDATE giving_pages SET published = ?::jsonb, published_at = NOW(), updated_at = NOW()
                 WHERE id = ? AND org_id = ?`, [JSON.stringify(now.draft), pg.id, req.user.orgId]);
      await recordAssetPointerHistory(req.user.orgId, "giving_page.published", pg.id,
        widgetPathsOrNull(now.published), widgetPathsOrNull(now.draft), req.user);
    }
    const waiting = now.draft_settings && typeof now.draft_settings === "object" ? now.draft_settings : null;
    if (waiting) {
      const F = await formConfigMod();
      const live = GPE.settingsOf(now, F, ids.orgFundIds);
      const next = GPE.currentSettings(now, F, ids.orgFundIds);
      if (next.fundId && !ids.orgFundIds.includes(String(next.fundId))) next.fundId = null;   // FIX-170: deleted since. Left off, as Restore does, or nothing she has waiting could be published
      // The form is written only when it changed, so a page that never had its
      // form set up keeps the form it always had after a headline edit.
      const formChanged = !GPE.sameJson(live.form, next.form) || waiting.formSet === true;   // GIFTS-3: a form she set is written
      await run(`UPDATE giving_pages SET title = ?, story = ?, image_url = ?, image_meta = ?::jsonb, show_goal = ?, goal_amount = ?, fund_id = ?, campaign_id = ?,
                   form_config = CASE WHEN ? THEN ?::jsonb ELSE form_config END, design = ?::jsonb, ${OWN_PAGE},
                   draft_settings = NULL, published_at = NOW(), updated_at = NOW()
                 WHERE id = ? AND org_id = ?`,
        [next.title, next.story, next.imageUrl, JSON.stringify(GPE.readImageMeta(next.imageMeta)), next.showGoal !== false, next.goalAmount, next.fundId, next.campaignId,
         formChanged, JSON.stringify(next.form), JSON.stringify(ids.L.withLook(ids.D.normalizeDesign(next.design), next.design)), next.campaignId, pg.id, req.user.orgId]);
      if (live.imageUrl !== next.imageUrl) await recordAssetPointerHistory(req.user.orgId, "giving_page.image", pg.id, live.imageUrl || null, next.imageUrl || null, req.user);
    }
    await PLACES.wentLive(run, merged, { settings: waiting, blocks: Array.isArray(now.draft) && now.draft.length ? now.draft : null });
    const [after] = await query("SELECT * FROM giving_pages WHERE id = ? AND org_id = ?", [pg.id, req.user.orgId]);
    return addPageVersion(req.user.orgId, pg.id, GPE.snapshotOf(after), actor(req));
  });
  if (!v) return res.status(404).json({ error: "not_found" });
  if (v.newer) return PV.refuseOlder(req, res, query, v.newer);
  await pruneWidgetAssets(req.user.orgId);
  res.json({ ok: true, version: await versionPayload(req.user.orgId, pg.id, v.id) });
}));

app.post("/giving-pages/:id/page/revert", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const pg = await givingPageOr404(req.params.id, req.user.orgId);
  if (!pg) return res.status(404).json({ error: "not_found" });
  const out = await withAmbientTransaction(async () => {   // FIX-165: with the row locked, and never a newer draft she hasn't seen
    const PLACES = require("../core/fundPlaces"), merged = await PLACES.draftsOf(query, req.user.orgId, "giving_pages", pg.id);   // FIX-170
    const now = await PD.lockedPage(query, pg.id, req.user.orgId);
    if (!now) return null;
    const newer = await newerThan(fromOf(req), now, await orgIdsFor(req.user.orgId));
    if (newer) return { newer };
    await run(`UPDATE giving_pages SET draft = published, draft_settings = NULL, draft_updated_at = NOW(), updated_at = NOW()
               WHERE id = ? AND org_id = ?`, [pg.id, req.user.orgId]);
    await PLACES.thrownAway(run, merged);
    await recordAssetPointerHistory(req.user.orgId, "giving_page.draft", pg.id,
      widgetPathsOrNull(now.draft), widgetPathsOrNull(now.published), req.user);
    return {};
  });
  if (!out) return res.status(404).json({ error: "not_found" });
  if (out.newer) return PV.refuseOlder(req, res, query, out.newer);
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
// FIX-165: `lock`, inside a save's transaction. The form's one mark is of the amounts she is looking at.
async function orgFormRow(orgId, lock = false) {
  await run(`INSERT INTO portal_settings (org_id) VALUES (?) ON CONFLICT (org_id) DO NOTHING`, [orgId]);
  const [ps] = await query(`SELECT ps.onetime_amounts, ps.monthly_amounts, ps.form_draft, ps.form_published_at, ps.display_name, o.name, o.org_slug
                              FROM portal_settings ps JOIN orgs o ON o.id = ps.org_id WHERE ps.org_id = ?${lock ? " FOR UPDATE OF ps" : ""}`, [orgId]);
  const live = { onetimeAmounts: ladderOf(ps.onetime_amounts, GIVE_ONETIME_DEFAULT), monthlyAmounts: ladderOf(ps.monthly_amounts, GIVE_MONTHLY_DEFAULT) };
  const { savedAt = null, ...waiting } = ps.form_draft && typeof ps.form_draft === "object" ? ps.form_draft : {};
  const draft = Object.keys(waiting).length ? { ...live, ...waiting } : null;
  const st = draft || live;
  return { ps, live, draft, st, mark: PV.orgMark(st), savedAt: savedAt || ps.form_published_at || 0 };
}
// Runs one save of the form with its row locked. `act` gets the row and may answer { newer: true } to refuse.
const orgFormSave = (req, act) => withAmbientTransaction(async () => {
  const row = await orgFormRow(req.user.orgId, true), from = fromOf(req).settings;
  const newer = { from: { settings: from }, marks: { settings: row.mark }, st: row.st, id: ORG_FORM, updatedAt: row.savedAt };
  const out = await act(row, from, PV.anyNewer(newer.from, newer.marks));
  return out.newer ? { newer } : out;
});
// The trail names the form by its page id, so it can say who saved it.
const orgFormTrail = req => req.audit.entity(undefined, ORG_FORM);
const orgFormSnapshot = live => ({ widgets: null, formPosition: null, settings: { onetimeAmounts: live.onetimeAmounts, monthlyAmounts: live.monthlyAmounts } });

app.get("/org-form/page", requireAuth, requireAdmin, wrap(async (req, res) => {
  const { ps, live, draft, mark } = await orgFormRow(req.user.orgId);
  res.json({ surface: "orgform", pageKind: "orgform", pageTitle: String(ps.display_name || "").trim() || ps.name,
    publicUrl: `/give/${ps.org_slug}`, settings: live, draftSettings: draft, marks: { settings: mark }, publishedAt: ps.form_published_at || null,
    draft: [], widgetTypes: [], starters: [] });
}));
app.put("/org-form/page/settings", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  orgFormTrail(req);
  const v = await orgFormSave(req, async (row, from) => {
    const v = GPE.validateOrgForm(row.st, req.body && req.body.settings);
    if (!v.ok) return v;
    const mark = PV.orgMark(v.settings), sent = (req.body && req.body.settings) || {};
    const said = PV.verdict("org", from, row.mark, mark, [["onetime", "onetimeAmounts"], ["monthly", "monthlyAmounts"]].filter(([, k]) => sent[k] !== undefined).map(([p]) => p));
    if (said === "newer") return { newer: true };
    if (said !== "save") return { ok: true, settings: row.st, ...(said === "older" ? { older: true } : { mark: row.mark }) };
    await run(`UPDATE portal_settings SET form_draft = ? WHERE org_id = ?`, [JSON.stringify({ ...v.settings, savedAt: new Date().toISOString() }), req.user.orgId]);
    return { ok: true, settings: v.settings, mark };
  });
  if (v.newer) return PV.refuseOlder(req, res, query, v.newer);
  if (!v.ok) return res.status(400).json({ error: v.errors[0].message, code: "bad_page_settings", errors: v.errors });
  res.json(v.older ? { ok: true, older: true } : { ok: true, draftSettings: v.settings, marks: { settings: v.mark } });
}));
app.post("/org-form/page/publish", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  orgFormTrail(req);
  const v = await orgFormSave(req, async ({ live, draft }, from, newer) => {
    if (newer) return { newer };
    { const no = await require("./publishCheck").placeholderContactRefusal(req.user.orgId, false); if (no) return { no: [409, no] }; }   // FIX-82 item 3
    if (!draft) return { no: [400, { error: "nothing_to_publish", sentence: await require("./nothingToPublish").nothingToPublish(query, req.user.orgId, ORG_FORM) }] };   // FLOWS-16 item 6
    await ensureBaselineVersion(req.user.orgId, ORG_FORM, orgFormSnapshot(live));
    await run(`UPDATE portal_settings SET onetime_amounts = ?, monthly_amounts = ?, form_draft = NULL, form_published_at = NOW() WHERE org_id = ?`,
      [JSON.stringify(draft.onetimeAmounts), JSON.stringify(draft.monthlyAmounts), req.user.orgId]);
    return addPageVersion(req.user.orgId, ORG_FORM, orgFormSnapshot(draft), actor(req));
  });
  if (v.newer) return PV.refuseOlder(req, res, query, v.newer);
  if (v.no) return res.status(v.no[0]).json(v.no[1]);
  res.json({ ok: true, version: await versionPayload(req.user.orgId, ORG_FORM, v.id) });
}));
app.post("/org-form/page/revert", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  orgFormTrail(req);
  const v = await orgFormSave(req, async (row, from, newer) => {
    if (!newer) await run(`UPDATE portal_settings SET form_draft = NULL WHERE org_id = ?`, [req.user.orgId]);
    return { newer };
  });
  if (v.newer) return PV.refuseOlder(req, res, query, v.newer);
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
  orgFormTrail(req);
  const v = await orgFormSave(req, async (row, from, newer) => {
    if (newer) return { newer };
    await run(`UPDATE portal_settings SET onetime_amounts = ?, monthly_amounts = ?, form_draft = NULL, form_published_at = NOW() WHERE org_id = ?`,
      [JSON.stringify(v0.settings.onetimeAmounts), JSON.stringify(v0.settings.monthlyAmounts), req.user.orgId]);
    return addPageVersion(req.user.orgId, ORG_FORM, snap, actor(req), ver.number);
  });
  if (v.newer) return PV.refuseOlder(req, res, query, v.newer);
  res.json({ ok: true, version: await versionPayload(req.user.orgId, ORG_FORM, v.id) });
}));

app.delete("/giving-pages/:id", requireAuth, requireAdmin, wrap(async (req, res) => {
  // FIX-41: a page with gifts, fundraisers or sign-ups is archived, never
  // deleted, whichever door asks (removal.js decides; POST /removals archives).
  const [pk] = await query("SELECT COALESCE(page_kind,'give') AS k FROM giving_pages WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
  if (pk) {
    const plan = await require("../removal/removal").plan(query, pk.k === "volunteer" ? "volunteer_page" : "giving_page", req.user.orgId, req.params.id);
    if (plan.mode === "archive") return res.status(409).json({ error: "page_in_use", message: plan.body });
  }
  const { changes } = await run("DELETE FROM giving_pages WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
  if (!changes) return res.status(404).json({ error: "Not found" }); // BUILD-75 B: a foreign/unknown id answers 404, never a false success — one answer everywhere
  res.json({ success: true });
}));
}

module.exports = { routers, mount };
