// server/atlas/periodFollow.js · ATLAS-16 item 6. A FOLLOW-UP KEEPS THE ANSWER'S PERIOD.
//
// Jarvis (3 to 4 Dec): "'How many gifts was that?' after a November answer returned the fiscal-year count 236."
// The follow-up went to Ask alone, and Ask's gift count with no period said is this fiscal year. Now a count
// or a list asked of the answer just given ("how many gifts was that?", "how many donors?", "list them") reads
// that answer's own figure (its source and its period, kept on the answer) and says which period it used.
"use strict";

const usd = cents => require("../money/money").formatCentsPlain(cents || 0);
const n = x => Number(x || 0).toLocaleString("en-US");
const COUNT = /^(?:(?:and|so|ok(?:ay)?|then)[,\s]+)?(?:how many|what(?:'s| is| was) the (?:number|count) of|number of|count\b(?: of)?)\s+(gifts?|donations?|donors?|givers?|people|persons)(?:\s+(?:was|is|were|are|made up|in|behind|gave|gave to|made|did|does)(?:\s+(?:that|it|those|this|them|they|in it|that total|the total|to it))?)?(?:\s+(?:total|in all|altogether|then))?$/i;
const tidy = s => String(s || "").replace(/[’]/g, "'").replace(/[?.!]+\s*$/, "").replace(/\s+/g, " ").trim();

// "gifts" | "donors" when her words ask a count of the answer before; else null.
function readCount(text) {
  const m = tidy(text).match(COUNT);
  if (!m) return null;
  return /^(?:gift|donation)/i.test(m[1]) ? "gifts" : "donors";
}

// The answer before carries a figure over a period (orgTotal.js, a goal's raised): { source, words } or null.
function periodOf(prior) {
  const src = prior && prior.sources && prior.sources.raised;
  if (!src) return null;
  const words = prior.period && prior.period.words ? prior.period.words : null;
  return { source: src, words, cents: ((prior.parts || [])[0] || {}).cents };
}

// { line, answer? } or null (no period to keep: the caller reads the question whole).
async function countAnswer(what, prior, { orgId }) {
  const p = periodOf(prior);
  if (!p) return null;
  const rows = await require("../figures").allRows(orgId, p.source, {}).catch(() => null);
  if (!rows) return { line: "I couldn't read the gifts behind my last answer just now, so I won't guess a count." };
  // The gifts behind the figure, counted (a refund row is not a gift); the dollars are the figure already said.
  const { storedCentsOr0 } = require("../money/money");
  const counted = rows.filter(r => storedCentsOr0(r.amount) > 0);
  const gifts = counted.length;
  const donors = new Set(counted.map(r => r.donorId || `name:${r.name || r.detail || ""}`)).size;
  const cents = p.cents;
  const when = p.words ? ` ${p.words}` : "";
  const same = `The same gifts as my last answer${when ? `, the same period (${p.words.replace(/^(?:in|from|between)\s+/, "")})` : ""}.`;
  const line = what === "gifts"
    ? `${n(gifts)} ${gifts === 1 ? "gift" : "gifts"} made up the ${usd(cents)}${when}, from ${n(donors)} ${donors === 1 ? "giver" : "givers"}. ${same}`
    : `${n(donors)} ${donors === 1 ? "giver" : "givers"} gave the ${usd(cents)}${when}, in ${n(gifts)} ${gifts === 1 ? "gift" : "gifts"}. ${same}`;
  return { line, answer: { ...prior } };
}

// "List them" after a figure over a period: the gifts behind it, by giver (moreRows.js), with the period said.
async function listAnswer(prior, { query, orgId }) {
  const p = periodOf(prior);
  if (!p) return null;
  const out = await require("./moreRows").moreRows(prior, { query, orgId });
  if (!out) return null;
  return p.words ? { ...out, line: `${out.line} The period is my last answer's: ${p.words.replace(/^(?:in|from|between)\s+/, "")}.` } : out;
}

module.exports = { readCount, countAnswer, listAnswer, periodOf };
