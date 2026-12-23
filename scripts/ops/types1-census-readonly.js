#!/usr/bin/env node
// TYPES-1 · ROWS STORED BEFORE TYPES-1 THAT BREAK ITS RULES, COUNTED BY ORG.
//
// TYPES-1 made the database refuse a gift whose date is text, a soft credit or a pledge stored as a gift, a
// refund with no gift, a pledge payment with no pledge, and a soft credit on a gift that is no money received
// (server/db/ddl/types1.js). The triggers check new writes only; rows already stored are never re-checked and
// nothing changed at deploy. This lists, per org, the rows that still carry the old state, and the past
// spreadsheet imports whose negative rows were set aside instead of netted against their gift (before IMPORT-13
// every negative row on a plain sheet was set aside, so that org holds more than its file did).
//
// READ ONLY. The session is set read-only before the SELECTs; it never writes, and it has no --apply: each
// row is a person's decision (re-import the file, or "Record a refund" on the gift), never the machine's.
//
//   DATABASE_URL=… node scripts/ops/types1-census-readonly.js
// Staging (the main checkout, linked to Railway):
//   railway run --environment staging --service web -- sh -c 'DATABASE_URL="$DATABASE_PUBLIC_URL" node scripts/ops/types1-census-readonly.js'
"use strict";
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");
const DB_URL = process.env.DATABASE_URL;
if (!DB_URL) { console.error("Set DATABASE_URL."); process.exit(1); }

const CREDIT = "('soft credit','soft-credit','soft_credit','matching gift credit','matched gift credit','hard credit reversal')";
const SQL = [
  ["A gift's date that is not a calendar day", `SELECT org_id, COUNT(*)::int AS n FROM gifts WHERE date IS NOT NULL AND date !~ '^\\d{4}-\\d{2}-\\d{2}$' GROUP BY org_id ORDER BY org_id`],
  ["A soft or matching credit stored as a gift row", `SELECT org_id, COUNT(*)::int AS n, COALESCE(SUM(amount),0)::numeric AS dollars FROM gifts WHERE LOWER(TRIM(COALESCE(type,''))) IN ${CREDIT} GROUP BY org_id ORDER BY org_id`],
  ["A pledge stored as a gift row", `SELECT org_id, COUNT(*)::int AS n, COALESCE(SUM(amount),0)::numeric AS dollars FROM gifts WHERE LOWER(TRIM(COALESCE(type,''))) IN ('pledge','pledged') GROUP BY org_id ORDER BY org_id`],
  ["A negative gift with no gift it refunds", `SELECT org_id, COUNT(*)::int AS n, COALESCE(SUM(amount),0)::numeric AS dollars FROM gifts WHERE amount < 0 AND refund_of IS NULL GROUP BY org_id ORDER BY org_id`],
  ["A refund pointing at no gift received in its org", `SELECT g.org_id, COUNT(*)::int AS n FROM gifts g LEFT JOIN gifts o ON o.id = g.refund_of AND o.org_id IS NOT DISTINCT FROM g.org_id
      WHERE g.refund_of IS NOT NULL AND (o.id IS NULL OR o.amount <= 0 OR o.refund_of IS NOT NULL OR g.amount >= 0) GROUP BY g.org_id ORDER BY g.org_id`],
  ["A pledge payment with no pledge", `SELECT org_id, COUNT(*)::int AS n FROM gifts WHERE LOWER(TRIM(COALESCE(type,''))) IN ('pledge payment','pledge installment') AND pledge_id IS NULL GROUP BY org_id ORDER BY org_id`],
  ["A soft credit on a gift that is no money received", `SELECT sc.org_id, COUNT(*)::int AS n FROM gift_soft_credits sc LEFT JOIN gifts g ON g.id = sc.gift_id
      WHERE g.id IS NULL OR g.amount <= 0 OR g.refund_of IS NOT NULL GROUP BY sc.org_id ORDER BY sc.org_id`],
  ["A live spreadsheet import whose negative rows were set aside, not netted", `SELECT i.org_id, COUNT(DISTINCT i.id)::int AS imports, COUNT(*)::int AS rows, -COALESCE(SUM((a->>'cents')::numeric),0)/100 AS dollars
      FROM imports i CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(i.summary_json::jsonb->'aside') = 'array' THEN i.summary_json::jsonb->'aside' ELSE '[]'::jsonb END) a
     WHERE i.shape = 'sheet' AND i.reversed_at IS NULL AND (a->>'reason') ~* '^a refund or reversal' GROUP BY i.org_id ORDER BY i.org_id`],
];

async function main() {
  const local = /localhost|127\.0\.0\.1/.test(DB_URL);
  const pool = new Pool({ connectionString: DB_URL, ssl: local ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    console.log(`Target DB: ${dbHost(DB_URL)}`);
    console.log("MODE: READ ONLY (no writes)\n");
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    let k = 0;
    for (const [label, sql] of SQL) {
      const rows = await c.query(sql).then(r => r.rows, e => [{ org_id: "(could not read)", n: e.message }]);
      console.log(`${++k}. ${label}:`);
      for (const r of rows) console.log(`  ${r.org_id}  ${Object.entries(r).filter(([x]) => x !== "org_id").map(([x, v]) => `${x} ${v}`).join(", ")}`);
      if (!rows.length) console.log("  none");
    }
    console.log("\nNothing was changed. A row listed here keeps its old state until a person acts: an import set aside as above is");
    console.log("undone and imported again (its refunds now net against their gifts), and a refund is recorded on its gift.");
  } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
