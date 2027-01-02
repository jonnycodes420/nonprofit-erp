// server/atlas/briefing.js · ATLAS-17 item 5. A BRIEFING IS THE FACETS ATLAS ALREADY ANSWERS, ASSEMBLED.
//
// Jarvis (4 to 5 Dec): "Give me a Monday morning briefing: donors, money this month, overdue tasks, thank-yous
// waiting", "Give me a briefing" and "How are we doing?" were refused, and "How many tasks are overdue, and how
// many thank-yous are waiting?" dropped its second half. The model to copy: "Who should I call first today?",
// a short list where every name, amount and step was right.
//
// Read in code before any model. A briefing word with no one named, or a question whose every part is one of the
// count families below, is split into those facets; each line is the figure its screen shows, read the way the
// single question reads it (screenCount.js, orgTotal.js, populations.js, Home's goal card), with its link:
//   donors          the Donors tab                      overdue     the Tasks page
//   money_month     Reports, gifts this month           thanks      Acknowledgments, gifts waiting
//   money_fy        Reports, gifts this fiscal year     recurring   Recurring giving, a month
//   lapsed          Reports > LYBUNT                    goal        Home's goal bar, what is left
// A briefing ends with "Who to call first", the first three of "Who should I call first today?" (todayAsk.js).
// A facet that can't be read says so in its own line; the others still answer. The opening sentence is a template;
// with AI on, the model may write it (no figure in it: one with a digit is not used).
"use strict";
const SC = require("./screenCount");

const BRIEFING = /\b(?:briefing|brief me|morning brief|daily brief|weekly brief|catch me up|bring me up to (?:date|speed)|how (?:are|'re) we doing|how (?:is|'s) (?:it|everything|the org(?:ani[sz]ation)?) (?:going|doing)|how are things(?: going)?|where do we stand|where are we at|state of (?:things|play|the org(?:ani[sz]ation)?)|(?:the |a )?rundown|(?:give me |the )?(?:big picture|overview|summary|snapshot) (?:of (?:things|today|the week|where we are))?|monday morning)\b/;
// A briefing ABOUT someone is a person's brief (briefAsk.js): "brief me on Margaret", "a briefing for my call with Ada".
const ABOUT_SOMEONE = /\b(?:brief(?:ing)?|catch me up|rundown|summary|overview|snapshot)\s+(?:me\s+)?(?:on|about|for|of)\s+(?!(?:today|this (?:week|morning|month)|the (?:week|day|month|org(?:ani[sz]ation)?|team|board)|things|everything|where we are|us|our org(?:ani[sz]ation)?|monday)\b)\S/;

const FACETS = [
  // FIX-88 item 5: first, so "our lifetime total" and "our top 5 donors" are never the Donors tab's count.
  { key: "risk", label: "Biggest risk", re: /\brisks?\b(?! of\b)|\bworr(?:y|ied) about\b/ },
  { key: "lifetime", label: "Lifetime total", re: /\b(?:lifetime|all[- ]time)\b(?=.*\b(?:total|giving|raised|gifts?|donations?|revenue)\b)|\b(?:total|giving|raised)\b.*\b(?:lifetime|all[- ]time|ever)\b/ },
  { key: "top", label: "Top donors", re: /\b(?:top|biggest|largest)\b(?:\s+(?:\d{1,2}|three|five|ten))?\s+(?:donors?|givers?|supporters)\b/ },
  { key: "overdue", label: "Overdue tasks", re: /\b(?:overdue|past due|late)\b(?:\s+(?:tasks?|to-?dos?))?|\btasks?\b[^,;]*\b(?:overdue|past due|late)\b/ },
  { key: "thanks", label: "Thank-yous waiting", re: /\bthank(?:-| )?yous?\b|\bunthanked\b|\backnowledg\w*|\bthanks? (?:waiting|owed|due|to (?:send|write))\b/ },
  { key: "recurring", label: "Recurring", re: /\brecurring\b|\bmonthly (?:gifts?|givers?|donors?|revenue|plans?)\b|\bsustainers?\b|\bmrr\b/ },
  { key: "lapsed", label: "Lapsed (LYBUNT)", re: /\blapsed\b|\blybunt\b|\bstopped giving\b/ },
  { key: "retention", label: "Retention", re: /\bretention\b/ },   // FIX-63 item 3: "give me a retention briefing"
  { key: "goal", label: "Goal", re: /\bgoal\b|\btarget\b/ },
  { key: "call", label: "Who to call first", re: /\bwho (?:to|should i|do i) call\b|\bcall first\b|\bcalls? to make\b/ },
  { key: "year_end", label: "Year-end so far", re: /\byear[\s-]?end\b(?![^,;]*\b(?:goal|target|receipts?|statements?|letters?)\b)/ },   // ATLAS-19 item 3
  { key: "money_month", label: "Money this month", re: /\b(?:money|raised|raise|giving|gifts?|revenue|income|donations?|came in|brought in)\b[^,;]*\bthis month\b|\bthis month'?s?\s+(?:money|giving|gifts|total|revenue|income|donations)\b|\bmonth to date\b|\bmtd\b/ },
  { key: "money_fy", label: "Money this fiscal year", re: /\b(?:money|raised|raise|giving|gifts?|revenue|income|donations?)\b[^,;]*\bthis (?:fiscal )?year\b|\byear to date\b|\bytd\b|\bthis (?:fiscal )?year'?s?\s+(?:money|giving|total)\b/ },
  { key: "donors", label: "Donors", re: /\bdonors?\b|\bdonor count\b|\bhow many people\b/ },
];
// ATLAS-18 item 5: a briefing on a topic ("brief me on our fundraising", "a briefing on our donors") is that topic's
// facets, never a person named "our fundraising".
const TOPICS = [
  { re: /^(?:our |the )?(?:fundrais\w*|giving|money|revenue|income|donations|finances?|financials)$/, facets: ["money_month", "money_fy", "goal", "recurring", "lapsed"] },
  { re: /^(?:our |the |my )?(?:donors?|supporters|people|donor base|givers)$/, facets: ["donors", "lapsed", "thanks", "recurring"] },
  { re: /^(?:our |the |my )?(?:tasks|to-?dos|work|day|week|calls)$/, facets: ["overdue"] },
  { re: /^(?:our |the |my )?(?:thank-?(?: )?yous|thanks|acknowledg\w*)$/, facets: ["thanks"] },
  { re: /^(?:our |the )?(?:recurring(?: giving| gifts| plans)?|monthly (?:giving|gifts|donors)|sustainers)(?: (?:health|program|status|picture|situation|plans))?$/, facets: ["recurring"] },
  { re: /^(?:our |the )?(?:goals?|targets?)$/, facets: ["goal", "money_fy"] },
  ...require("./briefTopics").TOPICS,   // ATLAS-25 item 1: lapsed donors, major donors, memberships
];
const TOPIC_AT = /\b(?:brief(?:ing)?|catch me up|rundown|summary|overview|snapshot|update)\s+(?:me\s+)?(?:on|about|of|for)\s+(.+)$/;
function topicOf(t) {
  const m = TOPIC_AT.exec(t);
  return m ? topicIn(m[1], TOPICS) : null;
}
function topicIn(words, list) {
  const w = words.split(/\s*(?:[:;]|\s[—–-]\s)\s*/)[0].replace(/\s+(?:today|this (?:week|morning|month|year|fiscal year)|so far|please|for me|right now|now)$/, "").replace(require("./briefTopics").FOR_US, "").trim();
  const hit = list.find(x => x.re.test(w));
  return hit ? hit.facets : null;
}
// FIX-84 item 4 (fleet: "Brief me on planned giving" failed or was deflected three times, then passed). The other ways of
// asking for one of briefTopics' topics: "Planned giving briefing", "a brief on…", "tell me about…", "where are we on…".
// Only those topics: "tell me about our donors" stays the question it was.
const TOPIC_LEAD = /^(?:(?:atlas|ok(?:ay)?|so|hey)[,\s]+)?(?:(?:can|could|would) you |please )?(?:tell me about|talk me through|walk me through|what(?:'s| is) (?:going on|happening|new|the latest) (?:with|in|on)|where (?:are|do) we (?:stand )?(?:on|with)|how (?:are|'re) we doing (?:on|with)|how(?:'s| is) (?:it going with |things with )?|(?:give me |get me |i'd like |i want )?(?:a |an |the )?(?:quick |short )?(?:brief|briefing|update|rundown|overview|summary|status) (?:on|about|of|for))\s+(.+?)(?: (?:going|doing|looking))?(?: please)?$/;
const TOPIC_TAIL = /^(?:(?:can|could|would) you |please )?(?:give me |get me |i'd like |i want |send me )?(?:a |an |the |our |my )?(?:quick |short )?(.+?) (?:briefing|brief|update|rundown|overview|summary|status)(?: please)?$/;
function looseTopic(t) {
  const BT = require("./briefTopics").TOPICS;
  for (const re of [TOPIC_LEAD, TOPIC_TAIL]) {
    const m = re.exec(t), f = m && topicIn(m[1], BT);
    // Asked without a briefing word ("tell me about…", "where are we on…"), only planned giving, which no other reader answers.
    if (f && (/\b(?:brief|briefing|update|rundown|overview|summary|status)\b/.test(m[0]) || f.includes("planned"))) return f;
  }
  return null;
}
// ATLAS-18 item 5: "December total", "total for November", "money raised last week": that period's total (orgTotal).
const MONTHS = "(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)";
const PERIODISH = new RegExp(`\\b(?:${MONTHS}|today|yesterday|(?:this|last) (?:week|month|quarter|fiscal year)|q[1-4]|\\d{4})\\b`);
const MONEYISH = /\b(?:total|raised|raise|money|giving|gifts?|revenue|income|donations?|came in|brought in)\b/;
const ONE_ANSWER = /\s*,?\s*(?:(?:in|as) (?:one|a single) (?:answer|go|line|reply|message)|(?:all )?(?:together|at once))$/;
const DEFAULT = ["donors", "money_month", "money_fy", "overdue", "thanks", "recurring", "lapsed", "goal"];
const tidy = s => String(s || "").toLowerCase().replace(/[’']/g, "'").replace(/[?.!]+\s*$/, "").replace(/\s+/g, " ").trim();

const topN = clause => { const m = /\b(\d{1,2}|three|five|ten)\b/.exec(clause), k = m ? ({ three: 3, five: 5, ten: 10 }[m[1]] || Number(m[1])) : 5; return Math.min(10, Math.max(1, k)); };
// FIX-88 item 5: the parts she listed after "briefing:" (or "with", "covering", "including"), and those no facet knows.
const LISTED = /(?::|\bwith\b|\bcovering\b|\bincluding\b|\bon\b|\babout\b)\s*(.+)$/;
const NOT_A_PART = /^(?:please|thanks|thank you|now|right now|today|so on|more|the rest|everything|anything else|etc)$/;
function unknownParts(t) {
  const m = LISTED.exec(t);
  if (!m) return [];
  return m[1].split(/\s*(?:,|;|\band\b|\bplus\b|\balso\b)\s*/).map(x => x.trim()).filter(x => x && !NOT_A_PART.test(x) && !facetOf(x));
}
// The facets one clause names (a clause names one; "money this month" is money, never donors).
function facetOf(clause) {
  for (const f of FACETS) if (f.re.test(clause)) return f.key === "top" ? `top:${topN(clause)}` : f.key;
  if (MONEYISH.test(clause) && PERIODISH.test(clause) && !/\b(?:donors?|people|who)\b/.test(clause)) return `money:${clause.replace(new RegExp(`^(?:the\\s+|our\\s+)?(${MONTHS})\\b`), "in $1")}`;
  return null;
}
function facetsIn(t) {
  const out = [];
  for (const part of t.split(/\s*(?:,|;|:|\band\b|\bplus\b|\balso\b|\bthen\b)\s*/)) {
    const k = part.trim() ? facetOf(part) : null;
    if (k && !out.includes(k)) out.push(k);
  }
  return out;
}

// { kind: "briefing", facets, full, words } or null.
function read(text) {
  const t = tidy(text);
  if (!t || t.length > 400) return null;
  const topic = (BRIEFING.test(t) || /\bupdate (?:me )?on\b/.test(t) ? topicOf(t) : null) || looseTopic(t);
  if (topic) return { kind: "briefing", facets: topic, full: true, topic: true, words: String(text || "").trim() };
  if (BRIEFING.test(t) && !ABOUT_SOMEONE.test(t)) {
    const named = facetsIn(t.replace(BRIEFING, " "));
    const facets = named.length ? [...named.filter(k => k !== "call"), "call"] : [...DEFAULT, "call"];
    const unknown = named.length ? unknownParts(t) : [];
    return { kind: "briefing", facets, full: true, ...(named.length > 1 ? { listed: true } : {}), ...(unknown.length ? { unknown } : {}), words: String(text || "").trim() };
  }
  // A question in parts, every part one of the families: "how many tasks are overdue, and how many thank-yous are waiting?"
  // ATLAS-18 item 5: "Donor count, December total, overdue count in one answer" has no question word: three parts or
  // "in one answer" make it a question in parts too.
  const one = ONE_ANSWER.test(t), body = t.replace(ONE_ANSWER, "").trim();
  const lead = /^(?:(?:and|so|ok(?:ay)?)[,\s]+)?(?:how many|how much|what(?:'s| is| are)|give me|tell me|show me)\b/.test(body);
  const parts = body.split(/\s*(?:,\s*(?:and\s+)?|;\s*|\band (?=how |what |who |the |our |my )|\bplus\b)\s*/).map(x => x.trim()).filter(Boolean);
  if (parts.length < 2 || (!lead && !one && parts.length < 3)) return null;
  const keys = parts.map(facetOf);
  if (keys.some(k => !k) || new Set(keys).size < 2) return null;
  return { kind: "briefing", facets: [...new Set(keys)], full: false, ...(new Set(keys).size > 2 ? { listed: true } : {}), words: String(text || "").trim() };
}

// FIX-88 item 5: a briefing whose parts she listed is one question. Read before every reader that would answer one part
// of it as the whole (the missed monthly gift's fix, the lifetime total, year-end, a fund, the thank-you queue).
const listed = text => { const b = read(text); return b && b.listed ? b : null; };

const firstSentence = s => { const m = /^(.+?[.!?])(?:\s|$)/.exec(String(s || "")); return (m ? m[1] : String(s || "")).trim(); };

// One facet: { label, line, link? } from the read the single question makes.
// FIX-232: the parts are read side by side, so what a part took to read (`needs`) is kept with that part.
async function facetLine(key, deps) {
  const took = new Set();
  const get = async path => { const r = await deps.get(path); for (const w of r.needs || []) took.add(w); return r; };
  const l = await facetRead(key, { ...deps, get });
  return l ? { ...l, needs: [...took] } : l;
}
async function facetRead(key, { get, query, orgId, role, viewer = null }) {
  const label = (FACETS.find(f => f.key === key) || {}).label || key;
  const cant = { label, line: `${label}: I can't read that one here just now; ask it on its own.`, cant: true };
  try {
    const t25 = await require("./briefTopics").facetLine(key, { get, query, orgId });   // ATLAS-25 item 1
    if (t25) return t25;
    if (["donors", "overdue", "thanks", "recurring"].includes(key)) {
      const st = { donors: { family: "people", which: "donors" }, overdue: { family: "tasks", which: "overdue" },
        thanks: { family: "unthanked", which: "gifts" }, recurring: { family: "recurring", which: "money" } }[key];
      const o = await SC.run({ kind: "screen_count", ...st }, { get, role });
      if (!o || !o.short) return cant;
      // FIX-88 item 5: recurring health is what comes in and whether a plan is behind (the Recurring page's own Past due).
      const due = key === "recurring" ? require("../../shared/numbers/chosenSums").pastDuePlans(((await get("/recurring/roster")).body || {}).subs).length : 0;
      return { label, line: `${label}: ${o.short}${due ? `; ${due} ${due === 1 ? "plan is" : "plans are"} past due` : ""}.`, link: o.link };
    }
    if (key === "money_month" || key === "money_fy") {
      const period = key === "money_month" ? { kind: "dates", said: "this month" } : { kind: "fiscal", said: "this fiscal year", arg: "this" };
      const o = await require("./orgTotal").run({ kind: "period_total", period }, { query, orgId });
      const part = o && o.answer && o.answer.parts && o.answer.parts[0];
      if (!part) return o && o.line && !/couldn't/.test(o.line) ? { label, line: `${label}: ${firstSentence(o.line)}` } : cant;
      const usd = c => require("../money/cents").formatCentsPlain(Math.round(c || 0));
      return { label, line: `${label}: ${usd(part.cents)} ${o.answer.period.words}.`, link: o.link };
    }
    if (key.startsWith("money:")) {
      const said = key.slice(6);
      const o = await require("./orgTotal").run({ kind: "period_total", period: { kind: "dates", said } }, { query, orgId });
      const part = o && o.answer && o.answer.parts && o.answer.parts[0];
      const lab = `Money ${o && o.answer && o.answer.period ? String(o.answer.period.words).replace(/\s*\([^)]*\)\s*$/, "") : said}`;
      if (!part) return o && o.line ? { label: lab, line: `${lab}: ${firstSentence(o.line)}`, cant: /couldn't/.test(o.line) } : cant;
      const usd = c => require("../money/cents").formatCentsPlain(Math.round(c || 0));
      return { label: lab, line: `${lab}: ${usd(part.cents)} (${o.answer.period.words.replace(/^.*?\(([^)]*)\)\s*$/, "$1")}).`, link: o.link, answer: o.answer };
    }
    if (key === "risk") {
      const o = await require("./riskAsk").run({ kind: "risk" }, { get, query, orgId, viewer });
      return o.short ? { label, line: `${label}: ${o.short.replace(/\.$/, "")}.`, link: o.link, answer: o.answer } : cant;
    }
    if (key === "lifetime") {
      const o = await require("./lifetimeTotal").run({ kind: "lifetime_total" }, { query, orgId });
      return { label, line: `${label}: ${firstSentence(o.line).replace(/^Your lifetime total is /, "").split(":")[0].replace(/\.$/, "")}.`, link: o.link, answer: o.answer };
    }
    if (key.startsWith("top:")) {
      const o = await require("./donorRank").run({ kind: "donor_rank", mode: "rank", top: Number(key.slice(4)) }, { get, query, orgId });
      const ppl = (o && o.answer && o.answer.people) || [];
      return ppl.length ? { label: "Top donors", line: `Top donors, by lifetime giving: ${ppl.map((p, i) => `${i + 1}. ${p.name} (${p.lifetime.replace(/^Lifetime /, "")})`).join(", ")}.`, link: o.link, answer: o.answer } : cant;
    }
    if (key === "year_end") {
      const o = await require("./yearEnd").run({ kind: "year_end" }, { get });
      return o && o.answer ? { label, line: o.line, link: o.link, answer: o.answer } : cant;
    }
    if (key === "lapsed") {
      const o = await require("./populations").populationAnswer("lybunt", { get, query, orgId });
      return o && o.line && !/couldn't/.test(o.line) ? { label, line: `${label}: ${firstSentence(o.line)}`, link: o.link || { tab: "reports", report: "lybunt" }, ...(o.answer && o.answer.count ? { answer: o.answer } : {}) } : cant;
    }
    if (key === "goal") {
      const o = await require("./whyRows").homeAnswer("goal_left", get, null);
      if (o && o.line) return { label, line: `${label}: ${firstSentence(o.line)}`, link: o.link };
      const one = (((await get("/home/annual-goal")).body || {}).running || [])[0];
      if (one) { const c = await require("./campaignAsk").run({ id: one.id, of: "campaign", name: one.name }, { query, orgId, get }); if (c && c.line) return { label, line: `${label}: ${firstSentence(c.line)}`, link: c.link }; }
      return { label, line: `${label}: no goal is set on Home or running.` };
    }
    if (key === "call") {
      const o = await require("./todayAsk").run({ kind: "today_plan", words: "Who should I call first today?" }, { get, query, orgId, viewer });
      const ppl = o && o.answer && Array.isArray(o.answer.people) ? o.answer.people.slice(0, 3) : [];
      if (!ppl.length) return { label, line: `${label}: no one is waiting on you today (This week's five is done and the Thread has nothing due).`, link: o && o.link };
      return { label, line: `${label}: ${ppl.map((p, i) => `${i + 1}. ${p.name}: ${String(p.reason || "").replace(/\s*\((?:This week's five|The Thread's Today)\)\s*$/, "")}`).join(" ")}`,
        link: { tab: "donor", donorId: ppl[0].donorId }, answer: { ...o.answer, people: ppl, count: ppl.length } };
    }
  } catch (e) { return cant; }
  return cant;
}

const OPEN_TEMPLATE = { full: "Here's where things stand, each figure the one its screen shows.", part: "Here are both answers, each the figure its screen shows." };

// Logs the opening line, then one line per facet. `opener(lines)`: the model's opening sentence, or null.
// FIX-84 item 4 (fleet: one detailed briefing took about 18 seconds with nothing to read). The lines are read at once, not
// one after another, and each is shown on the status line (`words`, progress.js) the moment it and the ones above it are
// ready, so the first words show within seconds while the slowest line is still being read.
async function run(st, { log, save, get, query, orgId, role, opener = null, words = null, viewer = null }) {
  const got = new Array(st.facets.length).fill(undefined);
  const shown = () => { if (!words) return; const ready = []; for (const l of got) { if (l === undefined) break; if (l && !l.skip) ready.push(l.line); } if (ready.length) words(ready.join("\n")); };
  await Promise.all(st.facets.map((key, i) => facetLine(key, { get, query, orgId, role, viewer }).then(l => { got[i] = l || null; shown(); })));
  const lines = got.filter(l => l && !l.skip);
  if (st.unknown && st.unknown.length) lines.push({ line: `Not in this briefing: ${st.unknown.join("; ")}. Ask me that on its own.`, cant: true });
  let open = st.facets.length > 2 || st.full ? OPEN_TEMPLATE.full : OPEN_TEMPLATE.part;
  let said = null;
  if (opener && st.full) { said = await Promise.resolve(opener(lines.map(l => l.line))).catch(() => null); if (said && !/\d/.test(said) && said.length < 240) open = said; }
  let last = await log({ kind: "answer", state: "done", line: open, needs: open === said ? lines.flatMap(l => l.needs || []) : [] });
  for (const l of lines) {
    last = await log({ kind: "answer", state: l.cant ? "refused" : "done", line: l.line, needs: l.needs || [], ...(l.link ? { link: l.link } : {}) });
    if (l.answer) await save(last, l.answer);
  }
  return last;
}

// The model's opening sentence, or null when it is not one plain sentence to her. Staging, 5 Dec, AI on: "Here is the
// opening sentence: Your database shows …" and "Here is a one-sentence opening for the briefing: --- **Your …**".
// A digit or $, markdown, a rule, a preface about the sentence itself, or more than one sentence: null (the template).
function cleanOpener(raw) {
  const t = String(raw || "").replace(/\s+/g, " ").trim();
  if (!t || t.length > 240 || /\d|\$/.test(t)) return null;
  if (/\*|_{2}|`|#|---|^["“']|["”']$/.test(t)) return null;
  if (/\b(?:opening|sentence|briefing|snapshot|summary|here (?:is|are|'s))\b/i.test(t)) return null;
  if ((t.match(/[.!?](?=\s|$)/g) || []).length !== 1 || !/[.!?]$/.test(t)) return null;
  return t;
}

// With AI on, the opening sentence only: no figure, no name, a few words over the lines already read. Off, or a
// sentence carrying a digit, or any failure: null (the template stands). Through the AI switch (`gate`).
async function aiOpener(orgId, lines, { gate, model }) {
  const g = gate ? await gate : null;
  if (!g || !g.ok) return null;
  try {
    const { anthropicFor } = require("../ai/aiClient");
    const msg = await anthropicFor(orgId).messages.create({ model, max_tokens: 80, thinking: { type: "disabled" },
      system: "Write ONE short, plain opening sentence for a nonprofit director's briefing, over the lines given. No numbers, no amounts, no names, no dates. Under 20 words. Reply with the sentence alone: no preface, no quotes, no markdown.",
      messages: [{ role: "user", content: lines.join("\n") }] }, { timeout: 4000, maxRetries: 0 });
    return cleanOpener((msg.content || []).filter(b => b.type === "text").map(b => b.text).join(" "));
  } catch (e) {
    await require("../ai/aiClient").recordAiFallback(orgId, "atlas.briefing", e).catch(() => {});
    return null;
  }
}

module.exports = { read, listed, run, aiOpener, cleanOpener, facetsIn, FACETS };
