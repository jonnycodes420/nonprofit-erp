#!/usr/bin/env node
// ATLAS-15 item 2 — "the gift's own note says 'Ottoline Fenwhistle gave $6,345.50 today' but the gift was recorded at
// exactly $6,345.00" (fleet, 3 Dec).
//
// With AI on, an Atlas gift card took its amount from the model's words, which could drop the cents. This build
// reads the amount from her own words and asks her to confirm it. Gifts recorded before it may be short by the cents.
// This LISTS every gift recorded from an Atlas suggestion (idempotency key voice:<memo>:<card>, memo source atlas*)
// whose memo words hold an amount with the same dollars and different cents. No names: ids and amounts only.
// It never writes. Correcting a gift is a person's edit on the gift (the Edit gift form), one at a time.
//
// READ ONLY. Usage:
//   DATABASE_URL=… node scripts/ops/atlas15-dropped-cents.js [--org=org_x]
"use strict";

const orgArg = (process.argv.find(a => a.startsWith("--org=")) || "").split("=")[1] || null;

async function main() {
  const { query } = require("../../db");
  const GC = require("../../server/atlas/giftConfirm");
  const rows = await query(`SELECT g.org_id, g.id, g.amount, LEFT(g.date::text, 10) AS date, m.text
      FROM gifts g JOIN voice_memos m ON m.org_id = g.org_id AND g.idempotency_key LIKE 'voice:' || m.id || ':%'
     WHERE g.idempotency_key LIKE 'voice:%' AND m.source LIKE 'atlas%' ${orgArg ? "AND g.org_id = ?" : ""}
     ORDER BY g.org_id, g.date`, orgArg ? [orgArg] : []).catch(e => { console.error(e.message); return []; });
  const short = [];
  for (const r of rows) {
    const cents = Math.round(Number(r.amount) * 100);
    const said = GC.amountsIn(r.text).find(c => Math.floor(c / 100) === Math.floor(cents / 100) && c !== cents);
    if (said) short.push({ ...r, cents, said });
  }
  console.log(`Gifts from an Atlas suggestion: ${rows.length}. Recorded without the cents she said: ${short.length}.`);
  for (const s of short) console.log(`  ${s.org_id}  ${s.id}  recorded $${(s.cents / 100).toFixed(2)}, said $${(s.said / 100).toFixed(2)}  ${s.date}`);
  process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
