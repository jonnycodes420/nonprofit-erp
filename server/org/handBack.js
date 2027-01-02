// server/org/handBack.js · FIX-318. What somebody held in one organization goes back to it when they leave its team, by either door:
// their open next steps and tasks (server/core/openWork.js), then their donors. What they wrote keeps their name.
"use strict";
async function handBack(run, { orgId, userId }) {
  const { steps, tasks } = await require("../core/openWork").free(run, { orgId, userId });
  const donors = await run("UPDATE donors SET assigned_to=NULL, assigned_to_name=NULL WHERE org_id=? AND assigned_to=?", [orgId, userId]);
  return { donorsUnassigned: donors.changes, openTasksUnassigned: tasks, nextStepsUnassigned: steps };
}
module.exports = { handBack };
