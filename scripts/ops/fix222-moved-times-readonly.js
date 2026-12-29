#!/usr/bin/env node
// FIX-222 item 4 · EMAILS WHOSE SEND TIME MAY HAVE MOVED ON ITS OWN. A LIST, READ ONLY.
//
// Until FIX-222 the "Send it later" box was filled on the computer's clock and read on the organization's, so a save from a
// computer in another time zone moved the time by the hours between the two. Every save keeps the time before and after
// (fin_audit_log). This lists each save where the time moved by exactly those hours, for the time zones people work in.
//
// One READ ONLY transaction, so Postgres refuses any write. There is no --apply: somebody who moved an email by three hours
// on purpose looks the same, so a line is a question for that organization. It prints the organization's id, the campaign's
// id, times and a status. Never a name, a subject or an address.
//
//   DATABASE_URL=… node scripts/ops/fix222-moved-times-readonly.js [--org <org id>]
//
// Without --org it reads every organization except the demos.
"use strict";
const { Client } = require("pg");
const { dbHost } = require("../lib/dbHost");
const { DEMO_ORG_IDS } = require("../lib/fixtureOrgs");
const { DEFAULT_TZ } = require("../../shared/numbers/orgTime");
const { demoOrgSql } = require("../../server/orgs/orgKind");

const DB_URL = process.env.DATABASE_URL, i = process.argv.indexOf("--org"), ORG = i > 0 ? process.argv[i + 1] : null;
const ZONES = ["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu",
  "America/Halifax", "America/Puerto_Rico", "Europe/London", "Europe/Paris", "Asia/Kolkata"];

// The box held minutes, so seconds are left out of the comparison.
const LIST = `WITH known AS MATERIALIZED (SELECT name FROM pg_timezone_names),
  org AS MATERIALIZED (SELECT o.id, COALESCE((SELECT k.name FROM known k WHERE k.name = o.timezone), $1) AS tz FROM orgs o
     WHERE CASE WHEN $2::text IS NULL THEN NOT ${demoOrgSql("o")} AND NOT o.id = ANY($3::text[]) ELSE o.id = $2 END),
  saves AS (SELECT a.id, a.org_id, a.entity_id, a.created_at AS saved_at, org.tz,
       date_trunc('minute', (a.before_fields->>'scheduled_at')::timestamptz) AS was, date_trunc('minute', (a.after_fields->>'scheduled_at')::timestamptz) AS became,
       a.before_fields->>'status' = 'scheduled' AND a.after_fields->>'status' = 'awaiting_approval' AS lost
     FROM fin_audit_log a JOIN org ON org.id = a.org_id
    WHERE a.entity_type = 'campaign' AND a.request_method = 'PUT' AND a.request_path LIKE '/campaigns/%' AND COALESCE(a.status_code, 200) < 400
      AND a.before_fields->>'scheduled_at' IS NOT NULL AND a.after_fields->>'scheduled_at' IS NOT NULL)
SELECT s.org_id, s.entity_id AS campaign, s.tz, s.lost, to_char(s.saved_at AT TIME ZONE s.tz, 'YYYY-MM-DD HH24:MI') AS saved,
       to_char(s.was AT TIME ZONE s.tz, 'YYYY-MM-DD HH24:MI') AS was, to_char(s.became AT TIME ZONE s.tz, 'YYYY-MM-DD HH24:MI') AS became,
       string_agg(z.z, ', ' ORDER BY z.z) AS fits, COALESCE(c.status, 'deleted') AS now,
       COALESCE(c.status IN ('scheduled', 'awaiting_approval', 'draft') AND date_trunc('minute', c.scheduled_at) = s.became AND s.became > NOW(), false) AS ahead
  FROM saves s JOIN unnest($4::text[]) z(z) ON s.became <> s.was AND s.became = ((s.was AT TIME ZONE z.z) AT TIME ZONE s.tz)
  LEFT JOIN campaigns c ON c.id = s.entity_id AND c.org_id = s.org_id
 GROUP BY s.id, s.org_id, s.entity_id, s.saved_at, s.was, s.became, s.tz, s.lost, c.status, c.scheduled_at
 ORDER BY s.saved_at DESC, s.id`;

async function main() {
  if (!DB_URL || (i > 0 && !ORG)) { console.error("Set DATABASE_URL. --org takes an organization's id."); process.exit(1); }
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(DB_URL);
  const c = new Client({ connectionString: DB_URL, ...(local ? {} : { ssl: { rejectUnauthorized: false } }) });
  await c.connect();
  try {
    await c.query("BEGIN TRANSACTION READ ONLY");
    if ((await c.query("SHOW transaction_read_only")).rows[0].transaction_read_only !== "on") throw new Error("The transaction is not read only, so nothing was read.");
    await c.query("SET LOCAL statement_timeout = '120s'");
    console.log(`Target DB: ${dbHost(DB_URL)}\nMODE: READ ONLY (Postgres refuses writes)\n`);
    const { rows } = await c.query(LIST, [DEFAULT_TZ, ORG, DEMO_ORG_IDS, ZONES]);
    const show = (title, list) => {
      console.log(`${title}: ${list.length}`);
      for (const r of list) console.log(`  ${r.org_id}  ${r.campaign}  now ${r.now}\n     saved ${r.saved}, moved from ${r.was} to ${r.became} (${r.tz})${r.lost ? ", and lost its approval" : ""}\n     fits a computer in ${r.fits}`);
      console.log("");
    };
    show("1. Still to go, or waiting, at the time it was moved to", rows.filter(r => r.ahead));
    show("2. Lost its approval in that save", rows.filter(r => !r.ahead && r.lost));
    show("3. The rest: gone out, deleted, or given another time since", rows.filter(r => !r.ahead && !r.lost));
    console.log(`How to read it
  Each line is one save, newest first. Times are on the organization's clock, as its time zone is set today.
  A line is a question for that organization. Somebody who moved the time by those hours on purpose looks just the same,
    because the computer's time zone was never kept. Change no time from this list.
  In group 1, "now draft" goes nowhere until somebody schedules it, and "now awaiting_approval" waits for an admin.
  Not here: a new email written on a computer in another time zone, and a meeting. Neither left a trace.
  A tab left open since before the fix still runs the old screen until it is reloaded, so run this again a week after.

Nothing was changed.`);
  } finally { await c.query("ROLLBACK").catch(() => {}); await c.end(); }
}
main().catch(e => { console.error(e.message); process.exit(2); });
