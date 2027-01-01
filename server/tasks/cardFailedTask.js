// server/tasks/cardFailedTask.js · FIX-86 item 6. A MONTHLY GIFT'S FAILED CARD IS A TASK.
//
// A first gift's declined card opened a task (server/give/declinedGift.js). A running plan's card that failed opened
// none: it was a line on the Calendar and nothing on Home or in Tasks, so "Nothing due today" stood over it. Now it opens
// one task, due the day it failed, on the person's officer. Home, Tasks and the Calendar all read that task (shared/
// numbers/taskDue.js), so the three count it once and alike.
//
// One task a failure: its id is the plan's and the day the failure began (recurringPlans.js FAILURE_KEY), so Stripe's own
// retries of the same invoice find it there. When the money arrives the task is done. Nothing is sent from here.
"use strict";
const { run } = require("../../db");
const { newId } = require("../shared/newId");
const TL = require("../donors/timelineLine");
const { formatCivil } = require("../../shared/numbers/orgTime");

const ACTOR = { id: "system:stripe-webhook", name: "Stripe (online)" };

async function open(orgId, { plan, who, today }) {
  await run(`INSERT INTO tasks (id, org_id, title, due, priority, type, done, donor_id, assigned_to, assigned_to_name, notes, updated_at, created_by, created_by_name)
             VALUES (?,?,?,?,'high','call',0,?,?,?,?,NOW(),?,?) ON CONFLICT (id) DO NOTHING`,
    [plan.key, orgId, `Their card was declined on ${formatCivil(today)}. Reach out?`, today, who.id, who.assigned_to || null, who.assigned_to_name || null,
     `Their ${plan.amount != null ? TL.lineMoney(plan.amount) + " " : ""}${TL.intervalWords(plan.interval)} gift did not go through. Stripe tries the card again by itself, and this closes when the gift arrives.`, ACTOR.id, ACTOR.name]);
  return plan.key;
}
// The gift arrived after all: this failure's task is done.
const close = (orgId, plan) => run(`UPDATE tasks SET done=1, completed_at=NOW(), completed_by_name=?, outcome='gave', updated_at=NOW()
    WHERE org_id=? AND id=? AND done=0 AND voided_at IS NULL`, ["The gift went through", orgId, plan.key]);
// FIX-199: nothing went through, but it isn't being tried any more either: the failure's task is done.
const calledOff = (orgId, plan) => run(`UPDATE tasks SET done=1, completed_at=NOW(), completed_by_name=?, updated_at=NOW()
    WHERE org_id=? AND id=? AND done=0 AND voided_at IS NULL`, ["The unpaid gift was called off", orgId, plan.key]);

// FIX-199: a payment that arrived after the gift was stopped. Steward gives nothing back by itself: a person decides.
const afterStop = (orgId, { key, dollars, who, today }) => run(`INSERT INTO tasks (id, org_id, title, due, priority, type, done, donor_id, assigned_to, assigned_to_name, notes, updated_at, created_by, created_by_name)
             VALUES (?,?,?,?,'high','donor',0,?,?,?,?,NOW(),?,?) ON CONFLICT (id) DO NOTHING`,
  [`t_afterstop_${key}`, orgId, `A ${TL.lineMoney(dollars)} payment arrived after ${who && who.name ? `${who.name} stopped their gift` : "a gift was stopped"}. Check it in Stripe and decide whether to give it back.`,
   today, who ? who.id : null, who ? who.assigned_to || null : null, who ? who.assigned_to_name || null : null,
   "The payment is saved as a gift. The monthly gift itself is still stopped.", ACTOR.id, ACTOR.name]);

// FIX-199: a donor stopped or paused their own gift, on their page or in the portal. by: [id, name].
const changedIt = (orgId, { title, today, donorId, officer, by }) => run("INSERT INTO tasks (id,org_id,title,due,priority,type,donor_id,assigned_to,assigned_to_name,created_by,created_by_name) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
  [newId("t"), orgId, title, today, "high", "donor", donorId, officer.id, officer.name || "", ...by]);

require("../core/cardFailed").onTask({ changedIt, open, close, calledOff, afterStop });
