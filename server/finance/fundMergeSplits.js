// server/finance/fundMergeSplits.js · FIX-264. WHAT A FUND MERGE SAYS: about split gifts, and about what stops it.
// The gifts themselves are joined and split again in server/core/splitFunds.js.
"use strict";
const CLASH = require("../core/fundClash");
const { plural, list } = require("../core/fundPlaces");
const count = n => n.toLocaleString("en-US");

const becomesOne = n => (!n ? "" : n === 1 ? " 1 gift is split between them; its parts become one." : ` ${count(n)} gifts are split between them; each one's parts become one.`);
// What an Undo left as it is. `n`: gifts split between the funds; `own`: split with another fund too; `since`: anything else she changed, [[n, [one, many]]].
const stayed = (n, own = 0, since = []) => {
  const parts = [...(n + own ? [plural(n + own, ["split gift", "split gifts"])] : []), ...since.map(([k, words]) => plural(k, words))];
  if (n && !own && !since.length) return n === 1 ? "1 gift that was split between them has changed since, so it stays as it is." : `${count(n)} gifts that were split between them have changed since, so they stay as they are.`;
  return `${list(parts)} ${n + own + since.reduce((s, [k]) => s + k, 0) === 1 ? "has changed since, so it stays as it is" : "have changed since, so they stay as they are"}.`;
};

// The database keeps one budget per account, year and fund (budgets_account_year_fund_basis), and one open ask per person and
// fund (opportunities_one_open_per_fund). Nobody but her can say which of two stands, so the merge says so and stops: they
// are never added up and none is dropped. L = { orgId, keeper, merged, keeperId, mergeIds };
// budgetYear(year, basis) names a fiscal year as the budget screen does (budgetYear.js).
async function blocked(query, L, { seesAsks = false, budgetYear } = {}) {
  const all = [...L.mergeIds, L.keeperId], name = new Map([L.keeper, ...L.merged].map(f => [f.id, f.name]));
  const two = funds => all.filter(f => funds.includes(f)).slice(0, 2).map(f => name.get(f));
  const more = n => (n < 2 ? "" : n === 2 ? " There is 1 more like this." : ` There are ${count(n - 1)} more like this.`);
  const budgets = await query(`SELECT account_id, year, COALESCE(basis, 'calendar') AS basis, array_agg(fund_id) AS funds FROM budgets
     WHERE org_id = ? AND fund_id = ANY(?::text[]) GROUP BY account_id, year, 3 HAVING COUNT(*) > 1`, [L.orgId, all]);
  if (budgets.length) {
    const account = await CLASH.accountNames(query, L.orgId, budgets.map(b => b.account_id));
    const called = b => account.get(b.account_id) || "one account";
    const b = budgets.sort((p, q) => q.year - p.year || called(p).localeCompare(called(q)) || p.basis.localeCompare(q.basis))[0];
    const [x, y] = two(b.funds), year = b.basis === "fiscal" ? `an ${await budgetYear(b.year, b.basis)}` : `a ${b.year}`;
    return `These can't be merged yet. ${x} and ${y} each have ${year} budget for ${called(b)}. Remove one of the two, then merge.${more(budgets.length)}`;
  }
  const asks = await CLASH.twoOpenAsks(query, L.orgId, all);
  if (asks.length) {
    const a = asks[0], [x, y] = two(a.funds);
    // Erased: nobody can open that record, so nobody can close one of the two.
    if (a.erased) return `These can't be merged. One person whose record was erased has an open ask for each of these funds.${more(asks.length)}`;
    const who = !seesAsks ? `One person${a.trashed ? " in the Trash" : ""} has an open ask for each of these funds.`
      : `${a.name || "One person"}${a.trashed ? ", who is in the Trash," : ""} has an open ask for ${x} and another for ${y}.`;
    // An ask of somebody in the Trash still holds its place, and no screen shows it until they are back.
    return `These can't be merged yet. ${who} ${a.trashed ? "Restore them, close one of the two, then merge." : "Close one of the two, then merge."}${more(asks.length)}`;
  }
  return null;
}
// What the database refused, because somebody added a split, a budget or an ask at that same moment.
const REFUSED = new Set(["uq_gift_fund_lines", "budgets_account_year_fund_basis", "opportunities_one_open_per_fund"]);
const clashed = e => !!e && (e.code === "GIFT_BUSY" || e.code === "FUNDS_CHANGED" || e.code === "40P01" || (e.code === "23505" && REFUSED.has(e.constraint)));

module.exports = { blocked, clashed, becomesOne, stayed };
