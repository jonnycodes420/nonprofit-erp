// fleet: "Deleting the gift that paid for a membership does not cancel the membership, and no cancel or remove control for an active membership exists on any screen."
// fixed by: SAFE-4
// inputs: a made-up $60 yearly level; three made-up members; cancel today + Undo, cancel at term end + the sweep, and deleting the gift that paid for one
//
// SAFE-4 item 2. Cancel membership asks (GET), cancels today or at term end, and Undo puts it back. Deleting the
// only gift that paid for a current membership asks first (409 membership_paid) and, on "cancel", cancels it.
// Red on main: no GET question, the term-end choice is ignored, and the delete leaves the membership active.
"use strict";
const { api, q, ok } = require("../helpers");
const { freshOrg, person, run } = require("./lib/org");

const ORG = "org_fleet_w1205mb";
const status = async id => ((await q(`SELECT status, ends_at_term FROM memberships WHERE id=$1`, [id]).catch(() => [{}]))[0] || {});
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1205-Members-01 (test)");
  const lv = await api("POST", "/membership-levels", tok, { name: "Fleet W11 Test Level", price: 60, term: "12_months" });
  ok("a level", lv.status === 201, lv.body);
  const join = async name => { const d = await person(tok, name); const r = await api("POST", `/donors/${d}/memberships`, tok, { levelId: lv.body.id, paymentMethod: "check" });
    return { donorId: d, id: r.body && (r.body.membership ? r.body.membership.id : r.body.id), giftId: r.body && (r.body.membership ? r.body.membership.gift_id : r.body.giftId), body: r.body }; };
  const a = await join("Ines Marchbank"), b = await join("Oswin Pellow"), c = await join("Wren Halloway");
  ok("three current members", !!a.id && !!b.id && !!c.id, [a.body, b.body]);

  // 1. Cancel today, then Undo
  const qa = await api("GET", `/memberships/${a.id}/cancel`, tok);
  ok("the confirm's question names both ways", qa.status === 200 && /Cancel today/.test(qa.body.today || "") && /At term end/.test(qa.body.termLabel || ""), qa.body);
  const ca = await api("POST", `/memberships/${a.id}/cancel`, tok, { when: "today" });
  ok("Cancel today cancels it, with an Undo", ca.status === 200 && (await status(a.id)).status === "cancelled" && !!(ca.body.undo && ca.body.undo.path), ca.body);
  const rc = (((await api("GET", "/recent-changes", tok)).body || {}).rows || []).filter(r => r.kind === "effect_membership_cancel");
  ok("Recent changes lists the cancel with Undo", rc.length === 1 && /Canceled Ines Marchbank's Fleet W11 Test Level membership/.test(rc[0].sentence), rc);
  const ua = ca.body.undo ? await api("POST", ca.body.undo.path, tok, ca.body.undo.body) : { status: 0 };
  ok("Undo puts it back to active, and the Recent changes row goes", ua.status === 200 && (await status(a.id)).status === "active"
    && !((((await api("GET", "/recent-changes", tok)).body || {}).rows || []).some(r => r.kind === "effect_membership_cancel")), ua.body);
  const line = await q(`SELECT COUNT(*)::int AS n FROM interactions WHERE org_id=$1 AND donor_id=$2 AND note ILIKE '%membership canceled%'`, [ORG, a.donorId]);
  ok("and its timeline line is taken away", line[0].n === 0, line);

  // 2. At term end: current until then, no renewal, cancelled by the sweep after it
  const cb = await api("POST", `/memberships/${b.id}/cancel`, tok, { when: "term_end" });
  const sb = await status(b.id);
  ok("At term end leaves it active and set to end", cb.status === 200 && sb.status === "active" && sb.ends_at_term === true, { cb: cb.body, sb });
  const [exp] = await q(`SELECT (expires_on::date + 1)::text AS d FROM memberships WHERE id=$1`, [b.id]);
  await api("POST", "/memberships/run-sweep", tok, { today: exp.d });
  ok("the sweep the day after its term cancels it (not grace)", (await status(b.id)).status === "cancelled", await status(b.id));

  // 3. Deleting the gift that paid for it asks, and "cancel" cancels it
  const d1 = await api("DELETE", `/gifts/${c.giftId}`, tok);
  ok("deleting the paying gift asks first, and nothing is deleted", d1.status === 409 && d1.body.error === "membership_paid"
    && (await q(`SELECT COUNT(*)::int AS n FROM gifts WHERE id=$1`, [c.giftId]))[0].n === 1, d1.body);
  const d2 = await api("DELETE", `/gifts/${c.giftId}?membership=cancel`, tok);
  ok("with 'cancel' the gift goes and the membership is cancelled", d2.status === 200 && (await status(c.id)).status === "cancelled"
    && (await q(`SELECT COUNT(*)::int AS n FROM gifts WHERE id=$1`, [c.giftId]))[0].n === 0, { d2: d2.body, st: await status(c.id) });

  // ── HONEST-13 item 2 (fleet: a canceled membership on the Members list still showed "Expires" with a future date,
  // and stayed at the top of the list by that date). Canceled shows the day it was canceled; no reminder outlives it.
  const { displayDate } = await import("../../shared/displayDate.js");
  const { dayOffset } = require("../clock");
  const dd = await person(tok, "Dorian Esterhaus"), ee = await person(tok, "Elspeth Vauquelin");
  const mk = async d => { const r = await api("POST", `/donors/${d}/memberships`, tok, { levelId: lv.body.id, paymentMethod: "check" }); return r.body.membership ? r.body.membership.id : r.body.id; };
  const md = await mk(dd), me = await mk(ee);
  const soon = dayOffset(20);
  await q(`UPDATE memberships SET expires_on=$2 WHERE id = ANY($1)`, [[md, me], soon]);
  await q(`DELETE FROM threads WHERE org_id=$1 AND donor_id = ANY($2)`, [ORG, [dd, ee]]);
  await api("POST", "/memberships/run-sweep", tok, {});
  const openStep = async d => (await q(`SELECT next_step_label FROM threads WHERE org_id=$1 AND donor_id=$2 AND closed_at IS NULL AND next_step_label ILIKE 'Renew%'`, [ORG, d])).length;
  const openTask = async d => (await q(`SELECT id FROM tasks WHERE org_id=$1 AND donor_id=$2 AND COALESCE(done,0)=0 AND voided_at IS NULL AND title ILIKE '%renew%'`, [ORG, d])).length;
  const J = await api("POST", "/journeys", tok, { name: "Fleet W11 renewal", trigger: "membership_ending", enabled: true, steps: [{ type: "follow_up", label: "Write about their year", offsetDays: 2, timing: { from: "trigger", value: 2, unit: "days" } }] });
  const plan = async d => (await q(`SELECT status FROM cultivation_plans WHERE org_id=$1 AND donor_id=$2 AND template_id=$3`, [ORG, d, J.body.id])).map(p => p.status).join();
  await api("POST", "/journeys/run-sweep", tok, {});
  ok("setup: Membership ending soon started for both", J.status === 201 && await plan(dd) === "active" && await plan(ee) === "active", [J.body, await plan(dd), await plan(ee)]);
  ok("setup: the sweep asks for both renewals", await openStep(dd) === 1 && await openStep(ee) === 1 && await openTask(dd) === 1, [await openStep(dd), await openTask(dd)]);
  const cd = await api("POST", `/memberships/${md}/cancel`, tok, { when: "today" });
  ok("canceling takes the renewal step and its task away, and never marks the task done", cd.status === 200 && await openStep(dd) === 0 && await openTask(dd) === 0
    && (await q(`SELECT id FROM tasks WHERE org_id=$1 AND donor_id=$2 AND title ILIKE '%renew%' AND done=1 AND voided_at IS NULL`, [ORG, dd])).length === 0, cd.body);
  const stopped = await plan(dd);
  const ud = await api("POST", cd.body.undo.path, tok, cd.body.undo.body);
  ok("canceling stops the renewal journey, and Undo runs it again", !!stopped && stopped !== "active" && await plan(dd) === "active", [stopped, await plan(dd)]);
  ok("Undo brings the step and its task back", ud.status === 200 && await openStep(dd) === 1 && await openTask(dd) === 1, ud.body);
  await api("POST", `/memberships/${md}/cancel`, tok, { when: "today" });
  // 11:30 PM Eastern on Dec 10 is Dec 11 in UTC: the day she reads is the org's.
  await q(`UPDATE memberships SET cancelled_at='2026-12-11T04:30:00Z' WHERE id=$1`, [md]);
  const ce = await api("POST", `/memberships/${me}/cancel`, tok, { when: "term_end" });
  ok("set to end at its term: no renewal reminder either", ce.status === 200 && await openStep(ee) === 0, ce.body);
  await api("POST", "/memberships/run-sweep", tok, {});
  await api("POST", "/journeys/run-sweep", tok, {});
  ok("nor does the journey start again for either", !(await plan(dd)).includes("active") && !(await plan(ee)).includes("active"), [await plan(dd), await plan(ee)]);
  ok("the next sweep asks neither again", await openStep(dd) === 0 && await openStep(ee) === 0);

  const all = (await api("GET", "/memberships", tok)).body.members, row = all.find(m => m.id === md), words = (await import("../../shared/membership.js")).endWords;
  const said = words && words({ status: row.status, expiresOn: row.expires_on, canceledOn: row.canceled_on }, displayDate);
  ok("the list says the day it was canceled, the org's day", said === "Canceled Dec 10, 2026", { said, row });
  ok("with no day on file it says Canceled, never the expiry", !!words && words({ status: "cancelled", expiresOn: soon }, displayDate) === "Canceled");
  const firstCanceled = all.findIndex(m => m.status === "cancelled");
  ok("canceled ones come after every current one", firstCanceled > 0 && all.slice(firstCanceled).every(m => m.status === "cancelled"), all.map(m => m.status));
  const fig = (await api("GET", "/figures/members/rows?status=cancelled&page=1&pageSize=50", tok)).body, fr = (fig.rows || []).find(r => r.id === md);
  ok("the rows behind the Canceled count show that day too", !!fr && fr.date === "2026-12-10", fr || fig);
});
