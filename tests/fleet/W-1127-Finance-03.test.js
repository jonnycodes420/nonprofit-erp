// fleet: "Delete on a written-off $1,200 pledge opens a dialog promising removal, confirms with no feedback, and the pledge is still there after reload, and deleting a donor's gifts still leaves the 'Call to say thank you' journey step and note in place with no gift behind it."
// fixed by: NUMBERS-10
// inputs: Pledges → Delete on a written-off // fixed by: NUMBERS-10,200 pledge, confirm, reload; delete a donor's gifts, then her journey step (made-up data in the test's own org)
//
// Two halves, both the fleet's:
//   · a pledge with a payment, written off: the pledge list says why it can't be deleted BEFORE any confirm
//     (deleteRefusal), the delete answers 409 with that same sentence, and the pledge is still there;
//   · a person's first gift starts "New donor, first year", whose first step is "Call to say thank you". Her gifts are
//     removed, newest first: the step is closed and its call voided, the timeline has one "Thank-you cancelled: …"
//     line, and Undo of the gift brings back the gift, the open step and the live call, and takes the line away.
"use strict";
const crypto = require("crypto");
const { ok, api, q, drainQueue } = require("../helpers");
const { dayOffset, civilDay } = require("../clock");
const { freshOrg, person, run } = require("./lib/org");

const ORG = "org_fleet_w1127f03";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1127-Finance-03 (test)");
  const one = async (sql, a) => (await q(sql, a))[0] || {};

  // ── the written-off pledge ──
  const dell = await person(tok, "Dellwyn Orchardson");
  const pl = (await api("POST", `/donors/${dell}/pledges`, tok, { amount: 1200, dueDate: dayOffset(10) })).body || {};
  await api("POST", `/donors/${dell}/gifts`, tok, { amount: 120, date: civilDay(), pledgeId: pl.id, idempotencyKey: crypto.randomUUID() });
  const wo = await api("PUT", `/pledges/${pl.id}`, tok, { status: "written_off", confirmed: true });
  const row = (((await api("GET", `/donors/${dell}/pledges`, tok)).body) || []).find(p => p.id === pl.id);
  ok("a $1,200 pledge with a payment is written off", wo.status === 200 && !!row && row.status === "written_off", [wo.status, row && row.status]);
  ok("the pledge list says why it can't be deleted, before any confirm", !!row && /can't be deleted/.test(row.deleteRefusal || ""), row && row.deleteRefusal);
  const del = await api("DELETE", `/pledges/${pl.id}`, tok);
  const still = (((await api("GET", `/donors/${dell}/pledges`, tok)).body) || []).some(p => p.id === pl.id);
  ok("Delete refuses with that same sentence (never a confirm that does nothing), and the pledge is still there",
    del.status === 409 && !!del.body && del.body.sentence === (row && row.deleteRefusal) && still, { status: del.status, body: del.body, still });

  // ── the gift delete and its thank-you step ──
  const j = await api("POST", "/journeys", tok, { name: "New donor, first year", trigger: "first_gift", enabled: true,
    steps: [{ type: "thank", label: "Call to say thank you", offsetDays: 2 }, { type: "send", label: "Send a handwritten note", offsetDays: 7 }] });
  const p = await person(tok, "Rufina Tallgrove", { phone: "617-555-0145" });
  const gift = async (amount, d) => {
    const r = await api("POST", `/donors/${p}/gifts`, tok, { amount, date: dayOffset(d), idempotencyKey: crypto.randomUUID() });
    await drainQueue().catch(() => {});
    return r.body && (r.body.gift ? r.body.gift.id : r.body.id);
  };
  const g1 = await gift(100, -10), g2 = await gift(40, -3);
  const st = async () => ({
    plan: await one("SELECT status FROM cultivation_plans WHERE org_id=$1 AND donor_id=$2", [ORG, p]),
    step: await one("SELECT s.status FROM cultivation_plan_steps s JOIN cultivation_plans c ON c.id=s.plan_id WHERE c.org_id=$1 AND c.donor_id=$2 AND s.label='Call to say thank you'", [ORG, p]),
    call: await one("SELECT voided_at IS NOT NULL AS voided FROM tasks WHERE org_id=$1 AND donor_id=$2 AND title='Call to say thank you'", [ORG, p]),
    lines: (await q("SELECT note FROM interactions WHERE org_id=$1 AND donor_id=$2 AND note LIKE 'Thank-you cancelled:%'", [ORG, p])).map(r => r.note),
  });
  const s0 = await st();
  ok("her first gift's journey has an open \"Call to say thank you\" step and its call",
    j.status === 201 && !!g1 && !!g2 && s0.plan.status === "active" && s0.step.status === "open" && s0.call.voided === false && !s0.lines.length, s0);
  const d2 = await api("DELETE", `/gifts/${g2}`, tok);
  const d1 = await api("DELETE", `/gifts/${g1}`, tok);
  const s1 = await st();
  ok("removing her gifts closes the step and voids its call", d2.status === 200 && d1.status === 200 && s1.step.status === "skipped" && s1.call.voided === true, s1);
  ok("the timeline says the thank-you was cancelled, once, naming the step",
    s1.lines.length === 1 && /^Thank-you cancelled: the \$100 gift of .* so Call to say thank you \(New donor, first year\) is cancelled\.$/.test(s1.lines[0]), s1.lines);
  const un = await api("POST", `/gifts/${g1}/restore`, tok, {});
  await drainQueue().catch(() => {});
  const s2 = await st();
  ok("Undo brings back the gift, the open step and its call, and takes the line away",
    un.status === 200 && s2.plan.status === "active" && s2.step.status === "open" && s2.call.voided === false && !s2.lines.length, s2);
});
