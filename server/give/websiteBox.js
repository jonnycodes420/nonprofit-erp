// server/give/websiteBox.js · FIX-322 item 2. "PUT THIS PAGE ON YOUR WEBSITE", FOR EVERY PAGE THAT CAN GO THERE.
//
//   GET /public-pages/website/:id   (routed in publicPages.js; id = a page's id, "org_form" or "membership-levels")
//     { kind, line, iframe, previewUrl, pageUrl, takesPayment, notOpen }
//
//   line        what to paste: one script tag where embed.js has a mode for the page, else null and `iframe` is it
//   iframe      the same page for a website that refuses script tags. It can't size itself, so it carries a height
//   pageUrl     the page's own address, for its QR code
//   notOpen     the sentence for a page that isn't open, quoting what a visitor to her website reads until it is; else null
//
// The host is publicAppUrl()'s, so staging hands out staging's line and a new domain is carried by itself. Every
// address here is public, so anybody signed in to the organization can copy it. Reads only.
"use strict";
const { publicAppUrl } = require("../shared/publicUrl");
const { orgTakesGifts, orgLinked } = require("./takesGifts");
const EXP = require("./examplePage");
const PL = require("./pageLive");
const SR = require("./stripeRefusal");
const PC = require("./pageCards");
const PF = require("../shared/publicFacts");

const until = (said, what = "it is") => `This page isn't open yet, so your website will show "${said.replace(/\.$/, "")}" until ${what}.`;
const DEMO = "This is a demonstration organization, so your website will show the form and it will take no gifts.";
const frame = (src, title, height) => `<iframe src="${src}" width="100%" height="${height}" style="border:0;color-scheme:light" title="${title}" loading="lazy"></iframe>`;

// What a form framed on somebody's website says when its organization can't take a gift: the same words its own page
// uses (server/org/publicPages.js). null when it can. A demo's form is drawn whole, as its page is.
async function embedNotOpen(query, orgId, org) {
  if (orgTakesGifts(org) || await EXP.isDemo(query, orgId)) return null;
  return `${orgLinked(org) ? SR.HEADING : EXP.NOT_PUBLISHED}.`;
}

const notOpenGift = async (query, orgId, org) => { const said = await embedNotOpen(query, orgId, org); return said ? until(said) : orgTakesGifts(org) ? null : DEMO; };

// membershipSite: the levels' own line and whether anybody can join, from the Memberships product (memberships/publicPageRows.js).
async function websiteOf({ query, membershipSite }, orgId, id) {
  const org = await PF.orgPayState(orgId);
  if (!org || !org.org_slug) return null;
  const base = publicAppUrl(), slug = encodeURIComponent(org.org_slug);
  if (id === "org_form") {
    const url = `${base}/give/${slug}`;
    return { id, kind: "giving", line: null, iframe: frame(url, "Donation form", 900), previewUrl: url, pageUrl: url, takesPayment: true, notOpen: await notOpenGift(query, orgId, org) };
  }
  let page = null;
  if (id !== "membership-levels") {
    [page] = await query("SELECT id, slug, title, status, page_kind, p2p_enabled, published_at FROM giving_pages WHERE id = ? AND org_id = ? AND status <> 'archived'", [id, orgId]);
    if (!page) return null;
  }
  const own = page ? base + PC.pathOf(page, org.org_slug) : `${base}/give/${slug}?memberships`;
  if (!page || page.page_kind === "membership") {
    // The levels themselves, whichever page of hers they are read from: they go on her website open or not by what is for sale.
    const m = await membershipSite(orgId, org), src = `${base}/embed/memberships/${slug}`;
    const live = page && page.status === "active" && page.published_at;
    return { id, kind: "membership", line: m.line, iframe: frame(src, "Membership levels", 1100), previewUrl: src, pageUrl: page && !live ? `${base}/give/${slug}?memberships` : own,
      takesPayment: true, notOpen: m.open ? null : "This page isn't open yet, so your website will say joining isn't open until it is." };
  }
  if (page.page_kind === "volunteer") {
    const live = page.status === "active" && page.published_at;
    return { id, kind: "volunteers", line: null, iframe: frame(`${own}?embed=1`, "Volunteer sign-up", 1100), previewUrl: `${own}?embed=1`, pageUrl: own, takesPayment: false,
      notOpen: live ? null : until("This page is not here", "you publish it") };
  }
  const src = `${base}/embed/${encodeURIComponent(page.id)}`;
  return { id, kind: "giving", line: `<script src="${base}/embed.js" data-form="${page.id}"></script>`, iframe: frame(src, "Donation form", 720), previewUrl: src, pageUrl: own,
    takesPayment: true, notOpen: page.status !== "active" ? until(PL.DRAFT_PUBLIC_SENTENCE, "you publish it") : await notOpenGift(query, orgId, org) };
}

module.exports = { websiteOf, embedNotOpen };
