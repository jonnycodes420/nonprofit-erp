// ORDER-5 item 6 · THE FOUNDER'S SUPER-ADMIN ON STAGING, IN STEWARD'S OWN INTERNAL ORG.
//
// Staging's seed makes one super-admin for FOUNDER_EMAIL, in org_steward_internal ("Steward (internal)",
// org_kind internal_test), never in the demo (org_b72demo) or the walk org (org_stagewalk). It is made with NO
// password anybody knows: the hash is of 32 random bytes that are thrown away.
//
// HOW JONATHAN SETS THE PASSWORD, ONCE (the mechanism): staging never delivers mail (stagingEnv.js captures
// every send), so "Forgot password" cannot reach him. Instead, with --founder-link, the seed writes a one-time
// reset key into password_reset_tokens (stored as its sha256, the same as Forgot password; 24 hours, spent on
// use) and prints the /reset-password link to HIS terminal only. It refuses to print in CI or to a pipe, so
// the link never lands in a log. The page is the app's own Reset password page; setting it there also kills
// any other session and clears first_password_due.
//
//   railway run --environment staging --service web -- node scripts/ops/staging-seed.js --staging --founder-only --founder-link
//
// Re-running the seed keeps a password he has set: the account is only made when missing.
"use strict";
const crypto = require("crypto");
const bcrypt = require("bcryptjs");

const INTERNAL_ORG = "org_steward_internal";
const INTERNAL_NAME = "Steward (internal)";
const FOUNDER_USER = "u_steward_founder";
const NOT_HERE = ["org_b72demo", "org_stagewalk"];

// { ok, made, userId, why? } · q(sql, params) → rows
async function ensureFounder(q, email) {
  const e = String(email || "").trim().toLowerCase();
  if (!e || !e.includes("@")) return { ok: false, why: "FOUNDER_EMAIL is not set on staging's web service, so no founder account was made." };
  const elsewhere = await q(`SELECT org_id FROM users WHERE lower(email) = $1 AND org_id <> $2`, [e, INTERNAL_ORG]);
  if (elsewhere.length) {
    const orgs = elsewhere.map(r => r.org_id);
    return { ok: false, why: `an account with FOUNDER_EMAIL already exists in ${orgs.join(", ")}${orgs.some(o => NOT_HERE.includes(o)) ? " (the demo or walk org, where it must never be)" : ""}; nothing was changed. Remove it by hand first.` };
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,emails_enabled,org_kind)
           VALUES ($1,$2,$3,1,'active','team','America/New_York',NOW(),false,'internal_test') ON CONFLICT (id) DO NOTHING`,
    [INTERNAL_ORG, INTERNAL_NAME, "steward-internal"]);
  const had = await q(`SELECT id FROM users WHERE id = $1`, [FOUNDER_USER]);
  if (!had.length) {
    const unknowable = bcrypt.hashSync(crypto.randomBytes(32).toString("hex"), 10);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role,is_super_admin) VALUES ($1,$2,$3,$4,'Steward founder','admin',true)`,
      [FOUNDER_USER, INTERNAL_ORG, e, unknowable]);
  } else {
    await q(`UPDATE users SET org_id=$2, email=$3, role='admin', is_super_admin=true, deactivated_at=NULL WHERE id=$1`, [FOUNDER_USER, INTERNAL_ORG, e]);
  }
  return { ok: true, made: !had.length, userId: FOUNDER_USER };
}

// The one-time link. Returns the URL; the caller decides whether it may be printed (mayPrint).
async function issueLink(q, appUrl, hours = 24) {
  const token = crypto.randomBytes(32).toString("hex");
  const { resetTokenHash } = require("../../server/auth/auth");
  await q(`INSERT INTO password_reset_tokens (id, user_id, token, expires_at) VALUES ($1, $2, $3, NOW() + ($4 || ' hours')::interval)`,
    ["prt_founder_" + crypto.randomBytes(6).toString("hex"), FOUNDER_USER, resetTokenHash(token), String(hours)]);
  return `${String(appUrl).replace(/\/$/, "")}/reset-password?token=${token}`;
}

// Only a person's own terminal: never CI, never a pipe or a file.
const mayPrint = (env = process.env, out = process.stdout) => !env.CI && !env.GITHUB_ACTIONS && !!out.isTTY;

module.exports = { ensureFounder, issueLink, mayPrint, INTERNAL_ORG, INTERNAL_NAME, FOUNDER_USER };
