// server/atlas/agent/basis.js · AGENT-6. WHAT A MONEY ANSWER COUNTS, AND OVER WHAT DAYS.
//
// Jarvis (16 Dec, the walk org): a total with no basis can't be checked against Finance. Every figure the agent shows
// carries two lines written here, never by the model: its period, in words, and its basis. They are worked out from the
// figure's own source, so they can't say something the rows behind it don't. When the number is one Finance prints too,
// the basis names that figure.
"use strict";
const { day } = require("./words");

const GIFTS = "Gifts dated in this period, refunds taken off, matching and soft credits left out.";
const ALL_GIFTS = "Every gift on file, with or without a date, refunds taken off, matching and soft credits left out.";
const LIFETIME = today => `Lifetime is every gift on file to ${day(today)}, refunds taken off, matching and soft credits left out.`;
const SEVERAL = " Someone filed as more than one record is shown once, with those records added up.";

// { from, to } in words: one day, a stretch, or everything to a day.
function spanWords(from, to, today) {
  const end = !to || to > today ? today : to;
  if (!from || from <= "1900-01-01") return `All time, to ${day(end)}`;
  return from === to ? day(from) : `${day(from)} to ${day(end)}`;
}

const planOf = p => { try { return JSON.parse(p.plan) || {}; } catch { return {}; } };
// The period a figure's own source reads. `span` is the one the caller worked out, when the source doesn't hold it.
function periodOf(source, span, today) {
  const { key = "", params: p = {} } = source || {};
  if (span) return spanWords(span.from, span.to, today);
  if (key === "bunt") return `Gave ${spanWords(p.prevFrom, p.prevTo, today)}, and nothing since ${day(p.from)}`;
  if (key === "gifts-all" || /^donor-(?:lifetime|largest)/.test(key)) return spanWords(null, null, today);
  if (p.from || p.to) return `${spanWords(p.from, p.to, today)}${p.prevFrom ? `, against ${spanWords(p.prevFrom, p.prevTo, today)}` : ""}`;
  if (p.since) return `Since ${day(p.since)}`;
  return `As of today, ${day(today)}`;
}

// Finance's own figure for the same rows, when there is one: every gift on file, or the fiscal year so far
// (shared/numbers/allGifts.js and financeBasis.js read the rule these figures read).
const fiscalStart = (today, month) => { const m = String(month || 1).padStart(2, "0"), y = Number(today.slice(0, 4)) - (today.slice(5, 7) < m ? 1 : 0); return `${y}-${m}-01`; };
function financeName(source, span, { today, fyMonth }) {
  const { key = "", params: p = {} } = source || {}, plan = key === "ask" ? planOf(p) : null;
  if (plan && (plan.metric !== "raised" || plan.kind === "who" || p.cell !== "cur" || Object.keys(plan.filters || {}).length)) return "";
  if (key === "gifts-all") return " The same number as Finance's All gifts on file.";
  if (!plan && !(key === "gifts" && Object.keys(p).every(k => ["from", "to", "order"].includes(k)))) return "";
  const s = span || p;
  return s.from === fiscalStart(today, fyMonth) && s.to >= today ? " The same number as Fundraising on Finance, this fiscal year." : "";
}

function basisOf(f, span, ctx) {
  const { key = "", params: p = {} } = f.source || {}, plan = key === "ask" ? planOf(p) : null;
  const gifts = f.kind === "money" && (["gifts", "giving-difference", "giving-moves"].includes(key) || (plan && plan.metric === "raised"));
  const what = key === "gifts-all" ? ALL_GIFTS : gifts ? GIFTS : String(f.definition || "").trim();
  return `${what}${plan && p.cell === "top" ? SEVERAL : ""}${financeName(f.source, span, ctx)}`;
}

// What the amounts on people's rows are, when people are shown.
const peopleBasis = ({ today, lifetime, windows, several }) => [lifetime ? LIFETIME(today) : null,
  ...windows.map(w => `Gave is gifts dated in the period (${w}), refunds taken off, matching and soft credits left out.`), several ? SEVERAL.trim() : null].filter(Boolean).join(" ");
// A sentence with an amount no figure or row stands behind: what any amount on a person's record is.
const recordBasis = today => `Amounts are from the record as of ${day(today)}: gifts on file, each refund taken off.`;

module.exports = { spanWords, periodOf, basisOf, peopleBasis, recordBasis, GIFTS };
