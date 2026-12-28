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

// FIX-159 item 4 · AN ASK A PERSON PRESSES SEND ON, whatever its words: a reconnect note and a proposed gift ask for
// money the person has not given or promised. Every mark stops them, before anything is saved, and says why.
const ALWAYS_ASKS = new Set(["reconnect", "recurring_proposal", "gift_unfinished"]);   // the note about a gift they started asks them to finish it
// reason -> [the sentence for one person, the line in a "won't go" list]. `who` is the name, or "Someone at <name>'s
// email address" when the mark is a housemate's: a mark covers the address, and is never pinned on the wrong person.
const CALL = " You can still call them.", CAN_CALL = new Set(["do_not_ask", "unsubscribed", "unsubscribe"]);   // never of somebody marked do not call
const REFUSED = {
  do_not_ask: [who => `${who} is marked do not ask for money, so Steward didn't send this.`, "Marked do not ask for money.", "do_not_solicit"],
  do_not_contact: [who => `${who} is marked do not contact, so Steward didn't send this.`, "Marked do not contact.", "do_not_contact"],
  unsubscribed: [who => `${who} unsubscribed from email, so Steward didn't send this.`, "Unsubscribed from email.", "do_not_email"],
  deceased: [who => `${who} is marked deceased, so Steward didn't send this.`, "Marked deceased."],
};
REFUSED.unsubscribe = REFUSED.unsubscribed;
const callOf = (reason, p) => (CAN_CALL.has(reason) && !p.do_not_call && !p.do_not_contact ? CALL : "");
// Map(person id -> { reason, sentence, why }) for the people this ask can't go to. `people` are { id, name, email }.
// Asked of the person, not the organization (`personOnly`): email being off is the send's own answer, as before.
async function askRefusals(query, orgId, kind, people) {
  const out = new Map(), withEmail = people.filter(p => p.email);
  if (!withEmail.length) return out;
  const said = await require("../boot/share").ctx.donorMailDecisions(kind, withEmail, orgId, { personOnly: true, asks: true });
  const no = withEmail.filter(p => !said.get(p.id).send);
  if (!no.length) return out;
  const marks = new Map((await query(`SELECT id, do_not_solicit, do_not_contact, do_not_email, do_not_call FROM donors WHERE org_id = ? AND id = ANY(?)`, [orgId, no.map(p => p.id)])).map(r => [r.id, r]));
  // Whose mark it is, only when a mark (not the stopped-address list) is what refused.
  const housemate = async (p, col) => col && !(marks.get(p.id) || {})[col] && (await query(
    `SELECT 1 FROM donors WHERE org_id = ? AND LOWER(email) = LOWER(?) AND id <> ? AND ${col} AND deleted_at IS NULL LIMIT 1`, [orgId, p.email, p.id])).length > 0;
  for (const p of no) {
    const reason = said.get(p.id).reason, r = REFUSED[reason], name = p.name || p.email, own = marks.get(p.id) || {};
    if (!r) { const { why } = require("../core/whyNotSent").whyNotSent({ reason }); out.set(p.id, { reason, sentence: `Steward didn't send this to ${name}. ${why}`, why }); continue; }
    const other = await housemate(p, r[2]);
    out.set(p.id, { reason, sentence: r[0](other ? `Someone at ${name}'s email address` : name) + callOf(reason, own), why: other ? `Someone at this address: ${r[1][0].toLowerCase()}${r[1].slice(1)}` : r[1] });
  }
  return out;
}
const askRefusal = async (query, orgId, kind, person) => (await askRefusals(query, orgId, kind, [person])).get(person.id) || null;

// The note about a gift somebody started. Their email may match nobody on file, so it is asked by address. Null, or
// { reason, sentence }: said when the note is opened, before anybody types, and again at Send.
async function unfinishedRefusal(query, orgId, email) {
  const said = await require("../boot/share").ctx.donorMailDecision("gift_unfinished", email, orgId, { personOnly: true, asks: true });
  if (said.send) return null;
  if (said.reason !== "do_not_ask") return { reason: said.reason, sentence: `${require("../core/whyNotSent").whyNotSent({ reason: said.reason === "unsubscribe" ? "unsubscribed" : said.reason }).why} Steward will not email this address.` };
  const [c] = await query(`SELECT bool_or(do_not_call) AS no FROM donors WHERE org_id = ? AND LOWER(email) = LOWER(?) AND deleted_at IS NULL`, [orgId, email]);
  return { reason: said.reason, sentence: `They are marked do not ask for money, and this note asks them to finish a gift, so Steward won't send it. You can still ${c && c.no ? "" : "call or "}write to them yourself.` };
}

// The person's own marks, read off their record: for an email that waited, when the address it went to may no longer be theirs.
const ownRefusal = p => {
  const reason = p.deceased ? "deceased" : p.do_not_contact ? "do_not_contact" : p.do_not_email ? "unsubscribed" : p.do_not_solicit ? "do_not_ask" : null;
  return reason && { reason, sentence: REFUSED[reason][0](p.name || "This person") + callOf(reason, p), why: REFUSED[reason][1] };
};

// Does this change to a recurring gift ask for more? A new gift does, and so does one that takes more in a year than today.
// `plan` is the gift as it is ({ cents, interval, status }), null for a new one. When Steward isn't sure, it is an ask.
const RUNNING = new Set(["active", "recovered", "paused", "past_due", "recovering"]);
const inAYear = (cents, interval) => cents * (interval === "year" ? 1 : 12);
function proposalAsks({ kind, cents = null, interval = null, plan = null }) {
  if (kind === "card_update") return false;
  if (kind === "create" || !plan || !RUNNING.has(plan.status) || !(plan.cents > 0)) return true;
  return inAYear(kind === "amount" ? cents : plan.cents, kind === "frequency" ? interval : plan.interval) > inAYear(plan.cents, plan.interval);
}

module.exports = { campaignAsks, emailAsks, skipsFor, noteSequenceSkip, ALWAYS_ASKS, askRefusals, askRefusal, ownRefusal, unfinishedRefusal, proposalAsks };
