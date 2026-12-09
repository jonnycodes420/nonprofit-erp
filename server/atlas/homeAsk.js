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
  return { status: r.status, body };
};

// /ask: "What should I do today?" as an Ask answer ({ answered, sentence, who }), or null when it isn't that question.
async function todayAnswer(req, typed) {
  const T = require("./todayAsk");
  if (!T.read(typed)) return null;
  const out = await T.run({ kind: "today_plan" }, { get: selfGet(req) });
  const people = (out.answer && out.answer.people) || [];
  return { answered: true, kind: "answer", question: { text: typed }, sentence: out.line, sentenceSource: "template", template: out.line, aiOff: false,
    reasons: [], who: people.map(p => ({ donorId: p.donorId, name: p.name, reason: p.reason })), step: null,
    cantSee: "Steward proposes; nothing here is done until you do it." };
}

// /why/ask retention: the sentence is retentionAsk's (the Reports figure with its definition, a year earlier by the
// same rule, and no rate under 10 people). A group's own rate on so few people is dropped from its reason.
async function retentionSentence(req, query) {
  const R = require("./retentionAsk");
  const out = await R.run({ kind: "retention", why: true }, { get: selfGet(req), query, orgId: req.user.orgId });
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
  "biggest_donor", "year_end", "gift_list", "no_email", "screen_count", "population", "retention", "donor_rank", "recurring_trouble", "home_figure"]);
// Read first, before Ask's own catalog: the words Ask's catalog read wrong (ATLAS-22 items 2, 5, 6): "today's changes" (it
// said "no readout yet"), "in total" (it said this year), a calendar year, "after <date>", a gift count, thank-yous since.
const FIRST = st => st.kind === "data_changes" || st.kind === "lifetime_total" || (st.kind === "thanks_sent" && st.period)
  || (st.kind === "period_total" && (st.countOnly || /^(?:calendar|after)$/.test(st.period && st.period.kind)));
async function codeAnswer(req, typed, { query, first = false }) {
  const orgId = req.user.orgId, get = selfGet(req);
  const steps = require("./rowsSteps").read(typed, null);
  if (first && !(steps && steps.length === 1 && FIRST(steps[0]))) return null;
  let out = null, answer = null;
  if (steps && steps.length === 1 && BRIDGE.has(steps[0].kind)) {
    const log = async a => { out = a; return "ask-bridge"; };
    await require("./rowsSteps").run(steps[0], { log, save: async (id, ans) => { answer = ans; }, get, query, orgId, parse: x => (typeof x === "string" ? JSON.parse(x) : x), role: req.user.role });
  } else if (!steps) {
    const CA = require("./campaignAsk");
    const st = await CA.read(typed, { query, orgId }).catch(() => null);
    const one = Array.isArray(st) ? (st.length === 1 ? st[0] : null) : st;
    // A campaign she named and the org has; a missing one is Ask's own "no fund called …".
    if (one && one.kind === "campaign_ask" && one.id) { const o = await CA.run(one, { query, orgId, get }); out = { line: o.line }; answer = o.answer || null; }
  }
  if (!out || !out.line || /^I couldn't read that just now/.test(out.line)) return null;
  return { answered: true, kind: "answer", question: { text: typed }, sentence: out.line, sentenceSource: "template", template: out.line, aiOff: false,
    reasons: [], who: (answer && Array.isArray(answer.people) ? answer.people : []).map(p => ({ donorId: p.donorId, name: p.name, reason: p.reason || p.amount || "" })),
    step: null, atlas: answer ? { type: answer.type, topic: answer.topic || null } : null, followUps: [] };
}

module.exports = { todayAnswer, retentionSentence, dropRate, selfGet, codeAnswer };
