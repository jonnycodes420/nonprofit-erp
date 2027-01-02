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
const orgTime = require("../../shared/numbers/orgTime");
const { spokenFirst } = require("../../shared/spokenName.cjs");

const KEY_PREFIX = "vol:place:";
// SQL: the person the draft is for still has the place, on a shift that has not passed. One `?`: today.
const PLACE_LIVE = md => `(${md}.milestone_key NOT LIKE '${KEY_PREFIX}%' OR EXISTS (SELECT 1 FROM volunteer_signups psu
   JOIN volunteer_slots ps ON ps.id = psu.slot_id AND ps.org_id = psu.org_id
   WHERE psu.org_id = ${md}.org_id AND psu.id = substring(${md}.milestone_key from ${KEY_PREFIX.length + 1})
     AND psu.status = 'confirmed' AND ps.cancelled_at IS NULL AND ps.date >= ?))`;

const dayWords = iso => new Date(`${String(iso).slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });

async function signupRow(orgId, signupId) {
  const [r] = await query(
    `SELECT su.id, su.person_id, su.slot_id, d.name, d.email, s.date, s.start_time, s.end_time, s.created_by,
            COALESCE(s.name, o.name) AS shift_name, COALESCE(s.venue, o.location) AS venue, s.location_detail, vr.name AS role_name
       FROM volunteer_signups su
       JOIN donors d ON d.id = su.person_id AND d.org_id = su.org_id
       JOIN volunteer_slots s ON s.id = su.slot_id AND s.org_id = su.org_id
       JOIN volunteer_opportunities o ON o.id = s.opportunity_id AND o.org_id = s.org_id
       LEFT JOIN volunteer_slot_roles vr ON vr.id = su.role_id
      WHERE su.id = ? AND su.org_id = ?`, [signupId, orgId]);
  return r || null;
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

// Who answers for the shift today: whoever made it, while they are staff who have Tasks; else the first admin.
async function ownerOf(orgId, createdBy) {
  const [u] = await query(
    `SELECT id, name, email FROM users WHERE org_id = ? AND deactivated_at IS NULL
        AND (role = 'admin' OR (id = ? AND COALESCE(role, '') NOT IN ('volunteer_coordinator', 'viewer')))
      ORDER BY (id = ?) DESC, created_at LIMIT 1`, [orgId, createdBy || "", createdBy || ""]);
  return u || null;
}

async function taskFor(orgId, gone, next, who) {
  const what = gone.role_name ? `${gone.shift_name} (${gone.role_name})` : gone.shift_name;
  let title = `${gone.name} can't make ${what} on ${dayWords(gone.date)}.`;
  if (next) title += next.email ? ` ${next.name} came off the waiting list into the place and hasn't been told.`
    : ` ${next.name} came off the waiting list into the place. ${next.name} has no email on file.`;
  const [o] = await query("SELECT timezone FROM orgs WHERE id = ?", [orgId]);
  const owner = await ownerOf(orgId, gone.created_by);
  await run(
    `INSERT INTO tasks (id,org_id,title,due,priority,type,done,donor_id,assigned_to,assigned_to_name,created_by,created_by_name)
     VALUES (?,?,?,?,'medium','volunteer',0,?,?,?,?,?)`,
    [newId("t"), orgId, title, orgTime.orgToday(o || {}), gone.person_id, owner ? owner.id : null,   // ORG_TZ_SEAM_OK
     owner ? owner.name || owner.email || "" : null, who.id, who.name]);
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

module.exports = { afterCancel, staffWords, PLACE_LIVE, KEY_PREFIX, signupRow };
