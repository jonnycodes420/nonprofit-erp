// shared/numbers/stewardStart.js · ATLAS-9. THE DAY THE ORG STARTED WITH STEWARD, AS ONE FUNCTION.
//
// The rule and its reasons are written at server/shared/crmCommon.js
// orgStewardStart (the first donor this org created, else the org's own row,
// formatted in the org's zone). It lived inside that route factory, so the
// Atlas brief (server/atlas/briefOpen.js), which reads the profile's "not yet
// thanked" from the same day, could not reach it. The SQL is here now and
// crmCommon calls it, so the two read one rule.
"use strict";
const { lazy } = require("../../server/shared/lazy");   // FIX-304: each is looked up once, when it is first needed
const orgFacts = lazy(() => require("../../server/orgs/orgFacts"));
const orgTime = lazy(() => require("./orgTime"));

async function stewardStart(query, orgId, tz) {
  // FIX-96: on a donor's page, worked out again only when a person or the organization changes.
  const FACTS = orgFacts();
  const [row] = await FACTS.rows(orgId, ["donors", "orgs"],
    `SELECT TO_CHAR(COALESCE(
        (SELECT MIN(created_at) FROM donors WHERE org_id = ?),
        (SELECT created_at FROM orgs WHERE id = ?),
        NOW()
      ) AT TIME ZONE ?, 'YYYY-MM-DD') AS d`, [orgId, orgId, tz], query);
  return row && row.d ? String(row.d) : null;
}

// HONEST-15: the same day for an org, its zone read here, so a figure rule (mayAsk.js) needs no booted server.
async function stewardStartFor(query, orgId) {
  const [o] = await orgFacts().rows(orgId, ["orgs"], "SELECT timezone FROM orgs WHERE id=?", [orgId], query);
  return stewardStart(query, orgId, orgTime().normalizeTimezone(o && o.timezone));
}

module.exports = { stewardStart, stewardStartFor };
