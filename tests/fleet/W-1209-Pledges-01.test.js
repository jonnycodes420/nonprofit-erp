// fleet: "A pledge shows 'reminder 1/4 sent' while pledge reminders are off: say what really happened."
// fixed by: HONEST-11
// inputs: an org with pledge reminders turned off (then on with its donor email off, then both on) and an overdue pledge no reminder ever went for (reminder_step 0); a second overdue pledge with two reminders sent; GET /donors/:id/pledges
//
// HONEST-11 item 6. The profile drew "reminder {min(step + 1, 4)}/4 sent" from pledges.reminder_step, but the reminder
// job moves the step on only after a reminder really goes, so the step is the count sent: a pledge none went for read
// "1/4 sent". Each pledge now carries reminderWords (server/pledges/reminderWords.js), and the profile shows only that.
// Red on main: no reminderWords, and the profile still read reminder_step + 1.
"use strict";
const { dayOffset } = require("../clock");
const fs = require("fs");
const path = require("path");
const { ok, api, q } = require("../helpers");
const { run, freshOrg, person } = require("./lib/org");

const ORG = "org_fleet_w1209pl";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet Pledge Reminders Org");
  await q(`UPDATE orgs SET pledge_reminder_enabled = false WHERE id = $1`, [ORG]);
  const d = await person(tok, "Pia Pledger");
  const due = dayOffset(-40);
  const made = await api("POST", `/donors/${d}/pledges`, tok, { amount: 500, dueDate: due });
  const made2 = await api("POST", `/donors/${d}/pledges`, tok, { amount: 300, dueDate: due });
  const id = made.body && (made.body.id || (made.body.pledge && made.body.pledge.id));
  const id2 = made2.body && (made2.body.id || (made2.body.pledge && made2.body.pledge.id));
  await q(`UPDATE pledges SET created_at = NOW() - INTERVAL '40 days' WHERE org_id = $1`, [ORG]);   // FIX-246: a new one says when its first can go (sends3 §1b)
  ok("setup: two overdue pledges", !!id && !!id2, [made.status, made.body]);
  await q(`UPDATE pledges SET reminder_step = 2 WHERE id = $1 AND org_id = $2`, [id2, ORG]);

  const list = (await api("GET", `/donors/${d}/pledges`, tok)).body || [];
  const a = list.find(p => p.id === id), b = list.find(p => p.id === id2);
  ok("the pledge none went for is overdue", !!a && a.overdueNow && a.overdueNow.overdue, a && a.overdueNow);
  ok("it says no reminder was sent because reminders are off", !!a && a.reminderWords === "No reminder sent: pledge reminders are off", a && a.reminderWords);
  ok("the one two went for says two went, and that no more will", !!b && /^2 of 4 reminders sent; pledge reminders are off now/.test(b.reminderWords || ""), b && b.reminderWords);

  await q(`UPDATE orgs SET pledge_reminder_enabled = true, emails_enabled = false WHERE id = $1`, [ORG]);
  const off = ((await api("GET", `/donors/${d}/pledges`, tok)).body || []).find(p => p.id === id);
  ok("with reminders on but the org's donor email off, it says that is why none went", !!off && off.reminderWords === "No reminder sent: this organization's emails to donors are off", off && off.reminderWords);
  await q(`UPDATE orgs SET emails_enabled = true, onboarded_at = COALESCE(onboarded_at, NOW()) WHERE id = $1`, [ORG]);
  const on = ((await api("GET", `/donors/${d}/pledges`, tok)).body || []).find(p => p.id === id);
  ok("with reminders and email on and none sent yet, it says none yet", !!on && on.reminderWords === "No reminder sent yet", on && on.reminderWords);

  const src = fs.readFileSync(path.join(__dirname, "..", "..", "client/src/components/profile/GivingTab.jsx"), "utf8");
  ok("the profile no longer counts reminders from reminder_step", !/reminder_step/.test(src) && /reminderWords/.test(src));
});
