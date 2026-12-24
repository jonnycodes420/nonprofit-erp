// server/core/signalKinds.js · SIGNALS-1. THE KINDS OF SIGNAL, AND WHAT EACH MAY CARRY.
//
// The list is docs/architecture/products.json "signals" (node scripts/ci/products.js prints it); scripts/ci/products.js --check
// fails when the two differ. A kind not here is refused by signals.js.
//
// `facts` is every fact a kind may carry and its shape. Amounts are whole cents, days are YYYY-MM-DD, and a word
// comes from a short list Steward keeps. Nothing a donor or a colleague typed has a shape here, so it cannot be
// stored: a name, a note or a subject is read from its own row when a screen needs it.
"use strict";

const cents = v => Number.isSafeInteger(v);
const count = v => Number.isSafeInteger(v) && v >= 0;
const day = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v));
const id = v => typeof v === "string" && /^[A-Za-z0-9_:.-]{1,200}$/.test(v);
const flag = v => typeof v === "boolean";
const word = (...list) => v => list.includes(v);
const type = v => typeof v === "string" && /^[a-z][a-z0-9_]{0,40}$/.test(v);

const KINDS = {
  "gift.recorded": { from: "core", facts: { cents, date: day, fundId: id, refundOf: id } },
  "gift.changed": { from: "core", facts: { what: word("edited", "deleted", "restored", "confirmed", "unconfirmed", "refund_undone"), cents, wasCents: cents, giftDate: day, wasGiftDate: day } },
  "pledge.made": { from: "money", facts: { what: word("made", "changed"), cents, date: day, dueDate: day } },
  "recurring.failed": { from: "money", facts: { cents, date: day, monthly: flag, planId: id } },
  "shift.worked": { from: "programs", facts: { hundredths: count, date: day, opportunityId: id, slotId: id } },
  "event.registered": { from: "programs", facts: { eventId: id, places: count, date: day, eventDate: day, state: word("registered", "came", "missed", "other") } },
  "event.attended": { from: "programs", facts: { eventId: id, date: day } },
  "membership.lapsed": { from: "programs", facts: { levelId: id, expiresOn: day, date: day } },
  "grant.awarded": { from: "programs", facts: { cents, date: day, pledgeId: id } },
  "touch.logged": { from: "outreach", facts: { type, date: day } },
  "mail.synced": { from: "outreach", facts: { type: word("email", "meeting"), date: day, inbound: flag } },
  "email.opened": { from: "outreach", facts: { campaignId: id, opened: flag, clicked: flag, via: word("appeal", "newsletter"), date: day } },
  "thanks.sent": { from: "outreach", facts: { giftId: id, date: day } },
  "survey.answered": { from: "outreach", facts: { surveyId: id, date: day } },
  "import.landed": { from: "imports", facts: { gifts: count, cents, date: day } },
  "people.merged": { from: "core", facts: { mergeId: id, date: day } },
  "person.erased": { from: "core", facts: {} },
  "person.deceased": { from: "core", facts: { deceased: flag, date: day } },
};

// The facts as they will be stored, or a thrown reason. A fact left null is left out.
function checkedFacts(kind, facts) {
  const k = KINDS[kind];
  if (!k) throw new Error(`signal: "${kind}" is not on the list in docs/architecture/products.json`);
  const out = {};
  for (const [name, v] of Object.entries(facts || {})) {
    if (v === null || v === undefined) continue;
    if (!k.facts[name]) throw new Error(`signal: ${kind} does not carry "${name}" (server/core/signalKinds.js)`);
    if (!k.facts[name](v)) throw new Error(`signal: ${kind} was given a "${name}" that is not the shape it carries`);
    out[name] = v;
  }
  return out;
}

module.exports = { KINDS, checkedFacts };
