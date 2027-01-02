// server/db/changes/2027-01-02-fix314.js · FIX-314. A PAYOUT THE BANK SENT BACK.
//
// Stripe can show a payout as paid and, within five business days, as failed: the bank refused it, and the money goes out
// again in a later payout. This is the id of the Stripe entry that put the money back. Empty: it reached the bank.
exports.run = async db => {
  await db.query(`ALTER TABLE processor_payouts ADD COLUMN IF NOT EXISTS returned_by TEXT`);
};
