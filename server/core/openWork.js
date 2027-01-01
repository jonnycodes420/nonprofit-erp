// server/core/openWork.js · FIX-318. THE OPEN NEXT STEPS AND TASKS SOMEBODY HOLDS, FOR WHOEVER TAKES THEM OFF A TEAM.
//
// Outreach owns both and registers the answer from its own file (server/tasks/openWork.js).
//
//   free(run, { orgId, userId }) -> { steps, tasks }: how many are in nobody's name now
"use strict";
let known = null;
const register = f => { known = f; };
const free = (...a) => { if (!known) require("../boot/signalReaders"); return known(...a); };

module.exports = { register, free };
