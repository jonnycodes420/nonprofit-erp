// shared/numbers/bellMoney.js · FIX-77 item 4, FIX-118. THE GIFTS AND REFUNDS THAT RING THE BELL.
//
// bellGifts(q, orgId, { kind, floorCents, tz, days, people })  → { rows, total }, one kind at a time, the newest BELL_LIMIT:
//   "gift"     money given (not a refund, not a credit, confirmed, received), of floorCents or more, by a door a person or
//              a processor uses: not a file (an import has its own notice) and not an old gift a history read brought in
//   "refund"   a refund row, of any size, by any door but a file
// WHEN IT CAME IN (`at`) is the latest of when it was typed, when a held amount was confirmed, and the first minute, in the
// org's zone, of a day later than the one it was typed on: a gift dated ahead arrives on its day, never already old.
// THE 30-DAY RULE is for history reads only: a row more than HISTORY_DAYS old when it was written is left out when a
// connection wrote it (created_by "system:…", or read from a giving source or the books at somebody's press). A check a
// person types in late is news, whatever date is on it.
// Each is read as it stands now, so a gift deleted or a refund undone is not on the bell, and nobody erased or in the
// Trash is named. `people` is a portfolio's { sql(alias), args } (server/auth/portfolio.js visiblePeople), or null.
// `notBy` leaves out what that person did herself (the phone's count, server/core/phone/prefs.js).
// bellGiftsSql is the same rows for a list (server/core/bellSources.js "bell-gifts"): the ones past the bell's limit.
"use strict";
const { COUNTS } = require("./countsInTotals");
const { GIFT } = require("./money");
const { LOSS } = require("./refunds");
const { ANON_GIFT_SQL } = require("./anonymousGifts");
const { RECEIVED_ON } = require("./scheduled");
const orgTime = require("./orgTime");
const { HISTORY_DAYS } = require("../../server/money/historyGifts");

const BELL_LIMIT = 40;                 // the newest of each kind the bell lists

const FROM_CONNECTION = `(g.created_by LIKE 'system:%' OR g.giving_source_id IS NOT NULL OR g.read_from_vendor IS NOT NULL)`;
const KIND_SQL = {
  refund: "g.refund_of IS NOT NULL AND g.amount < 0",
  gift: `g.refund_of IS NULL AND ${GIFT("g")} AND ROUND(g.amount * 100) >= ?
         AND (NOT ${FROM_CONNECTION} OR g.date IS NULL OR LEFT(g.date, 10) >= to_char(g.created_at - (? || ' days')::interval, 'YYYY-MM-DD'))`,
};

// One row a gift, with `at` and what the second line needs. Newest first is the reader's (ORDER BY at DESC, id DESC).
function bellGiftsSql(orgId, { kind = "gift", floorCents, tz, days = 14, people = null, notBy = null } = {}) {
  const zone = orgTime.normalizeTimezone(tz), floor = Math.max(1, Math.round(Number(floorCents) || 0)), span = String(days);
  const sql = `SELECT * FROM (
      SELECT c.*, GREATEST(c.created_at, c.confirmed_at, c.day_at) AS at FROM (
        SELECT g.id, g.donor_id, d.name AS donor_name, ROUND(g.amount * 100)::bigint AS cents, g.refund_of, ${LOSS("g")} AS lost, g.created_at, g.created_by, g.created_by_name,
               LEFT(g.date, 10) AS day, g.giving_page_id, g.peer_fundraiser_id, g.giving_source_id, g.read_from_vendor, ${ANON_GIFT_SQL("g", "d")} AS anonymous, g.amount_confirmed_by, g.amount_confirmed_by_name,
               CASE WHEN g.amount_asked_at IS NOT NULL THEN g.amount_confirmed_at END AS confirmed_at,
               CASE WHEN steward_iso_day(${RECEIVED_ON("g")}) AND ${RECEIVED_ON("g")} > to_char(${orgTime.orgDateOfSql("g.created_at", "?")}, 'YYYY-MM-DD')
                    THEN ${RECEIVED_ON("g")}::date::timestamp AT TIME ZONE ? END AS day_at
          FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
         WHERE g.org_id = ? AND g.import_id IS NULL AND (${KIND_SQL[kind]})
           AND (g.created_at >= NOW() - (? || ' days')::interval OR g.amount_confirmed_at >= NOW() - (? || ' days')::interval
             OR ${RECEIVED_ON("g")} >= to_char(NOW() - ((? || ' days')::interval + interval '1 day'), 'YYYY-MM-DD'))
           AND d.erased_at IS NULL AND ${COUNTS("g", "d")} ${people ? `AND ${people.sql("d")}` : ""}) c) t
     WHERE t.at >= NOW() - (? || ' days')::interval ${notBy ? `AND (CASE WHEN t.at = t.confirmed_at AND t.at IS DISTINCT FROM t.day_at THEN t.amount_confirmed_by ELSE t.created_by END) IS DISTINCT FROM ?` : ""}`;
  return { sql, args: [zone, zone, orgId, ...(kind === "gift" ? [floor, String(HISTORY_DAYS)] : []), span, span, span, ...(people ? people.args : []), span, ...(notBy ? [notBy] : [])] };
}

async function bellGifts(q, orgId, { limit = BELL_LIMIT, ...opts } = {}) {
  const { sql, args } = bellGiftsSql(orgId, opts);
  const rows = await q(`SELECT x.*, COUNT(*) OVER ()::int AS total FROM (${sql}) x ORDER BY x.at DESC, x.id DESC LIMIT ?`, [...args, limit]);
  const ids = k => [...new Set(rows.map(r => r[k]).filter(Boolean))];
  const door = await require("../../server/core/giftDoors").doorNames(q, orgId, { pages: ids("giving_page_id"), peers: ids("peer_fundraiser_id"), sources: ids("giving_source_id") });
  const ms = v => (v ? new Date(v).getTime() : 0);
  return { total: rows.length ? rows[0].total : 0, rows: rows.map(r => ({
    kind: r.refund_of ? "refund" : "gift", lost: r.lost === true, giftId: r.refund_of || r.id, rowId: r.id, donorId: r.donor_id, name: r.donor_name, anonymous: r.anonymous === true,
    cents: Math.abs(Number(r.cents)), at: r.at, typedAt: r.created_at, day: r.day || null,
    // which of the three made it news: the day it is dated came, somebody confirmed its amount, or it was typed
    how: r.day_at && ms(r.day_at) === ms(r.at) ? "day" : r.confirmed_at && ms(r.confirmed_at) === ms(r.at) ? "confirmed" : "typed",
    byId: r.created_by || null, byName: r.created_by_name || null, confirmedById: r.amount_confirmed_by || null, confirmedByName: r.amount_confirmed_by_name || null,
    page: door.pages.get(r.giving_page_id) || door.peers.get(r.peer_fundraiser_id) || null, peer: !!r.peer_fundraiser_id, online: !!(r.giving_page_id || r.peer_fundraiser_id) || r.created_by === "system:stripe-webhook",
    source: door.sources.get(r.giving_source_id) || (r.read_from_vendor === "quickbooks" ? "QuickBooks" : null),
    company: door.companies.get(r.giving_source_id) || (!r.giving_source_id && r.read_from_vendor === "quickbooks" ? "QuickBooks" : null) })) };
}

// The size of gift that rings the bell: the org's Calls to make size (orgs.call_gift_floor_cents), $250 until set.
// The same size server/ai/why.js and Home's Calls to make read.
const DEFAULT_FLOOR_CENTS = 25000;
function giftFloorCents(org) {
  const v = org && org.call_gift_floor_cents != null ? Math.round(Number(org.call_gift_floor_cents)) : 0;
  return v > 0 ? v : DEFAULT_FLOOR_CENTS;
}

// FIX-119: what several of these rows come to, for one alert about them all.
const bellTotalCents = rows => rows.reduce((sum, r) => sum + Number((r && r.cents) || 0), 0);

module.exports = { BELL_LIMIT, bellTotalCents, bellGifts, bellGiftsSql, giftFloorCents };
