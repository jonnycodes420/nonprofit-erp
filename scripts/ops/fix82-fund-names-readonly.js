#!/usr/bin/env node
// FIX-82 item 3 · WHAT CHANGES ON LIVE PAGES WHEN A DONOR STOPS SEEING INSIDE FUND NAMES. A DRY RUN.
//
// From FIX-82 a donor reads a fund's public name and nothing else (server/shared/publicFacts.js DONOR_FUND_NAME):
// a fund with no public name is no longer offered on a page, and a page that gives to one no longer names it.
// The brief: "Never change which funds a live page already offers without telling the org. List what would
// change as a dry run first." This lists, per org, each live page that offers or names such a fund today:
//
//   org page   the org's own donation page offers every fund in "Where your gift goes"
//   gives to   a live giving page that gives to one fund, and printed its inside name
//   choice     a live giving page's form lets the donor choose among funds
//   block      a live giving page's Funds block shows fund cards
//
// Fund names are printed (they are the org's own words for its books, not a person's data); no person is read.
// READ ONLY. The session is set read-only before the SELECTs; it never writes and it has no --apply.
//
//   DATABASE_URL=… node scripts/ops/fix82-fund-names-readonly.js
// Staging (the main checkout, linked to Railway):
//   railway run --environment staging --service web -- sh -c 'DATABASE_URL="$DATABASE_PUBLIC_URL" node scripts/ops/fix82-fund-names-readonly.js'
"use strict";
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");
const DB_URL = process.env.DATABASE_URL;
if (!DB_URL) { console.error("Set DATABASE_URL."); process.exit(1); }

const UNNAMED = `NULLIF(TRIM(f.public_name), '') IS NULL AND f.retired_at IS NULL`;
const SQL = [
  ["org page", `SELECT o.id AS org_id, o.name AS org, NULL AS page, STRING_AGG(f.name, ', ' ORDER BY f.name) AS funds
      FROM orgs o JOIN fin_funds f ON f.org_id = o.id AND ${UNNAMED}
     WHERE o.stripe_connected IS TRUE AND o.stripe_account_id IS NOT NULL AND COALESCE(o.stripe_charges_enabled, TRUE)
     GROUP BY o.id, o.name`],
  ["gives to", `SELECT gp.org_id, o.name AS org, gp.title AS page, f.name AS funds
      FROM giving_pages gp JOIN orgs o ON o.id = gp.org_id JOIN fin_funds f ON f.id = gp.fund_id AND f.org_id = gp.org_id AND ${UNNAMED}
     WHERE gp.status = 'active'`],
  ["choice", `SELECT gp.org_id, o.name AS org, gp.title AS page, STRING_AGG(f.name, ', ' ORDER BY f.name) AS funds
      FROM giving_pages gp JOIN orgs o ON o.id = gp.org_id
      JOIN fin_funds f ON f.org_id = gp.org_id AND ${UNNAMED}
       AND gp.form_config->'designation'->>'mode' = 'choice'
       AND (gp.form_config->'designation'->'fundIds') ? f.id
     WHERE gp.status = 'active' GROUP BY gp.org_id, o.name, gp.title`],
  ["block", `SELECT gp.org_id, o.name AS org, gp.title AS page, STRING_AGG(DISTINCT f.name, ', ') AS funds
      FROM giving_pages gp JOIN orgs o ON o.id = gp.org_id
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(gp.published) = 'array' THEN gp.published ELSE '[]'::jsonb END) w
      JOIN fin_funds f ON f.org_id = gp.org_id AND ${UNNAMED} AND w->>'type' = 'funds' AND (w->'fundIds') ? f.id
     WHERE gp.status = 'active' GROUP BY gp.org_id, o.name, gp.title`],
];

async function main() {
  const local = /localhost|127\.0\.0\.1/.test(DB_URL);
  const pool = new Pool({ connectionString: DB_URL, ssl: local ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    console.log(`Target DB: ${dbHost(DB_URL)}`);
    console.log("MODE: READ ONLY (no writes)\n");
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    const orgs = new Set();
    for (const [kind, sql] of SQL) {
      const rows = await c.query(sql).then(r => r.rows, e => [{ org_id: "(could not read)", org: "", page: null, funds: e.message }]);
      console.log(`${kind}: ${rows.length} ${rows.length === 1 ? "page" : "pages"}`);
      for (const r of rows) { orgs.add(r.org_id); console.log(`  ${r.org_id} ${r.org}${r.page ? ` · "${r.page}"` : ""} · stops offering or naming: ${r.funds}`); }
    }
    console.log(`\n${orgs.size} ${orgs.size === 1 ? "org" : "orgs"} would see a change. Nothing was changed.`);
    console.log("Each such org's page editor says, in one line under This page, which funds have no public name and that");
    console.log("donors aren't offered them until each has one (Finance › Funds).");
  } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
