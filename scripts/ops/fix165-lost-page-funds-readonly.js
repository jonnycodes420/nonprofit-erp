#!/usr/bin/env node
// FIX-165 · GIVING PAGES WHOSE FUND WAS CHOSEN IN SETTINGS OR THE EDITOR AND THEN UNDONE BY THE OTHER ONE, COUNTED BY ORG.
//
// Until FIX-165 a headline waiting in the page editor carried the page's old fund. A fund chosen in Settings meanwhile was
// live until the headline was published, and then the old fund (often none) was back and gifts went there. And a Settings
// list opened before a fund was published in the editor put the old fund back with its next save.
//
// And a page's fund is kept twice: fund_id, which the page shows, and the form's fixed designation, which its gifts follow.
// The editor set both and Settings only the first, so a page could name one fund while its gifts went to another. List 3 is
// the pages that are like that now. The fix keeps new changes together; it doesn't change these pages.
//
// READ ONLY. The session is set read-only before the SELECTs; it never writes and has no --apply. It prints org ids, page
// ids, counts and dollars: no names, no titles and no emails. Which fund a gift belongs to is for that organization to say.
//
//   DATABASE_URL=… node scripts/ops/fix165-lost-page-funds-readonly.js
"use strict";
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");
const DB_URL = process.env.DATABASE_URL;
if (!DB_URL) { console.error("Set DATABASE_URL."); process.exit(1); }

// Every save in Settings that changed a page's fund, from the audit trail (before and after are kept on each row).
const SAVES = `saves AS (
  SELECT a.id, a.org_id, a.entity_id AS page_id, a.created_at AS at, a.before_fields->>'fund_id' AS was, a.after_fields->>'fund_id' AS fund,
         (SELECT COUNT(*) FROM jsonb_object_keys(a.after_fields) k WHERE k IN ('title','story','goal_amount','image_url','campaign_id','slug','status')) AS others
    FROM fin_audit_log a
   WHERE a.request_method = 'PUT' AND a.request_path LIKE '/giving-pages/' || a.entity_id || '%' AND a.request_path NOT LIKE '/giving-pages/%/%'
     AND a.after_fields ? 'fund_id' AND a.before_fields->>'fund_id' IS DISTINCT FROM a.after_fields->>'fund_id'),
 versions AS (SELECT v.org_id, v.page_id, v.number, v.created_at AS at, v.restored_from, v.created_by, v.snapshot->'settings'->>'fundId' AS fund FROM giving_page_versions v)`;
// The page's gifts from the moment it was undone, in the fund it went back to, until its fund next changed.
const GIFTS = `LEFT JOIN LATERAL (
    SELECT COUNT(*)::int AS gifts, COALESCE(SUM(g.amount), 0)::numeric(14,2) AS dollars FROM gifts g
     WHERE g.org_id = u.org_id AND g.giving_page_id = u.page_id AND g.created_at >= u.undone_at AND g.fund_id IS NOT DISTINCT FROM u.back_to
       AND g.refund_of IS NULL AND COALESCE(g.is_sample, false) = false
       AND g.created_at < COALESCE(LEAST((SELECT MIN(s2.at) FROM saves s2 WHERE s2.page_id = u.page_id AND s2.org_id = u.org_id AND s2.at > u.undone_at),
                                         (SELECT MIN(v2.at) FROM versions v2 WHERE v2.page_id = u.page_id AND v2.org_id = u.org_id AND v2.at > u.undone_at AND v2.fund IS DISTINCT FROM u.back_to)), 'infinity')) x ON true`;
const OUT = `SELECT u.org_id, u.page_id, u.undone_at, u.back_to IS NULL AS to_none, x.gifts, x.dollars FROM undone u ${GIFTS} ORDER BY u.org_id, u.undone_at`;

// 1. The fund was changed in Settings, and the next publish put the fund from before that save live.
const BY_PUBLISH = `WITH ${SAVES}, undone AS (
  SELECT s.org_id, s.page_id, n.at AS undone_at, s.was AS back_to FROM saves s
    JOIN LATERAL (SELECT v.* FROM versions v WHERE v.org_id = s.org_id AND v.page_id = s.page_id AND v.at > s.at AND v.created_by IS DISTINCT FROM 'system:give-edit-1-baseline' ORDER BY v.number LIMIT 1) n ON true
   WHERE n.restored_from IS NULL AND n.fund IS NOT DISTINCT FROM s.was
     AND NOT EXISTS (SELECT 1 FROM saves b WHERE b.org_id = s.org_id AND b.page_id = s.page_id AND b.at > s.at AND b.at < n.at)) ${OUT}`;
// 2. A save in Settings changed something else and took off the fund the last publish had just put on, back to the one before it.
const BY_SETTINGS = `WITH ${SAVES}, undone AS (
  SELECT s.org_id, s.page_id, s.at AS undone_at, s.fund AS back_to FROM saves s
    JOIN LATERAL (SELECT v.* FROM versions v WHERE v.org_id = s.org_id AND v.page_id = s.page_id AND v.at < s.at ORDER BY v.number DESC LIMIT 1) l ON l.fund IS NOT DISTINCT FROM s.was
    JOIN versions p ON p.org_id = l.org_id AND p.page_id = l.page_id AND p.number = l.number - 1 AND p.fund IS NOT DISTINCT FROM s.fund
   WHERE s.others > 0) ${OUT}`;
// 3. The page names one fund (or none) and its form sends gifts to another, today. Counted since its fund was last changed
//    in Settings, or since the page was made where there is no such save on file.
const SPLIT = `WITH ${SAVES}, split AS (
  SELECT p.org_id, p.id AS page_id, p.fund_id, p.form_config->'designation'->>'fundId' AS goes_to,
         COALESCE((SELECT MAX(s.at) FROM saves s WHERE s.org_id = p.org_id AND s.page_id = p.id), p.created_at) AS since
    FROM giving_pages p
   WHERE p.form_config->'designation'->>'mode' = 'fixed' AND p.form_config->'designation'->>'fundId' IS DISTINCT FROM p.fund_id
     AND EXISTS (SELECT 1 FROM fin_funds f WHERE f.org_id = p.org_id AND f.id = p.form_config->'designation'->>'fundId'))
 SELECT u.org_id, u.page_id, u.since, u.fund_id IS NULL AS names_none, x.gifts, x.dollars FROM split u
   LEFT JOIN LATERAL (SELECT COUNT(*)::int AS gifts, COALESCE(SUM(g.amount), 0)::numeric(14,2) AS dollars FROM gifts g
     WHERE g.org_id = u.org_id AND g.giving_page_id = u.page_id AND g.created_at >= u.since AND g.fund_id = u.goes_to
       AND g.refund_of IS NULL AND COALESCE(g.is_sample, false) = false) x ON true
  ORDER BY u.org_id, u.since`;

async function main() {
  const local = /localhost|127\.0\.0\.1/.test(DB_URL);
  const pool = new Pool({ connectionString: DB_URL, ssl: local ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  const say = rows => {
    for (const r of rows) console.log(`  ${r.org_id}  page ${r.page_id}  ${new Date(r.undone_at).toISOString().slice(0, 10)}  back to ${r.to_none ? "no fund" : "the fund before"}  ${r.gifts} gifts, $${r.dollars} since`);
    if (!rows.length) console.log("  none");
  };
  try {
    console.log(`Target DB: ${dbHost(DB_URL)}`);
    console.log("MODE: READ ONLY (no writes)\n");
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    console.log("1. A fund chosen in Settings, undone by the next publish in the editor (some may be on purpose):");
    say((await c.query(BY_PUBLISH)).rows);
    console.log("2. A fund published in the editor, taken off by a later save in Settings that changed something else (some may be on purpose):");
    say((await c.query(BY_SETTINGS)).rows);
    console.log("3. The page names one fund and its gifts go to another, right now:");
    const split = (await c.query(SPLIT)).rows;
    for (const r of split) console.log(`  ${r.org_id}  page ${r.page_id}  names ${r.names_none ? "no fund" : "a different fund"}  ${r.gifts} gifts, $${r.dollars} since ${new Date(r.since).toISOString().slice(0, 10)}`);
    if (!split.length) console.log("  none");
    console.log("\nNothing was changed. Each line is a question for that organization: which fund was meant, and do these gifts belong in it.");
  } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
