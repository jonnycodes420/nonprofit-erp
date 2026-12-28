// server/atlas/campaignCount.js · ATLAS-25 item 2. HOW MANY CAMPAIGNS ARE ACTIVE, AND WHICH RAISED THE MOST, ARE THE
// CAMPAIGNS PAGE'S.
//
// Fleet (14 to 15 Dec), reproduced on staging (eec44b01, the walker): "How many active campaigns do we have?" said
// "3 campaigns match (status is active)" while Fundraising shows "Active goals · 9": the query layer read the stored
// status, which a draft keeps after its dates begin; the page reads the dates (lifecycle). "What are our top 3
// campaigns by amount raised?" was refused, though every card on the page says what its campaign raised.
//
// Both are GET /fundraising/goals, the read Fundraising draws its cards and its "Active goals" from, as the person
// asking: the count is its roll-up's activeGoalCount, the ranking its cards' own Raised. A goal inside a bigger one is
// in that one's card, so it is not ranked or counted again, as on the page.
"use strict";
const norm = t => String(t || "").toLowerCase().replace(/[’‘`]/g, "'").replace(/[?!.]+\s*$/, "").replace(/\s+/g, " ").trim();
const LEAD = "(?:(?:and|so|ok|okay)[, ]+)?";
const THING = "(?:fundraising )?(?:campaigns?|campaign goals|fundraising goals)";
const STATE = "(active|running|live|current|ongoing|open|in progress|upcoming|ended|finished|past)";
const NOW = "(?: right now| now| today| currently| at the moment)?";
const HAVE = "(?: (?:do we have|are there|have we got|do we have going|are we running))?";
const ACTIVE = /^(?:active|running|live|current|ongoing|open|in progress)$/;
const COUNT = [
  new RegExp(`^${LEAD}(?:how many|number of|count|count of|what(?:'s| is) the number of)\\s+(?:of our |of the |our |the )?${STATE} ${THING}${HAVE}${NOW}$`),
  new RegExp(`^${LEAD}(?:how many|which|what|list(?: the)?|show(?: me)?(?: the)?)\\s+(?:of our |of the |our |the )?${THING} (?:are|is|have|has|do we have) (?:currently |still |now )?${STATE}${NOW}$`),
  new RegExp(`^${LEAD}(?:which|what|list|show(?: me)?|what are)?\\s*(?:all )?(?:our |the )?${STATE} ${THING}${HAVE}${NOW}$`),
];
const ALL = new RegExp(`^${LEAD}(?:how many|number of|count|count of)\\s+(?:of our |our |the )?${THING}${HAVE}(?: in total| on file)?$`);
const NUMW = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const K = "(\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)";
const BEST = "(?:top|biggest|largest|best|most successful|highest[- ](?:raising|grossing|earning)|leading)";
const BY = "(?:\\s*,?\\s*(?:(?:ranked |sorted |ordered )?by (?:the )?(?:amount|money|dollars|total|funds)?\\s*(?:raised|amount|money|dollars|total)?|in (?:dollars|money) raised|so far|of all time|all time|to date|ever|overall))*";
const RANK = [
  new RegExp(`^${LEAD}(?:what(?:'s| is| are| were)|which(?: are| is)?|list|show(?: me)?|name|give me|rank|tell me)?\\s*(?:our |the |my )?(?:${BEST}(?: ${K})?|${K} ${BEST}) ${THING}${BY}$`),
  new RegExp(`^${LEAD}(?:rank|list|sort|show(?: me)?) (?:all )?(?:our |the )?${THING} by (?:amount |money |total |dollars )?(?:raised|amount|money)(?:,? (?:the )?top ${K})?$`),
  new RegExp(`^${LEAD}(?:which|what) (?:campaign|campaigns) (?:has |have |had )?(?:raised|brought in|made) (?:the )?most(?: money)?(?: so far)?$`),
];

function read(text) {
  const t = norm(text), words = String(text || "").trim();
  if (!t || t.length > 120) return null;
  for (const [i, re] of RANK.entries()) {
    const m = re.exec(t);
    if (!m) continue;
    const k = m[1] || m[2];
    const one = i === 2 ? /\bcampaign\b/.test(t) : !k && /\bcampaign\b/.test(t) && !/\bcampaigns\b/.test(t);
    const n = k ? NUMW[k] || Number(k) : one ? 1 : 5;
    return n >= 1 ? { kind: "campaign_rank", top: n, words } : null;
  }
  for (const re of COUNT) {
    const m = re.exec(t);
    if (m) return { kind: "campaign_count", which: ACTIVE.test(m[1]) ? "active" : m[1] === "upcoming" ? "upcoming" : "ended", words };
  }
  return ALL.test(t) ? { kind: "campaign_count", which: "all", words } : null;
}

const LINK = { tab: "fundraising", section: "campaigns" };
const CANT = { line: "I couldn't read the Campaigns page just now, so I won't guess. Fundraising → Campaigns has every campaign with a goal.", link: LINK };
const centsOf = v => require("../money/cents").storedCentsOr0(v);
const many = (n, one, two) => `${n.toLocaleString("en-US")} ${n === 1 ? one : two}`;

async function run(st, { get, query, orgId }) {
  const r = await get("/fundraising/goals");
  const goals = r && r.status < 300 && r.body && Array.isArray(r.body.goals) ? r.body.goals : null;
  if (!goals) return CANT;
  const usd = c => require("../money/cents").formatCentsPlain(Math.round(c));
  const top = goals.filter(g => g.isTopLevel);   // the page's cards
  const active = Number((r.body.rollup || {}).activeGoalCount) || 0;
  // A campaign with no goal has no card there; it is named, never counted in silence.
  const none = (await query(`SELECT name FROM campaigns WHERE org_id = ? AND retired_at IS NULL AND COALESCE(goal_amount, 0) <= 0 AND COALESCE(name, '') <> '' AND sent_at IS NULL AND COALESCE(subject, '') = '' ORDER BY name`, [orgId]).catch(() => [])).map(x => x.name);
  const noGoal = none.length ? ` ${none.length === 1 ? `${none[0]} has no goal set, so it has no card there and isn't counted.` : `${none.length} more have no goal set, so they have no card there and aren't counted: ${none.slice(0, 3).join(", ")}${none.length > 3 ? " and others" : ""}.`}` : "";
  if (st.kind === "campaign_rank") {
    if (!top.length) return { line: `No campaign has a goal yet, so there are no cards to rank.${noGoal}`, link: LINK };
    const ranked = top.map(g => ({ id: g.id, name: g.name, cents: centsOf(g.rolledRaised), source: (g.sources || {}).raised })).sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name));
    const raised = ranked.filter(x => x.cents > 0), shown = raised.slice(0, Math.min(st.top, 10));
    if (!shown.length) return { line: `None of your ${many(top.length, "campaign", "campaigns")} has raised anything yet, by the Raised on each card in Fundraising → Campaigns.${noGoal}`, link: LINK };
    const head = st.top === 1 ? `${shown[0].name} has raised the most: ${usd(shown[0].cents)}` : `Your top ${shown.length === 1 ? "campaign" : `${shown.length} campaigns`} by amount raised: ${shown.map((x, i) => `${i + 1}. ${x.name} (${usd(x.cents)})`).join(", ")}`;
    const few = shown.length < st.top && raised.length < st.top ? ` ${raised.length === 1 ? "Only one campaign has" : `Only ${raised.length} campaigns have`} raised anything so far.` : "";
    return { line: `${head}.${few} Counted: the Raised on each card in Fundraising → Campaigns (its gifts over its own dates, refunds taken off, and any awarded grants); a goal inside a bigger one counts in that one.${noGoal}`, link: LINK,
      answer: { type: "figure", topic: "campaigns", parts: shown.map(x => ({ label: x.name, cents: x.cents, ...(x.source ? { source: x.source } : {}) })), sources: shown[0].source ? { raised: shown[0].source } : {} } };
  }
  const list = st.which === "all" ? top : top.filter(g => g.lifecycle === st.which);
  const n = st.which === "active" ? active : list.length;
  const named = list.slice(0, 5).map(g => g.name).join(", ") + (n > 5 ? `, and ${n - 5} more` : "");
  const said = { active: n ? `${many(n, "campaign is", "campaigns are")} active today: ${named}` : "No campaign is active today",
    upcoming: n ? `${many(n, "campaign hasn't", "campaigns haven't")} started yet: ${named}` : "No campaign is waiting to start",
    ended: n ? `${many(n, "campaign has", "campaigns have")} ended: ${named}` : "No campaign has ended",
    all: n ? `You have ${many(n, "campaign", "campaigns")} with a goal, ${active.toLocaleString("en-US")} of them active today: ${named}` : "You have no campaign with a goal yet" }[st.which];
  const page = { active: `Fundraising's Active goals, ${n}`, upcoming: "the cards marked Upcoming in Fundraising → Campaigns", ended: "the cards marked Ended in Fundraising → Campaigns", all: `All campaigns with a goal, ${n}, in Fundraising → Campaigns` }[st.which];
  const label = { active: "Active campaigns", upcoming: "Upcoming campaigns", ended: "Ended campaigns", all: "Campaigns with a goal" }[st.which];
  return { line: `${said}. Same as ${page}. Counted: a campaign with a goal, by its start and end dates (active means today is between them and it isn't retired), not by a draft or sent status; a goal inside a bigger one counts once, in that one.${noGoal}`, link: LINK,
    answer: { type: "figure", topic: "campaign_count", parts: [{ label, count: n }] } };
}

module.exports = { read, run };
