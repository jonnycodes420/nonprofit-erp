// server/atlas/typedSums.js · ATLAS-27 item 1. ARITHMETIC ON THE AMOUNTS SHE TYPED.
//
// Jarvis (17 to 18 Dec, top fails 1, 6 and 7): "Annual Fund 2026 has raised $250 of its $20,000 goal. How much is left to
// raise?" and "Fundraising shows $2,659,246.62 and Finance shows $2,559,189.06. How much more…" went to the agent, which
// may not do sums (ATLAS-19) and had nothing to look up, so neither was answered. The numbers are in her question; the
// answer is arithmetic. Read in code before any model (firstReaders.js), worked by shared/numbers/compute.js in whole cents,
// and said with its working: "$19,750 is left to raise: $20,000 − $250."
//
//   read(text)   { kind: "typed_sums", op, amounts, labels, words } when her question holds two amounts and asks for what is
//                left, the difference, a share, or the two together; else null. A question about people ("who", "how
//                many donors") is never this: "gave between $1,000 and $5,000" is a filter, not a sum.
//   run(st, …)   the line, and a figure answer: the result, and each amount she typed. An amount she says a screen shows
//                (Fundraising, Finance, Reports, Home, Donors) and that equals, to the cent, a figure that screen reads
//                today opens that figure's rows. One that equals none is said to be used as typed.
"use strict";
const C = require("../../shared/numbers/compute");

const PEOPLE = /^\s*(?:who|whom|which|list|show|find|give me|how many)\b/i;
const OPS = [
  ["remaining", /\b(?:left(?: to (?:raise|go|get|reach))?|remain(?:s|ing)?|to go|still (?:need|to raise|short)|short of|how far (?:from|off|are we from)|away from)\b/i],
  ["percent", /\b(?:what|which)\s+(?:percent(?:age)?|share|portion|fraction)\b|\bpercent(?:age)? of\b|\bas a percent/i],
  ["difference", /\b(?:how much (?:more|less|higher|lower|bigger|smaller|greater|over|under)|difference|gap(?: between)?|how far apart|apart|by how much|off by)\b/i],
  ["add", /\b(?:together|combined|in total|add(?:ed)? up|plus|sum of|altogether)\b/i],
  ["subtract", /\b(?:minus|take away|subtract(?:ed)?|less)\b/i],
];
// Screens whose figures a typed amount may be: the word she used, and the figures that screen reads.
const SCREENS = /\b(fundraising|finance|reports?|home|donors?(?: tab)?|dashboard|board)\b/i;

// The word or two before an amount that say whose it is: "Fundraising shows $X" is Fundraising's.
function labelBefore(text, at) {
  const lead = text.slice(Math.max(0, at - 48), at);
  const m = /([A-Z][\w']*(?:\s+[A-Z][\w']*)?)(?:'s)?\s+(?:shows?|says?|reads?|has|is at|is|was|had|showed|lists?|reports?)\s*(?:a total of\s+)?$/.exec(lead);
  return m ? m[1] : null;
}

function read(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (!t || t.length > 400 || PEOPLE.test(t)) return null;
  const amounts = C.amountsIn(t);
  if (amounts.length < 2) return null;
  const hit = OPS.find(([, re]) => re.test(t));
  if (!hit) return null;
  const op = hit[0];
  if (op === "remaining" && amounts.length > 2) return several(t, amounts);
  if (op !== "add" && amounts.length !== 2) return null;
  const labels = amounts.map(a => labelBefore(t, a.at));
  // What is left: the goal is the amount after "of" ("$250 of its $20,000 goal") or the one beside the word goal or target;
  // the other is what was raised. With neither said, the larger is the goal.
  let order = amounts;
  if (op === "remaining") {
    const isGoal = a => /\bof\s+(?:its|the|our|their|a|an|this)?\s*$/i.test(t.slice(Math.max(0, a.at - 12), a.at))
      || /^\s*(?:goal|target)\b/i.test(t.slice(a.at + a.words.length, a.at + a.words.length + 10))
      || /\b(?:goal|target)\s+(?:of|is|was)\s*$/i.test(t.slice(Math.max(0, a.at - 16), a.at));
    const g = amounts.findIndex(isGoal);
    const goal = g >= 0 ? g : amounts[0].cents >= amounts[1].cents ? 0 : 1;
    order = [amounts[1 - goal], amounts[goal]];
  }
  if (op === "percent") {
    // "what percent of $20,000 is $250" and "$250 of $20,000, what percent": the whole is the amount after "of".
    const w = amounts.findIndex(a => /\bof\s+(?:its|the|our|their|a|an|this)?\s*$/i.test(t.slice(Math.max(0, a.at - 12), a.at)));
    const whole = w >= 0 ? w : amounts[0].cents >= amounts[1].cents ? 0 : 1;
    order = [amounts[1 - whole], amounts[whole]];
  }
  return { kind: "typed_sums", op, amounts: order.map(a => ({ cents: a.cents, words: a.words, label: labels[amounts.indexOf(a)] })), words: t };
}

// ATLAS-28: "A donor gave $10,000 toward a $29,750 goal. The campaign already had $5,000 from others. How much is left?" is one
// goal, named as the goal, and money that came in, each said to have come in. Anything less plain is left to the model.
const CAME_IN = /\b(?:gave|given|raised|had|has|have|received|got|brought in|donated|another|plus|and)\s*(?:already\s+|us\s+)?$/i;
function several(t, amounts) {
  const goals = amounts.filter(a => /^\s*(?:goal|target)\b/i.test(t.slice(a.at + a.words.length, a.at + a.words.length + 10)) || /\b(?:goal|target)\s+(?:of|is|was)\s*$/i.test(t.slice(Math.max(0, a.at - 16), a.at)));
  const inn = amounts.filter(a => a !== goals[0]);
  if (goals.length !== 1 || /\blast (?:year|month)\b/i.test(t) || !inn.every(a => CAME_IN.test(t.slice(Math.max(0, a.at - 24), a.at)))) return null;
  return { kind: "typed_sums", op: "remaining", amounts: [...inn, goals[0]].map(a => ({ cents: a.cents, words: a.words, label: null })), words: t };
}

// The figures a screen reads today that a typed amount may equal: { cents, label, source, sentence }.
async function screenFigures(get, query, orgId) {
  const yr = await require("./thisYear").yearSpan(query, orgId);
  const last = await require("./thisYear").yearSpan(query, orgId, -1);
  const cal = { from: `${yr.today.slice(0, 4)}-01-01`, to: yr.today };
  const asks = [["gifts-all", {}, "Every gift on file"], ["gifts", { from: yr.from, to: yr.today }, `Gifts ${yr.label}`],
    ["gifts", { from: last.from, to: last.to }, `Gifts ${last.label}`], ["gifts", cal, `Gifts in ${cal.from.slice(0, 4)} so far`], ["gifts-erased", {}, "Gifts of erased people"]];
  const out = [];
  for (const [key, params, label] of asks) {
    const qs = new URLSearchParams({ ...params, pageSize: "1" }).toString();
    const r = await get(`/figures/${key}/rows?${qs}`).catch(() => null);
    if (r && r.status < 300 && r.body && Number.isInteger(r.body.cents)) out.push({ cents: r.body.cents, label, source: { key, params }, sentence: r.body.sentence || "" });
  }
  return out;
}

const SAID = { remaining: "left to raise", difference: "the difference", percent: "the share", add: "together", subtract: "the result" };
async function run(st, { get, query, orgId }) {
  const many = st.op === "remaining" && st.amounts.length > 2;
  const b = many ? st.amounts[st.amounts.length - 1] : st.amounts[1];
  let a = st.amounts[0];
  if (many) for (const x of st.amounts.slice(1, -1)) a = C.compute({ op: "add", a: a.cents, b: x.cents });
  let sum = st.op === "add" ? { cents: a.cents } : C.compute({ op: st.op, a: a.cents, b: b.cents });
  if (st.op === "add") for (const x of st.amounts.slice(1)) sum = C.compute({ op: "add", a: sum.cents, b: x.cents });
  if (st.op === "add") sum.working = st.amounts.map(x => C.usd(x.cents)).join(" + ");
  if (many && sum.ok) sum.working = [b, ...st.amounts.slice(0, -1)].map(x => C.usd(x.cents)).join(` ${C.MINUS} `);
  if (!sum.ok && sum.why) return { line: `I can't work that out: ${sum.why}` };
  // Amounts she says a screen shows: matched to that screen's figure to the cent, or said to be used as typed.
  const named = st.amounts.filter(x => x.label && SCREENS.test(x.label));
  const figs = named.length ? await screenFigures(get, query, orgId).catch(() => []) : [];
  const parts = st.amounts.map((x, i) => {
    const f = x.label && SCREENS.test(x.label) ? figs.find(y => y.cents === x.cents) : null;
    const label = x.label ? `${x.label}${f ? `: ${f.label}` : ""}` : st.op === "remaining" ? (i < st.amounts.length - 1 ? "Raised so far, as you typed it" : "The goal, as you typed it") : `Amount ${i + 1}, as you typed it`;
    return { label, cents: x.cents, ...(f ? { source: f.source, definition: f.sentence } : {}), matched: !!f, named: !!(x.label && SCREENS.test(x.label)) };
  });
  const result = st.op === "percent" ? `${sum.percent}%` : C.usd(sum.cents);
  let line;
  if (st.op === "remaining") line = sum.over ? `That's past the goal: ${C.usd(sum.over)} more than it, ${sum.working}.` : `${result} is left to raise: ${sum.working}.`;
  else if (st.op === "difference") {
    const who = sum.larger ? (sum.larger === "a" ? a : b).label : null, other = sum.larger ? (sum.larger === "a" ? b : a).label : null;
    line = sum.larger == null ? `They're the same: ${C.usd(a.cents)} each, so the difference is $0.` : `${who && other ? `${who} shows ${result} more than ${other}` : `The difference is ${result}`}: ${sum.working}.`;
  } else if (st.op === "percent") line = `${C.usd(a.cents)} is ${result} of ${C.usd(b.cents)}: ${sum.working}, to one decimal place.`;
  else line = `${st.op === "add" ? "Together that's" : "That's"} ${result}: ${sum.working}.`;
  const unmatched = parts.filter(p => p.named && !p.matched);
  if (unmatched.length) line += ` ${unmatched.map(p => p.label).join(" and ")} ${unmatched.length === 1 ? "doesn't" : "don't"} equal a figure that screen shows today, so I used ${unmatched.length === 1 ? "it" : "them"} as you typed ${unmatched.length === 1 ? "it" : "them"}.`;
  else if (parts.some(p => p.matched)) line += " Each figure opens the gifts behind it.";
  // Includes clause (item 3): what the figures count, from the figure's own sentence, or that the amounts are hers.
  line += parts.some(p => p.matched) ? " Includes what each screen's figure includes, said under it." : " Includes only the amounts in your question; Steward looked nothing up.";
  const answer = { type: "figure", question: st.words, working: sum.working,
    parts: [{ label: SAID[st.op] ? `${SAID[st.op].charAt(0).toUpperCase()}${SAID[st.op].slice(1)}` : "Result", ...(st.op === "percent" ? { count: null, cents: null, percent: sum.percent } : { cents: sum.cents }) },
      ...parts.map(({ matched: _m, named: _n, ...p }) => p)] };
  if (st.op === "percent") answer.parts[0] = { label: "The share", count: sum.percent };
  return { line, answer };
}

module.exports = { read, run, screenFigures };
