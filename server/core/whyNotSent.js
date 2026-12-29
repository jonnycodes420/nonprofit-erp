// server/core/whyNotSent.js · FIX-90 item 2. WHEN STEWARD CAN'T SEND, IT SAYS WHY.
//
// "Steward could not send it just now" was one line for five different facts: email off for the organization, no mail
// service on this server, an address Steward never mails, a person who asked not to be mailed, and the mail service
// refusing it. Only the last is worth trying again. Every send a person presses says which one it was, from here.
//
// `reason` is what donorMailDecision / orgMaySendEmail answered; `error` is what a Resend send returned (or threw).
"use strict";

// Why an ORGANIZATION sends nothing, a sentence each (server/mail/mailPolicy.js decides which).
const REASON_SENTENCE = {
  onboarding_sequence_off: "Steward does not send an automated onboarding series.",
  not_onboarded: "Email turns on once your donor file is in.",
  org_emails_disabled: "Email is switched off for this organization.",
  demo_org: "This is a demonstration organization, so it never sends email.",
  not_a_customer: "This organization is a demo, an internal test or a fixture, so Steward sends it no billing mail.",
  org_not_found: "This organization could not be found, so nothing was sent.",
  org_gate_unreadable: "Steward could not check this organization's email setting, so nothing was sent.",
  staff_mail_off: "Staff mail is switched off for this organization, so Steward sends its staff nothing automatic.",
  billing_mail_off: "Billing mail is switched off for this organization.",
};

// Provider error names that are Steward's own configuration, not this message.
const OUR_CONFIG = new Set(["missing_api_key", "invalid_api_key", "restricted_api_key", "invalid_from_address", "invalid_access"]);

// `err` is the `error` a Resend send returned (or the proxy's own refusal).
function classifyProviderError(err) {
  if (!err) return null;
  const name = String(err.name || "");
  if (name === "org_mail_off") return "wait";
  if (name === "blocked_address") return "permanent";
  // SEND-GATE-1: this person's automatic emails are off. The message is kept
  // on their profile with a Send button; no sweep tries it again.
  if (name === "auto_email_off") return "permanent";
  if (OUR_CONFIG.has(name)) return "transient";
  const code = Number(err.statusCode || err.status || 0);
  if (code === 429 || code >= 500 || !code) return "transient";
  if (code === 401 || code === 403) return "transient";
  return code >= 400 ? "permanent" : "transient";
}

const OFF = new Set(["org_emails_disabled", "staff_mail_off", "not_onboarded"]);   // off, and Settings is where that is read
const PERSON = {
  no_email: "They have no email address on file.",
  in_trash: "They are in the Trash. Bring them back first if you want to write to them.",   // FIX-169
  nobody_found: "Steward can't find this person any more.",
  deceased: "They are marked deceased.",
  do_not_contact: "They are marked do not contact.",
  unsubscribed: "They unsubscribed from your email.",
  bounced: "Their address bounced, so nothing sent there arrives.",
  complained: "They marked an earlier email as spam, so Steward doesn't mail that address.",
  sample_donor: "They are a sample person, so there is no mailbox to send to.",
  blocked_address: "Steward never sends to that address.",
};
const NO_SERVICE = "Email is not set up on this server.";
const REFUSED = "The email service refused it, and would again.";
const PROVIDER = "The email service did not take it just now.";

// The reason word behind a provider answer: the gate's own refusal travels as an error named org_mail_off.
function reasonOf(error) {
  if (!error) return null;
  const name = String(error.name || ""), msg = String(error.message || "");
  if (name === "org_mail_off" || /^org_mail_off:/.test(msg)) return msg.replace(/^org_mail_off:\s*/, "") || "org_emails_disabled";
  if (name === "blocked_address" || /^blocked_address:/.test(msg)) return "blocked_address";
  if (name === "auto_email_off") return "automatic_off";
  if (name === "no_provider" || name === "missing_api_key") return "no_provider";
  return classifyProviderError(error) === "permanent" ? "provider_refused" : "provider";
}
// { reason, why, off, again }: the word, its sentence, whether it is email being off, and whether trying again can help.
function whyNotSent({ reason = null, error = null } = {}) {
  const r = reason || reasonOf(error) || "provider";
  const why = r === "provider" ? PROVIDER : r === "provider_refused" ? REFUSED : r === "no_provider" ? NO_SERVICE
    : REASON_SENTENCE[r] || PERSON[r] || "Automatic email to them is off.";
  return { reason: r, why, off: OFF.has(r), again: r === "provider" };
}
// The whole sentence for a press that did not send: why, then what happened, then what to do when there is something.
function notSentSentence(what, about) {
  const w = whyNotSent(about);
  return `${w.why} ${what} was not sent.${w.again ? " Try again in a minute." : ""}`;
}

const IN_TRASH = "They are in the Trash.";   // FIX-169: beside a name, on a list of who won't get it

module.exports = { IN_TRASH, whyNotSent, notSentSentence, reasonOf, REASON_SENTENCE, classifyProviderError };
