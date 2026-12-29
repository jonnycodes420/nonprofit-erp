// server/pledges/meetingPledges.js · FIX-242. THE PLEDGES THE AFTER-MEETING FORM SAVED, BY PERSON.
//
// The form's key names the meeting, the person and "pledge" (client/src's meetingSave.js, meetingKey). Handed to
// server/outreach/meetingNote.js and meetingMoney.js through the outbox's deps (pledgeWrite.js).
"use strict";
const { query } = require("../db/query");

// Map of donorId → { id, at }: when each was saved, to the microsecond.
async function pledgesFromMeeting(orgId, eventId, people) {
  const rows = await query(`SELECT id, donor_id, created_at::text AS at FROM pledges WHERE org_id=? AND idempotency_key = ANY(?::text[]) AND donor_id = ANY(?::text[])`,
    [orgId, people.map(d => `meeting:${eventId}:${d}:pledge`), people]);
  return new Map(rows.map(p => [p.donor_id, p]));
}

module.exports = { pledgesFromMeeting };
