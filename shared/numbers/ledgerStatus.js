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

// SQL: `what` of the ledger row (`ftp`) carrying gift row `g`.
const LEDGER_ROW = (g = "g", what = "1") => `SELECT ${what} FROM fin_transactions ftp WHERE ftp.org_id = ${g}.org_id AND ftp.gift_id = ${g}.id`;
const POSTED = (g = "g") => `EXISTS (${LEDGER_ROW(g)})`;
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

// SCOPE-1 item 4 (waves 31, 114, 133, 193: "$100,097.56 of waiting money, oldest from Jul 1, 2026, is explained
// nowhere"). How old the waiting gifts are: the oldest one's date, and how many (and how much) are more than 30 and more
// than 90 days old, by the gift's own date against the org's today. The same gifts as the bucket (a gift with no date
// is waiting and has no age, so it is in neither count). `today` YYYY-MM-DD.
const AGE_SENTENCE = "Waiting gifts by their own date. A gift posts to the books when it is on a deposit: match the oldest to a bank deposit first.";
async function waitingAge(query, orgId, fyFrom, today) {
  const d = new Date(today + "T12:00:00Z");
  const back = k => new Date(d.getTime() - k * 86400000).toISOString().slice(0, 10);
  const [r] = await query(
    `SELECT MIN(LEFT(s.date, 10)) FILTER (WHERE s.counted AND COALESCE(s.date, '') <> '') AS oldest,
            COUNT(*) FILTER (WHERE s.counted AND LEFT(s.date, 10) < ?)::int AS n30, COALESCE(SUM(ROUND(s.amount * 100)) FILTER (WHERE LEFT(s.date, 10) < ?), 0)::bigint AS c30,
            COUNT(*) FILTER (WHERE s.counted AND LEFT(s.date, 10) < ?)::int AS n90, COALESCE(SUM(ROUND(s.amount * 100)) FILTER (WHERE LEFT(s.date, 10) < ?), 0)::bigint AS c90
       FROM (SELECT g.amount, g.date, ${GIFT("g")} AS counted, ${STATUS("g")} AS status
               FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
              WHERE g.org_id = ? AND ${LIVE("d")} AND ${MONEY("g")}) s
      WHERE s.status = 'waiting'`, [back(30), back(30), back(90), back(90), fyFrom, orgId]);
  return { oldest: (r && r.oldest) || null, over30: { n: Number(r && r.n30) || 0, cents: Number(r && r.c30) || 0, olderThan: back(30) },
    over90: { n: Number(r && r.n90) || 0, cents: Number(r && r.c90) || 0, olderThan: back(90) }, sentence: AGE_SENTENCE };
}

// SCOPE-1 item 4 (wave 193: "Overview's 'Deposits not yet matched $2,515,755.62' is reconciled to the Waiting bucket in
// one sentence, or one of them is wrong"). Neither is wrong: they are two checks. Deposits not yet matched is the bank's
// side (checks, cash and transfers from the last 90 days on no deposit, plus payouts not lined up); Waiting to post is
// the books' side (every gift not posted yet, in any year). `bankedSql` is the unmatched gifts' rule
// (server/finance/notYetDeposited.js, alias g); `unmatchedCents` Overview's figure. Every cent is named.
async function waitingVsUnmatched(query, orgId, { fyFrom, bankedSql, unmatchedCents }) {
  const [r] = await query(
    `SELECT COALESCE(SUM(ROUND(g.amount*100)) FILTER (WHERE ${STATUS("g")} = 'waiting'), 0)::bigint AS both_c,
            COALESCE(SUM(ROUND(g.amount*100)) FILTER (WHERE ${STATUS("g")} <> 'waiting'), 0)::bigint AS booked_c
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND d.deleted_at IS NULL AND ${MONEY("g")} AND ${bankedSql}`, [fyFrom, fyFrom, orgId]);
  const waiting = (await ledgerSplit(query, orgId, fyFrom)).waiting.cents;
  const U = Number(unmatchedCents) || 0, both = Number(r && r.both_c) || 0, booked = Number(r && r.booked_c) || 0, payout = U - both - booked;
  const usd = c => (c < 0 ? "-" : "") + "$" + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return { unmatchedCents: U, waitingCents: waiting, bothCents: both, bookedCents: booked, payoutCents: payout, waitingElseCents: waiting - both,
    foots: both + booked + payout === U && both <= waiting,
    sentence: `Deposits not yet matched (${usd(U)}) and Waiting to post (${usd(waiting)}) are two checks, the bank's and the books'. `
      + `${usd(both)} is in both: checks, cash and transfers from the last 90 days that are on no deposit and not on the books. `
      + `${usd(booked)} of Deposits not yet matched is already posted to the books but on no bank deposit${payout ? `, and ${usd(payout)} is payouts Steward could not line up with its gifts` : ""}. `
      + `The other ${usd(waiting - both)} of Waiting to post is older than 90 days, or came in some other way (online, an import, a pledge payment).` };
}

module.exports = { LEDGER_ROW, waitingVsUnmatched, FILE_KIND, POSTED, HISTORY, STATUS, SENTENCES, ON_FILE, OUTSIDE, OUTSIDE_KINDS, OUTSIDE_SENTENCES, footOf, ledgerSplit, waitingAge, AGE_SENTENCE };
