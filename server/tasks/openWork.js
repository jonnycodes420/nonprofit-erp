// server/tasks/openWork.js · FIX-318. The open next steps and tasks somebody holds in one organization go into nobody's name, so every
// admin sees them. Closed steps, done tasks and authorship (created_by) keep the name.
// Steps first: each step's line in Tasks follows its owner by trigger (steward_thread_task_sync), so a line freed alone would get the
// name back at the step's next change. Also run by scripts/ops/fix318-hand-back.js.
"use strict";
async function free(run, { orgId, userId }) {
  const steps = await run("UPDATE threads SET owner_id=NULL, owner_name=NULL WHERE org_id=? AND owner_id=? AND closed_at IS NULL", [orgId, userId]);
  const tasks = await run("UPDATE tasks SET assigned_to=NULL, assigned_to_name=NULL WHERE org_id=? AND assigned_to=? AND done=0", [orgId, userId]);
  return { steps: steps.changes, tasks: tasks.changes };
}
require("../core/openWork").register(free);
module.exports = { free };
