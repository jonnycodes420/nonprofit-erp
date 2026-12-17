// server/donors/signalLines.js · SIGNALS-1 item 6. WHAT A PERSON'S TIMELINE SAYS ABOUT THEIR SIGNALS.
//
// The timeline already lists their gifts, pledges, shifts, conversations and mail, each a row of its own. These are the
// signals it had no row for (came, signed up, card declined, thanked, opened, a grant, a lapse), each a sentence
// (shared/signalLines.js) with the row it opens. Where Steward already wrote a line for the same thing ("Came to the
// Gala."), `lineId` names that line, and the screen shows the two as one.
//
// Not here, on purpose: gift.changed and the synced mail and meetings. The first is a change to a record, not something
// with the person (THANKS-1), and is in the gift's own history; the others are already listed.
"use strict";
const SIG = require("../core/signals");
const { query } = require("../../db");

const KINDS = ["event.attended", "event.registered", "recurring.failed", "thanks.sent", "membership.lapsed", "grant.awarded", "email.opened", "survey.answered", "import.landed", "people.merged", "person.deceased"];

async function signalLines(orgId, donorId, today, { limit = 400, kinds = KINDS, since = null } = {}) {
  const [{ signalSentence }, signals, written] = await Promise.all([
    import("../../shared/signalLines.js"),
    SIG.signalsFor(donorId, { orgId, kinds, since, until: today, limit }),
    query(`SELECT i.id, i.note, i.metadata->>'attendee_id' AS attendee, i.metadata->>'via' AS via, i.metadata->>'gift_start_id' AS start, i.metadata->>'response_id' AS response,
                  i.metadata->>'campaign_recipient_id' AS recipient
             FROM interactions i WHERE i.org_id = ? AND i.donor_id = ?
              AND (i.metadata->>'attendee_id' IS NOT NULL OR i.metadata->>'gift_start_id' IS NOT NULL OR i.metadata->>'response_id' IS NOT NULL
                OR i.metadata->>'campaign_recipient_id' IS NOT NULL OR i.note LIKE 'Opened campaign: %' OR i.note LIKE 'Merged "%')`, [orgId, donorId]),
  ]);
  const lineOf = s => {
    const w = written.find(i => (s.kind === "event.attended" && i.attendee === s.sourceId && i.via === "event_attendance")
      || (s.kind === "event.registered" && i.attendee === s.sourceId && i.via === (s.facts.state === "missed" ? "event_attendance" : "event_registration"))
      || (s.kind === "recurring.failed" && i.start === s.sourceId) || (s.kind === "survey.answered" && i.response === s.sourceId)
      || (s.kind === "email.opened" && (i.recipient === s.sourceId || (!i.recipient && i.note === `Opened campaign: ${s.label}`)))
      || (s.kind === "people.merged" && String(i.note).startsWith('Merged "')));
    return w ? w.id : null;
  };
  const out = [], thanked = new Map();
  for (const s of signals) {
    // Somebody who came is on the list because they came: their row does not say they signed up first.
    if (s.kind === "event.registered" && !["registered", "missed"].includes(s.facts.state)) continue;
    // A gift that arrived already marked thanked, by nobody named, is what a file said, not a thank-you Steward saw.
    if (s.kind === "thanks.sent") {
      if (!s.by && !s.told) continue;
      const k = `${s.date}|${s.by || ""}`, had = thanked.get(k);
      if (had) { had.count += 1; continue; }
      thanked.set(k, s); s.count = 1;
    }
    out.push(s);
  }
  return out.map(s => ({ id: s.id, kind: s.kind, date: s.date, sentence: signalSentence(s, today), by: s.kind === "thanks.sent" ? null : s.by, mass: s.kind === "email.opened", count: s.count || 1,
    ref: s.ref || null, lineId: lineOf(s) })).filter(l => l.sentence);
}
module.exports = { signalLines, KINDS };
