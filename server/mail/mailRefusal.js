// FIX-48 · A REFUSED SEND IS AN ANSWER, NOT AN OUTAGE.
//
// A pledge reminder Resend refused never advanced its step, so the hourly
// sweep sent it again every hour, forever, and Resend refused it every hour.
// The sweeps treated every "not delivered" alike. There are four kinds, and
// this file is the one place that says which one a result is:
//
//   wait       the ORGANIZATION is not sending right now (mail off, not
//              onboarded, a demo). Nothing is wrong with this send; it goes
//              the day the org's mail is on. Not a failure, not consumed.
//   transient  the provider could not take it right now (5xx, 429, a network
//              error, Steward's own key or From address). Retried later.
//   unsure     asked, and no answer or no confirmation number came back
//              (FIX-190). It may have gone: never said to be sent, and never
//              sent again by itself.
//   permanent  this send will never go: Resend refused it (a 4xx that is about
//              the message, a 422 for an address it will not take), the
//              address hard-bounced or complained, the person is deceased or
//              unsubscribed, or the address is on Steward's permanent block.
//              Marked failed with its reason ONCE and never retried.
//
// Pure, so the suite can prove each arm.

// donorMailDecision / orgMaySendEmail reasons that are about the org, not the
// person. Everything else a decision refuses is about the person: permanent.
// FIX-169: except somebody in the Trash. They can be brought back, so it waits and is never marked failed.
const ORG_WAIT_REASONS = new Set([
  "org_emails_disabled", "not_onboarded", "demo_org", "org_not_found", "org_gate_unreadable", "no_org",
  "donor_mail_off", "staff_mail_off", "billing_mail_off", "not_a_customer",
  "in_trash",
]);

function classifyDecision(reason) {
  if (!reason) return null;
  return ORG_WAIT_REASONS.has(reason) ? "wait" : "permanent";
}

// FIX-90: which kind a provider's answer is lives in server/core/whyNotSent.js, where every product can read it.
const { classifyProviderError, mayHaveGone, UNSURE } = require("../core/whyNotSent");

function reasonText(err) {
  if (!err) return "unknown";
  if (typeof err === "string") return err.slice(0, 300);
  return String(err.message || err.name || "refused").slice(0, 300);
}

// FIX-190: what a saved row says from the moment its email is handed over until the answer is in.
const CUT_OFF = UNSURE + "Steward stopped while this was being sent, so it may have arrived.";

module.exports = { UNSURE, CUT_OFF, mayHaveGone, classifyDecision, classifyProviderError, reasonText, ORG_WAIT_REASONS };
