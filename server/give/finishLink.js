// server/give/finishLink.js · FIX-289. WHERE "FINISH YOUR GIFT" GOES.
//
// The link in the note to somebody whose gift didn't go through is worked out each time it is read, never taken from what
// was saved: a page's address changes, a page is archived, and a record written from Stripe's message had no address, so
// its note opened the site's front page. In order:
//   · the giving page they started on, at its address today, while it is live (and a friend's page on it, while that is);
//   · else the organization's own form, /give/<organization>. A gift started from an event too: an event's page sells tickets
//     and its Give button opens this form (server/events/lookEventPage.js); it has no gift form of its own.
// Only this organization's own pages are ever looked at. An organization with no address has no link (null).
"use strict";
const { query } = require("../db/query");
const { orgRow } = require("../core/orgRow");
const { offeredFunds } = require("../shared/publicFacts");
const { storedCents, storedCentsOr0 } = require("../money/cents");
// What is Programs' to answer, handed over in server/boot/signalReaders.js: eventOf (server/events/startedOn.js),
// and giveKind, the SQL that tells a giving page from a volunteer page in the same table.
let handed = null;
const wire = r => { handed = r; };
const rows = () => { if (!handed) require("../boot/signalReaders"); return handed; };
const at = (...parts) => "/" + parts.map(p => encodeURIComponent(p)).join("/");

async function pagePath(orgId, orgSlug, pageId, friend) {
  const [pg] = await query(`SELECT id, slug FROM giving_pages WHERE id=? AND org_id=? AND status='active' AND ${rows().giveKind()}`, [pageId, orgId]);
  if (!pg) return null;
  const [f] = friend ? await query("SELECT slug FROM peer_fundraisers WHERE giving_page_id=? AND org_id=? AND slug=? AND status='active'", [pg.id, orgId, friend]) : [];
  return f ? at("give", orgSlug, pg.slug, f.slug) : at("give", orgSlug, pg.slug);
}
const decoded = s => { try { return decodeURIComponent(s); } catch { return s; } };

// `r`: a gift_starts row, or anything with its giving_page_id and form_path.
async function finishPath(orgId, r) {
  const { org } = await orgRow(query, orgId);
  if (!org.org_slug) return null;
  const friend = String(r.form_path || "").split("/").map(decoded)[4];   // /give/<org>/<page>/<friend>
  return r.giving_page_id && await pagePath(orgId, org.org_slug, r.giving_page_id, friend) || at("give", org.org_slug);
}

// Part 2: and it opens at the gift they were making (shared/giftPicks.js). A record from before that was saved may hold the
// card fee in its amount, so it says how often and nothing more. A fund is named only while donors are offered it.
async function finishLink(orgId, r) {
  const path = await finishPath(orgId, r);
  if (!path) return null;
  const { picksQuery } = await import("../../shared/giftPicks.js");
  const picked = await require("../core/keptFund").keptFund(query, orgId, r.picked_fund_id || null);   // FIX-170: a fund merged away is the one it was merged into
  const funds = picked ? await offeredFunds(orgId) : [];
  return path + picksQuery({ cents: storedCents(r.picked_amount), frequency: r.frequency,
    fundId: funds.some(f => f.id === picked) ? picked : null });
}

// ...and the same three picks, read off a payment page's marks, for a record written from Stripe's message. `cents`: what
// Stripe was asked for.
function pickedOn(md = {}, cents = null) {
  const before = md.cover_fees === "true" ? storedCentsOr0(md.base_amount_cents) / 100 || null : cents;   // the form writes it in cents
  return [before == null ? null : before / 100, md.fund_id || null, md.cover_fees === "true"];
}

// The form a payment page belongs to, by the marks on it (server/give/checkout.js metadata): its name and its address, saved
// with a record written from Stripe's message as the form itself saves them.
async function formOf(orgId, md = {}) {
  if (md.giving_page_id) {
    const [pg] = await query("SELECT title FROM giving_pages WHERE id=? AND org_id=?", [md.giving_page_id, orgId]);
    const [f] = md.peer_fundraiser_id ? await query("SELECT slug FROM peer_fundraisers WHERE id=? AND org_id=?", [md.peer_fundraiser_id, orgId]) : [];
    return { name: (pg && pg.title) || "Giving page", path: await finishPath(orgId, { giving_page_id: md.giving_page_id, form_path: f ? at("give", "org", "page", f.slug) : null }) };
  }
  const ev = md.event_gift_id ? await rows().eventOf(orgId, md.event_gift_id) : null;
  if (ev) return { name: ev.name || "Event page", path: ev.public_slug ? at("e", ev.public_slug) : null };
  return { name: "Giving page", path: await finishPath(orgId, {}) };
}

module.exports = { wire, finishPath, finishLink, pickedOn, formOf };
