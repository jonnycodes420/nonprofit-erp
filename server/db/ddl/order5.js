// server/db/ddl/order5.js · ORDER-5. A NEW CUSTOMER SIGNS A ONE-PAGE ORDER FORM AND CAN SIGN IN AGAIN TOMORROW.
//
// Additive only, on the init session (lock_timeout and retry, schema.js ddlSession). No row is written.
// It runs right after order4 (schema.js).
//
//   users.first_password_due          item 1: the signer an order made the first admin of a new org (orderSignin
//   users.first_password_skipped_at   .makeAdmin) has no password she knows. True until she chooses one (the
//                                     welcome screen, Forgot password, or Settings); "Skip for now" stamps the
//                                     skip, once. Null/false on every other account.
//   order_signatures.signed_org_name  item 2: what she filled in on the order form, kept on her signature (the
//   order_signatures.mailing_address  table is append-only; these are written with the row, never after):
//   order_signatures.signer_phone     the organization's name and mailing address, her phone, and the billing
//   order_signatures.billing_name     contact (blank means the signer). billing_email is where renewal notices
//   order_signatures.billing_email    and receipts for Steward's own invoices go (billingContact.js).
//   order_signatures.agreed           the three boxes she ticked, as { agreement, renewal, charge }.
//   start_links.copy_claimed_at       item 5: the one signed-copy email is claimed by this stamp before it is
//                                     sent, so two Stripe deliveries can't send it twice.
async function run(pool) {
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS first_password_due BOOLEAN NOT NULL DEFAULT false`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS first_password_skipped_at TIMESTAMPTZ`);
  for (const c of ["signed_org_name", "mailing_address", "signer_phone", "billing_name", "billing_email"]) {
    await pool.query(`ALTER TABLE order_signatures ADD COLUMN IF NOT EXISTS ${c} TEXT`);
  }
  await pool.query(`ALTER TABLE order_signatures ADD COLUMN IF NOT EXISTS agreed JSONB`);
  await pool.query(`ALTER TABLE start_links ADD COLUMN IF NOT EXISTS copy_claimed_at TIMESTAMPTZ`);
}

module.exports = { run };
