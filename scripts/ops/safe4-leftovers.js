#!/usr/bin/env node
// SAFE-4 items 2 and 5 · ROWS LEFT BEHIND BEFORE SAFE-4.
//
// Two shapes the fleet found, written before SAFE-4 closed them:
//   · a membership still current (active or grace) whose paying gift was deleted (memberships.gift_id names
//     no gift): before SAFE-4 deleting that gift asked nothing and left the membership standing;
//   · a thank-you task still open on a gift refunded in full (net of its refunds it is $0): before SAFE-4 a
//     refund left the gift's thank-you task waiting.
// READ ONLY: one READ ONLY session, no --apply. Prints org ids, row ids and counts, never a name. It changes
// nothing. Each is a click for the person (Cancel membership on the profile; the task's own Remove), and a bulk
// repair is REPAIR-1's. Skips org_creo and org_b72demo.
//
// Usage:
//   node scripts/ops/safe4-leftovers.js                # every org
//   node scripts/ops/safe4-leftovers.js --org=<org_id>
"use strict";
const { Pool } = require("pg");

const SKIP_ORGS = ["org_creo", "org_b72demo"];
const arg = name => { const a = process.argv.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };

async function scan(client, orgId = null) {
  const memberships = (await client.query(
    `SELECT m.id, m.org_id FROM memberships m
      WHERE m.status IN ('active','grace') AND m.gift_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM gifts g WHERE g.id = m.gift_id AND g.org_id = m.org_id)
        AND NOT (m.org_id = ANY($1)) AND ($2::text IS NULL OR m.org_id = $2)
      ORDER BY m.org_id, m.id`, [SKIP_ORGS, orgId])).rows;
  const tasks = (await client.query(
    `SELECT t.id, t.org_id FROM tasks t
       JOIN gifts g ON g.org_id = t.org_id AND g.id = COALESCE(t.source_gift_id, t.thanks_gift_id)
      WHERE t.voided_at IS NULL AND COALESCE(t.done, 0) = 0 AND g.amount > 0
        AND g.amount + COALESCE((SELECT SUM(r.amount) FROM gifts r WHERE r.org_id = g.org_id AND r.refund_of = g.id), 0) <= 0
        AND NOT (t.org_id = ANY($1)) AND ($2::text IS NULL OR t.org_id = $2)
      ORDER BY t.org_id, t.id`, [SKIP_ORGS, orgId])).rows;
  return { memberships, tasks };
}

async function main() {
  if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } });
  const client = await pool.connect();
  try {
    await client.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");   // it writes nothing, and the session can't
    const { memberships, tasks } = await scan(client, arg("org"));
    const say = (rows, what) => {
      const byOrg = new Map();
      for (const r of rows) byOrg.set(r.org_id, [...(byOrg.get(r.org_id) || []), r.id]);
      for (const [org, ids] of byOrg) console.log(`${org}: ${ids.length} ${what}: ${ids.join(", ")}`);
      return byOrg.size;
    };
    const mo = say(memberships, "current membership(s) whose paying gift was deleted");
    const to = say(tasks, "open thank-you task(s) on a gift refunded in full");
    console.log(`dry run: ${memberships.length} membership(s) in ${mo} org(s), ${tasks.length} task(s) in ${to} org(s). Nothing was changed.`);
  } finally { client.release(); await pool.end(); }
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { scan };
