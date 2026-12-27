// FIX-92 item 1 · ONE SIGN-IN REACHES BOTH STAGING ORGS, AND HARBORLIGHT STAYS WHERE THE SEED LEFT IT.
//
// The fleet signs in as walker@ (org_stagewalk). It had to sign in a second time to look at Harborlight, and the saved
// logins ran out, so three nights never saw it. This gives the walker's own account a second seat, in Harborlight, as a
// viewer: Steward's org switcher (POST /auth/switch-org) opens it, every page reads, and the server refuses every write
// from it (shared/viewOnly.js, by method, not by a list). No second password exists.
//
// A module, not a command: staging-seed.js calls it, after the prodGuard has refused anything but staging. A database
// that isn't staging's has neither org_stagewalk nor its walker, and then this writes nothing.
"use strict";
const DEMO = "org_b72demo", WALK = "org_stagewalk", WALKER = "u_" + WALK, SEAT = "om_staging_walker_demo";

// q(sql, params) → rows · { ok, sentence }
async function seatWalker(q, { demo = DEMO, walk = WALK, walker = WALKER, seat = SEAT } = {}) {
  const [u] = await q(`SELECT id FROM users WHERE id = $1 AND org_id = $2 AND deactivated_at IS NULL`, [walker, walk]);
  const [o] = await q(`SELECT id, name FROM orgs WHERE id = $1`, [demo]);
  if (!u || !o) return { ok: false, sentence: `no look-only seat was made: ${!u ? `the walker isn't in ${walk}` : `${demo} doesn't exist`}. Run the whole seed.` };
  await q(`INSERT INTO org_memberships (id, user_id, org_id, role, created_by, created_by_name) VALUES ($1,$2,$3,'viewer','system:staging-seed','Staging seed')
           ON CONFLICT (user_id, org_id) DO UPDATE SET role = 'viewer', revoked_at = NULL`, [seat, walker, demo]);
  return { ok: true, sentence: `the walker's account can look at ${o.name} and change nothing there (switch organizations from the menu; no second password).` };
}

module.exports = { seatWalker, DEMO, WALK, WALKER };
