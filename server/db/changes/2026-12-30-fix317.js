// server/db/changes/2026-12-30-fix317.js · FIX-317 item 4. WHO IS RENEWING THE SALES DESK'S MAILBOX SIGN-IN.
//
// renew_claim, renew_claim_until: the same two as on every other connection (2026-12-30-fix296.js, server/shared/renewSignIn.js).
// Additive only; no saved row is written here. An older build reads neither.
exports.run = async db => {
  await db.query(`ALTER TABLE sales_mailboxes ADD COLUMN IF NOT EXISTS renew_claim TEXT`);
  await db.query(`ALTER TABLE sales_mailboxes ADD COLUMN IF NOT EXISTS renew_claim_until TIMESTAMPTZ`);
};
