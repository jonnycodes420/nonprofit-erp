// server/db/ddl/builds/2026-12-21-paycheck1.js · PAYCHECK-1 item 1. HOW THE SIGNER SAID SHE PAYS.
//
// start_links.pay_by: 'card', 'bank' or 'check' (shared/billing/payByCheck.js WAYS). Null on an order signed before
// this build, which reads as a card.
async function run(pool) {
  await pool.query(`ALTER TABLE start_links ADD COLUMN IF NOT EXISTS pay_by TEXT`);
}

module.exports = { run };
