#!/usr/bin/env node
// FIX-269 · OPEN PLEDGES A GIFT FROM A FILE LOOKS TO HAVE PAID, AND PLEDGES A GIFT GIVEN BEFORE THEM PAID, BY ORG.
//
// Until FIX-269 a one-sheet file's gift paid no pledge it didn't name, and a workbook's recent gift could pay a pledge made after it.
// The first list goes by the rule the import uses now (server/pledges/openPledges.js choose), over gifts already saved.
//
// READ ONLY. The session is read-only before the first SELECT; there is no --apply. No names of people, no emails.
//   DATABASE_URL=… node scripts/ops/fix269-unpaid-pledges-readonly.js
"use strict";
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");
const { formatCents } = require("../../server/money/cents");
const { choose, openParts } = require("../../server/pledges/openPledges");
const DB_URL = process.env.DATABASE_URL;
if (!DB_URL) { console.error("Set DATABASE_URL."); process.exit(1); }
const SHOWN = 100;
async function main() {
  const pool = new Pool({ connectionString: DB_URL, ssl: /localhost|127\.0\.0\.1/.test(DB_URL) ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  const query = async (sql, args = []) => { let n = 0; return (await c.query(sql.replace(/\?/g, () => `$${++n}`), args)).rows; };
  try {
    console.log(`Target DB: ${dbHost(DB_URL)}\nMODE: READ ONLY (no writes)\n`);
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    const orgs = await query("SELECT p.org_id, to_char(NOW() AT TIME ZONE COALESCE(NULLIF(o.timezone, ''), 'America/New_York'), 'YYYY-MM-DD') AS today, ARRAY_AGG(DISTINCT p.donor_id) AS donors FROM pledges p JOIN orgs o ON o.id = p.org_id WHERE p.status = 'open' GROUP BY 1, 2 ORDER BY 1");
    let owed = 0, early = 0;
    for (const o of orgs) {
      const gifts = await query(`SELECT id AS key, donor_id AS "donorId", ROUND(amount * 100)::int AS cents, LEFT(date::text, 10) AS date FROM gifts
        WHERE org_id = ? AND donor_id = ANY(?::text[]) AND import_id IS NOT NULL AND pledge_id IS NULL AND amount > 0 AND refund_of IS NULL AND LOWER(COALESCE(type, '')) NOT LIKE '%credit%'`, [o.org_id, o.donors]);
      const { pays } = choose(gifts, await openParts(query, o.org_id, o.donors), { today: o.today });
      if (!pays.size) continue;
      const byKey = new Map(gifts.map(g => [g.key, g])); owed += pays.size;
      console.log(`${o.org_id}: ${pays.size} imported gifts look like the payment of an open pledge`);
      for (const [k, p] of [...pays].slice(0, SHOWN)) console.log(`    pledge ${p.pledge_id}  ${formatCents(Number(p.cents))} due ${p.due || "no day"}   gift ${k} on ${byKey.get(k).date}`);
      if (pays.size > SHOWN) console.log(`    and ${pays.size - SHOWN} more`);
    }
    const before = await query(`SELECT p.org_id, p.id, g.id AS gift, ROUND(g.amount * 100)::int AS cents, LEFT(g.date::text, 10) AS day, f.since FROM gifts g JOIN pledges p ON p.id = g.pledge_id AND p.org_id = g.org_id JOIN orgs o ON o.id = p.org_id
        CROSS JOIN LATERAL (SELECT LEAST(to_char(p.created_at AT TIME ZONE COALESCE(NULLIF(o.timezone, ''), 'America/New_York'), 'YYYY-MM-DD'), (SELECT MIN(LEFT(i.due_date::text, 10)) FROM pledge_installments i WHERE i.pledge_id = p.id)) AS since) f
      WHERE g.import_id IS NOT NULL AND p.import_id IS NULL AND g.amount > 0 AND LEFT(g.date::text, 10) < f.since ORDER BY p.org_id, p.id`);
    early = before.length;
    for (const r of before.slice(0, SHOWN)) console.log(`${r.org_id}: pledge ${r.id} (from ${r.since}) was paid by gift ${r.gift}, ${formatCents(r.cents)} on ${r.day}, given before it`);
    if (early > SHOWN) console.log(`    and ${early - SHOWN} more`);
    console.log(`\nIn all: ${owed} open pledge parts that look paid, ${early} paid by a gift from before the pledge. Nothing was changed.`);
  } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
