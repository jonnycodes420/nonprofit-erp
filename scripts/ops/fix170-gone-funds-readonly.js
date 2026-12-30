#!/usr/bin/env node
// FIX-170 · WHAT STILL NAMES A FUND OR A CAMPAIGN THAT WAS MERGED AWAY, COUNTED BY ORG.
//
// Until FIX-170 a merge moved the rows that name a fund in a column of their own, and left the ones that keep it inside a
// stored answer: a giving page's form, its waiting draft, a list the donor picks from, the portal's fund cards. A gift from
// one of those was saved in the fund that was merged away. The money was never lost. It is in the wrong fund. FIX-170 reads all of
// those as the fund kept, so nothing new lands there; what was already saved stays where it is until somebody decides.
//
// READ ONLY. The session is set read-only before the first SELECT; it never writes and has no --apply. It prints org ids,
// counts and dollars: no names, no titles, no emails. Trial data (is_sample) is left out.
//
//   DATABASE_URL=… node scripts/ops/fix170-gone-funds-readonly.js
"use strict";
const { Pool } = require("pg");
const DB_URL = process.env.DATABASE_URL;
if (!DB_URL) { console.error("Set DATABASE_URL."); process.exit(1); }

// Every fund (campaign) in a merge that still stands, whose own row is still put away. An undone merge is not here.
const GONE = {
  fund: `SELECT DISTINCT f.org_id, f.id FROM fund_merges m JOIN fin_funds f ON f.org_id = m.org_id AND m.merged_ids @> to_jsonb(f.id) WHERE m.undone_at IS NULL AND f.retired_at IS NOT NULL`,
  campaign: `SELECT DISTINCT c.org_id, c.id FROM campaign_merges m JOIN campaigns c ON c.org_id = m.org_id AND m.merged_ids @> to_jsonb(c.id) WHERE m.undone_at IS NULL AND c.retired_at IS NOT NULL`,
};
// Rows that name it in a column. [what, table, column, SQL for dollars or null]
const COLS = {
  fund: [["gifts", "gifts", "fund_id", "amount"], ["parts of a split gift", "gift_fund_lines", "fund_id", "amount"], ["lines in the books", "fin_transactions", "fund_id", null],
    ["giving pages, the page's own fund", "giving_pages", "fund_id", null], ["monthly card plans", "recurring_subscriptions", "fund_id", null], ["monthly plans staff record", "offline_recurring_plans", "fund_id", null]],
  campaign: [["gifts", "gifts", "campaign_id", "amount"], ["giving pages, the page's own campaign", "giving_pages", "campaign_id", null], ["monthly card plans", "recurring_subscriptions", "campaign_id", null]],
};
// Rows that keep it inside a stored answer. [what, table, SQL for the text to look in]
const INSIDE = {
  fund: [["LIVE giving pages whose form sends gifts to it", "giving_pages", "CASE WHEN t.status = 'active' THEN t.form_config->'designation' END"], ["giving pages not live, the same", "giving_pages", "CASE WHEN t.status IS DISTINCT FROM 'active' THEN t.form_config->'designation' END"],
    ["giving pages with it in a waiting draft", "giving_pages", "t.draft_settings"], ["giving pages with it on a fund card", "giving_pages", "jsonb_build_array(t.draft, t.published)"], ["donor portals with it on a fund card", "portal_pages", "jsonb_build_array(t.draft, t.published)"],
    ["impact updates for its donors", "impact_updates", "t.targets"], ["journeys limited to it", "cultivation_templates", "t.trigger_filters"], ["saved reports that ask for it", "saved_reports", "t.definition"], ["QuickBooks or Xero mappings that name it", "bookkeeping_connections", "t.mapping"]],
  campaign: [["giving pages with it in a waiting draft", "giving_pages", "t.draft_settings"], ["pages with it on a campaign card", "giving_pages", "jsonb_build_array(t.draft, t.published)"], ["donor portals with it on a campaign card", "portal_pages", "jsonb_build_array(t.draft, t.published)"],
    ["impact updates for its donors", "impact_updates", "t.targets"], ["journeys limited to it", "cultivation_templates", "t.trigger_filters"]],
};

async function main() {
  const local = /localhost|127\.0\.0\.1/.test(DB_URL);
  const pool = new Pool({ connectionString: DB_URL, ssl: local ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  const skipped = [];
  try {
    console.log("MODE: READ ONLY (no writes)");
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    const real = new Set((await c.query("SELECT table_name || '.' || column_name AS k FROM information_schema.columns WHERE table_schema = 'public'")).rows.map(r => r.k));
    for (const kind of ["fund", "campaign"]) {
      const n = (await c.query(`SELECT COUNT(*)::int AS n, COUNT(DISTINCT org_id)::int AS o FROM (${GONE[kind]}) g`)).rows[0];
      console.log(`\n${kind.toUpperCase()}S merged into another one: ${n.n}, in ${n.o} organizations`);
      const by = new Map(), add = (r, what) => { if (!by.has(r.org_id)) by.set(r.org_id, []); by.get(r.org_id).push(`${what}: ${r.n}${r.d != null ? `, $${r.d}` : ""}${r.last ? ` (the latest ${r.last})` : ""}`); };
      const ask = async (what, table, sql) => { try { (await c.query(sql)).rows.forEach(r => add(r, what)); } catch (e) { skipped.push(`${what} (${table}): ${e.message}`); } };
      for (const [what, table, col, dollars] of COLS[kind]) {
        if (!real.has(`${table}.${col}`)) { skipped.push(`${what}: ${table}.${col} isn't in this database`); continue; }
        const sample = real.has(`${table}.is_sample`) ? " AND COALESCE(t.is_sample, false) = false" : "";
        const last = table === "gifts" ? ", to_char(MAX(t.created_at), 'YYYY-MM-DD') AS last" : "";
        await ask(what, table, `SELECT t.org_id, COUNT(*)::int AS n${dollars ? `, SUM(t.${dollars})::numeric(14,2) AS d` : ""}${last} FROM ${table} t JOIN (${GONE[kind]}) g ON g.org_id = t.org_id AND g.id = t.${col} WHERE true${sample} GROUP BY 1`);
      }
      for (const [what, table, expr] of INSIDE[kind])
        await ask(what, table, `SELECT t.org_id, COUNT(*)::int AS n FROM ${table} t WHERE EXISTS (SELECT 1 FROM (${GONE[kind]}) g WHERE g.org_id = t.org_id AND position('"' || g.id || '"' IN (${expr})::text) > 0) GROUP BY 1`);
      for (const [org, lines] of [...by].sort()) { console.log(`  ${org}`); lines.forEach(l => console.log(`    ${l}`)); }
      if (!by.size) console.log("  Nothing still names one.");
    }
    const [r] = (await c.query(`SELECT COUNT(*)::int AS n, COUNT(DISTINCT p.org_id)::int AS o FROM giving_pages p WHERE p.status = 'active' AND EXISTS (SELECT 1 FROM fin_funds f WHERE f.org_id = p.org_id AND f.retired_at IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM (${GONE.fund}) g WHERE g.id = f.id AND g.org_id = f.org_id) AND (p.fund_id = f.id OR position('"' || f.id || '"' IN (p.form_config->'designation')::text) > 0))`)).rows;
    console.log(`\nLIVE giving pages that send gifts to a fund that was retired, not merged: ${r.n}, in ${r.o} organizations`);
    if (skipped.length) { console.log("\nNOT COUNTED:"); skipped.forEach(s => console.log(`  ${s}`)); }
    console.log("\nNothing was changed. Moving a gift that is already saved is a question for Jonathan, not for this script.");
  } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
