// shared/numbers/ledgerStatus.js · TRUTH-3 item 6. WHERE EVERY GIFT STANDS WITH THE BOOKS.
//
// The fleet (W-1107-Finance-39X) read "Not in the ledger: Gifts $1,711,572.50,
// 5,183 gifts", as if money were missing, and a fund backed by one gift said
// "No transactions". The standard CRM-to-general-ledger pattern: a gift
// recorded in the CRM posts to the books as revenue by fund, in batches per
// deposit. A gift brought in by a conversion import from a period the org's
// accounting system already closed is HISTORY: it never posts, because those
// books exist already. So every gift (money rows, money.js MONEY; a deleted
// person's gifts count toward nothing) is exactly one of:
//   posted    a ledger row (fin_transactions.gift_id) carries it
//   history   not posted, from an import, dated before this fiscal year
//   waiting   anything else not posted yet: ready to post with its deposit
// The three foot to every gift, in count and in cents.
"use strict";
const { MONEY, LIVE, GIFT } = require("./money");

const POSTED = (g = "g") => `EXISTS (SELECT 1 FROM fin_transactions ftp WHERE ftp.org_id = ${g}.org_id AND ftp.gift_id = ${g}.id)`;
// The ids of every gift with a ledger row, read once: for a list that has the org's gifts already (FIX-70: asked per gift,
// the database read the whole ledger for each one whenever its row counts were behind).
const postedGifts = async (query, orgId) => new Set((await query(`SELECT gift_id FROM fin_transactions WHERE org_id = ? AND gift_id IS NOT NULL`, [orgId])).map(r => r.gift_id));
// `fyFrom` is a bound parameter placeholder ("?") for the fiscal year's first day.
const HISTORY = (g = "g", fyFrom = "?") => `(NOT ${POSTED(g)} AND ${g}.import_id IS NOT NULL AND COALESCE(LEFT(${g}.date, 10), '') <> '' AND LEFT(${g}.date, 10) < ${fyFrom})`;
const STATUS = (g = "g", fyFrom = "?") => `CASE WHEN ${POSTED(g)} THEN 'posted' WHEN ${HISTORY(g, fyFrom)} THEN 'history' ELSE 'waiting' END`;

// NUMBERS-11 item 3 (W-1128-Finance-01): "Posted plus Waiting plus History gift counts sum to 5,157 against an
// expected 5,190 after imports, 33 gifts short, while the dollars foot exactly." The three hold the gifts that
// count (giftCount.js) of people not in Trash and already due. Three kinds of gift on file are in none of them,
// and each bucket now says so, and the foot line counts each: a gift refunded in full (its money and its refund
// are in the bucket's dollars, netting to $0, so the dollars foot while the count drops), a gift scheduled for a
// later date (not money until its day, scheduled.js), and a gift of a person in Trash (TRASH-1). Buckets plus
// those three are every gift on file: a hard-credit row above $0, the way an import counts what it brought in.
const LEAVES_OUT = " Not in it: gifts refunded in full, gifts scheduled for a later date, gifts waiting to confirm, and gifts of erased people or people in Trash, each counted beside the three.";
const SENTENCES = {
  posted: "Gifts the ledger carries: each posted as revenue to its fund." + LEAVES_OUT,
  waiting: "Gifts recorded in Steward that have not posted yet. Each posts with its deposit." + LEAVES_OUT,
  history: "Gifts brought in by an import from before this fiscal year. They are history only: those years' books are already in your accounting system, so they never post here." + LEAVES_OUT,
};

// The gifts on file in no bucket, by kind. Row `g` of person `d`: a hard-credit row above $0, then
//   trash      its person is in Trash
//   scheduled  dated after today (scheduled.js), its person not in Trash
//   refunded   refunded in full and due, its person not in Trash (money.js GIFT's refund rule)
const { NOT_CREDIT } = require("../../server/money/creditTypes");
const { SCHEDULED } = require("./scheduled");
const ON_FILE = (g = "g") => `(${NOT_CREDIT(g)} AND ${g}.amount > 0)`;
// FIX-66 item 1 (countsInTotals.js): two more kinds count in no bucket, each named here so the foot still foots:
//   erased       its person was erased (the named erased line), not in Trash
//   unconfirmed  nobody has confirmed its amount (Waiting to confirm), due, its person counting
const { UNCONFIRMED } = require("./giftCheck");
const OUTSIDE = {
  trash: (g = "g", d = "d") => `(${ON_FILE(g)} AND ${d}.deleted_at IS NOT NULL)`,
  erased: (g = "g", d = "d") => `(${ON_FILE(g)} AND ${d}.deleted_at IS NULL AND ${d}.erased_at IS NOT NULL)`,
  scheduled: (g = "g", d = "d") => `(${ON_FILE(g)} AND ${LIVE(d)} AND ${SCHEDULED(g)})`,
  unconfirmed: (g = "g", d = "d") => `(${ON_FILE(g)} AND ${LIVE(d)} AND NOT ${SCHEDULED(g)} AND ${UNCONFIRMED(g)})`,
  refunded: (g = "g", d = "d") => `(${ON_FILE(g)} AND ${LIVE(d)} AND ${MONEY(g)} AND ${g}.refunded_in_full IS TRUE)`,
};
const OUTSIDE_KINDS = ["refunded", "scheduled", "unconfirmed", "erased", "trash"];
// HONEST-7 item 3 (fleet: "gifts.csv 291 against ... 287 posted"): what one row of a whole-org gift file is, by the
// rules above, so the Your Data zip's README foots its gifts.csv to Finance's Posted (shared/numbers/exportFooting.js).
// `d` may be missing (a gift whose person row is gone). People in Trash are never in that file.
const FILE_KIND = (g = "g", d = "d") => `(CASE WHEN NOT ${NOT_CREDIT(g)} THEN 'credit' WHEN ${g}.amount < 0 THEN 'refund' WHEN ${g}.amount = 0 THEN 'zero'
  WHEN ${d}.id IS NULL THEN 'no_person' WHEN ${d}.erased_at IS NOT NULL THEN 'erased' WHEN ${SCHEDULED(g)} THEN 'scheduled'
  WHEN ${UNCONFIRMED(g)} THEN 'unconfirmed' WHEN ${g}.refunded_in_full IS TRUE THEN 'refunded'
  WHEN ${POSTED(g)} THEN 'posted' ELSE 'waiting' END)`;
const OUTSIDE_SENTENCES = {
  refunded: "Gifts refunded in full. The gift and its refund are both in the buckets' dollars, netting to $0, so the gift is in no bucket's count.",
  scheduled: "Gifts dated after today. Each counts from its date, and then lands in Waiting to post.",
  trash: "Gifts of people in Trash. They count toward nothing until the person is restored.",
  unconfirmed: "Gifts nobody has confirmed yet (Waiting to confirm). Each counts once someone presses \"The amount is right\" on it.",
  erased: "Gifts of people who were erased. The money stays on file, on the named erased line only.",
};
const count = (n, one, many) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const OUTSIDE_WORDS = {
  refunded: n => `${count(n, "gift", "gifts")} refunded in full (${n === 1 ? "its refund takes it" : "their refunds take them"} to $0)`,
  scheduled: n => `${count(n, "gift", "gifts")} scheduled for a later date`,
  trash: n => `${count(n, "gift", "gifts")} of ${n === 1 ? "a person" : "people"} in Trash`,
  unconfirmed: n => `${count(n, "gift", "gifts")} waiting to confirm`,
  erased: n => `${count(n, "gift", "gifts")} of erased people`,
};
// The line under the three: what they hold, what is beside them, and every gift on file.
function footOf(inBuckets, outside) {
  const parts = OUTSIDE_KINDS.map(kind => ({ kind, n: outside[kind] || 0, words: OUTSIDE_WORDS[kind](outside[kind] || 0), sentence: OUTSIDE_SENTENCES[kind] }));
  const shown = parts.filter(p => p.n > 0);
  const onFile = inBuckets + shown.reduce((s, p) => s + p.n, 0);
  const lead = `Posted, Waiting to post and History only hold ${count(inBuckets, "gift", "gifts")}.`;
  const sentence = shown.length
    ? `${lead} Not in a bucket: ${shown.map(p => p.words).join(", ")}. ${count(onFile, "gift", "gifts")} on file.`
    : `${lead} That is every gift on file.`;
  return { inBuckets, parts, onFile, sentence };
}

// { posted, waiting, history, all }: each { n, cents }.
async function ledgerSplit(query, orgId, fyFrom) {
  const rows = await query(
    // The count is gifts by the one rule (giftCount.js: above $0, not refunded in full; TRUTH-6); the money is every money row (a refund comes off).
    `SELECT s.status, COUNT(*) FILTER (WHERE s.counted)::int AS n, COALESCE(SUM(ROUND(s.amount * 100)), 0)::bigint AS cents FROM (
       SELECT g.amount, ${GIFT("g")} AS counted, ${STATUS("g")} AS status
         FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
        WHERE g.org_id = ? AND ${LIVE("d")} AND ${MONEY("g")}) s
      GROUP BY s.status`, [fyFrom, orgId]);
  const out = { posted: { n: 0, cents: 0 }, waiting: { n: 0, cents: 0 }, history: { n: 0, cents: 0 } };
  for (const r of rows) out[r.status] = { n: Number(r.n) || 0, cents: Number(r.cents) || 0 };
  out.all = { n: out.posted.n + out.waiting.n + out.history.n, cents: out.posted.cents + out.waiting.cents + out.history.cents };
  const [o] = await query(
    `SELECT ${OUTSIDE_KINDS.map(k => `COUNT(*) FILTER (WHERE ${OUTSIDE[k]("g", "d")})::int AS ${k}`).join(", ")}
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id WHERE g.org_id = ?`, [orgId]);
  out.outside = Object.fromEntries(OUTSIDE_KINDS.map(k => [k, Number(o && o[k]) || 0]));
  out.foot = footOf(out.all.n, out.outside);
  return out;
}

module.exports = { FILE_KIND, POSTED, postedGifts, HISTORY, STATUS, SENTENCES, ON_FILE, OUTSIDE, OUTSIDE_KINDS, OUTSIDE_SENTENCES, footOf, ledgerSplit };
