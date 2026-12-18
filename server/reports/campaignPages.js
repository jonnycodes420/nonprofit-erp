// server/reports/campaignPages.js · DONOR-2 item 5 (F9). EACH CAMPAIGN SHOWS ITS OWN PAGE, AND FUNDRAISING OPENS ON A DECISION.
//
// The Fundraising overview already reads every giving page of the org in one
// query (server/reports/fundraising.js). This module, handed those rows, puts
// each campaign's page on its card: the campaign's own page (`is_campaign_page`)
// when it has one, else its newest page, with Live or Draft from the one rule
// for "live" (server/give/pageLive.js isLivePage, handed in), the thumbnail
// (never a stock photo), the editor and the public link. One read, no query per card.
//
// The decision (WHY-1): of the campaigns running today with a goal, the one
// with the most dollars still to raise whose page can't take a gift (a draft,
// or no page at all) is named first, with its raised and goal as figures that
// open their rows; the step is to publish (or make) its page. When every
// running campaign's page is live, the one furthest from its goal is named and
// the step is to share its link. With no campaign running, the step is to start one.
//
// Pure apart from the rows it is handed: no SQL, no import of another product.
"use strict";

// A page's thumbnail: its own cover, never one of Steward's stock photos.
function thumbOf(r) {
  const meta = r.image_meta && typeof r.image_meta === "object" ? r.image_meta : {};
  return r.image_url && meta.stock !== true ? { url: r.image_url, fx: meta.fx ?? 0.5, fy: meta.fy ?? 0.5 } : null;
}

// rows: giving_pages rows with id, title, slug, status, campaign_id, is_campaign_page, image_url, image_meta, look, published_at.
// Newest first, as the overview reads them.
function pagesByCampaign(rows, { isLive, orgSlug, site }) {
  const out = {};
  for (const r of rows || []) {
    if (!r.campaign_id) continue;
    const had = out[r.campaign_id];
    // The campaign's own page wins; otherwise the newest (the rows are newest first).
    if (had && !(r.is_campaign_page === true && !had.isCampaignPage)) continue;
    const live = !!isLive(r);
    const path = `/give/${encodeURIComponent(orgSlug || "")}/${encodeURIComponent(r.slug || "")}`;
    out[r.campaign_id] = {
      id: r.id, title: r.title, isCampaignPage: r.is_campaign_page === true,
      // Three states, as the giving-pages list draws them: live (takes a gift now), a draft, or published and
      // waiting on payments (pageLive.js NOT_LIVE_SENTENCE). A published page is never called a draft.
      status: live ? "live" : r.status === "active" ? "waiting" : r.status === "draft" ? "draft" : "archived",
      statusWords: live ? "Live page" : r.status === "active" ? "Published, can't take a gift yet" : r.status === "draft" ? "Draft page" : "Archived page",
      look: r.look || "classic", thumb: thumbOf(r),
      edit: `/portal-editor?page=${encodeURIComponent(r.id)}&back=${encodeURIComponent("/app/fundraising")}`,
      preview: path, link: live && site ? site + path : null,
    };
  }
  return out;
}

// The same sentences the campaign card's figures carry (client/src/components/CampaignsList.jsx SENT).
const SENT = {
  raised: "Every gift given to this goal, at the full amount the donor paid, and every grant awarded toward it. Soft and matching credits are not counted.",
  goal: "The target set on this goal's record.",
};
const usd = n => "$" + Math.round(Number(n) || 0).toLocaleString("en-US");
const nm = s => `"${String(s || "").trim().replace(/[.!?]+$/, "")}"`;

// goals: the portfolio's goals (with page attached); returns { parts, step } or null.
function decision(goals, { takesGifts }) {
  const running = (goals || []).filter(g => g.isTopLevel && g.lifecycle === "active" && g.goalAmount > 0);
  const parts = [];
  const say = text => parts.push({ text });
  const fig = (g, which, measure) => parts.push({ figure: {
    label: which === "raised" ? `Raised · ${g.name}` : `Goal · ${g.name}`, measure, value: which === "raised" ? g.raised : g.goalAmount,
    source: (g.sources || {})[which] || null, sentence: SENT[which] } });
  const left = g => Math.max(0, (g.goalAmount || 0) - (g.raised || 0));
  if (!running.length) {
    const any = (goals || []).some(g => g.isTopLevel);
    say(any ? "No campaign with a goal is running today. Start the next one, and its giving page shows on its card here."
      : "You have no campaign yet. Start one with a goal and a deadline, and its giving page shows on its card here.");
    return { parts, text: parts.map(p => p.text || "").join(""), step: { kind: "new", label: "New campaign" } };
  }
  const byLeft = running.slice().sort((a, b) => left(b) - left(a) || String(a.name).localeCompare(String(b.name)));
  const waiting = byLeft.find(g => !g.page || g.page.status !== "live");
  if (waiting) {
    say(`${nm(waiting.name)} has raised `); fig(waiting, "raised", "money"); say(" of its "); fig(waiting, "goal", "money");
    say(` goal, ${usd(left(waiting))} to go, `);
    if (!waiting.page) {
      say("and it has no giving page. Start its page so people can give to it.");
      return { parts, step: { kind: "start", label: "Start its page", campaignId: waiting.id, title: waiting.name } };
    }
    if (!takesGifts) {
      say("and its page can't take a gift until payments are connected in Settings.");
      return { parts, step: { kind: "connect", label: "Connect payments" } };
    }
    say(waiting.page.status === "archived" ? "and its page is archived. Open it, then publish it again."
      : "and its page is still a draft. Open it, send yourself a test, then publish it.");
    return { parts, step: { kind: "edit", label: "Edit page", href: waiting.page.edit } };
  }
  const top = byLeft[0];
  say(`${nm(top.name)} has raised `); fig(top, "raised", "money"); say(" of its "); fig(top, "goal", "money");
  say(left(top) > 0 ? `, ${usd(left(top))} to go, and its page is live. Share its link where your people already are.`
    : " and its page is live. Thank the people who got it there.");
  return { parts, step: left(top) > 0 ? { kind: "copy", label: "Copy its link", link: top.page.link } : { kind: "open", label: "Open the campaign", campaignId: top.id } };
}

function attach(goals, pages, opts) {
  const map = pagesByCampaign(pages, opts);
  const withPages = (goals || []).map(g => ({ ...g, page: map[g.id] || null }));
  return { goals: withPages, pagesDecision: decision(withPages, opts) };
}

module.exports = { pagesByCampaign, decision, attach, thumbOf };
