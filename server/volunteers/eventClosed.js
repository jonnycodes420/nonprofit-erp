// server/volunteers/eventClosed.js · FIX-216 item 5. AN ARCHIVED EVENT TAKES NO NEW VOLUNTEERS.
//
// The same answer server/events/pageOpen.js gives at an event's own doors, for its shifts: only ARCHIVED
// counts (a clean-up shift after the date still takes people), and it is about a visitor or a volunteer
// taking a new place. Staff can still add people, and everybody already on a shift stays on it.
"use strict";

// SQL, for a list or a door that reads volunteer_slots: `s` is the slot's alias.
const SHIFT_EVENT_OPEN = s => `NOT EXISTS (SELECT 1 FROM events ae WHERE ae.id = ${s}.event_id AND ae.org_id = ${s}.org_id AND ae.archived_at IS NOT NULL)`;

// What Archive adds to its answer, from the rows as they stand. "" when the event has no coming shift.
async function archiveWords(query, orgId, eventId, today) {
  const [n] = await query(
    `SELECT COUNT(DISTINCT s.id)::int AS shifts, COUNT(DISTINCT su.person_id)::int AS people
       FROM volunteer_slots s
       LEFT JOIN volunteer_signups su ON su.slot_id = s.id AND su.org_id = s.org_id AND su.status IN ('confirmed','waitlisted')
      WHERE s.org_id = ? AND s.event_id = ? AND s.cancelled_at IS NULL AND s.date >= ?`, [orgId, eventId, today]);
  if (!n.shifts) return "";
  const shifts = n.shifts === 1 ? "Its 1 coming shift takes nobody new." : `Its ${n.shifts} coming shifts take nobody new.`;
  const people = !n.people ? "" : n.people === 1 ? " The 1 person already signed up hasn't been told." : ` The ${n.people} people already signed up haven't been told.`;
  return ` ${shifts}${people}`;
}

module.exports = { SHIFT_EVENT_OPEN, archiveWords };
