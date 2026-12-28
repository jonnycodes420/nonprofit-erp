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

// The gifts an answer is worked out from. Placeholders: the day, the org, the people.
// EVERY gift column read here must be in WATCHED, ROOM_ONLY or DRIFT_ONLY (server/db/ddl/builds/2026-12-20-speed6.js), or
// changing it alone doesn't move the mark and an old answer is believed. tests/lib/fix140Checks.js reads this text and checks.
// SCALE-1: json_agg, not array_agg (the driver's native JSON.parse); and "d.org_id = g.org_id" is the tenant rule that
// lets the planner probe this org's donors.
const GIFTS_READ = `SELECT g.donor_id,
                  json_agg(g.date::text ORDER BY g.date) AS dates,
                  json_agg(g.amount ORDER BY g.date) AS amounts,
                  json_agg(${require("./giftCheck").UNCONFIRMED("g")} ORDER BY g.date) AS unconfirmed,
                  bool_or((g.notes ~* 'pledge (payment|installment)' OR g.pledge_id IS NOT NULL)
                          AND g.date::date >= ?::date - INTERVAL '730 days') AS pledge_recent
             FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
            WHERE g.org_id = ? AND d.deleted_at IS NULL AND d.id = ANY(?)
              AND g.date ~ '^\\d{4}-\\d{2}-\\d{2}'   -- LIST-1: a gift with no date has no place in a rhythm (and ''::date 500'd the list)
            GROUP BY g.donor_id`;

// The save. Placeholders: the org, the day, the snapshot, then one array for each column. An older answer never replaces a
// newer one for the same day; for another day the row is always replaced.
const KEEP = `INSERT INTO donor_drift (org_id, donor_id, assessment, yesterday_high, pledge_recent, refused_rows, had_gifts, computed_for, gifts_seen, computed_at, seen_at)
      SELECT ?::text, u.*, ?::text, ?::pg_snapshot, NOW(), NOW()
        FROM unnest(?::text[], ?::text[], ?::boolean[], ?::boolean[], ?::int[], ?::boolean[]) AS u
      ON CONFLICT (org_id, donor_id) DO UPDATE SET assessment = EXCLUDED.assessment, yesterday_high = EXCLUDED.yesterday_high,
        pledge_recent = EXCLUDED.pledge_recent, refused_rows = EXCLUDED.refused_rows, had_gifts = EXCLUDED.had_gifts,
        computed_for = EXCLUDED.computed_for, gifts_seen = EXCLUDED.gifts_seen, computed_at = EXCLUDED.computed_at, seen_at = EXCLUDED.seen_at
      WHERE donor_drift.gifts_seen IS NULL OR donor_drift.seen_at IS DISTINCT FROM donor_drift.computed_at
         OR donor_drift.computed_for <> EXCLUDED.computed_for OR ${NOT_OLDER("EXCLUDED.gifts_seen", "donor_drift.gifts_seen")}`;

module.exports = { SAW_LAST_CHANGE, NOT_OLDER, KEPT_READ, ANY_UNUSABLE, GIFTS_READ, KEEP };
