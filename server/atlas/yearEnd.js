// server/atlas/yearEnd.js · ATLAS-19 item 3. YEAR-END IS A FIGURE ATLAS KNOWS: THE YEAR-END CARD'S OWN.
//
// Jarvis (6 Dec, b338c03): "Year-end briefing ('I couldn't find year-end giving in Steward,' while the Dashboard has a
// Year-end card)." Reproduced on staging as the walker: "Brief me on year-end" went to a person's brief and found no
// one called "year-end"; "How's year-end going?" looked for a campaign called "year end".
//
// Read in code before any model: year-end (year end, yearend, the year-end season) with a question about how it is
// going, a brief, a status or a total, and no word that makes it a receipt, a statement, a letter or a goal (the goal
// readers answer a goal; the year-end statements are Receipts). The figure is the Year-end card's own read, GET
// /home/cards `yearEnd` (server/reports/homeCards.js: givingBetween since Nov 1, every fund, and last year by the
// same date; the card's goal bar when a running goal is named for year-end), run as the person asking.
"use strict";

const tidy = s => String(s || "").toLowerCase().replace(/[’']/g, "'").replace(/[?.!]+\s*$/, "").replace(/\s+/g, " ").trim();
const YE = /\byear[\s-]?end\b/;
const NOT_THIS = /\b(?:receipts?|statements?|letters?|tax|summar(?:y|ies) for donors|goal|target|close|closing|books|audit|need|needed|left|remaining|to go|short|percent|%)\b/;   // "how much more do we need for year-end" is the goal readers';
const ASKS = /\b(?:how(?:'s| is| are| was)?|where|brief|briefing|status|update|so far|going|doing|giving|raised|raise|total|tell me|catch me up|rundown|what(?:'s| is| about)|progress|look(?:ing|s)?|stand)\b/;

function read(text) {
  const t = tidy(text);
  if (!t || t.length > 160 || !YE.test(t) || NOT_THIS.test(t) || !ASKS.test(t)) return null;
  return { kind: "year_end", words: String(text || "").trim() };
}

const usd = c => require("../money/money").formatCentsPlain(Math.round(c || 0));

// { line, link, answer } for the step, or a line that says the card couldn't be read.
async function run(st, { get }) {
  const r = await get("/home/cards").catch(() => null);
  const ye = r && r.status < 300 && r.body ? r.body.yearEnd : null;
  if (!ye || ye.cents == null) return { line: "I couldn't read the Year-end card just now, so I won't guess. It's on Home and the Dashboard." };
  const label = ye.inSeason ? "Year-end so far" : "Year-end, last season";
  const span = `${ye.inSeason ? "since" : "from"} Nov 1${ye.inSeason ? "" : " to Dec 31"}`;
  const line = `${label}: ${usd(ye.cents)} given ${span}, every fund, the Year-end card on Home and the Dashboard. Last year by this date: ${usd(ye.lastCents)}.`
    + `${ye.inSeason && ye.daysLeft > 0 ? ` ${ye.daysLeft} ${ye.daysLeft === 1 ? "day" : "days"} left in the year.` : ""}${ye.goal && ye.goal.sentence ? ` ${ye.goal.sentence}` : ""}`;
  return {
    line, link: { tab: "home" },
    answer: { type: "figure", topic: "year_end", parts: [{ label, cents: ye.cents, source: ye.source }, { label: "Last year by this date", cents: ye.lastCents, source: ye.lastSource }],
      sources: { yearEnd: ye.source, lastYear: ye.lastSource }, period: { from: ye.from, to: ye.to, words: `${span}, ${ye.from.slice(0, 4)}` } },
  };
}

module.exports = { read, run };
