#!/usr/bin/env node
// FIX-210 · GIFTS THAT CAME IN BY FILE AND COULD CARRY THE NEXT DAY, COUNTED BY ORG AND IMPORT.
//
// Until FIX-210 a time written in UTC in a file ("2027-01-01 00:30") was saved as the day written, not the organization's
// day. Steward keeps the day and not the time, so this can't say which gifts ARE wrong. It counts the ones that COULD be:
// the gifts of files whose gift ids are Stripe's or Benevity's (their files give UTC), and, of those, the ones on the first
// of a month and on January 1, the only days where being a day late changes the month or the tax year. For January 1 it
// prints the import and the row in its file, so a person can look at that row's time in the file. A file from Givebutter, Donorbox or
// any other list leaves no mark that says where it came from, so for the rest it counts only the January 1 gifts.
//
// READ ONLY. The session is read-only before the first SELECT; there is no --apply. No names of people, no emails.
//   DATABASE_URL=… node scripts/ops/fix210-file-gifts-readonly.js
"use strict";
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");
const { formatCents } = require("../../server/money/cents");
const DB_URL = process.env.DATABASE_URL;
if (!DB_URL) { console.error("Set DATABASE_URL."); process.exit(1); }
const SHOWN = 100;
async function main() {
  const pool = new Pool({ connectionString: DB_URL, ssl: /localhost|127\.0\.0\.1/.test(DB_URL) ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    console.log(`Target DB: ${dbHost(DB_URL)}\nMODE: READ ONLY (no writes)\n`);
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    const { rows } = await c.query(`SELECT i.org_id, o.timezone, i.id, i.committed_at::date::text AS on_day,
        COUNT(*)::int AS gifts,
        COUNT(*) FILTER (WHERE g.external_id LIKE 'stripe:%')::int AS stripe, COUNT(*) FILTER (WHERE g.external_id LIKE 'benevity:%')::int AS benevity,
        COUNT(*) FILTER (WHERE SUBSTR(g.date::text, 9, 2) = '01')::int AS firsts,
        COUNT(*) FILTER (WHERE SUBSTR(g.date::text, 6, 5) = '01-01')::int AS jan1,
        COALESCE(SUM(ROUND(g.amount * 100)) FILTER (WHERE SUBSTR(g.date::text, 6, 5) = '01-01'), 0)::bigint AS jan1_cents
      FROM imports i JOIN orgs o ON o.id = i.org_id JOIN gifts g ON g.org_id = i.org_id AND g.import_id = i.id
     WHERE i.reversed_at IS NULL AND g.giving_source_id IS NULL AND g.refund_of IS NULL AND g.amount > 0
     GROUP BY 1, 2, 3, 4 ORDER BY 1, 4`);
    const say = rows.filter(r => r.stripe || r.benevity || r.jan1), all = { utc: 0, jan1: 0, cents: 0 };
    for (const r of say) {
      const utc = r.stripe + r.benevity;
      all.utc += utc; all.jan1 += r.jan1; all.cents += Number(r.jan1_cents);
      console.log(`${r.org_id}  (${r.timezone || "America/New_York"})  import ${r.id} of ${r.on_day}: ${r.gifts} gifts${utc ? `, ${utc} from a file that gives UTC (${r.stripe ? "Stripe" : "Benevity"})` : ""}. On the first of a month: ${r.firsts}. On January 1: ${r.jan1}, ${formatCents(Number(r.jan1_cents))}`);
      if (!r.jan1) continue;
      const g = (await c.query(`SELECT g.external_id AS key, LEFT(g.date::text, 10) AS day, ROUND(g.amount * 100)::bigint AS cents, f.sheet, f.line,
          EXISTS (SELECT 1 FROM receipts x WHERE x.org_id = g.org_id AND x.gift_id = g.id AND x.voided_at IS NULL) AS own,
          EXISTS (SELECT 1 FROM receipts x WHERE x.org_id = g.org_id AND x.donor_id = g.donor_id AND x.type IN ('year_end','household_year_end') AND x.voided_at IS NULL
                   AND x.tax_year IN (LEFT(g.date::text, 4)::int, LEFT(g.date::text, 4)::int - 1)) AS ye
        FROM gifts g LEFT JOIN import_file_rows f ON f.org_id = g.org_id AND f.import_id = g.import_id AND f.gift_id = g.id
       WHERE g.org_id = $1 AND g.import_id = $2 AND g.giving_source_id IS NULL AND g.refund_of IS NULL AND g.amount > 0 AND SUBSTR(g.date::text, 6, 5) = '01-01' ORDER BY f.line, g.id LIMIT ${SHOWN}`, [r.org_id, r.id])).rows;
      for (const x of g) console.log(`    ${x.key || "no gift ID"}  ${formatCents(Number(x.cents))}  saved as ${x.day}${x.line ? `, row ${x.line} of the file` : ""}${x.own ? "  (has its own receipt)" : ""}${x.ye ? "  (its donor has a year-end statement for one of those years)" : ""}`);
      if (r.jan1 > g.length) console.log(`    and ${r.jan1 - g.length} more`);
    }
    if (!say.length) console.log("No such gifts.");
    console.log(`\nIn all: ${all.utc} gifts from files that give UTC; ${all.jan1} file gifts dated January 1, ${formatCents(all.cents)}. These COULD be a day late, not all of them are. Nothing was changed.`);
  } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
