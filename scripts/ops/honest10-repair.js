#!/usr/bin/env node
// scripts/ops/honest10-repair.js · HONEST-10 item 1. FOR JONATHAN; NOTHING RUNS AT DEPLOY.
//
// HONEST-10 stops new misread checks; this lists, and with --apply restates, the ones already stored. status_checks
// belongs to no org: no person, gift or org row is read for a name or touched.
//
//   1. Other connection syncs, Nov 29 to Dec 6 (staging; prod has the same rule). Rows stored "unknown" with "No live
//      giving-source connection to measure yet." HONEST-9 left them, because the old rule stored that sentence whether
//      or not the sync had passed. The sync's own run log (tick_log, processGivingSources) settles it row by row: a row
//      whose latest run before it FINISHED OK and within 13 hours (the same rule the check uses) was a check that ran and
//      passed with nothing to measure, which is "quiet". With --apply each such row reads "quiet". A row with no run
//      behind it, or a failed one, stays "unknown".
//   2. Stripe gift sync (staging, Dec 7 to Dec 11). Rows stored "degraded" with "A charge reached Stripe without a
//      gift ...", inside the 73 hours after a Stripe gift that a person removed by hand (a gift delete still on file,
//      not undone) while the charge stayed in Stripe. The guard read each removal as a missing gift. Listed always;
//      restated to "up", with a sentence saying so, only with --apply --stripe. Read the guard's own log lines for
//      the same window first: a REAL missing charge in that window would be hidden by the restatement.
// It changes NOTHING without --apply. --apply writes through scripts/lib/prodGuard's writerDbUrl (a remote database
// needs --i-know-this-is-prod).
//
//   DATABASE_URL=… node scripts/ops/honest10-repair.js
//   DATABASE_URL=… node scripts/ops/honest10-repair.js --apply [--stripe] [--i-know-this-is-prod]
"use strict";
const { Pool } = require("pg");
const NO_CONNECTION = "No live giving-source connection to measure yet.";
const QUIET_DETAIL = "The check ran and found nothing wrong. No live giving-source connection to measure yet. Restated from the sync's own run log (HONEST-10).";
const STRIPE_OLD = "A charge reached Stripe without a gift%";
const WINDOW_H = 73;   // RECONCILE_WINDOW_HOURS (72) plus one sweep

// Rows (1): the connections rows whose latest giving-source run before them finished ok within 13 hours.
const QUIET_SQL = `
  FROM status_checks s
  CROSS JOIN LATERAL (SELECT ok, COALESCE(finished_at, started_at) AS at FROM tick_log
                        WHERE name = 'processGivingSources' AND started_at <= s.checked_at
                        ORDER BY started_at DESC LIMIT 1) t
 WHERE s.service = 'connections' AND s.state = 'unknown' AND s.detail = $1
   AND t.ok = true AND t.at <= s.checked_at AND s.checked_at - t.at <= INTERVAL '13 hours'`;
// Rows (2): the stripe rows inside a removed Stripe gift's window.
const REMOVED_SQL = `
  SELECT w.org_id, w.created_at AS removed_at, (w.after->'gift'->>'created_at')::timestamptz AS charged_at
    FROM write_effects w
   WHERE w.parent_kind = 'gift_delete' AND w.kind = 'write' AND w.undone_at IS NULL
     AND COALESCE(w.after->'gift'->>'stripe_payment_id', '') LIKE 'pi\\_%'`;

async function main() {
  const apply = process.argv.includes("--apply"), stripeToo = process.argv.includes("--stripe");
  const url = apply ? require("../lib/prodGuard").writerDbUrl() : process.env.DATABASE_URL;
  if (!url) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const pool = new Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false } });
  const when = d => new Date(d).toISOString();
  try {
    const [all] = (await pool.query(`SELECT COUNT(*)::int AS n, MIN(checked_at) AS first, MAX(checked_at) AS last FROM status_checks
                                      WHERE service = 'connections' AND state = 'unknown' AND detail = $1`, [NO_CONNECTION])).rows;
    const [proven] = (await pool.query(`SELECT COUNT(*)::int AS n ${QUIET_SQL}`, [NO_CONNECTION])).rows;
    console.log(all.n
      ? `1. Other connection syncs: ${all.n} check(s) stored "unknown" (no live connection), ${when(all.first)} to ${when(all.last)}; ${proven.n} of them had a passing sync run behind them and would read "quiet", ${all.n - proven.n} stay "unknown".`
      : "1. Other connection syncs: no \"unknown\" rows of that kind.");

    const removed = (await pool.query(REMOVED_SQL)).rows.filter(r => r.charged_at)
      .map(r => ({ ...r, from: new Date(Math.min(new Date(r.removed_at), new Date(r.charged_at))), to: new Date(new Date(r.charged_at).getTime() + WINDOW_H * 3600e3) }))
      .sort((a, b) => a.from - b.from);
    // Overlapping windows are one stretch, so no check is counted (or restated) twice.
    const merged = [];
    for (const r of removed) {
      const last = merged[merged.length - 1];
      if (last && r.from <= last.to) { if (r.to > last.to) last.to = r.to; last.removals.push(r); }
      else merged.push({ from: r.from, to: r.to, removals: [r] });
    }
    let stripeRows = 0;
    const windows = [];
    for (const m of merged) {
      const [c] = (await pool.query(`SELECT COUNT(*)::int AS n FROM status_checks WHERE service = 'stripe' AND state = 'degraded'
                                        AND detail LIKE $1 AND checked_at BETWEEN $2 AND $3`, [STRIPE_OLD, m.from, m.to])).rows;
      if (!c.n) continue;
      windows.push([m.from, m.to]); stripeRows += c.n;
      console.log(`2. Stripe gift sync: ${c.n} "degraded" check(s) ${when(m.from)} to ${when(m.to)}, after ${m.removals.length} Stripe gift(s) removed by hand (${m.removals.map(r => `${when(r.removed_at)}, org ${r.org_id}`).join("; ")}).`);
    }
    if (!windows.length) console.log("2. Stripe gift sync: no degraded checks inside a removed Stripe gift's window.");

    if (apply) {
      const u = await pool.query(`UPDATE status_checks SET state = 'quiet', detail = $2 WHERE id IN (SELECT s.id ${QUIET_SQL})`, [NO_CONNECTION, QUIET_DETAIL]);
      console.log(`Restated ${u.rowCount} Other connection syncs check(s) to "quiet".`);
      if (stripeToo) {
        let n = 0;
        for (const [from, to] of windows) {
          const s = await pool.query(`UPDATE status_checks SET state = 'up',
                                        detail = 'Restated by HONEST-10: the charge the guard read as missing was a gift a person removed by hand; nothing was missing.'
                                       WHERE service = 'stripe' AND state = 'degraded' AND detail LIKE $1 AND checked_at BETWEEN $2 AND $3`, [STRIPE_OLD, from, to]);
          n += s.rowCount;
        }
        console.log(`Restated ${n} Stripe gift sync check(s) to "up".`);
      }
    }
    console.log(`\n${apply ? "Applied" : "Dry run, nothing written"}: ${proven.n} connections check(s) provable as quiet; ${stripeRows} Stripe check(s) inside a removed gift's window${apply && !stripeToo ? " (left as stored; add --stripe)" : ""}.${apply ? "" : " Add --apply (and --stripe for part 2) to restate."}`);
  } finally { await pool.end(); }
}
main().catch(e => { console.error(e); process.exit(1); });
