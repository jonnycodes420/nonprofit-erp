// server/atlas/periodWords.js · ATLAS-13 items 1 and 4. EVERY PERIOD ATLAS COUNTS IN, SAID IN WORDS.
//
// The walk (27 Nov) heard Atlas mix fiscal and calendar years: "LYBUNT …
// gave $1,540 last fiscal year" with no year named, "Lapsed" counted in
// rolling months beside a fiscal LYBUNT, and "lapsed in 2025" answered with
// today's rolling list. A count is only one count when its period is said, so
// every answer about lapsed, LYBUNT, SYBUNT, retention or a total names its
// span here, from the span the report itself used (never worked out again).
//
//   fiscalWords(span)   "fiscal year 2026–27, July to June" (or "fiscal year
//                       2026, January to December" for a calendar-year org)
//   spanWords(from, to) "Nov 29, 2025 to Nov 28, 2026"
//   rollingWords(today) "the 12 months to Nov 28, 2026"
// `span` is { from|start, to|end } as civil dates; its label is the house
// label (shared/numbers/fiscalYear.js yearStarting chartLabel).
"use strict";

const FY = require("../../shared/numbers/fiscalYear");
const LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const isDay = d => /^\d{4}-\d{2}-\d{2}$/.test(String(d || "").slice(0, 10));
const dayWords = d => (isDay(d) ? `${SHORT[Number(String(d).slice(5, 7)) - 1]} ${Number(String(d).slice(8, 10))}, ${String(d).slice(0, 4)}` : "");

// The fiscal year a span is, named: "fiscal year 2026–27, July to June".
function fiscalWords(span) {
  const from = String((span && (span.from || span.start)) || "").slice(0, 10);
  if (!isDay(from)) return null;
  const sm = Number(from.slice(5, 7)), y = Number(from.slice(0, 4));
  const fy = FY.yearStarting(y, sm);
  const endM = sm === 1 ? 12 : sm - 1;
  return `fiscal year ${fy.chartLabel.replace(/^FY /, "")}, ${LONG[sm - 1]} to ${LONG[endM - 1]}`;
}
// "fiscal year 2026–27 (July to June)": the same name for the middle of a sentence.
const fiscalName = span => { const w = fiscalWords(span); return w ? w.replace(/, (\w+ to \w+)$/, " ($1)") : null; };
const spanWords = (from, to) => `${dayWords(from)} to ${dayWords(to)}`;
const rollingWords = today => `the 12 months to ${dayWords(today)}`;

module.exports = { fiscalWords, fiscalName, spanWords, rollingWords, dayWords, LONG, SHORT };
