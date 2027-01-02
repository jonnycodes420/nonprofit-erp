// server/mail/sweepPass.js · FIX-310. ONE PASS OF THE TIMED TASK AUTOMATIONS REACHES EVERYBODY, 200 NEW ONES AT A TIME.
//
// processWorkflowSweeps runs every five minutes and stops after 200. It used to count people who had their task in an earlier
// pass, so every pass spent its 200 on the same 200 and the rest never got one. A pass now counts what it DID: those who already
// had their run are passed over before counting, and so is anybody an automation's own conditions leave out.
//
// None of this is what stops two tasks for one event: that is still the unique (workflow_id, dedup_key) in fireWorkflows.
"use strict";
const { query } = require("../db/query");
const MOST = 200;

// The names under which every automation that is on for this trigger has already run.
async function alreadyRan(orgId, trigger) {
  const rows = await query(
    `SELECT r.dedup_key FROM workflow_runs r JOIN workflows w ON w.id = r.workflow_id
      WHERE w.org_id = ? AND w.trigger = ? AND w.enabled = true
      GROUP BY r.dedup_key
     HAVING COUNT(DISTINCT w.id) = (SELECT COUNT(*) FROM workflows a WHERE a.org_id = ? AND a.trigger = ? AND a.enabled = true)`,
    [orgId, trigger, orgId, trigger]);
  return new Set(rows.map(r => r.dedup_key));
}

// The same question inside a query. Every argument is SQL written by Steward, never a value.
const STILL_TO_RUN = (org, trigger, key) => `EXISTS (SELECT 1 FROM workflows w WHERE w.org_id = ${org} AND w.trigger = '${trigger}' AND w.enabled = true
              AND NOT EXISTS (SELECT 1 FROM workflow_runs r WHERE r.workflow_id = w.id AND r.dedup_key = ${key}))`;

// `fire(one)` answers what fireWorkflows does ({ ran: [...] }), or null for somebody it is not for. Stops once 200 have run.
async function upTo200(list, fire) {
  let ran = 0;
  for (const one of list) {
    if (ran >= MOST) break;
    const did = await fire(one);
    if (did && did.ran.length) ran++;
  }
  return ran;
}

// Who usually gives most comes first; the order they came in (by name) decides between equals. A copy: Drift's own order is kept.
const largestFirst = people => [...people].sort((a, b) => (Number(b.usualGift) || 0) - (Number(a.usualGift) || 0));

module.exports = { alreadyRan, STILL_TO_RUN, upTo200, largestFirst };
