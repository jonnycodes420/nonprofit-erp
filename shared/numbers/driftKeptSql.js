// driftKeptSql.js · FIX-140. DRIFT NEVER SAYS SOMEBODY HAS GONE QUIET ONCE THEIR NEW GIFT IS SAVED.
//
// Each person's Drift answer is kept for the day in donor_drift (SCALE-2; server/boot/helpers-5.js driftGiftAnswers reads
// and writes it). The gifts are read first and the answer is saved after, and a gift can land in between: for as long as an
// import's transaction is open nobody else sees its gifts. Such an answer can't be kept from being saved, because the save
// can't see the open transaction either, and waiting for one held the Donors list for 146 seconds (LIST-2). So it is judged
// when it is READ: used only if the snapshot it was worked out from could see the person's last gift change.
//
//   donor_gift_summary.touched   the transaction that last changed the person's gifts, written by the gifts triggers in the
//                                gift's own transaction (server/db/ddl/builds/2026-12-20-speed6.js).
//   donor_drift.gifts_seen       the snapshot taken before the gifts were read.
//   donor_drift.had_gifts        whether there were any. The summary row goes with a person's last gift and the mark goes
//                                with it, so with no row only an answer worked out from no gifts is right.
//   donor_drift.seen_at          the save that wrote gifts_seen. The build before this one, still running through a deploy or
//                                put back by a Roll back, saves over the answer and leaves gifts_seen alone; it does move
//                                computed_at, so the two no longer match and its answer is worked out again.
"use strict";

// A row's own test, `s` donor_drift and `t` the person's donor_gift_summary row or nothing. A summary row with no mark was
// last changed before the mark existed, so before any answer that has a snapshot.
const SAW_LAST_CHANGE = (s, t) => `(${s}.gifts_seen IS NOT NULL AND ${s}.seen_at = ${s}.computed_at
        AND CASE WHEN ${t}.donor_id IS NULL THEN NOT ${s}.had_gifts
                 ELSE ${t}.touched IS NULL OR pg_visible_in_snapshot(${t}.touched, ${s}.gifts_seen) END)`;

// Of two snapshots, the first saw as much as the second or more. Transactions only ever finish, so the later one has the higher xmax,
// or the same xmax and fewer still running below it.
const NOT_OLDER = (a, b) => `(pg_snapshot_xmax(${a}) > pg_snapshot_xmax(${b}) OR (pg_snapshot_xmax(${a}) = pg_snapshot_xmax(${b})
        AND (SELECT COUNT(*) FROM pg_snapshot_xip(${a})) <= (SELECT COUNT(*) FROM pg_snapshot_xip(${b}))))`;

// Placeholders: the org, the day (then the people, when only some are asked about).
const KEPT_READ = someOnly => `SELECT s.donor_id, s.assessment, s.yesterday_high, s.pledge_recent, s.refused_rows
       FROM donor_drift s JOIN donors d ON d.id = s.donor_id AND d.org_id = s.org_id
       LEFT JOIN donor_gift_summary t ON t.org_id = s.org_id AND t.donor_id = s.donor_id
      WHERE s.org_id = ? AND s.computed_for = ? AND ${SAW_LAST_CHANGE("s", "t")}
        AND d.deleted_at IS NULL AND d.erased_at IS NULL${someOnly ? " AND d.id = ANY(?)" : ""}`;

// Whether any person's kept answer would not be used today: another day's, or their gift row was written since. The nightly
// check writes every row again (server/money/giftSummary.js), and a deploy that brings the columns above leaves them empty;
// the refresh (server/boot/helpers-1.js refreshStoredDrift) asks this, so nobody waits for the whole org on a request.
// Placeholders: the org, the day.
const ANY_UNUSABLE = `SELECT 1 FROM donor_drift s JOIN donors d ON d.id = s.donor_id AND d.org_id = s.org_id
       LEFT JOIN donor_gift_summary t ON t.org_id = s.org_id AND t.donor_id = s.donor_id
      WHERE s.org_id = ? AND d.deleted_at IS NULL AND d.erased_at IS NULL AND ${require("./isDonor").IS_DONOR("d")}
        AND (s.computed_for = ? AND ${SAW_LAST_CHANGE("s", "t")}) IS NOT TRUE LIMIT 1`;

// The gifts an answer is worked out from. GIFTS_ARGS fills its placeholders: the day, the org, the people.
// FIX-261: the days somebody GAVE (money.js GAVE). A refund row, a gift given back in full and a credit row are none, and a gift
// given back in part counts at what is left. These people's gift rows are read ONCE, and a gift's refunds are added to it by lining
// the rows up under the gift each belongs to (a refund is a gift row of the same person).
// No plain join in here, for refunds or for people: until Postgres has counted a new organization's rows it expects one, and goes
// through the joined side again for every gift. 5,000 people straight after their first file took 23 s (now 0.2 s), and longer
// with the refunds joined. So each gift's person is looked up by id, and by nothing else: with the organization inside that look
// (money.js GIVER) a database that has never counted may go through all its people instead. "d.org_id = g.org_id" is the tenant rule.
// EVERY gift column read here must be in WATCHED, ROOM_ONLY or DRIFT_ONLY (server/db/ddl/builds/2026-12-20-speed6.js), or
// changing it alone doesn't move the mark and an old answer is believed. tests/lib/fix140Checks.js reads this text and checks.
// (Not on those lists: `id`, which never changes, and a refund's `refund_of`. A refund is a gift row of the same person, so
// writing, changing or deleting one moves the mark, and only a file sets refund_of afterwards, before anybody can see the row.)
// SCALE-1: json_agg, not array_agg (the driver's native JSON.parse).
const GIFTS_READ = `SELECT r.donor_id,
                  json_agg(r.date::text ORDER BY r.date) AS dates,
                  json_agg(r.kept ORDER BY r.date) AS amounts,
                  json_agg(r.unconfirmed ORDER BY r.date) AS unconfirmed,
                  bool_or(r.pledge AND r.date::date >= ?::date - INTERVAL '730 days') AS pledge_recent
             FROM (SELECT g.donor_id, g.date, ${require("./money").GAVE("g")} AS gave, ${require("./giftCheck").UNCONFIRMED("g")} AS unconfirmed,
                          (g.notes ~* 'pledge (payment|installment)' OR g.pledge_id IS NOT NULL) AS pledge,
                          g.amount + COALESCE(SUM(g.amount) FILTER (WHERE g.refund_of IS NOT NULL)
                                                OVER (PARTITION BY COALESCE(g.refund_of, g.id) COLLATE "C"), 0) AS kept
                     FROM gifts g JOIN LATERAL (SELECT p.org_id, p.deleted_at FROM donors p WHERE p.id = g.donor_id LIMIT 1) d ON d.org_id = g.org_id
                    WHERE g.org_id = ? AND d.deleted_at IS NULL AND g.donor_id = ANY(?)) r
            WHERE r.gave AND r.date ~ '^\\d{4}-\\d{2}-\\d{2}'   -- LIST-1: a gift with no date has no place in a rhythm (and ''::date 500'd the list)
            GROUP BY r.donor_id`;
const GIFTS_ARGS = (today, orgId, ids) => [today, orgId, ids];

// The save, in three statements that are never in one transaction (FIX-147). An import is one long transaction, and it deletes
// the kept answer of everyone it writes a gift for. One statement that wrote everybody locked some people and then waited for
// one the import held; when the import came to one of those, Postgres ended the import. So the save asks who has a row, then:
//   KEEP_OVER  those who do. A row somebody else holds is SKIPPED. That is safe because an answer is judged when it is read: the
//              skipped row is gone when the import ends or still can't be used, so the next look works that person out again.
//              An older answer never replaces a newer one for the same day; for another day the row is always replaced.
//   KEEP_NEW   those who don't. A row made since is left alone. It can wait for one another save is making, but it holds only rows
//              it has just made, which no import can see. Together in one statement it would wait holding the ones above.
// Placeholders of HAVE: the org, the people. Of both saves: the org, the day, the snapshot, then one array for each column.
const HAVE = `SELECT donor_id FROM donor_drift WHERE org_id = ? AND donor_id = ANY(?)`;
const ROWS = `SELECT ?::text AS org_id, u.*, ?::text AS computed_for, ?::pg_snapshot AS gifts_seen
        FROM unnest(?::text[], ?::text[], ?::boolean[], ?::boolean[], ?::int[], ?::boolean[])
          AS u(donor_id, assessment, yesterday_high, pledge_recent, refused_rows, had_gifts)`;
const KEEP_OVER = `WITH v AS (${ROWS}), free AS (
        SELECT s.org_id, s.donor_id FROM donor_drift s JOIN v ON v.org_id = s.org_id AND v.donor_id = s.donor_id
         ORDER BY s.donor_id FOR UPDATE OF s SKIP LOCKED)
      UPDATE donor_drift s SET assessment = v.assessment, yesterday_high = v.yesterday_high, pledge_recent = v.pledge_recent,
             refused_rows = v.refused_rows, had_gifts = v.had_gifts, computed_for = v.computed_for, gifts_seen = v.gifts_seen,
             computed_at = NOW(), seen_at = NOW()
        FROM v JOIN free ON free.org_id = v.org_id AND free.donor_id = v.donor_id
       WHERE s.org_id = v.org_id AND s.donor_id = v.donor_id
         AND (s.gifts_seen IS NULL OR s.seen_at IS DISTINCT FROM s.computed_at
           OR s.computed_for <> v.computed_for OR ${NOT_OLDER("v.gifts_seen", "s.gifts_seen")})`;
const KEEP_NEW = `INSERT INTO donor_drift (org_id, donor_id, assessment, yesterday_high, pledge_recent, refused_rows, had_gifts, computed_for, gifts_seen, computed_at, seen_at)
      SELECT v.*, NOW(), NOW() FROM (${ROWS}) v ORDER BY v.donor_id
      ON CONFLICT (org_id, donor_id) DO NOTHING`;

module.exports = { SAW_LAST_CHANGE, NOT_OLDER, KEPT_READ, ANY_UNUSABLE, GIFTS_READ, GIFTS_ARGS, HAVE, KEEP_OVER, KEEP_NEW };
