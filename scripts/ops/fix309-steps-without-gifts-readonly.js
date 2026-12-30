#!/usr/bin/env node
// FIX-309 · THANK-YOU STEPS STILL OPEN FOR A GIFT THAT IS GONE. READ-ONLY.
//
// Before FIX-309 a gift refunded in full in Stripe, or lost to a dispute, left its "Send thank-you note" open. This counts, for
// each organization, the open thank-you steps, and the open thank-you tasks beside them, whose gift isn't on file any more. Some
// of those people have another gift that nobody has thanked them for: those steps still have a use, and are counted apart.
// Numbers, and the ids of organizations, steps, tasks and people: no names, no amounts. A gift a person deleted before its step
// was closed with it is counted too. One READ ONLY transaction, and there is no --apply.
//
// Usage: DATABASE_URL=… node scripts/ops/fix309-steps-without-gifts-readonly.js
"use strict";
const { Client } = require("pg");
const { THANKED } = require("../../shared/numbers/thanks");
// What a thank-you step and a thank-you task are, as server/thanks/thankPair.js has them (it opens the app's database; this doesn't).
const THANK_TYPES = ["thank", "thank_you_note"], THANK_LABEL = "^(call to ){0,1}(say |send ){0,1}(a ){0,1}(personal ){0,1}thank";
const THANK_TASK = t => `(${t}.thanks_gift_id IS NOT NULL OR (${t}.source_gift_id IS NOT NULL AND ${t}.created_by = 'system:workflow:instant_gift_thanks'))`;

const GONE = id => `NOT EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = x.org_id AND g.id = ${id})`;
const OTHER = `EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = x.org_id AND g.donor_id = x.donor_id AND g.amount > 0 AND g.refund_of IS NULL AND NOT ${THANKED("g")})`;
const SQL = `
  SELECT 'step' AS kind, x.org_id, x.id, x.donor_id, ${OTHER} AS another
    FROM threads x WHERE x.closed_at IS NULL AND x.opening_gift_id IS NOT NULL AND ${GONE("x.opening_gift_id")}
     AND (x.next_step_type = ANY($1::text[]) OR x.next_step_label ~* $2)
  UNION ALL
  SELECT 'task', x.org_id, x.id, x.donor_id, ${OTHER}
    FROM tasks x WHERE x.voided_at IS NULL AND COALESCE(x.done, 0) = 0 AND x.thread_id IS NULL AND ${THANK_TASK("x")}
     AND ${GONE("COALESCE(x.thanks_gift_id, x.source_gift_id)")}
  ORDER BY 2, 1, 3`;

(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL.");
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } });
  await c.connect();
  try {
    await c.query("BEGIN READ ONLY");
    await c.query("SET LOCAL statement_timeout = '30s'");
    const { rows } = await c.query(SQL, [THANK_TYPES, THANK_LABEL]);
    await c.query("ROLLBACK");
    const orgs = [...new Set(rows.map(r => r.org_id))], n = (list, kind) => list.filter(r => r.kind === kind).length;
    console.log(`Open thank-yous whose gift is gone: ${n(rows, "step")} next steps and ${n(rows, "task")} tasks, in ${orgs.length} ${orgs.length === 1 ? "organization" : "organizations"}.`);
    for (const id of orgs) {
      const mine = rows.filter(r => r.org_id === id);
      console.log(`${id}: ${n(mine, "step")} steps, ${n(mine, "task")} tasks. ${mine.filter(r => r.another).length} of them are for somebody with another gift not thanked yet.`);
      for (const r of mine) console.log(`  ${r.kind} ${r.id}  person ${r.donor_id}${r.another ? "  (another gift waits)" : ""}`);
    }
  } finally { await c.end(); }
})().catch(e => { console.error(e.message); process.exit(1); });
