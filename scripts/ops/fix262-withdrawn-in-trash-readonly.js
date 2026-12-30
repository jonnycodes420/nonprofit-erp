#!/usr/bin/env node
// FIX-262 · YEAR-END STATEMENTS A RUN WITHDREW WHILE THE PERSON WAS IN THE TRASH. READ-ONLY.
//
// Before FIX-262 a run for everyone withdrew them without saying so, though they were right. This counts them: how many, how
// many had gone out, and in how many organizations. Counts only: no names, no ids. It can't see somebody who has since come
// back (the day they were moved to the Trash is cleared then). One READ ONLY transaction, and there is no --apply.
//
// Usage: DATABASE_URL=… node scripts/ops/fix262-withdrawn-in-trash-readonly.js
"use strict";
const { Client } = require("pg");

const SQL = `
  SELECT COUNT(*)::int AS withdrawn, COUNT(*) FILTER (WHERE r.sent_at IS NOT NULL OR r.mailed_at IS NOT NULL)::int AS gone_out, COUNT(DISTINCT r.org_id)::int AS organizations
    FROM receipts r JOIN donors d ON d.id = r.donor_id AND d.org_id = r.org_id
   WHERE r.type IN ('year_end','household_year_end') AND r.void_reason LIKE 'Withdrawn by the % year-end run:%'
     AND d.deleted_at IS NOT NULL AND d.erased_at IS NULL AND d.deleted_at < r.voided_at`;

(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL.");
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } });
  await c.connect();
  try {
    await c.query("BEGIN READ ONLY");
    await c.query("SET LOCAL statement_timeout = '30s'");
    const { rows: [r] } = await c.query(SQL);
    await c.query("ROLLBACK");
    console.log(`Statements withdrawn while the person was in the Trash: ${r.withdrawn}, in ${r.organizations} ${r.organizations === 1 ? "organization" : "organizations"}. Already emailed or mailed: ${r.gone_out}.`);
    console.log("Not counted: people who have since come back out of the Trash.");
  } finally { await c.end(); }
})().catch(e => { console.error(e.message); process.exit(1); });
