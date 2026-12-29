// server/atlas/compareTwo.js · ATLAS-18 item 5. "WHICH WAS BETTER AND BY HOW MUCH?" COMPARES THE TWO FIGURES SAID.
//
// Jarvis (5 to 6 Dec): after two figures in one conversation, "Which was better and by how much?" was refused whole.
// The two figures are already answers in the conversation (the chain of her requests, read.atlas.follows, the walk
// listBack.js makes); nothing is computed again. The line states both, each with its period, and the difference in
// cents. With fewer than two figures behind it, it says so and how to ask.
"use strict";
const usd = c => require("../money/cents").formatCentsPlain(Math.round(Math.abs(c || 0)));
const tidy = s => String(s || "").toLowerCase().replace(/[’']/g, "'").replace(/[?.!]+\s*$/, "").replace(/\s+/g, " ").trim();

const ASK = /^(?:(?:so|and|ok(?:ay)?|well)[,\s]+)?(?:(?:which|what)(?: one| month| period| year)? (?:was|is|were|did|came out) (?:better|bigger|higher|larger|more|best|worse|lower|smaller|stronger|weaker)\b|(?:what(?:'s| is| was)|how (?:much|big) (?:was|is)) the difference\b|compare (?:them|the two|those|these|both)\b|how do (?:they|those|the two) compare\b|by how much\b)/;

function read(text, prior) {
  if (!prior || !prior.id) return null;
  const t = tidy(text);
  if (!t || t.length > 120 || !ASK.test(t)) return null;
  return { kind: "compare_two", follows: prior.id, words: String(text || "").trim() };
}

// A figure answer: one amount over a named period (orgTotal, lifetimeTotal, a person's period total).
function figureOf(a) {
  if (!a) return null;
  if (a.type === "figure" && Array.isArray(a.parts) && a.parts.length === 1 && Number.isInteger(a.parts[0].cents)) {   // cents, kept as a whole number
    const words = (a.period && a.period.words) || a.parts[0].label || "that figure";
    return { cents: a.parts[0].cents, words: String(words).replace(/\s*\([^)]*\)\s*$/, "").replace(/, [A-Z][a-z]{2} \d.*$/, "") };
  }
  return null;
}

async function figuresBack(query, orgId, requestId, parse, viewer, want = 2) {
  const out = [];
  let id = requestId ? String(requestId) : null;
  for (let back = 0; id && back < 12 && out.length < want; back++) {
    const [m] = await query(`SELECT id, read, donor_ids FROM voice_memos WHERE id=? AND org_id=? AND source LIKE 'atlas%' AND created_at > NOW() - INTERVAL '7 days'`, [id, orgId]);
    if (!m) break;
    const read = parse(m.read) || {};
    const at = read.atlas || {};
    for (const a of (await require("./whose").keptFor(viewer, orgId, m, parse)).answers.reverse()) { const f = figureOf(a); if (f && out.length < want) out.push(f); }
    if (at.threadEnd) break;
    id = at.follows || null;
  }
  return out;
}

async function run(st, { query, orgId, parse, viewer }) {
  const [b, a] = await figuresBack(query, orgId, st.follows, parse, viewer);   // newest first: b is the later question
  if (!a || !b) return { line: "I need two figures in this conversation to compare. Ask each one (\"How much did we raise in October?\", then \"And in November?\"), then ask me which was better." };
  const d = b.cents - a.cents;
  if (!d) return { line: `They were the same: ${usd(b.cents)} ${b.words} and ${usd(a.cents)} ${a.words}.` };
  const [hi, lo] = d > 0 ? [b, a] : [a, b];
  const pct = lo.cents > 0 ? `, ${Math.round((Math.abs(d) / lo.cents) * 1000) / 10}% more` : "";
  return { line: `Better: ${usd(hi.cents)} ${hi.words}, against ${usd(lo.cents)} ${lo.words}. The difference is ${usd(Math.abs(d))}${pct}. Both are the figures I gave you above, not counted again.` };
}

module.exports = { read, run, figureOf };
