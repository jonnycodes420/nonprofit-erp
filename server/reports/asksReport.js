// server/reports/asksReport.js · FIX-253. A REPORT THAT LISTS EVERYBODY'S ASKS IS FOR WHO THE MAJOR GIFTS PAGE IS FOR.
//
// A report about proposals (shared/reportBuilder.js) holds each open ask by name. A route asks its own request
// (roleRules.needsMajorGifts); what runs for a person who isn't asking (a schedule's owner, a dashboard's list)
// asks here, by who they are now.
"use strict";
let RB = null;
import("../../shared/reportBuilder.js").then(m => { RB = m; });

// The same rule as reportBuilder's usesAsks; the entity's own name until that module has loaded.
const usesAsks = def => (RB ? RB.usesAsks(def) : !!def && (typeof def.entity === "string" ? def.entity === "proposals" : def.entity != null));

// By who they are now: an admin, or staff with the tick (roleRules.hasMajorGifts). Nobody named, or somebody who has left, is not.
async function mayAsks(userId, orgId) {
  const role = userId ? await require("../auth/access").liveRoleIn(userId, orgId) : null;
  return !!role && require("../auth/roleRules").hasMajorGifts({ role, majorGifts: (await require("../auth/portfolio").accessFor(userId, orgId)).canMajorGifts });
}

// True when this definition is closed to this person.
async function closedTo(userId, orgId, def) {
  return usesAsks(def) && !(await mayAsks(userId, orgId));
}

module.exports = { usesAsks, mayAsks, closedTo };
