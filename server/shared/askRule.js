// server/shared/askRule.js · FIX-125. DOES WHAT IS ABOUT TO GO OUT ASK FOR MONEY?
//
// The rule is shared/asksForGift.js (the editor reads the same file). Here the server reads the SAVED
// email itself, never what a browser said about it. routes/email.js donorMailDecision takes the answer
// as `asks` and refuses a person marked do not ask for money (`do_not_ask`), so a campaign's count, the
// people it opens, a send pressed now, a scheduled one, a journey step and a sequence are one decision.
"use strict";
const reader = () => import("../../shared/asksForGift.js");

// A campaign: its own words and her answer. `asksForGift` stands in for the words when the caller has
// none (the editor's live email, sent with segment-preview).
async function campaignAsks(campaign, { asksForGift = null } = {}) {
  const R = await reader(), c = campaign || {};
  const hasWords = c.email_blocks != null || c.body != null || c.subject != null;
  if (!hasWords && asksForGift === true) return true;
  return R.readAsk({ blocks: c.email_blocks, body: c.body, subject: c.subject, preheader: c.preheader, segment: c.segment }).asks;
}

// Any other email (a journey's template, one sequence email): there is no answer to keep, so what it says decides.
async function emailAsks({ blocks, body, subject, preheader } = {}) {
  return (await reader()).readAsk({ blocks, body, subject, preheader }).asks;
}

// Would this email skip the person at `email`? For the list of what is going out, which must match the send.
async function skipsFor(query, orgId, { email, ...words }) {
  if (!email || !await emailAsks(words)) return false;
  const [m] = await query(`SELECT 1 FROM donors WHERE org_id = ? AND LOWER(email) = LOWER(?) AND do_not_solicit AND deleted_at IS NULL LIMIT 1`, [orgId, email]);
  return !!m;
}

// One sequence email skipped because it asks: said on the person's timeline, once. The sequence carries on.
async function noteSequenceSkip({ orgId, donorId, enrollmentId, stepOrder, name, subject }) {
  await require("../donors/timelineLine").timelineLine({ orgId, donorId, actorId: "system:sequence", actorName: "Steward",
    note: `Not sent: "${String(subject || "an email").slice(0, 120)}" from ${name || "a sequence"}. They are marked do not ask for money, and this email asks. The rest of the sequence carries on.`,
    key: `sequence-no-ask:${enrollmentId}:${stepOrder}`, metadata: { via: "sequence", enrollment_id: enrollmentId, step_order: stepOrder } }).catch(e => console.error("[seq] timeline:", e.message));
}

module.exports = { campaignAsks, emailAsks, skipsFor, noteSequenceSkip };
