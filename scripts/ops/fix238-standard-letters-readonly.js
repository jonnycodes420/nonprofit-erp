#!/usr/bin/env node
// FIX-238 · WHO MAY HAVE PRINTED STEWARD'S LETTER WHERE THE BOX NAMED THEIR OWN. READ-ONLY.
//
// Before FIX-238, an organization with a letter of its own and none marked as the usual one saw its own letter in the
// box while Steward's standard letter printed. Nothing recorded which letter a download was, so this can't say that a
// letter was wrong. It lists the organizations it could have happened to, and how many downloads they made since their
// first letter was saved. Ids, counts and dates only: no names. One READ ONLY transaction, and there is no --apply.
//
// Usage: DATABASE_URL=… node scripts/ops/fix238-standard-letters-readonly.js
"use strict";
const { Client } = require("pg");

const SQL = `
  WITH t AS (
    SELECT org_id, COUNT(*)::int AS letters, MIN(created_at) AS first_made
      FROM ack_letter_templates WHERE org_id <> 'org_creo'
     GROUP BY org_id HAVING NOT bool_or(is_default)
  )
  SELECT t.org_id, t.letters, to_char(t.first_made, 'YYYY-MM-DD') AS first_made, COUNT(a.id)::int AS downloads,
         COALESCE(SUM(a.record_count), 0)::int AS letters_in_them, to_char(MAX(a.created_at), 'YYYY-MM-DD') AS last_download
    FROM t LEFT JOIN fin_audit_log a ON a.org_id = t.org_id AND a.created_at >= t.first_made AND a.action = 'downloaded'
     AND a.request_path IN ('/acknowledgments/letters/pdf', '/letters/giving/pdf', '/letters/giving/docx')
   GROUP BY 1, 2, 3 ORDER BY downloads DESC, 1`;

(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL.");
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } });
  await c.connect();
  try {
    await c.query("BEGIN READ ONLY");
    await c.query("SET LOCAL statement_timeout = '30s'");
    const { rows } = await c.query(SQL);
    await c.query("ROLLBACK");
    console.log(`${rows.length} ${rows.length === 1 ? "organization has its" : "organizations have their"} own letter and none marked as the usual one.`);
    if (rows.length) console.table(rows);
    console.log("A download can hold Steward's letter where they meant their own. If they changed the box first, it was the one they chose. Steward kept no record of which.");
    console.log("Not in the list: an organization that has since marked a letter as the usual one, or deleted its letters.");
  } finally { await c.end(); }
})().catch(e => { console.error(e.message); process.exit(1); });
