// server/give/publicPages.js · DONOR-1. EVERY PUBLIC PAGE AN ORG RUNS, IN ONE PLACE.
//
//   GET    /public-pages                 Your pages: Giving · Membership · Volunteers · Events · Peer to peer,
//                                        each with its count, its decision sentence and its rows
//   GET    /public-pages/website/:id     what to paste on her own website for one page (websiteBox.js, FIX-322)
//   GET    /public-pages/templates       what Templates draws: the org's sample page, the starters, the folders
//   POST   /public-pages/folders         a saved folder           { name }
//   PUT    /public-pages/folders/:id     rename, add or remove    { name?, add?, remove? }
//   DELETE /public-pages/folders/:id
//   GET    /public-pages/brand           Brand and photos: logo, the four colours and their contrast check,
//                                        who signs, the tax line, reply-to, "100% goes to…", the photo library
//   PUT    /public-pages/brand           { colours?, fullGiftLine?, signer?, logo?, logoLight? }
//
// Each row's one figure is a figure source's own value (server/figures), so the
// number on the row and the rows it opens are one computation. The rows of other
// products (an event's page, the membership levels, the thank-you emails) come
// from those products' own readers, handed over by the boot wiring as
// `ctx.publicPagesReaders`: this Money module names none of their tables.
"use strict";
const express = require("express");
const { newId } = require("../shared/newId");
const SPH = require("../shared/startPhotos");   // FIX-68: the photo a page is known by, and the photos a slot starts with
const PF = require("../shared/publicFacts");   // Core's org record, funds and photo library

const routers = { r1: express.Router() };
let listPagesImpl = async () => [];

let LK = null, PT = null, RR = null;
const looksMod = async () => LK || (LK = await import("../../shared/looks.js"));
const templatesMod = async () => PT || (PT = await import("../../shared/publicTemplates.js"));
const receiptsReadyMod = async () => RR || (RR = await import("../../shared/receiptsReady.js"));
const fmtUsd = n => "$" + (Math.round(Number(n) || 0)).toLocaleString("en-US");

const TABS = [
  { key: "giving", label: "Giving" },
  { key: "membership", label: "Membership" },
  { key: "volunteers", label: "Volunteers" },
  { key: "events", label: "Events" },
  { key: "p2p", label: "Peer to peer" },
];

function mount(ctx) {
const { query, run, wrap, requireAuth, requireAdmin, checkWriteAccess, actor, publicAppUrl, orgSendingIdentity,
  givingPagePublicPayload, gpOrgSql, gpPageSql, orgToday, orgTz, putThemeAsset, imageBytesMatchMime } = ctx;
const readers = () => (typeof ctx.publicPagesReaders === "function" ? ctx.publicPagesReaders() : {});
const app = routers.r1;
const FS = () => require("../figures");
const PROG = require("../../shared/numbers/pageProgress");   // FIX-70 item 6
const GPE = require("./givingPageEdit");
const cents = require("../money/cents");
const PC = require("./pageCards");   // FIX-68

async function figureOf(orgId, source, label, measure, sentence) {
  const v = await FS().figureValue(orgId, source).catch(() => ({ value: 0 }));
  return { label, value: Number(v.value) || 0, measure, source, sentence: sentence || null };
}

const monthly = orgId => figureOf(orgId, { key: "members-monthly", params: {} }, "a month", "money");   // COMMS-4

const lookOf = r => (r.design && typeof r.design === "object" ? r.design.look : null) || "classic";

// ── YOUR PAGES ───────────────────────────────────────────────────────────
app.get("/public-pages", requireAuth, wrap(async (req, res) => { res.json(await listPages(req.user.orgId)); }));

app.get("/public-pages/website/:id", requireAuth, wrap(async (req, res) => {
  const w = await require("./websiteBox").websiteOf({ query, membershipSite: readers().membershipSite }, req.user.orgId, String(req.params.id || ""));
  if (!w) return res.status(404).json({ error: "not_found", sentence: "That page isn't here any more." });
  res.json(w);
}));

// COMMS-4: one list of the pages, for the screen and for "on N pages and emails" (server/org/brandUses.js).
async function listPages(orgId) {
  const L = await looksMod();
  const org = await PF.orgPayState(orgId);
  const slug = encodeURIComponent((org && org.org_slug) || "");
  const site = publicAppUrl();
  const today = orgToday(await orgTz(orgId));   // ORG_TZ_SEAM_OK: whether a page has ended is the org's own day
  const pages = await query(
    `SELECT gp.id, gp.slug, gp.title, gp.status, gp.page_kind, gp.p2p_enabled, gp.story, gp.draft_settings, ${SPH.THUMB_COLS("gp")}, gp.design,
            gp.updated_at, gp.campaign_id, gp.goal_amount, gp.show_goal, gp.fund_id, to_char(gp.ends_on,'YYYY-MM-DD') AS ends_on, gp.created_by_name,
            (SELECT COUNT(*)::int FROM peer_fundraisers pf WHERE pf.giving_page_id = gp.id AND pf.org_id = gp.org_id AND pf.status = 'active') AS fundraisers
       FROM giving_pages gp
      WHERE gp.org_id = ? AND gp.status <> 'archived'
      ORDER BY gp.created_at DESC LIMIT 500`, [orgId]);
  const R = readers();
  const [thanks, funds, campaigns, progress] = await Promise.all([
    R.thankYou ? R.thankYou(orgId).catch(() => ({})) : {},
    PF.fundNames(orgId),
    R.campaignNames ? R.campaignNames(orgId).catch(() => ({})) : {},
    PROG.progressFor(query, orgId, pages.filter(p => (p.page_kind || "give") === "give")),   // FIX-70 item 6: what each page's bar says
  ]);
  for (const r of pages) { r.fund_name = r.fund_id ? funds[String(r.fund_id)] || null : null; r.campaign_name = r.campaign_id ? campaigns[r.campaign_id] || null : null; }
  const offThanks = k => thanks[k] || { on: false, templateId: null, starterKey: null, label: "Thank-you email: off" };

  const kindOf = PC.kindOf, STATUS_WORDS = PC.STATUS_WORDS;   // FIX-68: one state for a page, on every screen that names it
  const levels = R.membership ? await R.membership(orgId).catch(() => null) : null;

  const rowsBy = { giving: [], membership: [], volunteers: [], events: [], p2p: [] };
  await Promise.all(pages.map(async r => {
    const kind = kindOf(r);
    const st = PC.stateOf(r, org, { today, levels: levels ? levels.forSale : null }), status = st.status;
    const look = lookOf(r);
    const base = {
      id: r.id, kind, title: r.title, status, statusWords: st.statusWords, why: st.why, look, picture: PC.pictureOf(r),
      lookLabel: (L.LOOKS[L.renderLook(look)] || {}).label || "Evening", thumb: SPH.pageThumb(r),
      edit: `/portal-editor?page=${encodeURIComponent(r.id)}`,
      thankYou: offThanks(kind),
    };
    if (kind === "volunteers") {
      const path = `/volunteer-page/${slug}/${encodeURIComponent(r.slug)}`;
      Object.assign(base, { preview: path, link: site + path,
        figure: await figureOf(orgId, { key: "volpage-shifts", params: { vpage: r.id } }, "shift places filled", "count"),
        also: await figureOf(orgId, { key: "volunteer-open-places", params: {} }, "open places", "count"),
        note: status === "draft" ? "Not published yet" : "Sign-ups go to Volunteers" });
    } else if (kind === "membership") {
      const path = `/membership-page/${slug}/${encodeURIComponent(r.slug)}`;
      Object.assign(base, { preview: path, link: site + path,
        figure: await figureOf(orgId, { key: "members", params: { status: "active" } }, "active members", "count"),
        also: await monthly(orgId),
        note: status === "draft" ? "Not published yet" : status === "waiting" ? st.why : "Your active members, across every level" });
    } else {
      const path = `/give/${slug}/${encodeURIComponent(r.slug)}`;
      // FIX-70 item 6: the figure is what came through this page; the note says what its public bar shows, goal and all.
      const pr = progress.get(String(r.id)), usd = v => cents.formatCentsPlain(cents.storedCentsOr0(v));
      const linked = [pr.basis === "campaign" ? `Counts toward ${pr.campaignName}` : r.fund_name ? `Gifts go to ${r.fund_name}` : "",
        pr.showBar ? `its bar shows ${usd(pr.raised)} of ${usd(pr.goal)}` : ""].filter(Boolean).join(" · ").replace(/^its/, "Its");
      Object.assign(base, { preview: path, link: site + path,
        figure: await figureOf(orgId, { key: "page-raised", params: { gpage: r.id } }, pr.basis === "campaign" ? "raised through this page" : "raised", "money"),
        also: await figureOf(orgId, { key: "page-givers", params: { gpage: r.id } }, "givers", "count"),
        note: [status === "draft" ? (orgTakesGifts(org) ? "Not published yet" : "Connect payments to go live") : status === "waiting" ? st.why : linked,
               kind === "p2p" ? `${r.fundraisers} ${r.fundraisers === 1 ? "fundraiser" : "fundraisers"}` : "",
               r.created_by_name && r.status === "draft" ? `Made by ${r.created_by_name}` : ""].filter(Boolean).join(" · ") });
    }
    // DONOR-4 item 5: a page that isn't live is seen as a donor would see it in Preview,
    // never on the "Not live yet" screen its public address shows a stranger.
    if (status !== "live" && status !== "ended") base.preview = `/portal-editor?page=${encodeURIComponent(r.id)}&preview=1`;
    rowsBy[kind].push(base);
  }));

  // The org's own membership page (/give/<org>?memberships) when no membership
  // page was built: a row while a level is for sale.
  if (!rowsBy.membership.length && levels) {
    const m = levels;
    if (m.levels > 0) {
      const lp = PC.levelsPage(m, org, (org && org.org_slug) || "");
      const path = `/give/${slug}?memberships`;
      rowsBy.membership.push({ id: "membership-levels", kind: "membership", title: "Become a member",
        status: lp.status, statusWords: lp.statusWords, why: lp.why, look: "classic", lookLabel: "Classic", thumb: null,
        picture: { look: "classic", headline: "Become a member", lede: "", cta: "Join", photo: null },
        edit: "/app/memberships", preview: path, link: site + path,
        figure: await figureOf(orgId, { key: "members", params: { status: "active" } }, "active members", "count"),
        also: await monthly(orgId),
        note: lp.why ? lp.why : m.forSale > 0 ? `${m.forSale} ${m.forSale === 1 ? "level" : "levels"} for sale` : "No level is for sale, so the page is closed",
        thankYou: offThanks("membership") });
    }
  }
  if (R.events) {
    const DD = await import("../../shared/displayDate.js");
    const evs = (await (R.eventCards || R.events)(orgId).catch(() => [])).filter(e => e.public_slug);
    for (const e of evs) {
      const path = `/e/${encodeURIComponent(e.public_slug)}`;
      const c = PC.eventCard(e, org, today), status = c.status;
      rowsBy.events.push({ id: e.id, kind: "events", title: e.name, status, statusWords: c.statusWords, why: c.why, look: L.normalizeLook(e.look), lookLabel: L.LOOKS[L.normalizeLook(e.look)].label, thumb: e.hero_image_url ? { url: e.hero_image_url, ...(e.hero_meta || {}) } : null,
        picture: c.picture, edit: c.edit, preview: path, link: site + path, date: e.date, dateWords: e.date ? DD.displayDate(e.date) : "",
        figure: await figureOf(orgId, { key: "event-registered", params: { event: e.id } }, "registered", "count"),
        note: [e.date ? `On ${DD.displayDate(e.date)}` : "", e.status === "cancelled" ? "Cancelled" : "", e.capacity ? `${e.capacity} places` : ""].filter(Boolean).join(" · "),
        thankYou: offThanks("events") });
    }
  }
  // Live first, then by the row's figure, largest first; ties by name.
  const RANK = { live: 0, waiting: 1, draft: 2, ended: 3 };
  for (const k of Object.keys(rowsBy)) rowsBy[k].sort((a, b) => (RANK[a.status] - RANK[b.status]) || (b.figure.value - a.figure.value) || a.title.localeCompare(b.title));

  const tabs = TABS.map(t => ({ ...t, count: rowsBy[t.key].length, rows: rowsBy[t.key], sentence: decision(t.key, rowsBy[t.key], org) }));
  return { orgSlug: (org && org.org_slug) || "", tabs, thanksPage: await thanksPage(orgId, rowsBy.giving[0] || null) };
}
listPagesImpl = async orgId => { const r = await listPages(orgId); return [...r.tabs.flatMap(t => t.rows), ...(r.thanksPage ? [r.thanksPage] : [])].map(x => ({ id: `${x.kind}:${x.id}`, title: x.title })); };

// COMMS-4: what a donor sees right after they give. Every giving page has one, in its own words (the
// editor's Details, "Thank-you message") or Steward's; the card is the page that leads the list's.
async function thanksPage(orgId, row) {
  if (!row) return null;
  const [p] = await query(`SELECT form_config->'thankYou'->>'message' AS message FROM giving_pages WHERE id = ? AND org_id = ?`, [row.id, orgId]);
  const own = p && String(p.message || "").trim();
  return { id: row.id, kind: "thanks", title: "Thank-you page", status: row.status, statusWords: row.statusWords, why: row.why, page: row.title,
    picture: { ...row.picture, headline: "Thank you!", lede: own || "", cta: "" }, edit: row.edit, preview: row.preview, link: null,
    note: `Shown right after every gift on ${String(row.title || "").replace(/[.!?]+$/, "")}.` };
}

function orgTakesGifts(org) {
  return require("./takesGifts").orgLinked(org);
}

// ── THE DECISION SENTENCE (WHY-1) ────────────────────────────────────────
// A name, the reason and the step, from the rows themselves. `parts` carries
// the figure so the reason opens its rows.
function decision(kind, rows, org) {
  const live = rows.filter(r => r.status === "live");
  const drafts = rows.filter(r => r.status === "draft");
  const top = live.slice().sort((a, b) => b.figure.value - a.figure.value)[0] || null;
  const parts = [];
  const say = t => parts.push({ text: t });
  const fig = f => parts.push({ figure: f });
  // A page's name inside a sentence: "Saturday mornings on the water." would end the sentence early.
  const nm = r => `"${String(r.title || "").trim().replace(/[.!?]+$/, "")}"`;
  const draftStep = d => d.kind === "giving" || d.kind === "p2p"
    ? `${nm(d)} is a draft: open it, send yourself a test, then press Publish.`
    : `${nm(d)} is a draft: open it and press Publish when it reads right.`;
  const money = kind === "giving" || kind === "p2p";
  if (money && rows.length && !orgTakesGifts(org)) {
    // Until the org can take a gift, that one step holds every page; it is the step, named once.
    say(`None of your ${rows.length === 1 ? "page" : rows.length + " pages"} here can take a gift until payments are connected in Settings. Connect them, and each page you publish goes live.`);
  } else if (money) {
    if (!rows.length) say(kind === "giving" ? "You have no giving page yet. Pick a look in Templates to start one." : "No peer-to-peer page yet. Turn supporters' pages on for a giving page from Peer-to-peer.");
    else if (top && top.figure.value > 0) {
      say(`${nm(top)} is doing the most: `); fig(top.figure);
      say(live.length > 1 ? ` raised so far, the most of your ${live.length} live ${kind === "p2p" ? "peer-to-peer " : ""}pages.` : " raised so far.");
    } else if (top) say(`${nm(top)} is live and hasn't raised anything yet. Share its link where your people already are.`);
    if (drafts.length) say(" " + draftStep(drafts[0]));
    else if (!live.length && rows.length) say(" Nothing here is live right now.");
  } else if (kind === "volunteers") {
    if (!rows.length) say("You have no volunteer sign-up page yet. Make one from Volunteers.");
    else if (top) { say(`${nm(top)} has filled `); fig(top.figure); say(" shift places from its sign-ups."); }
    if (drafts.length) say(" " + draftStep(drafts[0]));
  } else if (kind === "membership") {
    if (!rows.length) say("No membership page yet: add a membership level in Memberships and its page opens.");
    else { say("You have "); fig(rows[0].figure); say(` active members. ${live.length ? `${nm(live[0])} is where new members join.` : "The membership page is closed: put a level on sale in Memberships."}`); }
  } else if (kind === "events") {
    const next = rows.filter(r => r.status === "live").sort((a, b) => String(a.date).localeCompare(String(b.date)))[0];
    if (!rows.length) say("No event has a public page yet. Give an event an address in Events and its page appears here.");
    else if (next) { say(`${nm(next)} is next, on ${next.dateWords}, with `); fig(next.figure); say(" registered. Share its page."); }
    else say("Every event page here has ended. Give your next event an address in Events.");
  }
  return { text: parts.map(p => p.text != null ? p.text : (p.figure.measure === "money" ? fmtUsd(p.figure.value) : String(p.figure.value))).join("").trim(), parts };
}

// ── TEMPLATES ────────────────────────────────────────────────────────────
// The org's own words for the four Recommended looks: its own giving page (not a
// peer-to-peer one) with its own photo, live first, most raised first; or, with
// none, a page in the org's name and mission that nobody can give through.
// DONOR-2: a membership or volunteer page's look in the editor, from its DRAFT
// design (what Publish would put live), built as the public read builds it.
app.get("/giving-pages/:id/look-preview", requireAuth, requireAdmin, wrap(async (req, res) => {
  const [page] = await query(`SELECT id, title, page_kind, design, draft, draft_settings, image_url, image_meta FROM giving_pages
     WHERE id = ? AND org_id = ? AND page_kind IN ('volunteer','membership')`, [req.params.id, req.user.orgId]);
  if (!page) return res.status(404).json({ error: "not_found" });
  const d = page.draft_settings && typeof page.draft_settings === "object" ? page.draft_settings : {};
  const draft = { title: d.title !== undefined ? d.title : page.title, widgets: Array.isArray(page.draft) ? page.draft : [],
    design: d.design !== undefined ? d.design : page.design,
    image_url: d.imageUrl !== undefined ? d.imageUrl : page.image_url, image_meta: d.imageMeta !== undefined ? d.imageMeta : page.image_meta };
  const PLK = require("./blockPageLook");
  const look = await PLK.blockPageLook({ query, gpOrgSql }, req.user.orgId, draft, { base: `${req.protocol}://${req.get("host")}`, lookAsked: String(req.query.look || "") });
  res.json({ look });   // "Most chosen" for the preview rides /giving-pages/:id/membership-data
}));

app.get("/public-pages/templates", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const purposes = Object.entries(GPE.TEMPLATES).map(([key, t]) => ({ key, label: t.label, blurb: t.blurb, title: t.title, story: t.story }));
  const [orgRow] = await query(gpOrgSql("o.id = ?"), [orgId]);
  let sample = null;
  if (orgRow) {
    const pages = await query(gpPageSql("gp.org_id = ? AND COALESCE(gp.page_kind,'give') = 'give' AND gp.status <> 'archived'") + " ORDER BY (gp.p2p_enabled IS NOT TRUE) DESC, (COALESCE(gp.image_meta->>'stock','') <> 'true' AND COALESCE(gp.image_url,'') <> '') DESC, (gp.status = 'active') DESC, raised_amount DESC, gp.created_at DESC LIMIT 1", [orgId]);
    const page = pages[0] || { id: null, slug: "", title: `Give to ${orgRow.name}`, story: orgRow.mission || "", image_url: "", design: {}, goal_amount: null, raised_amount: 0, show_goal: false, form_config: null };
    sample = await givingPagePublicPayload(orgRow, page, {}, { editing: true, base: `${req.protocol}://${req.get("host")}` });
    // Every look is drawn with a full set of photos: the page's, then its library's,
    // then Steward's from the org's mission group (named, never stored, on a GET).
    const lk = sample && sample.givingPage && sample.givingPage.look;
    if (lk) {
      const need = (lk.hero ? 0 : 1) + Math.max(0, 5 - lk.photos.length);
      const more = need ? await SPH.pickStartPhotos(orgId, page.id || orgId, need, { base: `${req.protocol}://${req.get("host")}`, skip: [lk.hero && lk.hero.url, ...lk.photos.map(p => p.url)] }) : [];
      if (!lk.hero) lk.hero = more.shift() || null;
      lk.photos = [...lk.photos, ...more];
    }
  }
  const folders = await query("SELECT id, name, items FROM template_folders WHERE org_id = ? ORDER BY created_at, id", [orgId]);
  const RD = readers();
  const emails = RD.emailStarters ? await RD.emailStarters() : [];
  // FIX-68 (F12): the pages made on their own screens are pictures too. One she has is drawn
  // as it is; one she hasn't is drawn as picking it will make it, in the look and words it starts with.
  const lkS = (sample && sample.givingPage && sample.givingPage.look) || {}, photoAt = i => [lkS.hero, ...(lkS.photos || [])].filter(Boolean)[i] || lkS.hero || null;
  const P = await templatesMod(), screens = {};
  const have = await query(`SELECT DISTINCT ON (gp.page_kind) gp.id, ${PC.PICTURE_COLS("gp")} FROM giving_pages gp WHERE gp.org_id = ? AND gp.status <> 'archived' AND gp.page_kind IN ('volunteer','membership') ORDER BY gp.page_kind, gp.published_at DESC NULLS LAST, gp.created_at DESC`, [orgId]);
  for (const [i, s] of P.SCREENS.entries()) {
    if (s.make.thanks) {   // COMMS-4: the thank-you page is a part of her giving page, so "Use this" opens that page's words
      const gp = sample && sample.givingPage;
      screens[s.id] = { edit: gp && gp.id ? `/portal-editor?page=${encodeURIComponent(gp.id)}` : null, picture: { ...s.picture, look: (lkS.key || lkS.look || "classic"), photo: photoAt(0) } };
      continue;
    }
    const own = have.find(r => r.page_kind === s.make.page_kind);
    const pic = own ? PC.pictureOf(own) : null;
    screens[s.id] = { edit: own ? `/portal-editor?page=${encodeURIComponent(own.id)}` : null, picture: pic ? { ...pic, photo: pic.photo || photoAt(i + 1) } : { ...s.picture, photo: photoAt(i + 1) } };
  }
  res.json({ emails, screens, org: { name: orgRow ? (orgRow.donor_facing_name || orgRow.name) : "", slug: orgRow ? orgRow.org_slug : "" },
    sample, purposes, folders: folders.map(f => ({ id: f.id, name: f.name, items: Array.isArray(f.items) ? f.items : [] })) });
}));

async function folderOr404(req, res) {
  const [f] = await query("SELECT id, name, items FROM template_folders WHERE id = ? AND org_id = ?", [String(req.params.id || ""), req.user.orgId]);
  if (!f) { res.status(404).json({ error: "not_found", sentence: "That folder isn't here any more." }); return null; }
  return f;
}
const folderName = async v => { const P = await templatesMod(); return String(v || "").replace(/\s+/g, " ").trim().slice(0, P.FOLDER_NAME_CAP); };

app.post("/public-pages/folders", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const name = await folderName(req.body && req.body.name);
  if (!name) return res.status(400).json({ error: "name_required", sentence: "Give the folder a name." });
  const id = newId("tf");
  const who = actor(req);
  await run(`INSERT INTO template_folders (id, org_id, name, items, created_by, created_by_name) VALUES (?,?,?,'[]'::jsonb,?,?)`, [id, req.user.orgId, name, who.id, who.name]);
  res.status(201).json({ folder: { id, name, items: [] } });
}));

app.put("/public-pages/folders/:id", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const f = await folderOr404(req, res);
  if (!f) return;
  const P = await templatesMod();
  const b = req.body || {};
  let name = f.name;
  if (b.name !== undefined) { name = await folderName(b.name); if (!name) return res.status(400).json({ error: "name_required", sentence: "Give the folder a name." }); }
  let items = Array.isArray(f.items) ? f.items.slice() : [];
  if (b.add !== undefined) {
    if (!P.isCatalogId(b.add)) return res.status(400).json({ error: "unknown_template", sentence: "That isn't one of Steward's templates." });
    if (!items.includes(b.add)) {
      if (items.length >= P.FOLDER_ITEMS_CAP) return res.status(400).json({ error: "folder_full", sentence: `A folder holds up to ${P.FOLDER_ITEMS_CAP} templates.` });
      items.push(b.add);
    }
  }
  if (b.remove !== undefined) items = items.filter(x => x !== b.remove);
  await run("UPDATE template_folders SET name = ?, items = ?::jsonb, updated_at = NOW() WHERE id = ? AND org_id = ?", [name, JSON.stringify(items), f.id, req.user.orgId]);
  res.json({ folder: { id: f.id, name, items } });
}));

app.delete("/public-pages/folders/:id", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const f = await folderOr404(req, res);
  if (!f) return;
  await run("DELETE FROM template_folders WHERE id = ? AND org_id = ?", [f.id, req.user.orgId]);
  res.json({ ok: true, sentence: `Deleted the folder "${f.name}". The templates in it are still in Templates.` });
}));

// ── BRAND AND PHOTOS ─────────────────────────────────────────────────────
async function brandOut(orgId, base = "") {
  const L = await looksMod();
  const RRm = await receiptsReadyMod();
  const PH = await import("../../shared/placeholderCopy.js");
  const [words, [ps]] = await Promise.all([PF.orgPageWords(orgId),
    query(`SELECT logo_url, logo_data AS ps_logo_data, logo_light_url, brand_ground, accent_color, button_color, primary_color, background_tint
             FROM portal_settings WHERE org_id = ?`, [orgId])]);
  const o = { ...(words || {}), ...(ps || {}) };
  const colours = L.brandColours(o || {});
  const missing = RRm.statementFieldsMissing(o || {});
  const ready = (await import("../../shared/lookTruth.js")).taxReady({ legalName: o && o.legal_name, ein: PH.publicEin(o && o.ein), receiptAddress: o && o.receipt_address });
  const photos = await PF.libraryPhotos(orgId, 500);
  // Where a donor's reply really goes: the same identity every donor email is sent with.
  const ident = orgSendingIdentity ? await orgSendingIdentity(orgId).catch(() => null) : null;
  // Used on N pages: the giving pages (live or drafted) whose cover or chosen
  // photos are this photo.
  const pageRefs = await query(
    `SELECT id, image_url, design, draft_settings FROM giving_pages WHERE org_id = ? AND status <> 'archived'`, [orgId]);
  const usedOn = url => pageRefs.filter(r => {
    const d = r.design || {}, dd = (r.draft_settings && r.draft_settings.design) || {};
    return r.image_url === url || [d, dd].some(x => Array.isArray(x.photos) && x.photos.some(ph => ph && ph.url === url));
  }).length;
  return {
    orgName: (o && o.name) || "",
    logo: (o && (o.logo_url || o.ps_logo_data || o.logo_data)) || null,
    logoLight: (o && o.logo_light_url) || null,
    colours,
    slots: L.BRAND_SLOTS.map(s => ({ key: s.key, label: s.label, says: s.says })),
    check: L.brandCheck(colours),
    signer: { name: (o && o.receipt_signature_name) || "", title: (o && o.receipt_signature_title) || "" },
    replyTo: (ident && (ident.replyTo || ident.address)) || (o && o.sending_from_email) || "",
    tax: { ready, line: ready ? `${o.legal_name} · EIN ${PH.publicEin(o.ein)}` : null,
      missingSentence: ready ? null : `Your pages print no tax line or EIN until Settings, Tax receipts has ${RRm.fieldList(missing.map(m => m.label)) || "a real EIN"}.` },
    fullGiftLine: (o && o.full_gift_line) || "",
    photos: photos.map(p => ({ id: p.id, url: p.url, alt: p.alt, title: p.title, usedOn: usedOn(p.url) })),
    photoCount: photos.length,
    uses: await require("../figures").figureValue(orgId, { key: "brand-uses", params: {} }).then(v => ({ value: v.value })),
    look: await require("../org/pageLook").orgLook(orgId), town: L.townOf(o && o.receipt_address),   // COMMS-4
    // What stands in until she adds her own: real photos for her kind of work, never an empty box.
    stock: await (async () => {
      const S = await import("../../shared/stockPhotos.js"), group = await require("../../routes/stockPhotos").orgGroup(orgId);
      return { kind: S.groupLabel(group), photos: S.STOCK_PHOTOS.filter(p => p.group === group).slice(0, 4).map(p => ({ url: `${base}/stock-photos/full/${encodeURIComponent(p.id)}`, alt: p.alt })) };
    })(),
  };
}

app.get("/public-pages/brand", requireAuth, wrap(async (req, res) => {
  res.json({ ...(await brandOut(req.user.orgId, `${req.protocol}://${req.get("host")}`)), canEdit: req.user.role === "admin" });
}));

const DATA_IMAGE = /^data:(image\/(?:png|jpeg|webp|svg\+xml));base64,(.+)$/s;
async function storeLogo(orgId, dataUri) {
  const m = String(dataUri || "").match(DATA_IMAGE);
  if (!m) return { error: "A logo is a PNG, JPEG, WebP or SVG file." };
  const buffer = Buffer.from(m[2], "base64");
  if (!buffer.length || buffer.length > 2 * 1024 * 1024) return { error: "A logo file is up to 2 MB." };
  if (m[1] !== "image/svg+xml" && imageBytesMatchMime && !imageBytesMatchMime(m[1], buffer)) return { error: "That file doesn't open as an image. Save it again as a PNG and try once more." };
  if (m[1] === "image/svg+xml") return { error: "Save the logo as a PNG for donor pages: an SVG can carry script." };
  const asset = await putThemeAsset({ orgId, kind: "logo", buffer, contentType: m[1], isPublic: true });
  return { url: `/portal-assets/${asset.id}` };
}

app.put("/public-pages/brand", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const L = await looksMod();
  const { cleanHex } = await import("../../shared/pageTheme.js");
  const b = req.body || {};
  const errors = [];
  // One portal_settings row per org; make it when the org never saved one.
  await run(`INSERT INTO portal_settings (org_id) VALUES (?) ON CONFLICT (org_id) DO NOTHING`, [orgId]);
  if (b.colours && typeof b.colours === "object") {
    for (const s of L.BRAND_SLOTS) {
      if (b.colours[s.key] === undefined) continue;
      const raw = String(b.colours[s.key] || "").trim();
      const hex = raw ? cleanHex(raw) : "";
      if (raw && !hex) { errors.push({ field: `colors.${s.key}`, message: `${s.label} is a color written like #0D5C3A.` }); continue; }
      await run(`UPDATE portal_settings SET ${s.column} = ? WHERE org_id = ?`, [hex || null, orgId]);   // the column is from BRAND_SLOTS, never the body
    }
  }
  if (b.fullGiftLine !== undefined) {
    const line = String(b.fullGiftLine || "").replace(/\s+/g, " ").trim();
    if (line.length > 160) errors.push({ field: "fullGiftLine", message: "Keep the line under 160 characters." });
    else await PF.saveOrgPageWords(orgId, { fullGiftLine: line });
  }
  if (b.signer && typeof b.signer === "object") {
    const name = String(b.signer.name || "").trim().slice(0, 120), title = String(b.signer.title || "").trim().slice(0, 120);
    await PF.saveOrgPageWords(orgId, { signer: { name, title } });
  }
  if (b.look !== undefined) {   // COMMS-4: what new pages and emails start in; nothing already made changes
    if (!L.LOOK_KEYS.includes(b.look)) errors.push({ field: "look", message: "Choose Evening, Morning, Editorial or Bold." });
    else await require("../org/pageLook").setOrgLook(orgId, b.look);
  }
  for (const [key, col] of [["logo", "logo_url"], ["logoLight", "logo_light_url"]]) {
    if (b[key] === undefined) continue;
    if (b[key] === null || b[key] === "") {
      await run(`UPDATE portal_settings SET ${col} = NULL${key === "logo" ? ", logo_data = NULL" : ""} WHERE org_id = ?`, [orgId]);
      if (key === "logo") await PF.saveOrgPageWords(orgId, { clearLogo: true });
      continue;
    }
    const st = await storeLogo(orgId, b[key]);
    if (st.error) { errors.push({ field: key, message: st.error }); continue; }
    await run(`UPDATE portal_settings SET ${col} = ? WHERE org_id = ?`, [st.url, orgId]);
  }
  const out = { ...(await brandOut(orgId, `${req.protocol}://${req.get("host")}`)), canEdit: true };
  if (errors.length) return res.status(400).json({ ...out, error: errors[0].message, errors });
  res.json(out);
}));

return {};
}

module.exports = { routers, mount, listPagesFlat: orgId => listPagesImpl(orgId) };
