#!/usr/bin/env node
// FIX-243 · OLD REPORTS SAVED IN THE WRONG YEAR, AND BOARD PACKS THAT CAN'T FIND THEIR DASHBOARD, READ ONLY.
//
// Five counts, for each organization id, in one read-only transaction. No names, no file names, no amounts. `--ids` adds record ids.
//   1. old reports that say "FY" (or "fiscal") and were saved January to December, in an organization whose year starts later.
//      Nothing moves them: Reports says so beside each one, and a person takes it out and brings it in again.
//   2. old reports that were taken off and still hold totals that count as giving. These are the only figures the deploy moves:
//      their "From your old system" amount leaves the giving summary, Three-year giving and answers about a year with no gifts
//   3. board pack schedules that are on, on a private dashboard of the person who made the schedule: nothing found it before
//      this, so nothing went out; it goes on its next day
//   4. the same, on somebody else's private dashboard (it was shared when the schedule was saved, or another admin saved it since)
//   5. board pack schedules that are on, whose dashboard has since been deleted: these now stop and say so
//        DATABASE_URL=... node scripts/ops/fix243-old-years-readonly.js [--ids]
"use strict";
const { Client } = require("pg");
const O = require("../../server/reports/oldReports");
const FY = require("../../shared/numbers/fiscalYear");
const ids = process.argv.includes("--ids");
const json = (v, d) => { if (v && typeof v === "object") return v; try { return JSON.parse(v) || d; } catch { return d; } };
(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } });
  await c.connect();
  await c.query("BEGIN TRANSACTION READ ONLY");
  const show = (title, rows) => {
    const per = {};
    console.log(`\n${title}: ${rows.length}`);
    for (const r of rows) (per[r.org_id] = per[r.org_id] || []).push(r.id);
    for (const [o, l] of Object.entries(per)) console.log(`  ${o}: ${l.length}${ids ? ` · ${l.join(", ")}` : ""}`);
  };
  const orgs = new Map((await c.query("SELECT * FROM orgs")).rows.map(o => [o.id, FY.startMonth(o)]));
  const kept = (await c.query(
    `SELECT s.org_id, s.id, s.file_name, s.headers, s.rows, s.mapping, s.period_from, s.period_to,
            (SELECT json_agg(json_build_object('from', h.period_from, 'to', h.period_to, 'amount', h.amount::text, 'label', h.label)) FROM historical_totals h WHERE h.org_id = s.org_id AND h.sheet_id = s.id) AS kept
       FROM stored_sheets s
      WHERE s.kind = 'old_report' AND s.removed_at IS NULL AND s.mapping->>'daysRead' IS NULL
        AND (s.file_name ~* 'fy|fiscal' OR s.headers::text ~* 'fy|fiscal' OR s.rows::text ~* '"\\s*(fy|fiscal)') ORDER BY 1, 2`)).rows;
  show("Old reports that say FY and were saved January to December", kept.filter(r => {
    return orgs.get(r.org_id) > 1 && O.fiscalSavedAsCalendar({ fileName: r.file_name, headers: json(r.headers, []), rows: json(r.rows, []), mapping: json(r.mapping, null),
      totals: r.kept, period: r.period_from && r.period_to ? { from: r.period_from, to: r.period_to } : null }, orgs.get(r.org_id)).says.length > 0;
  }));
  show("Old reports taken off that still hold giving totals (their old-system amount leaves the figures at the Ship)", (await c.query(
    `SELECT s.org_id, s.id FROM stored_sheets s
      WHERE s.removed_at IS NOT NULL AND EXISTS (SELECT 1 FROM historical_totals h WHERE h.org_id = s.org_id AND h.sheet_id = s.id AND h.counts_as_giving) ORDER BY 1, 2`)).rows);
  const hidden = (await c.query(
    `SELECT s.org_id, s.id, COALESCE(d.owner_id = s.created_by, false) AS own FROM board_pack_schedules s JOIN saved_dashboards d ON d.id = s.dashboard_id AND d.org_id = s.org_id
      WHERE s.enabled AND COALESCE(d.shared, false) = false ORDER BY 1, 2`)).rows;
  show("Board pack schedules, on, on a private dashboard of the person who made the schedule (nothing went out before; it goes on its next day)", hidden.filter(r => r.own));
  show("Board pack schedules, on, on a private dashboard of somebody else (look at these before the Ship)", hidden.filter(r => !r.own));
  show("Board pack schedules, on, whose dashboard is gone (nothing goes out until somebody picks another)", (await c.query(
    `SELECT s.org_id, s.id FROM board_pack_schedules s
      WHERE s.enabled AND ((s.dashboard_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM saved_dashboards d WHERE d.id = s.dashboard_id AND d.org_id = s.org_id))
         OR (s.dashboard_id IS NULL AND EXISTS (SELECT 1 FROM deleted_records t WHERE t.org_id = s.org_id AND t.table_name = 'saved_dashboards' AND t.restored_at IS NULL
              AND t.created_at >= COALESCE(s.updated_at, s.created_at, 'epoch') AND t.row_data->'__with'->'schedule_ids' @> to_jsonb(s.id::text)))) ORDER BY 1, 2`)).rows);
  await c.query("ROLLBACK");
  await c.end();
})().catch(e => { console.error(e.message); process.exit(1); });
