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
// reason -> [what is so of one person (`lead`), the line in a "won't go" list]. The sentence is `didnt(lead)`. `who` is the name, or "Someone at <name>'s
// email address" when the mark is a housemate's: a mark covers the address, and is never pinned on the wrong person.
const CALL = " You can still call them.", CAN_CALL = new Set(["do_not_ask", "unsubscribed", "unsubscribe"]);   // never of somebody marked do not call
const REFUSED = {
  do_not_ask: [who => `${who} is marked do not ask for money`, "Marked do not ask for money.", "do_not_solicit"],
  do_not_contact: [who => `${who} is marked do not contact`, "Marked do not contact.", "do_not_contact"],
  unsubscribed: [who => `${who} unsubscribed from email`, "Unsubscribed from email.", "do_not_email"],
  deceased: [who => `${who} is marked deceased`, "Marked deceased."],
};
REFUSED.unsubscribe = REFUSED.unsubscribed;
const didnt = lead => `${lead}, so Steward didn't send this.`;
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
    if (!r) { const { why } = require("../core/whyNotSent").whyNotSent({ reason }); out.set(p.id, { reason, sentence: `Steward didn't send this to ${name}. ${why}`, why, lead: why, call: "" }); continue; }
    const other = await housemate(p, r[2]), lead = r[0](other ? `Someone at ${name}'s email address` : name), call = callOf(reason, own);
    out.set(p.id, { reason, sentence: didnt(lead) + call, lead: `${lead}.`, call, why: other ? `Someone at this address: ${r[1][0].toLowerCase()}${r[1].slice(1)}` : r[1] });
  }
  return out;
}
const askRefusal = async (query, orgId, kind, person) => (await askRefusals(query, orgId, kind, [person])).get(person.id) || null;

// The note about a gift somebody started, decided by WHO started it, not only by the address they typed: the person a declined card
// named (`donorId`), and whoever the address is or was (../core/whoseAddress.js follows a merge, the Trash and a new address).
// Somebody in the Trash counts when they are the one named, or when nobody on file is at the address.
// `marked`: do not ask or do not contact is on one of them, or on somebody at an address they have now.
async function startedBy(query, orgId, email, donorId = null) {
  const W = require("../core/whoseAddress"), key = String(email || "").trim().toLowerCase();
  const at = (await W.whose(query, orgId, [key])).get(key) || [], named = donorId ? [...(await W.follow(query, orgId, [donorId])).get(donorId)].pop() : null;
  const ids = [...new Set([...at, ...(named ? [named] : [])])];
  const rows = ids.length ? await query(`SELECT d.id, d.email, d.deceased, d.do_not_contact, d.do_not_email, d.do_not_solicit, d.do_not_call, d.deleted_at FROM donors d
    WHERE d.org_id = ? AND d.id = ANY(?::text[]) AND d.erased_at IS NULL AND NOT EXISTS (SELECT 1 FROM donor_merges m WHERE m.org_id = d.org_id AND m.merged_id = d.id AND m.undone_at IS NULL)`, [orgId, ids]) : [];
  const onFile = rows.filter(p => !p.deleted_at), who = rows.filter(p => !p.deleted_at || p.id === named || !onFile.length);
  const now = [...new Set(who.map(p => String(p.email || "").trim().toLowerCase()).filter(e => e && e !== key))];
  const marked = who.some(p => p.do_not_solicit || p.do_not_contact) || (now.length > 0 && (await query(
    `SELECT 1 FROM donors WHERE org_id = ? AND LOWER(email) = ANY(?::text[]) AND deleted_at IS NULL AND (do_not_solicit OR do_not_contact) LIMIT 1`, [orgId, now])).length > 0);
  return { who, named, now, marked, inTrash: who.some(p => p.deleted_at) };
}
// Null, or { reason, sentence }: said when the note is opened, before anybody types, and again at Send.
async function unfinishedRefusal(query, orgId, email, donorId = null) {
  const { who, named, now, inTrash } = await startedBy(query, orgId, email, donorId), noCall = who.some(p => p.do_not_call);
  const no = (reason, sentence) => ({ reason, sentence: sentence
    || (reason === "do_not_ask" ? `They are marked do not ask for money, and this note asks them to finish a gift, so Steward won't send it. You can still ${noCall ? "" : "call or "}write to them yourself.`
      : `${require("../core/whyNotSent").whyNotSent({ reason: reason === "unsubscribe" ? "unsubscribed" : reason }).why} Steward will not email this address.`) });
  const decide = to => require("../boot/share").ctx.donorMailDecision("gift_unfinished", to, orgId, { personOnly: true, asks: true });
  const said = await decide(email);
  if (!said.send) return no(said.reason);
  // Their own marks, wherever their record is now. One of two at an address being deceased doesn't stop the other's note.
  const own = ownMark({ deceased: who.length > 0 && who.every(p => p.deceased) || who.some(p => p.id === named && p.deceased), do_not_contact: who.some(p => p.do_not_contact),
    do_not_email: who.some(p => p.do_not_email), do_not_solicit: who.some(p => p.do_not_solicit) });
  if (own) return no(own);
  // Then a mark on somebody at the address they have now.
  for (const to of now) {
    const there = await decide(to);
    if (!there.send && MARKS.has(there.reason)) return no(there.reason);
  }
  return inTrash ? no("in_trash", "They are in the Trash, so Steward won't send this. Bring them back first if you want to write to them.") : null;
}

const MARKS = new Set(["do_not_ask", "do_not_contact", "unsubscribed", "unsubscribe"]);
const ownMark = p => (p.deceased ? "deceased" : p.do_not_contact ? "do_not_contact" : p.do_not_email ? "unsubscribed" : p.do_not_solicit ? "do_not_ask" : null);
// The person's own marks, read off their record: for an email that waited, when the address it went to may no longer be theirs.
const ownRefusal = p => {
  const reason = ownMark(p);
  const lead = reason && REFUSED[reason][0](p.name || "This person"), call = callOf(reason, p);
  return reason && { reason, sentence: didnt(lead) + call, lead: `${lead}.`, call, why: REFUSED[reason][1] };
};

// The same refusal, by id, before anything is typed: somebody with no email is answered by their own marks. undefined: nobody here.
async function refusalFor(query, orgId, kind, donorId) {
  const [d] = await query(`SELECT id, name, email, deceased, do_not_solicit, do_not_contact, do_not_email, do_not_call FROM donors WHERE id = ? AND org_id = ? AND deleted_at IS NULL`, [donorId, orgId]);
  return d && (d.email ? await askRefusal(query, orgId, kind, d) : ownRefusal(d));
}

// Does this change to a recurring gift ask for more? A new gift does, and so does one that takes more in a year than today.
// `plan` is the gift as it is ({ cents, interval, status }), null for a new one. When Steward isn't sure, it is an ask.
const RUNNING = new Set(["active", "recovered", "paused", "past_due", "recovering"]);
const inAYear = (cents, interval) => cents * (interval === "year" ? 1 : 12);
function proposalAsks({ kind, cents = null, interval = null, plan = null }) {
  if (kind === "card_update") return false;
  if (kind === "create" || !plan || !RUNNING.has(plan.status) || !(plan.cents > 0)) return true;
  return inAYear(kind === "amount" ? cents : plan.cents, kind === "frequency" ? interval : plan.interval) > inAYear(plan.cents, plan.interval);
}

module.exports = { campaignAsks, emailAsks, skipsFor, noteSequenceSkip, ALWAYS_ASKS, askRefusals, askRefusal, refusalFor, ownRefusal, startedBy, unfinishedRefusal, proposalAsks };
