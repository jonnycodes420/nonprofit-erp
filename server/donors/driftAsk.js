// server/donors/driftAsk.js · FIX-96. A PAGE THAT HAD TO WORK DRIFT OUT ITSELF ASKS FOR THE ORGANIZATION'S ANSWERS TO BE KEPT.
//
// Each person's Drift answer is kept for the day (shared/numbers/driftKeptSql.js). The Donors list reads the kept ones and never
// saves any (LIST-2: its save once waited 146 seconds). So until something else had kept them (the job that runs every fifteen
// minutes, or somebody opening Drift), every look at the list read every gift of the fifty people on it and worked each rhythm out
// again, on the web server's one thread. Now such a page asks the worker, once, for the job that keeps them: refreshOrgDrift
// (server/boot/steps-2.js), the one the nightly gift check asks for. The page itself still answers from the gifts and waits for nothing.
"use strict";
const MANY = 10;                     // a person or two is a gift just saved; the step after the save keeps theirs (afterChange.js)
const AGAIN_MS = 10 * 60 * 1000;     // an organization is asked about this often at most, by each web server
const MAX_ORGS = 1000;
const asked = new Map();             // org id -> when it was last asked about, oldest first

function ask(orgId, missing, now = performance.now()) {
  if (missing < MANY) return null;
  const last = asked.get(orgId);
  if (last !== undefined && now - last < AGAIN_MS) return null;
  asked.delete(orgId);
  asked.set(orgId, now);
  if (asked.size > MAX_ORGS) asked.delete(asked.keys().next().value);
  return require("../jobs/jobQueue").enqueue({ name: "refreshOrgDrift", orgId, payload: { orgId }, priority: 7 })
    .catch(e => { asked.delete(orgId); console.error("[drift-store] ask", orgId, e.message); return null; });
}

module.exports = { ask, MANY, AGAIN_MS };
