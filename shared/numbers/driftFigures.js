// shared/numbers/driftFigures.js · LEDGER-1 item 3. DRIFT'S HEADING IS ITS ROWS, ADDED.
//
// The fleet (29 Nov) read Drift's heading at "16 past their pattern and 27 early signs" (43) and
// "$26,185 at risk" while the rows below held 40 people whose usual gifts summed to $22,185. The
// heading counted everyone drifting; the list left out the people someone reached in the last 30
// days (handled, HANDLED_SNOOZE_DAYS). Now the heading's counts and its at-risk figure are worked
// out from the very rows the list shows, and the people left off are their own labelled line.
//
// In: the drift map's entries (drift.js computeDriftForDonors). Out:
//   listed    { high, medium } the rows the list shows (drifting, not handled), each kind
//   atRiskCents  the listed high-confidence rows' usual gifts, added (the heading's figure)
//   handled   { n, cents } drifting people reached recently: still at risk, not listed
"use strict";

const cents = v => Math.round((Number(v) || 0) * 100);

function driftFigures(entries) {
  const drifting = [...(entries || [])].filter(a => a && a.state === "drifting");
  const listed = drifting.filter(a => !a.handled), handled = drifting.filter(a => a.handled);
  const high = listed.filter(a => a.confidence === "high"), medium = listed.filter(a => a.confidence === "medium");
  const atRiskCents = high.reduce((s, a) => s + cents(a.usualGift), 0);
  const handledHigh = handled.filter(a => a.confidence === "high");
  return {
    high, medium, listed,
    atRiskCents,
    handled: { n: handled.length, high: handledHigh.length, cents: handledHigh.reduce((s, a) => s + cents(a.usualGift), 0) },
  };
}

// "3 more past their pattern were reached in the last 30 days ($4,000 usually given); they're off the list until then."
function handledWords(h, days = 30) {
  if (!h || !h.n) return null;
  const usd = c => "$" + Math.round(c / 100).toLocaleString("en-US");
  return `${h.n.toLocaleString("en-US")} more ${h.n === 1 ? "person who has drifted was" : "people who have drifted were"} reached in the last ${days} days${h.cents ? ` (${usd(h.cents)} usually given)` : ""}; ${h.n === 1 ? "they are" : "they are"} off this list and out of its total until then.`;
}

module.exports = { driftFigures, handledWords };
