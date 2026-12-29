#!/usr/bin/env node
// FIX-156 item 4 · WHAT THE TAX LETTER RULE CHANGES, BEFORE IT SHIPS.
//
// Until FIX-156, "Mark these as sent" with the thank-you box left off wrote what an old thank-you's mark says, so the gift read Thanked.
// shared/numbers/thanks.js now tells them apart by two days. This lists, per organization, the gifts read as thanked by a mark alone:
//   · back to waiting: only a tax letter was marked sent. They return to the thank-you list, with their dollars;
//   · kept: a thank-you from before thank-yous had a date. They still read Thanked;
//   · can't be told: a letter marked on a gift added before October 2026. They still read Thanked, on a day nobody knows.
//     Their ids are printed; a person who knows better presses Mark not thanked.
//
// READ ONLY. It changes nothing, and has no --apply: nothing needs repair. It runs before the ship too, while gifts has no
// tax_letter_at column yet. No donor names.
//
//   DATABASE_URL=… node scripts/ops/fix156-letter-marks.js [--org <org id>] [--i-know-this-is-prod]
"use strict";

const argv = process.argv.slice(2);
const val = k => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
const ORG = val("--org");
if (!process.env.DATABASE_URL) { console.error("\nREFUSED: set DATABASE_URL first.\n"); process.exit(2); }
process.env.DATABASE_URL = require("../lib/prodGuard").writerDbUrl();   // a remote database needs --i-know-this-is-prod

const T = require("../../shared/numbers/thanks");
// The live rows, in one read. `hasColumn` false: production before the ship.
const countSql = hasColumn => `${hasColumn ? "" : "WITH gifts AS (SELECT p.*, NULL::timestamptz AS tax_letter_at FROM public.gifts p)"}
  SELECT org_id, COUNT(*) FILTER (WHERE waits)::int AS back, COALESCE(SUM(amount) FILTER (WHERE waits), 0)::numeric AS dollars,
         COUNT(*) FILTER (WHERE thanked AND NOT cant_tell)::int AS kept, COUNT(*) FILTER (WHERE cant_tell)::int AS cant,
         ARRAY_AGG(id ORDER BY id) FILTER (WHERE cant_tell) AS cant_ids
    FROM (SELECT g.org_id, g.id, g.amount, ${T.AWAITING("g")} AND ${T.OLD_TAX_LETTER("g")} AND NOT ${T.HAS_RECEIPT("g")} AS waits, ${T.THANKED("g")} AS thanked, ${T.CANT_TELL("g")} AS cant_tell
            FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id AND d.deleted_at IS NULL
           WHERE g.thanked_at IS NULL AND g.acknowledgement_sent AND g.amount > 0 AND ($1::text IS NULL OR g.org_id = $1)) x
   GROUP BY org_id ORDER BY org_id`;

async function main() {
  const { query } = require("../../db");
  const hasColumn = (await query("SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='gifts' AND column_name='tax_letter_at'")).length > 0;
  const rows = (await query(countSql(hasColumn), [ORG || null])).filter(r => r.back || r.kept || r.cant), sum = k => rows.reduce((a, r) => a + Number(r[k]), 0);
  const money = n => "$" + Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  console.log(`Back to waiting for a thank-you: ${sum("back")} (${money(sum("dollars"))}). Old thank-yous kept: ${sum("kept")}. Can't be told, still Thanked: ${sum("cant")}.`);
  console.log(`  ${"org".padEnd(28)} ${"back".padStart(6)} ${"dollars".padStart(14)} ${"kept".padStart(8)} ${"can't tell".padStart(11)}`);
  for (const r of rows) console.log(`  ${r.org_id.slice(0, 28).padEnd(28)} ${String(r.back).padStart(6)} ${money(r.dollars).padStart(14)} ${String(r.kept).padStart(8)} ${String(r.cant).padStart(11)}`);
  for (const r of rows) if (r.cant) console.log(`\n${r.org_id}, can't be told: ${r.cant_ids.join(", ")}`);
  console.log("\nRead only: nothing was written.");
}

if (require.main === module) main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
module.exports = { countSql };
