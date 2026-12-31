#!/usr/bin/env node
// FIX-212 · GIFTS WHOSE AMOUNT OR DAY DIFFERS FROM THEIR LINE IN THE BOOKS, BY ORG.
//
// Until FIX-212, "Update to the file's amount" and a few other ways of changing a saved gift left its line in the books as it was.
// This lists what is left of that: ids, days and dollars. A fund's or a campaign's name is not compared.
//
// READ ONLY. The session is read-only before the first SELECT; there is no --apply. No names of people, no emails.
//   DATABASE_URL=… node scripts/ops/fix212-gift-and-books-readonly.js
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
    const { rows } = await c.query(`SELECT g.org_id, g.id, t.id AS line, ROUND(g.amount * 100)::bigint AS cents, ROUND(t.amount * 100)::bigint AS line_cents,
        LEFT(g.date::text, 10) AS day, LEFT(t.date, 10) AS line_day
      FROM fin_transactions t JOIN gifts g ON g.id = t.gift_id AND g.org_id = t.org_id
     WHERE g.amount <> t.amount OR (g.date IS NOT NULL AND LEFT(g.date::text, 10) <> LEFT(t.date, 10))
     ORDER BY g.org_id, g.id`);
    const byOrg = new Map();
    for (const r of rows) { if (!byOrg.has(r.org_id)) byOrg.set(r.org_id, []); byOrg.get(r.org_id).push(r); }
    for (const [org, all] of byOrg) {
      const amounts = all.filter(r => r.cents !== r.line_cents), days = all.filter(r => r.day !== r.line_day);
      const off = amounts.reduce((n, r) => n + Number(r.cents) - Number(r.line_cents), 0);
      console.log(`${org}: ${amounts.length} with another amount (the gifts say ${formatCents(Math.abs(off))} ${off < 0 ? "less" : "more"} than the books), ${days.length} with another day`);
      for (const r of all.slice(0, SHOWN)) console.log(`    gift ${r.id}  ${formatCents(Number(r.cents))} on ${r.day}   books ${r.line}  ${formatCents(Number(r.line_cents))} on ${r.line_day}`);
      if (all.length > SHOWN) console.log(`    and ${all.length - SHOWN} more`);
    }
    console.log(rows.length ? `\nIn all: ${rows.length} gifts in ${byOrg.size} organizations. Nothing was changed.` : "Every gift and its line in the books agree. Nothing was changed.");
  } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
