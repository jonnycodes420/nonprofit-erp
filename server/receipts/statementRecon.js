// server/receipts/statementRecon.js · YEAREND-1 item 4. THE STATEMENTS BESIDE THE BOOKS, TO THE CENT.
//
// A director who is about to send 400 tax papers wants one thing first: do they add up to what we took in? The sum of
// the statements is set beside two figures she already has, and every dollar between them is named, one sentence each:
//   1. all giving dated in the year    givingBetween.js, the figure Reports and Finance's Transactions open
//   2. of that, posted to the ledger   ledgerStatus.js POSTED
// Each gift row of the year is put in exactly one place, so the sentences add up to the difference. What they don't
// explain is said as its own line (`unexplained`), never hidden. The people foot the same way: Reports' count of people
// who gave is the people on statements plus the people left out.
"use strict";
const N = { money: require("../../shared/numbers/money"), status: require("../../shared/numbers/ledgerStatus"), gb: require("../../shared/numbers/givingBetween") };
const { offStatement } = require("./statementTotals");

const usd = c => { const n = Math.round(Number(c) || 0); return (n < 0 ? "-$" : "$") + (Math.abs(n) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
const gifts = n => `${n.toLocaleString("en-US")} ${n === 1 ? "gift or refund" : "gifts and refunds"}`;
const people = n => `${n.toLocaleString("en-US")} ${n === 1 ? "person" : "people"}`;

// Each reason's sentence. `cents` is what the giving figure has and the statements don't (negative: the other way round).
const WORDS = {
  erased: (c, n) => `${usd(c)} in ${gifts(n)} from people since erased: in your totals as anonymous gifts, on no statement.`,
  no_name: (c, n) => `${usd(c)} in ${gifts(n)} that came with no name: in your totals, with nobody to send a statement to.`,
  deceased: (c, n) => `${usd(c)} in ${gifts(n)} from people marked deceased: in your totals, left off this run.`,
  sample: (c, n) => `${usd(c)} in ${gifts(n)} marked as samples: counted in the totals until you clear them, never on a statement.`,
  lost_dispute: (c, n) => `${usd(c)} in ${gifts(n)} lost to a card dispute: still on file as a gift, never on a statement.`,
  nothing_left: (c, n) => `${usd(c)} in ${gifts(n)} from people with nothing left to state after refunds.`,
  credit: (c, n) => `${usd(c)} in ${gifts(n)} tied to a soft or matching credit: recognition, not on a statement.`,
  scheduled: (c, n) => `${usd(-c)} in ${gifts(n)} dated later this year: on the statements, and in your totals from ${n === 1 ? "its" : "their"} day. ${n === 1 ? "That statement waits" : "Those statements wait"} until then to go out.`,
  not_chosen: (c, n) => `${usd(c)} in ${gifts(n)} from people who are not in this list.`,
};
const ORDER = ["erased", "no_name", "deceased", "nothing_left", "lost_dispute", "sample", "credit", "scheduled", "not_chosen"];

// `plan` is planYear's; `shownCents` the sum of the statements on the screen (the run's own papers), which can be behind
// the gifts as they are now. Returns the figures in cents and the sentences between them.
async function reconcile(query, orgId, plan, { today, shownCents = null } = {}) {
  const { year } = plan, from = `${year}-01-01`, to = `${year}-12-31`;
  const on = new Map();   // gift id -> cents on a statement in this list
  for (const e of plan.entries) for (const l of e.lines) on.set(l.id, l.amountCents);
  const elsewhere = new Set();
  for (const e of plan.all) if (!plan.entries.includes(e)) for (const l of e.lines) elsewhere.add(l.id);
  const left = new Map(plan.leftOut.map(x => [x.donorId, x.reason]));
  const rows = await query(
    `SELECT g.id, g.donor_id, ROUND(g.amount * 100)::bigint AS cents, g.type, g.is_sample, g.dispute_status, (d.deleted_at IS NOT NULL) AS trashed,
            ${N.money.MONEY("g")} AS money, ${N.status.POSTED("g")} AS posted
       FROM gifts g LEFT JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND g.date >= ? AND g.date <= ?`, [orgId, from, to]);
  const diff = new Map(), credits = { n: 0, cents: 0 }, waiting = { n: 0, cents: 0 };
  let given = 0, posted = 0, stated = 0;
  for (const r of rows) {
    const c = Number(r.cents) || 0;
    const counts = r.money === true && !r.trashed;
    const g = counts ? c : 0, s = on.get(r.id) || 0;
    given += g; stated += s;
    if (counts && r.posted === true) posted += c; else if (counts && c) { waiting.n++; waiting.cents += c; }
    if (offStatement(r) === "credit" && !r.trashed) { credits.n++; credits.cents += c; }
    if (g === s) continue;
    const why = s && !g ? "scheduled" : elsewhere.has(r.id) ? "not_chosen"
      : ["erased", "no_name", "deceased"].includes(left.get(r.donor_id)) ? left.get(r.donor_id)
      : offStatement(r) || (left.has(r.donor_id) ? "nothing_left" : "credit");
    const d = diff.get(why) || { n: 0, cents: 0 };
    d.n++; d.cents += g - s; diff.set(why, d);
  }
  const lines = ORDER.filter(k => diff.has(k)).map(k => ({ key: k, cents: diff.get(k).cents, gifts: diff.get(k).n, sentence: WORDS[k](diff.get(k).cents, diff.get(k).n) }));
  const shown = shownCents == null ? stated : shownCents;
  if (shown !== stated) lines.push({ key: "changed", cents: stated - shown, gifts: null,
    sentence: `${usd(Math.abs(stated - shown))} ${stated > shown ? "more" : "less"} on file now than on these statements: gifts changed since they were made. Make them again to bring them up to date.` });
  const figure = await N.gb.givingBetween(query, orgId, { from, to, today });
  const unexplained = figure.cents - (shown + lines.reduce((n, l) => n + l.cents, 0));
  if (unexplained) lines.push({ key: "unexplained", cents: unexplained, gifts: null, sentence: `${usd(unexplained)} is not explained by any of these. Don't send until it is: open the gifts for ${year} and look for a gift dated after today.` });
  // People: Reports' count of who gave, and where each of them is.
  const covered = plan.entries.reduce((n, e) => n + e.people.length, 0);
  const notChosen = plan.all.filter(e => !plan.entries.includes(e)).reduce((n, e) => n + e.people.length, 0);
  const inReports = new Set((await query(`SELECT DISTINCT g.donor_id AS id FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND d.deleted_at IS NULL AND d.erased_at IS NULL AND ${N.money.GIFT("g")} AND g.date >= ? AND g.date <= ? AND g.date <= ?`, [orgId, from, to, today])).map(r => r.id));
  const onPaper = new Set(plan.all.flatMap(e => e.people.map(p => p.id)));
  const outGave = [...inReports].filter(id => !onPaper.has(id)).length, later = [...onPaper].filter(id => !inReports.has(id)).length;
  const shared = covered - plan.entries.length;
  const peopleSentence = `Reports counts ${people(figure.givers)} who gave in ${year} so far. ${plan.entries.length.toLocaleString("en-US")} ${plan.entries.length === 1 ? "statement covers" : "statements cover"} ${people(covered)}`
    + (shared ? `, ${shared === 1 ? "one of them" : `${shared} of them`} on a household's statement beside the person it is addressed to` : "")
    + (notChosen ? `; ${people(notChosen)} who gave ${notChosen === 1 ? "is" : "are"} not in this list` : "")
    + (outGave ? `; ${people(outGave)} who gave ${outGave === 1 ? "is" : "are"} left out, listed below` : "")
    + (later ? `; ${people(later)} on a statement ${later === 1 ? "is" : "are"} not in Reports' count yet, because all they gave this year is dated later` : "") + ".";
  return {
    statementsCents: shown, givenCents: figure.cents, postedCents: posted, waitingCents: waiting.cents, unexplainedCents: unexplained, lines,
    people: { reports: figure.givers, covered, statements: plan.entries.length, notChosen, leftOut: outGave, later, foots: figure.givers === covered + notChosen + outGave - later, sentence: peopleSentence },
    givenSource: { key: "gifts", params: { from, to: to > today ? today : to } },
    sentence: lines.length ? `The statements add up to ${usd(shown)}. All giving dated in ${year} is ${usd(figure.cents)}. The difference, ${usd(figure.cents - shown)}, is:`
      : `The statements add up to ${usd(shown)}, exactly all the giving dated in ${year}.`,
    postedSentence: `Finance has ${usd(posted)} of ${year}'s giving posted to the ledger${waiting.n ? `. The other ${usd(waiting.cents)}, in ${gifts(waiting.n)}, is not posted: it is waiting to post, or is history from before this fiscal year` : ", all of it"}.`,
    creditSentence: credits.n ? `${credits.n.toLocaleString("en-US")} soft or matching ${credits.n === 1 ? "credit" : "credits"} (${usd(credits.cents)}) ${credits.n === 1 ? "is" : "are"} in neither figure: recognition, not money given.` : null,
  };
}

module.exports = { reconcile, usd };
