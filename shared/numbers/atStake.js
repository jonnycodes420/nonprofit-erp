// shared/numbers/atStake.js · FIX-67 item 3. WHAT IS AT STAKE ON A MOVE, AND THE ORDER IT PUTS THE FIVE IN.
//
// Jarvis, 17-18 Dec: This week's five read Wrenfield $1,000, Marguerite $320, Test Household $300, Fenwick $26,175,
// Ledger $2,686. Three things made that order. The five were drawn by the people she owns first, then kept in the order
// they were stored, so a person brought in after a Done or a Not now sat last whatever their money; and the stake shown
// (fiveStake.js, to today) was not the stake ranked (Insights' 12 months to the last gift in the file). A person who
// lapsed had $0 "a year of giving", and a gift waiting for thanks was ranked by the year, not by the gift.
//
// One rule now. A move's stake is its own money:
//   ask        a major gift's open ask (the top of its range)
//   unthanked  a thank-you move: the gifts waiting to be thanked (what is left of them after refunds)
//   year       anyone giving now: the last 12 months of giving
//   lapsed     anyone with nothing in the last 12 months: the 12 months up to their own last gift, their annual amount
// and the five on screen are in that order, largest first; a Planned move (a sign, never money) comes after every move
// with money (HOME-3). Who she owns decides who is drawn into the five, never the order they are shown in.
//
// `stakeOf` is the in-memory guess the deck can afford for every move (it picks the five); `stakeSource` names the
// figure source each shown row reads (server/insights/fiveStake.js), so the number on screen opens its rows; `byStake`
// is the one order. The server reads this; nothing here touches a database.
"use strict";

const FIGURES = Object.freeze(["ask", "unthanked", "year", "lapsed"]);
const WORDS = Object.freeze({ ask: "the ask", unthanked: "not yet thanked", year: "a year of giving", lapsed: "a year of giving, to their last gift" });

// move: a deck move ({ kind, ask, cents }); unit: its giving unit ({ l12Cents, p12Cents }). → { cents, figure }.
function stakeOf(move, unit) {
  const m = move || {}, u = unit || {};
  if (m.kind === "major_slipping" && m.ask && Number(m.ask.cents) > 0) return { cents: Number(m.ask.cents), figure: "ask" };
  if (m.kind === "thank" && Number(m.cents) > 0) return { cents: Number(m.cents), figure: "unthanked" };
  const l12 = Math.max(0, Number(u.l12Cents) || 0);
  if (l12 > 0) return { cents: l12, figure: "year" };
  return { cents: Math.max(0, Number(u.p12Cents) || 0), figure: "lapsed" };
}

const addDays = (day, n) => new Date(Date.parse(String(day).slice(0, 10) + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

// The figure source a row's stake reads. row: { donorId, figure }; at: { today, since (the day the org started with
// Steward, for unthanked), household (the person's household id or null), lastGift (their last gift's day, for lapsed) }.
function stakeSource(row, at) {
  const a = at || {};
  const span = (from, to) => (a.household ? { key: "household-span", params: { household: a.household, from, to } }
    : { key: "gifts", params: { donor: row.donorId, from, to } });
  if (row.figure === "ask") return { key: "donor-open-ask", params: { donor: row.donorId } };
  if (row.figure === "unthanked" && a.since) return { key: "unthanked", params: { since: a.since, donor: row.donorId, measure: "sum" } };
  if (row.figure === "lapsed" && a.lastGift) return span(addDays(a.lastGift, -364), String(a.lastGift).slice(0, 10));
  return span(addDays(a.today, -364), a.today);
}

// The one order: every move with money before a Planned one, then the stake, largest first, then the order they came in.
function byStake(a, b) {
  return (!!a.planned - !!b.planned) || ((Number(b.stakeCents) || 0) - (Number(a.stakeCents) || 0)) || ((a.n ?? a.rank ?? 0) - (b.n ?? b.rank ?? 0));
}

// THREAD-4 · what rides on a list of moves: the sum of each one's stake, in whole cents (the morning email's "$X rides
// on today" over Home's five, the same rows Home shows).
function stakeTotal(rows) {
  let cents = 0;
  for (const r of rows || []) if (Number.isInteger(r && r.stakeCents)) cents += r.stakeCents;
  return cents;
}
module.exports = { FIGURES, WORDS, stakeOf, stakeSource, byStake, addDays, stakeTotal };
