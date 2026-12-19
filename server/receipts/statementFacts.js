// server/receipts/statementFacts.js · FIX-70 item 1. A YEAR'S STATEMENTS AS A LIST READS THEM, AND HOW MANY ARE BUILT.
//
// Jarvis, 19 Dec: the statements screen timed out six times of six while Home said "862 donors get a 2026 statement. Made."
// The list asked, for each statement, whether anybody on file was erased, reading the whole paper again for every person:
// 862 papers by 4,600 people. It reads each paper's few facts once now (receipts.facts, the build's ddl), and looks up only
// the people on it.
//
//   FACTS(r)     the facts of one statement row, from the column, or from the snapshot for one made before the column
//   RUN_STANDING a run's statements that still stand, with nobody on them erased or in Trash
//   matches()    the paper still says what is on file: the same two totals and the same property
//   built()      of who gets a statement today, how many have one that is right, and how many of those have gone out.
//                Home, the statements screen and Help's words all read this one, so "Made" means made.
"use strict";
const { toCents } = require("../money/cents");
const { propertyKey } = require("./statementTotals");
const { paperFieldsMissing } = require("../../shared/receiptsReady.js");

const FACTS = r => `COALESCE(${r}.facts, steward_statement_facts(${r}.snapshot))`;
const GONE = "(d.erased_at IS NOT NULL OR d.deleted_at IS NOT NULL)";
const NOBODY_GONE = r => `NOT (CASE WHEN ${r}.type = 'year_end' THEN EXISTS (SELECT 1 FROM donors d WHERE d.id = ${r}.donor_id AND d.org_id = ${r}.org_id AND ${GONE})
        ELSE EXISTS (SELECT 1 FROM jsonb_array_elements_text(${FACTS(r)} -> 'memberIds') m JOIN donors d ON d.id = m AND d.org_id = ${r}.org_id WHERE ${GONE}) END)`;
// A run's statements that still stand (args: run, org), each looked up by its own id. The CASE above and the LATERAL here
// hold that shape whatever the planner believes: right after a big run its row counts are old, and left to choose it read
// the year's statements once for each one in the run, which is the moment she opens them.
const RUN_STANDING = `(SELECT run_id, org_id, entry_key, receipt_id, change FROM statement_run_items WHERE run_id = ? AND org_id = ? OFFSET 0) i
      CROSS JOIN LATERAL (SELECT * FROM receipts x WHERE x.id = i.receipt_id AND x.org_id = i.org_id AND x.voided_at IS NULL OFFSET 0) r WHERE ${NOBODY_GONE("r")}`;

const keyOf = r => (r.type === "household_year_end" ? `h:${r.household_id}` : `d:${r.donor_id}`);
// `say` writes a civil day the way the paper has it.
const matches = (e, r, facts, say) => !!e && e.totalCents === toCents(String(r.amount)) && e.deductibleCents === toCents(String(r.deductible_amount))
  && propertyKey(e.lines, say) === propertyKey(facts.lineItems);

async function built(query, orgId, year, plan) {
  const say = d => require("../../shared/numbers/orgTime").formatCivil(d);
  const want = new Map(plan.all.map(e => [e.key, e])), have = new Set();
  let gone = 0;
  if (want.size) for (const r of await query(
    `SELECT r.type, r.donor_id, r.household_id, r.amount, r.deductible_amount, (r.sent_at IS NOT NULL OR r.mailed_at IS NOT NULL) AS gone, ${FACTS("r")} AS facts
       FROM receipts r WHERE r.org_id = ? AND r.tax_year = ? AND r.type IN ('year_end','household_year_end') AND r.voided_at IS NULL`, [orgId, year])) {
    const key = keyOf(r), f = r.facts || {};
    if (have.has(key) || !matches(want.get(key), r, f, say) || paperFieldsMissing(f).length) continue;
    have.add(key);
    if (r.gone) gone++;
  }
  return { built: have.size, gone };
}

const num = n => Number(n || 0).toLocaleString("en-US");
// The one sentence for where the statements are. `making` is a run still going: { done, total }.
function builtSentence({ statements, built: n, gone, making }) {
  if (!statements) return "";
  if (making) return making.total ? `Making them: ${num(making.done)} of ${num(making.total)} so far. Nothing is emailed.` : "Making them now. Nothing is emailed.";
  if (!n) return "None are made yet.";
  if (n < statements) return `${num(n)} of ${num(statements)} made. The other ${num(statements - n)} gave, or their gifts changed, since. Make the statements again to finish.`;
  return gone >= statements ? "Made, and every one has gone out." : gone ? `Made. ${num(gone)} of ${num(statements)} have gone out.` : "Made. Look them over, then send.";
}

module.exports = { FACTS, RUN_STANDING, keyOf, matches, built, builtSentence };
