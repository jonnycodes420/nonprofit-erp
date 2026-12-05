#!/usr/bin/env node
// ATLAS-17 item 2 — "Atlas's organization filter matches only 2 records ... and excludes Fenwick and Wrenfield
// Boatworks entirely" (fleet, 4 to 5 Dec).
//
// Add Person never stores a kind, so an organization added by hand ("Fenwick Holdings, Inc.") has kind NULL; only
// rows imported with a kind column carried 'organisation'. The one organization rule (shared/numbers/isOrganization.js)
// now reads a stated kind in either spelling, or, with no kind stated, a name that reads as an organization. No row
// needs a write for that: the rule reads the name. This LISTS, per org, the records with no kind that the rule now
// counts as organizations, so a person can check them (ids only, no names). It never writes: setting a kind is a
// person's edit on the record.
//
// READ ONLY (a dry run by design). Usage:
//   DATABASE_URL=… node scripts/ops/atlas17-org-kind.js [--org=org_x]
"use strict";

const orgArg = (process.argv.find(a => a.startsWith("--org=")) || "").split("=")[1] || null;

async function main() {
  const { query } = require("../../db");
  const { IS_ORGANIZATION } = require("../../shared/numbers/isOrganization");
  const rows = await query(`SELECT d.org_id, COUNT(*) FILTER (WHERE NULLIF(TRIM(d.kind), '') IS NULL AND ${IS_ORGANIZATION("d")})::int AS by_name,
            COUNT(*) FILTER (WHERE NULLIF(TRIM(d.kind), '') IS NOT NULL AND ${IS_ORGANIZATION("d")})::int AS by_kind,
            (ARRAY_AGG(d.id ORDER BY d.created_at) FILTER (WHERE NULLIF(TRIM(d.kind), '') IS NULL AND ${IS_ORGANIZATION("d")}))[1:10] AS ids
       FROM donors d WHERE d.deleted_at IS NULL ${orgArg ? "AND d.org_id = ?" : ""}
      GROUP BY d.org_id HAVING COUNT(*) FILTER (WHERE ${IS_ORGANIZATION("d")}) > 0 ORDER BY d.org_id`, orgArg ? [orgArg] : []);
  let total = 0;
  for (const r of rows) {
    total += r.by_name;
    console.log(`${r.org_id}: ${r.by_kind} organization(s) by their stated kind, ${r.by_name} with no kind counted by name${r.ids && r.ids.length ? ` (first: ${r.ids.join(", ")})` : ""}`);
  }
  console.log(`\n${total} record(s) with no kind now count as organizations by name. Nothing was written.`);
  process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
