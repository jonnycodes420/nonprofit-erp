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
// FIX-227 · ONE RULE, AND IT IS READ HERE, NEVER STORED. A refund row (`refund_of`) holds no lines of its own: it uses the
// lines of the gift it refunds (HOLDS). What a line gets of a row is PART: the gift's own money on that line, cut to what
// the gift says today; and for a refund, the cut of everything refunded up to and including it, less the cut of everything
// refunded before it. So however many refunds there are, a fund gives back its share of what has been refunded so far, and
// a gift refunded in full leaves nothing on any fund. The last line takes the remainder, so the parts foot to the cent.
// One gift on one fund is untouched: its refund has the fund on its own row (server/core/splitFunds.js keeps the two together).
"use strict";
// TRASH-1: a trashed person's ledger rows are in no fund (LEDGER_LIVE, money.js).
const { LEDGER_LIVE } = require("./money");
const { CONFIRMED } = require("./giftCheck");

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

// Which gift's lines a row uses: the gift it refunds, or itself.
const HOLDS = (g) => `COALESCE(${g}.refund_of, ${g}.id)`;
// Everything refunded off a refund's gift before this refund, in cents. A refund nobody has confirmed is in no total yet
// (countsInTotals.js), so it takes no place in line either: the refunds that count share the gift out exactly.
const REFUNDED_BEFORE = (g) => `(SELECT COALESCE(-SUM(ROUND(cut_r.amount * 100)), 0) FROM gifts cut_r WHERE cut_r.org_id = ${g}.org_id AND cut_r.refund_of = ${g}.refund_of AND ${CONFIRMED("cut_r")}
      AND (COALESCE(cut_r.created_at, '-infinity'), cut_r.id) < (COALESCE(${g}.created_at, '-infinity'), ${g}.id))`;
// One gift's lines, each with its cents of the money between two running totals: `from`, and `add` more (in cents).
const CUT = (giftId, orgId, from, add) => `(SELECT cut_y.fund_id,
        (CASE WHEN cut_y.rn = cut_y.n THEN (cut_y.upto - SUM(cut_y.b) OVER () + cut_y.b) - (cut_y.start - SUM(cut_y.a) OVER () + cut_y.a) ELSE cut_y.b - cut_y.a END)::bigint AS cents
      FROM (SELECT cut_l.fund_id, cut_t.start, cut_t.upto, ROW_NUMBER() OVER (ORDER BY cut_l.amount DESC, cut_l.fund_id) AS rn, COUNT(*) OVER () AS n,
                   ROUND(cut_t.start * ROUND(cut_l.amount * 100) / NULLIF(SUM(ROUND(cut_l.amount * 100)) OVER (), 0)) AS a,
                   ROUND(cut_t.upto * ROUND(cut_l.amount * 100) / NULLIF(SUM(ROUND(cut_l.amount * 100)) OVER (), 0)) AS b
              FROM gift_fund_lines cut_l CROSS JOIN (SELECT cut_s.start, cut_s.start + ${add} AS upto FROM (SELECT ${from} AS start OFFSET 0) cut_s) cut_t
             WHERE cut_l.gift_id = ${giftId} AND cut_l.org_id IS NOT DISTINCT FROM ${orgId}) cut_y)`;
// Line `l`'s dollars of `cents`, which is row `g`'s money (its own amount, or its row in the books). Asked line by line and
// only where it is needed: nearly every line is simply its own amount. Never join the cut as a table, which on 200,000
// gifts takes minutes, and never call a table `l` or `g` inside it. A gift's lines are looked up by the gift alone, and the
// organization is checked with IS NOT DISTINCT FROM, which no index answers: with a plain = and an old count of the lines,
// Postgres picked the organization's index and read every line it has for each line (a fund's Giving summary: 10 s, refused).
const PART = (g, l, cents) => `(CASE WHEN ${g}.refund_of IS NULL AND ${cents} = (SELECT SUM(cut_w.amount) * 100 FROM gift_fund_lines cut_w WHERE cut_w.gift_id = ${l}.gift_id AND cut_w.org_id IS NOT DISTINCT FROM ${l}.org_id)
      THEN ${l}.amount
      WHEN ${g}.refund_of IS NULL
      THEN ROUND((SELECT cut_c.cents FROM ${CUT(`${l}.gift_id`, `${l}.org_id`, "0", cents)} cut_c WHERE cut_c.fund_id = ${l}.fund_id) / 100.0, 2)
      ELSE ROUND(SIGN(${cents}) * (SELECT cut_c.cents FROM ${CUT(`${l}.gift_id`, `${l}.org_id`, REFUNDED_BEFORE(g), `ABS(${cents})`)} cut_c WHERE cut_c.fund_id = ${l}.fund_id) / 100.0, 2) END)`;
const CENTS_OF = (g) => `ROUND(${g}.amount * 100)`;

// A derived table with one row per (gift, fund): `gift_id`, `fund_id`,
// `amount`. A gift with lines gives one row per line, and so does a refund of it; any other gift gives
// itself. Use as `FROM gifts g JOIN ${GIFT_FUND_ROWS("g")} gf ON gf.gift_id = g.id`.
// FIX-228: the gift is read again by its own id beside ONE LEFT JOIN on its lines. Written this way Postgres folds it
// into the caller's query and reads the lines once, all together, however many there are and however old its count of them.
// The form before it looked twice for each gift (the lines, then NOT EXISTS), and one fund's Giving summary at 110,000
// gifts was refused after 10 s. Keep the caller's alias out of the LEFT JOIN's ON: with it there the lines are looked
// up gift by gift again, and right after a few thousand gifts are split that is refused too.
// The gift is held to its organization too: a refund is looked up by the gift it refunds (HOLDS), which no index on id answers, and
// without it one fund's Giving summary read every organization's gifts (FIX-227).
// A line is told by its gift_id, never by its fund: a line with no fund stays with no fund.
const GIFT_FUND_ROWS = (g) => `LATERAL (
    SELECT own_gift.id AS gift_id,
           CASE WHEN own_line.gift_id IS NULL THEN own_gift.fund_id ELSE own_line.fund_id END AS fund_id,
           CASE WHEN own_line.gift_id IS NULL THEN own_gift.amount ELSE ${PART("own_gift", "own_line", CENTS_OF("own_gift"))} END AS amount
      FROM gifts own_gift
      LEFT JOIN gift_fund_lines own_line ON own_line.gift_id = ${HOLDS("own_gift")} AND own_line.org_id IS NOT DISTINCT FROM own_gift.org_id
     WHERE own_gift.id = ${g}.id AND own_gift.org_id = ${g}.org_id
  )`;

// The same rows, for a caller that already has the gift and narrows it (a period, a person): no second read of the gift, so only
// the gifts the caller keeps are matched to their lines, all together. Through GIFT_FUND_ROWS Postgres matched every gift the
// organization ever had before it looked at the dates: one fund's Giving summary asks fourteen questions, and took 1.7 s on
// GitHub's machines. Use it in place of `JOIN ${GIFT_FUND_ROWS("g")} gf ON gf.gift_id = g.id`, and read `gf` as before. It names
// one table more, `gf_line`. The SELECT without a FROM is only names: Postgres folds it away.
const GIFT_FUND_JOIN = (g) => `LEFT JOIN gift_fund_lines gf_line ON gf_line.gift_id = ${HOLDS(g)} AND gf_line.org_id IS NOT DISTINCT FROM ${g}.org_id
     CROSS JOIN LATERAL (SELECT ${g}.id AS gift_id, CASE WHEN gf_line.gift_id IS NULL THEN ${g}.fund_id ELSE gf_line.fund_id END AS fund_id,
            CASE WHEN gf_line.gift_id IS NULL THEN ${g}.amount ELSE ${PART(g, "gf_line", CENTS_OF(g))} END AS amount) gf`;

// SPEED-6: the same rows as GIFT_FUND_ROWS, as a plain LEFT JOIN, for the one query that reads every gift in a period to
// sum it (Gifts by fund). Kept beside the shared form on purpose (FIX-228): timed on 35,000 gifts in a year, this is
// 125 ms and the shared form 189, because this one doesn't read the gift again. Use the alias `fl` and read FUND_OF and
// AMOUNT_OF in place of gf.fund_id and gf.amount.
const FUND_LINE_JOIN = (g) => `LEFT JOIN gift_fund_lines fl ON fl.gift_id = ${HOLDS(g)} AND fl.org_id IS NOT DISTINCT FROM ${g}.org_id`;
const FUND_OF = (g) => `(CASE WHEN fl.gift_id IS NULL THEN ${g}.fund_id ELSE fl.fund_id END)`;
const AMOUNT_OF = (g) => `(CASE WHEN fl.gift_id IS NULL THEN ${g}.amount ELSE ${PART(g, "fl", CENTS_OF(g))} END)`;

// fin_transactions with a split gift's row, and the row of a refund of it, cut by the gift's lines. Same columns as
// fin_transactions (`id` stays the row's own id, so a cut row is still that row), `fund_id` and `amount` replaced.
// `$ORG` is the caller's org param, asked twice. The lines are held to the row's own organization, never to the param and never with a
// plain =, for the reason PART gives: right after 6,000 gifts were split, Finance's fund cards were refused after 10 s.
const LEDGER_FUND_ROWS = (orgParam = "?") => `(
    SELECT ft.id, ft.org_id, ft.date, ft.type, ft.description, ft.vendor_donor, ft.account_id,
           ft.grant_id, ft.gift_id, ft.donor_id, ft.source,
           CASE WHEN ll.gift_id IS NULL THEN ft.fund_id ELSE ll.fund_id END AS fund_id,
           CASE WHEN ll.gift_id IS NULL THEN ft.amount ELSE ${PART("lg", "ll", CENTS_OF("ft"))} END AS amount
      FROM fin_transactions ft
      LEFT JOIN gifts lg ON lg.id = ft.gift_id AND lg.org_id = ft.org_id
      LEFT JOIN gift_fund_lines ll ON ll.gift_id = ${HOLDS("lg")} AND ll.org_id IS NOT DISTINCT FROM ft.org_id
     WHERE ${orgParam}::text IS NOT NULL AND ft.org_id = ${orgParam} AND ${LEDGER_LIVE("ft")}
  )`;

// The cents of the fund rows above, summed (alias of GIFT_FUND_ROWS's table).
const LINES_CENTS = (gf = "gf") => `COALESCE(SUM(ROUND(${gf}.amount * 100)), 0)::bigint`;

// Every row's parts, refunds included, for a set of gifts: Map id → [{ fundId, fundName, cents, weight }], largest line first.
// `cents` is the part (GIFT_FUND_ROWS above, the same SQL); `weight` is the gift's own line, in cents. A gift on one fund isn't in it.
async function partsFor(query, orgId, giftIds) {
  const ids = [...new Set((giftIds || []).filter(Boolean))], out = new Map();
  if (!ids.length) return out;
  const rows = await query(
    `SELECT g.id, fl.fund_id, f.name AS fund_name, ROUND(fl.amount * 100)::bigint AS weight, ROUND(${AMOUNT_OF("g")} * 100)::bigint AS cents
       FROM gifts g JOIN gift_fund_lines fl ON fl.gift_id = ${HOLDS("g")} AND fl.org_id IS NOT DISTINCT FROM g.org_id
       LEFT JOIN fin_funds f ON f.id = fl.fund_id AND f.org_id = fl.org_id
      WHERE g.org_id = ? AND g.id = ANY(?::text[])
      ORDER BY g.id, fl.amount DESC, fl.fund_id`, [orgId, ids]);
  for (const r of rows) {
    if (!out.has(r.id)) out.set(r.id, []);
    out.get(r.id).push({ fundId: r.fund_id, fundName: r.fund_name || "A fund that is gone", cents: Number(r.cents), weight: Number(r.weight) });
  }
  return out;
}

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

module.exports = { HOLDS, partsFor, FUND_LINE_JOIN, GIFT_FUND_JOIN, FUND_OF, AMOUNT_OF, giftCentsOnFunds, linesRefusal, normalLines, GIFT_FUND_ROWS, LINES_CENTS, LEDGER_FUND_ROWS, linesFor, MAX_LINES, cents, FUND_HIT, FUND_CENTS };
