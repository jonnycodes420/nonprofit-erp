// shared/numbers/allGifts.js · POLISH-14 item 3. EVERY GIFT ON FILE, DATED OR NOT.
//
// Duet (27 Nov): Finance read $354,497.50 / 495 gifts, Reports' All time
// $353,997.50 / 493. Finance counted every gift on file; Reports' All time was
// the gifts figure from 1900 to today, which a gift with no date is never in.
// Both were "all time". Now both read this one definition:
//   every money row (money.js MONEY: hard credit, refunds off, a scheduled gift
//   not until its day) of a person who is not in the trash (LIVE), dated on or
//   before the org's today, or with no date. A gift dated after today is in no
//   total until its day comes, as every span reads it (TRUTH-6, truth4's pair).
// A gift with no date is in this total and in Lifetime, in no year's total
// (Year over year lists it on its own line, "No date on the gift"), and in
// Finance's Waiting to post until a date is added (it cannot post without one).
// The count is gifts by the one rule (giftCount.js), the money every money row.
"use strict";
const { MONEY, LIVE, GIFT } = require("./money");
const { ORG_TODAY } = require("./scheduled");
const RF = require("./refunds");

const DATED = (g = "g") => `(COALESCE(LEFT(${g}.date, 10), '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')`;
const UNDATED = (g = "g") => `(NOT ${DATED(g)})`;
// SQL: gift row `g` of person `d` is in the all-time total.
const ALL = (g = "g", d = "d") => `(${LIVE(d)} AND ${MONEY(g)} AND (${UNDATED(g)} OR LEFT(${g}.date, 10) <= ${ORG_TODAY(g)}))`;

const usd = c => (c < 0 ? "−" : "") + "$" + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: Math.abs(c) % 100 ? 2 : 0, maximumFractionDigits: 2 });
const gifts = n => `${n.toLocaleString("en-US")} ${n === 1 ? "gift" : "gifts"}`;

// FIX-63 item 6 (fleet, 17 Dec): Finance read $6,808,099.02 and the Donors tab $6,807,866.02, "$233.00 apart, every count
// the same", and neither said why. An erased person's gifts stay as money with no name (TRUTH-2), so they are in this
// total; the person is gone from the Donors tab, so they are not in its total. Both are right. `erased` below is that
// difference, worked out here once; Finance, the Donors tab and Atlas each say it, and it opens its gifts (`gifts-erased`).
// FIX-66 item 1: an erased person no longer counts (money.js LIVE), so their gifts are outside this total and on the
// named erased line only. ON_FILE is ALL's row rule with the person only out of the trash, so both lines read one query.
const ON_FILE = (g = "g", d = "d") => `(${d}.deleted_at IS NULL AND ${MONEY(g)} AND (${UNDATED(g)} OR LEFT(${g}.date, 10) <= ${ORG_TODAY(g)}))`;
const ERASED = (g = "g", d = "d") => `(${ON_FILE(g, d)} AND ${d}.erased_at IS NOT NULL)`;

// { n, cents, undated: { n, cents }, erased: { people, gifts, cents } }
async function allGifts(query, orgId) {
  const [r] = await query(
    `SELECT COUNT(*) FILTER (WHERE ${GIFT("g")} AND ${LIVE("d")})::int AS n, COALESCE(SUM(ROUND(g.amount * 100)) FILTER (WHERE ${LIVE("d")}), 0)::bigint AS cents,
            COUNT(*) FILTER (WHERE ${GIFT("g")} AND ${UNDATED("g")} AND ${LIVE("d")})::int AS un,
            COALESCE(SUM(ROUND(g.amount * 100)) FILTER (WHERE ${UNDATED("g")} AND ${LIVE("d")}), 0)::bigint AS uc,
            COUNT(DISTINCT d.id) FILTER (WHERE d.erased_at IS NOT NULL)::int AS ep, COUNT(*) FILTER (WHERE d.erased_at IS NOT NULL AND ${GIFT("g")})::int AS en,
            COALESCE(SUM(ROUND(g.amount * 100)) FILTER (WHERE d.erased_at IS NOT NULL), 0)::bigint AS ec,
            ${RF.RETURNED_CENTS("g", LIVE("d"))} AS rc, ${RF.GIFTS_AFFECTED("g", LIVE("d"))} AS rg, (COUNT(*) FILTER (WHERE g.amount < 0 AND ${LIVE("d")}))::int AS rr
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND ${ON_FILE("g", "d")}`, [orgId]);
  // ATLAS-21 item 2: the refunds inside the total, the same rows, so gross is this figure with them added back (refunds.js withBasis).
  return { n: Number(r && r.n) || 0, cents: Number(r && r.cents) || 0, undated: { n: Number(r && r.un) || 0, cents: Number(r && r.uc) || 0 },
    erased: { people: Number(r && r.ep) || 0, gifts: Number(r && r.en) || 0, cents: Number(r && r.ec) || 0 },
    refunds: { rows: Number(r && r.rr) || 0, gifts: Number(r && r.rg) || 0, cents: Number(r && r.rc) || 0 } };
}

// The one sentence under an all-time figure: what it counts and where the undated gifts are.
const SENTENCE = "Every gift on file that counts: dated to today or with no date, refunds taken off, soft and matching credits left out. A gift dated after today counts from its day, and one waiting to confirm from when someone confirms it.";
function undatedWords(undated, where = "reports") {
  const u = undated || { n: 0, cents: 0 };
  if (!u.n && !u.cents) return "No gift on file is missing its date.";
  const lead = `${gifts(u.n)} (${usd(u.cents)}) ${u.n === 1 ? "has" : "have"} no date.`;
  return where === "finance"
    ? `${lead} ${u.n === 1 ? "It is" : "They are"} in Waiting to post until a date is added, and in Reports' All time, but in no year's total.`
    : `${lead} ${u.n === 1 ? "It is" : "They are"} in this total and in Finance's Waiting to post, and in no year's total (Year over year lists ${u.n === 1 ? "it" : "them"} as "No date on the gift").`;
}

const exact = c => (c < 0 ? "−" : "") + "$" + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// The line that names it, on the screen that counts these gifts (finance) and the one that doesn't (donors). `rest` follows
// the amount, which is a figure that opens its gifts. null when no erased person has a gift.
function erasedLine(all, where = "finance") {
  const e = all && all.erased;
  if (!e || !e.cents) return null;
  const who = `${e.people.toLocaleString("en-US")} erased ${e.people === 1 ? "person" : "people"}`;
  const rest = where === "donors"
    ? `is on file outside every total: the gifts of ${who}. Their names are gone and the money stays on file, on this erased line only.`
    : `is on file outside every total: the gifts of ${who}. Their names are gone and the money stays on file, on this erased line only.`;
  return { amount: e.cents / 100, people: e.people, gifts: e.gifts, all: all.cents / 100, rest, sentence: `${exact(e.cents)} ${rest}` };
}
const ERASED_SENTENCE = "Gifts of people who have been erased. The name is gone and the money stays on file, on this named line only: it is in no total, not Finance's, Reports' All time, Atlas's or the Donors tab's.";

// ATLAS-27 item 3: the erased people's gifts in a span ({ from, to } civil days, or null for every gift on file):
// { people, cents }. The clause every Atlas gift total ends with (server/atlas/includes.js).
async function erasedIn(query, orgId, span = null) {
  const args = [orgId];
  let days = "";
  if (span && span.from) { days = " AND LEFT(g.date::text, 10) >= ? AND LEFT(g.date::text, 10) <= ?"; args.push(span.from, span.to || "9999-12-31"); }
  const [r] = await query(`SELECT COUNT(DISTINCT d.id)::int AS people, COALESCE(SUM(ROUND(g.amount * 100)), 0)::bigint AS cents
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND ${ERASED("g", "d")}${days}`, args);
  return { people: Number(r && r.people) || 0, cents: Number(r && r.cents) || 0 };
}

// ERASE-3: one erased person's part of that line, { gifts, cents }: what their erasure record says was kept. The same rule
// (ERASED; `personId` is a list when records merged into them were erased with them), so the records of every erasure foot to the line while the gifts stay as they were.
async function erasedOf(query, orgId, personId) {
  const [r] = await query(`SELECT COUNT(*) FILTER (WHERE ${GIFT("g")})::int AS gifts, COALESCE(SUM(ROUND(g.amount * 100)), 0)::bigint AS cents
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND d.id = ANY(?::text[]) AND ${ERASED("g", "d")}`, [orgId, [].concat(personId)]);
  return { gifts: Number(r && r.gifts) || 0, cents: Number(r && r.cents) || 0 };
}

module.exports = { erasedOf, erasedIn, DATED, UNDATED, ALL, ERASED, ERASED_SENTENCE, erasedLine, SENTENCE, allGifts, undatedWords };
