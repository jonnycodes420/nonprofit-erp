// server/volunteers/placeFreed.js · FIX-216 items 2 and 3. A PLACE WAS GIVEN UP.
//
//   · A volunteer who cancels makes one task for staff, due today.
//   · Whoever came off the waiting list into the place gets a DRAFT in Volunteers, To send, after a
//     volunteer's cancel and a staff one alike. Steward never sends it.
//
// Both are written after the cancel is saved: if they fail the person is still off the shift, and the
// failure is logged. One draft per sign-up (the vol: key). The draft is set aside when it stops being
// true (PLACE_LIVE, read by server/volunteers/toSend.js).
"use strict";
const { query, run } = require("../db/query");
const { newId } = require("../shared/newId");
const { answersFor } = require("../core/orgRow");
const { peopleById } = require("../core/peopleById");
const { spokenFirst } = require("../../shared/spokenName.cjs");

const KEY_PREFIX = "vol:place:";
// Tasks are another product's: its one opener for a thing that needs a person, given at mount.
let deps = null;
const use = d => { deps = d; };
// SQL: the person the draft is for still has the place, on a shift that has not passed. One `?`: today.
const PLACE_LIVE = md => `(${md}.milestone_key NOT LIKE '${KEY_PREFIX}%' OR EXISTS (SELECT 1 FROM volunteer_signups psu
   JOIN volunteer_slots ps ON ps.id = psu.slot_id AND ps.org_id = psu.org_id
   WHERE psu.org_id = ${md}.org_id AND psu.id = substring(${md}.milestone_key from ${KEY_PREFIX.length + 1})
     AND psu.status = 'confirmed' AND ps.cancelled_at IS NULL AND ps.date >= ?))`;

const dayWords = iso => new Date(`${String(iso).slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });

async function signupRow(orgId, signupId) {
  const [r] = await query(
    `SELECT su.id, su.person_id, su.slot_id, s.date, s.start_time, s.end_time, s.created_by,
            COALESCE(s.name, o.name) AS shift_name, COALESCE(s.venue, o.location) AS venue, s.location_detail, vr.name AS role_name
       FROM volunteer_signups su
       JOIN volunteer_slots s ON s.id = su.slot_id AND s.org_id = su.org_id
       JOIN volunteer_opportunities o ON o.id = s.opportunity_id AND o.org_id = s.org_id
       LEFT JOIN volunteer_slot_roles vr ON vr.id = su.role_id
      WHERE su.id = ? AND su.org_id = ?`, [signupId, orgId]);
  if (!r) return null;
  const [d] = await peopleById(query, orgId, "d.name, d.email, d.erased_at", [r.person_id]);
  return d && !d.erased_at ? { ...r, name: d.name, email: d.email } : null;
}

async function draftFor(orgId, p, who) {
  const VS = await import("../../shared/volunteerShifts.js");
  const where = [p.venue, p.location_detail].filter(Boolean).join(", ");
  const what = p.role_name ? `${p.shift_name} (${p.role_name})` : p.shift_name;
  const body = `Hi ${spokenFirst(p.name) || p.name}, a place opened up and you're now confirmed for ${what} on ${dayWords(p.date)}, ${VS.timeRangeWords(p.start_time, p.end_time)}${where ? `, at ${where}` : ""}. If you can't come after all, please tell us and we'll offer it to the next person.`;
  await run(
    `INSERT INTO milestone_drafts (id,org_id,donor_id,milestone_key,subject,body,status,words_rule,source,slot_id,created_by,created_by_name)
     VALUES (?,?,?,?,?,?,'pending_review',1,'volunteer_message',?,?,?)
     ON CONFLICT (org_id, milestone_key) WHERE milestone_key LIKE 'vol:%' DO NOTHING`,
    [newId("md"), orgId, p.person_id, KEY_PREFIX + p.id, `You have a place on ${p.shift_name}`, body, p.slot_id, who.id, who.name]);
}

async function taskFor(orgId, gone, next, who) {
  const what = gone.role_name ? `${gone.shift_name} (${gone.role_name})` : gone.shift_name;
  let title = `${gone.name} can't make ${what} on ${dayWords(gone.date)}.`;
  if (next) title += next.email ? ` ${next.name} came off the waiting list into the place and hasn't been told.`
    : ` ${next.name} came off the waiting list into the place. ${next.name} has no email on file.`;
  // Who answers for the shift today: whoever made it, else the first admin.
  await deps.openAdminTask(orgId, { title, donorId: gone.person_id, assignee: await answersFor(query, orgId, gone.created_by), actorId: who.id, actorName: who.name });
}

// `cancelled` is cancelSignUp's answer. `task` is true only for a volunteer giving up a confirmed place.
// Answers what happened to the person who got the place: null, { name, email, drafted }.
async function afterCancel({ orgId, signupId, cancelled, who, task = false }) {
  let next = null, drafted = false;
  try {
    next = cancelled.promoted ? await signupRow(orgId, cancelled.promoted.signupId) : null;
    if (next && next.email) { await draftFor(orgId, next, who); drafted = true; }
  } catch (e) { console.error("[volunteer] place draft:", e.message); }
  try {
    if (task) { const gone = await signupRow(orgId, signupId); if (gone) await taskFor(orgId, gone, next, who); }
  } catch (e) { console.error("[volunteer] place task:", e.message); }
  return next ? { name: next.name, email: next.email || null, drafted } : null;
}

// The staff screen's sentence after a cancel that moved somebody up.
const staffWords = (who, promoted, next) => `${who} is off this shift. ${promoted.name} came off the waiting list into the place. `
  + (next && next.drafted ? "Steward has not written to them: a message is waiting in Volunteers, To send."
    : next && !next.email ? `${promoted.name} has no email on file, so telling them is yours.`
    : "Steward has not written to them: telling them is yours.");

module.exports = { use, afterCancel, staffWords, PLACE_LIVE, KEY_PREFIX, signupRow };
