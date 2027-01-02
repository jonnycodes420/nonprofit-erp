// server/volunteers/ownPage.js · FIX-216 item 1. WHAT A VOLUNTEER DOES ON THEIR OWN PAGE.
//
// /volunteer/me was folded into Your page and its three forms were left behind. The work each did is here,
// called by both addresses: giving up a place, signing the waiver and adding hours. Who it is comes from
// the link or the session, never from the form.
"use strict";
const crypto = require("crypto");
const { query, run } = require("../db/query");
const { newId } = require("../shared/newId");
const orgTime = require("../../shared/numbers/orgTime");
const PLACE = require("./placeFreed");

// What only routes/volunteerScheduling.js holds, given at mount.
let deps = null;
const use = d => { deps = d; };
let VS = null;
const ready = import("../../shared/volunteerShifts.js").then(m => { VS = m; });

const WHO = { id: "system:your-page", name: "The volunteer, from their own page" };
// A WAIVER'S OWN WORDS. An org that changes its waiver text does not silently change what past volunteers signed.
const DEFAULT_WAIVER = `I am taking part as a volunteer of my own free will. I will follow the organization's instructions and safety directions. I understand that volunteering may involve physical activity and I confirm I am fit to take part. I agree that the organization may contact me about the shifts I have signed up for.`;

// "Tuesday, January 5 · 9am to 12pm", as the sign-up page says it.
function whenWords(date, start, end) {
  const day = new Date(`${String(date).slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
  const time = VS ? VS.timeRangeWords(start, end) : "";
  return time ? `${day} · ${time}` : day;
}

const todayOf = async orgId => orgTime.orgToday((await query("SELECT timezone FROM orgs WHERE id=?", [orgId]))[0] || {});   // ORG_TZ_SEAM_OK

// "off", "checked_in" or null (not theirs, already off, or the shift has passed).
async function giveUp(orgId, personId, signupId) {
  const [su] = await query(
    `SELECT su.id, su.status, su.checked_in_at FROM volunteer_signups su JOIN volunteer_slots s ON s.id = su.slot_id AND s.org_id = su.org_id
      WHERE su.id = ? AND su.org_id = ? AND su.person_id = ? AND su.status IN ('confirmed','waitlisted') AND s.date >= ?`,
    [String(signupId || ""), orgId, personId, await todayOf(orgId)]);
  if (!su) return null;
  if (su.checked_in_at) return "checked_in";
  const r = await deps.cancelSignUp(orgId, su.id, { by: "the volunteer" });
  if (!r.ok) return null;   // pressed twice: the first press wrote the task
  await PLACE.afterCancel({ orgId, signupId: su.id, cancelled: r, who: WHO, task: su.status === "confirmed" });
  return "off";
}

async function addHours(orgId, personId, body) {
  const VH = await import("../../shared/volunteerHours.js");
  const v = VH.validateShift(body || {});
  if (!v.ok) return false;
  const before = await deps.volunteerSummary(orgId, personId);
  await deps.insertShift(orgId, personId, v.shift, { via: "self", who: WHO });
  await deps.noteMilestone(orgId, personId, before.hundredths);
  return true;
}

async function waiverText(orgId) {
  const [o] = await query("SELECT volunteer_waiver_text FROM orgs WHERE id=?", [orgId]);
  return (o && o.volunteer_waiver_text) || DEFAULT_WAIVER;
}

async function needsWaiver(orgId, personId, shifts, today) {
  if (!shifts.some(s => s.requires_waiver)) return false;
  const c = (await deps.credentialsFor(orgId, [personId], today)).get(personId) || {};
  return !c.waiver || !c.waiver.ok;
}

async function signWaiver(orgId, personId, signature, ip) {
  const name = String(signature || "").trim().slice(0, 200);
  if (!name) return false;
  const text = await waiverText(orgId);
  const today = await todayOf(orgId);
  // A WAIVER SIGNED ONLINE EXPIRES IN A YEAR: the interval an org can change without losing the record,
  // and an expiry that is never set is a waiver nobody revisits.
  const expires = `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`;
  await run(`UPDATE volunteer_credentials SET superseded_at=NOW()
              WHERE org_id=? AND person_id=? AND kind='waiver' AND superseded_at IS NULL`, [orgId, personId]);
  await run(
    `INSERT INTO volunteer_credentials (id,org_id,person_id,kind,signed_on,expires_on,signature_name,signature_ip,waiver_text_sha256,created_by,created_by_name)
     VALUES (?,?,?,'waiver',?,?,?,?,?,?,?)`,
    [newId("vc"), orgId, personId, today, expires, name, String(ip || "").slice(0, 60),
     crypto.createHash("sha256").update(text).digest("hex"), "system:volunteer-waiver", "The volunteer, from their own page"]);
  return true;
}

// The waiver page's card. `esc` is the page shell's own escaper; `hidden` is the form's hidden fields.
async function waiverCard(orgId, { esc, action, hidden = "" }) {
  const text = await waiverText(orgId);
  return `<div class="card">
      <h1>Waiver</h1>
      <p>${esc(text).replace(/\n/g, "<br>")}</p>
      <form method="post" action="${esc(action)}">${hidden}
        <label for="sn">Type your full name to sign</label><input id="sn" name="signature" required maxlength="200" autocomplete="name">
        <button class="btn" type="submit">I agree</button>
      </form>
      <p class="small" style="margin-top:12px">Steward records your name, today's date and these exact words. Nothing else.</p>
    </div>`;
}

module.exports = { use, ready, giveUp, addHours, needsWaiver, signWaiver, waiverCard, whenWords };
