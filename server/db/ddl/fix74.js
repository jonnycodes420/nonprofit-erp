// server/db/ddl/fix74.js · FIX-74 item 5: the first connection of each tool, per organization.
// One row per (org, tool) the first time that org connects that tool. The row is the fact: a reconnect,
// or a second admin connecting later, finds it and gets no moment. shown_at is when a staff screen
// showed the moment (claimed once, server/connections/firstConnection.js). Additive only.
"use strict";

async function run(pool) {
  const [{ existed }] = (await pool.query(`SELECT to_regclass('public.connection_firsts') IS NOT NULL AS existed`)).rows;
  await pool.query(`CREATE TABLE IF NOT EXISTS connection_firsts (
    org_id TEXT NOT NULL, tool TEXT NOT NULL,
    connected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), shown_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), created_by TEXT NOT NULL, created_by_name TEXT NOT NULL,
    PRIMARY KEY (org_id, tool))`);
  if (existed) return;
  // Once, as the table is made: every tool an org has EVER connected (disconnected rows too) is already
  // past its first time, so nothing that was connected before this build celebrates on its next visit.
  const sys = `'system:fix74-backfill', 'Steward (connections already made before FIX-74)'`;
  const backfill = [
    `SELECT id, 'stripe' FROM orgs WHERE stripe_account_id IS NOT NULL AND (stripe_connected OR stripe_charges_enabled)`,
    `SELECT org_id, vendor FROM bookkeeping_connections WHERE vendor IN ('quickbooks','xero')`,
    `SELECT org_id, provider FROM giving_sources WHERE provider IN ('paypal','square')`,
    `SELECT org_id, provider FROM email_marketing_connections WHERE provider IN ('mailchimp','constantcontact')`,
    `SELECT org_id, CASE provider WHEN 'google' THEN 'gmail' ELSE 'outlook' END FROM mailbox_connections WHERE provider IN ('google','microsoft')`,
    `SELECT org_id, 'zapier' FROM webhook_endpoints WHERE url ILIKE '%zapier.com%'`,
  ];
  for (const sel of backfill) {
    await pool.query(`INSERT INTO connection_firsts (org_id, tool, shown_at, created_by, created_by_name)
      SELECT DISTINCT s.*, NOW(), ${sys} FROM (${sel}) AS s(org_id, tool) WHERE s.org_id IS NOT NULL
      ON CONFLICT DO NOTHING`).catch(e => console.error("[fix74] backfill skipped:", e.message));
  }
}

module.exports = { run };
