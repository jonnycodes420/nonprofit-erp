// shared/numbers/pageProgress.js · FIX-70 item 6. A GIVING PAGE'S GOAL, RAISED AND GIVERS, COMPUTED ONCE.
//
// The editor's goal was blank, the list said "$175, 7 gifts", the public page said "$22,500 of $150,000" and the line
// under the form said "10 neighbors have given": the list summed the page's own gifts, the page its campaign's, and each
// wrote its own SQL. Now the editor, the Fundraising list, the settings list, the public page, its looks and the Templates
// thumbnails all read progressFor's answer for the page, and print its words.
//
// The one rule: a page linked to a campaign shows the CAMPAIGN (its goal, every gift that counts toward it, its awarded
// grants unless "Leave grants off the public bar" is on, and its givers). Any other page shows ITSELF (its own goal and
// the gifts given through it). Every gift passes the one counts rule (countsInTotals.js). A page with no goal, or with its
// goal switched off, has no bar. What came through one linked page is the card's separate line (pageCard.js), named as that.
//
// Two statements however many pages are asked for, each over an index (gifts by page, campaigns by id).
"use strict";
const { COUNTS_ALONE } = require("./countsInTotals");
const { GIFT } = require("./money");
const { KEPT_AMOUNT, GIVEN } = require("./refunds");
const money = require("../../server/money/cents");

// SQL: gift row `g` came through page `page` (an id column or ?) and counts.
const PAGE_GIFT_MATCH = (g = "g", page = "?") => `(${g}.giving_page_id = ${page} AND ${GIVEN(g)} AND ${COUNTS_ALONE(g)})`;
// SQL: what page row `gp` raised itself, for a read that orders pages by it.
const PAGE_RAISED = (gp = "gp") => `COALESCE((SELECT SUM(${KEPT_AMOUNT("pg")}) FROM gifts pg WHERE ${PAGE_GIFT_MATCH("pg", `${gp}.id`)}), 0)`;
// SQL over matched gift rows `g`: the people who gave (each once) and the gifts. A refund in full takes its giver off.
const GIVERS = (g = "g") => `COUNT(DISTINCT ${g}.donor_id) FILTER (WHERE ${GIFT(g)})::int`;
const RAISED = (g = "g") => `COALESCE(SUM(${KEPT_AMOUNT(g)}), 0)`;
const GIFTS = (g = "g") => `COUNT(${g}.id) FILTER (WHERE ${GIFT(g)})::int`;

const dollars = v => money.storedCentsOr0(v) / 100;

// Some pages' own gifts: Map id -> { raised, givers, gifts }.
async function ownGifts(query, orgId, ids) {
  const want = [...new Set((ids || []).filter(Boolean).map(String))];
  if (!want.length) return new Map();
  const rows = await query(
    `SELECT g.giving_page_id AS id, SUM(${KEPT_AMOUNT("g")}) AS raised, ${GIVERS("g")} AS givers, ${GIFTS("g")} AS gifts
       FROM gifts g WHERE g.org_id = ? AND g.giving_page_id = ANY(?::text[]) AND ${GIVEN("g")} AND ${COUNTS_ALONE("g")} GROUP BY 1`, [orgId, want]);
  return new Map(rows.map(r => [String(r.id), { raised: dollars(r.raised), givers: Number(r.givers) || 0, gifts: Number(r.gifts) || 0 }]));
}

const peopleWord = n => `${n.toLocaleString("en-US")} ${n === 1 ? "person has" : "people have"} given`;
// Some campaigns' public bars (server/numbers/screenTotals.js, which counts campaigns): required when asked, it reads this file's GIVERS.
const campaignBars = (query, orgId, ids) => require("../../server/numbers/screenTotals").campaignBars(query, orgId, ids);
const usd = v => money.formatCentsPlain(money.storedCentsOr0(v));

// What the staff screens print, in one sentence: the same goal, raised and givers the public page shows.
const progressWords = p => `${moneyWords(p)} ${peopleWord(p.givers)}.`;
// The same without its givers, for a card that opens them as a figure beside it.
function moneyWords(p) {
  const of = p.goal > 0 ? `${usd(p.raised)} of ${usd(p.goal)}` : `${usd(p.raised)} raised, with no goal set`;
  const what = p.basis === "campaign" ? `the ${String(p.campaignName || "").trim()} campaign`.replace(/ campaign campaign$/i, " campaign") : "this page";
  return `The public page counts ${what}: ${of}.`;
}

// pages: rows of giving_pages (or a draft laid over one): { id, campaign_id, goal_amount, show_goal }.
// Map page id -> { basis, campaignId, campaignName, campaignEndDate, goal, raised, givers, gifts, showBar, pct, words, moneyWords,
//                  own: { raised, givers, gifts }, raisedSource, giversSource }. Money is dollars, to the cent.
async function progressFor(query, orgId, pages) {
  const list = (pages || []).filter(p => p && p.id);
  const [bars, own] = await Promise.all([campaignBars(query, orgId, list.map(p => p.campaign_id)), ownGifts(query, orgId, list.map(p => p.id))]);
  return new Map(list.map(p => [String(p.id), one(p, p.campaign_id ? bars.get(String(p.campaign_id)) : null, own.get(String(p.id)))]));
}

function one(page, bar, ownRow) {
  const own = ownRow || { raised: 0, givers: 0, gifts: 0 };
  const from = bar || { ...own, goal: page.goal_amount == null ? 0 : dollars(page.goal_amount) };
  const goal = from.goal > 0 ? from.goal : null;
  const out = {
    basis: bar ? "campaign" : "page", campaignId: bar ? String(page.campaign_id) : null, campaignName: bar ? bar.name : null, campaignEndDate: bar ? bar.endDate : null,
    goal, raised: from.raised, givers: from.givers, gifts: from.gifts, own,
    showBar: goal != null && page.show_goal !== false,
    pct: goal != null ? Math.min(100, Math.max(0, Math.round((from.raised / goal) * 1000) / 10)) : null,
    raisedSource: bar ? { key: "goal-raised", params: { campaign: String(page.campaign_id), ...(bar.noGrants ? { noGrants: true } : {}) } } : page.id ? { key: "page-raised", params: { gpage: page.id } } : null,
    giversSource: bar ? { key: "campaign-donors", params: { campaign: String(page.campaign_id) } } : page.id ? { key: "page-givers", params: { gpage: page.id } } : null,
  };
  out.words = progressWords(out); out.moneyWords = moneyWords(out);
  return out;
}

// One page's answer, for a payload. A page not saved yet (no id) has raised nothing.
async function pageProgress(query, orgId, page) {
  if (!page.id) return one(page, page.campaign_id ? (await campaignBars(query, orgId, [page.campaign_id])).get(String(page.campaign_id)) : null, null);
  return (await progressFor(query, orgId, [page])).get(String(page.id));
}

module.exports = { progressFor, pageProgress, progressWords, PAGE_GIFT_MATCH, PAGE_RAISED, RAISED, GIVERS, GIFTS };
