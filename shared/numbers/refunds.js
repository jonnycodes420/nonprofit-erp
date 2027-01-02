// shared/numbers/refunds.js · MONEY-4 (W-1109-Finance-27). WHAT HAS BEEN REFUNDED ON A GIFT.
// A refund is a negative gift row linked to the gift it refunds (gifts.refund_of);
// the original stays as it was. One home for the two sums every reader needs:
//   REFUNDED_CENTS(org, gift)  whole cents refunded so far on one gift (>= 0); binds (org id, gift id) as ? ?
//   NET_AMOUNT(g)              gift row `g`'s amount less its refunds, in dollars (a receipt's "the gift as it is now")
"use strict";
const REFUNDED_CENTS_SQL = "SELECT COALESCE(-SUM(ROUND(amount * 100)), 0)::bigint AS c FROM gifts WHERE org_id = ? AND refund_of = ?";
const BACK = (where, by = "") => `SELECT ${by}SUM(rf.amount) AS back FROM gifts rf WHERE ${where}`;   // the one sum of refund rows, for a gift or for a whole organization
const NET_AMOUNT = (g = "g") => `(${g}.amount + COALESCE((${BACK(`rf.org_id = ${g}.org_id AND rf.refund_of = ${g}.id`)}), 0))`;
// MONEY-3 item 3 · A REFUND ROW COMES FROM WHERE ITS GIFT CAME FROM. Fleet (8 to 9 Dec): "Profile 'Gifts through Stripe'
// figure gross ($25) beside the same profile's net header." A card refund is written as its own negative row with no
// Stripe payment id and no giving page (the refund has no checkout), so a figure that picks gifts by where they came
// from kept the gift and dropped its refund. `cond` is SQL on alias `og`, the gift row itself or, for a refund row, the
// gift it refunds; row `g` passes when that gift passes, so a refund always sits in the same place as its gift.
const AS_ITS_GIFT = (g, cond) => `EXISTS (SELECT 1 FROM gifts og WHERE og.org_id = ${g}.org_id AND og.id = COALESCE(${g}.refund_of, ${g}.id) AND (${cond}))`;
// FIX-215 · A REFUND GOES WHERE ITS GIFT GOES. A page's, a fundraiser's, a campaign's or an event's total is what is left of the
// gifts it holds, whatever day the money went back, and nothing on a public page says that any did. The gifts are picked by the gift
// alone (GIVEN: never a refund row), then:
//   KEPT_AMOUNT(g)    for a sum: the gift less its refunds
//   WITH_REFUNDS(g)   for a list that opens the sum: joins r(id, date, amount), the gift's own row and then each of its refunds
// Not "the refund row, if its gift matches" inside the match: that is right too, and takes 2 seconds instead of 0.1 on 200,000 gifts.
const KEPT_AMOUNT = (g = "g") => `(CASE WHEN ${g}.refund_of IS NULL THEN ${NET_AMOUNT(g)} ELSE 0 END)`;   // a refund row that names the page itself is never taken off twice
const GIVEN = (g = "g") => `${g}.refund_of IS NULL`;
const WITH_REFUNDS = (g = "g") => `JOIN LATERAL (SELECT ${g}.id, ${g}.date, ${g}.amount UNION ALL
                SELECT rf.id, rf.date, rf.amount FROM gifts rf WHERE rf.org_id = ${g}.org_id AND rf.refund_of = ${g}.id) r ON true`;
//   PLACE_OF(g, col)  for a read by day, where a refund stays its own row on its own day: the page or event it belongs to is its gift's
const PLACE_OF = (g, col) => `(CASE WHEN ${g}.refund_of IS NULL THEN ${g}.${col} ELSE (SELECT og.${col} FROM gifts og WHERE og.org_id = ${g}.org_id AND og.id = ${g}.refund_of) END)`;
// FIX-207: the refund rows that are what a donor's bank took in a lost dispute (disputeRows.js names them and says the words).
const DISPUTE_PREFIX = "dispute:";
const LOSS = (g = "g") => `(${g}.refund_of IS NOT NULL AND COALESCE(${g}.external_id, '') LIKE '${DISPUTE_PREFIX}%')`;
// The dispute_status of a gift the bank has taken from: 'lost' when nothing of it is left, which keeps it off a year-end statement;
// 'part_lost' when some is. NULL when no loss stands, and then the word it had (won, needs_response, under_review) is kept.
const LOSS_STATUS = (g = "g") => `(CASE WHEN EXISTS (SELECT 1 FROM gifts dl WHERE dl.org_id = ${g}.org_id AND dl.refund_of = ${g}.id AND ${LOSS("dl")})
    THEN CASE WHEN ${NET_AMOUNT(g)} <= 0 THEN 'lost' ELSE 'part_lost' END END)`;
const MARKS = `refunded_in_full = (${NET_AMOUNT("gifts")} <= 0), dispute_status = COALESCE(${LOSS_STATUS("gifts")}, dispute_status)`;
// FLOWS-9: gift ? (org ?) is marked refunded in full exactly when its refunds net it to $0 or less.
// Run after a refund row is written or taken back, so every count (giftCount.js reads the mark) agrees again.
const REMARK_IN_FULL_SQL = `UPDATE gifts SET ${MARKS} WHERE id = ? AND org_id = ?`;
// The same for many gifts whose amounts were just corrected (gift ids, org). Only a gift that is marked or has a refund can be wrong.
const REMARK_MANY_SQL = `UPDATE gifts SET ${MARKS} WHERE id = ANY(?::text[]) AND org_id = ? AND refund_of IS NULL
  AND (refunded_in_full IS TRUE OR EXISTS (SELECT 1 FROM gifts rx WHERE rx.org_id = gifts.org_id AND rx.refund_of = gifts.id))`;

// DEFINE-1 item 6 · REFUNDS COUNTED ONE WAY, AND SAID AS WHICH. Jarvis (22 Nov):
// "refunded gifts counted three ways on three surfaces". The profile's average
// counted refund ROWS (two partial refunds on one gift: "2"), a figure's panel
// counted refund rows and gifts refunded in full as one "rows" number, and the
// gift list summed each gift's refunds itself. A refund figure is now one of two
// things, and its words say which:
//   money returned   RETURNED_CENTS: the refund rows' amounts, as a positive sum ("$120 returned")
//   gifts affected   GIFTS_AFFECTED: each gift with at least one refund, once; a refund
//                    row with no gift on file (an import's negative) is one gift ("2 gifts refunded")
// Aggregates over gift alias `g`; the caller's WHERE picks the rows (money.js MONEY for money).
// `where` (optional SQL) narrows the rows further, e.g. a figure panel's not-counted rows.
const RETURNED_CENTS = (g = "g", where = null) => `COALESCE(-SUM(ROUND(${g}.amount * 100)) FILTER (WHERE ${where ? `(${where}) AND ` : ""}${g}.amount < 0), 0)::bigint`;
const GIFTS_AFFECTED = (g = "g", where = null) => `(COUNT(DISTINCT COALESCE(${g}.refund_of, ${g}.id)) FILTER (WHERE ${where ? `(${where}) AND ` : ""}${g}.amount < 0))::int`;
const usd = cents => "$" + (Math.round(Number(cents) || 0) / 100).toLocaleString("en-US", { minimumFractionDigits: Math.round(Number(cents) || 0) % 100 ? 2 : 0, maximumFractionDigits: 2 });
const returnedWords = cents => `${usd(cents)} returned`;
const affectedWords = n => `${Number(n) || 0} ${Number(n) === 1 ? "gift" : "gifts"} refunded`;
// "$120 returned on 2 gifts refunded" style, for a line that states both.
const refundWords = ({ cents, gifts }) => `${returnedWords(cents)} on ${affectedWords(gifts)}`;
const SENTENCE = "Refunds: money returned is the sum of the refund rows; gifts refunded counts each gift with a refund once, however many refunds it had.";

// ATLAS-20 item 1 · THE REFUNDS IN A SPAN OF DAYS, AS FINANCE LISTS THEM. Jarvis (6 Dec): "'How many gifts were
// refunds this year?' returns 0 while Finance shows 3 refund rows totaling $130". Refund rows are money rows below
// zero (money.js MONEY: hard credit, a scheduled row not before its day) of a person not in the trash, dated in
// [from, to]. { rows, gifts, cents }: refund rows, gifts refunded (each once, GIFTS_AFFECTED), money returned (> 0).
async function refundsIn(query, orgId, from, to) {
  const { MONEY, LIVE } = require("./money");
  const [r] = await query(
    `SELECT COUNT(*) FILTER (WHERE g.amount < 0)::int AS rows, ${GIFTS_AFFECTED("g")} AS gifts, ${RETURNED_CENTS("g")} AS cents
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND ${LIVE("d")} AND ${MONEY("g")} AND g.amount < 0 AND LEFT(g.date, 10) >= ? AND LEFT(g.date, 10) <= ?`,
    [orgId, from, to]);
  return { rows: Number(r && r.rows) || 0, gifts: Number(r && r.gifts) || 0, cents: Number(r && r.cents) || 0 };
}

// FIX-227 · what was refunded of one gift between two days, in cents (> 0): a gift that moves to another fund takes this
// much less with it in that year.
async function refundedOf(query, orgId, giftId, from, to) {
  const { MONEY } = require("./money");
  const [r] = await query(`SELECT COALESCE(-SUM(ROUND(g.amount * 100)), 0)::bigint AS cents FROM gifts g WHERE g.org_id = ? AND g.refund_of = ? AND ${MONEY("g")} AND LEFT(g.date, 10) >= ? AND LEFT(g.date, 10) <= ?`, [orgId, giftId, from, to]);
  return Number(r.cents);
}

// ATLAS-22 item 5 (Jarvis: "Refunded-this-year count and total correct (6 rows, $149, though the rows themselves are not
// listed)") · THE REFUND ROWS THEMSELVES, the same WHERE as refundsIn, newest first: { date, cents (> 0), name, of }
// where `of` is the refunded gift's own { date, cents } when the row names one. `limit` rows; the count is refundsIn's.
async function refundRowsIn(query, orgId, from, to, limit = 10) {
  const { MONEY, LIVE } = require("./money");
  const rows = await query(
    `SELECT LEFT(g.date, 10) AS date, -ROUND(g.amount * 100)::bigint AS cents, ${require("./giftPerson").PERSON_NAME("d")} AS name, ${require("./giftPerson").PERSON_ID("d", "d.id")} AS donor_id, ${LOSS("g")} AS lost,
            LEFT(o.date, 10) AS of_date, ROUND(o.amount * 100)::bigint AS of_cents
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
       LEFT JOIN gifts o ON o.org_id = g.org_id AND o.id = g.refund_of
      WHERE g.org_id = ? AND ${LIVE("d")} AND ${MONEY("g")} AND g.amount < 0 AND LEFT(g.date, 10) >= ? AND LEFT(g.date, 10) <= ?
      ORDER BY g.date DESC, g.id LIMIT ?`, [orgId, from, to, Math.max(1, Math.min(50, Number(limit) || 10))]);
  return rows.map(r => ({ date: r.date, cents: Number(r.cents) || 0, name: r.name, donorId: r.donor_id, lost: r.lost === true, of: r.of_date ? { date: r.of_date, cents: Number(r.of_cents) || 0 } : null }));
}

// ATLAS-21 item 2 · NET AND GROSS, ONE FIGURE EACH. Jarvis (7 to 8 Dec): "Gross 'total amount' path: lifetime
// $180,835.70 vs Posted net $180,801.70, 'after refunds' returns gross and ignores the qualifier ... Basis not
// disclosed." Net is the figure every screen shows (Reports' gifts, Finance's All gifts on file: refund rows come
// off); gross is that same figure with the money the refund rows took back added again: what was given, before
// refunds. Both come from here, so a total asked either way is the one figure and its refunds, never a second sum.
// `netCents` is the screen's figure; `refunds` is refundsIn's { rows, gifts, cents } for the same rows.
function withBasis(netCents, refunds) {
  const r = refunds || { rows: 0, gifts: 0, cents: 0 };
  const net = Math.round(Number(netCents) || 0), returned = Math.round(Number(r.cents) || 0);
  return { net, gross: net + returned, returned, gifts: Number(r.gifts) || 0, rows: Number(r.rows) || 0 };
}
// The Counted line a total ends with, saying which basis it is. "Counted: refunds taken off (net) ..." or
// "Counted: gross, before refunds ...", with what the refunds were, so the other basis can always be read off it.
function basisLine(b, basis, fmt = usd) {
  if (basis === "gross") return b.returned
    ? `Counted: gross, before refunds: each gift at the amount given. ${fmt(b.returned)} went back out on ${affectedWords(b.gifts)}, so after refunds (net, the figure every screen shows) it is ${fmt(b.net)}.`
    : "Counted: gross, before refunds: each gift at the amount given. No refund is in these gifts, so gross and net are the same.";
  return b.returned
    ? `Counted: refunds taken off (net), the figure every screen shows: ${fmt(b.returned)} went back out on ${affectedWords(b.gifts)}; before refunds (gross) it is ${fmt(b.gross)}.`
    : "Counted: refunds taken off (net), the figure every screen shows. No refund is in these gifts, so net and gross are the same.";
}

// MONEY-3 item 2 · EACH GIFT'S REFUNDS, FOR THE LINE A THANK-YOU DRAFT CARRIES (server/donors/refundDraft.js linesFor).
// One row per gift id: its cents, its cents after refunds, the cents refunded (>= 0) and the last refund's day.
async function refundsByGift(query, orgId, giftIds) {
  if (!giftIds || !giftIds.length) return [];
  return query(
    `SELECT g.id, ROUND(g.amount * 100)::bigint AS gift_c, ROUND(${NET_AMOUNT("g")} * 100)::bigint AS net_c, ${require("../../server/money/creditTypes").IS_PROPERTY("g")} AS property,
            (SELECT COALESCE(-SUM(ROUND(rf.amount * 100)), 0)::bigint FROM gifts rf WHERE rf.org_id = g.org_id AND rf.refund_of = g.id) AS refunded_c,
            (SELECT MAX(LEFT(rf.date, 10)) FROM gifts rf WHERE rf.org_id = g.org_id AND rf.refund_of = g.id) AS day,
            (SELECT BOOL_AND(${LOSS("rf")}) FROM gifts rf WHERE rf.org_id = g.org_id AND rf.refund_of = g.id) AS lost
       FROM gifts g WHERE g.org_id = ? AND g.id = ANY(?::text[])`, [orgId, giftIds]);
}

// FIX-112 · WHAT HAS ALREADY GONE BACK ON EACH GIFT, HOWEVER STEWARD LEARNED IT: a live connection keeps what it recorded
// in source_refunds, and a refund typed or read from a file is a row on its gift. The larger is what is already held, so a
// file adds only what went back since. → Map(gift id → cents)
async function heldBack(query, orgId, giftIds) {
  const live = new Map((giftIds.length ? await query("SELECT id, source_refunds->>'recorded' AS cents FROM gifts WHERE org_id = ? AND id = ANY(?::text[])", [orgId, giftIds]) : []).map(r => [r.id, parseInt(r.cents || "0", 10) || 0]));
  return new Map((await refundsByGift(query, orgId, giftIds)).map(r => [r.id, Math.max(live.get(r.id) || 0, Number(r.refunded_c) || 0)]));
}

// FIX-112 · the refund rows on each of these gifts: [{ id, refund_of, cents (> 0), date, import_id }]
const rowsBack = async (query, orgId, giftIds) => (giftIds.length ? await query("SELECT id, refund_of, ROUND(-amount * 100)::bigint AS cents, LEFT(date, 10) AS date, import_id FROM gifts WHERE org_id = ? AND refund_of = ANY(?::text[])", [orgId, giftIds]) : [])
  .map(r => ({ ...r, cents: Number(r.cents) }));
// FIX-112 · after an Undo took refund rows away: a gift with some of it left again is no longer refunded in full. `x` binds $n (a transaction's client).
const unmarkInFull = async (x, orgId, giftIds) => { if (giftIds.length) await x(`UPDATE gifts SET ${MARKS} WHERE org_id = $1 AND id = ANY($2::text[]) AND refunded_in_full AND ${NET_AMOUNT("gifts")} > 0`, [orgId, giftIds]); };

// FIX-205 · EVERYTHING STRIPE HAS GIVEN BACK ON A CHARGE, the refund it just answered with (r, of `cents`) included. The
// charge's own total isn't used: Stripe doesn't say whether that already counts this one. So the charge's refunds are added
// up (not the ones that failed or were canceled), with this one if it isn't among them. null when there is no list, or it
// goes on: then what is on file says what to write.
function stripeGivenBackCents(r, cents) {
  const l = r.charge && r.charge.refunds;
  if (!l || !Array.isArray(l.data) || l.has_more) return null;
  return l.data.reduce((n, x) => n + (x.id === r.id || x.status === "failed" || x.status === "canceled" ? 0 : Number(x.amount) || 0), cents);
}

module.exports = { DISPUTE_PREFIX, LOSS, LOSS_STATUS, REMARK_MANY_SQL, stripeGivenBackCents, heldBack, rowsBack, unmarkInFull, refundsByGift, refundsIn, refundedOf, refundRowsIn, withBasis, basisLine, REFUNDED_CENTS_SQL, NET_AMOUNT, KEPT_AMOUNT, GIVEN, WITH_REFUNDS, PLACE_OF, AS_ITS_GIFT, REMARK_IN_FULL_SQL,
  RETURNED_CENTS, GIFTS_AFFECTED, returnedWords, affectedWords, refundWords, SENTENCE };
