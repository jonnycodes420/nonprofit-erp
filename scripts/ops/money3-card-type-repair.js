#!/usr/bin/env node
// scripts/ops/money3-card-type-repair.js · MONEY-3 item 3. FOR JONATHAN; NOTHING RUNS AT DEPLOY.
//
// Fleet (W76): "Type 'Cash' but Method 'Card'". recordGift now stores a card gift as type "card"
// (server/money/giftTypeStored.js); this lists the gifts already stored as cash with a card method and, with --apply,
// types them "card" by the same rule. Only the default word changes: a type someone chose is never touched.
// Staging on 9 Dec: 8 in org_stagewalk, 29 in org_stagefixtures (the demo's 3,235 change when the demo is re-seeded,
// since scripts/ci/seed-demo.js now writes "card"; the demo is left out here, as is org_creo).
// Counts by org only: no names, no amounts.
// It changes NOTHING without --apply. --apply writes through scripts/lib/prodGuard's writerDbUrl (a remote database
// needs --i-know-this-is-prod).
//
//   DATABASE_URL=… node scripts/ops/money3-card-type-repair.js
//   DATABASE_URL=… node scripts/ops/money3-card-type-repair.js --apply [--i-know-this-is-prod]
"use strict";
const { Pool } = require("pg");
const { CARD_METHOD } = require("../../server/money/giftTypeStored");

// The same rule as storedGiftType, in SQL: stored "cash" (or nothing), paid by a card word.
const CARD_RE = CARD_METHOD.source;   // a plain alternation: the same pattern in Postgres (~*, case ignored)
const WHERE = `lower(trim(COALESCE(NULLIF(g.type, ''), 'cash'))) = 'cash' AND trim(COALESCE(g.payment_method, '')) ~* $1
               AND g.org_id <> 'org_creo' AND COALESCE(o.org_kind, '') <> 'demo'`;

async function main() {
  const apply = process.argv.includes("--apply");
  const url = apply ? require("../lib/prodGuard").writerDbUrl() : process.env.DATABASE_URL;
  if (!url) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const pool = new Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false } });
  try {
    const rows = (await pool.query(
      `SELECT g.org_id, COUNT(*)::int AS n FROM gifts g JOIN orgs o ON o.id = g.org_id WHERE ${WHERE} GROUP BY g.org_id ORDER BY n DESC, g.org_id`,
      [CARD_RE])).rows;
    for (const r of rows) console.log(`card gifts typed cash · ${r.org_id}: ${r.n}`);
    const total = rows.reduce((n, r) => n + r.n, 0);
    if (!total) console.log("card gifts typed cash: none.");
    if (apply && total) {
      const u = await pool.query(`UPDATE gifts g SET type = 'card' FROM orgs o WHERE o.id = g.org_id AND ${WHERE}`, [CARD_RE]);
      console.log(`typed ${u.rowCount} gift(s) card.`);
    } else if (total) console.log(`${total} gift(s) would be typed card. Nothing changed (dry run; --apply to write).`);
  } finally { await pool.end(); }
}

main().catch(e => { console.error(e.message); process.exit(1); });
