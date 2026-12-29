// tests/atlas-eval/arith-cases.js · ATLAS-27 item 6. THE ARITHMETIC A DIRECTOR DOES EVERY DAY, ASKED OF THE WALK ORG.
//
// Jarvis's prompts of 17 to 18 December, then three shapes of each kind: remainder, difference, percent, strict threshold,
// inclusive threshold, a period-labelled list, and two more (a sum, and a remainder on a fetched figure). What is true is
// worked out here from walk-rows.json, never by Steward. As walk-cases.js, and also:
//   working   the working line must be said, exactly ("$20,000 − $250")
//   includes  the answer ends with what its total includes
//   namesAre  exactly these people, by name, in any order, and the list behind it is that many
//   excludes  none of these ids is in the list behind the answer
//   amountOf  { id, cents, label }: that person's card reads this amount, labelled with its period, and no lifetime
//   facts     a brief's facts must hold each of these
//   lines     exactly this many lines were said
//   noNames   none of these names may appear
"use strict";
const ROWS = require("./walk-rows.json");
const MINUS = "−";

module.exports = function arithCases(walk, { F, find, fig, usd }) {
  const T = walk.truth, today = walk.today;
  const credit = /^\s*(soft credit|matching gift credit)\s*$/i;
  const money = ROWS.gifts.map(([id, donor, cents, date, type]) => ({ id, donor, cents, date, type })).filter(g => T.live.has(g.donor) && !credit.test(g.type) && g.date <= today);
  const gaveIn = (id, from, to) => money.filter(g => g.donor === id && g.date >= from && g.date <= to).reduce((n, g) => n + g.cents, 0);
  const people = [...T.live.values()].filter(d => !d.erased);
  const fy = T.fy, cal = { from: "2026-01-01", to: today < "2026-12-31" ? today : "2026-12-31" };
  // One person filed as several records (one name, one email) is one row, their records added up (ATLAS-24/26). The thresholds
  // below are ones where adding them up or not gives the same people (Ledger Recheck Two is four records of $1,030).
  const folded = new Map();
  for (const d of people) { const k = `${d.name.toLowerCase()}|${d.email || d.id}`; const x = folded.get(k) || { name: d.name, ids: [] }; x.ids.push(d.id); folded.set(k, x); }
  const over = (s, cents, strict) => [...folded.values()].filter(x => { const c = x.ids.reduce((n, id) => n + gaveIn(id, s.from, s.to), 0); return money.some(g => x.ids.includes(g.donor) && g.date >= s.from && g.date <= s.to) && (strict ? c > cents : c >= cents); }).map(x => x.name).sort();
  const erased = [...T.live.values()].filter(d => d.erased), erasedCents = money.filter(g => erased.some(d => d.id === g.donor)).reduce((n, g) => n + g.cents, 0);
  const fen = T.fenwick.id, wren = people.find(d => d.name === "Wrenfield Trust").id;
  const fyRaised = T.between(fy.from, fy.to), lastRaised = T.between(T.last.from, T.last.to);
  const pct = (a, b) => { const t = Math.floor((a * 2000 + b) / (2 * b)); return `${Math.floor(t / 10)}${t % 10 ? `.${t % 10}` : ""}%`; };   // one decimal, half up, in integers
  const span = s => `${s.from}..${s.to}`;
  const give = s => [F("gave", "between", span(s))];
  const look = (s, op, v) => [find([...give(s), F("gave_total", op, v)])];
  const thisFy = fig("raised", { period: "this_year" }), allTime = fig("raised", { period: "all_time" }), lastFy = fig("raised", { period: "last_year" });
  const fyLabel = /this fiscal year|Jul 1, \d{4}/;
  return [
    // Jarvis's own (F1 to F3, F6 to F9)
    { id: 101, text: "Annual Fund 2026 has raised $250 of its $20,000 goal. How much is left to raise?", says: ["$19,750"], working: `$20,000 ${MINUS} $250`, includes: true, ideal: [] },
    { id: 102, text: "Annual Fund 2026 has raised $1,234 of its $5,678 goal. How much is left to raise?", says: ["$4,444"], working: `$5,678 ${MINUS} $1,234`, includes: true, ideal: [] },
    { id: 103, text: "Fundraising shows $2,659,246.62 and Finance shows $2,559,189.06. How much more is Fundraising showing?", says: ["$100,057.56"], working: `$2,659,246.62 ${MINUS} $2,559,189.06`, includes: true, ideal: [] },
    { id: 104, text: "What is the $233 erased line, which gifts, is it in our totals?", says: [usd(erasedCents), String(erased.length)], basis: /on file outside every total.*the same on Finance/, noNames: erased.map(d => d.name), ideal: [] },
    { id: 105, text: "How much did Fenwick Holdings and Wrenfield Trust give this fiscal year?", cards: [fen, wren], ideal: [find([F("name", "contains", "Fenwick")]), find([F("name", "contains", "Wrenfield")])] },
    { id: 106, after: 105, text: "What about the other one?", asks: true, ideal: [] },
    { id: 107, text: "Brief me on Fenwick Holdings", facts: [/has given \$146,425/, /\$26,175 of it this fiscal year/, /most recently/, /98 gifts are not yet thanked/, /Thank them first/], ideal: [] },
    { id: 108, text: "How are we doing against budget this year?", lines: 1, basis: /Finance › Budgets/, ideal: [] },
    // remainder
    { id: 111, text: "We've raised $3,250 of our $12,000 match. How much is left?", says: ["$8,750"], working: `$12,000 ${MINUS} $3,250`, ideal: [] },
    { id: 112, text: "The gala goal is $45,000 and we have $38,725.50. How much is left to go?", says: ["$6,274.50"], working: `$45,000 ${MINUS} $38,725.50`, ideal: [] },
    { id: 113, text: "How much more do we need to reach $300,000 this fiscal year?", says: [usd(Math.max(0, 30000000 - fyRaised))], ideal: [thisFy, ["compute", { op: "remaining", a: "f1", b: "$300,000" }]] },
    // difference
    { id: 121, text: "What's the difference between $12,500 and $9,875.50?", says: ["$2,624.50"], working: `$12,500 ${MINUS} $9,875.50`, ideal: [] },
    { id: 122, text: "Reports says $48,210 and QuickBooks says $47,960. What's the gap?", says: ["$250"], working: `$48,210 ${MINUS} $47,960`, ideal: [] },
    { id: 123, text: "How much more did we raise last fiscal year than this fiscal year so far?", says: [usd(Math.abs(lastRaised - fyRaised))], ideal: [lastFy, thisFy, ["compute", { op: "difference", a: "f1", b: "f2" }]] },
    // percent
    { id: 131, text: "What percent of $20,000 is $5,000?", says: ["25%"], ideal: [] },
    { id: 132, text: "We have $2,617.50 of a $26,175 goal. What percent is that?", says: ["10%"], ideal: [] },
    { id: 133, text: "What share of all-time giving came in this fiscal year?", says: [pct(fyRaised, T.allTime)], ideal: [allTime, thisFy, ["compute", { op: "percent", a: "f2", b: "f1" }]] },
    // strict threshold
    { id: 141, text: "How many donors gave more than $1,000 in 2026?", namesAre: over(cal, 100000, true), excludes: [wren], basis: /strictly more than \$1,000.*\$1,000 itself is left out/, ideal: look(cal, "over", "1000") },
    { id: 142, text: "Who gave over $5,000 this fiscal year?", namesAre: over(fy, 500000, true), basis: /strictly more than \$5,000/, ideal: look(fy, "over", "5000") },
    { id: 143, text: "Which donors gave above $500 this fiscal year?", namesAre: over(fy, 50000, true), basis: /strictly more than \$500/, ideal: look(fy, "over", "500") },
    // inclusive threshold
    { id: 151, text: "How many donors gave at least $1,000 in 2026?", namesAre: over(cal, 100000, false), basis: /\$1,000 or more.*\$1,000 itself counts/, ideal: look(cal, "at_least", "1000") },
    { id: 152, text: "Who gave $5,000 or more this fiscal year?", namesAre: over(fy, 500000, false), basis: /\$5,000 itself counts/, ideal: look(fy, "at_least", "5000") },
    { id: 153, text: "Which donors gave $500 and up this fiscal year?", namesAre: over(fy, 50000, false), basis: /\$500 itself counts/, ideal: look(fy, "at_least", "500") },
    // a period-labelled list
    { id: 161, text: "Who gave more than $10,000 this fiscal year?", namesAre: over(fy, 1000000, true), amountOf: { id: fen, cents: gaveIn(fen, fy.from, fy.to), label: fyLabel }, ideal: look(fy, "over", "10000") },
    { id: 162, text: "Who gave more than $1,000 in 2026?", namesAre: over(cal, 100000, true), amountOf: { id: fen, cents: gaveIn(fen, cal.from, cal.to), label: /Gave / }, ideal: look(cal, "over", "1000") },
    { id: 163, text: "List everyone who gave at least $20,000 this fiscal year", namesAre: over(fy, 2000000, false), amountOf: { id: fen, cents: gaveIn(fen, fy.from, fy.to), label: fyLabel }, ideal: look(fy, "at_least", "20000") },
    // two more: a sum, and a share of a fetched figure
    { id: 171, text: "What's $1,250.75 plus $3,749.25?", says: ["$5,000"], working: "$1,250.75 + $3,749.25", ideal: [] },
    { id: 172, text: "What share of this fiscal year's giving is $26,175?", says: [pct(2617500, fyRaised)], ideal: [thisFy, ["compute", { op: "percent", a: "$26,175", b: "f1" }]] },
  ].map(c => ({ org: "walk", ...c }));
};
