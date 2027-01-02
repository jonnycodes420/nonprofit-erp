// shared/numbers/statementYear.js · YEAREND-1. THE GIFT ROWS A YEAR-END STATEMENT IS MADE FROM, AND ITS SUMS.
//
// A statement's year is the calendar year, Jan 1 to Dec 31, whatever the org's fiscal year is. Everything the
// statements read about gifts is read here: the year's rows (the plan), the earlier gift a refund belongs to, the same
// rows as Reports and Finance see them (the books beside the run), who Reports says gave, and what a run's papers add
// up to. Which row is on a statement, and what is deductible, is server/receipts/statementTotals.js.
"use strict";
const { MONEY, GIFT } = require("./money");
const { CONFIRMED } = require("./giftCheck");

const COLS = `g.id, g.donor_id, g.date, g.amount, g.type, g.payment_method, g.deductible_amount, g.quid_pro_quo_desc, g.quid_pro_quo_value,
  g.refund_of, g.refunded_in_full, g.is_sample, g.dispute_status, g.scheduled_on, g.campaign_id, g.campaign, g.notes, g.external_id, g.also_external_ids, g.property_description, g.stock_shares, g.stock_ticker`;
const days = year => [`${year}-01-01`, `${year}-12-31`];
// `pick` of each, added up (whole cents, or people).
const add = (list, pick) => list.reduce((n, x) => n + (pick(x) || 0), 0);

// The year's gift rows, dated: the whole org's, or some people's. FIX-70 item 5: a gift whose amount nobody has confirmed is
// on no statement until somebody presses "The amount is right" (a tax letter said $10,000,059 to a person who gives $50).
async function yearGifts(query, orgId, year, donorIds = null) {
  return query(`SELECT ${COLS} FROM gifts g WHERE g.org_id = ? AND ${CONFIRMED("g")} AND g.date >= ? AND g.date <= ?${donorIds ? " AND g.donor_id = ANY(?::text[])" : ""} ORDER BY g.date, g.id`,
    [orgId, ...days(year), ...(donorIds ? [donorIds] : [])]);
}

// For the refunds among `gifts`: the gift each refunds (which may be from an earlier year) and what had already gone
// back on it before this year. Map gift id -> { gift, priorCents }.
async function refundParents(query, orgId, year, gifts) {
  const ids = [...new Set(gifts.filter(g => g.refund_of).map(g => g.refund_of))];
  if (!ids.length) return new Map();
  // Two reads, each once. Asked per refund, every one read all of the org's gifts while the row counts were behind.
  const rows = await query(`SELECT ${COLS} FROM gifts g WHERE g.org_id = ? AND g.id = ANY(?::text[])`, [orgId, ids]);
  const prior = new Map((await query(`SELECT p.refund_of AS id, -SUM(ROUND(p.amount * 100))::bigint AS c FROM gifts p WHERE p.org_id = ? AND p.refund_of = ANY(?::text[]) AND p.date < ? GROUP BY p.refund_of`,
    [orgId, ids, days(year)[0]])).map(r => [r.id, Number(r.c) || 0]));
  return new Map(rows.map(r => [r.id, { gift: r, priorCents: prior.get(r.id) || 0 }]));
}

// Everyone on file, as the year's gifts need them: gone to the Trash, or erased. Gifts and people are read once each and
// put together here. Joined in the database, every gift read every person whenever its row counts were behind, which is
// just after an import or a big run: the moment a director opens this screen (FIX-70; 9,000 givers, 45 seconds).
const peopleOn = async (query, orgId) => new Map((await query(`SELECT id, deleted_at IS NOT NULL AS trashed, erased_at IS NOT NULL AS erased FROM donors WHERE org_id = ?`, [orgId])).map(d => [d.id, d]));

// The year's rows as the books have them: whole cents, and whether Reports counts the row.
async function bookRows(query, orgId, year) {
  const [rows, people] = [await query(
    `SELECT g.id, g.donor_id, ROUND(g.amount * 100)::bigint AS c, g.date::text AS date, g.type, g.is_sample, g.dispute_status, ${MONEY("g")} AS money
       FROM gifts g WHERE g.org_id = ? AND g.date >= ? AND g.date <= ?`, [orgId, ...days(year)]), await peopleOn(query, orgId)];
  return rows.map(r => { const d = people.get(r.donor_id); return { ...r, cents: Number(r.c) || 0, trashed: !d || d.trashed, erased: !!d && d.erased }; });
}

// Everyone on file Reports counts as having given in the year, up to today.
async function giversIn(query, orgId, year, today) {
  const people = await peopleOn(query, orgId);
  return new Set((await query(`SELECT DISTINCT g.donor_id AS id FROM gifts g WHERE g.org_id = ? AND ${GIFT("g")} AND g.date >= ? AND g.date <= ? AND g.date <= ?`, [orgId, ...days(year), today]))
    .map(r => r.id).filter(id => { const d = people.get(id); return d && !d.trashed && !d.erased; }));
}

// What a run made: its papers, their sum, and how many are new, changed or the same as before.
async function runTotals(query, runId) {
  const [r] = await query(`SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE i.change = 'new')::int AS fresh, COUNT(*) FILTER (WHERE i.change = 'changed')::int AS changed,
      COUNT(*) FILTER (WHERE i.change = 'same')::int AS same, COALESCE(SUM(ROUND(r.amount * 100)),0)::bigint AS c
    FROM statement_run_items i JOIN receipts r ON r.id = i.receipt_id WHERE i.run_id = ?`, [runId]);
  return { statements: r.n, cents: Number(r.c), new: r.fresh, changed: r.changed, same: r.same };
}

// The year a statement is for when nobody chose one: the year ending now from November, else the one that just ended. The Statements
// page opens on it, and a year-end email names it (FIX-279).
const defaultYear = today => { const y = Number(String(today).slice(0, 4)), m = Number(String(today).slice(5, 7)); return m >= 11 ? y : y - 1; };

module.exports = { defaultYear, add, yearGifts, refundParents, bookRows, giversIn, runTotals };
