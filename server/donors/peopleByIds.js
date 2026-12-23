// server/donors/peopleByIds.js · AGENT-6. THE NAMES BEHIND IDS, FOR A PRODUCT THAT ISN'T CORE (PRODUCTS-1).
// Each read is inside one organization, leaves out anyone removed or erased, and with a request keeps to the people that
// person may see (server/auth/portfolio.js).
"use strict";
const { visibleSql } = require("../auth/portfolio");
const HERE = "org_id=? AND deleted_at IS NULL AND erased_at IS NULL";

async function namesByIds(query, orgId, ids, req) {
  const v = visibleSql(req);
  return query(`SELECT id, name FROM donors WHERE ${HERE} AND id = ANY(?::text[])${v.sql}`, [orgId, ids, ...v.args]);
}
async function othersInHousehold(query, orgId, { householdId, donorId }, req) {
  const v = visibleSql(req);
  return query(`SELECT id, name FROM donors WHERE ${HERE} AND household_id=? AND id<>?${v.sql} ORDER BY name LIMIT 8`, [orgId, householdId, donorId, ...v.args]);
}
async function personAbout(query, orgId, donorId) {
  const [x] = await query(`SELECT id, name, about_them FROM donors WHERE ${HERE} AND id=?`, [orgId, donorId]);
  return x || null;
}

// What someone is marked, in words: who may not be called, written to or asked.
const on = v => v === true || v === 1;
const marksOf = d => [on(d.deceased) && "deceased", on(d.do_not_contact) && "do not contact", on(d.do_not_call) && "do not call", on(d.do_not_email) && "do not email", on(d.do_not_solicit) && "do not solicit"].filter(Boolean);
// id -> marks, read from the record. An id with no entry is nobody this person may see.
async function marksByIds(query, orgId, ids, req) {
  if (!ids.length) return new Map();
  const v = visibleSql(req);
  const rows = await query(`SELECT id, deceased, do_not_contact, do_not_call, do_not_email, do_not_solicit FROM donors WHERE ${HERE} AND id = ANY(?::text[])${v.sql}`, [orgId, ids, ...v.args]);
  return new Map(rows.map(d => [d.id, marksOf(d)]));
}
// A person's gifts of exactly this many cents, the newest first: [{ date }]. A gift refunded in full is not one.
const giftsOfAmount = (query, orgId, donorId, cents) => query(
  `SELECT LEFT(g.date, 10) AS date FROM gifts g WHERE g.org_id = ? AND g.donor_id = ? AND ROUND(g.amount * 100) = ? AND ${require("../../shared/numbers/money").GIFT("g")} AND g.date IS NOT NULL ORDER BY g.date DESC, g.id`, [orgId, donorId, cents]);

// DONOR-2: who may be sent a text, with the mobile to copy: never anyone marked deceased, do not contact or do not call.
// Steward sends no texts; the person copies the words and the numbers. A missing mobile is null, said on screen.
async function textablesByIds(query, orgId, ids, req) {
  if (!ids.length) return [];
  const v = visibleSql(req);
  return query(`SELECT id, name, mobile, phone FROM donors WHERE ${HERE} AND id = ANY(?::text[])
                   AND COALESCE(deceased, FALSE) = FALSE AND COALESCE(do_not_contact, FALSE) = FALSE AND COALESCE(do_not_call, FALSE) = FALSE${v.sql}`,
    [orgId, ids, ...v.args]);
}

// FIX-77 item 3: of these ids, the people in one city (her words, any case), for "just the ones in Lexington".
async function inCityByIds(query, orgId, ids, city, req) {
  if (!ids.length) return [];
  const v = visibleSql(req);
  return query(`SELECT id, name FROM donors WHERE ${HERE} AND id = ANY(?::text[]) AND lower(trim(city)) = lower(trim(?))${v.sql}`, [orgId, ids, String(city || ""), ...v.args]);
}
// FIX-77 item 2: id -> the pipeline stage's words, for people on a pipeline board only (shared/numbers/pipeline.js).
async function stagesByIds(query, orgId, ids) {
  if (!ids.length) return new Map();
  const P = require("../../shared/numbers/pipeline");
  const rows = await query(`SELECT d.id, ${P.STAGE_OF("d")} AS stage FROM donors d WHERE d.org_id=? AND d.id = ANY(?::text[]) AND ${P.ON_A_BOARD("d")}`, [orgId, ids]);
  return new Map(rows.map(r => [r.id, P.label(r.stage)]));
}

// FIX-81: id -> the cents of their largest gift, after its refunds, for a screening's capacity (server/wealth/prospect.js).
async function largestGifts(query, orgId, ids) {
  if (!ids.length) return new Map();
  const { COUNTED } = require("../../shared/numbers/giftCount"), { NET_AMOUNT } = require("../../shared/numbers/refunds");
  const rows = await query(`SELECT g.donor_id, MAX(ROUND(${NET_AMOUNT("g")} * 100))::float8 AS cents FROM gifts g
     WHERE g.org_id = ? AND g.donor_id = ANY(?::text[]) AND ${COUNTED("g")} GROUP BY g.donor_id`, [orgId, ids]);
  return new Map(rows.map(r => [r.donor_id, r.cents]));
}
// FIX-81: the gift a thank-you to this person is about: their newest still waiting for one, or their newest. { date, cents } or null.
async function giftToThank(query, orgId, donorId) {
  const { COUNTED } = require("../../shared/numbers/giftCount"), { NET_AMOUNT } = require("../../shared/numbers/refunds");
  const owed = (await require("../../shared/numbers/mayAsk").newestOwed(query, orgId, [donorId])).get(donorId) || "";
  const [g] = await query(`SELECT LEFT(g.date, 10) AS date, ROUND(${NET_AMOUNT("g")} * 100)::float8 AS cents FROM gifts g
     WHERE g.org_id = ? AND g.donor_id = ? AND g.date IS NOT NULL AND ${COUNTED("g")}
     ORDER BY (g.id = ?) DESC, g.date DESC, g.created_at DESC, g.id DESC LIMIT 1`, [orgId, donorId, owed]);
  return g && g.cents > 0 ? g : null;
}
// FIX-84 item 1: [{ date, cents }] the gifts of this person's own that wait for a thank-you (mayAsk OWED, the gifts Home and
// the profile wait on), newest first. A thank-you she asks for by name is about the first; the rest are counted.
async function giftsOwedThanks(query, orgId, donorId) {
  const MA = require("../../shared/numbers/mayAsk"), { NET_AMOUNT } = require("../../shared/numbers/refunds");
  const rows = await query(`SELECT LEFT(g.date::text, 10) AS date, ROUND(${NET_AMOUNT("g")} * 100)::float8 AS cents FROM gifts g
     JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
     WHERE g.org_id = ? AND g.donor_id = ? AND d.deceased IS NOT TRUE AND ${MA.OWED("g", "d")}
     ORDER BY g.date DESC, g.created_at DESC, g.id DESC`, [orgId, donorId, await require("../../shared/numbers/stewardStart").stewardStartFor(query, orgId), orgId]);
  return rows.filter(r => r.cents > 0);
}
// FIX-81: of these ids, the ones a letter can be written to by name (never the anonymous record).
async function namedByIds(query, orgId, ids) {
  return new Set((await query(`SELECT id FROM donors WHERE ${HERE} AND id = ANY(?::text[]) AND COALESCE(kind, 'person') <> 'anonymous'`, [orgId, ids])).map(r => r.id));
}

module.exports = { largestGifts, giftToThank, giftsOwedThanks, namedByIds, inCityByIds, stagesByIds, textablesByIds, giftsOfAmount, namesByIds, othersInHousehold, personAbout, marksOf, marksByIds };
