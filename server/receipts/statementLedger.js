// server/receipts/statementLedger.js · HONEST-16 item 4. EVERY YEAR-END STATEMENT OF A YEAR, ACCOUNTED FOR.
//
// Fleet, 16 Dec: "Statements run totals disagree (96, 103, 97 with $4,390.50, 102)". Every one was a right count of a
// different thing (who would get one now, what a run made, what stands, the rows of the Donors export) and no screen said
// which. This is the one sum, read from the receipts themselves:
//   who gets one today  - not made yet  + standing for someone today's list leaves out  = standing
//   standing + replaced + withdrawn + voided = every one ever made
//   every one ever made = what each run made + what was made one at a time from a profile
//   the newest run, less what can't be printed yet = its print file; and the Donors export, which counts people.
// Each line carries who it is, so a number opens. Someone erased is counted and never named. Writes nothing.
"use strict";
const PEOPLE = require("../../shared/numbers/statementPeople");
const { FACTS } = require("./statementFacts");
const { asOf, aside, nobodyLeft, earlierGone, UNSPELLED } = require("./statementOutOfDate");

const num = n => Number(n || 0).toLocaleString("en-US");
const is = (n, one, many) => (n === 1 ? one : many);
const SHOWN = 200;

// Why a statement was voided, from the note its void always keeps.
const VOIDED = r => (/^Superseded by|Reissued as|replaced by/i.test(r.void_reason || "") ? "replaced" : /^Withdrawn by/i.test(r.void_reason || "") ? "withdrawn" : "voided");

async function ledger(query, orgId, year, { plan, channels }) {
  const papers = await query(
    `SELECT r.id, r.type, r.donor_id, r.household_id, r.void_reason, (r.sent_at IS NOT NULL OR r.mailed_at IS NOT NULL) AS went, r.voided_at IS NOT NULL AS voided, r.created_at, ${FACTS("r")} AS facts
       FROM receipts r WHERE r.org_id = ? AND r.tax_year = ? AND r.type IN ('year_end','household_year_end') ORDER BY r.created_at DESC, r.id`, [orgId, year]);
  for (const r of papers) { r.name = (r.facts || {}).donorName; r.members = (r.facts || {}).memberIds; }
  const runs = await query(`SELECT r.id, r.status, r.created_at, r.filter IS NOT NULL AS filtered, COUNT(i.*)::int AS items FROM statement_runs r LEFT JOIN statement_run_items i ON i.run_id = r.id
      WHERE r.org_id = ? AND r.tax_year = ? GROUP BY r.id ORDER BY r.created_at DESC`, [orgId, year]);
  // The run that made each paper: the runs' items read once, not asked for per paper (FIX-70).
  const madeIn = new Map((await query(`SELECT receipt_id, MIN(run_id) AS run_id FROM statement_run_items WHERE run_id = ANY(?::text[]) AND change IN ('new','changed') GROUP BY receipt_id`, [runs.map(r => r.id)])).map(i => [i.receipt_id, i.run_id]));
  for (const r of papers) r.made_in = madeIn.get(r.id) || null;
  const ids = [...new Set(papers.flatMap(r => [r.donor_id, ...(Array.isArray(r.members) ? r.members : [])]).filter(Boolean))];
  const who = await PEOPLE.standingOf(query, orgId, ids);
  const peopleOf = r => (r.type === "household_year_end" && Array.isArray(r.members) ? r.members : [r.donor_id]).map(id => who.get(id)).filter(Boolean);

  // ── who gets one today -> what stands ──
  const standing = papers.filter(r => !r.voided), want = new Map(plan.all.map(e => [e.key, e])), met = new Set(), extra = { erased: [], trashed: [], deceased: [], letters: [], nothing: [], other: [] };
  // Nobody on it has anything left to state: the run's own rule, which needs none of the paper's lines (FIX-202).
  const now = asOf(plan, who);
  const nothingLeft = r => nobodyLeft({ ...r, memberIds: r.members }, now);
  for (const r of standing) {
    const key = r.type === "household_year_end" ? `h:${r.household_id}` : `d:${r.donor_id}`;
    if (want.has(key) && !met.has(key)) { met.add(key); continue; }
    const on = peopleOf(r);
    const off = aside({ ...r, memberIds: r.members }, now);
    extra[!on.length || off === "erased" ? "erased" : off ? "trashed" : nothingLeft(r) ? "nothing" : on.some(d => d.deceased) ? "deceased" : on.some(d => UNSPELLED.has(now.reason.get(d.id))) ? "letters" : "other"].push(r);
  }
  const unmade = plan.all.filter(e => !met.has(e.key));
  const rowsOf = list => list.slice(0, SHOWN).map(r => ({ donorId: r.donor_id, name: r.name || "A person on file" }));
  const lines = [], line = (key, n, sentence, rows = []) => { if (n) lines.push({ key, n, sentence, rows }); };
  line("unmade", -unmade.length, `${is(unmade.length, "person or household has", "people or households have")} none yet. They gave, or their gifts changed, since the last run for everyone.`,
    unmade.slice(0, SHOWN).map(e => ({ donorId: e.people[0].id, name: e.name })));
  line("erased", extra.erased.length, `already sent or handed over to ${is(extra.erased.length, "a person", "people")} since erased. It stays as your record, with no name on it.`);
  line("trashed", extra.trashed.length, `for ${is(extra.trashed.length, "a person", "people")} now in the Trash. A run leaves ${is(extra.trashed.length, "it as it is", "them as they are")}.`, rowsOf(extra.trashed));
  line("deceased", extra.deceased.length, `for someone who has died. A run leaves ${is(extra.deceased.length, "it as it is", "them as they are")}.`, rowsOf(extra.deceased));
  line("letters", extra.letters.length, `for ${is(extra.letters.length, "someone", "people")} whose name or address has letters Steward can't print yet, or on a statement with them. A run leaves ${is(extra.letters.length, "it as it is", "them as they are")}.`, rowsOf(extra.letters));
  line("other", extra.other.length, `for ${is(extra.other.length, "someone", "people")} today's list covers another way: on their household's, on another household's, or on their own.`, rowsOf(extra.other));
  line("nothing", extra.nothing.length, `for ${is(extra.nothing.length, "someone", "people")} with nothing left to state for ${year}. Making the statements again withdraws ${is(extra.nothing.length, "it", "them")}.`, rowsOf(extra.nothing));

  // ── every one ever made ──
  const gone = { replaced: [], withdrawn: [], voided: [] };
  for (const r of papers) if (r.voided) gone[VOIDED(r)].push(r);
  // FIX-202: one withdrawn after it went out is still with the donor. Someone erased since is a count, never a name.
  // So is the one before it, when this one took its place and never went out itself.
  const before = await earlierGone(query, orgId, gone.withdrawn.filter(r => !r.went).map(r => r.id));
  const took = gone.withdrawn.filter(r => (r.went || before.has(r.id)) && peopleOf(r).length && !peopleOf(r).some(d => d.erased)), holds = new Set(standing.flatMap(r => (r.type === "household_year_end" && Array.isArray(r.members) ? r.members : [r.donor_id])));
  const since = took.filter(r => holds.has(r.donor_id)), none = took.filter(r => !holds.has(r.donor_id)), made = [];
  const m = (key, n, sentence, rows = [], named = n) => { if (n || key === "standing") made.push({ key, n, sentence, rows, named }); };
  m("standing", standing.length, "standing today.");
  m("replaced", gone.replaced.length, `reissued: a newer statement took ${is(gone.replaced.length, "its", "their")} place.`);
  const those = (n, end) => `tell ${is(n, "that person", "those people")} ${end}.`, some = (list, own, end) => { const n = list.filter(r => r.went === own).length;
    return !n ? "" : ` ${own ? `${num(n)} of them had already gone out` : `For ${num(n)} of them, an earlier one had gone out`}, and ${end === "not to use it" ? "no new one was made" : "a new one has been made since"}: ${those(n, end)}`; };
  m("withdrawn", gone.withdrawn.length, `withdrawn by a run, because nothing was left to state.${[true, false].map(own => some(none, own, "not to use it") + some(since, own, "to use the new one")).join("")}`, rowsOf([...none, ...since]), took.length);
  m("voided", gone.voided.length, "voided: the person was erased, or someone here voided it.");

  // ── which run made each ──
  const by = new Map();
  for (const r of papers) by.set(r.made_in || "", (by.get(r.made_in || "") || 0) + 1);
  const perRun = {};
  for (const r of runs) perRun[r.id] = { made: by.get(r.id) || 0, kept: Math.max(0, r.items - (by.get(r.id) || 0)) };
  const inRuns = runs.reduce((n, r) => n + perRun[r.id].made, 0), oneByOne = papers.length - inRuns, stopped = runs.filter(r => r.status === "stopped");
  const runSentence = !papers.length ? "" : `${num(papers.length)} made in all: ${num(inRuns)} by ${num(runs.length)} ${is(runs.length, "run", "runs")}${oneByOne ? `, and ${num(oneByOne)} one at a time from a profile` : ""}.`
    + `${stopped.length ? ` ${num(stopped.length)} ${is(stopped.length, "run", "runs")} stopped before the end; what ${is(stopped.length, "it", "they")} made (${num(stopped.reduce((n, r) => n + perRun[r.id].made, 0))}) is kept and counted.` : ""}`;

  // ── the two files ──
  const files = [], last = runs.find(r => r.status === "done");
  if (last) {
    const all = await channels(last.id), print = all.filter(w => w.same && !w.held && !w.bad).length, late = all.filter(w => !w.j.right && !w.j.moved && !w.bad).length, moved = all.filter(w => (w.j.right || w.j.moved) && !w.same && !w.bad).length, held = all.filter(w => w.same && w.held && !w.bad).length, bad = all.filter(w => w.bad).length;
    const less = [late && `${num(late)} whose gifts changed since`, moved && `${num(moved)} for people on another statement now, marked deceased, or left out for letters Steward can't print`, held && `${num(held)} waiting for a gift's day`, bad && `${num(bad)} made without a required field`].filter(Boolean);
    files.push({ key: "print", n: print, sentence: `in the print file ("Print every one") of the newest run${less.length ? `: the ${num(all.length)} of its statements that stand, less ${less.join(", less ")}` : ": every statement of that run that still stands"}.` });
  }
  const x = await PEOPLE.exportRows(query, orgId);
  const on = plan.all.reduce((n, e) => n + e.people.length, 0);
  files.push({ key: "donors", n: x.rows, sentence: `${is(x.rows, "row", "rows")} in the Donors export with households together: ${num(x.tab)} on the Donors tab${x.others ? ` and ${num(x.others)} more in their households` : ""}. It lists people, whatever year they gave, so it isn't a count of statements. ${num(on)} ${is(on, "person is", "people are")} on a ${year} statement today.` });

  return { year, today: plan.all.length, standing: standing.length, lines, ever: papers.length, made, runs: perRun, runSentence, oneByOne, files,
    sentence: `${num(plan.all.length)} ${is(plan.all.length, "person or household gets", "people or households get")} a ${year} statement as the gifts stand today.`,
    foots: plan.all.length + lines.reduce((n, l) => n + l.n, 0) === standing.length && made.reduce((n, l) => n + l.n, 0) === papers.length && inRuns + oneByOne === papers.length };
}

module.exports = { ledger };
