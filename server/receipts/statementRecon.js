// server/receipts/statementRecon.js · YEAREND-1 item 4. THE STATEMENTS BESIDE THE BOOKS, TO THE CENT.
//
// A director who is about to send 400 tax papers wants one thing first: do they add up to what we took in? The sum of
// the statements is set beside two figures she already has, and every dollar between them is named, one sentence each:
//   1. all giving dated in the year    givingBetween.js, the figure Reports and Finance's Transactions open
//   2. of that, posted to the ledger   ledgerStatus.js POSTED
// Each gift row of the year is put in exactly one place, so the sentences add up to the difference. What they don't
// explain is said as its own line (`unexplained`), never hidden.
// YEAREND-2: each line carries its amount as it adds up (a gift dated later this year comes off, so it is -$11.00, never
// "$11.00"), and the gifts or statements behind it, which sum to it. What a person left out gave is read from the same
// rows (`leftCents`), so "Left out, and why" can't say another figure. The people foot the same way: Reports' count of people
// who gave is the people on statements plus the people left out.
"use strict";
const { add, bookRows, giversIn } = require("../../shared/numbers/statementYear");
const { givingBetween } = require("../../shared/numbers/givingBetween");
const { offStatement } = require("./statementTotals");

const usd = c => { const n = Math.round(Number(c) || 0); return (n < 0 ? "-$" : "$") + (Math.abs(n) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
const gifts = n => `${n.toLocaleString("en-US")} ${n === 1 ? "gift or refund" : "gifts and refunds"}`;
const people = n => `${n.toLocaleString("en-US")} ${n === 1 ? "person" : "people"}`;
const ROWS = 500;   // rows sent for one line; the rest are one row with their sum, so a line always foots

// Each reason's sentence. The line's `cents`, shown beside it, is what the giving figure has and the statements don't
// (negative: the other way round).
const WORDS = {
  erased: n => `${gifts(n)} from people since erased: on Finance's erased line, in no total and on no statement.`,
  no_name: n => `${gifts(n)} that came with no name: in your totals, with nobody to send a statement to.`,
  deceased: n => `${gifts(n)} from people marked deceased: in your totals, left off this run.`,
  sample: n => `${gifts(n)} marked as samples: counted in the totals until you clear them, never on a statement.`,
  lost_dispute: n => `${gifts(n)} lost to a card dispute: still on file as a gift, never on a statement.`,
  nothing_left: n => `${gifts(n)} from people with nothing left to state after refunds.`,
  credit: n => `${gifts(n)} tied to a soft or matching credit: recognition, not on a statement.`,
  property: n => `${gifts(n)} of property: in your totals at the value on file, described on the statements with no value.`,
  no_description: n => `${gifts(n)} from people whose gift of property has no description yet: their statements wait for it.`,
  no_letters: n => `${gifts(n)} from people whose name has letters Steward can't print yet: in your totals, left off this run.`,
  no_letters_address: n => `${gifts(n)} from people whose address has letters Steward can't print yet: in your totals, left off this run.`,
  no_letters_property: n => `${gifts(n)} from people whose gift of property is described in letters Steward can't print yet: their statements wait for it.`,
  on_household: n => `${gifts(n)} from people on a household's statement that a run leaves as it is, because somebody on it has letters Steward can't print yet.`,
  scheduled: n => `${gifts(n)} dated later this year: on the statements already, and not in your totals until ${n === 1 ? "its" : "their"} day, so ${n === 1 ? "it comes" : "they come"} off here. ${n === 1 ? "That statement waits" : "Those statements wait"} until then to go out.`,
  not_chosen: n => `${gifts(n)} from people who are not in this list.`,
  changed: n => `${n.toLocaleString("en-US")} ${n === 1 ? "statement" : "statements"} behind the gifts on file: a gift changed, or a newer statement took ${n === 1 ? "its" : "their"} place, since this run. Make them again to bring them up to date.`,
};
const BY_PERSON = ["erased", "no_name", "deceased", "no_description", "no_letters", "no_letters_address", "no_letters_property", "on_household"];   // left out whole, whatever the gift
const ORDER = [...BY_PERSON, "nothing_left", "property", "lost_dispute", "sample", "credit", "scheduled", "not_chosen"];

// One line: its rows biggest first, and its amount their sum.
function lineOf(key, rows) {
  const sorted = rows.slice().sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents) || String(a.date || "").localeCompare(String(b.date || "")) || String(a.id).localeCompare(String(b.id)));
  const rest = sorted.slice(ROWS);
  return { key, cents: add(rows, r => r.cents), gifts: key === "changed" ? null : rows.length, sentence: WORDS[key](rows.length),
    rows: sorted.slice(0, ROWS), rest: rest.length ? { n: rest.length, cents: add(rest, r => r.cents) } : null };
}

// `plan` is planYear's; `papers` the statements on the screen, [{ key, donorId, name, cents }] (the run's own), which can be
// behind the gifts as they are now. Returns the figures in cents and the lines between them. `moved` says the gifts themselves
// may have changed between these reads, so whoever asked reads once more before showing a gap (never settled here, or hidden).
async function reconcile(query, orgId, plan, { today, papers = null } = {}) {
  const { year } = plan, from = `${year}-01-01`, to = `${year}-12-31`;
  const on = new Map();   // gift id -> cents on a statement in this list
  for (const e of plan.entries) for (const l of e.lines) on.set(l.id, l.amountCents);
  const elsewhere = new Set(), property = new Set(plan.entries.flatMap(e => e.propertyIds));
  for (const e of plan.all) if (!plan.entries.includes(e)) for (const id of [...e.lines.map(l => l.id), ...e.propertyIds]) elsewhere.add(id);
  const left = new Map(plan.leftOut.map(x => [x.donorId, x.reason])), leftCents = new Map();
  const nameOf = new Map(plan.people.map(d => [d.id, d.erased_at ? null : d.name]));
  const rows = await bookRows(query, orgId, year);
  // Every gift with a ledger row (ledgerStatus.js POSTED), read once: asked per gift it reads the ledger per gift (FIX-70).
  const inLedger = new Set((await query(`SELECT gift_id FROM fin_transactions WHERE org_id = ? AND gift_id IS NOT NULL`, [orgId])).map(r => r.gift_id));
  const diff = new Map(), credits = { n: 0, cents: 0 }, waiting = { n: 0, cents: 0 };
  let posted = 0, stated = 0, moved = false;
  const planned = new Set(plan.gifts.map(g => g.id));
  for (const r of rows) {
    const c = r.cents;
    const counts = r.money === true && !r.trashed && !r.erased && r.date <= today;   // as givingBetween counts: never past today, never an erased person's (FIX-66)
    const g = counts ? c : 0, s = on.get(r.id) || 0;
    stated += s;
    if (g && !planned.has(r.id)) moved = true;   // saved after the plan read the year
    if (counts && inLedger.has(r.id)) posted += c; else if (counts && c) { waiting.n++; waiting.cents += c; }
    if (offStatement(r) === "credit" && !r.trashed) { credits.n++; credits.cents += c; }
    // An erased person's row in "Left out" says what they gave (kept on Finance's erased line), though no total counts it.
    const kept = r.erased && r.money === true && !r.trashed && r.date <= today ? c : g;
    if (left.has(r.donor_id)) leftCents.set(r.donor_id, (leftCents.get(r.donor_id) || 0) + kept);
    if (g === s) continue;
    const why = s && !g ? "scheduled" : elsewhere.has(r.id) ? "not_chosen" : property.has(r.id) ? "property"
      : BY_PERSON.includes(left.get(r.donor_id)) ? left.get(r.donor_id)
      : offStatement(r) || (left.has(r.donor_id) ? "nothing_left" : "credit");
    if (!diff.has(why)) diff.set(why, []);
    const name = nameOf.get(r.donor_id) || null;
    diff.get(why).push({ id: r.id, donorId: name ? r.donor_id : null, name: name || "An erased person", date: r.date, cents: g - s });
  }
  const lines = ORDER.filter(k => diff.has(k)).map(k => lineOf(k, diff.get(k)));
  // The papers against the plan as it is now, statement by statement.
  const shown = papers ? add(papers, p => p.cents) : stated;
  if (papers) {
    const was = new Map(papers.map(p => [p.key, p])), now = new Map(plan.entries.map(e => [e.key, e])), behind = [];
    for (const e of plan.entries) { const d = e.totalCents - (was.has(e.key) ? was.get(e.key).cents : 0); if (d) behind.push({ id: e.key, donorId: e.people[0].id, name: e.name, date: null, cents: d }); }
    for (const p of papers) if (!now.has(p.key) && p.cents) behind.push({ id: p.key, donorId: p.donorId, name: p.name, date: null, cents: -p.cents });
    if (behind.length) lines.push(lineOf("changed", behind));
  }
  const figure = await givingBetween(query, orgId, { from, to, today, byId: true });
  const unexplained = figure.cents - (shown + add(lines, l => l.cents));
  if (unexplained) lines.push({ key: "unexplained", cents: unexplained, gifts: null, rows: [], rest: null, sentence: `Not explained by any of these. Don't send until it is: open the gifts for ${year} and tell Steward support.` });
  // People: Reports' count of who gave, and where each of them is.
  const covered = add(plan.entries, e => e.people.length);
  const notChosen = add(plan.all.filter(e => !plan.entries.includes(e)), e => e.people.length);
  const inReports = await giversIn(query, orgId, year, today);
  const onPaper = new Set(plan.all.flatMap(e => e.people.map(p => p.id)));
  const outGave = [...inReports].filter(id => !onPaper.has(id)).length, later = [...onPaper].filter(id => !inReports.has(id)).length;
  const shared = covered - plan.entries.length;
  const peopleSentence = `Reports counts ${people(figure.givers)} who gave in ${year} so far. ${plan.entries.length.toLocaleString("en-US")} ${plan.entries.length === 1 ? "statement covers" : "statements cover"} ${people(covered)}`
    + (shared ? `, ${shared === 1 ? "one of them" : `${shared} of them`} on a household's statement beside the person it is addressed to` : "")
    + (notChosen ? `; ${people(notChosen)} who gave ${notChosen === 1 ? "is" : "are"} not in this list` : "")
    + (outGave ? `; ${people(outGave)} who gave ${outGave === 1 ? "is" : "are"} left out, listed below` : "")
    + (later ? `; ${people(later)} on a statement ${later === 1 ? "is" : "are"} not in Reports' count yet, because all they gave this year is dated later` : "") + ".";
  const even = lines.length > 0 && figure.cents === shown && !unexplained;   // FIX-262: they match, and what is below cancels out
  return { moved: moved || unexplained !== 0,
    statementsCents: shown, givenCents: figure.cents, postedCents: posted, waitingCents: waiting.cents, unexplainedCents: unexplained, lines, leftCents,
    differenceCents: figure.cents - shown, footSentence: even ? "Together they cancel out." : lines.length ? `The whole difference. ${usd(shown)} on the statements and ${usd(figure.cents - shown)} here make ${usd(figure.cents)}.` : null,
    people: { reports: figure.givers, covered, statements: plan.entries.length, notChosen, leftOut: outGave, later, foots: figure.givers === covered + notChosen + outGave - later, sentence: peopleSentence },
    givenSource: { key: "gifts", params: { from, to: to > today ? today : to } },
    sentence: even ? `The statements add up to ${usd(shown)}, exactly all the giving dated in ${year}. These are counted in one and not the other, and they cancel out:`
      : lines.length ? `The statements add up to ${usd(shown)}. All giving dated in ${year} is ${usd(figure.cents)}. The difference, ${usd(figure.cents - shown)}, is:`
      : `The statements add up to ${usd(shown)}, exactly all the giving dated in ${year}.`,
    postedSentence: `Finance has ${usd(posted)} of ${year}'s giving posted to the ledger${waiting.n ? `. The other ${usd(waiting.cents)}, in ${gifts(waiting.n)}, is not posted: it is waiting to post, or is history from before this fiscal year` : ", all of it"}.`,
    creditSentence: credits.n ? `${credits.n.toLocaleString("en-US")} soft or matching ${credits.n === 1 ? "credit" : "credits"} (${usd(credits.cents)}) ${credits.n === 1 ? "is" : "are"} in neither figure: recognition, not money given.` : null,
  };
}

module.exports = { reconcile, usd };
