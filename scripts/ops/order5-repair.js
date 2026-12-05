#!/usr/bin/env node
// scripts/ops/order5-repair.js · ORDER-5 item 1. FOR JONATHAN; NOTHING RUNS AT DEPLOY.
//
// ORDER-5 asks a new order's signer to choose a password on her first screen (users.first_password_due). An
// account ORDER-4 made before this (orderSignin.makeAdmin: a random hash nobody was told) has the flag false,
// so she would never be asked, and she cannot sign in again without Forgot password. This finds those accounts:
//   the signer of an order that made its org's first admin (start_links.signin_key_at set), still the admin of
//   that org, the flag false, and no reset link of hers ever used (the only way she could have chosen one:
//   Settings → password needs the current password, which she never had).
// --apply sets first_password_due = true on each, so her next visit to /setup asks (the welcome screen, then the
// brass line). It changes NOTHING without --apply, and prints ids only (no names, no emails). --apply writes
// through scripts/lib/prodGuard's writerDbUrl (a remote database needs --i-know-this-is-prod). org_creo is never
// touched.
//
//   DATABASE_URL=… node scripts/ops/order5-repair.js
//   DATABASE_URL=… node scripts/ops/order5-repair.js --apply [--i-know-this-is-prod]
"use strict";
const { Pool } = require("pg");

const FIND = `
  SELECT u.id AS user_id, u.org_id, l.order_number
    FROM start_links l
    JOIN order_signatures s ON s.start_link_id = l.id
    JOIN users u ON u.org_id = l.org_id AND lower(u.email) = lower(btrim(s.signer_email))
   WHERE l.signin_key_at IS NOT NULL AND l.org_id <> 'org_creo'
     AND u.role = 'admin' AND u.deactivated_at IS NULL AND COALESCE(u.first_password_due, false) = false
     AND NOT EXISTS (SELECT 1 FROM password_reset_tokens t WHERE t.user_id = u.id AND t.used = true)
   ORDER BY l.order_number`;

async function main() {
  const apply = process.argv.includes("--apply");
  const url = apply ? require("../lib/prodGuard").writerDbUrl() : process.env.DATABASE_URL;
  if (!url) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const pool = new Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false } });
  try {
    const rows = (await pool.query(FIND)).rows;
    for (const r of rows) console.log(`  order ${r.order_number}: user ${r.user_id} in ${r.org_id} has never chosen a password`);
    console.log(`${rows.length} account(s) to ask for a password${apply ? "" : " (dry run: nothing changed; --apply to set first_password_due)"}`);
    if (apply && rows.length) {
      const done = await pool.query(`UPDATE users SET first_password_due = true WHERE id = ANY($1) AND COALESCE(first_password_due, false) = false RETURNING id`, [rows.map(r => r.user_id)]);
      console.log(`set first_password_due on ${done.rowCount}`);
    }
  } finally { await pool.end(); }
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { FIND };
