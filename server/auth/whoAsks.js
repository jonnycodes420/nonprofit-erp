// server/auth/whoAsks.js · FIX-96. THE ASKER'S OWN ROW, IN ONE STATEMENT.
//
// Opening one donor asked three times who the person at the desk is, a few columns each: what they see (portfolio.js
// accessFor), whether room to give is theirs to see (wealth/prospect.js canSee) and their role (routes/profileStatus.js).
// It is one row, so it is one statement, and a page's parts share its answer (server/db/query.js, for a second at most).
//
// It is the live row, read on every request and never kept past one: a permission taken away is gone on the next click.
"use strict";
const { lazy } = require("../shared/lazy");   // FIX-304: each is looked up once, when it is first needed
const orgScope = lazy(() => require("../db/orgScope"));
const { query } = require("../../db");

async function whoAsks(userId) {
  if (!userId) return null;
  const [u] = await orgScope().acrossOrgs("a login stays in the first organization its person joined",   // FIX-99
    () => query(`SELECT id, org_id, role, sees, can_export, can_wealth, can_major_gifts, deactivated_at FROM users WHERE id = ?`, [String(userId)]));
  return u || null;
}
module.exports = { whoAsks };
