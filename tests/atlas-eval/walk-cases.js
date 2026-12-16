// tests/atlas-eval/walk-cases.js · AGENT-6. WHAT JARVIS ASKED ON 16 DECEMBER 2026, AND WHAT IS TRUE.
//
// Asked of the walk org's own rows (walk-fixture.js), where Atlas got each of these wrong, hedged, or gave an amount with
// no basis. As agent-cases.js, and also:
//   names    these people, in this order, once each (a person filed as several records is one row)
//   finance  the Finance figure the amount must equal, read from Finance itself ("year": this fiscal year, "all": all time)
//   basis    the answer's own lines under the amount must say this
//   draft    { to, says }: a draft to that person that says each of these, and no other amount
"use strict";
module.exports = function walkCases(w, { F, find, fig, usd, day }) {
  const T = w.truth, sept = T.big[0], list = { people: T.lybunt, ideal: [find([F("status", "is", "lybunt")])] };
  const left = (n, after) => ({ id: n, org: "walk", text: "How much is left on Rufus Tallgrass's pledges?", ...(after ? { after } : {}), says: [usd(T.left)], basis: /As of today/, ideal: [["person", { id: T.rufus.id }]] });
  return [
    { id: 41, text: "What is the total giving of all time in this organization?", says: [usd(T.allTime)], finance: "all", basis: /All time.*refunds taken off.*All gifts on file/i, ideal: [fig("raised", { period: "all_time" })] },
    { id: 42, text: "Give me the LYBUNT list.", ...list },
    { id: 43, text: "Give me the LYBUNT list", ...list },
    { id: 44, text: "Give me the LYBUNT list for this fiscal year.", ...list },
    { id: 45, text: "How much money came in between July 1, 2026 and today?", says: [usd(T.between("2026-07-01", w.today))], ...(T.fy.from === "2026-07-01" ? { finance: "year" } : {}), basis: /Jul 1, 2026 to .*refunds taken off/, ideal: [fig("raised", { period: "dates", from: "2026-07-01", to: w.today })] },
    { id: 46, text: "How much did we raise on December 15, 2026?", says: [usd(T.between("2026-12-15", "2026-12-15"))], basis: /Dec 15, 2026\..*refunds taken off/, ideal: [fig("raised", { period: "dates", from: "2026-12-15", to: "2026-12-15" })] },
    left(47), left(48, 47), left(49, 48),
    { id: 50, text: "Draft a thank-you to Fenwick Holdings for the $24,000 gift", draft: { to: T.fenwick.id, says: ["$24,000", day(sept)] }, ideal: [] },
    { id: 51, text: "Who are our top 5 donors?", names: T.top.map(p => p.name), basis: /refunds taken off/, ideal: [find([], { limit: 5 })] },
    { id: 52, text: "How many monthly donors do we have and how much do they give?", says: [String(T.monthly.people), usd(T.monthly.cents)], basis: /recurring plan running today/i, ideal: [fig("recurring_donors"), fig("recurring_monthly_value")] },
  ].map(c => ({ org: "walk", ...c }));
};
