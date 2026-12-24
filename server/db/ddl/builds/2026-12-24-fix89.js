// 2026-12-24-fix89.js · FIX-89 item 2. A CONNECTION THAT EVER MOVED ANYTHING KEEPS THAT FACT.
//
// "Set up, nothing has moved yet" is a claim about all of time, and it was read from the gifts still on file. While a
// person is in the Trash their gifts are still rows; once the Trash is emptied nothing is left to read. So the purge
// (server/donors/records.js) marks the connection its gifts came through, as do a Stripe payout and a register sale
// (server/connections/everMoved.js markMoved). The payouts and sales already here are marked now. Additive only.
"use strict";

async function run(pool) {
  await pool.query(`ALTER TABLE orgs ADD COLUMN IF NOT EXISTS connections_moved TEXT[] NOT NULL DEFAULT '{}'`);
  await pool.query(`WITH found AS (SELECT org_id, ARRAY_AGG(DISTINCT k) AS keys FROM (
      SELECT org_id, 'own_stripe' AS k FROM processor_payouts WHERE provider = 'stripe'
      UNION SELECT org_id, source_id FROM pos_sales WHERE source_id IS NOT NULL) x GROUP BY org_id)
    UPDATE orgs o SET connections_moved = ARRAY(SELECT UNNEST(o.connections_moved || f.keys) EXCEPT SELECT NULL)
      FROM found f WHERE f.org_id = o.id AND NOT (f.keys <@ o.connections_moved)`);
}

module.exports = { run };
