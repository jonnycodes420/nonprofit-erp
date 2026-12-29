#!/usr/bin/env node
// FIX-226 · ORGANIZATIONS WITHOUT A WHOLE CHART OF ACCOUNTS. A COUNT, READ ONLY: no names, no emails, no writes.
// One READ ONLY transaction, so Postgres refuses any write. No --apply. Demos are left out, archived ones counted apart.
//   DATABASE_URL=… node scripts/ops/fix226-charts-readonly.js
"use strict";
const path = require("path"), ROOT = process.env.TREE || path.join(__dirname, "../..");
const { Client } = require(ROOT + "/node_modules/pg"), { dbHost } = require(ROOT + "/scripts/lib/dbHost"), { DEMO_ORG_IDS } = require(ROOT + "/scripts/lib/fixtureOrgs"), { demoOrgSql } = require(ROOT + "/server/orgs/orgKind");
const URL_ = process.env.DATABASE_URL;
if (!URL_) { console.error("Set DATABASE_URL."); process.exit(1); }
(async () => {
  const c = new Client({ connectionString: URL_, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } });
  await c.connect(); await c.query("BEGIN TRANSACTION READ ONLY"); await c.query("SET LOCAL statement_timeout = '30s'");
  console.log(`Reading ${dbHost(URL_)}. Nothing is written.`);
  const { rows } = await c.query(`SELECT o.id, o.archived_at IS NOT NULL AS archived, COALESCE(o.org_kind,'not set') AS kind, o.created_at::date::text AS made,
      (SELECT COUNT(*)::int FROM accounts a WHERE a.org_id=o.id) AS accounts, EXISTS (SELECT 1 FROM accounts a WHERE a.org_id=o.id AND a.code='4010') AS gifts_account,
      EXISTS (SELECT 1 FROM fin_funds f WHERE f.org_id=o.id AND f.restricted IS NOT TRUE AND f.retired_at IS NULL) AS fund,
      (SELECT COUNT(*)::int FROM gifts g WHERE g.org_id=o.id) AS gifts, (SELECT COUNT(*)::int FROM users u WHERE u.org_id=o.id) AS people
    FROM orgs o WHERE NOT (${demoOrgSql("o")}) AND o.id <> ALL($1::text[]) ORDER BY o.created_at`, [DEMO_ORG_IDS]);
  const say = (what, L) => { const live = L.filter(r => !r.archived); console.log(`\n${what}: ${live.length} in use, ${L.length - live.length} archived`);
    for (const r of live) console.log(`  ${r.id}  kind ${r.kind}  made ${r.made}  accounts ${r.accounts}  gifts ${r.gifts}  people ${r.people}`); };
  console.log(`Organizations read: ${rows.length}`);
  say("1. No chart of accounts at all (the next gift builds one)", rows.filter(r => !r.accounts));
  say("2. A chart with no account 4010 for gifts (the next gift adds it)", rows.filter(r => r.accounts && !r.gifts_account));
  say("3. No unrestricted fund in use (the next gift adds one)", rows.filter(r => r.accounts && r.gifts_account && !r.fund));
  say("4. A chart smaller than the 26 accounts Steward builds (cut off partway, or changed by a person)", rows.filter(r => r.accounts && r.accounts < 26));
  await c.query("ROLLBACK"); await c.end();
})().catch(e => { console.error("Could not read:", e.message); process.exit(1); });
