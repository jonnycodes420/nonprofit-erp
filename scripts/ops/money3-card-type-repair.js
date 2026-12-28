#!/usr/bin/env node
// scripts/ops/money3-card-type-repair.js · MONEY-3 item 3, FIX-130 item 3. FOR JONATHAN; NOTHING RUNS AT DEPLOY.
//
// Fleet (W76): "Type 'Cash' but Method 'Card'", and a check read the same way. Every door now stores a gift's type by the
// way it was paid (server/money/giftTypeStored.js); this lists the gifts already stored as cash (or with no type) whose
// method says otherwise and, with --apply, types them by that same rule, read here and never written out again.
// Never touched: a gift with any other type, a gift on a pledge or paying an installment, a refund, a gift with a refund.
// The demo and org_creo are left out (scripts/ci/seed-demo.js writes the right types).
// Counts by org only: no names, no amounts. It changes NOTHING without --apply. --apply writes through
// scripts/lib/prodGuard's writerDbUrl (a remote database needs --i-know-this-is-prod).
//
//   DATABASE_URL=… node scripts/ops/money3-card-type-repair.js [--org <org id>]
//   DATABASE_URL=… node scripts/ops/money3-card-type-repair.js --apply [--org <org id>] [--i-know-this-is-prod]
"use strict";
const { Pool } = require("pg");
const { storedGiftType } = require("../../server/money/giftTypeStored");

const at = process.argv.indexOf("--org"), ONE = at > -1 ? process.argv[at + 1] : null;
if (at > -1 && (!ONE || ONE.startsWith("--"))) { console.error("--org needs an organization's id."); process.exit(2); }

// $1: one organization, or null for all.
const WHERE = `lower(trim(COALESCE(g.type, ''))) IN ('', 'cash') AND trim(COALESCE(g.payment_method, '')) <> ''
               AND g.org_id <> 'org_creo' AND COALESCE(o.org_kind, '') <> 'demo' AND ($1::text IS NULL OR g.org_id = $1)
               AND g.pledge_id IS NULL AND g.refund_of IS NULL AND g.amount >= 0
               AND NOT EXISTS (SELECT 1 FROM pledge_installments i WHERE i.org_id = g.org_id AND i.paid_gift_id = g.id)
               AND NOT EXISTS (SELECT 1 FROM gifts r WHERE r.org_id = g.org_id AND r.refund_of = g.id)`;

async function main() {
  const apply = process.argv.includes("--apply");
  const url = apply ? require("../lib/prodGuard").writerDbUrl() : process.env.DATABASE_URL;
  if (!url) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const pool = new Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false } });
  try {
    // each org's gifts by the method as it is spelled there; the rule says the type, in one place
    const found = (await pool.query(
      `SELECT g.org_id, g.payment_method AS method, COUNT(*)::int AS n FROM gifts g JOIN orgs o ON o.id = g.org_id WHERE ${WHERE} GROUP BY 1, 2`, [ONE])).rows
      .map(r => ({ ...r, type: storedGiftType("cash", r.method) })).filter(r => r.type !== "cash");
    const orgs = new Map();
    for (const r of found) { const o = orgs.get(r.org_id) || {}; o[r.type] = (o[r.type] || 0) + r.n; orgs.set(r.org_id, o); }
    const sum = o => Object.values(o).reduce((a, b) => a + b, 0);
    for (const [org, o] of [...orgs].sort((a, b) => sum(b[1]) - sum(a[1]) || (a[0] < b[0] ? -1 : 1))) {
      console.log(`gifts typed cash and paid another way · ${org}: ${sum(o)} (${Object.keys(o).sort().map(t => `${o[t]} ${t}`).join(", ")})`);
    }
    const total = found.reduce((n, r) => n + r.n, 0);
    if (!total) console.log("gifts typed cash and paid another way: none.");
    if (apply && total) {
      let done = 0;
      for (const type of [...new Set(found.map(r => r.type))].sort()) {
        const methods = [...new Set(found.filter(r => r.type === type).map(r => r.method))];
        const u = await pool.query(`UPDATE gifts g SET type = $2 FROM orgs o WHERE o.id = g.org_id AND ${WHERE} AND g.payment_method = ANY($3)`, [ONE, type, methods]);
        done += u.rowCount;
        console.log(`typed ${u.rowCount} gift(s) ${type}.`);
      }
      console.log(`${done} gift(s) in all.`);
    } else if (total) console.log(`${total} gift(s) would be typed by the way they were paid. Nothing changed (dry run; --apply to write).`);
  } finally { await pool.end(); }
}

main().catch(e => { console.error(e.message); process.exit(1); });
