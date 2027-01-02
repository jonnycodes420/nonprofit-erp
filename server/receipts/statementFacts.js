// server/receipts/statementFacts.js · FIX-70 item 1. A YEAR'S STATEMENTS AS A LIST READS THEM, AND HOW MANY ARE BUILT.
//
// Jarvis, 19 Dec: the statements screen timed out six times of six while Home said "862 donors get a 2026 statement. Made."
// The list asked, for each statement, whether anybody on file was erased, reading the whole paper again for every person:
// 862 papers by 4,600 people. It reads each paper's few facts once now (receipts.facts, the build's ddl), and looks up only
// the people on it.
//
//   FACTS(r)     the facts of one statement row, from the column, or from the snapshot for one made before the column
//   RUN_STANDING a run's statements that still stand, with nobody on them erased or in Trash
//   built()      of who gets a statement today, how many have one that is right, and how many of those have gone out.
//                Home, the statements screen and Help's words all read this one, so "Made" means made.
"use strict";
const { PERSON_GONE, ANYONE_GONE } = require("../../shared/numbers/giftPerson");
const { paperFieldsMissing } = require("../../shared/receiptsReady.js");

const FACTS = r => `COALESCE(${r}.facts, steward_statement_facts(${r}.snapshot))`;
const NOBODY_GONE = r => `NOT (CASE WHEN ${r}.type = 'year_end' THEN ${PERSON_GONE(`${r}.donor_id`, `${r}.org_id`)} ELSE ${ANYONE_GONE(`${FACTS(r)} -> 'memberIds'`, `${r}.org_id`)} END)`;
// A run's statements that still stand (args: run, org), each looked up by its own id and nothing else. The CASE above and the LATERAL here
// hold that shape whatever the planner believes: right after a big run its row counts are old, and left to choose it read
// the year's statements once for each one in the run, which is the moment she opens them.
const RUN_STANDING = `(SELECT run_id, org_id, entry_key, receipt_id, change FROM statement_run_items WHERE run_id = ? AND org_id = ? OFFSET 0) i
      CROSS JOIN LATERAL (SELECT * FROM receipts x WHERE x.id = i.receipt_id OFFSET 0) r WHERE r.org_id = i.org_id AND r.voided_at IS NULL AND ${NOBODY_GONE("r")}`;

const keyOf = r => (r.type === "household_year_end" ? `h:${r.household_id}` : `d:${r.donor_id}`);
// `old` is statementOutOfDate.js's list, the one answer to "is this paper still right?" (FIX-202). The rest is how it adds up:
// `built` + `again` + `bad` + `none` is everyone who gets a statement today, and `again` + `left` + `hand` + `other` is `old`.
async function built(query, orgId, year, plan, { today, day, lines }) {
  const want = new Set(plan.all.map(e => e.key)), right = new Set(), had = new Set();
  let gone = 0;
  const rows = await query(
    `SELECT r.id, r.type, r.donor_id, r.household_id, (r.sent_at IS NOT NULL OR r.mailed_at IS NOT NULL) AS gone, ${FACTS("r")} AS facts
       FROM receipts r WHERE r.org_id = ? AND r.tax_year = ? AND r.type IN ('year_end','household_year_end') AND r.voided_at IS NULL`, [orgId, year]);
  const old = rows.length ? await require("./statementOutOfDate").outOfDate(query, orgId, year, plan, { today, day, lines }) : [], wrong = new Set(old.map(o => o.receiptId));
  for (const r of rows) {
    const key = keyOf(r);
    if (!want.has(key)) continue;
    had.add(key);
    if (right.has(key) || wrong.has(r.id) || paperFieldsMissing(r.facts || {}).length) continue;
    right.add(key);
    if (r.gone) gone++;
  }
  const again = new Set(old.map(o => o.key).filter(k => k && !right.has(k))).size, left = old.filter(o => o.nothingLeft && !o.hand).length, hand = old.filter(o => o.hand).length;
  return { built: right.size, gone, old, none: want.size - had.size, again, bad: had.size - right.size - again, left, hand, other: old.length - again - left - hand };
}

const num = n => Number(n || 0).toLocaleString("en-US");
// The one sentence for where the statements are. `making` is a run still going: { done, total }.
function builtSentence({ statements, built: n, gone, making, old = [], none = 0, again = 0, bad = 0, left = 0, hand = 0, other = 0 }) {
  if (old.length && !making) {
    const had = old.filter(o => o.had).length, out = [], more = () => (out.length > (statements ? 1 : 0) ? "more " : "");
    if (statements) out.push(`${num(n)} of ${num(statements)} are right.`);
    const now = [again && `${num(again)} ${again === 1 ? "is" : "are"} out of date`, none && `${num(none)} ${none === 1 ? "person or household has" : "people or households have"} none yet`].filter(Boolean);
    if (now.length) out.push(`${now.join(", and ")}.`);
    if (bad) out.push(`${num(bad)} ${bad === 1 ? "was" : "were"} made without a required field, so ${bad === 1 ? "it" : "they"} can't go out.`);
    if (left) out.push(`${num(left)} ${more()}${left === 1 ? "is for someone" : "are for people"} with nothing left to state.`);
    if (other) out.push(`${num(other)} ${more()}${other === 1 ? "is" : "are"} out of date, for people today's list covers another way.`);
    if (hand) out.push(`${num(hand)} ${more()}${hand === 1 ? "is one" : "are ones"} a run leaves alone: ${hand === 1 ? "its line says" : "their lines say"} what to do.`);
    if (had) out.push(old.length === 1 && !none && !bad ? "It has already gone out." : `${num(had)} of these ${had === 1 ? "has" : "have"} already gone out.`);
    const run = again + none + bad + left + other;
    if (run) out.push(`Make the statements again to put ${run === 1 ? "it" : hand ? "the others" : "them"} right.`);
    return out.join(" ");
  }
  if (!statements) return "";
  if (making) return making.total ? `Making them: ${num(making.done)} of ${num(making.total)} so far. Nothing is emailed.` : "Making them now. Nothing is emailed.";
  if (!n) return "None are made yet.";
  if (n < statements) return `${num(n)} of ${num(statements)} made. The other ${num(statements - n)} gave, or their gifts changed, since. Make the statements again to finish.`;
  return gone >= statements ? "Made, and every one has gone out." : gone ? `Made. ${num(gone)} of ${num(statements)} have gone out.` : "Made. Look them over, then send.";
}

module.exports = { FACTS, RUN_STANDING, keyOf, built, builtSentence };
