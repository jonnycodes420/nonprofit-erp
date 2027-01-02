// server/give/pageCards.js · FIX-68 item 6. A PUBLIC PAGE, AS EVERY SCREEN THAT NAMES IT SHOWS IT.
//
//   GET /public-pages/cards?kind=giving|membership|volunteers|events|brand (&id= one event)
//        { brand, cards } the org's mark and colours, and one card per page of that kind
//
// A card is what the top of Memberships, Giving pages & forms and Volunteers draws
// (client/src/components/publicPages/PageCard.jsx): the page's picture in its look, its
// state and why, Edit page and View as a donor. The state is decided here once, and
// GET /public-pages reads the same function, so a page is never Live on one screen and
// Not open yet on another. Reads only; no figure is computed, so it is one small read.
"use strict";
const express = require("express");
const SPH = require("../shared/startPhotos");
const { pictureOf, PICTURE_COLS } = SPH;
const PF = require("../shared/publicFacts");
const { orgTakesGifts } = require("./takesGifts");

const STATUS_WORDS = { live: "Live", waiting: "Not open yet", draft: "Draft", ended: "Ended" };
const WHY = {
  draft: "Nobody can open it until you publish it.",
  stripe: "Payments aren't connected, so donors see a \"Not open yet\" page.",
  membership: "Payments aren't connected, so nobody can join from it yet.",
  levels: "No level is for sale, so nobody can join from it yet.",
  ended: "Its end date has passed.",
  noAddress: "It has no address yet, so nobody can open it. Edit page gives it one.",
  tickets: "Payments aren't connected, so donors see a \"Not open yet\" page.",
  past: "The event has passed.",
  cancelled: "The event was cancelled.",
  archived: "The event is archived, so nobody can buy or register.",
};
const obj = v => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const kindOf = r => r.page_kind === "volunteer" ? "volunteers" : r.page_kind === "membership" ? "membership" : r.p2p_enabled === true ? "p2p" : "giving";

// { status, statusWords, why } for one giving_pages row. levels: how many membership levels are for sale.
function stateOf(r, org, { today, levels = null }) {
  const kind = kindOf(r), say = (status, why) => ({ status, statusWords: STATUS_WORDS[status], why: why || null });
  if (r.ends_on && r.ends_on < today) return say("ended", WHY.ended);
  const money = kind === "giving" || kind === "p2p";
  const published = r.status === "active" && (money || !!r.published_at);
  if (!published) return say("draft", WHY.draft);
  if (money && !orgTakesGifts(org)) return say("waiting", WHY.stripe);
  if (kind === "membership" && !orgTakesGifts(org)) return say("waiting", WHY.membership);
  if (kind === "membership" && levels === 0) return say("waiting", WHY.levels);
  return say("live");
}

const pathOf = (r, slug) => `/${{ volunteers: "volunteer-page", membership: "membership-page" }[kindOf(r)] || "give"}/${encodeURIComponent(slug || "")}/${encodeURIComponent(r.slug || "")}`;


// An event's page, as Programs states its row (server/events/publicPageRows.js eventPageCards).
function eventCard(e, org, today) {
  const say = (status, why) => ({ status, statusWords: STATUS_WORDS[status], why: why || null });
  const state = e.status === "cancelled" ? say("ended", WHY.cancelled) : !e.public_slug ? say("draft", WHY.noAddress)
    : e.last_day && e.last_day < today ? say("ended", WHY.past) : e.archived_at ? say("ended", WHY.archived) : !orgTakesGifts(org) && !e.free ? say("waiting", WHY.tickets) : say("live");
  return { id: e.id, kind: "events", title: e.name, ...state, edit: `/app/events?event=${encodeURIComponent(e.id)}&edit=page`, view: e.public_slug ? `/e/${encodeURIComponent(e.public_slug)}` : null,
    picture: { look: e.look || "classic", headline: e.name || "", lede: e.description || "", cta: state.status === "ended" ? "" : "Get tickets", photo: e.hero_image_url ? { url: e.hero_image_url, ...obj(e.hero_meta) } : null } };
}

// The membership levels' own page (/give/<org>?memberships), open while a level is for sale.
function levelsPage(m, org, slug) {
  const waiting = !orgTakesGifts(org) ? WHY.membership : m.forSale > 0 ? null : WHY.levels;
  return { id: "membership-levels", kind: "membership", title: "Become a member", status: waiting ? "waiting" : "live", statusWords: STATUS_WORDS[waiting ? "waiting" : "live"], why: waiting,
    view: `/give/${encodeURIComponent(slug || "")}?memberships`, edit: null };
}

// FIX-150: the editor's word for one page is the list's word, from the same rule. Archived is the editor's alone,
// because the list doesn't draw an archived page.
let editorState = null;
const stateForEditor = (orgId, pageId) => editorState(orgId, pageId);

const routers = { r1: express.Router() };
function mount(ctx) {
  const { query, requireAuth, wrap, orgToday, orgTz } = ctx;
  editorState = async (orgId, pageId) => {
    const [[r], org, today] = await Promise.all([
      query(`SELECT gp.status, gp.page_kind, gp.p2p_enabled, gp.published_at, to_char(gp.ends_on,'YYYY-MM-DD') AS ends_on FROM giving_pages gp WHERE gp.id = ? AND gp.org_id = ?`, [pageId, orgId]),
      PF.orgPayState(orgId), orgTz(orgId).then(orgToday)]);   // ORG_TZ_SEAM_OK: whether a page has ended is the org's own day
    if (!r) return null;
    if (r.status === "archived") return { status: "archived", statusWords: "Archived", why: null };
    const readers = typeof ctx.publicPagesReaders === "function" ? ctx.publicPagesReaders() : {};
    const m = r.page_kind === "membership" && readers.membership ? await readers.membership(orgId).catch(() => null) : null;
    return stateOf(r, org, { today, levels: m ? m.forSale : null });
  };
  routers.r1.get("/public-pages/cards", requireAuth, wrap(async (req, res) => {
    const orgId = req.user.orgId, want = String(req.query.kind || "");
    const L = await import("../../shared/looks.js");
    const [org, words, [ps]] = await Promise.all([PF.orgPayState(orgId), PF.orgPageWords(orgId),
      query(`SELECT display_name, logo_url, logo_data, logo_light_url, brand_ground, accent_color, button_color, primary_color, background_tint, membership_cover FROM portal_settings WHERE org_id = ?`, [orgId])]);
    const p = ps || {}, slug = (org && org.org_slug) || "";
    const brand = { name: String(p.display_name || "").trim() || (words && words.name) || "", logo: p.logo_url || p.logo_data || (words && words.logo_data) || null, logoLight: p.logo_light_url || null,
      town: L.townOf(words && words.receipt_address), colours: L.brandColours(p) };
    if (want === "events") {
      const evs = ctx.publicPagesReaders && ctx.publicPagesReaders().eventCards ? await ctx.publicPagesReaders().eventCards(orgId, req.query.id ? String(req.query.id) : null) : [];
      const day = orgToday(await orgTz(orgId));   // ORG_TZ_SEAM_OK: an event has passed on the org's own day
      return res.json({ brand, cards: evs.map(e => eventCard(e, org, day)) });
    }
    const kinds = { giving: ["give"], membership: ["membership"], volunteers: ["volunteer"] }[want];
    if (!kinds) return res.json({ brand, cards: [] });
    const readers = typeof ctx.publicPagesReaders === "function" ? ctx.publicPagesReaders() : {};
    const [today, m, rows] = await Promise.all([orgTz(orgId).then(orgToday),   // ORG_TZ_SEAM_OK: whether a page has ended is the org's own day
      want === "membership" && readers.membership ? readers.membership(orgId).catch(() => null) : null,
      query(`SELECT gp.id, ${PICTURE_COLS("gp")} FROM giving_pages gp WHERE gp.org_id = ? AND gp.status <> 'archived' AND COALESCE(gp.page_kind,'give') = ANY(?::text[])
              ORDER BY gp.created_at DESC, gp.id LIMIT 500`, [orgId, kinds])]);
    // DONOR-4 item 5: View as a donor on a page that isn't live opens its Preview, never "Not live yet".
    const cards = rows.map(r => { const st = stateOf(r, org, { today, levels: m ? m.forSale : null });
      return { id: r.id, kind: kindOf(r), title: r.title, ...st, picture: pictureOf(r), edit: `/portal-editor?page=${encodeURIComponent(r.id)}`,
        view: st.status === "live" || st.status === "ended" ? pathOf(r, slug) : `/portal-editor?page=${encodeURIComponent(r.id)}&preview=1` }; });
    if (want === "membership" && m && m.levels > 0 && !cards.some(c => c.status !== "draft")) {
      // Her levels' own page is what a supporter gets today; a page she is building (a draft) is what Edit page opens.
      const cover = obj(p.membership_cover), pic = cover.url ? cover : (await SPH.pickStartPhotos(orgId, orgId, 1, { base: `${req.protocol}://${req.get("host")}` }))[0] || null;
      cards.unshift({ ...levelsPage(m, org, slug), picture: { look: "classic", headline: "Become a member", lede: `Choose the level that fits you, and you're part of ${brand.name || "our work"}.`, cta: "Join", photo: pic },
        edit: cards[0] ? cards[0].edit : null });
    }
    // The org's own donation form (/give/<org>) is a page too, with no row of its own. It draws the org's mark where a page's photo goes.
    if (want === "giving") cards.unshift({ id: "org_form", kind: "giving", title: "Your donation form", ...(orgTakesGifts(org) ? { status: "live", statusWords: STATUS_WORDS.live, why: null } : { status: "waiting", statusWords: STATUS_WORDS.waiting, why: WHY.stripe }),
      picture: { look: "classic", headline: `Give to ${brand.name || "us"}`, lede: "", cta: "Give now", photo: null }, edit: "/portal-editor?form=org", view: `/give/${encodeURIComponent(slug)}` });
    res.json({ brand, cards });
  }));
}

module.exports = { routers, mount, stateForEditor, stateOf, eventCard, pathOf, pictureOf, levelsPage, kindOf, PICTURE_COLS, STATUS_WORDS };
