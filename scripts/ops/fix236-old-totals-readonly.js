#!/usr/bin/env node
// FIX-236 · OLD TOTALS COUNTED TWICE OR LOST, AND FUNDS WITH NO NAME FOR DONORS, READ ONLY.
//
// Four counts, for each organization id, in one read-only transaction. No names, no amounts. `--ids` adds record ids.
//   1. people whose profile showed too high a Lifetime before FIX-236 (right as soon as it ships; the stored gift count of
//      these can be low until their next gift, edit or recompute)
//   2. merges to look at by hand: the kept person's STORED Lifetime may be wrong, and nothing puts that right by itself
//   3. funds with gifts and no name for donors: a letter that names the fund isn't printed for their gifts until they have one
//   4. an organization's own letters that name the fund, or list each gift with it
//        DATABASE_URL=... node scripts/ops/fix236-old-totals-readonly.js [--ids]
"use strict";
const { Client } = require("pg");
const ids = process.argv.includes("--ids");
(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } });
  await c.connect();
  await c.query("BEGIN TRANSACTION READ ONLY");
  const show = async (title, sql) => {
    const { rows } = await c.query(sql), per = {};
    console.log(`\n${title}: ${rows.length}`);
    for (const r of rows) (per[r.org_id] = per[r.org_id] || []).push(r.id);
    for (const [o, l] of Object.entries(per)) console.log(`  ${o}: ${l.length}${ids ? ` · ${l.join(", ")}` : ""}`);
  };
  await show("People whose profile Lifetime was too high (a gift with no date, from the import that stated their old total)",
    `SELECT d.org_id, d.id FROM donors d
      WHERE d.deleted_at IS NULL AND d.erased_at IS NULL AND d.imported_total IS NOT NULL AND d.imported_through IS NOT NULL AND d.imported_import_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = d.org_id AND g.donor_id = d.id AND g.date IS NULL AND g.import_id = d.imported_import_id)
      ORDER BY 1, 2`);
  await show("Merges to look at by hand: a gift with no date from the kept person's own old import (the stored Lifetime may be short)",
    `SELECT m.org_id, m.id FROM donor_merges m
      WHERE m.undone_at IS NULL AND m.kept_before->>'imported_total' IS NOT NULL
        AND EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = m.org_id AND g.donor_id = m.kept_id AND g.date IS NULL AND g.import_id = m.kept_before->>'imported_import_id')
      ORDER BY 1, 2`);
  await show("Merges to look at by hand: \"one gift\" was answered and one of the two had an old total (the stored Lifetime may be high or short)",
    `SELECT m.org_id, m.id FROM donor_merges m
      WHERE m.undone_at IS NULL AND COALESCE(m.kept_before->>'imported_total', m.merged_before->>'imported_total') IS NOT NULL
        AND jsonb_array_length(COALESCE(NULLIF(m.gift_undo->'removed', 'null'::jsonb), '[]'::jsonb)) > 0
      ORDER BY 1, 2`);
  await show("Funds with gifts and no name for donors (Finance, Funds, Name donors see)",
    `SELECT f.org_id, f.id FROM fin_funds f
      WHERE NULLIF(TRIM(f.public_name), '') IS NULL AND EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = f.org_id AND g.fund_id = f.id)
      ORDER BY 1, 2`);
  await show("Letters that name a gift's fund ({{fund}} or {{gift_list}})",
    `SELECT t.org_id, t.id FROM ack_letter_templates t WHERE t.body ~ '\\{\\{\\s*(fund|gift_list)\\s*\\}\\}' ORDER BY 1, 2`);
  await c.query("ROLLBACK");
  await c.end();
})().catch(e => { console.error(e.message); process.exit(1); });
