// server/org/booksSwitch.js · BOOKS-1. THE ORG'S OWN FACTS FOR THE QUICKBOOKS MORNING CHECK.
//
// Its time zone and kind, the founder's QuickBooks switch, the admin's switch for the check, and the one hold that keeps
// two checks of an org from running at once.
"use strict";
const { query, run } = require("../../db");

const orgOf = async orgId => (await query("SELECT id, org_kind, timezone, qbo_sync_enabled, qbo_morning_check FROM orgs WHERE id=?", [orgId]))[0] || null;
// Of these orgs, the ones whose check is on.
const checkedOrgs = ids => query("SELECT id, org_kind, timezone FROM orgs WHERE qbo_sync_enabled = true AND qbo_morning_check = true AND id = ANY(?) ORDER BY id", [ids]);
const setCheck = (orgId, on) => run("UPDATE orgs SET qbo_morning_check=? WHERE id=?", [on, orgId]);
// Runs `fn` holding the org, or answers null when a check is already running. A hold lapses after ten minutes.
async function once(orgId, fn) {
  const [held] = await query("UPDATE orgs SET qbo_morning_lock = NOW() + INTERVAL '10 minutes' WHERE id=? AND (qbo_morning_lock IS NULL OR qbo_morning_lock < NOW()) RETURNING id", [orgId]);
  if (!held) return null;
  try { return await fn(); } finally { await run("UPDATE orgs SET qbo_morning_lock = NULL WHERE id=?", [orgId]); }
}

module.exports = { orgOf, checkedOrgs, setCheck, once };
