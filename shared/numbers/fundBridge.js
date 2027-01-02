// shared/numbers/fundBridge.js · FIX-83 item 1. WHEN TWO TOTALS DIFFER FOR A GOOD REASON, ONE LINE SAYS WHY.
//
// The fleet read three pairs of honest figures side by side with nothing between them to say why they differ:
//
//   received      a fund's Posted in and its Received, for the same year to date.
//                 Posted in is the ledger's income rows; Received is the gifts that name the fund.
//   unrestricted  the Unrestricted balance and Posted (every year). The balance is the ledger's money in less
//                 money out on the unrestricted funds; Posted is the gifts the ledger carries, on any fund.
//   posted        Posted (every fund, every year) and the default fund's Received (one fund, one year).
//   monthly       FIX-88: a month's income in Finance's Monthly Breakdown and the same month in Overview's "Money in, by
//                 month". The first is the ledger's income rows and the gifts not posted yet; the second is the gifts,
//                 and the rows marked not a gift.
//
// Each bridge is the first figure less the second. BRIDGE_ROWS lists every row that is in one and not the other
// (or in both at two amounts), signed, each with the one reason it is there, so the rows add up to the gap to the
// cent. The gap itself is NOT read from those rows: it is the two figures as the screen shows them, subtracted. If
// the rows ever miss it, `unexplainedCents` is what they miss, the line says so, and it is logged: that is a bug.
//
// The line opens its rows: figure source `fund-bridge` (server/reports/ledgerSources.js).
"use strict";
const { MONEY, LIVE, GIVER } = require("./money");
const { GIFT_FUND_ROWS, LEDGER_FUND_ROWS, HOLDS } = require("./fundLines");
const { POSTED } = require("./ledgerStatus");

const KINDS = ["received", "unrestricted", "posted", "monthly"];
// The reasons, in the order the line says them. `one` reads after an amount: "$40.00 of other income".
const WHY = {
  other_income: "of other income",
  no_fund: "of gifts that name no fund",
  other_fund: "of gifts posted to other funds",
  other_day: "of gifts dated or posted outside this period",
  amount: "where a gift and its ledger row differ",
  restricted: "of gifts posted to restricted funds",
  unplaced: "posted to no fund",
  waiting: "waiting to post",
  paid_out: "paid out",
};
const PLANT = process.env.TEST_MODE === "1" ? String(process.env.FIX83_PLANT || "") : "";   // tests plant a missing row here
const planted = why => (PLANT && PLANT === why ? "AND FALSE" : "");

const DAY = x => `LEFT(COALESCE(${x}, ''), 10)`;
const NAMED = `${GIFT_FUND_ROWS("g")} gf ON gf.gift_id = g.id`;
const GIFT_ROWS = (cols, where) => `SELECT ${cols} FROM gifts g JOIN ${GIVER("g")} d ON TRUE JOIN ${NAMED}
     WHERE g.org_id = ? AND ${LIVE("d")} AND ${where}`;

const NAME = a => `COALESCE(NULLIF(${a}.vendor_donor, ''), ${a}.description)`;

// { sql, args }: rows of (fund_id, why, id, type, gift_id, cents, name, date); name and date only on a row that is no gift. fund_id is null on the two org-wide bridges.
function bridgeRows(kind, orgId, { from = null, to = null, defaultId = null } = {}) {
  if (kind === "received") {
    return {
      sql: `
  WITH gl AS (${GIFT_ROWS("gf.gift_id, gf.fund_id, SUM(ROUND(gf.amount * 100))::bigint AS cents", `${MONEY("g")} AND gf.fund_id IS NOT NULL AND g.date >= ? AND g.date <= ? GROUP BY 1, 2`)}),
  al AS (SELECT * FROM ${LEDGER_FUND_ROWS()} ft WHERE ft.type = 'income' AND ft.date >= ? AND ft.date <= ?),
  il AS (SELECT * FROM al WHERE fund_id IS NOT NULL),
  rl AS (SELECT gift_id, fund_id, SUM(ROUND(amount * 100))::bigint AS cents FROM il WHERE gift_id IS NOT NULL GROUP BY 1, 2)
  SELECT il.fund_id, 'other_income' AS why, il.id, 'transaction' AS type, NULL::text AS gift_id, ROUND(il.amount * 100)::bigint AS cents, ${NAME("il")} AS name, il.date
    FROM il WHERE il.gift_id IS NULL ${planted("other_income")}
  UNION ALL
  SELECT x.fund_id, x.why, x.gift_id, 'gift', x.gift_id, x.cents, NULL, NULL FROM (
    SELECT COALESCE(gl.fund_id, rl.fund_id) AS fund_id, g.id AS gift_id, COALESCE(rl.cents, 0) - COALESCE(gl.cents, 0) AS cents,
           CASE WHEN gl.gift_id IS NOT NULL AND rl.gift_id IS NOT NULL THEN 'amount'
                WHEN gl.gift_id IS NOT NULL AND NOT ${POSTED("g")} THEN 'waiting'
                WHEN rl.gift_id IS NOT NULL AND COALESCE(g.fund_id, '') = '' AND NOT EXISTS (SELECT 1 FROM gift_fund_lines l WHERE l.gift_id = ${HOLDS("g")} AND l.org_id IS NOT DISTINCT FROM g.org_id) THEN 'no_fund'
                WHEN rl.gift_id IS NOT NULL AND (${DAY("g.date")} < ? OR ${DAY("g.date")} > ?) THEN 'other_day'
                WHEN gl.gift_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM al WHERE al.gift_id = g.id) THEN 'other_day'
                ELSE 'other_fund' END AS why
      FROM gl FULL JOIN rl ON rl.gift_id = gl.gift_id AND rl.fund_id = gl.fund_id
      JOIN gifts g ON g.id = COALESCE(gl.gift_id, rl.gift_id)) x
   WHERE x.cents <> 0`,
      args: [orgId, from, to, orgId, orgId, from, to, from, to],
    };
  }
  if (kind === "unrestricted") {
    return {
      sql: `
  WITH ll AS (SELECT ft.id, ft.type, ft.gift_id, ${NAME("ft")} AS name, ft.date, f.id AS fund_id, COALESCE(f.restricted, false) AS restricted, ROUND(ft.amount * 100)::bigint AS cents
                FROM ${LEDGER_FUND_ROWS()} ft LEFT JOIN fin_funds f ON f.id = ft.fund_id AND f.org_id = ft.org_id
               WHERE ft.type IN ('income', 'expense')),
  gl AS (SELECT g.id AS gift_id, ROUND(g.amount * 100)::bigint AS cents FROM gifts g JOIN ${GIVER("g")} d ON TRUE
          WHERE g.org_id = ? AND ${LIVE("d")} AND ${MONEY("g")} AND ${POSTED("g")}),
  rl AS (SELECT gift_id, SUM(cents)::bigint AS cents, SUM(cents) FILTER (WHERE fund_id IS NOT NULL AND restricted)::bigint AS held,
                SUM(cents) FILTER (WHERE fund_id IS NULL)::bigint AS loose
           FROM ll WHERE type = 'income' AND gift_id IS NOT NULL GROUP BY 1)
  SELECT NULL::text AS fund_id, CASE WHEN ll.type = 'income' THEN 'other_income' ELSE 'paid_out' END AS why, ll.id, 'transaction' AS type, NULL::text AS gift_id,
         CASE WHEN ll.type = 'income' THEN ll.cents ELSE -ll.cents END AS cents, ll.name, ll.date
    FROM ll WHERE ll.fund_id IS NOT NULL AND NOT ll.restricted AND (ll.type = 'expense' OR ll.gift_id IS NULL) ${PLANT === "other_income" ? "AND ll.type <> 'income'" : ""}
  UNION ALL SELECT NULL, 'restricted', gift_id, 'gift', gift_id, -held, NULL, NULL FROM rl WHERE COALESCE(held, 0) <> 0
  UNION ALL SELECT NULL, 'unplaced', gift_id, 'gift', gift_id, -loose, NULL, NULL FROM rl WHERE COALESCE(loose, 0) <> 0
  UNION ALL SELECT NULL, 'amount', COALESCE(gl.gift_id, rl.gift_id), 'gift', COALESCE(gl.gift_id, rl.gift_id), COALESCE(rl.cents, 0) - COALESCE(gl.cents, 0), NULL, NULL
    FROM gl FULL JOIN rl ON rl.gift_id = gl.gift_id WHERE COALESCE(rl.cents, 0) <> COALESCE(gl.cents, 0)`,
      args: [orgId, orgId, orgId],
    };
  }
  if (kind === "monthly") {   // fund_id carries the month, YYYY-MM: one bridge for each
    const M = a => `LEFT(${a}.date, 7)`;
    return {
      sql: `
  WITH ml AS (SELECT ft.id, ft.gift_id, COALESCE(ft.source, '') AS source, ${M("ft")} AS m, ${NAME("ft")} AS name, ft.date, ROUND(ft.amount * 100)::bigint AS cents
                FROM ${LEDGER_FUND_ROWS()} ft WHERE ft.type = 'income' AND ft.date >= ? AND ft.date <= ?),
  rl AS (SELECT gift_id, m, SUM(cents)::bigint AS cents FROM ml WHERE gift_id IS NOT NULL AND source <> 'not_a_gift' GROUP BY 1, 2),
  gl AS (SELECT g.id AS gift_id, ${M("g")} AS m, ROUND(g.amount * 100)::bigint AS cents, ${POSTED("g")} AS posted
           FROM gifts g JOIN ${GIVER("g")} d ON TRUE WHERE g.org_id = ? AND ${LIVE("d")} AND ${MONEY("g")} AND g.date >= ? AND g.date <= ?)
  SELECT ml.m AS fund_id, 'other_income' AS why, ml.id, 'transaction' AS type, NULL::text AS gift_id, ml.cents, ml.name, ml.date
    FROM ml WHERE ml.gift_id IS NULL AND ml.source <> 'not_a_gift' ${planted("other_income")}
  UNION ALL
  SELECT x.m, x.why, x.gift_id, 'gift', x.gift_id, x.cents, NULL, NULL FROM (
    SELECT COALESCE(gl.m, rl.m) AS m, COALESCE(gl.gift_id, rl.gift_id) AS gift_id,
           COALESCE(rl.cents, 0) + (CASE WHEN gl.gift_id IS NOT NULL AND NOT gl.posted THEN gl.cents ELSE 0 END) - COALESCE(gl.cents, 0) AS cents,
           CASE WHEN gl.gift_id IS NOT NULL AND rl.gift_id IS NOT NULL THEN 'amount' ELSE 'other_day' END AS why
      FROM gl FULL JOIN rl ON rl.gift_id = gl.gift_id AND rl.m = gl.m) x
   WHERE x.cents <> 0`,
      args: [orgId, orgId, from, to, orgId, from, to],
    };
  }
  return {
    sql: `
  SELECT NULL::text AS fund_id, x.why, x.gift_id AS id, 'gift' AS type, x.gift_id, x.cents, NULL::text AS name, NULL::text AS date FROM (
    SELECT y.gift_id, CASE WHEN NOT y.posted THEN -y.cents ELSE y.cents END AS cents,
           CASE WHEN NOT y.posted THEN 'waiting' WHEN y.fund_id IS NULL THEN 'no_fund' WHEN y.fund_id <> ? THEN 'other_fund' ELSE 'other_day' END AS why
      FROM (${GIFT_ROWS(`gf.gift_id, gf.fund_id, ROUND(gf.amount * 100)::bigint AS cents, ${POSTED("g")} AS posted,
                         (gf.fund_id IS NOT NULL AND gf.fund_id = ? AND g.date >= ? AND g.date <= ?) AS received`, MONEY("g"))}) y
     WHERE y.posted <> y.received) x WHERE x.cents <> 0`,
    args: [defaultId, defaultId, from, to, orgId],
  };
}

const usd = c => "$" + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const list = xs => (xs.length < 3 ? xs.join(" and ") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

// "Includes $40.00 of other income, less $12.50 paid out."
function bridgeWords(parts, unexplainedCents) {
  const say = sign => Object.keys(WHY).map(k => parts.find(p => p.why === k && Math.sign(p.cents) === sign)).filter(Boolean).map(p => `${usd(p.cents)} ${WHY[p.why]}`);
  const plus = say(1), less = say(-1);
  const line = plus.length ? `Includes ${list(plus)}${less.length ? `, less ${list(less)}` : ""}.` : less.length ? `Leaves out ${list(less)}.` : "";
  return `${line}${unexplainedCents ? ` ${usd(unexplainedCents)} of the difference has no row behind it. Please tell Steward.` : ""}`.trim();
}

// The line for one pair. `gapCents` is the first figure less the second, as the screen shows them. Null when they agree.
function bridgeOf(kind, parts, gapCents, params, beside) {
  if (!gapCents) return null;
  let sum = 0;
  for (const p of parts) sum += p.cents;
  const unexplainedCents = gapCents - sum;
  if (unexplainedCents) console.error(`[fund-bridge] ${kind}: the rows miss the gap by ${unexplainedCents} cents`, JSON.stringify(params));
  return { kind, beside, cents: gapCents, amount: gapCents / 100, parts, unexplainedCents, sentence: bridgeWords(parts, unexplainedCents),
    source: { key: "fund-bridge", params: { kind, ...params } } };
}

// Map fundId (or "" on an org-wide bridge) -> [{ why, cents, n }]. A refund of a gift that names no fund nets against it.
async function bridgeParts(query, orgId, kind, o) {
  const b = bridgeRows(kind, orgId, o), out = new Map();
  const rows = await query(`SELECT COALESCE(b.fund_id, '') AS fund_id, b.why, SUM(b.cents)::bigint AS cents, COUNT(*)::int AS n FROM (${b.sql}) b GROUP BY 1, 2`, b.args);
  for (const r of rows) { if (!out.has(r.fund_id)) out.set(r.fund_id, []); out.get(r.fund_id).push({ why: r.why, cents: Number(r.cents), n: r.n }); }
  return out;
}

// Each fund's Posted in beside its Received, over one period. `books`: fundCard's map, read for the same period.
async function receivedBridges(query, orgId, { books, from, to }) {
  const parts = await bridgeParts(query, orgId, "received", { from, to }), out = new Map();
  for (const [id, b] of books) out.set(id, bridgeOf("received", parts.get(id) || [], b.inPeriodCents - b.receivedCents, { fund: id, from, to }, "Received"));
  return out;
}
async function unrestrictedBridge(query, orgId, { unrestrictedCents, postedCents }) {
  if (unrestrictedCents === postedCents) return null;
  const parts = await bridgeParts(query, orgId, "unrestricted");
  return bridgeOf("unrestricted", parts.get("") || [], unrestrictedCents - postedCents, {}, "Posted");
}
async function postedBridge(query, orgId, { postedCents, receivedCents, defaultId, defaultName, from, to }) {
  if (!defaultId || postedCents === receivedCents) return null;
  const parts = await bridgeParts(query, orgId, "posted", { from, to, defaultId });
  return bridgeOf("posted", parts.get("") || [], postedCents - receivedCents, { from, to }, `what ${defaultName} received this fiscal year`);
}

// Each month whose income reads differently in the two places: Map 'YYYY-MM' -> its line. `pairs`: [{ month, from, to,
// incomeCents, moneyInCents }], both as the screens show them. No month differs, nothing is read.
async function monthlyBridges(query, orgId, pairs) {
  const off = pairs.filter(p => p.incomeCents !== p.moneyInCents), out = new Map();
  if (!off.length) return out;
  const parts = await bridgeParts(query, orgId, "monthly", { from: off.reduce((a, p) => (p.from < a ? p.from : a), off[0].from), to: off.reduce((a, p) => (p.to > a ? p.to : a), off[0].to) });
  for (const p of off) out.set(p.month, bridgeOf("monthly", parts.get(p.month) || [], p.incomeCents - p.moneyInCents, { from: p.from, to: p.to }, "Money in, by month"));
  return out;
}

module.exports = { monthlyBridges, KINDS, WHY, bridgeRows, bridgeWords, bridgeOf, receivedBridges, unrestrictedBridge, postedBridge };
