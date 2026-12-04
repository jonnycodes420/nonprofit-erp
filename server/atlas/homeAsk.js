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

module.exports = { todayAnswer, retentionSentence, dropRate, selfGet };
