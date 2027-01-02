#!/usr/bin/env node
// FIX-208 · READ ONLY. Which organizations read an email tool, and who Steward emailed after they had unsubscribed there.
//
// BEFORE the fix, part 1 says who is exposed. How many unsubscribes were missed can't be counted here: Steward never kept the
// addresses it didn't read, or how many the tool said there were. Only the tool knows (Mailchimp: the audience's Unsubscribed count).
// AFTER the fix's first night, part 2 is the real count: the read writes "Unsubscribed in Mailchimp." on the day they stopped
// there, so any ask or news Steward sent them after that day, and before the line was written, is counted.
//
// It prints organization ids and counts: no names and no emails. The session is set read-only first.
//   DATABASE_URL=… node scripts/ops/fix208-emailed-after-stopping-readonly.js [--org=<id>]
"use strict";
const { Client } = require("pg");
const { dbHost } = require("../lib/dbHost");
const url = process.env.DATABASE_URL || "", only = (process.argv.find(a => a.startsWith("--org=")) || "").slice(6) || null;
if (!url) { console.error("Set DATABASE_URL."); process.exit(1); }
const local = /localhost|127\.0\.0\.1/.test(url);
(async () => {
  const c = new Client({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false } }); await c.connect();
  console.log(`Target DB: ${dbHost(url)}\nMODE: READ ONLY (no writes, nothing sent)\n`);
  await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
  const one = await c.query(`SELECT e.org_id, e.provider, e.status, e.mapping->>'audienceId' IS NOT NULL AS list_chosen, COALESCE(e.mapping->>'push','false') AS adds_people,
      e.last_synced_at::date::text AS last_read,
      (SELECT COUNT(DISTINCT i.donor_id)::int FROM interactions i WHERE i.org_id=e.org_id AND i.created_by='system:email-marketing/'||e.provider AND i.note LIKE 'Unsubscribed in %') AS brought_in,
      (SELECT COALESCE(MAX(k.sends),0)::int FROM email_marketing_campaigns k WHERE k.org_id=e.org_id AND k.provider=e.provider) AS biggest_send_there
    FROM email_marketing_connections e JOIN orgs o ON o.id=e.org_id
   WHERE e.status <> 'disconnected' AND e.credentials_sealed IS NOT NULL AND o.id <> 'org_creo' AND COALESCE(o.org_kind,'') <> 'demo' AND ($1::text IS NULL OR e.org_id=$1) ORDER BY 1,2`, [only]);
  console.log("1. Organizations reading an email tool"); console.table(one.rows);
  const two = await c.query(`WITH stopped AS (SELECT i.org_id, i.donor_id, MIN(i.date::date) AS day, MIN(i.created_at) AS known FROM interactions i JOIN orgs o ON o.id=i.org_id
      WHERE i.created_by LIKE 'system:email-marketing/%' AND i.note LIKE 'Unsubscribed in %' AND o.id <> 'org_creo' AND COALESCE(o.org_kind,'') <> 'demo' AND ($1::text IS NULL OR i.org_id=$1) GROUP BY 1,2),
    sent AS (SELECT r.org_id, r.donor_id, 'campaign' AS kind, r.sent_at AS at FROM campaign_recipients r WHERE r.sent_at IS NOT NULL
      UNION ALL SELECT l.org_id, d, l.kind, l.created_at FROM email_log l CROSS JOIN LATERAL UNNEST(l.donor_ids) d
        WHERE l.status='sent' AND l.kind IN ('sequence','workflow','milestone','pledge_reminder','gift_unfinished','reconnect','recurring_proposal'))
    SELECT s.org_id, t.kind, COUNT(DISTINCT s.donor_id)::int AS people, COUNT(*)::int AS emails FROM stopped s JOIN sent t ON t.org_id=s.org_id AND t.donor_id=s.donor_id
     WHERE t.at::date > s.day AND t.at < s.known GROUP BY 1,2 ORDER BY 1,2`, [only]);
  console.log("2. Emailed by Steward after the day they unsubscribed in the tool, before Steward knew"); two.rows.length ? console.table(two.rows) : console.log("nobody");
  console.log("\nNothing was changed.");
  await c.end();
})().catch(e => { console.error(e.code || e.message); process.exit(1); });
