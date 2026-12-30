// shared/numbers/fundLines.js · GIFTS-2. ONE GIFT, SPLIT ACROSS FUNDS.
//
// A $500 gift given "$300 to the food pantry, $200 wherever it's needed" is ONE
// gift: one donor gift, one receipt, one deposit line, one ledger row. Its fund
// lines live in `gift_fund_lines` (one row per fund, amounts in dollars) and
// must add up to the gift, to the cent. A gift with no lines is a gift on its
// own `fund_id`, exactly as before. `gifts.fund_id` on a split gift names the
// largest line, so every reader that never heard of lines still sees a real
// fund; every reader that sums BY FUND goes through the two fragments below.
//
//   GIFT_FUND_ROWS(alias)   a gift's money by fund: its lines, or itself.
//   LEDGER_FUND_ROWS        the ledger by fund: a split gift's one income row
//                           cut by its lines, every other row as it is.
//
// The ledger row is cut in proportion (a partially refunded $500 gift whose row
// now says $400 cuts $240/$160), and the last line takes the remainder so the
// pieces always foot to the row, to the cent.
"use strict";
// TRASH-1: a trashed person's ledger rows are in no fund (LEDGER_LIVE, money.js).
const { LEDGER_LIVE } = require("./money");

const MAX_LINES = 12;

// The refusal, or null. `lines` as the form sends them: [{ fundId, amount }].
// Amounts in dollars (numbers or strings); compared in cents.
function linesRefusal(amount, lines) {
  if (!Array.isArray(lines)) return "Fund lines must be a list.";
  if (lines.length < 2) return "A split needs two or more fund lines.";
  if (lines.length > MAX_LINES) return `A split can have at most ${MAX_LINES} fund lines.`;
  const seen = new Set();
  let sum = 0;
  for (const l of lines) {
    const fid = l && String(l.fundId || l.fund_id || "").trim();
    if (!fid) return "Every fund line needs a fund.";
    if (seen.has(fid)) return "Each fund can appear on one line only.";
    seen.add(fid);
    const c = cents(l.amount);
    if (!(c > 0)) return "Every fund line needs an amount above $0.";
    sum += c;
  }
  const want = cents(amount);
  if (sum !== want) return `The fund lines add up to ${dollars(sum)}, and the gift is ${dollars(want)}. They must match before it saves.`;
  return null;
}

function cents(x) {
  const n = Number(String(x == null ? "" : x).replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}
function dollars(c) {
  return "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// The lines normalised for writing: [{ fundId, cents }], largest first.
function normalLines(lines) {
  return lines.map(l => ({ fundId: String(l.fundId || l.fund_id).trim(), cents: cents(l.amount) }))
    .sort((a, b) => b.cents - a.cents || a.fundId.localeCompare(b.fundId));
}

// A derived table with one row per (gift, fund): `gift_id`, `fund_id`,
// `amount`. A gift with lines gives one row per line; any other gift gives
// itself. Use as `FROM gifts g JOIN ${GIFT_FUND_ROWS("g")} gf ON gf.gift_id = g.id`.
// FIX-228: the gift is read again by its own id beside ONE LEFT JOIN on its lines. Written this way Postgres folds it
// into the caller's query and reads the lines once, all together, however many there are and however old its count of them.
// The form before it looked twice for each gift (the lines, then NOT EXISTS), and one fund's Giving summary at 110,000
// gifts was refused after 10 s. Keep the caller's alias out of the LEFT JOIN's ON: with it there the lines are looked
// up gift by gift again, and right after a few thousand gifts are split that is refused too.
// A line is told by its gift_id, never by its fund: a line with no fund stays with no fund.
const GIFT_FUND_ROWS = (g) => `LATERAL (
    SELECT own_gift.id AS gift_id,
           CASE WHEN own_line.gift_id IS NULL THEN own_gift.fund_id ELSE own_line.fund_id END AS fund_id,
           CASE WHEN own_line.gift_id IS NULL THEN own_gift.amount ELSE own_line.amount END AS amount
      FROM gifts own_gift
      LEFT JOIN gift_fund_lines own_line ON own_line.gift_id = own_gift.id AND own_line.org_id = own_gift.org_id
     WHERE own_gift.id = ${g}.id
  )`;

// SPEED-6: the same rows as GIFT_FUND_ROWS, as a plain LEFT JOIN, for the one query that reads every gift in a period to
// sum it (Gifts by fund). Kept beside the shared form on purpose (FIX-228): timed on 35,000 gifts in a year, this is
// 125 ms and the shared form 189, because this one doesn't read the gift again. Use the alias `fl` and read FUND_OF and
// AMOUNT_OF in place of gf.fund_id and gf.amount.
const FUND_LINE_JOIN = (g) => `LEFT JOIN gift_fund_lines fl ON fl.gift_id = ${g}.id AND fl.org_id = ${g}.org_id`;
const FUND_OF = (g) => `(CASE WHEN fl.gift_id IS NULL THEN ${g}.fund_id ELSE fl.fund_id END)`;
const AMOUNT_OF = (g) => `(CASE WHEN fl.gift_id IS NULL THEN ${g}.amount ELSE fl.amount END)`;

// fin_transactions with a split gift's row cut by its lines. Same columns as
// fin_transactions (`id` stays the row's own id, so a cut row is still that
// row), `fund_id` and `amount` replaced. `$ORG` is the caller's org param.
const LEDGER_FUND_ROWS = (orgParam = "?") => `(
    SELECT ft.id, ft.org_id, ft.date, ft.type, ft.description, ft.vendor_donor, ft.account_id,
           ft.grant_id, ft.gift_id, ft.donor_id, ft.source, ft.fund_id, ft.amount
      FROM fin_transactions ft
     WHERE ft.org_id = ${orgParam} AND ${LEDGER_LIVE("ft")}
       AND NOT (ft.gift_id IS NOT NULL AND EXISTS (SELECT 1 FROM gift_fund_lines l WHERE l.gift_id = ft.gift_id AND l.org_id = ft.org_id))
    UNION ALL
    SELECT ft.id, ft.org_id, ft.date, ft.type, ft.description, ft.vendor_donor, ft.account_id,
           ft.grant_id, ft.gift_id, ft.donor_id, ft.source, c.fund_id,
           (CASE WHEN c.rn = c.n THEN c.row_cents - c.before_cents ELSE c.share_cents END) / 100.0 AS amount
      FROM fin_transactions ft
      JOIN LATERAL (
        SELECT x.*, COALESCE(SUM(x.share_cents) OVER (ORDER BY x.rn ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS before_cents
          FROM (SELECT l.fund_id,
                       ROUND(ft.amount * 100)::bigint AS row_cents,
                       ROUND(ROUND(ft.amount * 100) * ROUND(l.amount * 100) / NULLIF(SUM(ROUND(l.amount * 100)) OVER (), 0))::bigint AS share_cents,
                       ROW_NUMBER() OVER (ORDER BY l.amount DESC, l.fund_id) AS rn,
                       COUNT(*) OVER () AS n
                  FROM gift_fund_lines l WHERE l.gift_id = ft.gift_id AND l.org_id = ft.org_id) x
      ) c ON TRUE
     WHERE ft.org_id = ${orgParam} AND ft.gift_id IS NOT NULL AND ${LEDGER_LIVE("ft")}
  )`;

// The cents of the fund rows above, summed (alias of GIFT_FUND_ROWS's table).
const LINES_CENTS = (gf = "gf") => `COALESCE(SUM(ROUND(${gf}.amount * 100)), 0)::bigint`;

// Lines for a set of gifts, for the screens: Map giftId → [{ fundId, fundName, amount }].
async function linesFor(query, orgId, giftIds) {
  const ids = [...new Set((giftIds || []).filter(Boolean))];
  const out = new Map();
  if (!ids.length) return out;
  const rows = await query(
    `SELECT l.gift_id, l.fund_id, f.name AS fund_name, f.restricted, l.amount
       FROM gift_fund_lines l LEFT JOIN fin_funds f ON f.id = l.fund_id AND f.org_id = l.org_id
      WHERE l.org_id = ? AND l.gift_id = ANY(?::text[])
      ORDER BY l.gift_id, l.amount DESC, l.fund_id`, [orgId, ids]);
  for (const r of rows) {
    if (!out.has(r.gift_id)) out.set(r.gift_id, []);
    out.get(r.gift_id).push({ fundId: r.fund_id, fundName: r.fund_name || "A fund that is gone", restricted: !!r.restricted, amount: Number(r.amount) });
  }
  return out;
}

// MOPUP-3 · A FUND FILTER BY FUND LINE (the bookkeeper's report). FUND_HIT:
// gift `g` has a fund row (its lines, or itself when it has none) on the fund
// (one `?`, the fund id). FUND_CENTS: the cents of those rows (one `?`).
const FUND_HIT = (g = "g") => `EXISTS (SELECT 1 FROM ${GIFT_FUND_ROWS(g)} bf WHERE bf.fund_id = ?)`;
const FUND_CENTS = (g = "g") => `(SELECT SUM(bf.amount * 100) FROM ${GIFT_FUND_ROWS(g)} bf WHERE bf.fund_id = ?)`;

// TRUTH-3: the money on gift rows that name any of these funds (fund merge's preview), in cents.
async function giftCentsOnFunds(query, orgId, fundIds) {
  const [r] = await query(`SELECT COALESCE(SUM(ROUND(g.amount * 100)), 0)::bigint AS c FROM gifts g WHERE g.org_id = ? AND g.fund_id = ANY(?::text[])`, [orgId, fundIds]);
  return Number(r && r.c) || 0;
}

module.exports = { FUND_LINE_JOIN, FUND_OF, AMOUNT_OF, giftCentsOnFunds, linesRefusal, normalLines, GIFT_FUND_ROWS, LINES_CENTS, LEDGER_FUND_ROWS, linesFor, MAX_LINES, cents, FUND_HIT, FUND_CENTS };
