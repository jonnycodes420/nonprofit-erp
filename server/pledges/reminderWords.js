// server/pledges/reminderWords.js · HONEST-11 item 6. A PLEDGE SAYS WHICH REMINDERS REALLY WENT.
//
// Fleet: a pledge showed "reminder 1/4 sent" while pledge reminders were off. The profile drew min(step + 1, 4) from
// pledges.reminder_step, but the reminder job (server/boot/helpers-7.js processPledgeReminders) moves the step on only
// AFTER a reminder is really sent: the step IS the count sent. With reminders off nothing is sent, so the step stays 0
// and "1/4" was invented. This is the one sentence, from what is on the pledge and the org's switch.
//
// Pure: no database, no clock.
//   { step, enabled, failedAt, error, imported, isMatch } -> "2 of 4 reminders sent" | "No reminder sent: …"
"use strict";
const STEPS = 4;   // server/boot/steps-3.js PLEDGE_REMINDER_SCHEDULE_DAYS has four steps

function reminderWords({ step, enabled, failedAt, error, imported, isMatch } = {}) {
  const sent = Math.max(0, Math.min(STEPS, Number(step) || 0));
  const off = enabled === false;
  const sentWords = `${sent} of ${STEPS} reminders sent`;
  if (failedAt) return `${sent ? sentWords + "; the next" : "No reminder sent: it"} could not go (${String(error || "refused")}), so Steward stopped trying`;
  if (imported) return "No reminder: Steward doesn't remind a pledge that came in from a file";
  if (isMatch) return "No reminder: a matching pledge is not reminded";
  if (off) return sent ? `${sentWords}; pledge reminders are off now, so no more go` : "No reminder sent: pledge reminders are off";
  if (!sent) return "No reminder sent yet";
  return sent >= STEPS ? `All ${STEPS} reminders sent` : sentWords;
}

module.exports = { reminderWords, STEPS };
