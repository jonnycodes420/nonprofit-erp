#!/usr/bin/env node
// FIX-163 · IMPORTS THAT HOLD MORE GIFTS THAN THEIR FILE BROUGHT IN, AND "TWO GIFTS" ANSWERED BEFORE THE FIX.
//
// Until FIX-163 a deploy or a crash while an import's recent gifts were still being saved could write some of them twice. For
// each import this compares what its receipt says it brought in with the gifts that carry the import now, the deleted ones
// that can still be put back included. "Two gifts" answers add a gift of their own, so they are allowed for:
//   more than the file   more gifts even if every "Two gifts" answer added one
//   maybe                more only if some of those answers, or of the rows still a question, were in the receipt's count
// A gift erased for good isn't seen, so an import can hold a doubled gift and not be listed. Lost credits can't be counted: the
// rows that named them are gone.
//
// READ ONLY: the session is read-only before the first SELECT, and there is no --apply. It prints ids and counts. No names,
// amounts or file names.
//
//   DATABASE_URL=… node scripts/ops/fix163-doubled-import-gifts-readonly.js
"use strict";
const { Pool } = require("pg");
if (!process.env.DATABASE_URL) { console.error("Set DATABASE_URL."); process.exit(1); }
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, ssl: /localhost|127\.0\.0\.1|\.internal/.test(process.env.DATABASE_URL) ? false : { rejectUnauthorized: false } });
(async () => {
  const db = await pool.connect(), q = async s => (await db.query(s)).rows;
  await db.query("SET default_transaction_read_only = on"); await db.query("SET statement_timeout = '60s'");
  const rows = await q(`
    WITH live AS (SELECT org_id, import_id, COUNT(*)::int AS n FROM gifts WHERE import_id IS NOT NULL GROUP BY 1, 2),
      binned AS (SELECT org_id, row_data->>'import_id' AS import_id, COUNT(*)::int AS n FROM deleted_records
                  WHERE table_name = 'gifts' AND restored_at IS NULL AND row_data->>'import_id' IS NOT NULL GROUP BY 1, 2),
      asked AS (SELECT org_id, import_id, COUNT(*) FILTER (WHERE status = 'kept_both')::int AS two, COUNT(*) FILTER (WHERE status <> 'kept_both')::int AS other
                  FROM gift_duplicate_questions WHERE import_id IS NOT NULL GROUP BY 1, 2)
    SELECT i.org_id, i.id, COALESCE(i.gifts_created, 0) AS file, COALESCE(l.n, 0) + COALESCE(b.n, 0) AS held, COALESCE(a.two, 0) AS two, COALESCE(a.other, 0) AS other
      FROM imports i LEFT JOIN live l ON l.org_id = i.org_id AND l.import_id = i.id LEFT JOIN binned b ON b.org_id = i.org_id AND b.import_id = i.id
      LEFT JOIN asked a ON a.org_id = i.org_id AND a.import_id = i.id
     WHERE i.reversed_at IS NULL ORDER BY i.org_id, i.committed_at, i.id`);
  const sure = rows.filter(r => r.held - r.two > r.file), maybe = rows.filter(r => !sure.includes(r) && r.held + r.other > r.file && r.two + r.other > 0);
  console.log(`Imports read: ${rows.length}, organizations: ${new Set(rows.map(r => r.org_id)).size}`);
  const line = (r, extra) => console.log(`  ${r.org_id} ${r.id}: the file brought ${r.file}, Steward holds ${r.held} · "Two gifts" answers ${r.two} · other questions ${r.other} · extra ${extra}`);
  console.log(`More than the file: ${sure.length}`); for (const r of sure) line(r, r.held - r.two - r.file);
  console.log(`Maybe: ${maybe.length}`); for (const r of maybe) line(r, `up to ${r.held + r.other - r.file}`);
  // An answer given since the fix leaves its key on the gift; the spreadsheet reader's rows always had one of their own.
  const old = await q(`SELECT q.org_id, q.import_id, COUNT(*)::int AS n FROM gift_duplicate_questions q
     WHERE q.status = 'kept_both' AND q.door = 'file' AND NOT EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = q.org_id AND g.idempotency_key = 'same-gift:' || q.id)
     GROUP BY 1, 2 ORDER BY 1, 2`);
  console.log(`"Two gifts" answers on rows from a file, given before the fix or by the spreadsheet reader: ${old.reduce((n, r) => n + r.n, 0)}`);
  for (const r of old) console.log(`  ${r.org_id} ${r.import_id || "no import"}: ${r.n}`);
  db.release(); await pool.end();
})().catch(e => { console.error("Could not count:", e.message); process.exit(1); });
