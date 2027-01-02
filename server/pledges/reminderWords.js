// server/pledges/reminderWords.js · HONEST-11 item 6. A PLEDGE SAYS WHICH REMINDERS REALLY WENT.
//
// Fleet: a pledge showed "reminder 1/4 sent" while pledge reminders were off. The profile drew min(step + 1, 4) from
// pledges.reminder_step, but the reminder job (server/boot/helpers-7.js processPledgeReminders) moves the step on only
// AFTER a reminder is really sent: the step IS the count sent. With reminders off nothing is sent, so the step stays 0
// and "1/4" was invented. This is the one sentence, from what is on the pledge and the org's switch.
//
// Pure: no database, no clock.
//   { step, enabled, mailOff, failedAt, error, imported, isMatch, asleep, recorded, goes } -> "2 of 4 reminders sent" | "No reminder sent: …"
// `mailOff` is why the org's own mail can't send a reminder now (server/mail/mailPolicy.js orgMailDecision): the
// reminder job waits for it, so nothing went.
"use strict";
const STEPS = 4;   // server/boot/steps-3.js PLEDGE_REMINDER_SCHEDULE_DAYS has four steps

const MAIL_OFF_WORDS = {
  demo_org: "a demo organization sends no email",
  org_emails_disabled: "this organization's emails to donors are off",
  not_onboarded: "emails wait until setup is finished",
};
const day = d => require("../../shared/numbers/orgTime").civilLocale(d, { month: "short", day: "numeric" });
const mailOffWords = reason => MAIL_OFF_WORDS[reason] || "this organization's email can't send now";

function reminderWords({ step, enabled, mailOff, failedAt, error, imported, isMatch, asleep, recorded, goes } = {}) {
  const sent = Math.max(0, Math.min(STEPS, Number(step) || 0));
  const off = enabled === false;
  // FIX-190: counted, and nobody can say the last one went. A later clear no about the next one stands behind it, after " | ".
  const [first, ...rest] = String(error || "").split(" | "), unsure = first.startsWith("unsure: ");
  const last = sent && unsure ? "; the email service didn't confirm the last one" : "";
  const sentWords = `${sent} of ${STEPS} reminders sent${last}`, why = (unsure && rest.length ? rest.join(" | ") : error) || "refused";
  if (failedAt) return `${sent ? sentWords + "; the next" : "No reminder sent: it"} could not go (${String(why)}), so Steward stopped trying`;
  if (imported) return "No reminder: Steward doesn't remind a pledge that came in from a file";
  if (isMatch) return "No reminder: a matching pledge is not reminded";
  // FIX-203: put away when the organization was restored (server/orgs/comeBack.js). Resend reminder still works.
  if (asleep) return `${sent ? sentWords + "; no more go" : "No reminder sent"}: this was already late when your organization came back to Steward. Press Resend reminder to send one`;
  if (off) return sent ? `${sentWords}; pledge reminders are off now, so no more go` : "No reminder sent: pledge reminders are off";
  if (mailOff) return sent ? `${sentWords}; no more go while ${mailOffWords(mailOff)}` : `No reminder sent: ${mailOffWords(mailOff)}`;
  if (!sent && goes) return `No reminder yet: this was recorded on ${day(recorded)}, so the first one can go on ${day(goes)}`;   // FIX-246: firstReminder.js
  if (!sent) return "No reminder sent yet";
  return sent >= STEPS ? `All ${STEPS} reminders sent${last}` : sentWords;
}

module.exports = { reminderWords, mailOffWords, STEPS };
