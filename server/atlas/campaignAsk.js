// server/atlas/campaignAsk.js · ATLAS-11 item 1. ATLAS NEVER DENIES SOMETHING HOME SHOWS.
//
// Jarvis (25 Nov): "Asked how the Annual Fund is doing, Atlas said no Annual
// Fund exists, while Home shows it at $1.7M." The question went to Ask, whose
// reader (shared/askCatalog.js) finds a campaign only when its WHOLE name is in
// the question: "annual fund" is not "annual fund 2026", so the words were left
// over and said back as "There's no fund, appeal or event called …".
//
// Here, before any model or Ask:
//   read      her words name a campaign, appeal or fund: "how is the Annual Fund
//             doing", "how's Year-end going", "progress on the Harbor Run",
//             "Annual Fund total". The name is matched against every campaign,
//             appeal and fund by its words: whole, a prefix ("Giving" for
//             GivingTuesday), or one letter off ("Anual"), and the year may be left out.
//   one       answers with Home's own card for that goal (server/reports/helpers.js
//             goalCard, the function /home/annual-goal draws): raised, the goal,
//             the share, pace and days left. A fund answers with its Funds card
//             (GET /finance/funds-detail: fundCard.js).
//   several   "Did you mean Annual Fund 2026 or Annual Fund 2025?", each a button.
//   none      the closest names she has, never "it doesn't exist", but only when
//             she plainly asked about a campaign or fund (a word like fund,
//             appeal or campaign): "how is Margaret doing" is about a person.
"use strict";

const STOP = new Set(["the", "our", "a", "an", "of", "for", "and", "my", "this", "that", "s"]);
// Words of kind: they may be said when the name lacks them ("the Harbor Run campaign").
const GENERIC = new Set(["campaign", "appeal", "drive", "event", "goal", "fund", "fundraiser", "effort"]);
// A thing she plainly called a campaign or a fund, so a miss is said with the closest names.
const KIND_SAID = /\b(?:fund|funds|campaign|appeal|drive|gala|run|5k|auction|giving ?tuesday|year[- ]end|annual|capital|goal)\b/;

// The shapes of "how is <it> doing". Each returns the words that name it.
const SHAPES = [
  /^how(?:'s| is| are| was)\s+(?:the |our )?(.+?)\s+(?:doing|going|coming along|tracking|looking|performing)$/,
  /^how (?:are|were) we doing (?:on|with|for) (?:the |our )?(.+)$/,
  /^(?:what(?:'s| is) )?(?:the )?(?:progress|status|update) (?:on|of|for|with) (?:the |our )?(.+)$/,
  /^where (?:are we|do we stand|are things) (?:on|with) (?:the |our )?(.+)$/,
  /^how (?:close|far) (?:are we )?(?:to|from|on|with) (?:the |our )?(.+?)(?:'s)?(?: goal)?$/,
  /^how much (?:have we|has|did we|did) (?:raised?|brought in|bring in) (?:for|in|toward|towards|on|to) (?:the |our )?(.+)$/,
  /^how much (?:has|did|is in) (?:the |our )?(.+?)(?: (?:raise|raised|bring in|brought in|got|have|hold|holding))?$/,
  /^(?:the |our )?(.+?)(?:'s)? (?:progress|status|total|totals|numbers|raised so far)$/,
  // ATLAS-12 item 3: what is left on a goal she names, and its pace.
  /^how much (?:is |'s )?(?:still )?(?:left|to go|remaining) (?:on|for|in|to reach|toward|towards) (?:the |our )?(.+?)(?:'s)?(?: goal)?$/,
  /^(?:are|is) we (?:on|ahead of|behind) (?:pace|track|schedule) (?:for|with|on|to (?:reach|hit|make)) (?:the |our )?(.+?)(?:'s)?(?: goal)?$/,
];

function norm(s) {
  return String(s || "").toLowerCase().replace(/[’‘`]/g, "'").replace(/'s\b/g, "")
    .replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
}
const tokens = s => norm(s).split(" ").filter(w => w && !STOP.has(w));

// The words of a campaign question, or null.
function readCampaignAsk(text) {
  const t = norm(String(text || "").replace(/[?!.]+\s*$/, "").replace(/\b(how|what|where)['’]s\b/gi, "$1 is")).replace(/^(?:hey |ok |okay )?(?:atlas )?(?:can you tell me |tell me |please tell me )?/, "");
  if (!t || t.length > 120) return null;
  for (const re of SHAPES) {
    const m = t.match(re);
    if (m && m[1] && m[1].trim().length >= 2) return { words: m[1].trim(), kindSaid: KIND_SAID.test(m[1]) || KIND_SAID.test(t) };
  }
  return null;
}

function lev(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
// How well one word she said matches one word of the name.
function wordScore(q, n) {
  if (q === n) return 1;
  if (q.length >= 3 && n.startsWith(q)) return 0.9;
  if (n.length >= 3 && q.startsWith(n) && q.length - n.length <= 2) return 0.9;   // "runs" for "Run"
  if (/\d/.test(q) || /\d/.test(n)) return 0;   // a year is the year, never a near miss
  const L = lev(q, n);
  if (q.length >= 4 && L <= 1) return 0.75;
  if (q.length >= 8 && L <= 2) return 0.6;
  return 0;
}
// Her words against one name: { score, exact } or null when a word she said isn't in it.
function nameScore(words, name) {
  const q = tokens(words), n = tokens(name);
  if (!q.length || !n.length) return null;
  if (norm(words) === norm(name)) return { score: 100, exact: true };
  // "givingtuesday" for "Giving Tuesday", "year end" for "Year-end".
  const qj = q.join(""), nj = n.join("");
  if (qj.length >= 4 && nj.includes(qj)) return { score: q.length + 0.5, exact: false };
  let score = 0, matched = 0;
  for (const w of q) {
    const best = Math.max(0, ...n.map(x => wordScore(w, x)));
    if (best > 0) { score += best; matched++; }
    else if (!GENERIC.has(w)) return null;
  }
  return matched ? { score, exact: false } : null;
}

// Every campaign, appeal and fund matched; the best group, best first.
function matchNamed(words, items) {
  const hits = [];
  for (const it of items || []) { const s = nameScore(words, it.name); if (s) hits.push({ ...it, ...s }); }
  if (!hits.length) return [];
  const exact = hits.filter(h => h.exact);
  if (exact.length) return exact;
  const top = Math.max(...hits.map(h => h.score));
  return hits.filter(h => top - h.score < 0.05)
    .sort((a, b) => (b.running ? 1 : 0) - (a.running ? 1 : 0) || String(b.start || "").localeCompare(String(a.start || "")) || a.name.localeCompare(b.name));
}

// The closest names she has (a letter-pair likeness), for a question that matched none.
function closest(words, items, n = 3) {
  const pairs = s => { const x = norm(s).replace(/ /g, ""); const out = new Set(); for (let i = 0; i < x.length - 1; i++) out.add(x.slice(i, i + 2)); return out; };
  const q = pairs(words);
  return (items || []).map(it => { const p = pairs(it.name); let both = 0; for (const x of q) if (p.has(x)) both++; return { it, like: (2 * both) / ((q.size + p.size) || 1) }; })
    .sort((a, b) => b.like - a.like || (b.it.running ? 1 : 0) - (a.it.running ? 1 : 0)).slice(0, n).map(x => x.it.name);
}

// Every campaign, appeal and fund on file, with whether it is running today.
async function namedThings(query, orgId) {
  const [camps, funds] = await Promise.all([
    query(`SELECT id, name, type, status, LEFT(start_date::text, 10) AS start, LEFT(end_date::text, 10) AS ends, goal_amount
             FROM campaigns WHERE org_id = ? AND retired_at IS NULL AND COALESCE(name, '') <> ''`, [orgId]),
    query(`SELECT id, name FROM fin_funds WHERE org_id = ? AND retired_at IS NULL AND COALESCE(name, '') <> ''`, [orgId]).catch(() => []),
  ]);
  return [
    ...camps.map(c => ({ kind: "campaign", id: c.id, name: c.name, type: c.type || "campaign", start: c.start, running: c.status === "active", hasGoal: Number(c.goal_amount) > 0 })),
    ...funds.map(f => ({ kind: "fund", id: f.id, name: f.name, type: "fund", running: true })),
  ];
}

const join = names => (names.length <= 1 ? names.join("") : names.length === 2 ? `${names[0]} or ${names[1]}` : `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`);
const dollars = c => require("../money/cents").formatCentsPlain(Math.round(Number(c) || 0));

// The step her words make, or null. Reads names only (no figures): figures come in run().
async function read(text, { query, orgId }) {
  // ATLAS-13 item 6: "what's left for X", "how much do we have left for X" … said as "how much is left for X" (goalWords.js).
  const GW = require("./goalWords"), left = GW.readLeft(text) || GW.readPercent(text);
  const asked = readCampaignAsk(left ? left.canonical : text);
  if (!asked) return null;
  const items = await namedThings(query, orgId);
  let hits = matchNamed(asked.words, items);
  // What is left is asked of a goal that is running: of several matches, the one Home counts as running.
  // ATLAS-13 second re-check (staging, bcdcd29): both Annual Funds were drafts, so a status test kept neither and
  // Atlas asked which. Running is Home's rule, read from the same portfolio /home/annual-goal draws: a top-level
  // goal whose dates hold today (lifecycle "active"), whatever its status.
  if (left && hits.length > 1) {
    const N = require("../numbers/screenTotals");
    const pf = N.screens.fundraisingPortfolio ? await N.screens.fundraisingPortfolio(orgId).catch(() => null) : null;
    const runningIds = new Set(((pf && pf.goals) || []).filter(g => g.isTopLevel && g.lifecycle === "active").map(g => g.id));
    const live = hits.filter(h => h.kind === "campaign" && runningIds.has(h.id));
    if (live.length === 1) hits = live;
  }
  // ATLAS-16 item 4: a goal question ("left on the year-end goal", "how close", "what percent") is about a goal, so
  // of several names ("Year-end 2026" with a $60,000 goal, the "Year-end appeal" email with none) the ones with a goal.
  if (hits.length > 1 && (left || /\b(?:goal|target|close|far|percent|pace|track)\b/.test(norm(text)))) {
    const goals = hits.filter(h => h.hasGoal);
    if (goals.length) hits = goals;
  }
  if (hits.length === 1) return [{ kind: "campaign_ask", id: hits[0].id, of: hits[0].kind, name: hits[0].name, words: text }];
  if (hits.length > 1) return [{ kind: "campaign_ask", choose: hits.slice(0, 4).map(h => ({ id: h.id, of: h.kind, name: h.name })), said: asked.words, words: text }];
  // ATLAS-29 item 5: a giving page by that name ("Winter Drive") is on file too, whether or not it has a goal.
  if (!hits.length) {
    const pages = await (require("../numbers/screenTotals").screens.givingPageNames || (async () => []))(orgId);
    // An archived page is still on Fundraising with its gifts, so asked for by its whole name it is answered, as archived.
    // A page that isn't archived comes first.
    const named = matchNamed(asked.words, pages.filter(p => p.status !== "archived").map(p => ({ ...p, running: p.status === "active" }))).filter(h => h.exact || left || asked.kindSaid);
    const on = named.length ? named : matchNamed(asked.words, pages.filter(p => p.status === "archived")).filter(h => h.exact);
    const one = on.length > 1 && on.filter(h => h.running).length === 1 ? on.filter(h => h.running) : on;
    if (one.length === 1) return [{ kind: "campaign_ask", id: one[0].id, of: "page", name: one[0].name, words: text }];
    if (one.length) return [{ kind: "campaign_ask", choose: one.slice(0, 4).map(h => ({ id: h.id, of: "page", name: h.name })), said: asked.words, words: text }];
  }
  // "the year-end goal" with no campaign of that name: Home's goal bar, said as such (rowsSteps home_figure).
  if (left && !hits.length && left.saidGoal) return [{ kind: "home_figure", which: "goal_left", said: asked.words, words: text }];
  if (!asked.kindSaid) return null;   // "how is Margaret doing": not a campaign, and not ours to answer
  return [{ kind: "campaign_ask", none: closest(asked.words, items), said: asked.words, words: text }];
}

// ATLAS-23 item 2 · A CAMPAIGN IS A CAMPAIGN. Jarvis (10 Dec): "'Brief me on the Annual Fund' treats the topic as a
// person and says not found though the Annual Fund 2026 campaign is real ($250)." A briefing's topic is matched against
// the org's campaigns, appeals and funds before anyone on file is looked up, by the same words "how is X doing" uses
// (matchNamed: whole, a prefix, the year left out). Of several (Annual Fund 2025 and 2026), the one whose dates hold
// today, the goal Home counts as running; still several, she is asked which. A person whose whole name is the topic
// stays a person unless a campaign has that exact name too. The brief is the campaign's card, and its donors.
async function readBrief(text, { query, orgId, all = [] }) {
  const BA = require("./briefAsk");
  const m = String(text || "").replace(/\s+/g, " ").trim().match(BA.LEAD);
  if (!m) return null;
  const said = m[1].replace(BA.EVENT, "").replace(BA.TAIL, "").replace(/^(?:the|our)\s+/i, "").trim();
  if (norm(said).length < 3) return null;
  const items = await namedThings(query, orgId);
  let hits = matchNamed(said, items);
  if (!hits.length) return null;
  if (!hits.some(h => h.exact) && BA.read(text, all)) return null;   // a person on file by these words
  if (hits.length > 1) {
    const today = require("../../shared/numbers/orgTime").orgToday(((await query(`SELECT timezone FROM orgs WHERE id = ?`, [orgId]))[0]) || {});
    const cs = await query(`SELECT id, LEFT(start_date::text, 10) AS s, LEFT(end_date::text, 10) AS e FROM campaigns WHERE org_id = ? AND id = ANY(?::text[])`, [orgId, hits.map(h => h.id)]);
    const holds = new Set(cs.filter(c => c.s && c.s <= today && (!c.e || c.e >= today)).map(c => c.id));
    const now = hits.filter(h => holds.has(h.id));
    if (now.length === 1) hits = now;
  }
  if (hits.length === 1) return [{ kind: "campaign_ask", id: hits[0].id, of: hits[0].kind, name: hits[0].name, brief: true, words: text }];
  return [{ kind: "campaign_ask", choose: hits.slice(0, 4).map(h => ({ id: h.id, of: h.kind, name: h.name })), said, words: text }];
}

// The people who gave to a campaign: the goal-raised figure's own rows (the gifts Fundraising opens), each person once.
async function campaignDonors(orgId, campaignId) {
  const rows = await require("../figures").allRows(orgId, { key: "goal-raised", params: { campaign: campaignId } }, {}).catch(() => null);
  if (!rows) return null;
  const ids = new Set(rows.filter(r => r && r.type !== "grant" && (r.donor_id || r.donorId)).map(r => r.donor_id || r.donorId));
  return ids.size;
}
const peopleWords = n => (n === 1 ? "1 donor has" : `${n.toLocaleString("en-US")} donors have`);

// Runs the step: { line, answer, link }.
async function run(st, { query, orgId, get }) {
  if (st.none) {
    const near = st.none;
    return { line: near.length
      ? `I don't see a campaign, appeal or fund called "${st.said}". The closest names I have are ${join(near)}. Ask about one of those.`
      : "There are no campaigns, appeals or funds in Steward yet. Fundraising is where you start one." };
  }
  if (st.choose) {
    return { line: `Did you mean ${join(st.choose.map(c => c.name))}?`,
      answer: { type: "choices", topic: "campaign", options: st.choose.map(c => ({ label: c.name, ask: `How is ${c.name} doing?` })) } };
  }
  if (st.of === "page") return pageAnswer(st, { orgId });
  if (st.of === "fund") {
    const r = await get("/finance/funds-detail");
    const f = r.status < 300 && r.body && (r.body.funds || []).find(x => x.id === st.id);
    if (!f) return { line: `I couldn't read ${st.name}'s card just now. Finance > Funds has it.` };
    return { line: `${f.name} has received ${dollars(f.received.cents)} in ${f.received.count.toLocaleString("en-US")} ${f.received.count === 1 ? "gift" : "gifts"} this fiscal year, and its balance is ${dollars(f.balanceCents)}. ${f.sentence} Received: ${String(r.body.definitions && r.body.definitions.received || "").trim()}`.trim(),
      answer: { type: "figure", topic: "campaign", parts: [{ label: "Received this fiscal year", cents: f.received.cents }, { label: "Balance", cents: f.balanceCents }] } };
  }
  // A campaign: Home's own card when it has a goal, the same portfolio /home/annual-goal reads.
  const N = require("../numbers/screenTotals");
  const portfolio = N.screens.fundraisingPortfolio ? await N.screens.fundraisingPortfolio(orgId) : null;
  const g = ((portfolio && portfolio.goals) || []).find(x => x.id === st.id);
  if (g && N.screens.goalCard) {
    const card = await N.screens.goalCard(orgId, g);
    // ATLAS-12 item 3: the one line Home's goal card makes (goalAsk.cardLine): raised of the goal, what is left, pace, days.
    const c = require("./goalAsk").cardLine(g.name, card);
    const goalP = (card.also || []).find(a => a.key === "goal");
    const donorsLine = st.brief ? await briefDonors(orgId, st) : "";
    return { line: `${c.line}${donorsLine} The same figures as Home and Fundraising.`,
      answer: { type: "figure", topic: "campaign", campaignId: st.id, parts: [{ label: "Raised", cents: c.raised }, { label: "Goal", cents: c.goal }, { label: "Left", cents: c.left }], sources: { raised: card.source, goal: goalP && goalP.source } },
      link: { tab: "fundraising" } };
  }
  // A campaign or appeal with no goal: what it has raised (the goal-raised source, which opens its gifts).
  const f = await require("../figures").figureValue(orgId, { key: "goal-raised", params: { campaign: st.id } }, {}).catch(() => null);
  const cents = f && f.value != null ? Math.round(Number(f.value) * 100) : null;
  const donorsLine = st.brief && cents != null ? await briefDonors(orgId, st) : "";
  return { line: cents == null ? `I couldn't read ${st.name}'s figures just now. Fundraising has it.`
    : `${st.name} has raised ${dollars(cents)}. It has no goal set, so there's no percent or pace to give.${donorsLine} You can set one in Fundraising, Campaigns.`,
    ...(cents == null ? {} : { answer: { type: "figure", topic: "campaign", campaignId: st.id, parts: [{ label: "Raised", cents }], sources: { raised: { key: "goal-raised", params: { campaign: st.id } } } } }), link: { tab: "fundraising", section: "campaigns", campaignId: st.id } };
}

// A giving page as its own cards say it (shared/numbers/pageProgress.js): raised of the goal, or that it has none.
async function pageAnswer(st, { orgId }) {
  const p = await require("../numbers/screenTotals").screens.givingPageProgress(orgId, st.id);
  if (!p) return { line: `I couldn't read ${st.name}'s figures just now. Communications has the page.` };
  const raised = Math.round(p.raised * 100), goal = Math.round((p.goal || 0) * 100), of = p.basis === "campaign" ? ` It counts toward ${p.campaignName}, so these are that campaign's figures.` : "";
  const link = { tab: "givingpage", pageId: st.id }, parts = [{ label: "Raised", cents: raised, source: p.raisedSource || null }];
  const shut = p.status === "archived";
  if (!goal) return { line: `${st.name} is ${shut ? "an archived" : "a"} giving page with no goal set, so there's no amount left to count. It has raised ${dollars(raised)}.${of}${shut ? "" : " You can set a goal in the page's editor."}`, link, answer: { type: "figure", topic: "campaign", parts } };
  const left = Math.max(0, goal - raised);
  return { line: `${st.name}, ${shut ? "an archived" : "a"} giving page: ${dollars(raised)} raised of the ${dollars(goal)} goal, ${dollars(left)} left.${of}`, link, answer: { type: "figure", topic: "campaign", parts: [...parts, { label: "Goal", cents: goal }, { label: "Left", cents: left }] } };
}

async function briefDonors(orgId, st) {
  const n = await campaignDonors(orgId, st.id);
  return n == null ? "" : n ? ` ${peopleWords(n)} given to it.` : " No one has given to it yet.";
}

module.exports = { read, readBrief, run, readCampaignAsk, matchNamed, nameScore, closest, norm, campaignDonors };
