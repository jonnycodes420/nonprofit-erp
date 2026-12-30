// server/atlas/homeAsk.js · ATLAS-15 items 4 and 6, on Home's Ask box.
//
// The fleet asked these in Home's Ask box, not in Atlas: its chips post to /ask, and its follow-up "Why did
// retention change this year?" posts to /why/ask (key retention). /ask refused "Steward can't answer \"should\" yet";
// /why/ask worked out a retention of its own (calendar years, refunded gifts counted) and said "60% this year against
// 13% a year ago" on 5 people. Both now say what Atlas says, from the same modules: todayAsk.js (This week's five,
// then the Thread's Today) and retentionAsk.js (the Reports figure; under 10 people, too small to call a trend).
"use strict";

// GET as her, in-process (the route the screen calls), with her session.
const selfGet = req => async path => {
  const r = await fetch(`http://127.0.0.1:${process.env.PORT || 3001}${path}`, { headers: { authorization: req.headers.authorization || "" } });
  let body = null; try { body = await r.json(); } catch { body = null; }
  return { status: r.status, body, needs: require("../auth/roleRules").alsoTook(req, r.headers) };
};

// ATLAS-23 item 1 · ONE SHAPE FOR AN ANSWER ATLAS'S CODE WROTE. Reports' Ask panel draws `sentenceParts` and `counted`;
// this bridge sent `sentence` alone, so "What is our lifetime total giving, all time?" showed "Answer ready" over nothing
// and a bare "Counted:" (Jarvis, 9 to 10 Dec). The line is Atlas's, word for word: its sentence first, and what it says
// after "Counted:" is the answer's Counted line. A line that states no count of its own says whose reader it is.
// ATLAS-23 item 3: and it says what "this year" is (thisYear.js), the span every answer in the conversation uses.
const COUNTED_SAID = "The same reader the Atlas panel uses, from the rows on your screens.";
const yearSaid = async req => {
  const y = await require("./thisYear").yearSpan(require("../../db").query, req.user.orgId).catch(() => null);
  return y ? `"This year" is ${y.label.replace(/^this year \((.+)\)$/, "$1")}, your organization's year. ` : "";
};
function askShape(line, people, extra = {}) {
  const at = String(line).indexOf(" Counted: ");
  const head = at > 0 ? String(line).slice(0, at) : String(line), tail = at > 0 ? String(line).slice(at + 10).trim() : "";
  const { yearWords = "", ...rest } = extra;
  extra = rest;
  return { answered: true, kind: "answer", sentence: line, sentenceParts: [head], figures: {}, counted: tail || `${yearWords}${COUNTED_SAID}`,
    people: (people || []).filter(p => p && p.donorId).map(p => ({ donorId: p.donorId, name: p.name, cents: 0 })), sentenceSource: "template", template: line, aiOff: false, ...extra };
}

// /ask: "What should I do today?" as an Ask answer ({ answered, sentence, who }), or null when it isn't that question.
async function todayAnswer(req, typed) {
  const T = require("./todayAsk");
  if (!T.read(typed)) return null;
  const out = await T.run({ kind: "today_plan", words: typed }, { get: selfGet(req), query: require("../../db").query, orgId: req.user.orgId, viewer: req.user });
  const people = (out.answer && out.answer.people) || [];
  return askShape(out.line, people, { yearWords: await yearSaid(req), question: { text: typed },
    reasons: [], who: people.map(p => ({ donorId: p.donorId, name: p.name, reason: p.reason })), step: null,
    cantSee: "Steward proposes; nothing here is done until you do it." });
}

// /why/ask retention: the sentence is retentionAsk's (the Reports figure with its definition, a year earlier by the
// same rule, and no rate under 10 people). A group's own rate on so few people is dropped from its reason.
async function retentionSentence(req, query) {
  const R = require("./retentionAsk");
  const out = await R.run({ kind: "retention", why: true }, { get: selfGet(req), query, orgId: req.user.orgId, viewer: req.user });
  const parts = (out.answer && out.answer.parts) || [];
  const small = /too small to call a trend/.test(out.line);
  return { line: out.line, small, counts: parts.map(p => ({ label: p.label, count: p.count })) };
}
const dropRate = phrase => String(phrase || "").replace(/\s*\(\d+% kept against \d+% a year ago\)/, "");

// ATLAS-22 item 6 · THE ASK BOX ANSWERS WHAT ATLAS ANSWERS IN CODE. Jarvis (8 to 9 Dec): "waiting-to-post and Annual Fund
// prompts answered in Segment 1, refused 3 of 3 in Segment 6, answering again on the new build." Found on staging's own
// rows: the code never changed between the builds (8f00c8f0 to 34a6d949 touch no Atlas reader). What varied was the
// box. Segment 6 (02:16 to 02:19 ET) asked "What is waiting to post?" and "How much is left on the Annual Fund goal?" in
// Home's Ask box (question_log surface "why", answered false, 3 of 3 each); the same words in the Atlas panel at 23:32
// and 04:32 answered (voice_memos, waiting_post and campaign_ask). POST /ask has no reader for either, so it refused.
// Before /ask refuses, the question is read by Atlas's code readers (rowsSteps.read, then campaignAsk) and, when one
// answers it whole, that answer is Ask's, word for word: the two boxes say the same thing for the same words.
const BRIDGE = new Set(["waiting_post", "fund_totals", "refunds", "thanks_sent", "week_changes", "data_changes", "period_total", "lifetime_total",
  "biggest_donor", "year_end", "gift_list", "no_email", "screen_count", "population", "retention", "donor_rank", "recurring_trouble", "home_figure", "reach_email", "members_count", "campaign_count", "campaign_rank", "events_count", "briefing", "risk"]);
// Read first, before Ask's own catalog: the words Ask's catalog read wrong (ATLAS-22 items 2, 5, 6): "today's changes" (it
// said "no readout yet"), "in total" (it said this year), a calendar year, "after <date>", a gift count, thank-yous since.
// ATLAS-24 items 1 and 4: who she can email and a membership status, before the catalog counts them its own way.
// ATLAS-25: campaigns, events, and gifts by amount or anonymous, which the catalog has no words for.
const FIRST = st => ["campaign_count", "campaign_rank", "events_count"].includes(st.kind) || (st.kind === "gift_list" && !!st.filter) || st.kind === "data_changes" || st.kind === "lifetime_total" || st.kind === "reach_email" || st.kind === "members_count" || (st.kind === "thanks_sent" && st.period)
  || (st.kind === "period_total" && (st.countOnly || /^(?:calendar|after)$/.test(st.period && st.period.kind)));
async function codeAnswer(req, typed, { query, first = false }) {
  const orgId = req.user.orgId, get = selfGet(req);
  // ATLAS-28 items 2 and 3: the questions code answers before any model, the same readers POST /atlas asks first. This box had
  // never heard of them: it refused the erased question three times and the goal sum twice on 19 Dec while Atlas answered both.
  const { org } = first ? await require("../core/orgRow").orgRow(query, orgId) : { org: {} };
  const truth = first ? (await require("./groundTruth").readAll(typed, { query, orgId, orgName: org.name })) || require("./firstReaders").read(typed) : null;
  const steps = truth ? [truth] : require("./rowsSteps").read(typed, null);
  if (first && !truth && !(steps && steps.length === 1 && FIRST(steps[0]))) return null;
  let out = null, answer = null;
  if (steps && steps.length === 1 && (truth || BRIDGE.has(steps[0].kind))) {
    const said = [];
    const log = async a => { said.push(a.line); out = { ...a, line: said.join(" ") }; return "ask-bridge"; };   // FIX-88: a briefing is all of its lines, never the last one alone
    await require("./rowsSteps").run(steps[0], { log, save: async (id, ans) => { answer = ans; }, get, query, orgId, parse: x => (typeof x === "string" ? JSON.parse(x) : x), role: req.user.role, viewer: req.user });
  } else if (!steps) {
    const CA = require("./campaignAsk");
    const st = (await CA.read(typed, { query, orgId }).catch(() => null)) || (await CA.readBrief(typed, { query, orgId }).catch(() => null));   // ATLAS-23 item 2
    const one = Array.isArray(st) ? (st.length === 1 ? st[0] : null) : st;
    // A campaign she named and the org has; a missing one is Ask's own "no fund called …".
    if (one && one.kind === "campaign_ask" && one.id) { const o = await CA.run(one, { query, orgId, get }); out = { line: o.line, link: o.link }; answer = o.answer || null; }
  }
  if (!out || !out.line) return null;
  if (/^I couldn't read that just now/.test(out.line)) { if (!truth) return null; out.line = require("./groundTruth").refusal(truth.truth).line; }   // ATLAS-28: the app's figure or a plain refusal, never another reader's guess
  const people = answer && Array.isArray(answer.people) ? answer.people : [];
  const steps2 = openSteps(out.link);
  const everyYear = !!truth && ["balance", "post"].includes(truth.truth);   // ATLAS-29: the books, every year: what "this year" means isn't part of it
  const shape = askShape(out.line, people, { yearWords: everyYear ? "" : await yearSaid(req), question: { text: typed },
    reasons: [], who: people.map(p => ({ donorId: p.donorId, name: p.name, reason: p.reason || p.amount || "" })),
    step: null, atlas: answer ? { type: answer.type, topic: answer.topic || null } : null, followUps: [], ...(steps2 ? { steps: steps2 } : {}) });
  return { ...shape, ...opens(shape, answer) };
}

// ATLAS-29: where the answer lives, as the box's own Open step: a fund's card, the gifts waiting to post, a goal to set.
function openSteps(link) {
  const l = link || {}, q = x => encodeURIComponent(x);
  if (l.tab === "finance" && l.subtab) return [{ kind: "open", label: l.fundId ? "Open the fund" : l.subtab === "funds" ? "Open the funds" : "Open Finance", href: `/app/finance?subtab=${q(l.subtab)}${l.fundId ? `&fund=${q(l.fundId)}` : ""}` }];
  if (l.tab === "givingpage") return [{ kind: "open", label: "Open the page's editor", href: `/portal-editor?page=${q(l.pageId)}&back=%2Fdashboard` }];
  if (l.tab === "fundraising" && l.campaignId) return [{ kind: "open", label: "Open the campaign", href: `/app/fundraising?fr=campaigns&campaign=${q(l.campaignId)}` }];
  return null;
}

// ATLAS-28: every number opens in this box too. Each amount of the answer that has rows behind it (its part's `source`) is
// drawn as that figure where the sentence says it; the first one is figures.value, as every Ask answer's is.
function opens(shape, answer) {
  const C = require("../../shared/numbers/compute"), figures = {}, at = [], head = shape.sentenceParts[0];
  for (const p of (answer && answer.type === "figure" && answer.parts) || []) {
    if (!p.source || p.cents == null) continue;
    const words = [`${C.usd(p.cents)}.00`, C.usd(p.cents)].find(w => head.includes(w)), i = words ? head.indexOf(words) : -1;
    if (i < 0 || at.some(x => i < x.i + x.words.length && x.i < i + words.length)) continue;
    const fig = Object.keys(figures).length ? `v${Object.keys(figures).length}` : "value";
    const source = p.source.key === "unthanked" ? { ...p.source, params: { ...p.source.params, measure: "sum" } } : p.source;
    figures[fig] = { value: p.cents / 100, kind: "money", label: p.label, definition: answer.definition || `${p.label}. ${shape.counted}`, source, cents: words.includes(".") };   // drawn to the cent when the sentence says it to the cent
    at.push({ i, words, fig });
  }
  if (!at.length) return {};
  const parts = []; let from = 0;
  for (const x of at.sort((a, b) => a.i - b.i)) { parts.push(head.slice(from, x.i), { fig: x.fig, words: x.words }); from = x.i + x.words.length; }
  return { figures, sentenceParts: [...parts, head.slice(from)].filter(x => x !== "") };
}

// ATLAS-23 item 4 on the Ask box: a name alone is Atlas's "Tell me about" answer (bareName.js), word for word, or
// several people each with their lifetime. Null when the words aren't a name on file.
async function nameAnswer(req, typed, { query }) {
  const BN = require("./bareName");
  const words = BN.nameWords(typed);
  if (!words) return null;
  const orgId = req.user.orgId, vis = require("../auth/portfolio").visibleSql(req, "d");
  const like = `%${String(words).replace(/[\\%_]/g, m => "\\" + m)}%`;
  const all = await query(`SELECT d.id, d.name FROM donors d WHERE d.org_id = ? AND d.deleted_at IS NULL AND d.erased_at IS NULL AND d.name ILIKE ?${vis.sql} LIMIT 200`, [orgId, like, ...vis.args]);
  const st = BN.read(typed, all);
  if (!st) return null;
  if (st[0].kind === "bare_name") {
    const o = await BN.runMany(st[0], { query, orgId });
    return askShape(o.line, o.answer.people, { yearWords: await yearSaid(req), question: { text: typed }, reasons: [], who: [], step: null, atlas: { type: "choices", topic: "person" }, followUps: o.answer.options.map(x => x.ask) });
  }
  const OT = require("../../shared/numbers/orgTime");
  const [o] = await query(`SELECT timezone FROM orgs WHERE id = ?`, [orgId]);
  const pa = await require("./answers").personAnswer({ query, orgId, donorId: st[0].exactId, today: OT.orgToday(o || {}), viewer: req.user });   // ORG_TZ_SEAM_OK
  if (!pa) return null;
  return askShape(pa.spoke, [{ donorId: pa.donorId, name: pa.name }], { yearWords: await yearSaid(req), question: { text: typed }, reasons: [], who: [], step: null, atlas: { type: "person", topic: null }, followUps: [] });
}

module.exports = { nameAnswer, todayAnswer, retentionSentence, dropRate, selfGet, codeAnswer, askShape, COUNTED_SAID };
