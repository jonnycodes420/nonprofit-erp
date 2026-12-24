// fleet: "CANCELED PLAN RECORDS LOSE THEIR TOTALS WHEN THE GIFT IS DELETED, AND WELCOME TASKS OUTLIVE PLANS."
// fixed by: FIX-87
// inputs: a made-up $15 monthly plan with one charge and its welcome task; the plan canceled, its gift deleted, the gift put back
//
// Red on main: the plan says nothing was charged, and the welcome task stays open.
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, person, give, run } = require("./lib/org");
const { fire } = require("./lib/stripe");
const { dayOffset } = require("../clock");
const ORG = "org_fleet_w1223re9", ACCT = "acct_fleet1223re9";

run(async () => {
  const tok = await freshOrg(ORG, "Larkhill Plans (fleet test)", { sql: `UPDATE orgs SET stripe_account_id='${ACCT}' WHERE id=$1` });
  const P = await person(tok, "Marlow Tetherby", { email: "marlow.tetherby@fleet.invalid" });
  const SUB = "sub_fleet1223re9";
  await q(`DELETE FROM stripe_events WHERE id LIKE 'evt_f1223re9%'`).catch(() => {});
  await fire({ id: "evt_f1223re9_a", type: "checkout.session.completed", account: ACCT, data: { object: { id: "cs_f1223re9", object: "checkout.session", mode: "subscription", subscription: SUB,
    customer: "cus_f1223re9", amount_total: 1500, currency: "usd", customer_details: { email: "marlow.tetherby@fleet.invalid", name: "Marlow Tetherby" }, metadata: { org_id: ORG, donor_name: "Marlow Tetherby", donor_email: "marlow.tetherby@fleet.invalid", frequency: "monthly" } } } });
  const plan = async () => { const r = (await api("GET", `/donors/${P}/recurring-subscription`, tok)).body || {}; return r.subscription || (r.subscriptions || [])[0] || r; };
  const [sub] = await q(`SELECT id, donor_id FROM recurring_subscriptions WHERE org_id=$1 AND stripe_subscription_id=$2`, [ORG, SUB]);
  const task = async () => (await q(`SELECT id, donor_id, voided_reason FROM tasks WHERE org_id=$1 AND title LIKE 'Welcome %' AND created_by='system:stripe-webhook'`, [ORG]))[0] || {};
  ok("a plan started by card opens one welcome task, on the person's record", !!sub && sub.donor_id === P && (await task()).donor_id === P, { sub, task: await task() });
  const mine = await api("POST", "/tasks", tok, { title: "Welcome Marlow Tetherby by phone", donorId: P });
  const G = await give(tok, P, { amount: 15, date: dayOffset(0), payment_method: "Card" });
  await q(`UPDATE gifts SET recurring_subscription_id=$1 WHERE id=$2`, [sub.id, G]);

  await fire({ id: "evt_f1223re9_b", type: "customer.subscription.deleted", account: ACCT, data: { object: { id: SUB, object: "subscription", status: "canceled", customer: "cus_f1223re9" } } });
  const t = await task();
  ok("canceling the plan closes its welcome, and says why", t.voided_reason === "plan_canceled", t);
  const [typed] = await q(`SELECT voided_at FROM tasks WHERE org_id=$1 AND title='Welcome Marlow Tetherby by phone'`, [ORG]);
  ok("…and never a task a person typed", mine.status < 300 && typed && typed.voided_at === null, typed);

  const del = await api("DELETE", `/gifts/${G}`, tok);
  const after = await plan();
  ok("its gift deleted: the plan says what was charged and that the gift was removed", del.status === 200 && /^Charged \$15(\.00)? on .+ That gift was removed, so it is in no giving total\.$/.test(after.removedLine || ""), { del: del.status, after });
  const back = await api("POST", `/gifts/${G}/restore`, tok).then(r => (r.status === 404 ? api("POST", `/deleted-records/${del.body && del.body.undoId}/restore`, tok) : r));
  ok("the gift put back: the line goes", back.status === 200 && !(await plan()).removedLine, { back: back.status, body: back.body, line: (await plan()).removedLine });
});
