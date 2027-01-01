#!/usr/bin/env node
// FIX-282 · READ ONLY. Gifts that waited (dated ahead, or an amount to confirm), were let go, and never got a thank-you draft: most
// often because their person was merged into another record first. By id, no names, no amounts, no writes. on_another_record_now false
// can be a merge since undone, or a kind of gift that never gets a draft: a person looks.
// node scripts/ops/fix282-missed-thanks-readonly.js   (DATABASE_URL in the environment)
const { Client } = require("pg");
(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } });
  await c.connect(); await c.query("BEGIN TRANSACTION READ ONLY"); await c.query("SET LOCAL statement_timeout='60s'");
  const r = await c.query(`SELECT g.org_id, g.id AS gift_id, LEFT(g.date::text, 10) AS gift_day, h.released_at::date::text AS came_due, g.donor_id <> (h.payload->>'donorId') AS on_another_record_now
      FROM gift_day_holds h JOIN gifts g ON g.id = h.gift_id AND g.org_id = h.org_id
     WHERE h.handler = 'thankYouDraft' AND h.released_at IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM thank_you_drafts t WHERE t.org_id = g.org_id AND (t.gift_id = g.id OR g.id = ANY(t.also_gift_ids))) ORDER BY 1, 3`);
  console.log(`Gifts that waited and have no thank-you draft: ${r.rows.length || "none"}`); if (r.rows.length) console.table(r.rows);
  await c.query("ROLLBACK"); await c.end();
})().catch(e => { console.error(e.message); process.exit(1); });
