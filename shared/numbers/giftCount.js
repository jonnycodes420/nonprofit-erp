// shared/numbers/giftCount.js · TRUTH-3. ONE RULE FOR COUNTING A GIFT.
//
// A gift is COUNTED when it is a hard-credit gift with an amount above zero
// (money.js GIFT). A $0 row, a refund, and a soft or matching credit row show
// in history, labeled, but are never counted, averaged or receipted. The fleet
// (W-1107-Donors-21X) found a $0 soft-credit row counted 7 in one place and 6
// in another, "1 gift" beside "no gifts yet" for the same year in By year, and
// an average over 502 under a headline of 503. Every count, average, export
// and the By year view reads this file.
"use strict";
const { GIFT, KEPT, isGift, isMoney, centsOf: centsOfRow } = require("./money");

// SQL: gift row `g` is counted.
const COUNTED = (g = "g") => GIFT(g);
// KEPT (money.js, re-exported here) · FLOWS-11 (W-1113-Finance-27X): the amount half of the rule, for a read that already
// leaves out credit rows its own way: above $0, not refunded in full, and confirmed (FIX-70). A bare
// `amount > 0` kept a gift refunded in full as "1 gift", "First $25", "gave once".
// SQL: how many gifts person `d` has on file, by the rule.
const GIFT_COUNT = (d = "d") => `(SELECT COUNT(*)::int FROM gifts gc WHERE gc.org_id = ${d}.org_id AND gc.donor_id = ${d}.id AND ${COUNTED("gc")})`;
// TRUTH-5 (W-1109-Finance-35X): the ONE count a person's gifts are said as,
// wherever a person's count shows: the Directory's column, its sort and filter,
// the profile, Top donors, Atlas. The Directory read the stored rollup (an
// import's stated "6 gifts" beside a Giving tab of 5 rows). It is the gifts on
// file that count (above), so the number always opens to its rows. An old
// system's stated count stays its own fact, on Before Steward.
const DONOR_GIFT_COUNT = GIFT_COUNT;
// JS: a row already read ({ amount | cents, type | gift_type }) is counted.
const isCounted = r => isGift(r);
const countOf = rows => (rows || []).filter(isCounted).length;
// The average gift: counted gifts only, over the same count the headline says.
const averageCents = rows => { const c = (rows || []).filter(isCounted); return c.length ? Math.round(c.reduce((n, r) => n + require("./money").centsOf(r), 0) / c.length) : 0; };

// Counted gifts per person: Map id -> n.
async function giftCounts(query, orgId, ids) {
  if (!ids || !ids.length) return new Map();
  const rows = await query(`SELECT d.id, ${GIFT_COUNT("d")} AS n FROM donors d WHERE d.org_id = ? AND d.id = ANY(?::text[])`, [orgId, ids]);
  return new Map(rows.map(r => [r.id, Number(r.n) || 0]));
}

// NUMBERS-11 item 4 (W-1128-Donors-01) · THE PROFILE'S AVERAGE GIFT, PER PERSON IN ONE READ.
// The profile's Average gift tile (figure donor-average-gift): the money on file, refunds off,
// over the counted gifts. Room to give's "usually gives" reads this, so the two say one number
// (it read a median of its own: "usually gives $11" beside an Average gift of $16.81).
async function averageCentsByPerson(query, orgId, ids) {
  if (!ids || !ids.length) return new Map();
  const { MONEY } = require("./money");
  const rows = await query(`SELECT g.donor_id, COALESCE(SUM(g.amount) FILTER (WHERE ${MONEY("g")}), 0)::text AS money_dollars, COUNT(*) FILTER (WHERE ${COUNTED("g")})::int AS n
                              FROM gifts g WHERE g.org_id = ? AND g.donor_id = ANY(?::text[]) GROUP BY g.donor_id`, [orgId, ids]);
  return new Map(rows.filter(r => r.n > 0).map(r => [r.donor_id, Math.round(Math.round(Number(r.money_dollars) * 100) / r.n)]));
}

// TRUTH-4 · THE WORDS FOR A $0 ROW. Listed in history with this label; a list
// whose rows are counted leaves it out and says the line below instead.
// SAFE-2 item 3 · THE GIFTS BEFORE ONE GIFT. A thank-you says "That makes 6 gifts
// from you" from this, and only this: the person's counted gifts dated on or
// before the thanked gift's own day, the thanked gift itself left out of `before`.
// A gift given later is not one that came before it (Fenwick's FIRST $24,000 gift
// read "That makes 6" because every later gift was counted). A gift with no date
// has no "before": both answers are null and the letter says no number.
async function giftsUpTo(query, orgId, giftId) {
  if (!giftId) return { before: null, lastDate: null };
  const [r] = await query(
    `SELECT t.date IS NOT NULL AS dated,
            COUNT(o.id)::int AS before,
            MAX(o.date) AS last_date
       FROM gifts t
       LEFT JOIN gifts o ON o.org_id = t.org_id AND o.donor_id = t.donor_id AND o.id <> t.id
                        AND o.date IS NOT NULL AND LEFT(o.date, 10) <= LEFT(t.date, 10) AND ${COUNTED("o")}
      WHERE t.id = ? AND t.org_id = ?
      GROUP BY t.id, t.date`, [giftId, orgId]);
  if (!r || !r.dated) return { before: null, lastDate: null };
  return { before: Number(r.before) || 0, lastDate: r.last_date || null };
}

// FIX-282 · WHERE A GIFT STANDS AMONG ITS PERSON'S, for a gift whose "first gift" is judged after it was saved (it waited, or its person
// was merged). An ordinary gift is first when nothing was on file the moment it was saved, whatever the days say. The same is asked here
// of the moment this gift's TURN came: when it was saved or, for one that waited, when its day or its yes let it go (giftDay.js's event).
const LET_GO = g => `(SELECT te.created_at FROM events_outbox te WHERE te.id = LEFT('ev_day_' || ${g}.id, 64))`;
const TURN = g => `COALESCE(${LET_GO(g)}, ${g}.created_at)`;
// SQL: gift `o` came before gift `t`. Its turn came first, or it is history typed in since (dated an earlier day, or none). One that
// waited is judged at its own turn and sees `t` then, so of two that waited one is the first, never both and never neither.
const CAME_BEFORE = (o, t) => `((${TURN(o)}, ${o}.id) < (${TURN(t)}, ${t}.id) OR ${o}.date IS NULL
  OR (LEFT(${o}.date, 10) < LEFT(${t}.date, 10) AND ${LET_GO(o)} IS NULL))`;
//   { place, lastDate, day, noted, monthly }  place 1 is their first; 0 when it doesn't count (given back in full) and nothing came before. lastDate is the
// latest day among those before it, day its own, noted and monthly how many before it were recurring (journeys go by a payment that
// counts, sequences by any gift that says so). A total brought from an old system came before. Null for a gift with no date.
async function giftPlace(query, orgId, giftId) {
  const [r] = await query(
    `SELECT COUNT(o.id)::int AS before, (${COUNTED("t")}) AS counted,
            GREATEST(MAX(LEFT(o.date, 10)), NULLIF(LEFT(d.imported_last_gift_date, 10), '')) AS last_date,
            (COALESCE(d.imported_total, 0) > 0 OR COALESCE(d.imported_gift_count, 0) > 0) AS old_system, LEFT(t.date, 10) AS day,
            (SELECT COUNT(*)::int FROM gifts x WHERE x.org_id = t.org_id AND x.donor_id = t.donor_id AND x.id <> t.id
                AND ${CAME_BEFORE("x", "t")} AND (x.notes ILIKE '%recurring%' OR x.type = 'recurring')) AS noted,
            (SELECT COUNT(*)::int FROM gifts x WHERE x.org_id = t.org_id AND x.donor_id = t.donor_id AND x.id <> t.id AND ${KEPT("x")}
                AND ${CAME_BEFORE("x", "t")} AND (x.recurring_subscription_id IS NOT NULL OR x.type = 'recurring')) AS monthly
       FROM gifts t JOIN donors d ON d.id = t.donor_id AND d.org_id = t.org_id
       LEFT JOIN gifts o ON o.org_id = t.org_id AND o.donor_id = t.donor_id AND o.id <> t.id AND ${COUNTED("o")} AND ${CAME_BEFORE("o", "t")}
      WHERE t.id = ? AND t.org_id = ? AND t.date IS NOT NULL GROUP BY t.id, d.id`, [giftId, orgId]);
  if (!r) return null;
  const before = r.before || (r.old_system ? 1 : 0);
  return { place: before || r.counted ? before + 1 : 0, lastDate: r.last_date || null, day: r.day, noted: r.noted, monthly: r.monthly };
}

// FIX-73 item 1 · giftsUpTo's `before` for many gifts at once: Map gift id -> n. A thank-you that says "your first gift"
// (giftText.js restateFirst) is checked against it wherever drafts are listed.
async function giftsBefore(query, orgId, giftIds) {
  const ids = giftIds.filter(Boolean);
  if (!ids.length) return new Map();
  const rows = await query(
    `SELECT t.id, COUNT(o.id)::int AS n
       FROM gifts t
       JOIN gifts o ON o.org_id = t.org_id AND o.donor_id = t.donor_id AND o.id <> t.id
                   AND o.date IS NOT NULL AND LEFT(o.date, 10) <= LEFT(t.date, 10) AND ${COUNTED("o")}
      WHERE t.org_id = ? AND t.id = ANY(?::text[]) GROUP BY t.id`, [orgId, ids]);
  return new Map(rows.map(r => [r.id, Number(r.n)]));
}

// FIX-167 · HOW MANY GIFTS SOMEBODY HAD AT A MOMENT, as the count kept on the person says it (donors.gift_count, which a sequence's
// "stop if they give again" compares with): that count, less the gifts saved since.
async function giftCountAt(query, orgId, donorId, when) {
  const [r] = await query(`SELECT GREATEST(0, COALESCE(d.gift_count, 0) - (SELECT COUNT(*) FROM gifts g WHERE g.org_id = d.org_id AND g.donor_id = d.id
     AND g.created_at > ? AND ${COUNTED("g")}))::int AS n FROM donors d WHERE d.id = ? AND d.org_id = ?`, [when, donorId, orgId]);
  return r ? r.n : null;
}

const ZERO_LABEL = require("../giftWords.js").ZERO_GIFT_LABEL;
const alsoOnFile = n => (n > 0 ? `Also on file: ${n} $0 ${n === 1 ? "record" : "records"}, not counted.` : "");
const isZero = r => isMoney(r) && centsOfRow(r) === 0;

// SQL: how many $0 rows a gift-row filter (figureSources giftsWhere's `where`,
// on gifts g / donors d / fin_funds f, three leading args: org, from, to) would
// have listed. The `gifts` source says them as alsoOnFile.
function zeroOnFileSql(where, args, byFund) {
  const { NOT_CREDIT } = require("../../server/money/creditTypes");
  const { GIFT_FUND_ROWS } = require("./fundLines");
  const w = where.replace(` AND ${COUNTED("g")}`, "").replace(" AND g.amount > 0", "").replace(" AND g.amount <> 0", "") + " AND g.amount = 0";
  return { sql: `SELECT COUNT(DISTINCT g.id)::int AS n FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
                ${byFund ? `JOIN ${GIFT_FUND_ROWS("g")} gf ON gf.gift_id = g.id` : ""}
                LEFT JOIN fin_funds f ON f.id = ${byFund ? "gf" : "g"}.fund_id AND f.org_id = g.org_id
               WHERE g.org_id = ? AND d.deleted_at IS NULL AND g.date >= ? AND g.date <= ? AND ${NOT_CREDIT("g")}${w}`, args };
}

const SENTENCE = "A gift is a hard-credit gift above $0. A $0 or soft-credit record shows in history, labeled, but is never counted, averaged or receipted.";

module.exports = { giftCountAt, giftsUpTo, giftPlace, giftsBefore, KEPT, COUNTED, GIFT_COUNT, DONOR_GIFT_COUNT, isCounted, countOf, averageCents, averageCentsByPerson, giftCounts, SENTENCE, ZERO_LABEL, alsoOnFile, isZero, zeroOnFileSql };
