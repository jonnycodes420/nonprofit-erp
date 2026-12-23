// shared/numbers/pipeline.js · LEDGER-1 item 2. THE MAJOR GIFTS PIPELINE, COUNTED ONCE.
//
// The fleet (29 Nov) read Home's Major gifts card at 10 / 78 / 493 / 22 / 233 (836) and the board
// at 10 / 53 / 310 / 8 / 155 plus Lapsed 182 (718). Home counted every assigned person by their
// placed stage; the board counted the signed-in fundraiser's own people by placed-or-suggested
// stage and added a Lapsed column. Two rules for one word. This is the one rule:
//
//   · a person is IN THE PIPELINE when a fundraiser is assigned to them (assignment is membership,
//     BUILD-30) and their stage (the one a person placed, else the one their giving suggests) is
//     one of the five stages. Not deleted, not erased.
//   · LAPSED IS NOT A STAGE. A person on a board marked Lapsed is counted beside the pipeline, in
//     its own column, never in the pipeline's total.
//   · the scope is said: every fundraiser's board ("all"), one fundraiser's ("mine" or an id).
//
// Home's Major gifts card, the board's counts and the figure source `pipeline-stage` read MEMBER;
// the sentence below is shown on both. Each person's Lifetime on a card is donors.total_giving,
// the profile's Lifetime (donorSummary.js keeps it on lifetime.js's rule); an ask is the sum of
// their open proposals (opportunities.status = 'open').
"use strict";

const STAGES = Object.freeze(["prospect", "qualify", "cultivate", "solicit", "steward"]);
const LAPSED = "lapsed";
const ON_BOARD = Object.freeze([...STAGES, LAPSED]);
// The words the board and Home use for each stage (client STAGE_META): steward reads "Ongoing care".
const WORDS = { steward: "Ongoing care" };
const label = s => WORDS[s] || s.charAt(0).toUpperCase() + s.slice(1);

const DEFINITION = "The pipeline is everyone a fundraiser is assigned to, at one of five stages: Prospect, Qualify, Cultivate, Solicit and Ongoing care. Lapsed is not a stage: people on a board marked Lapsed are counted beside the pipeline, not in it.";

// SQL: person `d`'s board stage (placed, else suggested).
const STAGE_OF = (d = "d") => `COALESCE(${d}.stage, ${d}.suggested_stage)`;
// SQL: person `d` is on a board (a pipeline stage or Lapsed). `?` placeholders: none.
const ON_A_BOARD = (d = "d") => `${d}.deleted_at IS NULL AND ${d}.erased_at IS NULL AND ${d}.assigned_to IS NOT NULL AND ${STAGE_OF(d)} IN (${ON_BOARD.map(s => `'${s}'`).join(", ")})`;

// The scope as SQL on `d` and its args: "all" (every board), "mine" (userId's) or an officer id.
function scopeSql({ scope = "all", userId = null, assignedTo = null } = {}, d = "d") {
  if (assignedTo) return { sql: ` AND ${d}.assigned_to = ?`, args: [String(assignedTo)] };
  if (scope === "mine" && userId) return { sql: ` AND ${d}.assigned_to = ?`, args: [String(userId)] };
  return { sql: "", args: [] };
}

// { stages: [{ stage, label, n }] (the five, in order), lapsed, inPipeline, onBoards, definition, scope }.
// `extra` is { sql, args } more conditions on `d` (a search or a designation on the board).
async function pipelineCounts(query, orgId, opts = {}, extra = { sql: "", args: [] }) {
  const sc = scopeSql(opts);
  const rows = await query(`SELECT ${STAGE_OF("d")} AS stage, COUNT(*)::int AS n FROM donors d
                             WHERE d.org_id = ? AND ${ON_A_BOARD("d")}${sc.sql}${extra.sql || ""} GROUP BY 1`,
    [orgId, ...sc.args, ...(extra.args || [])]);
  const of = s => (rows.find(r => r.stage === s) || {}).n || 0;
  const stages = STAGES.map(s => ({ stage: s, label: label(s), n: of(s) }));
  const inPipeline = stages.reduce((t, s) => t + s.n, 0), lapsed = of(LAPSED);
  return { stages, lapsed, inPipeline, onBoards: inPipeline + lapsed, definition: DEFINITION, scope: opts.assignedTo ? "officer" : opts.scope === "mine" ? "mine" : "all",
    sentence: countSentence({ inPipeline, lapsed }) };
}

// "836 people are in the pipeline; 182 more on a board are marked Lapsed, counted beside it."
function countSentence({ inPipeline, lapsed }) {
  const p = n => `${n.toLocaleString("en-US")} ${n === 1 ? "person is" : "people are"}`;
  return `${p(inPipeline)} in the pipeline${lapsed ? `; ${lapsed.toLocaleString("en-US")} more on a board ${lapsed === 1 ? "is" : "are"} marked Lapsed, counted beside it` : ""}.`;
}

// Proposals `o`, for the reads below.
const PROPOSALS = "FROM opportunities o";
// FIX-85: the people a proposal at Asked is on record for, with the day it was opened, as SQL. One `?`: the org.
const ASKED_PROPOSALS = `SELECT o.donor_id AS id, to_char(o.created_at AT TIME ZONE COALESCE((SELECT z.timezone FROM orgs z WHERE z.id = o.org_id), 'America/New_York'), 'YYYY-MM-DD') AS on_day
     ${PROPOSALS} WHERE o.org_id = ? AND o.proposal_stage = 'asked'`;

// Each person's open ask, in dollars, for the people `ids` (Map id -> { ask, cnt }).
async function asksFor(query, orgId, ids) {
  if (!ids || !ids.length) return new Map();
  const rows = await query(`SELECT o.donor_id, COALESCE(SUM(o.target_amount), 0) AS ask, COUNT(*)::int AS cnt
                              ${PROPOSALS} WHERE o.org_id = ? AND o.status = 'open' AND o.donor_id = ANY(?::text[]) GROUP BY o.donor_id`, [orgId, ids]);
  return new Map(rows.map(o => [o.donor_id, { ask: parseFloat(o.ask) || 0, cnt: o.cnt }]));
}

// Home's Pipeline Funnel (BUILD-83 Part 3.5): every person with a stage, PLACED by a person vs
// SUGGESTED by their giving, kept apart; a whole-org view of stages, assigned or not. `vis` is the
// caller's visibility ({ sql, args } on the bare donors table, ACCESS-2).
async function funnelCounts(query, orgId, vis = { sql: "", args: [] }) {
  const rows = await query(
    `SELECT COALESCE(stage, suggested_stage) AS stage, (stage IS NOT NULL) AS placed, COUNT(*)::int AS count, COALESCE(SUM(total_giving), 0) AS total
       FROM donors WHERE org_id = ? AND deleted_at IS NULL AND erased_at IS NULL AND COALESCE(stage, suggested_stage) IS NOT NULL${vis.sql || ""}
      GROUP BY 1, 2`, [orgId, ...(vis.args || [])]);
  const merge = list => Object.values(list.reduce((acc, r) => {
    const k = r.stage;
    acc[k] = acc[k] || { stage: k, count: 0, total: 0 };
    acc[k].count += Number(r.count) || 0;
    acc[k].total += parseFloat(r.total) || 0;
    return acc;
  }, {}));
  const isPlaced = r => r.placed === true || r.placed === "t";
  const placed = merge(rows.filter(isPlaced)), suggested = merge(rows.filter(r => !isPlaced(r)));
  const anyPlaced = placed.some(r => r.count > 0);
  return { counts: anyPlaced ? placed : suggested, placed, suggested, anyPlaced };
}

// The board's columns' open asks, in dollars, each column's whole list (not the cards drawn).
const columnAsks = columns => Object.fromEntries(Object.entries(columns || {}).map(([s, cards]) => [s, (cards || []).reduce((t, c) => t + (Number(c.askAmount) || 0), 0)]));

// HONEST-6 item 4 (fleet: "Home Major gifts card 'Closed this FY $0' vs pipeline page 'Closed this FY: Not set'"). What
// people said yes to this fiscal year was two sums over the same asks: Home's (the Major Gifts dashboard: a person
// not deleted, the gift linked else the amount committed, inside the year) and the board's (its own, any person, the
// gift amount only, from the year's start). One sum now, and one way of saying it, a real zero included: "Not set"
// read as if nothing was known, when what was known is that nobody has said yes yet.
const CLOSED_DEFINITION = "What people actually said yes to in this fiscal year, the gift amount when one is linked, otherwise the amount they committed to.";
const CLOSED_NONE = "Nobody has said yes yet this fiscal year.";
const closedWords = n => (n ? `said yes this fiscal year, ${n} ${n === 1 ? "gift" : "gifts"}` : CLOSED_NONE);
async function closedThisYear(query, orgId, { start, end }) {
  const orgTime = require("./orgTime");
  const [r] = await query(
    `SELECT COUNT(*)::int AS n, COALESCE(SUM(ROUND(COALESCE(o.gift_amount, o.target_amount) * 100)), 0)::bigint AS cents
       ${PROPOSALS} JOIN donors d ON d.id = o.donor_id AND d.org_id = o.org_id
      WHERE o.org_id = ? AND d.deleted_at IS NULL AND d.erased_at IS NULL AND o.status = 'won'
        AND ${orgTime.orgDayWindowSql("o.closed_at", orgTime.orgTzSql("o.org_id"), "?", "?")}`, [orgId, start, end]);
  const n = Number(r && r.n) || 0, cents = Number(r && r.cents) || 0;
  return { n, cents, definition: CLOSED_DEFINITION, words: closedWords(n) };
}

module.exports = { ASKED_PROPOSALS, closedThisYear, closedWords, CLOSED_DEFINITION, CLOSED_NONE, funnelCounts, columnAsks, STAGES, LAPSED, ON_BOARD, DEFINITION, STAGE_OF, ON_A_BOARD, scopeSql, pipelineCounts, countSentence, asksFor, label };
