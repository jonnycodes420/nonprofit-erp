// SECURE-DEMO · FIX-250 · the password the demo organizations' sign-ins get, and the one place any is written.
//
// The repo is public, so a copy of Steward the public can reach never gets a password written in it. Harborlight,
// Riverbend and Meadowbrook take one private setting: DEMO_ADMIN_PASSWORD on production, and on staging the one the
// fleet already has (STAGING_WALK_PASSWORD). With neither, the seed stops before it deletes anything.
//
// The two written here are for a copy on somebody's own machine and for CI. They live in this file and in tests/ only
// (tests/script-guards.test.js).
//
// rotateDemoPassword is `seed-demo.js --password-only`: it sets Harborlight's two staff logins' password and signs every
// session of theirs out, and changes nothing else. The app refuses a password change on the demo org (a shared login),
// so this is how it rotates. It runs from the seed, after the seed's identity guards, because only the seed writes
// org_b72demo.
const crypto = require("crypto");
const bcrypt = require("bcryptjs");

const SCRATCH_PASSWORD = "demo-harbor-2026";
const BOOT_PASSWORD = "demo1234";

// Railway always says so; NODE_ENV covers a copy hosted anywhere else.
const isHosted = (env = process.env) => !!(env.RAILWAY_ENVIRONMENT_NAME || env.RAILWAY_ENVIRONMENT || env.NODE_ENV === "production");

// The organization made at first start (scripts/seed/boot-fixture.js): on a hosted copy its admin gets a password that is
// thrown away, as stagingFounder.js does. An existing row's password is never touched.
const bootPassword = (env = process.env) => (isHosted(env) ? crypto.randomBytes(32).toString("hex") : BOOT_PASSWORD);

// The private password, or a stop. `refuse` is the caller's stop-with-a-reason; no message ever holds the value.
function privatePassword({ env = process.env, staging = String(env.STEWARD_ENV || "").trim().toLowerCase() === "staging", refuse } = {}) {
  const set = String(env.DEMO_ADMIN_PASSWORD || (staging ? env.STAGING_WALK_PASSWORD : "") || "");
  const stop = msg => { if (refuse) refuse(msg); throw new Error(msg); };
  if (set.length < 12) stop("this needs a private password of 12 characters or more: DEMO_ADMIN_PASSWORD on production, STAGING_WALK_PASSWORD on staging.");
  if (set === SCRATCH_PASSWORD) stop("the password that is set is the public one for local copies. Pick a new one.");
  return set;
}

// -> the password for this seed run. `isPublic` is true unless the server and the database are both on this machine.
function demoPassword({ isProdRun, isPublic = false, staging, env = process.env, refuse } = {}) {
  return isProdRun || isPublic ? privatePassword({ env, staging, refuse }) : String(env.DEMO_ADMIN_PASSWORD || "") || SCRATCH_PASSWORD;
}

// A script that signs in takes its password from the environment, and stops by name without one.
function needPassword(name, env = process.env) {
  if (env[name]) return env[name];
  console.error(`REFUSED: set ${name} to the password of the sign-in this script uses. None is written in the repo.`);
  process.exit(1);
}

async function rotateDemoPassword({ client, refuse, org, emails, password }) {
  if (!password || password === SCRATCH_PASSWORD) refuse("--password-only sets the private password (DEMO_ADMIN_PASSWORD, or STAGING_WALK_PASSWORD on staging). Set it first.");
  const hash = bcrypt.hashSync(password, 12);
  const users = (await client.query(
    `UPDATE users SET password_hash=$1, sessions_valid_after=NOW() WHERE org_id=$2 AND lower(email) = ANY($3) RETURNING id`,
    [hash, org, emails.map(e => e.toLowerCase())])).rows;
  const ended = users.length ? (await client.query(
    `UPDATE user_sessions SET revoked_at=NOW(), revoked_by='system:seed-demo' WHERE revoked_at IS NULL AND user_id = ANY($1) RETURNING id`,
    [users.map(u => u.id)])).rows : [];
  const s = n => (n === 1 ? "" : "s");
  console.log(`[password] ${users.length} demo login${s(users.length)} given the new password; ${ended.length} open session${s(ended.length)} signed out (any other browser follows within 30 seconds). Nothing else changed.`);
  await client.end();
  if (users.length !== emails.length) process.exit(1);
}

module.exports = { SCRATCH_PASSWORD, BOOT_PASSWORD, isHosted, bootPassword, privatePassword, demoPassword, needPassword, rotateDemoPassword };
