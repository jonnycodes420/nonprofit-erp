// server/core/cardFailed.js · FIX-86 item 6. A MONTHLY GIFT'S CARD FAILED, OR THE MONEY CAME AFTER ALL.
//
// Stripe's webhook says so here (server/webhooks/stripe/subscriptions.js). Giving knows the plan (server/give/
// planFailure.js), Core knows the person and the org's day, and Outreach owns the task (server/tasks/cardFailedTask.js).
// Each registers its part, so none names another's tables. Nothing here throws: Stripe is never asked to tell it again
// because a task could not be written.
"use strict";
const { query } = require("../../db");
const { orgToday } = require("../../shared/numbers/orgTime");

let PLAN = null, TASK = null;
const onPlan = fn => { PLAN = fn; };
const onTask = t => { TASK = t; };
const load = () => { if (!PLAN || !TASK) require("../boot/signalReaders"); };

async function failed(orgId, stripeSubscriptionId) {
  try {
    load();
    const plan = await PLAN({ orgId, stripeSubscriptionId });
    if (!plan || !plan.failing) return null;
    const [who] = await query(`SELECT d.id, d.assigned_to, d.assigned_to_name, o.timezone FROM donors d JOIN orgs o ON o.id = d.org_id
                                WHERE d.id = ? AND d.org_id = ? AND d.deleted_at IS NULL AND d.erased_at IS NULL`, [plan.donorId, orgId]);
    return who ? await TASK.open(orgId, { plan, who, today: orgToday(who) }) : null;
  } catch (e) { console.error("[card failed] task:", e.message); return null; }
}

async function paidAfterAll(orgId, planId) {
  try {
    load();
    const plan = await PLAN({ orgId, planId });
    if (plan) await TASK.close(orgId, plan);
  } catch (e) { console.error("[card failed] close:", e.message); }
}

// FIX-199: its unpaid invoice was called off for a pause Stripe then refused. Nothing went through, and nothing is failing.
async function letGo(orgId, planId) {
  try {
    load();
    const plan = await PLAN({ orgId, planId });
    if (plan) await TASK.calledOff(orgId, plan);
  } catch (e) { console.error("[card failed] called off:", e.message); }
}

// FIX-199: money came for a plan somebody had stopped. One task a payment. A person in the Trash or erased isn't named.
async function paidAfterStop(orgId, { key, donorId, dollars }) {
  try {
    load();
    const [who] = await query("SELECT id, name, assigned_to, assigned_to_name FROM donors WHERE id = ? AND org_id = ? AND deleted_at IS NULL AND erased_at IS NULL", [donorId, orgId]);
    const [o] = await query("SELECT timezone FROM orgs WHERE id = ?", [orgId]);
    await TASK.afterStop(orgId, { key, dollars, who: who || null, today: orgToday(o || {}) });
  } catch (e) { console.error("[card failed] paid after a stop:", e.message); }
}

// FIX-199: the donor stopped or paused it themselves. A task to call them, due today. The caller says so if it can't be saved.
async function changedIt(orgId, task) { load(); await TASK.changedIt(orgId, task); }

module.exports = { changedIt, failed, paidAfterAll, letGo, paidAfterStop, onPlan, onTask };
