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
const { ON_DONORS_TAB } = require("../../shared/numbers/recordsGap");
const { IN_TRASH } = require("../../shared/numbers/trash");

const num = n => Number(n || 0).toLocaleString("en-US");
const is = (n, one, many) => (n === 1 ? one : many);
const SHOWN = 200;

// Why a statement was voided, from the note its void always keeps.
const VOIDED = r => (/^Superseded by|Reissued as|replaced by/i.test(r.void_reason || "") ? "replaced" : /^Withdrawn by/i.test(r.void_reason || "") ? "withdrawn" : "voided");

async function ledger(query, orgId, year, { plan, channels }) {
  const papers = await query(
    `SELECT r.id, r.type, r.donor_id, r.household_id, r.void_reason, r.voided_at IS NOT NULL AS voided, r.created_at, r.snapshot::jsonb ->> 'donorName' AS name,
            r.snapshot::jsonb -> 'memberIds' AS members,
            (SELECT i.run_id FROM statement_run_items i WHERE i.receipt_id = r.id AND i.change IN ('new','changed') ORDER BY i.run_id LIMIT 1) AS made_in
       FROM receipts r WHERE r.org_id = ? AND r.tax_year = ? AND r.type IN ('year_end','household_year_end') ORDER BY r.created_at DESC, r.id`, [orgId, year]);
  const runs = await query(`SELECT r.id, r.status, r.created_at, r.filter IS NOT NULL AS filtered, COUNT(i.*)::int AS items FROM statement_runs r LEFT JOIN statement_run_items i ON i.run_id = r.id
      WHERE r.org_id = ? AND r.tax_year = ? GROUP BY r.id ORDER BY r.created_at DESC`, [orgId, year]);
  const ids = [...new Set(papers.flatMap(r => [r.donor_id, ...(Array.isArray(r.members) ? r.members : [])]).filter(Boolean))];
  const who = new Map((ids.length ? await query(`SELECT d.id, d.name, d.erased_at IS NOT NULL AS erased, ${IN_TRASH("d")} AS trashed, d.deceased IS TRUE AS deceased FROM donors d WHERE d.org_id = ? AND d.id = ANY(?::text[])`, [orgId, ids]) : []).map(d => [d.id, d]));
  const peopleOf = r => (r.type === "household_year_end" && Array.isArray(r.members) ? r.members : [r.donor_id]).map(id => who.get(id)).filter(Boolean);

  // ── who gets one today -> what stands ──
  const standing = papers.filter(r => !r.voided), want = new Map(plan.all.map(e => [e.key, e])), met = new Set(), extra = { erased: [], trashed: [], deceased: [], other: [] };
  for (const r of standing) {
    const key = r.type === "household_year_end" ? `h:${r.household_id}` : `d:${r.donor_id}`;
    if (want.has(key) && !met.has(key)) { met.add(key); continue; }
    const on = peopleOf(r);
    extra[!on.length || on.some(d => d.erased) ? "erased" : on.some(d => d.trashed) ? "trashed" : on.some(d => d.deceased) ? "deceased" : "other"].push(r);
  }
  const unmade = plan.all.filter(e => !met.has(e.key));
  const rowsOf = list => list.slice(0, SHOWN).map(r => ({ donorId: r.donor_id, name: r.name || "A person on file" }));
  const lines = [], line = (key, n, sentence, rows = []) => { if (n) lines.push({ key, n, sentence, rows }); };
  line("unmade", -unmade.length, `${is(unmade.length, "person or household has", "people or households have")} none yet. They gave, or their gifts changed, since the last run for everyone.`,
    unmade.slice(0, SHOWN).map(e => ({ donorId: e.people[0].id, name: e.name })));
  line("erased", extra.erased.length, `already sent or handed over to ${is(extra.erased.length, "a person", "people")} since erased. It stays as your record, with no name on it.`);
  line("trashed", extra.trashed.length, `for ${is(extra.trashed.length, "a person", "people")} now in the Trash.`, rowsOf(extra.trashed));
  line("deceased", extra.deceased.length, `made by hand for the family of someone who has died. A run never makes ${is(extra.deceased.length, "it", "them")}.`, rowsOf(extra.deceased));
  line("other", extra.other.length, `made by hand for someone today's list covers another way: on their household's, on their own, or with nothing left to state.`, rowsOf(extra.other));

  // ── every one ever made ──
  const gone = { replaced: [], withdrawn: [], voided: [] };
  for (const r of papers) if (r.voided) gone[VOIDED(r)].push(r);
  const made = [];
  const m = (key, n, sentence) => { if (n || key === "standing") made.push({ key, n, sentence }); };
  m("standing", standing.length, "standing today.");
  m("replaced", gone.replaced.length, `reissued: a newer statement took ${is(gone.replaced.length, "its", "their")} place.`);
  m("withdrawn", gone.withdrawn.length, "withdrawn by a run, because nothing was left to state.");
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
    const all = await channels(last.id), print = all.filter(w => w.same && !w.held && !w.bad).length, late = all.filter(w => !w.same && !w.bad).length, held = all.filter(w => w.same && w.held && !w.bad).length, bad = all.filter(w => w.bad).length;
    const less = [late && `${num(late)} whose gifts changed since`, held && `${num(held)} waiting for a gift's day`, bad && `${num(bad)} made without a required field`].filter(Boolean);
    files.push({ key: "print", n: print, sentence: `in the print file ("Print every one") of the newest run${less.length ? `: its ${num(all.length)} that stand, less ${less.join(", less ")}` : ", every one of its that stands"}.` });
  }
  const [x] = await query(`SELECT COUNT(*) FILTER (WHERE tab)::int AS tab, COUNT(*)::int AS rows FROM (
      SELECT ${ON_DONORS_TAB("d")} AS tab FROM donors d WHERE d.org_id = ? AND d.deleted_at IS NULL AND d.erased_at IS NULL
        AND (${ON_DONORS_TAB("d")} OR (d.household_id IS NOT NULL AND EXISTS (SELECT 1 FROM donors h WHERE h.org_id = d.org_id AND h.household_id = d.household_id AND h.id <> d.id AND ${ON_DONORS_TAB("h")})))) z`, [orgId]);
  const on = plan.all.reduce((n, e) => n + e.people.length, 0);
  files.push({ key: "donors", n: x.rows, sentence: `${is(x.rows, "row", "rows")} in the Donors export with households together: ${num(x.tab)} on the Donors tab${x.rows > x.tab ? ` and ${num(x.rows - x.tab)} more in their households` : ""}. It lists people, whatever year they gave, so it isn't a count of statements. ${num(on)} ${is(on, "person is", "people are")} on a ${year} statement today.` });

  return { year, today: plan.all.length, standing: standing.length, lines, ever: papers.length, made, runs: perRun, runSentence, oneByOne, files,
    sentence: `${num(plan.all.length)} ${is(plan.all.length, "person or household gets", "people or households get")} a ${year} statement as the gifts stand today.`,
    foots: plan.all.length + lines.reduce((n, l) => n + l.n, 0) === standing.length && made.reduce((n, l) => n + l.n, 0) === papers.length && inRuns + oneByOne === papers.length };
}

module.exports = { ledger };
