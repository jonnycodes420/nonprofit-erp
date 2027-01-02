// server/outreach/putAway.js · FIX-203. WHAT PILED UP WHILE AN ORGANIZATION WAS ARCHIVED A WEEK OR MORE IS PUT AWAY.
//
// The last step of the catch-up (server/orgs/comeBack.js). Steward sends nothing by itself about anything from before Restore:
// not one at a time, not later. A person still can. Nobody is marked unsubscribed, no pledge is closed, no plan is canceled and
// nobody leaves a group. Everything is compared with the moment of Restore, never with now, so what comes after it is handled
// as always, and a run after a stop ends the same.
"use strict";
const { query, run } = require("../db/query");
const T = require("../../shared/numbers/orgTime");

const EVERY = "*", REASON = "org_archived", WHO = { id: "system:come-back", name: "Steward (brought back)" };
let rowsOf = null;
const registerRows = fn => { rowsOf = fn; };

// A week or more asleep: { wokeAt, lastDay }. lastDay is the last civil day before Restore.
async function putAway(orgId, { wokeAt, lastDay }, { autoEnroll, openSustainerLapseThread }) {
  const wokeDay = T.addDays(lastDay, 1);
  // Partway through a sequence, and its next email came due meanwhile: it stops there. Nobody else's place changes.
  await run(`UPDATE sequence_enrollments SET status='stopped', stop_reason=?, completed_at=NOW() WHERE org_id=? AND status='active' AND next_send_at <= ?`, [REASON, orgId, wokeAt]);
  // Everybody who already fits a sequence that finds people by itself is passed over, once.
  await autoEnroll({ orgId, passOver: lastDay });
  await passOverStarts(orgId, lastDay);
  for (const s of await query(`SELECT * FROM journey_sends j WHERE j.org_id=? AND ${require("./sendStates").WAITS("j")} AND j.send_on <= ? AND j.created_at <= ?`, [orgId, wokeDay, wokeAt]))
    await require("./autoSend").putAway(orgId, s);
  // A pledge that is late: the person writes, with Resend reminder. `reminders_put_away_at` is what the profile's sentence reads.
  const open = await query(`SELECT id, amount, due_date FROM pledges WHERE org_id=? AND status='open' AND import_id IS NULL AND COALESCE(is_match, false) = false
                              AND (first_overdue_at IS NULL OR next_reminder_at IS NOT NULL)`, [orgId]);
  const od = await require("../pledges/overdueNow").overdueByPledge(query, orgId, open, wokeDay);
  const late = open.filter(p => (od.get(p.id) || {}).overdue).map(p => p.id);
  if (late.length) await run(`UPDATE pledges SET first_overdue_at=COALESCE(first_overdue_at, NOW()), next_reminder_at=NULL, reminders_put_away_at=NOW(), updated_at=NOW() WHERE org_id=? AND id = ANY(?)`, [orgId, late]);
  // A card still failing, whose next email came due meanwhile: a call, not a fortnight of old emails. The call is opened first:
  // a job that stops between the two asks again, and a person has one open thread at most.
  for (const r of await query(`SELECT id, donor_id, amount, interval FROM recurring_subscriptions WHERE org_id=? AND status IN ('past_due','recovering') AND next_dunning_at <= ?`, [orgId, wokeAt])) {
    await openSustainerLapseThread(orgId, r.donor_id, { amount: r.amount != null ? Number(r.amount) : null, interval: r.interval, reason: REASON });
    await run(`UPDATE recurring_subscriptions SET next_dunning_at=NULL, updated_at=NOW() WHERE id=? AND next_dunning_at <= ?`, [r.id, wokeAt]);
  }
}

// WHAT HAPPENED BEFORE RESTORE STARTS NO JOURNEY. The hourly look reads back a fortnight, and compares a group with who it saw
// last. So each is told what there was: one row per person and event, for every journey, one switched on later too (the keep of
// FIX-261, lapsingKnown.js). A person who presses "apply to everyone who qualifies" still chooses for themselves.
// Two keys are left to start: a card about to expire and a membership about to end are still ahead, not old.
const AHEAD = new Set(["card_expiring", "membership_ending"]);
const LOOK_BACK = 365;   // an event before the sleep can come up again after it: a card first charged in vain months ago, tried once more
async function passOverStarts(orgId, lastDay) {
  const J = await import("../../shared/journeyShape.js");
  for (const key of J.SWEEP_TRIGGER_KEYS.filter(k => !AHEAD.has(k))) {
    // Two of them come some days after what they are about.
    const wait = key === "email_engaged_no_gift" ? J.EMAIL_WAIT_DAYS : key === "pledge_late" ? 14 : 0;
    const rows = await rowsOf(orgId, key, T.addDays(lastDay, wait), LOOK_BACK);
    if (rows.length) await run(
      `INSERT INTO journey_start_skips (id, org_id, template_id, donor_id, event_key, reason, on_day, created_by, created_by_name)
       SELECT DISTINCT ON (x.donor_id, x.key) 'jss_' || replace(gen_random_uuid()::text, '-', ''), ?, ?, x.donor_id, x.key, ?, ?, ?, ? FROM unnest(?::text[], ?::text[]) AS x(donor_id, key)
       ON CONFLICT (org_id, template_id, donor_id, event_key) DO NOTHING`,
      [orgId, EVERY, REASON, lastDay, WHO.id, WHO.name, rows.map(r => r.donor_id), rows.map(r => r.event_key)]);
  }
  const GR = require("../groups/groups");
  for (const g of await GR.watchedDynamicGroups(orgId)) await GR.baselineGroup(orgId, g, lastDay);
}
// Of the starts the hourly look found, those that aren't from before Restore.
async function sinceRestore(orgId, rows) {
  if (!rows.length) return rows;
  const old = new Set((await query(`SELECT donor_id, event_key FROM journey_start_skips WHERE org_id=? AND template_id=? AND reason=? AND donor_id = ANY(?)`,
    [orgId, EVERY, REASON, [...new Set(rows.map(r => r.donor_id))]])).map(r => `${r.donor_id}|${r.event_key}`));
  return old.size ? rows.filter(r => !old.has(`${r.donor_id}|${r.event_key}`)) : rows;
}
module.exports = { putAway, registerRows, sinceRestore };
