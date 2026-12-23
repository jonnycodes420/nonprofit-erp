// server/volunteers/sameShift.js · FIX-87 item 6. THE SAME SHIFT TWICE ASKS FIRST.
//
// The fleet logged one person, one day and one number of hours twice, and the hours were counted twice with no
// question. A gift that matches one on file has asked since SAFE-5; hours now do too. The entry answers 409 with
// the question and the form sends it again with `confirmSame: true` once she says it is another shift, as
// longHours.js does for a long one. Never blocked outright: two 3-hour shifts in one day are real.
"use strict";
const { query } = require("../db/query");

// Same person, same day, same hours. A shift with a different opportunity, or clock times that don't overlap the
// one on file, is plainly another shift and isn't asked about.
async function sameShiftQuestion(orgId, person, shift, body) {
  if (body && body.confirmSame === true) return null;
  const rows = await query(
    `SELECT s.id, s.role, s.opportunity_id, s.start_time, s.end_time, s.created_by_name, o.name AS opportunity
       FROM volunteer_shifts s LEFT JOIN volunteer_opportunities o ON o.id = s.opportunity_id AND o.org_id = s.org_id
      WHERE s.org_id = ? AND s.person_id = ? AND LEFT(s.date::text, 10) = ? AND ROUND(s.hours * 100) = ?
      ORDER BY s.created_at, s.id`, [orgId, person.id, shift.date, shift.hundredths]);
  const apart = s => (s.opportunity_id && shift.opportunityId && s.opportunity_id !== shift.opportunityId)
    || (s.start_time && s.end_time && shift.startTime && shift.endTime && (shift.startTime >= s.end_time || shift.endTime <= s.start_time));
  const hit = rows.find(s => !apart(s));
  if (!hit) return null;
  const { displayDate } = await import("../../shared/displayDate.js");
  const h = shift.hundredths / 100, hours = `${h} ${h === 1 ? "hour" : "hours"}`;
  const what = hit.opportunity || hit.role;
  const sentence = `${person.name} already has ${hours} on ${displayDate(shift.date)}${what ? ` (${what})` : ""}. Is this another shift?`;
  return { error: sentence, code: "same_shift", sentence, shiftId: hit.id, yes: "Yes, another shift", no: "Don't add it" };
}

// Everything one entry asks before it saves: too long to be one shift (longHours.js), or on file already. The same form
// sent twice (`key`) is one entry, answered as before, never asked about.
async function shiftQuestion(orgId, person, shift, key, body) {
  const long = require("./longHours").longHoursQuestion(shift.hundredths, body);
  if (long) return long;
  if (key && (await query("SELECT id FROM volunteer_shifts WHERE org_id = ? AND import_key = ?", [orgId, key])).length) return null;
  return sameShiftQuestion(orgId, person, shift, body);
}

module.exports = { shiftQuestion };
