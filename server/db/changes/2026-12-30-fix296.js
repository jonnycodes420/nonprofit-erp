// server/db/changes/2026-12-30-fix296.js · FIX-296 part 1. WHAT WAS SENT IS WRITTEN DOWN BEFORE IT GOES.
//
//   renew_claim, renew_claim_until   who is renewing this sign-in right now, and until when (server/shared/renewSignIn.js), on
//                                    every connection whose key a provider changes
//   sync_stop                        why the last run to QuickBooks stopped, when, how long to wait, and since when nothing
//                                    has gone (server/qbo/outage.js)
//   send_step, sent_body, tried_at   one try at one entry (server/qbo/tries.js). 'claimed': nothing has left Steward yet.
//                                    'posted': the request number and the exact entry are on the row, and it went out. The
//                                    body is on the first row of a deposit only, and is let go once the answer is known.
//                                    tried_at is the first time it went
//   sent_on                          the day the entry carries in QuickBooks
//   trouble_since                    since when QuickBooks has answered this one entry with trouble of its own, and not a reason
//   ask_customer                     the QuickBooks customer a person has to say yes or no to (server/qbo/customers.js)
// Additive only; no saved row is written here. An older build reads none of these.
exports.run = async db => {
  for (const t of ["bookkeeping_connections", "email_marketing_connections", "giving_sources", "mailbox_connections"]) {
    await db.query(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS renew_claim TEXT`);
    await db.query(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS renew_claim_until TIMESTAMPTZ`);
  }
  await db.query(`ALTER TABLE bookkeeping_connections ADD COLUMN IF NOT EXISTS sync_stop JSONB`);
  for (const t of ["gift_bookkeeping_syncs", "bookkeeping_entries"]) {
    await db.query(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS send_step TEXT`);
    await db.query(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS sent_body TEXT`);
    await db.query(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS tried_at TIMESTAMPTZ`);
    await db.query(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS sent_on TEXT`);
    await db.query(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS ask_customer JSONB`);
    await db.query(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS trouble_since TIMESTAMPTZ`);
  }
};
