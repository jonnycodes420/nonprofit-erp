// server/thanks/welcomeClose.js · FIX-87 item 5. A CANCELED PLAN'S WELCOME TASK CLOSES (server/donors/planHistory.js ended).
//
// Stripe's checkout opens "Welcome … as a monthly recurring donor: send personal thank-you" for the person who started
// the plan. With the plan canceled the task leaves every list, still a row, with the reason on it, as a deleted gift's
// thank-you does. Only Steward's own task, opened with this plan (within the hour); one somebody typed is never touched.
// A task from before FIX-87 has no person on it, so its title names them.
"use strict";
const { run } = require("../db/query");
const AT = "EXTRACT(EPOCH FROM created_at)::float8";
require("../donors/planHistory").on({
  // FIX-302: the task that says a gift of somebody who died still charges is done once the gift is stopped.
  closeAfterDeath: ({ orgId, planId }) => require("./afterDeathTasks").close(orgId, planId),
  closeWelcome: ({ orgId, donorId, name, at }) => run(
    `UPDATE tasks SET voided_at = NOW(), voided_reason = 'plan_canceled', updated_at = NOW()
      WHERE id = (SELECT id FROM tasks WHERE org_id = ? AND created_by = 'system:stripe-webhook' AND voided_at IS NULL AND COALESCE(done, 0) = 0
                     AND title LIKE 'Welcome % recurring donor: send personal thank-you'
                     AND (donor_id = ? OR (donor_id IS NULL AND ?::text IS NOT NULL AND strpos(title, 'Welcome ' || ?::text || ' as a') = 1))
                     AND ABS(${AT} - ?::float8) < 3600
                   ORDER BY ABS(${AT} - ?::float8), id LIMIT 1)`, [orgId, donorId, name, name, at, at]),
});
