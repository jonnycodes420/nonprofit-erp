// shared/numbers/stakes.js · FIX-91 item 1. WHAT IS AT STAKE FOR MANY PEOPLE AT ONCE, EACH THE FIGURE ITS ROW OPENS.
//
// atStake.js says which figure a move's stake is; this reads that figure for everybody on the deck together, so the week's
// five can be picked by it (server/insights/weekFive.js) and nobody is passed over on a guess. The conditions are the
// sources' own, never a copy: countsInTotals (gifts), givingBetween (household-span), thankBacklog (unthanked) and
// the donor-open-ask source's own SQL. tests/insights.test.js §P91 holds each row to its figure, to the cent.
"use strict";
const AT = require("./atStake");
const { PERSON_COUNTS, COUNTS_ROW } = require("./countsInTotals");
const { IN_SPAN } = require("./givingBetween");
const { PERSON } = require("./households");
const { LAST_DATE } = require("./lastGift");
const { WAITING, AMOUNT } = require("./thankBacklog");

// moves: [{ donorId, figure }], the figure a move is about ("ask", "unthanked", else the year). Two reads whatever the
// number of moves (three more when somebody waits for a thank-you). → Map "donorId|figure" -> { cents, figure, source }.
async function stakesFor(query, orgId, asked, today) {
  const out = new Map();
  if (!asked.length) return out;
  const moves = asked.flatMap(m => [m, { donorId: m.donorId, figure: "year" }]);   // a kept row may say "year" where the deck now says more
  const ids = [...new Set(moves.map(m => m.donorId))];
  const thanks = [...new Set(moves.filter(m => m.figure === "unthanked").map(m => m.donorId))];
  const asks = [...new Set(moves.filter(m => m.figure === "ask").map(m => m.donorId))];
  const [rows, since, askSql] = await Promise.all([
    query(`SELECT d.id, d.household_id, LEFT(${LAST_DATE("d")}::text, 10) AS last_gift FROM donors d WHERE d.org_id = ? AND d.id = ANY(?::text[])`, [orgId, ids]),
    thanks.length ? require("./stewardStart").stewardStartFor(query, orgId) : null,
    asks.length ? require("../../server/figures").SOURCES["donor-open-ask"].sql(orgId, { donor: asks }) : null,
  ]);
  const people = new Map(rows.map(r => [r.id, { today, since, household: r.household_id || null, lastGift: r.last_gift || null }]));
  // The two spans each person may be read on: the last 12 months, and the 12 months up to their own last gift.
  const spans = { own: [], home: [] };
  for (const [id, at] of people) for (const figure of ["year", "lapsed"]) {
    if (figure === "lapsed" && !at.lastGift) continue;
    const p = AT.stakeSource({ donorId: id, figure }, at).params;
    (at.household ? spans.home : spans.own).push({ id, figure, of: at.household || id, from: p.from, to: p.to });
  }
  const parts = [], args = [];
  const span = (list, sql) => { if (!list.length) return; parts.push(sql); args.push(...["id", "figure", "of", "from", "to"].map(k => list.map(x => x[k])), orgId); };
  const W = `unnest(?::text[], ?::text[], ?::text[], ?::text[], ?::text[]) AS w(id, figure, of_id, from_day, to_day)`;
  const CENTS = `COALESCE(SUM(ROUND(g.amount * 100)), 0)::bigint AS cents`;
  span(spans.own, `SELECT w.id, w.figure, ${CENTS} FROM ${W} JOIN donors d ON d.id = w.of_id JOIN gifts g ON g.donor_id = d.id AND g.org_id = d.org_id
     WHERE d.org_id = ? AND ${PERSON_COUNTS("d")} AND g.date >= w.from_day AND g.date <= w.to_day AND ${COUNTS_ROW("g")} GROUP BY 1, 2`);
  span(spans.home, `SELECT w.id, w.figure, ${CENTS} FROM ${W} JOIN donors d ON d.household_id = w.of_id JOIN gifts g ON g.donor_id = d.id AND g.org_id = d.org_id
     WHERE d.org_id = ? AND ${PERSON("d")} AND ${IN_SPAN("g").replace("?", "w.from_day").replace("?", "w.to_day")} GROUP BY 1, 2`);
  if (thanks.length && since) {
    parts.push(`SELECT g.donor_id AS id, 'unthanked' AS figure, COALESCE(SUM(ROUND(ROUND(${AMOUNT("g")}::numeric, 2) * 100)), 0)::bigint AS cents
      FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id WHERE g.org_id = ? AND ${WAITING("g", "d")} AND g.donor_id = ANY(?::text[]) GROUP BY 1`);
    args.push(orgId, since, thanks);
  }
  if (asks.length) {
    // The figure's own rows, for these people together instead of one at a time.
    parts.push(`SELECT x.donor_id AS id, 'ask' AS figure, COALESCE(SUM(ROUND(x.amount * 100)), 0)::bigint AS cents
      FROM (${askSql.sql.replace("o.donor_id = ?", "o.donor_id = ANY(?::text[])")}) x GROUP BY 1`);
    args.push(...askSql.args);
  }
  const cents = new Map((parts.length ? await query(parts.join("\nUNION ALL\n"), args) : []).map(r => [`${r.id}|${r.figure}`, Number(r.cents) || 0]));
  const of = (id, figure) => cents.get(`${id}|${figure}`) || 0;
  for (const m of moves) {
    const key = stakeKey(m), at = people.get(m.donorId);
    if (out.has(key) || !at) continue;
    // The ask is a suggested one when no proposal is open, and a thank-you whose gifts were thanked since has none waiting:
    // the stake is then the giving it was worked out from. Nothing in the last 12 months: they have lapsed, and what is
    // at stake is their year up to their last gift, never "$0 a year of giving".
    let figure = ["ask", "unthanked"].includes(m.figure) && of(m.donorId, m.figure) ? m.figure : "year";
    if (figure === "year" && !of(m.donorId, "year") && at.lastGift) figure = "lapsed";
    out.set(key, { cents: of(m.donorId, figure), figure, source: AT.stakeSource({ donorId: m.donorId, figure }, at) });
  }
  return out;
}
const stakeKey = m => `${m.donorId}|${["ask", "unthanked"].includes(m.figure) ? m.figure : "year"}`;


module.exports = { stakesFor, stakeKey };
