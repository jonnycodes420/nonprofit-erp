// server/atlas/refundsAsk.js · ATLAS-20 item 1. REFUNDS ARE A FAMILY ATLAS COUNTS.
//
// Jarvis (night of 6 to 7 Dec, b338c03): "'How many gifts were refunds this year?' returns 0 while Finance shows 3
// refund rows totaling $130". Reproduced on staging (88b65ae, the walker): the question was refused as a request to
// refund ("I never charge, refund or change anything in Stripe"): the hard line read the word, not the question.
//
// Read in code before any model: a question (how many, how much, what, which, list, show, total) about refunds, with
// an optional period read the way a total's is (orgTotal.spanOf: a month, "this year", a range, in the org's day).
// The figure is shared/numbers/refunds.js refundsIn: refund rows, gifts refunded (each once) and money returned,
// the rows Finance lists. A request to make a refund stays refused (inContext/hardLines.js).
"use strict";
const norm = t => String(t || "").toLowerCase().replace(/[’‘`]/g, "'").replace(/[?!.]+\s*$/, "").replace(/\s+/g, " ").trim();

const ASK = /^(?:(?:and|so|ok|okay)[, ]+)?(?:how many|how much|what|which|list|show(?: me)?|give me|total|number of|count of|were there any|have (?:we|there) (?:had|been) any|did we (?:have|get|give|make|issue|do))\b/;
const ABOUT = /\brefund(?:s|ed)?\b/;
// The words that are the question, never the period.
const STRIP = /\b(?:how many|how much|what(?:'s| is| was| were| are)?|which|list|show(?: me)?|give me|total|the|our|of|number|count|gifts?|donations?|money|were|was|are|is|been|have|has|had|we|there|any|did|do|get|got|give|gave|make|made|issue|issued|refunds?|refunded|in total|all|back|returned|so far)\b/g;

function read(text) {
  const t = norm(text);
  if (!t || t.length > 120 || !ASK.test(t) || !ABOUT.test(t)) return null;
  // "Refund Margaret's gift" is a request, not a question (refused by the hard line); "refund rows" is a question.
  if (/^(?:please |can you |could you )?refund\b/.test(t)) return null;
  const rest = t.replace(STRIP, " ").replace(/[,]/g, " ").replace(/\s+/g, " ").trim();
  return { kind: "refunds", said: rest || null, words: String(text || "").trim() };
}

async function run(st, { query, orgId }) {
  const [o] = await query("SELECT * FROM orgs WHERE id=?", [orgId]);
  const today = require("../../shared/numbers/orgTime").orgToday(o || {});   // ORG_TZ_SEAM_OK: the org's today
  let s;
  if (st.span && st.span.from) s = { from: st.span.from, to: st.span.to > today ? today : st.span.to, words: st.span.words || "in those days" };   // ATLAS-22 item 4: "of that" is the answer before's days
  else if (!st.said || /^(?:ever|all time|all-time|lifetime|to date)$/.test(st.said)) s = { from: "0001-01-01", to: today, words: "on file, all time" };
  else {
    s = await require("./orgTotal").spanOf({ kind: "dates", said: st.said }, { org: o, today });
    if (s.cant) return { line: s.cant };
  }
  const RF = require("../../shared/numbers/refunds");
  const r = await RF.refundsIn(query, orgId, s.from, s.to);
  const usd = c => require("../money/cents").formatCentsPlain(Math.round(c));
  const rowsW = `${r.rows.toLocaleString("en-US")} refund ${r.rows === 1 ? "row" : "rows"}`;
  // ATLAS-22 item 5: the rows themselves, newest first (refunds.js refundRowsIn, the same rows refundsIn counts).
  const SHOWN = 10;
  const list = r.rows ? await RF.refundRowsIn(query, orgId, s.from, s.to, SHOWN) : [];
  const day = d => require("../../shared/numbers/orgTime").formatCivil(d);
  const each = list.map(x => `${day(x.date)}, ${x.name}, ${usd(x.cents)}${x.lost ? " taken by the bank" : ""}${x.of ? ` back on the ${usd(x.of.cents)} gift of ${day(x.of.date)}` : ""}`).join("; ");
  const rowsLine = list.length ? ` The ${r.rows > list.length ? `${list.length} newest` : r.rows === 1 ? "row" : "rows"}: ${each}${r.rows > list.length ? `; and ${r.rows - list.length} more` : ""}.` : "";
  const line = r.rows
    ? `${rowsW} ${s.words}, ${usd(r.cents)} returned, on ${RF.affectedWords(r.gifts)}.${rowsLine} Counted: each refund row is a gift's money going back out (a full refund or a part of one), the rows Finance lists; it comes off every total, and a refund is never a gift itself.`
    : `No refunds ${s.words}. Counted: refund rows, the rows Finance lists when money goes back out on a gift.`;
  return { line, link: { tab: "finance" }, answer: { type: "figure", topic: "refunds", count: r.rows, cents: r.cents, gifts: r.gifts, period: { from: s.from, to: s.to, words: s.words },
    // ATLAS-20b: a figure answer is drawn from its parts (AtlasAnswer.jsx); without them the panel had nothing to draw and fell over.
    parts: [{ label: `Refund rows ${s.words}`, count: r.rows }, { label: "Money returned", cents: Math.round(r.cents) }] } };
}

module.exports = { read, run };
