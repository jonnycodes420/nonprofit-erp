// routes/volunteerScheduling.js — VOL-1. THE THINGS A COORDINATOR DOES EVERY WEEK.
//
// Steward already knew who volunteered and how many hours they had given
// (BUILD-98, FIX-1). What it could not do is the job: put a shift on a page,
// let people sign up for it, tell them when it is, know who turned up, and
// keep a waiver from quietly lapsing. That is this file.
//
// ── THE FOUR NOUNS, AND WHY THEY ARE FOUR ────────────────────────────────
//   OPPORTUNITY  a standing thing to do        "Saturday harbour clean-up"
//   SLOT         one dated occurrence of it    "Sat 4 Oct, 9am to 1pm, 8 places"
//   SIGN-UP      one person on one slot        confirmed | waitlisted | cancelled
//   SHIFT        hours that were WORKED        the BUILD-98 volunteer_shifts row
// A slot becomes a shift at CHECK-OUT and never before. A sign-up nobody
// attended is not hours anybody gave, and a tool that counts it as hours is a
// tool whose grant report is a lie.
//
// ── WHAT THIS FILE REFUSES ───────────────────────────────────────────────
//   · Capacity is decided inside a TRANSACTION with the count re-read under a
//     lock, never by an if-statement over a number a page read a minute ago.
//     The failure mode of every volunteer tool is twelve confirmations for
//     eight places and four people finding out at the door.
//   · A public page never reveals who else signed up. A volunteer list is a
//     list of names, addresses and availability, and it is not public because
//     the shift is.
//   · NOTHING IS SENT that the org did not turn on. Shift reminders are OFF
//     by default per org, and the demo org never sends at all.
//   · An hour milestone writes a DRAFT for the coordinator. It does not thank
//     anybody. The line that is never crossed.
const SL = require("../server/mail/surveyLinks");   // SURVEY-1: the volunteer follow-up link
const ADDR = require("../server/volunteers/address");   // FIX-306: an opportunity's public address, and who it opens
const ONE = require("../shared/numbers/oneDraft"), orgTime = require("../shared/numbers/orgTime");   // FIX-70 item 3: one hours letter a person; CAL-1: weekly repeat of a shift (civil days)
const express = require("express");
const PM = require("../server/shared/personMatch");   // WIRE-1 rule 1: one record per person
const { newId, randomHex } = require("../server/shared/newId");   // IDS-1: every new row id is prefix + 20 hex
const HR = require("../server/volunteers/hoursReport");   // FLOWS-4: the Hours report, one row per entry
const TO_SEND = require("../server/volunteers/toSend");   // SENDS-2: To send's age rules and its send plan
const ONCE = require("../server/core/oneSend"); const SEND_PLAN = require("../server/mail/sendPlan");   // SENDS-2: more than one person needs the list she saw
const routers = { r0: express.Router() };

// FEEL-1: the one count of a shift's people (scheduleRows' footer), for the
// Calendar too; set when the routes mount.
const SCHEDULE = { rows: null };
function mount(ctx) {
const {
  actor, checkWriteAccess, crypto, donateLimiter, escapeHtml, insertShift, markVolunteer, requireAdmin,
  orgToday, orgTz, publicAppUrl, query, requireAuth, resolveOrgBrandTheme, run, uuid,
  volunteerSummary, withTransaction, queryTx, runTx, wrap, maybeStartJourneyFromServer, orgMaySendEmail, donorMailDecision, resend,
  displayNameCase, donorFacingOrgName, supporterSession, sendDraft, openCareThread,
} = ctx;
const SERVED_RULE = require("../shared/numbers/served");   // VOL-3 item 4: hours count on or before today
const VSTATUS = require("../shared/numbers/volunteerStatus");   // VOL-3 item 1: Active, Paused, Former

let app = routers.r0;

// The pure half. Loaded the same way every other ESM module in this codebase
// is: a promise set at boot, awaited before the first read.
let VS = null;
const VS_READY = import("../shared/volunteerShifts.js").then(m => { VS = m; return m; });
// EVENTS-1 — the public shell moved to shared/publicPage.js so the event
// registration page wears the SAME brand band, cards and 16px inputs. One
// renderer, two surfaces; `footer` is the only thing that differs.
let PP = null;
const PP_READY = import("../shared/publicPage.js").then(m => { PP = m; return m; });
const publicPage = opts => PP.publicPage({ footer: "Volunteer scheduling by Steward.", ...opts });
// Every route that renders a public page awaits THIS, not VS_READY alone: the
// shell arrives by dynamic import like the shape module does, and a request
// landing between boot and its resolution would read `PP` as null.
const READY = Promise.all([VS_READY, PP_READY]);

const slug = s => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "shift";
const SYS_PUBLIC = { id: "system:volunteer-public", name: "The volunteer, from the sign-up page" };
const SYS_KIOSK = { id: "system:volunteer-kiosk", name: "The kiosk at the door" };

// ── THE ORG'S BRAND, ON A PUBLIC PAGE ────────────────────────────────────
// The same resolver the receipt, the portal and every donor-facing artifact
// read (resolveOrgBrandTheme), so a volunteer page cannot be the one surface
// carrying a different colour from everything else the org sends.
async function brandOf(orgId) {
  const t = await resolveOrgBrandTheme(orgId).catch(() => null);
  return t || { band: "#0d5c3a", bandFg: "#ffffff", displayName: "", logoDataUri: null, logoAbsUrl: null };
}

// One shell for every public volunteer page. Mobile first, because a
// volunteer reads this on a phone in a car park: one column, 16px gutters,
// nothing that needs a pointer, and tap targets at 44px.
const dayWords = iso => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  if (!m) return String(iso || "");
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
    .toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
};

// ── READING A SLOT'S STATE ───────────────────────────────────────────────
// One query, one shape, read by the public page, the coordinator's hub and
// the sign-up route, so none of them can disagree about whether a slot is
// full. `FOR UPDATE` is only taken by the sign-up path, inside its
// transaction; a read here is a read.
const SLOT_COUNTS = `
  (SELECT COUNT(*) FROM volunteer_signups su WHERE su.slot_id = s.id AND su.status = 'confirmed')::int AS confirmed,
  (SELECT COUNT(*) FROM volunteer_signups su WHERE su.slot_id = s.id AND su.status = 'waitlisted')::int AS waitlisted`;

function shapeSlot(r) {
  const st = VS.slotState({ capacity: r.capacity, confirmed: r.confirmed, waitlisted: r.waitlisted, waitlist: r.waitlist !== false });
  return {
    id: r.id, opportunityId: r.opportunity_id, date: r.date,
    name: r.name || null,   // EVENTS-4 item 3: the shift's own label, so check-in names the shift, not its opportunity
    startTime: r.start_time, endTime: r.end_time,
    when: `${dayWords(r.date)}, ${VS.timeRangeWords(r.start_time, r.end_time)}`,
    hours: VS.slotHundredths({ startTime: r.start_time, endTime: r.end_time }) / 100,
    notes: r.notes || null, cancelled: !!r.cancelled_at,
    ...st,
  };
}

// ═══════════════════════════════════════════════════════════════════════════
//  THE COORDINATOR'S ROUTES
// ═══════════════════════════════════════════════════════════════════════════

app.get("/volunteer-hub/opportunities", requireAuth, wrap(async (req, res) => {
  await READY;
  const orgId = req.user.orgId;
  const today = orgToday(await orgTz(orgId));                      // ORG_TZ_SEAM_OK
  const opps = await query(
    `SELECT * FROM volunteer_opportunities WHERE org_id=? AND archived_at IS NULL ORDER BY name`, [orgId]);
  const slots = await query(
    `SELECT s.*, ${SLOT_COUNTS} FROM volunteer_slots s
      WHERE s.org_id=? AND s.cancelled_at IS NULL AND s.date >= ?
        AND s.published IS NOT FALSE   -- FLOWS-5 (W-1110-Volunteers-08X): a draft is never upcoming; it lives on the Schedule, marked Draft
      ORDER BY s.date, s.start_time`, [orgId, today]);
  const byOpp = new Map();
  for (const s of slots) {
    if (!byOpp.has(s.opportunity_id)) byOpp.set(s.opportunity_id, []);
    byOpp.get(s.opportunity_id).push(shapeSlot(s));
  }
  const orgSlug = await ADDR.orgSlugOf(query, orgId);
  res.json({
    opportunities: opps.map(o => ({
      id: o.id, name: o.name, slug: o.slug, description: o.description, location: o.location,
      program: o.program, isPublic: o.is_public !== false,
      requiresWaiver: !!o.requires_waiver, requiresBackgroundCheck: !!o.requires_background_check,
      publicUrl: `${publicAppUrl()}${ADDR.volPath({ org_slug: orgSlug, slug: o.slug })}`,
      slots: byOpp.get(o.id) || [],
    })),
    today,
    sentence: opps.length
      ? `${opps.length} ${opps.length === 1 ? "opportunity" : "opportunities"}, with every upcoming shift and how full it is.`
      : "No opportunities yet. An opportunity is a standing thing to do; a shift is one dated occurrence of it with a capacity.",
  });
}));

app.post("/volunteer-hub/opportunities", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  await READY;
  const v = VS.validateOpportunity(req.body || {});
  if (!v.ok) return res.status(400).json({ error: "invalid", errors: v.errors, message: v.errors[0].message });
  const who = actor(req), id = newId("vo");
  // The slug is what the public URL reads. A collision gets a suffix rather
  // than a refusal: two "Saturday clean-up" opportunities is a real thing an
  // org does, and making somebody rename one is making them do paperwork.
  const s = await ADDR.freeSlug(query, req.user.orgId, slug(v.opportunity.name));
  await run(
    `INSERT INTO volunteer_opportunities (id,org_id,name,slug,description,location,program,is_public,requires_waiver,requires_background_check,created_by,created_by_name)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [id, req.user.orgId, v.opportunity.name, s, v.opportunity.description, v.opportunity.location,
     v.opportunity.program, v.opportunity.isPublic, v.opportunity.requiresWaiver,
     v.opportunity.requiresBackgroundCheck, who.id, who.name]);
  res.status(201).json({ id, slug: s, publicUrl: `${publicAppUrl()}${ADDR.volPath({ org_slug: await ADDR.orgSlugOf(query, req.user.orgId), slug: s })}` });
}));

app.patch("/volunteer-hub/opportunities/:id", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  await READY;
  const [cur] = await query("SELECT * FROM volunteer_opportunities WHERE id=? AND org_id=? AND archived_at IS NULL",
    [req.params.id, req.user.orgId]);
  if (!cur) return res.status(404).json({ error: "Not found" });
  const b = req.body || {};
  const v = VS.validateOpportunity({
    name: b.name !== undefined ? b.name : cur.name,
    description: b.description !== undefined ? b.description : cur.description,
    location: b.location !== undefined ? b.location : cur.location,
    program: b.program !== undefined ? b.program : cur.program,
    isPublic: b.isPublic !== undefined ? b.isPublic : cur.is_public,
    requiresWaiver: b.requiresWaiver !== undefined ? b.requiresWaiver : cur.requires_waiver,
    requiresBackgroundCheck: b.requiresBackgroundCheck !== undefined ? b.requiresBackgroundCheck : cur.requires_background_check,
  });
  if (!v.ok) return res.status(400).json({ error: "invalid", errors: v.errors, message: v.errors[0].message });
  await run(
    `UPDATE volunteer_opportunities SET name=?, description=?, location=?, program=?, is_public=?,
            requires_waiver=?, requires_background_check=?, updated_at=NOW() WHERE id=? AND org_id=?`,
    [v.opportunity.name, v.opportunity.description, v.opportunity.location, v.opportunity.program,
     v.opportunity.isPublic, v.opportunity.requiresWaiver, v.opportunity.requiresBackgroundCheck,
     req.params.id, req.user.orgId]);
  res.json({ ok: true });
}));

app.post("/volunteer-hub/opportunities/:id/archive", requireAuth, wrap(async (req, res) => {
  const { changes } = await run(
    "UPDATE volunteer_opportunities SET archived_at=NOW() WHERE id=? AND org_id=? AND archived_at IS NULL",
    [req.params.id, req.user.orgId]);
  if (!changes) return res.status(404).json({ error: "Not found" });
  res.json({ ok: true, message: "Archived. Its shifts stay on the record and the hours already logged are untouched." });
}));

// DONOR-2: a shift's age and three switches (VS.slotPageSettings), written beside its other settings.
const savePageSettingsTx = (tx, orgId, slotId, out) => Object.keys(out).length ? runTx(tx, `UPDATE volunteer_slots SET ${Object.keys(out).map(c => c + "=?").join(", ")} WHERE id=? AND org_id=?`, [...Object.values(out), slotId, orgId]) : null;
app.post("/volunteer-hub/slots", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  await READY;
  const [opp] = await query("SELECT id FROM volunteer_opportunities WHERE id=? AND org_id=? AND archived_at IS NULL",
    [String(req.body?.opportunityId || ""), req.user.orgId]);
  if (!opp) return res.status(404).json({ error: "Not found", message: "That opportunity does not exist." });
  const v = VS.validateSlot(req.body || {});
  if (!v.ok) return res.status(400).json({ error: "invalid", errors: v.errors, message: v.errors[0].message });
  const ps = VS.slotPageSettings(req.body || {});   // DONOR-2
  if (ps.errors.length) return res.status(400).json({ error: "invalid", errors: ps.errors, message: ps.errors[0].message });
  // VOL-3 item 5: a shift made from an event page belongs to that event, and shows on it.
  let eventId = null;
  if (req.body && req.body.eventId) {
    const [ev] = await query("SELECT id FROM events WHERE id=? AND org_id=?", [String(req.body.eventId), req.user.orgId]);
    if (!ev) return res.status(404).json({ error: "Not found", message: "That event is not one of yours." });
    eventId = ev.id;
  }
  const who = actor(req), id = newId("vsl");
  // CAL-1: "repeat weekly until" makes one shift per week on the same day,
  // each its own record (signing up for one is not signing up for all).
  const until = req.body && req.body.repeat && /^\d{4}-\d{2}-\d{2}$/.test(String(req.body.repeat.weeklyUntil || "")) ? String(req.body.repeat.weeklyUntil) : null;
  if (until && until < v.slot.date) return res.status(400).json({ error: "invalid", message: "The repeat ends after the first shift." });
  const dates = [v.slot.date];
  if (until) for (let d = orgTime.addDays(v.slot.date, 7); d <= until && dates.length < 53; d = orgTime.addDays(d, 7)) dates.push(d);
  const ids = dates.map((_, i) => (i ? newId("vsl") : id));
  // PARITY-3 — its name, colour, venue, place, published flag and roles.
  await withTransaction(async tx => {
    for (let i = 0; i < dates.length; i++) {
      await runTx(tx,
        `INSERT INTO volunteer_slots (id,org_id,opportunity_id,date,start_time,end_time,capacity,notes,name,color,venue,location_detail,published,created_by,created_by_name,event_id,end_date)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [ids[i], req.user.orgId, opp.id, dates[i], v.slot.startTime, v.slot.endTime, v.slot.capacity, v.slot.notes,
         v.slot.name, v.slot.color, v.slot.venue, v.slot.locationDetail, v.slot.published, who.id, who.name, eventId,
         v.slot.endDate ? orgTime.addDays(dates[i], 1) : null]);   // INPUT-1: an overnight shift ends the next day
      if (v.slot.roles && v.slot.roles.length) await saveRolesTx(tx, req.user.orgId, ids[i], v.slot.roles.map(r => ({ ...r, id: null })), who);
      await savePageSettingsTx(tx, req.user.orgId, ids[i], ps.out);
    }
  });
  res.status(201).json({ id, ids, count: ids.length, hours: v.slot.hundredths / 100 });
}));

// Cancelling a slot cancels its sign-ups. It does NOT mail anybody: an org
// that has reminders off has said it does not want Steward writing to its
// volunteers, and a cancellation is not the exception that overrules that.
// The coordinator is told how many people to tell.
app.post("/volunteer-hub/slots/:id/cancel", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [slot] = await query("SELECT * FROM volunteer_slots WHERE id=? AND org_id=?", [req.params.id, orgId]);
  if (!slot) return res.status(404).json({ error: "Not found" });
  const affected = await query(
    `UPDATE volunteer_signups SET status='cancelled', cancelled_at=NOW(), updated_at=NOW()
      WHERE slot_id=? AND org_id=? AND status IN ('confirmed','waitlisted') RETURNING person_id`, [slot.id, orgId]);
  await run("UPDATE volunteer_slots SET cancelled_at=NOW() WHERE id=? AND org_id=?", [slot.id, orgId]);
  res.json({ ok: true, told: 0, affected: affected.length,
    message: affected.length
      ? `Shift cancelled. ${affected.length} ${affected.length === 1 ? "person was" : "people were"} signed up. `
        + `Steward has not written to them: telling them is yours, so the words are yours.`
      : "Shift cancelled. Nobody was signed up." });
}));

// Who is on one slot. Staff only, and the reason it is staff only is that
// this is names and email addresses.
app.get("/volunteer-hub/slots/:id/signups", requireAuth, wrap(async (req, res) => {
  await READY;
  const orgId = req.user.orgId;
  const [slot] = await query(`SELECT s.*, ${SLOT_COUNTS}, o.name AS opp_name, o.requires_waiver, o.requires_background_check
                                FROM volunteer_slots s JOIN volunteer_opportunities o ON o.id=s.opportunity_id
                               WHERE s.id=? AND s.org_id=?`, [req.params.id, orgId]);
  if (!slot) return res.status(404).json({ error: "Not found" });
  const today = orgToday(await orgTz(orgId));                      // ORG_TZ_SEAM_OK
  const rows = await query(
    `SELECT su.*, d.name, d.email, g.name AS group_name
       FROM volunteer_signups su
       JOIN donors d ON d.id=su.person_id AND d.org_id=su.org_id
       LEFT JOIN volunteer_groups g ON g.id=su.group_id
      WHERE su.slot_id=? AND su.org_id=? AND su.status <> 'cancelled'
      ORDER BY (su.status='waitlisted'), su.position NULLS FIRST, su.created_at`, [req.params.id, orgId]);
  // The credential state of everyone on this shift, if the opportunity needs
  // one. Read here rather than on the roster because THIS is where it
  // matters: the coordinator is looking at who is coming on Saturday.
  const creds = await credentialsFor(orgId, rows.map(r => r.person_id), today);
  res.json({
    slot: { ...shapeSlot(slot), opportunityName: slot.opp_name,
            requiresWaiver: !!slot.requires_waiver, requiresBackgroundCheck: !!slot.requires_background_check },
    people: rows.map(r => ({
      signupId: r.id, personId: r.person_id, name: r.name, email: r.email || null,
      status: r.status, groupName: r.group_name || null, source: r.source,
      checkedInAt: r.checked_in_at, checkedOutAt: r.checked_out_at,
      hoursShiftId: r.hours_shift_id || null,
      // WHY-1 Part 8 — sent means the provider took it; a refusal says why.
      reminder: r.reminder_error ? { state: "failed", reason: r.reminder_error, at: r.reminder_failed_at }
        : r.reminded_at ? { state: "sent", at: r.reminded_at } : null,
      waiver: (creds.get(r.person_id) || {}).waiver || null,
      backgroundCheck: (creds.get(r.person_id) || {}).background_check || null,
    })),
    definitions: {
      confirmed: "People with a place on this shift.",
      waitlisted: "People who signed up after it filled, in the order they signed up. The first of them takes the next place that frees.",
      hours: "Hours are written when somebody is checked in, from the shift's times, never when they sign up.",
    },
  });
}));

// The credential state for a set of people, on the org's today. One query.
async function credentialsFor(orgId, personIds, today) {
  const out = new Map();
  const ids = [...new Set((personIds || []).filter(Boolean))];
  if (!ids.length) return out;
  const rows = await query(
    `SELECT DISTINCT ON (person_id, kind) person_id, kind, signed_on, expires_on, reference
       FROM volunteer_credentials
      WHERE org_id=? AND person_id = ANY(?) AND superseded_at IS NULL
      ORDER BY person_id, kind, signed_on DESC`, [orgId, ids]);
  for (const id of ids) out.set(id, {});
  for (const r of rows) {
    const state = VS.credentialState(
      { kind: r.kind, signedOn: r.signed_on, expiresOn: r.expires_on }, today);
    out.get(r.person_id)[r.kind] = { ...state, signedOn: r.signed_on, expiresOn: r.expires_on, reference: r.reference || null };
  }
  return out;
}

// ── CREDENTIALS ──────────────────────────────────────────────────────────

app.get("/volunteer-hub/credentials", requireAuth, wrap(async (req, res) => {
  await READY;
  const orgId = req.user.orgId;
  const today = orgToday(await orgTz(orgId));                      // ORG_TZ_SEAM_OK
  const rows = await query(
    `SELECT DISTINCT ON (c.person_id, c.kind) c.person_id, c.kind, c.signed_on, c.expires_on, c.reference, d.name
       FROM volunteer_credentials c JOIN donors d ON d.id=c.person_id AND d.org_id=c.org_id
      WHERE c.org_id=? AND c.superseded_at IS NULL AND d.deleted_at IS NULL
      ORDER BY c.person_id, c.kind, c.signed_on DESC`, [orgId]);
  const items = rows.map(r => {
    const state = VS.credentialState({ kind: r.kind, signedOn: r.signed_on, expiresOn: r.expires_on }, today);
    return { personId: r.person_id, name: r.name, kind: r.kind,
             signedOn: r.signed_on, expiresOn: r.expires_on, reference: r.reference || null, ...state };
  });
  const needsYou = items.filter(i => i.status === "lapsed" || i.status === "expiring");
  res.json({
    credentials: items, today,
    needsYou: needsYou.map(i => ({ ...i,
      nextStep: VS.credentialNextStep({ personName: i.name, kind: i.kind, state: i }) })),
    sentence: needsYou.length
      ? `${needsYou.length} ${needsYou.length === 1 ? "credential needs" : "credentials need"} you: lapsed, or expiring within ${VS.EXPIRING_SOON_DAYS} days.`
      : "Every waiver and background check on file is current.",
    definitions: {
      lapsed: "The expiry date has passed. Brass, not red: nobody did anything wrong, somebody has to book the next one.",
      expiring: `The expiry date is within ${VS.EXPIRING_SOON_DAYS} days. A background check takes two to three weeks to come back, which is why the warning is thirty days and not seven.`,
    },
  });
}));

app.post("/volunteer-hub/credentials", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  await READY;
  const orgId = req.user.orgId;
  const today = orgToday(await orgTz(orgId));                      // ORG_TZ_SEAM_OK
  const [p] = await query("SELECT id, name FROM donors WHERE id=? AND org_id=? AND deleted_at IS NULL",
    [String(req.body?.personId || ""), orgId]);
  if (!p) return res.status(404).json({ error: "Not found", message: "That person is not on file." });
  const v = VS.validateCredential(req.body || {}, today);
  if (!v.ok) return res.status(400).json({ error: "invalid", errors: v.errors, message: v.errors[0].message });
  const who = actor(req);
  // A NEW ONE SUPERSEDES THE OLD, it does not delete it. When a background
  // check was last done is a fact about the organization's diligence, and a
  // renewal is not a reason to lose the previous date.
  await run(`UPDATE volunteer_credentials SET superseded_at=NOW()
              WHERE org_id=? AND person_id=? AND kind=? AND superseded_at IS NULL`, [orgId, p.id, v.credential.kind]);
  const id = newId("vc");
  await run(
    `INSERT INTO volunteer_credentials (id,org_id,person_id,kind,signed_on,expires_on,reference,created_by,created_by_name)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [id, orgId, p.id, v.credential.kind, v.credential.signedOn, v.credential.expiresOn, v.credential.reference, who.id, who.name]);
  await markVolunteer(orgId, p.id);
  res.status(201).json({ id, ...VS.credentialState({ ...v.credential }, today) });
}));

// ── GROUPS ───────────────────────────────────────────────────────────────

app.get("/volunteer-hub/groups", requireAuth, wrap(async (req, res) => {
  await READY;
  const rows = await query(
    `SELECT g.*, (SELECT COUNT(DISTINCT person_id) FROM volunteer_signups su
                   WHERE su.group_id=g.id AND su.status <> 'cancelled' AND ${require("../shared/numbers/giftPerson").NOT_ERASED_ID("su.person_id")})::int AS people
       FROM volunteer_groups g WHERE g.org_id=? ORDER BY g.name`, [req.user.orgId]);
  res.json({ groups: rows.map(g => ({ id: g.id, name: g.name, kind: g.kind, people: g.people })),
    kinds: VS.GROUP_KINDS,
    sentence: "A group is a label on a set of sign-ups. Every member is still their own record with their own hours." });
}));

// ── FIX-9 Part B · A GROUP YOU CAN OPEN ────────────────────────────────────
// "Groups on file" was a list of names and a count you could not press. A
// group is how a church, a company or a family arrives, and the coordinator's
// questions about one are: who is in it, what have they given in hours, when
// did they last come, do any of them also give, and what have they signed up
// for. All of that is one read.
//
// EVERY MEMBER IS STILL THEIR OWN RECORD. The group is a label on sign-ups,
// never a second kind of person, so the hours below are each member's own and
// the group's total is their sum rather than a figure kept beside them.
app.get("/volunteer-hub/groups/:id", requireAuth, wrap(async (req, res) => {
  await READY;
  const orgId = req.user.orgId;
  const grpToday = orgToday(await orgTz(orgId));                  // ORG_TZ_SEAM_OK — VOL-3: served hours only
  const [g] = await query("SELECT * FROM volunteer_groups WHERE id=? AND org_id=?", [req.params.id, orgId]);
  if (!g) return res.status(404).json({ error: "Not found" });

  const coordinator = req.user.role === "volunteer_coordinator";
  const members = await query(
    `SELECT d.id, d.name, d.email, d.total_giving,
            COALESCE((SELECT SUM(vs.hours) FROM volunteer_shifts vs
                       WHERE vs.org_id=d.org_id AND vs.person_id=d.id
                         AND vs.date >= date_trunc('year', ${orgTime.orgTodaySql(orgTime.orgTzSql("vs.org_id"))})::date::text AND ${SERVED_RULE.SERVED("vs", grpToday)}),0)::float AS hours_this_year,
            (SELECT MAX(vs.date)::text FROM volunteer_shifts vs
               WHERE vs.org_id=d.org_id AND vs.person_id=d.id AND ${SERVED_RULE.SERVED("vs", grpToday)}) AS last_shift
       FROM donors d
      WHERE d.org_id=? AND d.deleted_at IS NULL AND d.erased_at IS NULL AND d.id IN (   -- SAFE-8: an erased person is in no list or export
        SELECT m.person_id FROM volunteer_group_members m WHERE m.org_id=? AND m.group_id=?
        UNION
        SELECT su.person_id FROM volunteer_signups su
         WHERE su.org_id=? AND su.group_id=? AND su.status <> 'cancelled')
      ORDER BY d.name`, [orgId, orgId, g.id, orgId, g.id]);

  const shifts = await query(
    `SELECT DISTINCT s.id, s.date::text AS date, o.name AS opportunity, o.location,
            (SELECT COUNT(*)::int FROM volunteer_signups x
              WHERE x.slot_id=s.id AND x.group_id=? AND x.status <> 'cancelled') AS from_group
       FROM volunteer_signups su
       JOIN volunteer_slots s ON s.id = su.slot_id
       JOIN volunteer_opportunities o ON o.id = s.opportunity_id
      WHERE su.org_id=? AND su.group_id=? AND su.status <> 'cancelled'
      ORDER BY s.date DESC NULLS LAST LIMIT 60`, [g.id, orgId, g.id]);

  // The lead is a PERSON on file, never a name typed twice.
  const [lead] = g.contact_person_id
    ? await query("SELECT id, name, email FROM donors WHERE id=? AND org_id=?", [g.contact_person_id, orgId])
    : [];
  const totalHours = members.reduce((t, m) => t + (Number(m.hours_this_year) || 0), 0);
  res.json({
    id: g.id, name: g.name, kind: g.kind,
    lead: lead ? { id: lead.id, name: lead.name, email: lead.email || null } : null,
    members: members.map(m => ({
      id: m.id, name: m.name, email: m.email || null,
      hoursThisYear: Math.round((Number(m.hours_this_year) || 0) * 100) / 100,
      lastShift: m.last_shift || null,
      // The "gives" mark is a YES or NOTHING, never an amount: this is the
      // volunteer side, and a coordinator does not get giving figures at all.
      gives: coordinator ? null : Number(m.total_giving) > 0,
    })),
    shifts: shifts.map(x => ({ id: x.id, date: x.date, opportunity: x.opportunity,
      location: x.location || null, fromGroup: Number(x.from_group) || 0 })),
    totalHoursThisYear: Math.round(totalHours * 100) / 100,
    sentence: `${members.length} ${members.length === 1 ? "person" : "people"} in ${g.name}`
      + `, ${Math.round(totalHours * 100) / 100} hours between them this year.`,
    definition: "Everybody signed up under this group's name. Each one is their own record with their own hours; the group is a label on their sign-ups, never a second kind of person.",
  });
}));

// FIX-9 Part B.4 — the group's members as a file, through the ONE csv writer.
app.get("/volunteer-hub/groups/:id/csv", requireAuth, wrap(async (req, res) => {
  await READY;
  const orgId = req.user.orgId;
  const grpToday = orgToday(await orgTz(orgId));                  // ORG_TZ_SEAM_OK — VOL-3: served hours only
  const [g] = await query("SELECT id, name FROM volunteer_groups WHERE id=? AND org_id=?", [req.params.id, orgId]);
  if (!g) return res.status(404).json({ error: "Not found" });
  const rows = await query(
    `SELECT d.name, d.email,
            COALESCE((SELECT SUM(vs.hours) FROM volunteer_shifts vs
                       WHERE vs.org_id=d.org_id AND vs.person_id=d.id
                         AND vs.date >= date_trunc('year', ${orgTime.orgTodaySql(orgTime.orgTzSql("vs.org_id"))})::date::text AND ${SERVED_RULE.SERVED("vs", grpToday)}),0)::float AS hours,
            (SELECT MAX(vs.date)::text FROM volunteer_shifts vs
               WHERE vs.org_id=d.org_id AND vs.person_id=d.id AND ${SERVED_RULE.SERVED("vs", grpToday)}) AS last_shift
       FROM donors d
      WHERE d.org_id=? AND d.deleted_at IS NULL AND d.erased_at IS NULL AND d.id IN (   -- SAFE-8: an erased person is in no list or export
        SELECT m.person_id FROM volunteer_group_members m WHERE m.org_id=? AND m.group_id=?
        UNION
        SELECT su.person_id FROM volunteer_signups su
         WHERE su.org_id=? AND su.group_id=? AND su.status <> 'cancelled')
      ORDER BY d.name`, [orgId, orgId, g.id, orgId, g.id]);
  const { reportHooks } = require("./crm");
  reportHooks.sendCsv(res, `${String(g.name).toLowerCase().replace(/[^a-z0-9]+/g, "-")}-members.csv`,
    ["Name", "Email", "Hours this year", "Last shift"],
    rows.map(r => [r.name, r.email || "", r.hours, r.last_shift || ""]));
}));

// FIX-9 Part B.2 — ADD PEOPLE TO A GROUP, and take them out again. Adding
// somebody who is already on file uses THAT record (one person, one record);
// a name nobody has seen becomes a volunteer, never a donor, because they have
// not given a penny. Removing takes them off the group's sign-ups and leaves
// every hour they logged exactly where it is.
app.post("/volunteer-hub/groups/:id/members", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  await READY;
  const orgId = req.user.orgId, who = actor(req);
  const [g] = await query("SELECT id, name FROM volunteer_groups WHERE id=? AND org_id=?", [req.params.id, orgId]);
  if (!g) return res.status(404).json({ error: "Not found" });
  const remove = req.body?.remove === true;
  let personId = req.body?.personId ? String(req.body.personId) : null;

  if (personId) {
    const [p] = await query("SELECT id FROM donors WHERE id=? AND org_id=? AND deleted_at IS NULL", [personId, orgId]);
    if (!p) return res.status(404).json({ error: "Not found", message: "That person is not in this organization." });
  }

  if (remove) {
    if (!personId) return res.status(400).json({ error: "person_required" });
    // Membership goes; the shifts they worked WITH the group keep their label,
    // because that is a fact about those shifts and not about the list.
    const r = await run(`DELETE FROM volunteer_group_members WHERE org_id=? AND group_id=? AND person_id=?`,
      [orgId, g.id, personId]);
    return res.json({ ok: true, removed: (r && r.changes) || 0,
      sentence: `Taken out of ${g.name}. Every hour they logged is still on their record, and so is every shift.`,
      undo: { personId, groupId: g.id } });
  }

  if (!personId) {
    const name = String(req.body?.name || "").trim();
    const email = String(req.body?.email || "").trim().toLowerCase();
    if (!name && !email) return res.status(400).json({ error: "name_or_email_required" });
    personId = await PM.findPersonId(orgId, { email, name });   // WIRE-1 rule 1
    if (!personId) {
      personId = newId("d");
      await run(
        `INSERT INTO donors (id,org_id,name,email,stage,status,tags,person_types,created_by,created_by_name)
         VALUES (?,?,?,?,'prospect','active','[]','["volunteer"]'::jsonb,?,?)`,
        [personId, orgId, name || email, email || null, who.id, who.name]);
    }
  }
  // A member with no shift yet is still a member. Asked once: adding somebody
  // twice is not an error, it is the same membership.
  await run(
    `INSERT INTO volunteer_group_members (id,org_id,group_id,person_id,created_by,created_by_name)
     VALUES (?,?,?,?,?,?) ON CONFLICT (org_id, group_id, person_id) DO NOTHING`,
    [newId("vgm"), orgId, g.id, personId, who.id, who.name]);
  res.json({ ok: true, personId, sentence: `Added to ${g.name}. They keep their own record and their own hours.` });
}));

// A group signs up together: one action, many people, each of them their own
// record. Anybody whose email is already on file joins on THAT record — one
// person, one record — and the rest are created as volunteers.
app.post("/volunteer-hub/groups/signup", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  await READY;
  const orgId = req.user.orgId, who = actor(req);
  const [slot] = await query("SELECT * FROM volunteer_slots WHERE id=? AND org_id=? AND cancelled_at IS NULL",
    [String(req.body?.slotId || ""), orgId]);
  if (!slot) return res.status(404).json({ error: "Not found", message: "That shift does not exist." });
  const people = Array.isArray(req.body?.people) ? req.body.people.slice(0, 200) : [];
  if (!people.length) return res.status(400).json({ error: "no_people", message: "Name who is coming." });
  const groupName = String(req.body?.groupName || "").trim().slice(0, 160);
  if (!groupName) return res.status(400).json({ error: "no_group", message: "What is the group called?" });
  const kind = VS.GROUP_KEYS.includes(req.body?.kind) ? req.body.kind : "other";

  let [group] = await query("SELECT id FROM volunteer_groups WHERE org_id=? AND lower(name)=lower(?)", [orgId, groupName]);
  if (!group) {
    const gid = newId("vg");
    await run(`INSERT INTO volunteer_groups (id,org_id,name,kind,created_by,created_by_name) VALUES (?,?,?,?,?,?)`,
      [gid, orgId, groupName, kind, who.id, who.name]);
    group = { id: gid };
  }

  const out = { confirmed: 0, waitlisted: 0, alreadyOn: 0, created: 0, groupId: group.id, groupName };
  for (const raw of people) {
    const name = String(raw?.name || "").trim().slice(0, 200);
    const email = String(raw?.email || "").trim().toLowerCase().slice(0, 200);
    if (!name && !email) continue;
    const pid = await findOrCreatePerson(orgId, { name, email }, who, out);
    const r = await signUp(orgId, slot.id, pid, { source: "group", groupId: group.id, who });
    if (r.status === "confirmed") out.confirmed++;
    else if (r.status === "waitlisted") out.waitlisted++;
    else out.alreadyOn++;
  }
  res.status(201).json({ ...out,
    message: `${groupName}: ${out.confirmed} confirmed`
      + (out.waitlisted ? `, ${out.waitlisted} on the waiting list` : "")
      + (out.alreadyOn ? `, ${out.alreadyOn} already signed up` : "")
      + ". Each of them is their own record with their own hours." });
}));

async function findOrCreatePerson(orgId, { name, email }, who, out) {
  // WIRE-1 rule 1: the one match every door uses (personMatch.js).
  const known = await PM.findPersonId(orgId, { email, name });
  if (known) { await markVolunteer(orgId, known); return known; }
  const pid = newId("d");
  await run(`INSERT INTO donors (id,org_id,name,email,stage,status,tags,person_types,created_by,created_by_name)
             VALUES (?,?,?,?,'prospect','active','[]','["volunteer"]'::jsonb,?,?)`,
    [pid, orgId, name || email, email || null, who.id, who.name]);
  if (out) out.created++;
  return pid;
}

// ═══════════════════════════════════════════════════════════════════════════
//  SIGNING UP — THE ONE PATH, AND THE ONLY PLACE CAPACITY IS DECIDED
// ═══════════════════════════════════════════════════════════════════════════
//
// Inside a transaction, with the slot row locked, the confirmed count is
// re-read and the status decided from it. Two people pressing the button in
// the same second cannot both take the last place: the second one waits for
// the lock, re-reads, and is waitlisted with the sentence that says so.
async function signUp(orgId, slotId, personId, { source, groupId = null, who, note = null, roleId = null }) {
  await READY;
  return withTransaction(async tx => {
    const q = (sql, params) => queryTx(tx, sql, params);
    // THE SLOT ROW IS LOCKED FIRST. Everything below reads the counts under
    // that lock, so two people pressing the button in the same second cannot
    // both take the last place: the second waits, re-reads, and is
    // waitlisted with the sentence that says so.
    const [slot] = await q("SELECT * FROM volunteer_slots WHERE id=? AND org_id=? AND cancelled_at IS NULL FOR UPDATE", [slotId, orgId]);
    if (!slot) return { status: null, error: "slot_gone" };
    // PARITY-3 — a draft shift is the coordinator's, not yet the volunteers'.
    // Staff may still put somebody on it; the public page and the portal may not.
    if (slot.published === false && (source === "public" || source === "self")) return { status: null, error: "not_published" };
    const [existing] = await q(
      "SELECT id, status FROM volunteer_signups WHERE org_id=? AND slot_id=? AND person_id=? AND status <> 'cancelled'",
      [orgId, slotId, personId]);
    if (existing) return { status: existing.status, already: true, signupId: existing.id };
    // PARITY-3 Part 4 — A SHIFT WITH ROLES DECIDES PER ROLE. The role named,
    // or, when none is, the first role with a place (then the first role's
    // waiting list). Everything is read under the slot lock taken above.
    const roles = await q("SELECT * FROM volunteer_slot_roles WHERE slot_id=? ORDER BY sort, name, id", [slotId]);
    let role = null, counts;
    const countFor = async rid => (await q(
      `SELECT COUNT(*) FILTER (WHERE status IN ('confirmed','completed'))::int AS confirmed,
              COUNT(*) FILTER (WHERE status='waitlisted')::int AS waitlisted
         FROM volunteer_signups WHERE slot_id=? AND role_id IS NOT DISTINCT FROM ?`, [slotId, rid]))[0];
    if (roles.length) {
      if (roleId) {
        role = roles.find(r => r.id === roleId);
        if (!role) return { status: null, error: "role_gone" };
        counts = await countFor(role.id);
      } else {
        for (const r of roles) {
          const c = await countFor(r.id);
          if (c.confirmed < Number(r.needed)) { role = r; counts = c; break; }
        }
        if (!role) { role = roles[0]; counts = await countFor(role.id); }
      }
    } else {
      [counts] = await q(
        `SELECT COUNT(*) FILTER (WHERE status='confirmed')::int AS confirmed,
                COUNT(*) FILTER (WHERE status='waitlisted')::int AS waitlisted
           FROM volunteer_signups WHERE slot_id=?`, [slotId]);
    }
    // DONOR-2: waitlist off, a full shift takes nobody more from a public page or the volunteer's own; staff may still waitlist by hand.
    const st = VS.slotState({ capacity: role ? role.needed : slot.capacity, confirmed: counts.confirmed, waitlisted: counts.waitlisted,
      waitlist: !(source === "public" || source === "self") || slot.waitlist !== false });
    if (st.closed) return { status: null, error: "closed" };
    if (!st.nextStatus) return { status: null, error: "full" };
    const status = st.nextStatus;
    const position = status === "waitlisted" ? counts.waitlisted + 1 : null;
    const id = newId("vsu");
    await runTx(tx,
      `INSERT INTO volunteer_signups (id,org_id,slot_id,person_id,group_id,status,position,source,note,created_by,created_by_name,role_id)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [id, orgId, slotId, personId, groupId, status, position, source, note, who.id, who.name, role ? role.id : null]);
    await runTx(tx, `UPDATE donors SET person_types = CASE
        WHEN person_types IS NULL THEN '["donor","volunteer"]'::jsonb
        WHEN person_types @> '["volunteer"]'::jsonb THEN person_types
        ELSE (person_types - 'other') || '["volunteer"]'::jsonb END
      WHERE id=? AND org_id=?`, [personId, orgId]);
    return { status, position, signupId: id, slot, roleId: role ? role.id : null, roleName: role ? role.name : null };
  });
}

// Cancelling frees a place, and the first person waiting takes it — inside
// the same transaction, so two cancellations cannot promote the same person.
async function cancelSignUp(orgId, signupId, { by }) {
  await READY;
  return withTransaction(async tx => {
    const q = (sql, params) => queryTx(tx, sql, params);
    const [su] = await q(
      `SELECT su.* FROM volunteer_signups su
        WHERE su.id=? AND su.org_id=? AND su.status <> 'cancelled' FOR UPDATE`, [signupId, orgId]);
    if (!su) return { ok: false, error: "not_found" };
    // The SLOT is locked too, so a cancellation and a sign-up on the same
    // slot serialise: the place freed here cannot be taken twice.
    await q("SELECT id FROM volunteer_slots WHERE id=? FOR UPDATE", [su.slot_id]);
    await runTx(tx, "UPDATE volunteer_signups SET status='cancelled', cancelled_at=NOW(), updated_at=NOW() WHERE id=?", [signupId]);
    if (su.status !== "confirmed") return { ok: true, promoted: null, slotId: su.slot_id };
    // PARITY-3 — the place freed is a place in THAT role, so the first person
    // waiting for that role takes it (role_id NULL matches NULL: no roles).
    const waiting = await q(
      `SELECT id, status, position, created_at AS "createdAt" FROM volunteer_signups
        WHERE slot_id=? AND status='waitlisted' AND role_id IS NOT DISTINCT FROM ?
        ORDER BY position NULLS LAST, created_at, id`, [su.slot_id, su.role_id || null]);
    const next = VS.promoteFromWaitlist(waiting);
    if (!next) return { ok: true, promoted: null, slotId: su.slot_id };
    await runTx(tx, "UPDATE volunteer_signups SET status='confirmed', position=NULL, updated_at=NOW() WHERE id=?", [next.id]);
    const [p] = await q(`SELECT d.name FROM volunteer_signups su JOIN donors d ON d.id=su.person_id WHERE su.id=?`, [next.id]);
    return { ok: true, promoted: { signupId: next.id, name: p && p.name }, slotId: su.slot_id, by };
  });
}

// ═══════════════════════════════════════════════════════════════════════════
//  THE PUBLIC PAGES — on the org's brand, embeddable like a donation form
// ═══════════════════════════════════════════════════════════════════════════
//
// A GET renders and CHANGES NOTHING. The form POSTs. No account, no password,
// no session: somebody who wants to help on Saturday should not have to make
// an account to say so.

// FIX-306: the address names the organization (server/volunteers/address.js), and every read here is given it.
const notHere = () => publicPage({ title: "Not found", brand: { band: "#0d5c3a", bandFg: "#fff", displayName: "" }, body: `<div class="card"><h1>That page is not here.</h1></div>` });

// The addresses shared before (/volunteer/<name>) are answered there too.
ADDR.mount(app, { ready: READY, query, wrap, donateLimiter, urlencoded: express.urlencoded({ extended: false }), publicPage, brandOf, takeSignup, escapeHtml });

// The application form is a route of its own, below: it steps aside before the limiter, so a visit counts once.
app.get("/volunteer-with/:orgSlug/:slug", (req, res, next) => next(ADDR.isForm(req.params.slug) ? "route" : undefined), donateLimiter, wrap(async (req, res) => {
  await READY;
  const o = await ADDR.opportunityAt(query, req.params.orgSlug, req.params.slug);
  if (!o) return res.status(404).send(notHere());
  const brand = await brandOf(o.org_id);
  const today = orgToday(await orgTz(o.org_id));                   // ORG_TZ_SEAM_OK
  const slots = await query(
    `SELECT s.*, ${SLOT_COUNTS} FROM volunteer_slots s
      WHERE s.opportunity_id=? AND s.cancelled_at IS NULL AND s.date >= ? AND s.published IS NOT FALSE
      ORDER BY s.date, s.start_time LIMIT 60`, [o.id, today]);
  res.setHeader("Cache-Control", "no-store");
  // EMBEDDABLE. The same rule the donation form follows: an org drops this on
  // its own site in an iframe, so it must not refuse to be framed.
  res.removeHeader("X-Frame-Options");
  res.setHeader("Content-Security-Policy", "frame-ancestors *");

  const cards = slots.length ? slots.map(r => {
    const s = shapeSlot(r);
    const pill = s.closed ? `<span class="pill shut">Closed</span>`
      : s.full ? `<span class="pill full">Full</span>`
      : `<span class="pill open">${s.unlimited ? "Open" : s.remaining + " left"}</span>`;
    const cta = s.closed ? "" :
      `<form method="get" action="${escapeHtml(ADDR.volPath(o))}/signup">
         <input type="hidden" name="slot" value="${escapeHtml(s.id)}">
         <button class="btn" type="submit">${s.full ? "Join the waiting list" : "Sign up"}</button>
       </form>`;
    return `<div class="card">
      <div class="row"><h2>${escapeHtml(dayWords(s.date))}</h2>${pill}</div>
      <p class="muted">${escapeHtml(VS.timeRangeWords(s.startTime, s.endTime))} · ${s.hours} hours</p>
      ${s.notes ? `<p class="small">${escapeHtml(s.notes)}</p>` : ""}
      <p class="small">${escapeHtml(s.sentence)}</p>
      ${cta}
    </div>`;
  }).join("") : `<div class="card"><p class="muted">No dates are up yet. Check back, or ask the organization when the next one is.</p></div>`;

  const needs = [];
  if (o.requires_waiver) needs.push("a signed waiver");
  if (o.requires_background_check) needs.push("a current background check");

  res.send(publicPage({ title: `${o.name} · ${brand.displayName}`, brand, body: `
    <div class="card">
      <h1>${escapeHtml(o.name)}</h1>
      ${o.location ? `<p class="muted">${escapeHtml(o.location)}</p>` : ""}
      ${o.description ? `<p>${escapeHtml(o.description)}</p>` : ""}
      ${needs.length ? `<p class="small">This one needs ${needs.join(" and ")}. You can do that after you sign up.</p>` : ""}
    </div>
    ${cards}` }));
}));

app.get("/volunteer-with/:orgSlug/:slug/signup", donateLimiter, wrap(async (req, res) => {
  await READY;
  const o = await ADDR.opportunityAt(query, req.params.orgSlug, req.params.slug);
  if (!o) return res.status(404).send(notHere());
  const brand = await brandOf(o.org_id);
  const [r] = await query(`SELECT s.*, ${SLOT_COUNTS} FROM volunteer_slots s
                            WHERE s.id=? AND s.opportunity_id=? AND s.cancelled_at IS NULL AND s.published IS NOT FALSE`,
    [String(req.query.slot || ""), o.id]);
  if (!r) return res.status(404).send(publicPage({ title: "Shift not found", brand,
    body: `<div class="card"><h1>That shift is not here.</h1><p class="muted"><a href="${escapeHtml(ADDR.volPath(o))}">See the other dates</a>.</p></div>` }));
  const s = shapeSlot(r);
  // PARITY-3 — a shift with roles asks which one. Each says how many places
  // it has left, and a full one says that choosing it is the waiting list.
  const { shifts: [full] } = await scheduleRows(o.org_id, { slotIds: [r.id] });
  const roleChoice = full && full.roles.length ? `<label for="ro">What you would like to do</label>
        <select id="ro" name="role">${full.roles.map(x => `<option value="${escapeHtml(x.id)}">${escapeHtml(x.name)}: ${
          x.full ? "full, join the waiting list" : `${x.needed - x.scheduled} of ${x.needed} ${x.needed === 1 ? "place" : "places"} left`}</option>`).join("")}</select>` : "";
  res.setHeader("Cache-Control", "no-store");
  res.removeHeader("X-Frame-Options");
  res.setHeader("Content-Security-Policy", "frame-ancestors *");
  res.send(publicPage({ title: `Sign up · ${o.name}`, brand, body: `
    <div class="card">
      <h1>${escapeHtml(s.full ? "Join the waiting list" : "Sign up")}</h1>
      <p class="muted">${escapeHtml(o.name)} · ${escapeHtml(s.when)}</p>
      <p class="small">${escapeHtml(s.sentence)}</p>
      ${s.full ? `<div class="ok">This shift is full. Sign up and you go on the waiting list; if somebody drops out, the first person waiting takes the place and the organization will be in touch.</div>` : ""}
      <form method="post" action="${escapeHtml(ADDR.volPath(o))}/signup">
        <input type="hidden" name="slot" value="${escapeHtml(s.id)}">
        <div class="hp" aria-hidden="true"><label>Leave this empty<input name="website" tabindex="-1" autocomplete="off"></label></div>
        <label for="n">Your name</label><input id="n" name="name" required maxlength="200" autocomplete="name">
        <label for="e">Email</label><input id="e" name="email" type="email" required maxlength="200" autocomplete="email">
        <label for="p">Phone (optional)</label><input id="p" name="phone" maxlength="40" autocomplete="tel">
        ${roleChoice}
        <label for="no">Anything we should know (optional)</label><textarea id="no" name="note" maxlength="500"></textarea>
        <button class="btn" type="submit">${s.full && !roleChoice ? "Put me on the waiting list" : "Sign me up"}</button>
      </form>
      <p class="small" style="margin-top:14px">Your details go to ${escapeHtml(brand.displayName || "the organization")} and nowhere else. No account, no password.</p>
    </div>` }));
}));

app.post("/volunteer-with/:orgSlug/:slug/signup", donateLimiter, express.urlencoded({ extended: false }), wrap(async (req, res) => {
  await takeSignup(req, res, await ADDR.opportunityAt(query, req.params.orgSlug, req.params.slug));
}));
async function takeSignup(req, res, o) {
  await READY;
  if (!o) return res.status(404).send(notHere());
  const brand = await brandOf(o.org_id);
  const thanks = extra => publicPage({ title: "Thank you", brand, body: `
    <div class="card"><h1>Thank you.</h1>${extra}
    <p class="small"><a href="${escapeHtml(ADDR.volPath(o))}">See the other dates</a>.</p></div>` });
  // The honeypot: a bot is thanked and nothing is written.
  if (String(req.body?.website || "").trim()) return res.send(thanks("<p>You are signed up.</p>"));
  const name = String(req.body?.name || "").trim().slice(0, 200);
  const email = String(req.body?.email || "").trim().toLowerCase().slice(0, 200);
  const phone = String(req.body?.phone || "").trim().slice(0, 40);
  const note = String(req.body?.note || "").trim().slice(0, 500) || null;
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).send(publicPage({ title: "Check the form", brand, body:
      `<div class="card"><div class="err">Please give your name and an email address.</div>
       <p><a href="${escapeHtml(ADDR.volPath(o))}/signup?slot=${encodeURIComponent(String(req.body?.slot || ""))}">Go back</a></p></div>` }));
  }
  const [slot] = await query("SELECT id FROM volunteer_slots WHERE id=? AND opportunity_id=? AND cancelled_at IS NULL AND published IS NOT FALSE",
    [String(req.body?.slot || ""), o.id]);
  if (!slot) return res.status(404).send(publicPage({ title: "Shift not found", brand,
    body: `<div class="card"><h1>That shift is not here any more.</h1><p class="muted"><a href="${escapeHtml(ADDR.volPath(o))}">See the other dates</a>.</p></div>` }));

  const pid = await findOrCreatePerson(o.org_id, { name, email }, SYS_PUBLIC, null);
  if (phone) await run("UPDATE donors SET phone = COALESCE(NULLIF(phone,''), ?) WHERE id=? AND org_id=?", [phone, pid, o.org_id]);
  const pickedRole = req.body?.role ? String(req.body.role) : null;
  const r = await signUp(o.org_id, slot.id, pid, { source: "public", who: SYS_PUBLIC, note, roleId: pickedRole });
  if (r.error) {
    const word = r.error === "full" ? "full" : "closed";   // DONOR-2: full, with its waiting list off
    return res.send(publicPage({ title: `That shift is ${word}`, brand,
      body: `<div class="card"><h1>That shift is ${word}.</h1><p class="muted"><a href="${escapeHtml(ADDR.volPath(o))}">See the other dates</a>.</p></div>` }));
  }
  // THREAD-2a — signing up to help is the new_volunteer trigger. After the
  // response is composed, never in front of it.
  maybeStartJourneyFromServer(o.org_id, pid, "new_volunteer", {})
    .catch(e => console.error("[journey] volunteer signup trigger:", e.message));

  const link = await issueMagicLink(o.org_id, pid);
  const body = r.already
    ? `<p>You were already ${r.status === "waitlisted" ? "on the waiting list" : "signed up"} for this one.</p>`
    : r.status === "waitlisted"
      ? `<p>You are on the waiting list. If somebody drops out, the first person waiting takes the place and ${escapeHtml(brand.displayName || "the organization")} will be in touch.</p>`
      : `<p>You are signed up.</p>`;
  res.send(thanks(body + `<p class="small">Your shifts, in one place: <a href="${escapeHtml(link)}">open your volunteer page</a>. Keep the link; it works for thirty days.</p>`));
}

// ═══════════════════════════════════════════════════════════════════════════
//  THE VOLUNTEER'S OWN PAGE — by magic link. Mobile first.
// ═══════════════════════════════════════════════════════════════════════════
//
// A SEPARATE family from the donor portal's magic links, on purpose: a
// volunteer is not a donor account, and a link that opens a roster must never
// open a giving history. Thirty days, because a volunteer signs up in
// September for a shift in October and should not be locked out in between.

const VOL_LINK_DAYS = 30;
const hashTok = t => crypto.createHash("sha256").update(String(t)).digest("hex");

async function issueMagicLink(orgId, personId) {
  const token = crypto.randomBytes(32).toString("base64url");
  await run(
    `INSERT INTO volunteer_magic_links (id,org_id,person_id,token_hash,expires_at)
     VALUES (?,?,?,?, NOW() + (? || ' days')::interval)`,
    [newId("vml"), orgId, personId, hashTok(token), String(VOL_LINK_DAYS)]);
  return `${publicAppUrl()}/volunteer/me?t=${token}`;
}

async function readMagicLink(token) {
  if (!token) return null;
  const [r] = await query(
    `SELECT org_id, person_id FROM volunteer_magic_links
      WHERE token_hash=? AND expires_at > NOW()`, [hashTok(token)]);
  return r || null;
}

async function myPage(orgId, personId, { flash = "", error = "" } = {}) {
  const brand = await brandOf(orgId);
  const today = orgToday(await orgTz(orgId));                      // ORG_TZ_SEAM_OK
  const [p] = await query("SELECT id, name FROM donors WHERE id=? AND org_id=? AND deleted_at IS NULL", [personId, orgId]);
  if (!p) return null;
  const mine = await query(
    `SELECT su.id AS signup_id, su.status, su.position, su.checked_in_at, su.checked_out_at,
            s.id AS slot_id, s.date, s.start_time, s.end_time, s.capacity, s.notes,
            o.name AS opp_name, o.slug AS opp_slug, o.location, o.requires_waiver, o.requires_background_check,
            ${SLOT_COUNTS}
       FROM volunteer_signups su
       JOIN volunteer_slots s ON s.id=su.slot_id
       JOIN volunteer_opportunities o ON o.id=s.opportunity_id
      WHERE su.org_id=? AND su.person_id=? AND su.status IN ('confirmed','waitlisted') AND s.date >= ? AND s.cancelled_at IS NULL
      ORDER BY s.date, s.start_time`, [orgId, personId, today]);
  const summary = await volunteerSummary(orgId, personId);
  const creds = await credentialsFor(orgId, [personId], today);
  const mineCreds = creds.get(personId) || {};
  const needWaiver = mine.some(m => m.requires_waiver) && (!mineCreds.waiver || !mineCreds.waiver.ok);

  const shiftCards = mine.length ? mine.map(m => {
    const s = shapeSlot({ ...m, id: m.slot_id, opportunity_id: null });
    const badge = m.status === "waitlisted"
      ? `<span class="pill full">Waiting list${m.position ? ", number " + m.position : ""}</span>`
      : m.checked_out_at ? `<span class="pill open">Done</span>`
      : m.checked_in_at ? `<span class="pill open">Checked in</span>`
      : `<span class="pill open">Confirmed</span>`;
    return `<div class="card">
      <div class="row"><h2>${escapeHtml(m.opp_name)}</h2>${badge}</div>
      <p class="muted">${escapeHtml(s.when)}</p>
      ${m.location ? `<p class="small">${escapeHtml(m.location)}</p>` : ""}
      ${m.notes ? `<p class="small">${escapeHtml(m.notes)}</p>` : ""}
      <form method="post" action="/volunteer/me/cancel" style="margin-top:10px">
        <input type="hidden" name="t" value="${escapeHtml(arguments[2] && arguments[2].token || "")}">
        <input type="hidden" name="signup" value="${escapeHtml(m.signup_id)}">
        <button class="btn quiet small" type="submit">I cannot make this one</button>
      </form>
    </div>`;
  }).join("") : `<div class="card"><p class="muted">You are not signed up for anything yet.</p></div>`;

  return { brand, person: p, today, mine, summary, mineCreds, needWaiver, shiftCards };
}

app.get("/volunteer/me", donateLimiter, wrap(async (req, res) => {
  await READY;
  const token = String(req.query.t || "");
  const link = await readMagicLink(token);
  // MEMBERS-2 — the volunteer's page is a SECTION of "Your page" now. A live
  // link still works: it is exchanged for a supporter session and the person
  // lands on the one page that holds their shifts, their membership, their
  // tickets and their giving. An expired one falls through to the words
  // below, which are the words this page has always answered with.
  if (link) {
    const [o] = await query(`SELECT org_slug FROM orgs WHERE id=?`, [link.org_id]);
    if (o && o.org_slug) {
      supporterSession.setCookie(res, await supporterSession.mint(link.org_id, link.person_id));
      return res.redirect(303, `/you/${encodeURIComponent(o.org_slug)}`);
    }
  }
  if (!link) return res.status(404).send(publicPage({ title: "Link expired",
    brand: { band: "#0d5c3a", bandFg: "#fff", displayName: "" },
    body: `<div class="card"><h1>This link has expired.</h1><p class="muted">Volunteer links last ${VOL_LINK_DAYS} days. Ask the organization for a new one.</p></div>` }));
  const page = await myPage(link.org_id, link.person_id);
  if (!page) return res.status(404).send(publicPage({ title: "Not found",
    brand: { band: "#0d5c3a", bandFg: "#fff", displayName: "" },
    body: `<div class="card"><h1>This link is no longer valid.</h1></div>` }));
  const { brand, person, mine, summary, mineCreds, needWaiver } = page;
  const first = require("../shared/spokenName.cjs").spokenFirst(person.name);   // FIX-212
  const T = escapeHtml(token);

  const shiftCards = mine.length ? mine.map(m => {
    const s = shapeSlot({ ...m, id: m.slot_id, opportunity_id: null });
    const badge = m.status === "waitlisted"
      ? `<span class="pill full">Waiting list${m.position ? ", number " + m.position : ""}</span>`
      : m.checked_out_at ? `<span class="pill open">Done</span>`
      : m.checked_in_at ? `<span class="pill open">Checked in</span>`
      : `<span class="pill open">Confirmed</span>`;
    return `<div class="card">
      <div class="row"><h2>${escapeHtml(m.opp_name)}</h2>${badge}</div>
      <p class="muted">${escapeHtml(s.when)}</p>
      ${m.location ? `<p class="small">${escapeHtml(m.location)}</p>` : ""}
      ${m.notes ? `<p class="small">${escapeHtml(m.notes)}</p>` : ""}
      <form method="post" action="/volunteer/me/cancel" style="margin-top:10px">
        <input type="hidden" name="t" value="${T}">
        <input type="hidden" name="signup" value="${escapeHtml(m.signup_id)}">
        <button class="btn quiet small" type="submit">I cannot make this one</button>
      </form>
    </div>`;
  }).join("") : `<div class="card"><p class="muted">You are not signed up for anything yet.</p></div>`;

  const credLines = [];
  for (const k of VS.CREDENTIAL_KEYS) {
    const c = mineCreds[k];
    if (!c) continue;
    credLines.push(`<p class="small">${escapeHtml(c.sentence)}</p>`);
  }

  res.setHeader("Cache-Control", "no-store");
  res.send(publicPage({ title: `Your shifts · ${brand.displayName}`, brand, body: `
    ${req.query.done === "1" ? `<div class="ok">Saved. Thank you.</div>` : ""}
    ${req.query.cancelled === "1" ? `<div class="ok">Taken off that shift. Thank you for telling us.</div>` : ""}
    <div class="card">
      <h1>Hello${first ? `, ${escapeHtml(first)}` : ""}.</h1>
      <p class="muted">${summary.totalHours ? `You have given ${summary.totalHours} hours to ${escapeHtml(brand.displayName || "us")}.` : `Thank you for volunteering with ${escapeHtml(brand.displayName || "us")}.`}</p>
      ${credLines.join("")}
    </div>
    ${needWaiver ? `<div class="card">
      <h2>One thing first</h2>
      <p class="small">One of your shifts needs a signed waiver.</p>
      <a class="btn" href="/volunteer/me/waiver?t=${T}">Sign the waiver</a>
    </div>` : ""}
    <h2 style="margin:18px 2px 10px">Your shifts</h2>
    ${shiftCards}
    <div class="card">
      <h2>Log hours</h2>
      <p class="small">If you helped and nobody checked you in, add it here.</p>
      <form method="post" action="/volunteer/me/hours">
        <input type="hidden" name="t" value="${T}">
        <label for="d">Date</label><input id="d" name="date" type="date" required>
        <label for="h">Hours</label><input id="h" name="hours" type="number" step="0.25" min="0.25" max="24" required>
        <label for="r">What you did (optional)</label><input id="r" name="role" maxlength="120">
        <button class="btn" type="submit">Log my hours</button>
      </form>
    </div>` }));
}));

app.post("/volunteer/me/cancel", donateLimiter, express.urlencoded({ extended: false }), wrap(async (req, res) => {
  const link = await readMagicLink(String(req.body?.t || ""));
  if (!link) return res.redirect(303, "/volunteer/me");
  const [su] = await query("SELECT id FROM volunteer_signups WHERE id=? AND org_id=? AND person_id=?",
    [String(req.body?.signup || ""), link.org_id, link.person_id]);
  if (su) await cancelSignUp(link.org_id, su.id, { by: "the volunteer" });
  res.redirect(303, `/volunteer/me?t=${encodeURIComponent(String(req.body.t))}&cancelled=1`);
}));

app.post("/volunteer/me/hours", donateLimiter, express.urlencoded({ extended: false }), wrap(async (req, res) => {
  await READY;
  const link = await readMagicLink(String(req.body?.t || ""));
  if (!link) return res.redirect(303, "/volunteer/me");
  const VH = await import("../shared/volunteerHours.js");
  const v = VH.validateShift(req.body || {});
  if (v.ok) {
    const before = await volunteerSummary(link.org_id, link.person_id);
    await insertShift(link.org_id, link.person_id, v.shift,
      { via: "self", who: { id: "system:volunteer-link", name: "The volunteer, from their own page" } });
    await noteMilestone(link.org_id, link.person_id, before.hundredths);
  }
  res.redirect(303, `/volunteer/me?t=${encodeURIComponent(String(req.body.t))}&done=1`);
}));

// ── THE WAIVER, SIGNED ONLINE ────────────────────────────────────────────
// Steward records WHAT they agreed to (a hash of the words), who typed their
// name, when, and from where. An org that changes its waiver text does not
// silently change what past volunteers signed.
const DEFAULT_WAIVER = `I am taking part as a volunteer of my own free will. I will follow the organization's instructions and safety directions. I understand that volunteering may involve physical activity and I confirm I am fit to take part. I agree that the organization may contact me about the shifts I have signed up for.`;

app.get("/volunteer/me/waiver", donateLimiter, wrap(async (req, res) => {
  const link = await readMagicLink(String(req.query.t || ""));
  if (!link) return res.status(404).send(publicPage({ title: "Link expired",
    brand: { band: "#0d5c3a", bandFg: "#fff", displayName: "" },
    body: `<div class="card"><h1>This link has expired.</h1></div>` }));
  const brand = await brandOf(link.org_id);
  const [o] = await query("SELECT volunteer_waiver_text FROM orgs WHERE id=?", [link.org_id]);
  const text = (o && o.volunteer_waiver_text) || DEFAULT_WAIVER;
  res.setHeader("Cache-Control", "no-store");
  res.send(publicPage({ title: "Waiver", brand, body: `
    <div class="card">
      <h1>Waiver</h1>
      <p>${escapeHtml(text).replace(/\n/g, "<br>")}</p>
      <form method="post" action="/volunteer/me/waiver">
        <input type="hidden" name="t" value="${escapeHtml(String(req.query.t))}">
        <label for="sn">Type your full name to sign</label><input id="sn" name="signature" required maxlength="200" autocomplete="name">
        <button class="btn" type="submit">I agree</button>
      </form>
      <p class="small" style="margin-top:12px">Steward records your name, today's date and these exact words. Nothing else.</p>
    </div>` }));
}));

app.post("/volunteer/me/waiver", donateLimiter, express.urlencoded({ extended: false }), wrap(async (req, res) => {
  await READY;
  const link = await readMagicLink(String(req.body?.t || ""));
  if (!link) return res.redirect(303, "/volunteer/me");
  const signature = String(req.body?.signature || "").trim().slice(0, 200);
  if (!signature) return res.redirect(303, `/volunteer/me/waiver?t=${encodeURIComponent(String(req.body.t))}`);
  const [o] = await query("SELECT volunteer_waiver_text FROM orgs WHERE id=?", [link.org_id]);
  const text = (o && o.volunteer_waiver_text) || DEFAULT_WAIVER;
  const today = orgToday(await orgTz(link.org_id));                // ORG_TZ_SEAM_OK
  // A WAIVER SIGNED ONLINE EXPIRES IN A YEAR. Not a rule Steward invents out
  // of nowhere: it is the interval an org can change without losing the
  // record, and an expiry that is never set is a waiver nobody revisits.
  const expires = `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`;
  await run(`UPDATE volunteer_credentials SET superseded_at=NOW()
              WHERE org_id=? AND person_id=? AND kind='waiver' AND superseded_at IS NULL`, [link.org_id, link.person_id]);
  await run(
    `INSERT INTO volunteer_credentials (id,org_id,person_id,kind,signed_on,expires_on,signature_name,signature_ip,waiver_text_sha256,created_by,created_by_name)
     VALUES (?,?,?,'waiver',?,?,?,?,?,?,?)`,
    [newId("vc"), link.org_id, link.person_id, today, expires, signature,
     String(req.ip || "").slice(0, 60), crypto.createHash("sha256").update(text).digest("hex"),
     "system:volunteer-waiver", "The volunteer, from their own page"]);
  res.redirect(303, `/volunteer/me?t=${encodeURIComponent(String(req.body.t))}&done=1`);
}));

// Send a volunteer their own link. Staff action, and the ONE mail this file
// sends without the org turning reminders on, because it is a link somebody
// asked for rather than a message Steward decided to write.
app.post("/volunteer-hub/magic-link", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [p] = await query("SELECT id, name, email FROM donors WHERE id=? AND org_id=? AND deleted_at IS NULL",
    [String(req.body?.personId || ""), orgId]);
  if (!p) return res.status(404).json({ error: "Not found" });
  const url = await issueMagicLink(orgId, p.id);
  // COPIED, NOT SENT, unless the org asks for it to be sent. The default is
  // the coordinator's clipboard: she knows how she talks to her volunteers.
  if (req.body?.send === true) {
    const decision = await orgMaySendEmail(orgId);
    if (!decision.send) {
      return res.json({ url, sent: false,
        message: `Here is the link. Steward did not email it: ${decision.reason || "this organization has email turned off"}.` });
    }
    if (!p.email) return res.json({ url, sent: false, message: "Here is the link. There is no email address on this record." });
    // FIX-14 Part 4: the same per-person check as donor mail (deceased,
    // bounced, complained, unreachable, the block list).
    const person = await donorMailDecision("volunteer_link", p.email, orgId, { donorId: p.id });
    if (!person.send) {
      return res.json({ url, sent: false,
        message: `Here is the link. Steward did not email it: ${person.reason}.` });
    }
    const brand = await brandOf(orgId);
    const confirm = await require("../server/mail/sendGate").recordStaffConfirm({ orgId, to: p.email, what: "Volunteer page link", by: actor(req), about: `volunteer-link:${p.id}` });   // SEND-GATE-1: a person on staff pressed Send for this one link
    // FIX-15 Part 3 — HONEST "SENT". The provider answers a refusal with
    // { error } and does not throw, so this route said "Sent to x" for mail
    // the provider had turned away. It now reports what the provider said.
    const out = await resend.emails.send({
      from: process.env.DEMO_SMTP_FROM || "noreply@stewardapp.dev",
      to: p.email,
      _stewardOrgId: orgId, _stewardKind: "volunteer_link", _stewardDonorId: p.id,
      _stewardConfirm: confirm,
      subject: `Your volunteer page · ${brand.displayName}`,
      html: `<p>Here is your volunteer page. It shows the shifts you are signed up for, and you can cancel or log hours from it.</p>
             <p><a href="${url}">Open my volunteer page</a></p>
             <p style="font-size:13px;color:#5a554f">The link works for ${VOL_LINK_DAYS} days.</p>`,
    }).catch(e => ({ error: e })).finally(() => ONCE.letGo(confirm));
    if (!out || out.error) {
      const why = (out && out.error && out.error.message) || "no answer";
      console.error("[volunteer] magic link mail:", why);
      const maybe = !out || require("../server/core/whyNotSent").mayHaveGone(out.error);   // FIX-190
      return res.json({ url, sent: false, providerError: why, message: maybe ? `Here is the link. The email service didn't confirm the email to ${p.email}, so it may have gone. Ask them, or copy the link and send it yourself.` : `Here is the link. The email to ${p.email} did not go: the email provider said "${why}". Copy the link and send it yourself.` });
    }
    return res.json({ url, sent: true, message: `Sent to ${p.email}.` });
  }
  res.json({ url, sent: false, message: `Copy this and send it however you talk to ${p.name}. It works for ${VOL_LINK_DAYS} days.` });
}));

// ═══════════════════════════════════════════════════════════════════════════
//  CHECK-IN — a kiosk at the door, and a phone link
// ═══════════════════════════════════════════════════════════════════════════
//
// HOURS COME FROM THE CLOCK, not from what somebody remembers a week later.
// Check-in stamps the time, check-out stamps the time, and the difference
// becomes a volunteer_shifts row — the SAME table the total has always been
// summed from, so a checked-out shift and a hand-logged one are one number.
// The coordinator can edit it afterwards, because a clock is not a witness.

app.get("/volunteer-hub/kiosk/:slotId", requireAuth, wrap(async (req, res) => {
  await READY;
  const orgId = req.user.orgId;
  const [slot] = await query(
    `SELECT s.*, ${SLOT_COUNTS}, o.name AS opp_name FROM volunteer_slots s
       JOIN volunteer_opportunities o ON o.id=s.opportunity_id
      WHERE s.id=? AND s.org_id=?`, [req.params.slotId, orgId]);
  if (!slot) return res.status(404).json({ error: "Not found" });
  const rows = await query(
    `SELECT su.id, su.person_id, su.status, su.checked_in_at, su.checked_out_at, d.name
       FROM volunteer_signups su JOIN donors d ON d.id=su.person_id AND d.org_id=su.org_id
      WHERE su.slot_id=? AND su.org_id=? AND su.status IN ('confirmed','waitlisted','completed','no_show')
      ORDER BY d.name`, [req.params.slotId, orgId]);
  res.json({
    slot: { ...shapeSlot(slot), opportunityName: slot.opp_name },
    people: rows.map(r => ({ signupId: r.id, personId: r.person_id, name: r.name, status: r.status,
      checkedInAt: r.checked_in_at, checkedOutAt: r.checked_out_at })),
    sentence: "Tap a name to check somebody in. Their hours are logged from the shift's times at once, and you can change them afterwards on their record.",
  });
}));

app.post("/volunteer-hub/checkin", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  await READY;
  const orgId = req.user.orgId;
  const who = req.body?.kiosk === true ? SYS_KIOSK : actor(req);
  const [su] = await query(
    `SELECT su.*, s.date, s.start_time, s.end_time, s.name AS slot_name, s.opportunity_id, o.name AS opp_name,
            d.name AS person_name, r.name AS role_name
       FROM volunteer_signups su
       JOIN volunteer_slots s ON s.id=su.slot_id
       JOIN volunteer_opportunities o ON o.id=s.opportunity_id
       JOIN donors d ON d.id=su.person_id AND d.org_id=su.org_id
       LEFT JOIN volunteer_slot_roles r ON r.id=su.role_id
      WHERE su.id=? AND su.org_id=?`, [String(req.body?.signupId || ""), orgId]);
  if (!su) return res.status(404).json({ error: "Not found" });

  // PARITY-3 — CHECK-IN WRITES THE HOURS, from the shift's own times, dated
  // the day they are here: somebody checked in at a 9 to 12 shift gave three hours, and
  // a coordinator at the door should not have to come back to the phone at
  // noon for that to be true. The hours are a normal logged row, editable
  // after on the person's record (a late arrival, an early finish). A
  // thank-you DRAFT is written at the same moment; staff send it.
  // INPUT-1 item 6: before the shift's day, check-in asks; the hours always carry the shift's date.
  const shiftToday = orgToday(await orgTz(orgId));                 // ORG_TZ_SEAM_OK
  if (!su.checked_in_at) { const early = require("../server/volunteers/shiftDay").tooEarly("shift", su.date, shiftToday, req.body); if (early) return res.status(409).json(early); }
  if (!su.checked_in_at) {
    const hundredths = VS.slotHundredths({ startTime: su.start_time, endTime: su.end_time }) || 25;
    const before = await volunteerSummary(orgId, su.person_id);
    const hereOn = String(su.date).slice(0, 10) || shiftToday;
    const shiftId = su.hours_shift_id || await insertShift(orgId, su.person_id,
      { date: hereOn, hundredths, role: su.role_name || su.slot_name || su.opp_name, note: null,
        opportunityId: su.opportunity_id, slotId: su.slot_id, startTime: su.start_time, endTime: su.end_time },
      { via: "staff", who });
    await run("UPDATE volunteer_signups SET checked_in_at=NOW(), status='confirmed', hours_shift_id=?, updated_at=NOW() WHERE id=?", [shiftId, su.id]);
    const milestone = await noteMilestone(orgId, su.person_id, before.hundredths);
    const thanksDraft = milestone && milestone.draftId ? milestone.draftId : await draftThanksFor(orgId, su.id).catch(e => { console.error("[volunteer] thanks draft:", e.message); return null; });   // FIX-70: one letter for the hours: crossing a milestone wrote it
    return res.json({ ok: true, state: "checked_in", hours: hundredths / 100, shiftId, milestone, thanksDraft,
      message: `${su.person_name} is checked in. ${hundredths / 100} ${hundredths === 100 ? "hour" : "hours"} logged from the shift's times; change them on their record if they came late or left early.${thanksDraft ? " A thank-you is drafted for you to send." : ""}` });
  }
  if (su.checked_out_at) {
    return res.json({ ok: true, state: "already_out", message: `${su.person_name} is already checked out.` });
  }

  // PARITY-3 — hours already written at check-in: check-out only marks them
  // done. A sign-up checked in before this build (no hours yet) still gets
  // the clock below.
  if (su.hours_shift_id) {
    await run("UPDATE volunteer_signups SET checked_out_at=NOW(), status='completed', updated_at=NOW() WHERE id=?", [su.id]);
    if (orgTime.orgToday(await orgTz(orgId), new Date(su.checked_in_at)) < String(su.date).slice(0, 10)) await draftThanksFor(orgId, su.id).catch(e => console.error("[volunteer] thanks draft:", e.message));   // ORG_TZ_SEAM_OK FIX-70: checked in early, so no hours and no thank-you until now
    return res.json({ ok: true, state: "checked_out", shiftId: su.hours_shift_id,
      message: `${su.person_name} is checked out. Their hours were logged at check-in.` });
  }
  // CHECK-OUT: the hours are the clock, rounded to the nearest quarter hour.
  // Rounded rather than exact because nobody's day is 3.7166 hours, and a
  // grant report full of six-decimal figures is a report nobody trusts.
  const [now] = await query("SELECT NOW() AS t", []);
  const mins = Math.max(0, Math.round((new Date(now.t) - new Date(su.checked_in_at)) / 60000));
  const quarters = Math.max(1, Math.round(mins / 15));             // never zero: they were here
  const hundredths = Math.min(24 * 100, quarters * 25);
  const before = await volunteerSummary(orgId, su.person_id);
  // INPUT-1: the shift's date (check-in before the day asks first, server/volunteers/shiftDay.js).
  const workedOn = String(su.date).slice(0, 10) || shiftToday;   // INPUT-1: the shift's date
  const shiftId = await insertShift(orgId, su.person_id,
    { date: workedOn, hundredths, role: su.opp_name, note: null },
    { via: "staff", who });
  await run("UPDATE volunteer_signups SET checked_out_at=NOW(), status='completed', hours_shift_id=?, updated_at=NOW() WHERE id=?",
    [shiftId, su.id]);
  const milestone = await noteMilestone(orgId, su.person_id, before.hundredths);
  res.json({ ok: true, state: "checked_out", hours: hundredths / 100, shiftId, milestone,
    message: `${su.person_name} is checked out. ${hundredths / 100} hours logged, rounded to the nearest quarter hour. You can change it on the shift.` });
}));

app.post("/volunteer-hub/signups/:id/no-show", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const [su] = await query(
    "UPDATE volunteer_signups SET status='no_show', updated_at=NOW() WHERE id=? AND org_id=? AND status IN ('confirmed','waitlisted') RETURNING person_id",
    [req.params.id, req.user.orgId]);
  if (!su) return res.status(404).json({ error: "Not found" });
  // WIRE-1: a missed shift is a person to check in with, as a step on the
  // Thread. It opens the step and sends nothing.
  const thread = su.person_id && openCareThread
    ? await openCareThread(req.user.orgId, su.person_id, { label: "Check in after a missed shift", dueInDays: 2, path: "volunteer-no-show" })
    : null;
  res.json({ ok: true, threadId: thread ? thread.id : null,
    message: `Marked as not having come. No hours were written, because none were given.${thread ? " A check-in step is on the Thread." : ""}` });
}));

// Staff sign somebody up, and staff cancel. The same two functions the public
// page uses, so capacity behaves identically whichever door it came through.
app.post("/volunteer-hub/signups", requireAuth, checkWriteAccess, require("../server/volunteers/shiftRules").overlapGate(query), wrap(async (req, res) => {   // STALE-2: a clash asks first
  await READY;
  const orgId = req.user.orgId, who = actor(req);
  const [slot] = await query("SELECT id FROM volunteer_slots WHERE id=? AND org_id=? AND cancelled_at IS NULL",
    [String(req.body?.slotId || ""), orgId]);
  if (!slot) return res.status(404).json({ error: "Not found", message: "That shift does not exist." });
  const personId = String(req.body?.personId || "");
  const [p] = await query("SELECT id, name FROM donors WHERE id=? AND org_id=? AND deleted_at IS NULL", [personId, orgId]);
  if (!p) return res.status(404).json({ error: "Not found", message: "That person is not on file." });
  const roleId = req.body?.roleId ? String(req.body.roleId) : null;
  const r = await signUp(orgId, slot.id, p.id, { source: "staff", who, roleId });
  if (r.error === "closed") return res.status(409).json({ error: "closed", message: "That shift is closed." });
  if (r.error === "role_gone") return res.status(404).json({ error: "Not found", message: "That role is not on this shift." });
  const inRole = r.roleName ? ` as ${r.roleName}` : "";
  delete r.slot;
  res.status(201).json({ ...r,
    message: r.already ? `${p.name} was already on this shift.`
      : r.status === "waitlisted" ? `${p.name} is on the waiting list${inRole}, number ${r.position}. ${r.roleName ? "That role" : "The shift"} is full.`
      : `${p.name} is confirmed${inRole}.` });
}));

app.post("/volunteer-hub/signups/:id/cancel", requireAuth, wrap(async (req, res) => {
  const r = await cancelSignUp(req.user.orgId, req.params.id, { by: actor(req).name });
  if (!r.ok) return res.status(404).json({ error: "Not found" });
  // STALE-2 (W-1107-Volunteers-25X): the line names who came off, never a bare "Cancelled.".
  const [off] = await query("SELECT d.name FROM volunteer_signups su JOIN donors d ON d.id=su.person_id AND d.org_id=su.org_id WHERE su.id=? AND su.org_id=?", [req.params.id, req.user.orgId]);
  const who = (off && off.name) || "They";
  res.json({ ok: true, promoted: r.promoted,
    message: r.promoted
      ? `${who} is off this shift. ${r.promoted.name} came off the waiting list into the place. Steward has not written to them: telling them is yours.`
      : `${who} is off this shift.` });
}));

// ── MILESTONES ───────────────────────────────────────────────────────────
// Crossing 25, 50 or 100 hours writes a DRAFT for the coordinator. It does
// not thank anybody: she wrote every word, she turned it on, and each send
// is hers. Fires ONCE per milestone, which the column enforces.
async function noteMilestone(orgId, personId, previousHundredths) {
  await READY;
  try {
    const after = await volunteerSummary(orgId, personId);
    const crossed = VS.milestoneCrossed(previousHundredths, after.hundredths);
    if (!crossed) return null;
    const [d] = await query("SELECT name, volunteer_milestone_hours AS done FROM donors WHERE id=? AND org_id=?", [personId, orgId]);
    if (!d || Number(d.done || 0) >= crossed) return null;
    await run("UPDATE donors SET volunteer_milestone_hours=? WHERE id=? AND org_id=?", [crossed, personId, orgId]);
    const [org] = await query("SELECT name FROM orgs WHERE id=?", [orgId]);
    const orgName = await donorFacingOrgName(orgId, (org && org.name) || "").catch(() => (org && org.name) || "");
    const today = orgToday(await orgTz(orgId));                    // ORG_TZ_SEAM_OK
    // SURVEY-1 — the optional follow-up. When the org has chosen a volunteer
    // survey (Communications, Surveys), this thank-you carries that person's
    // own link to it. It is still a draft: the coordinator reads it and sends it.
    const [vs] = await query(
      `SELECT s.id, s.slug, s.mode, o.org_slug FROM orgs o JOIN surveys s ON s.id = o.volunteer_survey_id AND s.org_id = o.id
        WHERE o.id=? AND s.status='open'`, [orgId]).catch(() => []);
    const surveyLine = vs
      ? `If you have two minutes, tell us how it has been: ${vs.mode === "named" ? SL.personalUrl(vs.org_slug, vs.slug, vs.id, personId) : SL.publicUrl(vs.org_slug, vs.slug)}\n\n`
      : "";
    const body = `${(await import("../shared/greeting.js")).greetingLine(d)}\n\n`
      + `You have now given ${crossed} hours to ${orgName}.\n\n`
      + `That is a lot of Saturdays, and we notice. Thank you.\n\n`
      + surveyLine
      + `With thanks,\n${orgName}`;
    // INTO `milestone_drafts`, which is the table the review queue already
    // reads — not a second drafts table nobody opens. `milestone_key` makes
    // it idempotent by name as well as by the column above.
    const draftId = newId("md"), wrote = await run(
      `INSERT INTO milestone_drafts (id, org_id, donor_id, milestone_key, subject, body, status, words_rule) VALUES (?,?,?,?,?,?, 'pending_review',1)`,
      [draftId, orgId, personId, `volunteer_hours_${crossed}`, `Thank you for ${crossed} hours`, body]).catch(e => { console.error("[volunteer] milestone draft:", e.message); return null; });
    console.log(`[volunteer] ${personId} crossed ${crossed} hours on ${today} — draft written for the coordinator`);
    return { hours: crossed, draftId: wrote ? draftId : null };
  } catch (e) { console.error("[volunteer] milestone:", e.message); return null; }
}

// ── REPORTS ──────────────────────────────────────────────────────────────
// Hours by person, by program and by month. EVERY NUMBER OPENS: each figure
// carries the `rows` key its drill-through re-fetches, so the number on the
// screen and the rows behind it are one query and cannot drift.

app.get("/volunteer-hub/report", requireAuth, wrap(async (req, res) => {
  await READY;
  const orgId = req.user.orgId;
  const today = orgToday(await orgTz(orgId));                      // ORG_TZ_SEAM_OK
  const from = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.from || "")) ? String(req.query.from) : `${today.slice(0, 4)}-01-01`;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.to || "")) ? String(req.query.to) : today;

  // FLOWS-4 (W-1109-Volunteers-26): the three breakdowns are three groupings of
  // one set of rows, each logged shift once (server/volunteers/hoursReport.js).
  const { byPerson, byProgram, byMonth } = await HR.breakdowns(query, orgId, from, to);
  const total = byPerson.reduce((a, r) => a + Number(r.h), 0);
  const named = byPerson.filter(r => r.id !== HR.ERASED_KEY);
  const erasedRow = byPerson.find(r => r.id === HR.ERASED_KEY);
  res.json({
    from, to,
    totalHundredths: total, totalHours: total / 100, people: named.length,
    // HONEST-10 item 4: erased people's hours are one line with no record to open, kept in the total.
    byPerson: byPerson.map(r => ({ personId: r.id === HR.ERASED_KEY ? null : r.id, erased: r.id === HR.ERASED_KEY || undefined,
      name: r.name, hours: Number(r.h) / 100, shifts: r.n, rows: "person:" + r.id })),
    byProgram: byProgram.map(r => ({ program: r.program, hours: Number(r.h) / 100, shifts: r.n, rows: "program:" + r.program })),
    byMonth: byMonth.map(r => ({ month: r.month, hours: Number(r.h) / 100, shifts: r.n, rows: "month:" + r.month })),
    definitions: {
      total: `Every hour on a shift dated between ${from} and ${to}, in your organization's time zone. Hours come from a check-out, from the coordinator, from the volunteer's own page, or from an import.`,
      program: "The program of the opportunity the hours were given to (named on the hours, or the shift somebody was checked in to), and the role written on the hours otherwise. Each entry is counted once.",
      person: `One row per person, whether or not they also give.${erasedRow ? ` "${HR.ERASED_LINE}" is the hours of people whose records were erased: the hours stay in the total, their names do not.` : ""}`,
    },
    sentence: total
      ? (erasedRow
        ? `${total / 100} hours between ${from} and ${to}: ${(total - Number(erasedRow.h)) / 100} from ${named.length} ${named.length === 1 ? "person" : "people"} and ${Number(erasedRow.h) / 100} from people since erased.`
        : `${total / 100} hours from ${named.length} ${named.length === 1 ? "person" : "people"}, between ${from} and ${to}.`)
      : `No hours are recorded between ${from} and ${to}.`,
  });
}));

// The rows behind one of those numbers. A GET, and it writes nothing.
app.get("/volunteer-hub/report/rows", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const key = String(req.query.rows || "");
  const from = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.from || "")) ? String(req.query.from) : "0001-01-01";
  const to = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.to || "")) ? String(req.query.to) : "9999-12-31";
  const [kind, ...rest] = key.split(":");
  const value = rest.join(":");
  const where = HR.rowsWhere(kind);
  if (!where) return res.status(400).json({ error: "unknown_rows", message: "That is not a figure this report can open." });
  // FLOWS-4: the same rows the figure was summed from, each entry once.
  const rows = await query(
    `SELECT x.id, x.date, x.hours, x.role, x.via, x.person_id, x.name, x.opportunity, x.opp_program AS program
       FROM (${HR.SHIFT_ROWS}) x WHERE ${where}
      ORDER BY x.date DESC NULLS LAST, x.id LIMIT 2000`, [orgId, from, to, value]);
  const total = rows.reduce((a, r) => a + Math.round(Number(r.hours) * 100), 0);
  res.json({ rows: rows.map(r => ({ ...r, hours: Number(r.hours) })), count: rows.length,
    totalHours: total / 100,
    sentence: `${rows.length} ${rows.length === 1 ? "shift" : "shifts"}, ${total / 100} hours. This is every row behind that number.` });
}));

// THE GRANT-READY EXPORT. A funder asks for volunteer hours in a form a
// finance officer can check: one row per shift, with the person, the date,
// the hours, the program and where the number came from. No totals row,
// because a spreadsheet's own SUM is the one a funder will trust.
app.get("/volunteer-hub/report/export.csv", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const today = orgToday(await orgTz(orgId));                      // ORG_TZ_SEAM_OK
  const from = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.from || "")) ? String(req.query.from) : `${today.slice(0, 4)}-01-01`;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.to || "")) ? String(req.query.to) : today;
  const rows = await query(
    `SELECT x.name, x.email, x.date, x.hours, COALESCE(x.opportunity, x.role, '') AS what,
            COALESCE(x.opp_program, '') AS program, x.via
       FROM (${HR.SHIFT_ROWS}) x ORDER BY x.date, x.name`, [orgId, from, to]);   // FLOWS-4: each entry once
  // A leading =, +, - or @ (or a tab, or a CR) is a formula to a spreadsheet, not a value.
  const esc = require("../server/shared/csvCell").csvCell;
  const head = ["Volunteer", "Email", "Date", "Hours", "What they did", "Program", "How it was recorded"];
  const body = rows.map(r => [r.name, r.email || "", r.date, Number(r.hours), r.what, r.program,
    { staff: "Coordinator", self: "The volunteer", import: "Imported" }[r.via] || r.via].map(esc).join(","));
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="volunteer-hours-${from}-to-${to}.csv"`);
  res.send("﻿" + [head.map(esc).join(","), ...body].join("\r\n") + "\r\n");
}));

// ── THE CROSSOVER ────────────────────────────────────────────────────────
// The thing nobody else does. Read here, once, so Home and the profile show
// the same two numbers with the same two sentences.
app.get("/volunteer-hub/crossover", requireAuth, wrap(async (req, res) => {
  await READY;
  // The crossover is a question ABOUT GIVING, asked of volunteers. A
  // coordinator is refused it by name, for the same reason they are refused
  // the givers view: the boundary is what they can see, not where it lives.
  if (req.user.role === "volunteer_coordinator") {
    return res.status(403).json({ error: "coordinator_scope",
      message: "Your account covers volunteers and hours. Who gives is part of giving." });
  }
  const orgId = req.user.orgId;
  const [org] = await query("SELECT name FROM orgs WHERE id=?", [orgId]);
  const orgName = await donorFacingOrgName(orgId, (org && org.name) || "").catch(() => (org && org.name) || "your organization");
  // TRUST-3 item 2: one rule for the counts and the rows they open (shared/numbers/volunteerAsk.js): Active volunteers.
  const XA = require("../shared/numbers/volunteerAsk");
  const xc = await XA.crossoverCounts(query, orgId);
  const both = { c: xc.gives_and_volunteers }, never = { c: xc.volunteer_never_asked };
  const figures = VS.crossoverSentences({
    bothCount: both.c, volunteerNeverAskedCount: never.c, orgName });
  res.json({ figures, bothCount: both.c, neverAskedCount: never.c,
    nextStep: never.c ? {
      label: `Ask the ${never.c} ${never.c === 1 ? "volunteer" : "volunteers"} who have never been asked`,
      why: `They already say yes to ${orgName} with their time. Nobody has asked them for a gift.`,
    } : null,
    definitions: { bothCount: XA.DEFINITIONS.gives_and_volunteers, neverAskedCount: XA.DEFINITIONS.volunteer_never_asked } });
}));

app.get("/volunteer-hub/crossover/rows", requireAuth, wrap(async (req, res) => {
  if (req.user.role === "volunteer_coordinator") return res.status(403).json({ error: "coordinator_scope" });
  const orgId = req.user.orgId;
  const which = String(req.query.which || "");
  const xToday = orgToday(await orgTz(orgId));                    // ORG_TZ_SEAM_OK — VOL-3: served hours only
  const XA = require("../shared/numbers/volunteerAsk");   // TRUST-3: the same rule as the counts
  let sql;
  if (which === "gives_and_volunteers") {
    sql = `SELECT d.id, d.name, d.total_giving,
                  (SELECT COALESCE(SUM(round(vs.hours*100)),0) FROM volunteer_shifts vs WHERE vs.person_id=d.id AND vs.org_id=d.org_id AND ${SERVED_RULE.SERVED("vs", xToday)})::bigint AS h
             FROM donors d WHERE d.org_id=? AND ${XA.WHERE.gives_and_volunteers("d")}
             ORDER BY d.total_giving DESC NULLS LAST, d.name`;
  } else if (which === "volunteer_never_asked") {
    sql = `SELECT d.id, d.name, d.total_giving,
                  (SELECT COALESCE(SUM(round(vs.hours*100)),0) FROM volunteer_shifts vs WHERE vs.person_id=d.id AND vs.org_id=d.org_id AND ${SERVED_RULE.SERVED("vs", xToday)})::bigint AS h
             FROM donors d WHERE d.org_id=? AND ${XA.WHERE.volunteer_never_asked("d")}
             ORDER BY h DESC, d.name`;
  } else return res.status(400).json({ error: "unknown_rows" });
  const rows = await query(sql, [orgId]);
  res.json({ rows: rows.map(r => ({ id: r.id, name: r.name, lifetimeGiving: Number(r.total_giving || 0), hours: Number(r.h) / 100 })),
    count: rows.length });
}));

// ── SHIFT REMINDERS ──────────────────────────────────────────────────────
// OFF BY DEFAULT, per org, and the demo org never sends at all. Driven by an
// ops route rather than a timer so a suite can run it deliberately, exactly
// like every other sweep in this codebase.
// ADMIN ONLY, the same bar as /workflows/run-sweeps: it is the scheduled
// path, run by hand. It mails volunteers, so it is not a staff button.
// PARITY-3: it DRAFTS now, for the caller's own org, and sends nothing.
app.post("/volunteer-hub/run-reminders", requireAuth, requireAdmin, wrap(async (req, res) => {
  const out = await runVolunteerReminders(req.user.orgId);
  res.json({ ...out, sent: 0, sentence: out.drafted
    ? `${out.drafted} reminder${out.drafted === 1 ? "" : "s"} drafted for tomorrow's shifts. Nothing is sent until somebody presses Send.`
    : "Nothing new to draft. A reminder is drafted the day before a shift for each person confirmed on it." });
}));

// PARITY-3 — THE REMINDER IS A DRAFT NOW. It used to send by itself for an
// org that had turned reminders on. The standing rule is that nothing reaches
// a volunteer without a person pressing Send, so the hourly sweep writes a
// draft per person on tomorrow's shifts (one per sign-up, keyed, so the extra
// passes write nothing) and staff send them from Schedule, To send, in one
// tap. The demo org gets drafts like any other; it never sends, at the press.
async function runVolunteerReminders(onlyOrgId = null) {
  const out = { orgsConsidered: 0, drafted: 0 };
  const orgs = onlyOrgId ? [{ id: onlyOrgId }] : await query(
    `SELECT DISTINCT s.org_id AS id FROM volunteer_slots s
      WHERE s.cancelled_at IS NULL AND s.date BETWEEN to_char(NOW() - INTERVAL '1 day','YYYY-MM-DD') AND to_char(NOW() + INTERVAL '3 days','YYYY-MM-DD')`, []);
  // SENDS-2 item 3: every org with a reminder waiting sets aside the ones whose shift is not tomorrow.
  const withReminders = onlyOrgId ? [onlyOrgId] : await TO_SEND.orgsWithReminders({ query });
  for (const id of withReminders) {
    try { out.expired = (out.expired || 0) + await TO_SEND.expireReminders({ query, run, orgToday, orgTz }, id); }
    catch (e) { console.error(`[volunteer] reminder expiry ${id}:`, e.message); }
  }
  for (const org of orgs) {
    out.orgsConsidered++;
    try {
      const today = orgToday(await orgTz(org.id));                 // ORG_TZ_SEAM_OK
      out.drafted += await draftRemindersFor(org.id, today);
      out.missYou = (out.missYou || 0) + await draftMissYouFor(org.id, today);   // VOL-PAGE-1: drafts only
    } catch (e) { console.error(`[volunteer] reminder drafts ${org.id}:`, e.message); }
  }
  return out;
}

// ═══════════════════════════════════════════════════════════════════════════
//  PARITY-3 PART 4 · THE SCHEDULE: ROLES, FOOTERS, CONFLICTS, BULK, ROSTER
// ═══════════════════════════════════════════════════════════════════════════
//
// A shift (a "slot" in the tables) has a name, a colour, a venue and a place
// within it, roles that each need a number of people, and is published or a
// draft. Every number under a shift comes from VS.shiftFooter, computed here
// once and read by the calendar, the list, the roster and the CSV, so no two
// of them can disagree. Capacity is still decided only by signUp above.

const civilAdd = (iso, n) => VS.addDaysCivil(iso, n);
function weekOf(today) {
  // Monday to Sunday, the week containing the org's today.
  const d = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10)));
  const back = (d.getUTCDay() + 6) % 7;
  const from = civilAdd(today, -back);
  return { from, to: civilAdd(from, 6) };
}

// Every shift in a window (or a list of ids), with its roles, its people, its
// footer and the conflicts its people are in.
async function scheduleRows(orgId, { from = null, to = null, slotIds = null, opportunityId = null } = {}) {
  await READY;
  const where = ["s.org_id=?", "s.cancelled_at IS NULL"], args = [orgId];
  if (slotIds) { where.push("s.id = ANY(?)"); args.push(slotIds); }
  else { where.push("s.date BETWEEN ? AND ?"); args.push(from, to); }
  if (opportunityId) { where.push("s.opportunity_id = ?"); args.push(opportunityId); }
  const slots = await query(
    `SELECT s.*, o.name AS opp_name, o.slug AS opp_slug, o.location AS opp_location
       FROM volunteer_slots s JOIN volunteer_opportunities o ON o.id=s.opportunity_id AND o.org_id=s.org_id
      WHERE ${where.join(" AND ")} ORDER BY s.date, s.start_time, s.id LIMIT 2000`, args);
  const ids = slots.map(s => s.id);
  const roles = ids.length ? await query(
    `SELECT * FROM volunteer_slot_roles WHERE org_id=? AND slot_id = ANY(?) ORDER BY sort, name, id`, [orgId, ids]) : [];
  const people = ids.length ? await query(
    `SELECT su.id, su.slot_id, su.person_id, su.status, su.position, su.role_id, su.checked_in_at, su.checked_out_at,
            su.hours_shift_id, d.name, d.email
       FROM volunteer_signups su JOIN donors d ON d.id=su.person_id AND d.org_id=su.org_id AND d.deleted_at IS NULL
      WHERE su.org_id=? AND su.slot_id = ANY(?) AND su.status IN (${require("../server/volunteers/personShifts").SCHEDULE_STATUS_SQL})
      ORDER BY (su.status='waitlisted'), su.position NULLS FIRST, d.name`, [orgId, ids]) : [];
  // Conflicts: a person's places on the same days, wherever those places are.
  const dates = [...new Set(slots.map(s => s.date))];
  // STALE-2: computed from the places as they stand; a deleted person holds none (server/volunteers/shiftRules.js).
  const places = dates.length ? await query(require("../server/volunteers/shiftRules").CONFLICT_PLACES_SQL, [orgId, dates]) : [];
  const conflicts = VS.findConflicts(places);
  const inConflict = new Map();   // slotId -> Set(personId)
  for (const c of conflicts) for (const sid of [c.a, c.b]) {
    if (!inConflict.has(sid)) inConflict.set(sid, new Set());
    inConflict.get(sid).add(c.personId);
  }
  const rolesBy = new Map(), peopleBy = new Map();
  for (const r of roles) { if (!rolesBy.has(r.slot_id)) rolesBy.set(r.slot_id, []); rolesBy.get(r.slot_id).push(r); }
  for (const p of people) { if (!peopleBy.has(p.slot_id)) peopleBy.set(p.slot_id, []); peopleBy.get(p.slot_id).push(p); }
  const shapePerson = p => ({ signupId: p.id, personId: p.person_id, name: p.name, email: p.email || null,
    status: p.status, position: p.position, roleId: p.role_id || null,
    checkedInAt: p.checked_in_at, checkedOutAt: p.checked_out_at, hoursShiftId: p.hours_shift_id || null,
    conflict: !!(inConflict.get(p.slot_id) && inConflict.get(p.slot_id).has(p.person_id)) });
  const shifts = slots.map(s => {
    const ps = peopleBy.get(s.id) || [];
    const count = (list, st) => list.filter(p => p.status === st).length;
    const rs = (rolesBy.get(s.id) || []).map(r => {
      const mine = ps.filter(p => p.role_id === r.id);
      const st = VS.roleState({ needed: r.needed, confirmed: count(mine, "confirmed"), completed: count(mine, "completed"), waitlisted: count(mine, "waitlisted") });
      return { id: r.id, name: r.name, needed: r.needed, picture: r.picture || null, scheduled: st.scheduled, waitlisted: st.waitlisted, short: st.short,
        full: st.full, people: mine.map(shapePerson) };
    });
    const hundredths = VS.slotHundredths({ startTime: s.start_time, endTime: s.end_time }) || 0;
    const footer = VS.shiftFooter({ roles: rs.map(r => ({ needed: r.needed, confirmed: r.scheduled, waitlisted: r.waitlisted })),
      capacity: s.capacity, confirmed: count(ps, "confirmed"), completed: count(ps, "completed"),
      waitlisted: count(ps, "waitlisted"), hundredths });
    return {
      id: s.id, opportunityId: s.opportunity_id, opportunityName: s.opp_name, opportunitySlug: s.opp_slug,
      name: s.name || s.opp_name, ownName: s.name || null, color: s.color || null,
      venue: s.venue || s.opp_location || null, ownVenue: s.venue || null, locationDetail: s.location_detail || null,
      published: s.published !== false, date: s.date, endDate: s.end_date || null, startTime: s.start_time, endTime: s.end_time,
      when: `${dayWords(s.date)}, ${VS.timeRangeWords(s.start_time, s.end_time)}`,
      hours: hundredths / 100, capacity: s.capacity, notes: s.notes || null,
      roles: rs,
      people: ps.filter(p => !p.role_id || !rs.length).map(shapePerson),
      footer: { ...footer, hours: footer.hoursHundredths / 100 },
      conflicts: inConflict.has(s.id) ? inConflict.get(s.id).size : 0,
    };
  });
  return { shifts, conflicts };
}
SCHEDULE.rows = scheduleRows;

// The two numbers the Volunteers screen leads with: shifts short of people
// this week, and the conflicts in them. One function, so the count and the
// list it opens are the same rows.
async function weekProblems(orgId) {
  const today = orgToday(await orgTz(orgId));                     // ORG_TZ_SEAM_OK
  const wk = weekOf(today);
  const { shifts, conflicts } = await scheduleRows(orgId, { from: wk.from, to: wk.to });
  const short = shifts.filter(s => s.published && s.footer.short > 0);
  return { week: wk, today, short, conflicts: require("../server/volunteers/shownConflicts").conflictRows(shifts, conflicts) };
}

require("../server/volunteers/weekProblemsHook").set(weekProblems);   // VOL-3: the header cards' sources read the same rows
app.get("/volunteer-hub/schedule", requireAuth, wrap(async (req, res) => {
  await READY;
  const orgId = req.user.orgId;
  const today = orgToday(await orgTz(orgId));                     // ORG_TZ_SEAM_OK
  const okDate = d => VS.DATE_RE.test(String(d || ""));
  const from = okDate(req.query.from) ? String(req.query.from) : weekOf(today).from;
  let to = okDate(req.query.to) ? String(req.query.to) : civilAdd(from, 6);
  if (to < from) to = from;
  if (VS.daysBetweenCivil(from, to) > 62) to = civilAdd(from, 62);
  const { shifts, conflicts } = await scheduleRows(orgId, { from, to, opportunityId: req.query.opportunityId ? String(req.query.opportunityId) : null });
  const wp = await weekProblems(orgId);
  const opps = await query(`SELECT id, name FROM volunteer_opportunities WHERE org_id=? AND archived_at IS NULL ORDER BY name`, [orgId]);
  const shown = require("../server/volunteers/shownConflicts").conflictRows(shifts, conflicts);   // FRESH-3: the counter is the tags' own rows
  res.json({ from, to, today, shifts, conflicts: shown.length, shownConflicts: shown,
    week: { from: wp.week.from, to: wp.week.to, short: wp.short.length, conflicts: wp.conflicts.length },
    opportunities: opps, colours: VS.SHIFT_COLOURS, definitions: VS.FOOTER_SENTENCES,
    sentence: shifts.length
      ? `${shifts.length} ${shifts.length === 1 ? "shift" : "shifts"} from ${dayWords(from)} to ${dayWords(to)}. Short means a role still needs people; a conflict is somebody on two shifts at once.`
      : "No shifts in these dates. Add one from an opportunity, or copy last week's." });
}));

// The rows behind the two week numbers: every short shift, every conflict.
// PARITY-3 Part 3 — the four numbers across the top of the Volunteers screen.
// Each opens its rows: on the roster (the list itself, FIX-31), pending
// applications (Applications), and this week's conflicts and short shifts
// (the problems below), from the same functions those screens call.
app.get("/volunteer-hub/counts", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const GRP = require("../server/groups/groups");
  // FIX-31: the first number is everyone on the roster, the newest included.
  // "Active" (an hour in twelve months) read 0 the day someone joined, above a
  // list that showed them. Served lately is the line under it, not the tile.
  // VOL-3 item 1: the tile counts ACTIVE volunteers and says so; paused and former are named beside it.
  const f = await GRP.buildDonorFilter(orgId, { role: "volunteer" });
  const today = orgToday(await orgTz(orgId));                     // ORG_TZ_SEAM_OK
  const since = orgTime.addDays(today, -90);
  const [a] = await query(`SELECT COUNT(*) FILTER (WHERE ${VSTATUS.ACTIVE_SQL("donors")})::int AS n,
      COUNT(*) FILTER (WHERE NOT ${VSTATUS.ACTIVE_SQL("donors")})::int AS resting,
      COUNT(*) FILTER (WHERE ${VSTATUS.ACTIVE_SQL("donors")} AND EXISTS (SELECT 1 FROM volunteer_shifts vx WHERE vx.org_id = donors.org_id AND vx.person_id = donors.id AND vx.date >= ? AND ${SERVED_RULE.SERVED("vx", today)}))::int AS served
    FROM donors WHERE ${f.whereSql}`, [since, ...f.params]);
  const [p] = await query(`SELECT COUNT(*)::int AS n FROM volunteer_applications a WHERE a.org_id=? AND COALESCE(a.via,'page')='page' AND ${require("../server/volunteers/alreadyVolunteer").WAITING("a")}`, [orgId]);   // ATLAS-10: the list's own count
  const wp = await weekProblems(orgId);
  res.json({
    roster: { value: a.n, resting: a.resting, sentence: VSTATUS.ACTIVE_SENTENCE,
              source: { key: "volunteers-active", params: {} },
              served: { value: a.served, since, sentence: "Of them, the people with a shift in the last 90 days, up to today.",
                        source: { key: "volunteers-active", params: { servedSince: since } } } },
    pending: { value: p.n, sentence: "Applications from your volunteer page waiting for Approve or Decline.", source: { key: "volunteer-applications-pending", params: {} } },
    conflicts: { value: wp.conflicts.length, sentence: "This week, the same person with a place on two shifts that overlap in time.", source: { key: "volunteer-week-conflicts", params: {} } },
    short: { value: wp.short.length, sentence: "Published shifts this week, Monday to Sunday, where at least one role still needs people.", source: { key: "volunteer-week-short", params: {} } },
  });
}));

app.get("/volunteer-hub/schedule/problems", requireAuth, wrap(async (req, res) => {
  const wp = await weekProblems(req.user.orgId);
  res.json({ week: wp.week,
    short: wp.short.map(s => ({ id: s.id, name: s.name, when: s.when, short: s.footer.short, needed: s.footer.needed, scheduled: s.footer.scheduled })),
    conflicts: wp.conflicts,
    definitions: { short: "Published shifts this week, Monday to Sunday, where at least one role still needs people.",
      conflicts: "The same person with a place on two shifts that overlap in time. Back to back is not a conflict." } });
}));

// Fill a role from its waiting list while it has room, first come first.
// Called inside the slot's transaction, after a role's number goes up.
async function fillRoleTx(tx, slotId, roleId, needed) {
  const q = (sql, params) => queryTx(tx, sql, params);
  const promoted = [];
  for (;;) {
    const [c] = await q(`SELECT COUNT(*) FILTER (WHERE status IN ('confirmed','completed'))::int AS n FROM volunteer_signups
                          WHERE slot_id=? AND role_id IS NOT DISTINCT FROM ?`, [slotId, roleId]);
    if (needed !== null && c.n >= needed) break;
    const waiting = await q(`SELECT id, status, position, created_at AS "createdAt" FROM volunteer_signups
                              WHERE slot_id=? AND status='waitlisted' AND role_id IS NOT DISTINCT FROM ?
                              ORDER BY position NULLS LAST, created_at, id`, [slotId, roleId]);
    const next = VS.promoteFromWaitlist(waiting);
    if (!next) break;
    await runTx(tx, "UPDATE volunteer_signups SET status='confirmed', position=NULL, updated_at=NOW() WHERE id=?", [next.id]);
    promoted.push(next.id);
  }
  return promoted;
}

// Replace a shift's roles with a list: a role with an id is updated, one
// without is added, one left out is removed. A role somebody is on cannot be
// removed (move them first), and is refused by name.
async function saveRolesTx(tx, orgId, slotId, roles, who) {
  const q = (sql, params) => queryTx(tx, sql, params);
  const have = await q("SELECT * FROM volunteer_slot_roles WHERE slot_id=? AND org_id=?", [slotId, orgId]);
  const keep = new Set(roles.filter(r => r.id).map(r => r.id));
  for (const old of have) {
    if (keep.has(old.id)) continue;
    const [n] = await q(`SELECT COUNT(*)::int AS n FROM volunteer_signups WHERE role_id=? AND status IN ('confirmed','waitlisted','completed')`, [old.id]);
    if (n.n) return { error: `${n.n} ${n.n === 1 ? "person is" : "people are"} on ${old.name}. Move them to another role before taking it off.` };
    await runTx(tx, "DELETE FROM volunteer_slot_roles WHERE id=?", [old.id]);
  }
  let sort = 0;
  const promoted = [];
  for (const r of roles) {
    if (r.id && have.some(h => h.id === r.id)) {
      await runTx(tx, "UPDATE volunteer_slot_roles SET name=?, needed=?, sort=? WHERE id=? AND org_id=?", [r.name, r.needed, sort++, r.id, orgId]);
      promoted.push(...await fillRoleTx(tx, slotId, r.id, r.needed));
    } else {
      await runTx(tx, `INSERT INTO volunteer_slot_roles (id,org_id,slot_id,name,needed,sort,created_by,created_by_name) VALUES (?,?,?,?,?,?,?,?)`,
        [newId("vsr"), orgId, slotId, r.name, r.needed, sort++, who.id, who.name]);
    }
  }
  return { promoted };
}

// Change one shift: its settings, its times and its roles. A date or time
// change keeps everybody on it; a role whose number goes up takes people
// from its waiting list at once.
const SAW = require("../server/core/calendarSaw");
app.patch("/volunteer-hub/slots/:id", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  await READY;
  const orgId = req.user.orgId, who = actor(req);
  const [cur] = await query("SELECT * FROM volunteer_slots WHERE id=? AND org_id=? AND cancelled_at IS NULL", [req.params.id, orgId]);
  if (!cur) return res.status(404).json({ error: "Not found" });
  const b = req.body || {};
  const v = VS.validateSlot({
    date: b.date !== undefined ? b.date : cur.date, startTime: b.startTime !== undefined ? b.startTime : cur.start_time,
    // INPUT-1: the end date moves with the date unless she set it; an edit that keeps an overnight shift keeps it overnight.
    endDate: b.endDate !== undefined ? b.endDate : (cur.end_date && b.date !== undefined && b.date !== cur.date ? orgTime.addDays(b.date, 1) : cur.end_date),
    endTime: b.endTime !== undefined ? b.endTime : cur.end_time, capacity: b.capacity !== undefined ? b.capacity : cur.capacity,
    notes: b.notes !== undefined ? b.notes : cur.notes, name: b.name !== undefined ? b.name : cur.name,
    color: b.color !== undefined ? b.color : cur.color, venue: b.venue !== undefined ? b.venue : cur.venue,
    locationDetail: b.locationDetail !== undefined ? b.locationDetail : cur.location_detail,
    published: b.published !== undefined ? b.published : cur.published, roles: b.roles,
  });
  if (!v.ok) return res.status(400).json({ error: "invalid", errors: v.errors, message: v.errors[0].message });
  const ps = VS.slotPageSettings(b);   // DONOR-2: the age and the three switches
  if (ps.errors.length) return res.status(400).json({ error: "invalid", errors: ps.errors, message: ps.errors[0].message });
  if (req.audit) req.audit.before({ date: cur.date, startTime: cur.start_time, endTime: cur.end_time, name: cur.name, published: cur.published, ...Object.fromEntries(Object.keys(ps.out).map(c => [c, cur[c]])) });
  const out = await withTransaction(async tx => {
    const [held] = await queryTx(tx, "SELECT date, start_time, end_time FROM volunteer_slots WHERE id=? FOR UPDATE", [cur.id]);
    if (SAW.moved(b.was, { date: String(held.date).slice(0, 10), ...SAW.shiftTimes(held) })) return SAW.changed("shift");   // FIX-315
    await runTx(tx, `UPDATE volunteer_slots SET date=?, start_time=?, end_time=?, capacity=?, notes=?, name=?, color=?, venue=?,
                       location_detail=?, published=?, end_date=? WHERE id=? AND org_id=?`,
      [v.slot.date, v.slot.startTime, v.slot.endTime, v.slot.capacity, v.slot.notes, v.slot.name, v.slot.color, v.slot.venue,
       v.slot.locationDetail, v.slot.published, v.slot.endDate, cur.id, orgId]);
    await savePageSettingsTx(tx, orgId, cur.id, ps.out);
    let promoted = [];
    if (v.slot.roles) {
      const r = await saveRolesTx(tx, orgId, cur.id, v.slot.roles, who);
      if (r.error) return { error: r.error };
      promoted = r.promoted;
    } else if (v.slot.capacity !== cur.capacity) {
      promoted = await fillRoleTx(tx, cur.id, null, v.slot.capacity);
    }
    return { promoted };
  });
  if (out.sentence) return res.status(409).json(out);
  if (out.error) return res.status(409).json({ error: "role_in_use", message: out.error });
  if (req.audit) req.audit.after({ date: v.slot.date, startTime: v.slot.startTime, endTime: v.slot.endTime, name: v.slot.name, published: v.slot.published, ...ps.out });
  const { shifts } = await scheduleRows(orgId, { slotIds: [cur.id] });
  res.json({ shift: shifts[0], promoted: out.promoted.length,
    message: out.promoted.length ? `Saved. ${out.promoted.length} ${out.promoted.length === 1 ? "person moved" : "people moved"} up from the waiting list.` : "Saved." });
}));

// ── BULK, ON SELECTED SHIFTS ─────────────────────────────────────────────
// Copy (every week for N weeks, or to dates), move (by days, or to a date),
// change settings, delete, or draft a message to everyone on them. Each one
// says what it did in a sentence; a message is a DRAFT per person, never sent.
app.post("/volunteer-hub/slots/bulk", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  await READY;
  const orgId = req.user.orgId, who = actor(req);
  const b = req.body || {};
  const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(String))].slice(0, 500);
  if (!ids.length) return res.status(400).json({ error: "Pick at least one shift." });
  const slots = await query("SELECT * FROM volunteer_slots WHERE org_id=? AND id = ANY(?) AND cancelled_at IS NULL ORDER BY date, start_time", [orgId, ids]);
  if (!slots.length) return res.status(404).json({ error: "Not found" });
  const action = String(b.action || "");
  if (req.audit) req.audit.action(`${action} ${slots.length} shift${slots.length === 1 ? "" : "s"}`);

  if (action === "copy") {
    let made = 0;
    for (const s of slots) {
      const dates = VS.copyDates(s.date, { weeks: b.weeks, dates: b.dates });
      const roles = await query("SELECT name, needed, sort FROM volunteer_slot_roles WHERE slot_id=? ORDER BY sort", [s.id]);
      for (const d of dates) {
        const id = newId("vsl");
        await run(`INSERT INTO volunteer_slots (id,org_id,opportunity_id,date,start_time,end_time,capacity,notes,name,color,venue,location_detail,published,created_by,created_by_name,end_date)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [id, orgId, s.opportunity_id, d, s.start_time, s.end_time, s.capacity, s.notes, s.name, s.color, s.venue, s.location_detail,
           b.published === undefined ? s.published : b.published === true, who.id, who.name, s.end_date ? VS.addDaysCivil(d, 1) : null]);
        for (const r of roles) await run(`INSERT INTO volunteer_slot_roles (id,org_id,slot_id,name,needed,sort,created_by,created_by_name) VALUES (?,?,?,?,?,?,?,?)`,
          [newId("vsr"), orgId, id, r.name, r.needed, r.sort, who.id, who.name]);
        made++;
      }
    }
    if (!made) return res.status(400).json({ error: "Say how many weeks to repeat, or pick the dates to copy to." });
    return res.json({ ok: true, made, message: `${made} ${made === 1 ? "shift" : "shifts"} made, with the same times and roles and nobody on them yet.` });
  }
  if (action === "move") {
    const days = Number(b.days);
    const toDate = VS.DATE_RE.test(String(b.date || "")) ? String(b.date) : null;
    if (!toDate && (!Number.isInteger(days) || days === 0 || Math.abs(days) > 366)) return res.status(400).json({ error: "Move by a number of days, or to a date." });
    for (const s of slots) { const nd = toDate || civilAdd(s.date, days);   // INPUT-1: an overnight shift's end date moves with it
      await run("UPDATE volunteer_slots SET date=?, end_date=? WHERE id=? AND org_id=?", [nd, s.end_date ? VS.addDaysCivil(nd, 1) : null, s.id, orgId]); }
    const people = await query(`SELECT COUNT(DISTINCT person_id)::int AS n FROM volunteer_signups WHERE slot_id = ANY(?) AND status IN ('confirmed','waitlisted')`, [slots.map(s => s.id)]);
    return res.json({ ok: true, moved: slots.length, message: `${slots.length} ${slots.length === 1 ? "shift" : "shifts"} moved. ${people[0].n ? `${people[0].n} ${people[0].n === 1 ? "person is" : "people are"} on them and kept their places; Steward has not told them, so draft a message if they need to know.` : "Nobody was on them."}` });
  }
  if (action === "settings") {
    const sets = [], params = [];
    if (b.published !== undefined) { sets.push("published=?"); params.push(b.published === true); }
    if (b.color !== undefined) { if (b.color && !/^#[0-9a-fA-F]{6}$/.test(String(b.color))) return res.status(400).json({ error: "Pick one of the colors." }); sets.push("color=?"); params.push(b.color || null); }
    if (b.venue !== undefined) { sets.push("venue=?"); params.push(String(b.venue || "").trim().slice(0, 160) || null); }
    if (b.locationDetail !== undefined) { sets.push("location_detail=?"); params.push(String(b.locationDetail || "").trim().slice(0, 160) || null); }
    if (b.name !== undefined) { sets.push("name=?"); params.push(String(b.name || "").trim().slice(0, 120) || null); }
    if (!sets.length) return res.status(400).json({ error: "Nothing to change." });
    await run(`UPDATE volunteer_slots SET ${sets.join(", ")} WHERE org_id=? AND id = ANY(?)`, [...params, orgId, slots.map(s => s.id)]);
    return res.json({ ok: true, changed: slots.length, message: `${slots.length} ${slots.length === 1 ? "shift" : "shifts"} changed.` });
  }
  if (action === "delete") {
    const affected = await query(
      `UPDATE volunteer_signups SET status='cancelled', cancelled_at=NOW(), updated_at=NOW()
        WHERE org_id=? AND slot_id = ANY(?) AND status IN ('confirmed','waitlisted') RETURNING person_id`, [orgId, slots.map(s => s.id)]);
    await run("UPDATE volunteer_slots SET cancelled_at=NOW() WHERE org_id=? AND id = ANY(?)", [orgId, slots.map(s => s.id)]);
    const n = new Set(affected.map(a => a.person_id)).size;
    return res.json({ ok: true, deleted: slots.length, message: `${slots.length} ${slots.length === 1 ? "shift" : "shifts"} deleted. ${n ? `${n} ${n === 1 ? "person was" : "people were"} on them. Steward has not written to them: draft a message if they need to know.` : "Nobody was on them."}` });
  }
  if (action === "message") {
    const subject = String(b.subject || "").trim().slice(0, 200), body = String(b.body || "").trim().slice(0, 8000);
    if (!subject || !body) return res.status(400).json({ error: "A message needs a subject and some words." });
    const rows = await query(
      `SELECT DISTINCT ON (su.person_id) su.person_id, su.slot_id, d.name, d.email FROM volunteer_signups su
         JOIN donors d ON d.id=su.person_id AND d.org_id=su.org_id AND d.deleted_at IS NULL
        WHERE su.org_id=? AND su.slot_id = ANY(?) AND su.status IN ('confirmed','waitlisted','completed')
        ORDER BY su.person_id, su.created_at`, [orgId, slots.map(s => s.id)]);
    const batch = randomHex(20);   // IDS-1: a batch key, long enough never to repeat
    let drafted = 0, noEmail = 0;
    for (const r of rows) {
      if (!r.email) { noEmail++; continue; }
      const GR = await import("../shared/greeting.js");   // FIX-46: one greeting rule
      const first = GR.firstNames(r) || "there";
      await run(`INSERT INTO milestone_drafts (id,org_id,donor_id,milestone_key,subject,body,status,words_rule,source,slot_id,created_by,created_by_name)
                 VALUES (?,?,?,?,?,?,'pending_review',1,'volunteer_message',?,?,?) ON CONFLICT DO NOTHING`,
        [newId("md"), orgId, r.person_id, `vol:msg:${batch}:${r.person_id}`, subject,
         GR.greetMerge(body, GR.greetingName(r)).replace(/\{\{\s*first_name\s*\}\}/gi, first), r.slot_id, who.id, who.name]);
      drafted++;
    }
    return res.json({ ok: true, drafted, batch,
      message: `${drafted} ${drafted === 1 ? "draft" : "drafts"} written, one per person${noEmail ? `; ${noEmail} with no email were left out` : ""}. Nothing is sent until you press Send.` });
  }
  res.status(400).json({ error: "That is not something Steward can do to shifts." });
}));

// The selected shifts as a file: one row per person per shift, and one row
// for a shift nobody is on yet, with the footer numbers on every row.
app.get("/volunteer-hub/slots/export.csv", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const ids = String(req.query.ids || "").split(",").map(s => s.trim()).filter(Boolean).slice(0, 500);
  if (!ids.length) return res.status(400).json({ error: "Pick at least one shift." });
  const { shifts } = await scheduleRows(orgId, { slotIds: ids });
  const cell = require("../server/shared/csvCell").csvCell;   // REDTEAM-1: one guard
  const lines = [["Shift", "Opportunity", "Date", "Start", "End", "Venue", "Location", "Published", "Role", "Person", "Email", "Status", "Waiting list number",
    "Needed", "Scheduled", "Short", "Waitlisted", "Hours scheduled"].join(",")];
  for (const s of shifts) {
    const base = [s.name, s.opportunityName, s.date, s.startTime, s.endTime, s.venue || "", s.locationDetail || "", s.published ? "yes" : "draft"];
    const foot = [s.footer.needed == null ? "" : s.footer.needed, s.footer.scheduled, s.footer.short, s.footer.waitlisted, s.footer.hours];
    const all = [...s.roles.flatMap(r => r.people.map(p => [r.name, p])), ...s.people.map(p => ["", p])];
    if (!all.length) lines.push([...base, "", "", "", "", "", ...foot].map(cell).join(","));
    for (const [role, p] of all) lines.push([...base, role, p.name, p.email || "", p.status, p.position || "", ...foot].map(cell).join(","));
  }
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="shifts.csv"`);
  res.send(lines.join("\r\n") + "\r\n");
}));

// Move somebody to another role on the same shift: cancelled from the old
// place (which promotes the first person waiting there) and signed up for
// the new one, which decides confirmed or waiting by the same rule.
app.post("/volunteer-hub/signups/:id/move", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  await READY;
  const orgId = req.user.orgId, who = actor(req);
  const [su] = await query(`SELECT su.*, d.name FROM volunteer_signups su JOIN donors d ON d.id=su.person_id
                             WHERE su.id=? AND su.org_id=? AND su.status IN ('confirmed','waitlisted')`, [req.params.id, orgId]);
  if (!su) return res.status(404).json({ error: "Not found" });
  const slotId = req.body?.slotId ? String(req.body.slotId) : su.slot_id;
  const roleId = req.body?.roleId ? String(req.body.roleId) : null;
  const [slot] = await query("SELECT id FROM volunteer_slots WHERE id=? AND org_id=? AND cancelled_at IS NULL", [slotId, orgId]);
  if (!slot) return res.status(404).json({ error: "Not found", message: "That shift does not exist." });
  if (roleId) {
    const [r] = await query("SELECT id FROM volunteer_slot_roles WHERE id=? AND slot_id=? AND org_id=?", [roleId, slotId, orgId]);
    if (!r) return res.status(404).json({ error: "Not found", message: "That role is not on that shift." });
  }
  await cancelSignUp(orgId, su.id, { by: who.name });
  const r = await signUp(orgId, slotId, su.person_id, { source: "staff", who, roleId });
  delete r.slot;
  res.json({ ...r, message: r.status === "waitlisted" ? `${su.name} is on the waiting list${r.roleName ? " for " + r.roleName : ""}, number ${r.position}.`
    : `${su.name} is ${r.roleName ? "on " + r.roleName : "on that shift"}.` });
}));

// ── DRAFTS FOR STAFF TO SEND ─────────────────────────────────────────────
// Reminders for tomorrow and thank-yous after a shift land in the one review
// queue (milestone_drafts), keyed vol:<kind>:<signup>, so a sweep that runs
// twice writes one draft. This is the list, and the one-tap send.
// SENDS-2: the sources, the age rules and the plan kind live in server/volunteers/toSend.js.
const { VOL_SOURCES } = TO_SEND;
app.get("/volunteer-hub/drafts", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const kind = VOL_SOURCES.includes(String(req.query.kind || "")) ? String(req.query.kind) : null;
  // SENDS-2 item 3: a reminder is listed only while its shift is tomorrow (org
  // time), whether or not the sweep has set it aside yet. Item 4: any other
  // draft older than 14 days is marked `older`, for the Older drafts fold.
  const { tomorrow } = await TO_SEND.tomorrowFor({ orgToday, orgTz }, orgId);
  const rows = await require("../server/core/draftText").readDrafts(orgId, await query(   // FIX-279: as they go out
    `SELECT md.id, md.donor_id, md.subject, md.body, md.source, md.slot_id, md.created_at, md.template_id, md.reviewed_at, md.words_rule, d.name, d.email,
            (md.created_at < NOW() - make_interval(days => ?)) AS older
       FROM milestone_drafts md JOIN donors d ON d.id=md.donor_id AND d.org_id=md.org_id
      WHERE md.org_id=? AND d.deleted_at IS NULL AND md.status='pending_review' AND md.source = ANY(?)
        AND (md.source <> 'volunteer_reminder' OR ${TO_SEND.SHIFT_DATE_SQL} = ?) AND ${ONE.LISTED("md", "milestone_drafts")}
        ${kind ? "AND md.source = ?" : ""} ${req.query.slotId ? "AND md.slot_id = ?" : ""}
      ORDER BY md.source, md.created_at, md.id LIMIT 500`,
    [TO_SEND.OLDER_DAYS, orgId, VOL_SOURCES, tomorrow, ...(kind ? [kind] : []), ...(req.query.slotId ? [String(req.query.slotId)] : [])]));
  const label = { volunteer_reminder: "Reminder for tomorrow", volunteer_thanks: "Thank-you after a shift", volunteer_message: "Message about a shift",
    volunteer_confirm: "Shift confirmation", volunteer_miss_you: "We miss you", volunteer_group_leader: "Group leader confirmation" };
  res.json({ drafts: rows.map(r => ({ id: r.id, personId: r.donor_id, name: r.name, email: r.email || null, subject: r.subject, body: r.body,
      kind: r.source, kindLabel: label[r.source], slotId: r.slot_id, createdAt: r.created_at, older: r.older === true })),
    sentence: "Steward wrote these. Nothing goes to a volunteer until you press Send, and each one is checked against the mail rules when you do.",
    ageRule: TO_SEND.AGE_RULE });
}));

// One volunteer draft, sent by the person who pressed Send. The single press
// below and a committed send plan (kind "volunteer") both send through it.
async function sendVolunteerDraft(req, d) {
  const r = await sendDraft(req, d);
  if (r.status !== 200 && r.code !== "in_trash" && !ONCE.isCode(r.code)) {   // FIX-169: that one waits for Restore. FIX-308: another press has it
    // NOT SENT IS NOT SENT (WHY-1 Part 8): the draft keeps its reason, and a
    // second press does not retry it on its own; somebody opens it.
    await run("UPDATE milestone_drafts SET status='failed', send_error=? WHERE id=? AND status='pending_review'",
      [String(r.error || "refused").slice(0, 300), d.id]).catch(() => {});
  }
  return r;
}
TO_SEND.registerPlanKind({ query, run, orgToday, orgTz }, sendVolunteerDraft);

// SENDS-2: ONE draft, one press. More than one goes through a send plan
// (POST /send-plans, kind "volunteer"), which shows every name first.
app.post("/volunteer-hub/drafts/send", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(String))];
  if (!ids.length) return res.status(400).json({ error: "Pick the drafts to send." });
  if (ids.length > 1) return res.status(409).json(SEND_PLAN.PLAN_REQUIRED);
  const [d] = await query(`SELECT * FROM milestone_drafts WHERE org_id=? AND id=? AND status='pending_review' AND source = ANY(?)`,
    [orgId, ids[0], VOL_SOURCES]);
  if (!d) return res.status(404).json({ error: "Not found", message: "That draft was already sent or set aside." });
  // SENDS-2 item 3: a reminder for a shift that is not tomorrow never goes, even asked by id.
  const why = (await TO_SEND.refusals({ orgToday, orgTz }, orgId, await TO_SEND.readDrafts({ query }, orgId, [d.id]))).get(d.id);
  if (why) {
    await run("UPDATE milestone_drafts SET status='expired' WHERE id=? AND org_id=? AND status='pending_review'", [d.id, orgId]);
    return res.status(409).json({ error: "out_of_date", sentence: why, sent: 0, failed: [{ id: d.id, error: why }], message: `Not sent: ${why}` });
  }
  const r = await sendVolunteerDraft(req, d); if (ONCE.isCode(r.code)) return res.status(409).json({ error: r.code, code: r.code, sentence: r.error, message: r.error, sent: 0, failed: [] });   // FIX-308
  const sent = r.status === 200 ? 1 : 0, failed = sent ? [] : [{ id: d.id, error: r.error }];
  if (req.audit) req.audit.action(`sent ${sent} volunteer draft${sent === 1 ? "" : "s"}`);
  res.json({ sent, failed, message: `${sent} sent.${failed.length ? ` 1 not sent: ${String(failed[0].error || "refused").replace(/\.$/, "")}.` : ""}` });
}));

app.post("/volunteer-hub/drafts/:id/discard", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const { changes } = await run(`UPDATE milestone_drafts SET status='dismissed' WHERE id=? AND org_id=? AND status='pending_review' AND source = ANY(?)`,
    [req.params.id, req.user.orgId, VOL_SOURCES]);
  if (!changes) return res.status(404).json({ error: "Not found" });
  res.json({ ok: true });
}));

// A REMINDER, DRAFTED. For each person confirmed on tomorrow's shifts.
async function draftRemindersFor(orgId, today) {
  const tomorrow = civilAdd(today, 1);
  const due = await query(
    `SELECT su.id, su.person_id, su.slot_id, d.email, d.name, s.date, s.start_time, s.end_time,
            COALESCE(s.name, o.name) AS shift_name, COALESCE(s.venue, o.location) AS venue, s.location_detail,
            r.name AS role_name, s.ask_hours
       FROM volunteer_signups su
       JOIN volunteer_slots s ON s.id=su.slot_id
       JOIN volunteer_opportunities o ON o.id=s.opportunity_id
       JOIN donors d ON d.id=su.person_id AND d.org_id=su.org_id
       LEFT JOIN volunteer_slot_roles r ON r.id=su.role_id
      WHERE su.org_id=? AND su.status='confirmed' AND s.cancelled_at IS NULL AND s.date = ?
        AND d.deleted_at IS NULL AND d.email IS NOT NULL AND d.email <> ''`, [orgId, tomorrow]);
  if (!due.length) return 0;
  // VOL-PAGE-1: the words are the org's "Volunteer reminder, the day before"
  // template (EMAIL-1), else Steward's, which say what VOL-1's always did.
  let n = 0;
  for (const r of due) {
    const id = await draftVolunteerEmail(orgId, "volunteer_reminder", { personId: r.person_id, name: r.name, slotId: r.slot_id, key: `vol:reminder:${r.id}`,
      values: { shift_name: `${r.shift_name}${r.role_name ? ` (${r.role_name})` : ""}`,
        shift_when: `${dayWords(r.date)}, ${VS.timeRangeWords(r.start_time, r.end_time)}`,
        shift_where: [r.venue, r.location_detail].filter(Boolean).join(", ") },
      by: { id: "system:volunteer-reminders", name: "Steward, the day before a shift" },
      append: r.ask_hours ? `After your shift, log your hours here: ${require("../server/volunteers/hoursLink").hoursLink(publicAppUrl(), orgId, r.person_id, (await import("../shared/volunteerHours.js")).SELF_LOG_DAYS)}` : "" });   // DONOR-2: the volunteer's own link, in the draft staff send
    if (id) n++;
  }
  return n;
}

// A THANK-YOU, DRAFTED, after somebody is checked in. The org's own volunteer
// thank-you template (COMMS-2, Communications, Templates) when it has saved
// one, else Steward's starting words; the volunteer survey link (SURVEY-1)
// when the org has chosen one. Still a draft: staff send it.
async function draftThanksFor(orgId, signupId) {
  await READY;
  const [r] = await query(
    `SELECT su.id, su.person_id, su.slot_id, d.name, d.email, COALESCE(s.name, o.name) AS shift_name
       FROM volunteer_signups su JOIN donors d ON d.id=su.person_id AND d.org_id=su.org_id
       JOIN volunteer_slots s ON s.id=su.slot_id JOIN volunteer_opportunities o ON o.id=s.opportunity_id
      WHERE su.id=? AND su.org_id=?`, [signupId, orgId]);
  if (!r || !r.email) return null;
  const [kept] = await query(`SELECT id FROM milestone_drafts md WHERE org_id=? AND donor_id=? AND ${ONE.IS_HOURS("md")} AND status='pending_review' AND reviewed_at IS NOT NULL ORDER BY created_at DESC LIMIT 1`, [orgId, r.person_id]);
  if (kept) return kept.id;   // FIX-70: a thank-you she has read and kept is the person's one letter
  const B = await import("../shared/brandKit.js");
  const def = B.kindDef("volunteer_thanks");
  const [tpl] = await query("SELECT subject, body FROM message_templates WHERE org_id=? AND kind='volunteer_thanks'", [orgId]);
  const [org] = await query("SELECT * FROM orgs WHERE id=?", [orgId]);
  const orgName = await donorFacingOrgName(orgId, org.name || "").catch(() => org.name || "");
  const today = orgToday(await orgTz(orgId));                     // ORG_TZ_SEAM_OK
  const [yr] = await query(`SELECT COALESCE(SUM(round(hours*100)),0)::bigint AS h FROM volunteer_shifts WHERE org_id=? AND person_id=? AND LEFT(date,4)=? AND ${SERVED_RULE.SERVED(null, today)}`,
    [orgId, r.person_id, today.slice(0, 4)]); if (!(Number(yr.h) > 0)) return null;   // FIX-70: checked in before the shift's day: no hours given yet, so nothing to thank for
  const signature = [org.receipt_signature_name, org.receipt_signature_title, org.brand_signature_extra].filter(Boolean).join("\n") || orgName;
  const GR = await import("../shared/greeting.js");
  const values = { first_name: GR.firstNames(r), greeting: GR.greetingName(r), full_name: r.name, org_name: orgName, year: today.slice(0, 4),
    volunteer_hours: String(Number(yr.h || 0) / 100), signature };
  const subject = B.renderTemplate((tpl && tpl.subject) || def.subject, values).text;
  let body = B.renderTemplate((tpl && tpl.body) || def.body, values).text;
  const [vs] = await query(
    `SELECT s.id, s.slug, s.mode, o.org_slug FROM orgs o JOIN surveys s ON s.id = o.volunteer_survey_id AND s.org_id = o.id
      WHERE o.id=? AND s.status='open'`, [orgId]).catch(() => []);
  if (vs) body += `\n\nIf you have two minutes, tell us how it went: ${vs.mode === "named" ? SL.personalUrl(vs.org_slug, vs.slug, vs.id, r.person_id) : SL.publicUrl(vs.org_slug, vs.slug)}`;
  const ins = await query(
    `INSERT INTO milestone_drafts (id,org_id,donor_id,milestone_key,subject,body,status,words_rule,source,slot_id,created_by,created_by_name)
     VALUES (?,?,?,?,?,?,'pending_review',1,'volunteer_thanks',?,?,?)
     ON CONFLICT (org_id, milestone_key) WHERE milestone_key LIKE 'vol:%' DO NOTHING RETURNING id`,
    [newId("md"), orgId, r.person_id, `vol:thanks:${r.id}`, subject, body, r.slot_id,
     "system:volunteer-checkin", "Steward, after check-in"]);
  return ins.length ? ins[0].id : null;
}

// Draft today's reminders now, for this org, rather than waiting for the hour.
app.post("/volunteer-hub/drafts/reminders", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const today = orgToday(await orgTz(orgId));                     // ORG_TZ_SEAM_OK
  const n = await draftRemindersFor(orgId, today);
  res.json({ drafted: n, message: n ? `${n} ${n === 1 ? "reminder" : "reminders"} drafted for tomorrow. Nothing is sent until you press Send.` : "Every reminder for tomorrow is already drafted, or nobody is on tomorrow's shifts." });
}));

// ═══════════════════════════════════════════════════════════════════════════
//  PARITY-3 PART 2 · THE RECRUITMENT PAGE AND ITS APPLICATIONS
// ═══════════════════════════════════════════════════════════════════════════
//
// One public volunteer page per org (/volunteer-with/<org>): what the
// coordinator wrote, the opportunities open now, and an Apply button. The
// application lands in Pending applications. APPROVING is the only thing that
// turns it into a person, and it matches by email first, so somebody who
// already gives is approved onto the record they already have.
let RT = null, VA = null;
const RT_READY = import("../shared/richText.js").then(m => { RT = m; });
const VA_READY = import("../shared/volunteerApply.js").then(m => { VA = m; });
const P2_READY = Promise.all([READY, RT_READY, VA_READY]);
const { withAdvisoryLock } = require("../db");
const ASSETS = require("../server/shared/assetStore");
const IXF = require("../server/donors/interactionFiles");
const SYS_APPLY = { id: "system:volunteer-apply", name: "The volunteer, from the application form" };
const APPLY_FILE_MAX = 8 * 1024 * 1024;
const APPLY_FILE_MIME = ["application/pdf", "image/png", "image/jpeg", "image/webp", "image/heic", "image/heif"];
const PAGE_IMAGE_MIME = ["image/png", "image/jpeg", "image/webp", "image/gif"];

async function recruitmentOf(orgId) {
  const [r] = await query("SELECT * FROM volunteer_recruitment WHERE org_id=?", [orgId]);
  const parse = v => { try { return typeof v === "string" ? JSON.parse(v) : (v || []); } catch { return []; } };
  return r ? { title: r.title, bodyHtml: r.body_html, questions: parse(r.questions), published: !!r.published, updatedAt: r.updated_at, updatedBy: r.updated_by_name || "" }
    : { title: "Volunteer with us", bodyHtml: "", questions: [], published: false, updatedAt: null, updatedBy: "" };
}
async function orgBySlugPublic(slug) {
  const [o] = await query("SELECT id, name, org_slug FROM orgs WHERE org_slug=?", [String(slug || "")]);
  return o || null;
}
const recruitUrl = slug => `${publicAppUrl()}/volunteer-with/${encodeURIComponent(slug)}`;
// A data URL from the browser, checked: a type on the list, bytes that match
// it, and a size under the limit. Returns { buffer, mime } or { error }.
function decodeDataUrl(dataUrl, allowed, max) {
  const m = /^data:([a-z0-9.+\/-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(dataUrl || ""));
  if (!m) return { error: "That file could not be read." };
  const mime = m[1].toLowerCase();
  if (!allowed.includes(mime)) return { error: "That kind of file is not one Steward takes here." };
  const buffer = Buffer.from(m[2], "base64");
  if (!buffer.length || buffer.length > max) return { error: `Files here can be up to ${Math.round(max / 1024 / 1024)} MB.` };
  if (!IXF.bytesMatchMime(buffer, mime)) return { error: "That file is not what its name says it is." };
  return { buffer, mime };
}

app.get("/volunteer-hub/recruitment", requireAuth, wrap(async (req, res) => {
  await P2_READY;
  const [o] = await query("SELECT org_slug FROM orgs WHERE id=?", [req.user.orgId]);
  res.json({ ...(await recruitmentOf(req.user.orgId)), publicUrl: o && o.org_slug ? recruitUrl(o.org_slug) : null,
    types: VA.QUESTION_TYPES.map(t => ({ key: t, label: VA.TYPE_WORDS[t] })), availability: VA.AVAILABILITY,
    sentence: "Your public volunteer page: what you write here, the opportunities open now, and an Apply button. Applications wait for you in Pending applications." });
}));

app.put("/volunteer-hub/recruitment", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  await P2_READY;
  const b = req.body || {}, who = actor(req);
  const title = String(b.title || "").trim().slice(0, 120) || "Volunteer with us";
  const bodyHtml = RT.sanitizeRichText(b.bodyHtml || "");
  const v = VA.validateQuestions(b.questions);
  if (!v.ok) return res.status(400).json({ error: v.errors[0], errors: v.errors });
  const prior = await recruitmentOf(req.user.orgId);
  if (req.audit) req.audit.before({ title: prior.title, published: prior.published, questions: prior.questions.length });
  await run(`INSERT INTO volunteer_recruitment (org_id,title,body_html,questions,published,updated_by,updated_by_name,updated_at)
             VALUES (?,?,?,?::jsonb,?,?,?,NOW())
             ON CONFLICT (org_id) DO UPDATE SET title=EXCLUDED.title, body_html=EXCLUDED.body_html, questions=EXCLUDED.questions,
               published=EXCLUDED.published, updated_by=EXCLUDED.updated_by, updated_by_name=EXCLUDED.updated_by_name, updated_at=NOW()`,
    [req.user.orgId, title, bodyHtml, JSON.stringify(v.questions), b.published === true, who.id, who.name]);
  if (req.audit) req.audit.after({ title, published: b.published === true, questions: v.questions.length });
  res.json({ ...(await recruitmentOf(req.user.orgId)), message: b.published === true ? "Saved, and the page is live." : "Saved. The page is not live until you publish it." });
}));

// An image for the page, uploaded from the editor. Images only; served from
// the org's asset store like a logo.
app.post("/volunteer-hub/recruitment/image", requireAuth, checkWriteAccess, express.json({ limit: "8mb" }), wrap(async (req, res) => {
  const f = decodeDataUrl(req.body && req.body.file, PAGE_IMAGE_MIME, 5 * 1024 * 1024);
  if (f.error) return res.status(400).json({ error: f.error });
  const out = await ASSETS.putThemeAsset({ orgId: req.user.orgId, kind: "volpage", buffer: f.buffer, contentType: f.mime, isPublic: true });
  res.status(201).json({ path: out.path });
}));

// ── THE PUBLIC PAGE ──────────────────────────────────────────────────────
app.get("/volunteer-with/:orgSlug", donateLimiter, wrap(async (req, res) => {
  await P2_READY;
  const o = await orgBySlugPublic(req.params.orgSlug);
  const rec = o ? await recruitmentOf(o.id) : null;
  if (o && !rec.published) {   // FIX-306: emails carry this address; when her published volunteer page is the other kind, it opens
    const to = await require("../server/public/shortLinks").volunteerTarget(query, o.org_slug);
    if (to && to.startsWith("/volunteer-page/")) return res.redirect(302, to);
  }
  if (!o || !rec.published) return res.status(404).send(publicPage({ title: "Not found", brand: { band: "#0d5c3a", bandFg: "#fff", displayName: "" },
    body: `<div class="card"><h1>That page is not here.</h1><p class="muted">Ask the organization for its current link.</p></div>` }));
  const brand = await brandOf(o.id);
  const today = orgToday(await orgTz(o.id));                       // ORG_TZ_SEAM_OK
  const opps = await query(
    `SELECT o.name, o.slug, o.description, o.location,
            COUNT(s.id)::int AS shifts, MIN(s.date) AS next_date
       FROM volunteer_opportunities o
       JOIN volunteer_slots s ON s.opportunity_id=o.id AND s.org_id=o.org_id AND s.cancelled_at IS NULL AND s.published IS NOT FALSE AND s.date >= ?
      WHERE o.org_id=? AND o.is_public=TRUE AND o.archived_at IS NULL
      GROUP BY o.id ORDER BY MIN(s.date), o.name`, [today, o.id]);
  res.setHeader("Cache-Control", "no-store");
  res.removeHeader("X-Frame-Options");
  res.setHeader("Content-Security-Policy", "frame-ancestors *");
  const cards = opps.length ? opps.map(x => `<div class="card">
      <h2>${escapeHtml(x.name)}</h2>
      ${x.location ? `<p class="muted">${escapeHtml(x.location)}</p>` : ""}
      ${x.description ? `<p class="small">${escapeHtml(x.description)}</p>` : ""}
      <p class="small">${x.shifts} ${x.shifts === 1 ? "date" : "dates"} coming up, the next on ${escapeHtml(dayWords(x.next_date))}.</p>
      <a class="btn quiet" href="${escapeHtml(ADDR.volPath({ org_slug: o.org_slug, slug: x.slug }))}">See the dates</a>
    </div>`).join("") : `<div class="card"><p class="muted">No dates are up just now. Apply below and we will be in touch.</p></div>`;
  res.send(publicPage({ title: `${rec.title} · ${brand.displayName}`, brand, wide: true, body: `
    <style>.rich img{max-width:100%;height:auto;border-radius:10px}.rich iframe{width:100%;aspect-ratio:16/9;border:0;border-radius:10px}.rich h2{margin:18px 0 6px}</style>
    <div class="card"><h1>${escapeHtml(rec.title)}</h1><div class="rich">${RT.sanitizeRichText(rec.bodyHtml)}</div>
      <p style="margin-top:16px"><a class="btn" href="/volunteer-with/${escapeHtml(o.org_slug)}/apply">Apply to volunteer</a></p></div>
    <h2 style="margin:18px 2px 10px">Open now</h2>
    ${cards}
    <div class="card"><a class="btn" href="/volunteer-with/${escapeHtml(o.org_slug)}/apply">Apply to volunteer</a></div>` }));
}));

function applyForm(o, rec, { values = {}, error = "" } = {}) {
  const esc = escapeHtml;
  const qs = rec.questions.map(q => {
    const name = `q_${q.id}`, req = q.required ? " required" : "", star = q.required ? "" : " (optional)";
    if (q.type === "text") return `<label for="${name}">${esc(q.label)}${star}</label><textarea id="${name}" name="${name}" maxlength="2000"${req}>${esc(values[name] || "")}</textarea>`;
    if (q.type === "choice") return `<label for="${name}">${esc(q.label)}${star}</label><select id="${name}" name="${name}"${req}><option value="">Choose one</option>${q.options.map(op => `<option${values[name] === op ? " selected" : ""}>${esc(op)}</option>`).join("")}</select>`;
    if (q.type === "yesno") return `<fieldset style="border:0;padding:0;margin:12px 0 0"><legend style="font-weight:600;font-size:14px">${esc(q.label)}${star}</legend>
      <label style="display:inline-flex;gap:6px;margin-right:18px"><input type="radio" name="${name}" value="yes"${values[name] === "yes" ? " checked" : ""}${req}> Yes</label>
      <label style="display:inline-flex;gap:6px"><input type="radio" name="${name}" value="no"${values[name] === "no" ? " checked" : ""}> No</label></fieldset>`;
    return `<label for="pick_${q.id}">${esc(q.label)}${star}</label><input id="pick_${q.id}" type="file" accept="application/pdf,image/png,image/jpeg,image/webp,image/heic,image/heif" data-into="f_${q.id}"${req}>
      <input type="hidden" name="f_${q.id}"><input type="hidden" name="fn_${q.id}"><p class="small muted">A PDF or a photo, up to 8 MB.</p>`;
  }).join("\n");
  const avail = VA.AVAILABILITY.map(a => `<label style="display:flex;gap:8px;align-items:center;font-weight:400"><input type="checkbox" name="availability" value="${esc(a)}"${(values.availability || []).includes(a) ? " checked" : ""}> ${esc(a)}</label>`).join("");
  return `<div class="card">
    <h1>Apply to volunteer</h1>
    ${error ? `<div class="err">${esc(error)}</div>` : ""}
    <form method="post" action="/volunteer-with/${esc(o.org_slug)}/apply" id="apply">
      <div class="hp" aria-hidden="true"><label>Leave this empty<input name="website" tabindex="-1" autocomplete="off"></label></div>
      <label for="n">Your name</label><input id="n" name="name" required maxlength="200" autocomplete="name" value="${esc(values.name || "")}">
      <label for="e">Email</label><input id="e" name="email" type="email" required maxlength="200" autocomplete="email" value="${esc(values.email || "")}">
      <label for="p">Phone (optional)</label><input id="p" name="phone" maxlength="40" autocomplete="tel" value="${esc(values.phone || "")}">
      ${qs}
      <fieldset style="border:0;padding:0;margin:14px 0 0"><legend style="font-weight:600;font-size:14px">When are you usually free? (optional)</legend>${avail}</fieldset>
      <button class="btn" type="submit" style="margin-top:16px">Send my application</button>
    </form>
    <p class="small" style="margin-top:14px">Your details go to ${esc(o.name)} and nowhere else. Somebody there reads every application.</p>
  </div>
  <script>
  // A file question: read it here and send it with the form, because this
  // page posts a plain form. Nothing is uploaded until you press Send.
  document.querySelectorAll('input[type=file][data-into]').forEach(function (inp) {
    inp.addEventListener('change', function () {
      var f = inp.files && inp.files[0], form = inp.form, into = inp.getAttribute('data-into');
      if (!f) return;
      if (f.size > ${APPLY_FILE_MAX}) { alert('That file is over 8 MB.'); inp.value = ''; return; }
      var r = new FileReader();
      r.onload = function () { form.elements[into].value = r.result; form.elements['fn_' + into.slice(2)].value = f.name; };
      r.readAsDataURL(f);
    });
  });
  </script>`;
}

app.get("/volunteer-with/:orgSlug/apply", donateLimiter, wrap(async (req, res) => {
  await P2_READY;
  const o = await orgBySlugPublic(req.params.orgSlug);
  const rec = o ? await recruitmentOf(o.id) : null;
  if (!o || !rec.published) return res.status(404).send(publicPage({ title: "Not found", brand: { band: "#0d5c3a", bandFg: "#fff", displayName: "" },
    body: `<div class="card"><h1>That page is not here.</h1></div>` }));
  const brand = await brandOf(o.id);
  res.setHeader("Cache-Control", "no-store");
  res.removeHeader("X-Frame-Options");
  res.setHeader("Content-Security-Policy", "frame-ancestors *");
  res.send(publicPage({ title: `Apply · ${brand.displayName}`, brand, body: applyForm(o, rec) }));
}));

app.post("/volunteer-with/:orgSlug/apply", donateLimiter, express.urlencoded({ extended: false, limit: "12mb" }), wrap(async (req, res) => {
  await P2_READY;
  const o = await orgBySlugPublic(req.params.orgSlug);
  const rec = o ? await recruitmentOf(o.id) : null;
  if (!o || !rec.published) return res.status(404).send("Not found");
  const brand = await brandOf(o.id);
  const b = req.body || {};
  // POLISH-1 — the line the volunteer sees: she is in, and when to expect them.
  const thanks = publicPage({ title: "You're in", brand, body: `<div class="card" data-testid="vol-apply-thanks"><h1>You're in.</h1>
    <p>${escapeHtml(brand.displayName || o.name)} will be in touch this week.</p>
    <p class="small"><a href="/volunteer-with/${escapeHtml(o.org_slug)}">Back to the volunteer page</a></p></div>` });
  if (String(b.website || "").trim()) return res.send(thanks);       // the honeypot: thanked, nothing written
  const name = String(b.name || "").trim().slice(0, 200);
  const email = String(b.email || "").trim().toLowerCase().slice(0, 200);
  const phone = String(b.phone || "").trim().slice(0, 40) || null;
  const again = error => res.status(400).send(publicPage({ title: "Check the form", brand, body: applyForm(o, rec, { values: { ...b, availability: [].concat(b.availability || []) }, error }) }));
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return again("Please give your name and an email address.");
  const id = newId("vap");
  const files = {};
  for (const q of rec.questions.filter(x => x.type === "file")) {
    if (!b[`f_${q.id}`]) continue;
    const f = decodeDataUrl(b[`f_${q.id}`], APPLY_FILE_MIME, APPLY_FILE_MAX);
    if (f.error) return again(`${q.label}: ${f.error}`);
    // A waiver is personal: stored under its own kind, never written into a
    // public page, and opened by staff only through the signed-in route below.
    const out = await ASSETS.putThemeAsset({ orgId: o.id, kind: "volapply", buffer: f.buffer, contentType: f.mime });
    files[q.id] = { assetId: out.id, fileName: IXF.sanitizeFilename(b[`fn_${q.id}`] || "file", f.mime) };
  }
  const v = VA.validateAnswers(rec.questions, b, files);
  if (!v.ok) return again(v.errors[0]);
  await run(`INSERT INTO volunteer_applications (id,org_id,name,email,phone,answers,availability,created_by,created_by_name)
             VALUES (?,?,?,?,?,?::jsonb,?::jsonb,?,?)`,
    [id, o.id, name, email, phone, JSON.stringify(v.answers), JSON.stringify(v.availability), SYS_APPLY.id, SYS_APPLY.name]);
  // ATLAS-10 item 4: from someone who already volunteers, it closes as it arrives, onto their record.
  const AV = require("../server/volunteers/alreadyVolunteer");
  await run(`UPDATE volunteer_applications a SET status='approved', person_id=${AV.VOLUNTEER_OF("a")}, matched_existing=true,
                    decided_at=NOW(), decided_by=?, decided_by_name=?
              WHERE a.id=? AND a.org_id=? AND a.status='pending' AND ${AV.VOLUNTEER_OF("a")} IS NOT NULL`, [AV.ACTOR.id, AV.ACTOR.name, id, o.id])
    .catch(e => console.error("[volunteer-apply] already a volunteer:", e.message));
  const [closed] = await query("SELECT 1 FROM volunteer_applications WHERE id=? AND org_id=? AND decided_by=?", [id, o.id, AV.ACTOR.id]);   // FRESH-3: not "You're in"
  res.send(closed ? publicPage({ title: "You're already a volunteer", brand, body: AV.alreadyBody(brand.displayName || o.name, o.org_slug, escapeHtml) }) : thanks);
}));

// ── PENDING APPLICATIONS ─────────────────────────────────────────────────
function shapeApp(a, matches, coordinator) {
  const parse = v => { try { return typeof v === "string" ? JSON.parse(v) : (v || []); } catch { return []; } };
  return { id: a.id, name: a.name, email: a.email, phone: a.phone || null, status: a.status,
    answers: parse(a.answers).map(x => ({ ...x, answer: x.type === "file" && x.answer ? { fileName: x.answer.fileName } : x.answer })),
    availability: parse(a.availability), submittedAt: a.submitted_at, decidedAt: a.decided_at, decidedBy: a.decided_by_name || "",
    personId: a.person_id || null, matchedExisting: a.matched_existing,
    // VOL-3 item 3: approved, and the person it made or matched is gone (erased, deleted or purged).
    personGone: !!a.person_gone,
    onFile: (matches || []).map(m => ({ id: m.id, name: m.name, ...(coordinator ? {} : { gives: Number(m.total_giving || 0) > 0 }) })) };   // FIX-172
}
async function onFileByEmail(orgId, email) {
  // "Gives" is read from the gifts themselves, not the stored total.
  return query(`SELECT d.id, d.name,
                       CASE WHEN EXISTS (SELECT 1 FROM gifts g WHERE g.org_id=d.org_id AND g.donor_id=d.id AND ${require("../shared/numbers/money").GIFT("g")}) THEN 1 ELSE 0 END AS total_giving
                  FROM donors d WHERE d.org_id=? AND d.deleted_at IS NULL AND d.erased_at IS NULL AND LOWER(d.email)=? ORDER BY d.created_at LIMIT 5`, [orgId, String(email || "").toLowerCase()]);
}
// VOL-3 item 3: an approved application whose person is no longer on file. Only such a row
// may be deleted; a live person's application stays with them (erasing the person takes it).
const APP_PERSON_GONE = a => `(${a}.status = 'approved' AND NOT EXISTS (SELECT 1 FROM donors gd WHERE gd.id = ${a}.person_id AND gd.org_id = ${a}.org_id
                                 AND gd.deleted_at IS NULL AND gd.erased_at IS NULL))`;
app.delete("/volunteer-hub/applications/:id", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [a] = await query(`SELECT a.id, a.name, ${APP_PERSON_GONE("a")} AS gone FROM volunteer_applications a WHERE a.id=? AND a.org_id=?`, [String(req.params.id), orgId]);
  if (!a) return res.status(404).json({ error: "not_found", message: "That application is not on file." });
  if (!a.gone) return res.status(409).json({ error: "person_on_file", message: "This application belongs to somebody still on file. It goes when their record is erased." });
  await run("DELETE FROM volunteer_applications WHERE id=? AND org_id=?", [a.id, orgId]);
  if (req.audit) { req.audit.action("deleted an application whose person is gone"); req.audit.entity("volunteer_application", a.id, "An application"); }
  res.json({ ok: true, sentence: "Deleted. The application and its answers are gone; nobody on file was touched." });
}));
app.get("/volunteer-hub/applications", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const status = ["pending", "approved", "declined"].includes(String(req.query.status)) ? String(req.query.status) : "pending";
  // VOL-3: only what came through the volunteer page is an application. A record Add kept on an
  // approved row before VOL-3 (via staff or agent) is a volunteer record, not shown here.
  // ATLAS-10 item 4: a pending application from someone who already volunteers is not waiting;
  // it is listed apart, as Already a volunteer, and counted in no pending figure.
  const AV = require("../server/volunteers/alreadyVolunteer");
  const rows = await query(`SELECT a.*, ${APP_PERSON_GONE("a")} AS person_gone FROM volunteer_applications a
                             WHERE a.org_id=? AND ${status === "pending" ? AV.WAITING("a") : "a.status=?"} AND COALESCE(a.via,'page')='page' ORDER BY a.submitted_at DESC LIMIT 300`, status === "pending" ? [orgId] : [orgId, status]);
  const out = [];
  for (const a of rows) out.push(shapeApp(a, a.status === "pending" ? await onFileByEmail(orgId, a.email) : [], req.user.role === "volunteer_coordinator"));
  const already = status === "pending" ? await query(`SELECT a.id, a.name, a.submitted_at, v.id AS person_id, v.name AS person_name
      FROM volunteer_applications a JOIN donors v ON v.id = ${AV.VOLUNTEER_OF("a")} AND v.org_id = a.org_id
     WHERE a.org_id=? AND (a.status='pending' OR (a.decided_by=? AND a.decided_at > NOW() - INTERVAL '${AV.RECENT_DAYS} days')) AND COALESCE(a.via,'page')='page' ORDER BY a.submitted_at DESC LIMIT 100`, [orgId, AV.ACTOR.id]) : [];   // FRESH-3: one closed as it arrived is listed too
  const [c] = await query(`SELECT COUNT(*) FILTER (WHERE ${AV.WAITING("a")})::int AS pending FROM volunteer_applications a WHERE a.org_id=? AND COALESCE(a.via,'page')='page'`, [orgId]);
  res.json({ status, applications: out, pending: c.pending,
    alreadyVolunteer: already.map(x => ({ id: x.id, name: x.name, submittedAt: x.submitted_at, personId: x.person_id, personName: x.person_name })),
    alreadySentence: AV.SENTENCE,
    sentence: "People who applied from your volunteer page. Approving one adds them as a volunteer, onto the record they already have when their email is on file." });
}));

app.get("/volunteer-hub/applications/:id/file/:qid", requireAuth, wrap(async (req, res) => {
  const [a] = await query(`SELECT answers FROM volunteer_applications WHERE id=? AND org_id=?`, [req.params.id, req.user.orgId]);
  if (!a) return res.status(404).json({ error: "Not found" });
  const answers = typeof a.answers === "string" ? JSON.parse(a.answers) : (a.answers || []);
  const x = answers.find(z => z.questionId === req.params.qid && z.type === "file" && z.answer);
  const asset = x ? await ASSETS.getThemeAsset(x.answer.assetId) : null;
  if (!asset) return res.status(404).json({ error: "Not found" });
  res.set("Content-Type", asset.contentType);
  res.set("X-Content-Type-Options", "nosniff");
  res.set("Cache-Control", "private, no-store");
  res.set("Content-Disposition", `attachment; filename="${String(x.answer.fileName || "file").replace(/["\r\n]/g, "")}"`);
  res.send(asset.buffer);
}));

// APPROVE. Email first: exactly one person with it is that person (a donor
// stays one record, now also a Volunteer); two or more and the coordinator
// picks which, never a guess; none and a new person is made, under the same
// per-email lock live donor creation uses, so two approvals cannot make two.
app.post("/volunteer-hub/applications/:id/approve", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId, who = actor(req);
  const [a] = await query(`SELECT * FROM volunteer_applications WHERE id=? AND org_id=?`, [req.params.id, orgId]);
  if (!a) return res.status(404).json({ error: "Not found" });
  if (a.status !== "pending") return res.status(409).json({ error: "already_decided", message: `This application was already ${a.status}.` });
  const email = String(a.email).toLowerCase();
  const out = await withAdvisoryLock(`donor:${orgId}:${email}`, async () => {
    const matches = await onFileByEmail(orgId, email);
    let personId = null, matched = false;
    if (req.body && req.body.personId) {
      const pick = matches.find(m => m.id === String(req.body.personId));
      if (!pick) return { error: 404 };
      personId = pick.id; matched = true;
    } else if (matches.length === 1) { personId = matches[0].id; matched = true; }
    else if (matches.length > 1) return { choose: matches };
    else {
      personId = newId("d");
      await run(`INSERT INTO donors (id,org_id,name,email,phone,stage,status,tags,person_types,created_by,created_by_name)
                 VALUES (?,?,?,?,?,'prospect','active','[]','["volunteer"]'::jsonb,?,?)`,
        [personId, orgId, a.name, email, a.phone || null, who.id, who.name]);
    }
    if (matched) {
      await markVolunteer(orgId, personId);
      if (a.phone) await run("UPDATE donors SET phone = COALESCE(NULLIF(phone,''), ?) WHERE id=? AND org_id=?", [a.phone, personId, orgId]);
    }
    const { changes } = await run(`UPDATE volunteer_applications SET status='approved', person_id=?, matched_existing=?, decided_at=NOW(), decided_by=?, decided_by_name=?
                                    WHERE id=? AND org_id=? AND status='pending'`, [personId, matched, who.id, who.name, a.id, orgId]);
    if (!changes) return { error: 409 };
    return { personId, matched };
  });
  if (out.error === 404) return res.status(404).json({ error: "Not found", message: "That person does not have this email." });
  if (out.error === 409) return res.status(409).json({ error: "already_decided", message: "Somebody decided this one a moment ago." });
  if (out.choose) return res.status(409).json({ error: "choose_person", choices: out.choose.map(m => ({ id: m.id, name: m.name })),
    message: `${out.choose.length} people on file share ${email}. Choose which one this is.` });
  maybeStartJourneyFromServer(orgId, out.personId, "new_volunteer", {}).catch(e => console.error("[journey] approve:", e.message));
  const [p] = await query(`SELECT d.name, (SELECT COUNT(*) FROM gifts g WHERE g.org_id=d.org_id AND g.donor_id=d.id AND ${require("../shared/numbers/money").GIFT("g")})::int AS total_giving
                             FROM donors d WHERE d.id=?`, [out.personId]);
  res.json({ ok: true, personId: out.personId, matchedExisting: out.matched,
    message: out.matched
      ? `Approved onto ${p.name}'s record, which was already on file${Number(p.total_giving) > 0 && req.user.role !== "volunteer_coordinator" ? " as somebody who gives" : ""}. One person, one record.`
      : `Approved. ${p.name} is on the roster as a new volunteer.` });
}));

app.post("/volunteer-hub/applications/:id/decline", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const who = actor(req);
  const { changes } = await run(`UPDATE volunteer_applications SET status='declined', decided_at=NOW(), decided_by=?, decided_by_name=?
                                  WHERE id=? AND org_id=? AND status='pending'`, [who.id, who.name, req.params.id, req.user.orgId]);
  if (!changes) return res.status(404).json({ error: "Not found" });
  res.json({ ok: true, message: "Declined. Nothing is sent to them; if they should hear from you, that is yours to write." });
}));

// ═══════════════════════════════════════════════════════════════════════════
//  VOL-PAGE-1 · SIGNING UP FROM A VOLUNTEER PAGE
// ═══════════════════════════════════════════════════════════════════════════
//
// The page's form posts here. It is VOL-1's one path with the page's extras:
// the person is matched or created once (findOrCreatePerson, WIRE-1 rule 1),
// the shift is booked by signUp (the only place capacity and the waiting list
// are decided), the sign-up lands on their timeline, the volunteer journey
// starts if one is on, and the confirmation and group-leader emails are
// DRAFTS a person sends. Nothing is sent from here.
const SYS_VOLPAGE = { id: "system:volunteer-page", name: "The volunteer, from the volunteer page" };

// One drafted volunteer email in the org's own words (their saved template of
// that kind, else Steward's), on the volunteer drafts list for a person to send.
async function draftVolunteerEmail(orgId, kind, { personId, name, slotId = null, key, values = {}, by, append = "" }) {
  const B = await import("../shared/brandKit.js");
  const def = B.kindDef(kind);
  const [tpl] = await query("SELECT subject, body FROM message_templates WHERE org_id=? AND kind=?", [orgId, kind]);
  const [org] = await query("SELECT * FROM orgs WHERE id=?", [orgId]);
  const orgName = await donorFacingOrgName(orgId, org.name || "").catch(() => org.name || "");
  const signature = [org.receipt_signature_name, org.receipt_signature_title, org.brand_signature_extra].filter(Boolean).join("\n") || orgName;
  const GR = await import("../shared/greeting.js");
  const all = { first_name: GR.firstNames({ name }) || "there", greeting: GR.greetingName({ name }), full_name: name, org_name: orgName, signature, ...values };
  const subject = B.renderTemplate((tpl && tpl.subject) || def.subject, all).text;
  let body = B.renderTemplate((tpl && tpl.body) || def.body, all).text;
  // A shift with no place written down says nothing about where, rather than
  // printing an empty "Where:".
  if (!values.shift_where) body = body.replace(/\n\nWhere: \[shift where\]\.?/g, "");
  if (append) body += `\n\n${append}`;
  const ins = await query(
    `INSERT INTO milestone_drafts (id,org_id,donor_id,milestone_key,subject,body,status,words_rule,source,slot_id,created_by,created_by_name)
     VALUES (?,?,?,?,?,?,'pending_review',1,?,?,?,?)
     ON CONFLICT (org_id, milestone_key) WHERE milestone_key LIKE 'vol:%' DO NOTHING RETURNING id`,
    [newId("md"), orgId, personId, key, subject, body, kind, slotId, by.id, by.name]);
  return ins.length ? ins[0].id : null;
}

async function shiftValues(orgId, slotId) {
  const [s] = await query(
    `SELECT s.date, s.start_time, s.end_time, COALESCE(s.name, o.name) AS shift_name, COALESCE(s.venue, o.location) AS venue, s.location_detail
       FROM volunteer_slots s JOIN volunteer_opportunities o ON o.id = s.opportunity_id WHERE s.id=? AND s.org_id=?`, [slotId, orgId]);
  if (!s) return {};
  return { shift_name: s.shift_name, shift_when: `${dayWords(s.date)}, ${VS.timeRangeWords(s.start_time, s.end_time)}`,
    shift_where: [s.venue, s.location_detail].filter(Boolean).join(", ") };
}

app.post("/org/:orgSlug/volunteer-page/:pageSlug/signup", donateLimiter, wrap(async (req, res) => {
  await READY;
  const VP = require("../server/volunteers/volunteerPage");
  const [page] = await query(
    `SELECT gp.id, gp.org_id, gp.title, gp.published FROM giving_pages gp JOIN orgs o ON o.id = gp.org_id
      WHERE o.org_slug=? AND gp.slug=? AND gp.page_kind=? AND gp.status='active' AND gp.published IS NOT NULL`,
    [req.params.orgSlug, req.params.pageSlug, VP.KIND]);
  if (!page) return res.status(404).json({ error: "not_found", message: "This page could not be found." });
  // The honeypot: a bot is thanked and nothing is written.
  if (String(req.body?.website || "").trim()) return res.json({ ok: true, status: null, message: "Thank you." });
  const b = VP.cleanSignup(req.body || {});
  if (b.error) return res.status(400).json({ error: "bad_input", message: b.error });
  const orgId = page.org_id;
  // A shift must be a published, public shift of this org's.
  let slot = null;
  if (b.slotId) {
    [slot] = await query(
      `SELECT s.id FROM volunteer_slots s JOIN volunteer_opportunities o ON o.id = s.opportunity_id AND o.org_id = s.org_id
        WHERE s.id=? AND s.org_id=? AND s.cancelled_at IS NULL AND s.published IS NOT FALSE AND o.is_public = TRUE AND o.archived_at IS NULL`,
      [b.slotId, orgId]);
    if (!slot) return res.status(404).json({ error: "slot_gone", message: "That shift is not open any more. Pick another one." });
  }
  const out = { created: 0 };
  const pid = await findOrCreatePerson(orgId, { name: b.name, email: b.email }, SYS_VOLPAGE, out);
  const matched = out.created === 0;
  if (b.phone) await run("UPDATE donors SET phone = COALESCE(NULLIF(phone,''), ?) WHERE id=? AND org_id=?", [b.phone, pid, orgId]);
  // A group is a label on sign-ups (VOL-1), led by the person who signed it up.
  let groupId = null;
  if (b.group) {
    groupId = newId("vg");
    await run(`INSERT INTO volunteer_groups (id,org_id,name,kind,contact_person_id,created_by,created_by_name) VALUES (?,?,?,?,?,?,?)`,
      [groupId, orgId, b.group.name, b.group.kind, pid, SYS_VOLPAGE.id, SYS_VOLPAGE.name]);
  }
  let r = { status: null };
  if (slot) {
    r = await signUp(orgId, slot.id, pid, { source: "public", groupId, who: SYS_VOLPAGE, note: b.availability || null, roleId: b.roleId });
    if (r.error === "full") return res.status(409).json({ error: "full", message: "That shift is full. Pick another one." });
    if (r.error) return res.status(409).json({ error: "closed", message: "That shift has just closed. Pick another one." });
  }
  const psId = newId("vps");
  await run(`INSERT INTO volunteer_page_signups (id,org_id,page_id,person_id,signup_id,group_id,group_size,availability,interests,answers,matched,created_by,created_by_name)
             VALUES (?,?,?,?,?,?,?,?,?::jsonb,?::jsonb,?,?,?)`,
    [psId, orgId, page.id, pid, r.already ? null : (r.signupId || null), groupId, b.group ? b.group.size : null, b.availability || null,
     JSON.stringify(b.interests), JSON.stringify(b.answers), matched, SYS_VOLPAGE.id, SYS_VOLPAGE.name]);
  // On their timeline, in words: what they signed up for and what they told us.
  const sv = slot ? await shiftValues(orgId, slot.id) : {};
  const lines = [`Signed up on the volunteer page "${page.title}"`
    + (slot ? (r.status === "waitlisted" ? ` and joined the waiting list for ${sv.shift_name}, ${sv.shift_when}` : ` for ${sv.shift_name}, ${sv.shift_when}`) : ", asking to hear about the next shift")
    + (b.group ? `, bringing ${b.group.name} (${b.group.size} people)` : "") + "."];
  if (b.availability) lines.push(`Availability: ${b.availability}`);
  if (b.interests.length) lines.push(`Interested in: ${b.interests.join(", ")}`);
  for (const a of b.answers) lines.push(`${a.q} ${a.a}`);
  // A second press for a shift they already hold is not a second event on
  // their record.
  if (!r.already) {
    const today = orgToday(await orgTz(orgId));                   // ORG_TZ_SEAM_OK
    await run(`INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by,logged_by_name,metadata)
               VALUES (?,?,?,'note',?,?,?,?,?)`,
      [newId("int"), orgId, pid, lines.join("\n"), today, SYS_VOLPAGE.id, SYS_VOLPAGE.name,
       JSON.stringify({ volunteerPageId: page.id, volunteerPageSignupId: psId })]);
  }
  // Drafts, never sends: the confirmation for a booked place, and the group
  // leader's confirmation for a group.
  if (slot && r.status === "confirmed" && !r.already) {
    await draftVolunteerEmail(orgId, "volunteer_confirm", { personId: pid, name: b.name, slotId: slot.id, key: `vol:confirm:${r.signupId}`, values: sv, by: SYS_VOLPAGE });
  }
  if (b.group) {
    await draftVolunteerEmail(orgId, "volunteer_group_leader", { personId: pid, name: b.name, slotId: slot ? slot.id : null, key: `vol:group:${groupId}`,
      values: { ...sv, group_name: b.group.name, group_size: String(b.group.size) }, by: SYS_VOLPAGE });
  }
  maybeStartJourneyFromServer(orgId, pid, "new_volunteer", {})
    .catch(e => console.error("[journey] volunteer page signup trigger:", e.message));
  const link = await issueMagicLink(orgId, pid);
  const [o] = await query("SELECT name FROM orgs WHERE id=?", [orgId]);
  const orgName = await donorFacingOrgName(orgId, (o && o.name) || "").catch(() => (o && o.name) || "");
  const message = !slot ? `Thank you. ${orgName} will be in touch about the next shift.`
    : r.already ? `You were already ${r.status === "waitlisted" ? "on the waiting list" : "signed up"} for this one.`
    : r.status === "waitlisted" ? `That shift is full, so you are on the waiting list. If somebody drops out, the first person waiting takes the place and ${orgName} will be in touch.`
    : `You are signed up for ${sv.shift_name}, ${sv.shift_when}.`;
  res.status(201).json({ ok: true, status: r.status || null, position: r.position || null, already: !!r.already, message, link });
}));

// "WE MISS YOU", DRAFTED: a volunteer whose last shift was 90 days to a year
// ago and who has nothing coming up. Once per person per quarter; staff send.
async function draftMissYouFor(orgId, today) {
  const from = civilAdd(today, -365), to = civilAdd(today, -90);
  const people = await query(
    `SELECT d.id, d.name FROM donors d
      WHERE d.org_id=? AND d.deleted_at IS NULL AND d.email IS NOT NULL AND d.email <> ''
        AND (SELECT MAX(v.date) FROM volunteer_shifts v WHERE v.org_id=d.org_id AND v.person_id=d.id AND ${SERVED_RULE.SERVED("v", today)}) BETWEEN ? AND ?
        AND ${VSTATUS.ACTIVE_SQL("d")}   -- VOL-3: a paused or former volunteer is not missed
        AND NOT EXISTS (SELECT 1 FROM volunteer_signups su JOIN volunteer_slots s ON s.id=su.slot_id
                         WHERE su.org_id=d.org_id AND su.person_id=d.id AND su.status IN ('confirmed','waitlisted') AND s.date >= ?)`,
    [orgId, from, to, today]);
  const quarter = `${today.slice(0, 4)}q${Math.floor((Number(today.slice(5, 7)) - 1) / 3) + 1}`;
  let n = 0;
  for (const p of people) {
    if (await draftVolunteerEmail(orgId, "volunteer_miss_you", { personId: p.id, name: p.name, key: `vol:missyou:${p.id}:${quarter}`,
      by: { id: "system:volunteer-miss-you", name: "Steward, 90 days after a last shift" } })) n++;
  }
  return n;
}

ctx.registerVolunteerReminders && ctx.registerVolunteerReminders(runVolunteerReminders);
ctx.registerVolunteerSignUp && ctx.registerVolunteerSignUp(signUp);
}

module.exports = { routers, mount, scheduleRows: (...a) => SCHEDULE.rows(...a) };
