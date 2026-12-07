#!/usr/bin/env node
// scripts/ops/honest9-repair.js · HONEST-9 items 3 and 6. FOR JONATHAN; NOTHING RUNS AT DEPLOY.
//
// HONEST-9 stops new bad rows; this lists, and for the status page fixes, the ones already stored.
//
//   1. Status page (item 3). HONEST-8 stored a quiet sync as "up" with the sentence "...; the sync itself ran and found
//      nothing wrong." That check ran and passed with nothing to measure, which is now its own state, "quiet". With
//      --apply each such row reads "quiet" (status_checks belongs to no org; no person, gift or org row is touched).
//   2. Status page (item 3), LISTED ONLY. "Other connection syncs" rows stored "unknown" with "No live giving-source
//      connection to measure yet." The old rule stored that sentence whether or not the sync had passed, so these
//      cannot be proven to be checks that ran and passed; they are counted and left as they are.
//   3. Thank-you drafts (item 6), LISTED ONLY. Unsent, unskipped drafts for a gift dated more than a year before the
//      draft was written: a thank-you for an old gift that reads as new (staging: eleven Sep 15 gifts, 2016 to 2026,
//      typed for one person in one second, each drafted). Counted per org, no names; a person decides each one on To
//      confirm. org_creo and the demo are left out.
// It changes NOTHING without --apply, and --apply changes only part 1. --apply writes through scripts/lib/prodGuard's
// writerDbUrl (a remote database needs --i-know-this-is-prod).
//
//   DATABASE_URL=… node scripts/ops/honest9-repair.js
//   DATABASE_URL=… node scripts/ops/honest9-repair.js --apply [--i-know-this-is-prod]
"use strict";
const { Pool } = require("pg");
const RAN = "%the sync itself ran and found nothing wrong.";
const NO_CONNECTION = "No live giving-source connection to measure yet.";

async function main() {
  const apply = process.argv.includes("--apply");
  const url = apply ? require("../lib/prodGuard").writerDbUrl() : process.env.DATABASE_URL;
  if (!url) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const pool = new Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false } });
  try {
    const when = d => new Date(d).toISOString();
    const quiet = (await pool.query(
      `SELECT service, COUNT(*)::int AS n, MIN(checked_at) AS first, MAX(checked_at) AS last FROM status_checks
        WHERE service IN ('stripe','connections') AND state = 'up' AND detail LIKE $1 GROUP BY service ORDER BY service`, [RAN])).rows;
    let total = 0;
    for (const r of quiet) {
      total += r.n;
      console.log(`1. status page · ${r.service}: ${r.n} check(s) stored "up" for a quiet sync, ${when(r.first)} to ${when(r.last)}; each would read "quiet".`);
    }
    const unknown = (await pool.query(
      `SELECT COUNT(*)::int AS n, MIN(checked_at) AS first, MAX(checked_at) AS last FROM status_checks
        WHERE service = 'connections' AND state = 'unknown' AND detail = $1`, [NO_CONNECTION])).rows[0];
    if (unknown && unknown.n) console.log(`2. status page · connections: ${unknown.n} check(s) stored "unknown" (no live connection), ${when(unknown.first)} to ${when(unknown.last)}; listed, left as they are.`);
    else console.log("2. status page · connections: no \"unknown\" rows of that kind.");
    const drafts = (await pool.query(
      `SELECT t.org_id, COUNT(*)::int AS n, MIN(LEFT(g.date, 10)) AS oldest FROM thank_you_drafts t
         JOIN gifts g ON g.id = t.gift_id AND g.org_id = t.org_id
         JOIN orgs o ON o.id = t.org_id
        WHERE t.sent_at IS NULL AND t.skipped_at IS NULL AND g.date ~ '^\\d{4}-\\d{2}-\\d{2}'
          AND LEFT(g.date, 10)::date < (t.created_at::date - 365)
          AND t.org_id <> 'org_creo' AND COALESCE(o.org_kind, '') <> 'demo'
        GROUP BY t.org_id ORDER BY n DESC`)).rows;
    for (const r of drafts) console.log(`3. thank-you drafts · ${r.org_id}: ${r.n} open draft(s) for a gift more than a year older than the draft (oldest gift ${r.oldest}); listed for To confirm.`);
    if (!drafts.length) console.log("3. thank-you drafts: none for a gift more than a year older than the draft.");
    if (apply && total) {
      const u = await pool.query(`UPDATE status_checks SET state = 'quiet' WHERE service IN ('stripe','connections') AND state = 'up' AND detail LIKE $1`, [RAN]);
      console.log(`Updated ${u.rowCount} status check(s) to "quiet".`);
    }
    console.log(`\n${apply ? "Applied" : "Dry run, nothing written"}: ${total} status check(s) to relabel; ${drafts.reduce((a, r) => a + r.n, 0)} draft(s) listed.${apply ? "" : " Add --apply to relabel the checks."}`);
  } finally { await pool.end(); }
}
main().catch(e => { console.error(e); process.exit(1); });
