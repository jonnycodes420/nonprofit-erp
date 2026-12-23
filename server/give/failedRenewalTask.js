// server/give/failedRenewalTask.js · FIX-86 item 6. A MONTHLY GIFT'S FAILED CARD IS A TASK.
//
// A first gift's declined card opened a task (declinedGift.js). A running plan's card that failed opened none: it was a
// line on the Calendar and nothing on Home or in Tasks, so "Nothing due today" stood over it. Now it opens one task, due
// the day it failed, on the person's officer. Home, Tasks and the Calendar all read that task (shared/numbers/taskDue.js),
// so the three count it once and alike.
//
// One task a failure: its id is the plan's and the day the failure began, so Stripe's own retries of the same invoice
// find it there. When the money arrives the task is done. Nothing is sent from here.
"use strict";
const { query, run } = require("../../db");
const TL = require("../donors/timelineLine");
const { orgToday, formatCivil } = require("../../shared/numbers/orgTime");

const ACTOR = { id: "system:stripe-webhook", name: "Stripe (online)" };
// SQL: the task of plan `rs`'s current failure.
const TASK_ID = (rs = "rs") => `('t_cardfail_' || ${rs}.id || '_' || FLOOR(EXTRACT(EPOCH FROM ${rs}.first_failed_at))::bigint)`;

async function openTask(orgId, stripeSubscriptionId) {
  try {
    const [p] = await query(
      `SELECT ${TASK_ID("rs")} AS task_id, rs.amount, rs.interval, d.id AS donor_id, d.assigned_to, d.assigned_to_name, o.timezone
         FROM recurring_subscriptions rs JOIN orgs o ON o.id = rs.org_id
         JOIN donors d ON d.id = rs.donor_id AND d.org_id = rs.org_id AND d.deleted_at IS NULL AND d.erased_at IS NULL
        WHERE rs.org_id = ? AND rs.stripe_subscription_id = ? AND rs.status IN ('past_due','recovering') AND rs.first_failed_at IS NOT NULL`, [orgId, stripeSubscriptionId]);
    if (!p) return null;
    const today = orgToday(p);
    await run(`INSERT INTO tasks (id, org_id, title, due, priority, type, done, donor_id, assigned_to, assigned_to_name, notes, updated_at, created_by, created_by_name)
               VALUES (?,?,?,?,'high','call',0,?,?,?,?,NOW(),?,?) ON CONFLICT (id) DO NOTHING`,
      [p.task_id, orgId, `Their card was declined on ${formatCivil(today)}. Reach out?`, today, p.donor_id, p.assigned_to || null, p.assigned_to_name || null,
       `Their ${p.amount != null ? TL.lineMoney(p.amount) + " " : ""}${TL.intervalWords(p.interval)} gift did not go through. Stripe tries the card again by itself, and this closes when the gift arrives.`, ACTOR.id, ACTOR.name]);
    return p.task_id;
  } catch (e) { console.error("[failed renewal] task:", e.message); return null; }
}

// The gift arrived after all: this failure's task is done.
async function closeTask(orgId, planId) {
  try {
    await run(`UPDATE tasks SET done=1, completed_at=NOW(), completed_by_name=?, outcome='gave', updated_at=NOW()
                WHERE org_id=? AND done=0 AND voided_at IS NULL AND id = (SELECT ${TASK_ID("rs")} FROM recurring_subscriptions rs WHERE rs.id=? AND rs.org_id=?)`,
      ["The gift went through", orgId, planId, orgId]);
  } catch (e) { console.error("[failed renewal] close:", e.message); }
}

module.exports = { openTask, closeTask, TASK_ID };
