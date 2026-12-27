// 2026-12-27-fix92.js · FIX-92 item 2. WHAT STRIPE SAYS IS MOVING, KEPT WHERE THE CARD CAN READ IT.
//
// The hourly Stripe check writes the last payout day, the last charge day and what is on its way
// (server/connections/stripeMoney.js), so the Connections card says it without asking Stripe. Additive only.
"use strict";

async function run(pool) {
  await pool.query(`ALTER TABLE orgs ADD COLUMN IF NOT EXISTS stripe_money JSONB`);
}

module.exports = { run };
