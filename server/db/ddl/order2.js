// server/db/ddl/order2.js · ORDER-2. AN ORDER CAN BILL ONCE A YEAR.
//
// Additive only, on the init session (lock_timeout and retry, schema.js ddlSession). No row is written.
// Not in builds/: builds run inside part7, before sales3 and order1 make the tables altered here, so
// on a fresh database they would not exist yet. It runs right after order1 (schema.js).
//
//   sales_quotes.billing      'monthly' (every quote before ORDER-2) or 'yearly'. A yearly quote's
//                             price_cents and list_cents are the YEAR's amounts; every reader turns
//                             them into a monthly figure through shared/numbers/orderFigures.js.
//   start_links.replaced_by   the order that replaced this unsigned one (ORDER-1's replace rule): her
//                             old link opens the new order when the new one is for the same org and
//                             the same signer. Null on every row made before ORDER-2.
async function run(pool) {
  await pool.query(`ALTER TABLE sales_quotes ADD COLUMN IF NOT EXISTS billing TEXT NOT NULL DEFAULT 'monthly'`);
  await pool.query(`ALTER TABLE start_links ADD COLUMN IF NOT EXISTS replaced_by TEXT`);
}

module.exports = { run };
