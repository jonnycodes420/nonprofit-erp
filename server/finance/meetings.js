// server/finance/meetings.js — meetings and the calendar: the brief before a meeting, the
// relationship, today's meetings, logging and booking a visit, the calendar's items,
// pushed dates and the first sync.
//
// SPLIT-4: moved VERBATIM from routes/finance.js. Nothing in it changed.
//
// routes/finance.js mounts it: its router sits inside finance.js's r0 at the place
// its routes held in the one file, so Express tries them in the same order.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") and splitText("routes/finance.js") (scripts/lib/readSource.js).
const { lazy } = require("../shared/lazy");   // FIX-304: each is looked up once, when it is first needed
const clientSafe = lazy(() => require("../shared/clientSafe"));
const personHas = lazy(() => require("../core/personHas"));
const signalLines = lazy(() => require("../donors/signalLines"));
const donorStatus = lazy(() => require("../donors/donorStatus"));
const orgFacts = lazy(() => require("../orgs/orgFacts"));
const orgKind = lazy(() => require("../orgs/orgKind"));
const theirView = lazy(() => require("../donors/theirView"));
const express = require("express");
const { newId } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex
// FIX-12 Part 7b: the after-meeting chips reach the model only through here.
const { anthropicFor, AiOffError, AI_OFF_MESSAGE, recordAiFallback } = require("../ai/aiClient");
const DOORS = require("../core/mailboxDoors");   // FIX-195: an archived organization's calendars sleep
const SM = require("../tasks/stewardMeetings");   // FLOWS-1: a meeting with no calendar connected
const meetingsSrc = require("../donors/meetings");   // FIX-14 Part 1 — meetings with a person, defined once
const { clockAsked } = require("../shared/clockAsked");   // FIX-222: the one reader of a picked time
const { TODAY } = require("./financeToday");   // CLOCK-1: "today" in a window is the org's day
const SEALED_MAIL = require("../mail/sealedMail");   // SECURE-3: a synced email's body opens only through it

const routers = {
  r0: express.Router(),
};

// FIX-12 Part 7a — set by mount() to the composer behind Home's morning brief,
// so the optional morning email is built from the very same rows.
let sharedComposeTodayMeetings = null;
let sharedMeetingBrief = null;   // HOME-2: the brief before a meeting, for Home's lead slot (routes/homeLead.js)

function mount(ctx) {
const {
  actor, AGENT_MODEL, apiRefusals, calendarMod, checkWriteAccess, figureSources,
  mailboxAccessToken, mailboxMod, meetingNoteMod, orgTime, orgToday, orgTz, pushStewardDates, query,
  requireAuth, run, wrap,
} = ctx;
let app = routers.r0;

const meetingTz = async orgId => { const org = await orgTz(orgId); return { org, tz: org.timezone || "America/New_York", today: orgToday(org) }; };   // ORG_TZ_SEAM_OK
const monthName = d => new Date(String(d).slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
const shortDay = d => new Date(String(d).slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

// THE BRIEF. Four lines from her own record, each from a row that exists, and
// a line is left out rather than filled when there is nothing true to say.
async function meetingBrief(orgId, donorId, beforeIso) {
  const before = new Date(beforeIso || Date.now()).toISOString();
  const [d] = await query(`SELECT id, name, total_giving, first_gift_date, last_gift_amount, last_gift_date FROM donors WHERE id=? AND org_id=?`, [donorId, orgId]);
  if (!d) return null;
  // FIX-14 Part 1 — the last time is the newest HELD meeting from the one
  // source (meetings.js), before this one, on the org's calendar day.
  const beforeDay = orgToday(await orgTz(orgId), new Date(before));   // ORG_TZ_SEAM_OK
  const prior = (await meetingsSrc.meetingsWith(orgId, donorId, { held: true, to: beforeDay, limit: 20 }))
    .filter(m => m.kind === "logged" ? m.date < beforeDay : new Date(m.starts_at).getTime() < new Date(before).getTime());
  const last = prior[0] || null;
  let lastTime = null;
  if (last && last.kind === "calendar") lastTime = { date: last.date, text: [last.title, last.note].filter(Boolean).join(". ") };
  else if (last) lastTime = { date: last.date, text: String(last.note || "").trim() };

  const P = await import("../../shared/proposalShape.js");
  const [ask] = await query(
    `SELECT o.id, o.name, o.target_amount, o.notes, o.created_at, f.name AS fund_name, o.fund_id
       FROM opportunities o LEFT JOIN fin_funds f ON f.id = o.fund_id AND f.org_id = o.org_id
      WHERE o.org_id=? AND o.donor_id=? AND o.proposal_stage = ANY(?::text[])
      ORDER BY o.target_amount DESC NULLS LAST LIMIT 1`, [orgId, donorId, P.OPEN_STAGE_KEYS]).catch(() => []);
  const openAsk = ask ? {
    id: ask.id, amount: Number(ask.target_amount) || 0, fundId: ask.fund_id || null, fundName: ask.fund_name || null,
    text: `$${(Number(ask.target_amount) || 0).toLocaleString("en-US")} for ${ask.fund_name || ask.name || "an open proposal"}, raised in ${monthName(new Date(ask.created_at).toISOString())}.${ask.notes ? " " + String(ask.notes).trim() : ""}`,
  } : null;

  // SECURE-3: the brief shows her a quote from the email, so it opens.
  const [em] = SEALED_MAIL.openInteractions(await query(
    `SELECT id, org_id, note, body_sealed, body_key_id, date FROM interactions WHERE org_id=? AND donor_id=? AND type='email' AND metadata->>'direction'='inbound'
      ORDER BY date DESC NULLS LAST, created_at DESC LIMIT 1`, [orgId, donorId]));
  const quoteOf = note => { const body = String(note || "").split("\n").slice(1).join(" ").replace(/\s+/g, " ").trim();
    return body.length > 180 ? body.slice(0, 177).replace(/\s\S*$/, "") + "…" : body; };
  const lastEmail = em && quoteOf(em.note) ? { date: em.date, quote: quoteOf(em.note) } : null;

  const [g] = await query(
    `SELECT id, amount, date FROM gifts WHERE org_id=? AND donor_id=? AND NOT ${require("../../shared/numbers/thanks").THANKED("gifts")}
        AND ${require("../../shared/numbers/money").GIFT("gifts")} AND date >= (${TODAY("gifts.org_id")} - 365)::text ORDER BY date DESC NULLS LAST LIMIT 1`, [orgId, donorId]);
  const unthanked = g ? { giftId: g.id, date: g.date, amount: Number(g.amount), text: `The ${shortDay(g.date)} gift hasn't been thanked yet.` } : null;

  const years = d.first_gift_date ? Math.max(1, new Date().getUTCFullYear() - Number(String(d.first_gift_date).slice(0, 4)) + 1) : null;
  const giving = Number(d.total_giving) > 0 ? {
    lifetime: Number(d.total_giving),
    text: `$${Number(d.total_giving).toLocaleString("en-US")}${years ? ` over ${years} year${years === 1 ? "" : "s"}` : ""}`
      + (d.last_gift_amount && d.last_gift_date ? `, $${Number(d.last_gift_amount).toLocaleString("en-US")} in ${monthName(d.last_gift_date)}` : ""),
  } : null;
  return { donorId, name: d.name, lastTime, openAsk, lastEmail, unthanked, giving };
}

const eventOut = (c, extra = {}) => ({
  id: c.id, title: c.title, startsAt: c.starts_at, endsAt: c.ends_at, location: c.location || null,
  personIds: c.person_ids || [], ownerUserId: c.owner_user_id, ownerName: c.owner_name || null, provider: c.provider,
  note: c.note || null, nextStep: c.next_step || null, loggedAt: c.logged_at || null, bookedInSteward: c.booked_in_steward === true,
  candidateIds: c.candidate_ids || [],
  ...extra,
});

// VOICE-3 · BEFORE YOUR MEETING. The next meeting with this person when it is
// today or tomorrow on the org's calendar day, with the brief from their own
// record (giving, the last time, the open ask, their last email, a gift not
// yet thanked). One read for every surface: the profile, a meeting on the
// calendar, and Home's lead slot (client/src/components/BeforeYourMeeting.jsx).
// A calendar meeting counts until it ends; a meeting logged by hand counts
// when it is dated ahead (one dated today was most likely written after it).
async function beforeMeeting(orgId, donorId) {
  const priv = await clientSafe().privacyFor(orgId);
  if (priv.on && priv.clientIds.has(donorId)) return null;   // CLIENT-SAFE-1: never briefed
  const { today } = await meetingTz(orgId);
  const tomorrow = orgTime.addDays(today, 1);
  const now = Date.now();
  // FIX-57: from yesterday, so a coffee that began at 11:50 PM and is still on
  // at 12:05 AM is today's meeting, not gone (it is dropped once it ends).
  const rows = (await meetingsSrc.meetingsWith(orgId, donorId, { from: orgTime.addDays(today, -1), to: tomorrow, limit: 20 }))
    .filter(m => m.kind === "calendar"
      ? new Date(m.ends_at || new Date(new Date(m.starts_at).getTime() + 3600e3)).getTime() > now
      : !m.held && m.date >= today)
    .sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : new Date(a.starts_at || 0) - new Date(b.starts_at || 0)));
  const m = rows[0];
  if (!m) return null;
  return {
    meeting: { id: m.id, kind: m.kind, title: m.title || (m.location ? `Meeting at ${m.location}` : "Meeting"), date: m.date,
      startsAt: m.starts_at || null, endsAt: m.ends_at || null, location: m.location || null, day: m.date === tomorrow ? "tomorrow" : "today" },
    brief: await meetingBrief(orgId, donorId, m.starts_at ? new Date(m.starts_at).toISOString() : new Date().toISOString()),
  };
}
app.get("/donors/:id/before-meeting", requireAuth, wrap(async (req, res) => {
  const d = await personHas().live(req.user.orgId, req.params.id);
  if (!d) return res.status(404).json({ error: "Donor not found" });
  const b = await beforeMeeting(req.user.orgId, d.id);
  res.json(b || { meeting: null, brief: null });
}));

// EVERYTHING THE PROFILE NEEDS FROM THE CALENDAR AND THE INBOX, in one read.
app.get("/donors/:id/relationship", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId, donorId = req.params.id;
  const d = await personHas().live(orgId, donorId);
  if (!d) return res.status(404).json({ error: "Donor not found" });
  const { today, org: tzOrg } = await meetingTz(orgId);
  const events = await personHas().read("outreach.calendar", orgId, donorId, () => query(
    `SELECT c.*, u.name AS owner_name FROM calendar_events c LEFT JOIN users u ON u.id = c.owner_user_id
      WHERE c.org_id=? AND ? = ANY(c.person_ids) ORDER BY c.starts_at DESC LIMIT 200`, [orgId, donorId]));
  const peopleIds = [...new Set(events.flatMap(e => e.person_ids || []))];
  const names = peopleIds.length ? Object.fromEntries((await query(`SELECT id, name FROM donors WHERE org_id=? AND id = ANY(?)`, [orgId, peopleIds])).map(r => [r.id, r.name])) : {};
  const now = Date.now();
  // FIX-14 Part 1 — each calendar event carries its org-local day, so the
  // screen never dates it by UTC.
  const civilOf = e => orgToday(tzOrg, new Date(e.starts_at));   // ORG_TZ_SEAM_OK
  // VOICE-4: a meeting already written up has happened, even if its hour has
  // not come yet ("lunch with Margaret went well" before the 10 AM coffee's slot).
  const happened = e => new Date(e.starts_at).getTime() <= now || !!e.interaction_id;
  const calUpcoming = events.filter(e => !happened(e)).reverse().map(e => eventOut(e, { date: civilOf(e), people: (e.person_ids || []).map(id => names[id]).filter(Boolean) }));
  const past = events.filter(happened).map(e => eventOut(e, { date: civilOf(e), people: (e.person_ids || []).map(id => names[id]).filter(Boolean) }));
  const soon = calUpcoming.find(e => new Date(e.startsAt).getTime() - now <= 30 * 864e5) || null;   // FIX-33: a booked visit shows its card from the day it is booked

  // THE ONE SOURCE (meetings.js): every meeting with this person, calendar
  // and logged by hand. The timeline's Meetings chip counts `meetings` (held
  // ones), and Coming up is the calendar's future events plus any logged
  // meeting dated ahead.
  const allMeetings = await meetingsSrc.meetingsWith(orgId, donorId, { limit: 500 });
  const loggedOut = m => ({ id: m.id, kind: "logged", interactionId: m.id, title: m.location ? `Meeting at ${m.location}` : "Meeting",
    date: m.date, startsAt: null, location: m.location || null, note: m.note || null, ownerName: m.who || null, held: m.held });
  const meetings = allMeetings.filter(m => m.held).map(m => m.kind === "calendar"
    ? { ...(past.find(e => e.id === m.id) || { id: m.id, title: m.title, startsAt: m.starts_at }), kind: "calendar", date: m.date, held: true }
    : loggedOut(m));
  const upcoming = [...calUpcoming.map(e => ({ ...e, kind: "calendar" })),
    ...allMeetings.filter(m => !m.held && m.kind === "logged").map(loggedOut)]
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  // FIX-61: one brief for every meeting ahead (it reads what has already happened), so a later one opens with it too.
  const brief = calUpcoming[0] ? await meetingBrief(orgId, donorId, calUpcoming[0].startsAt) : null;
  const nextMeeting = soon ? { ...soon, brief } : null;

  // SIGNALS-1: what the other products noticed about them, in sentences, for their timeline.
  const signals = await signalLines().signalLines(orgId, donorId, today)
    .catch(e => { console.error("[signals] timeline:", e.message); return []; });

  // THE RHYTHM: the last twelve calendar months, this one last, each month's
  // count from the ONE meetings source. A month with a meeting still to come
  // says so, which is what the dashed cell on the profile means.
  const months = [];
  for (let i = 11; i >= 0; i--) {
    const first = orgTime.addDays(today.slice(0, 8) + "01", 0);
    const dt = new Date(first + "T12:00:00Z"); dt.setUTCMonth(dt.getUTCMonth() - i);
    const from = dt.toISOString().slice(0, 8) + "01";
    const end = new Date(dt); end.setUTCMonth(end.getUTCMonth() + 1); end.setUTCDate(0);
    months.push({ month: from.slice(0, 7), from, to: end.toISOString().slice(0, 10) });
  }
  const yearFrom = months[0].from, yearTo = months[11].to;
  const meetingRows = allMeetings.filter(r => r.date >= yearFrom && r.date <= yearTo);
  const rhythm = months.map(m => ({ ...m,
    count: meetingRows.filter(r => r.date >= m.from && r.date <= m.to && r.date <= today).length,
    upcoming: upcoming.some(e => String(e.date).slice(0, 7) === m.month) }));

  // THIS YEAR, from the same sources the drawer opens. PROFILE-2 Part 4: the
  // org's fiscal year, the year the profile's header counts (it was January 1).
  const DSy = donorStatus();
  const jan1 = DSy.windowsFor(today, await DSy.cutsFor(orgId)).cyFrom;
  const fv = (key, params) => figureSources.figureValue(orgId, { key, params }, {});
  const [emails, fromThem, meetingsY, given] = await Promise.all([
    fv("donor-emails", { donor: donorId, from: jan1, to: today }),
    fv("donor-emails", { donor: donorId, from: jan1, to: today, direction: "inbound" }),
    fv("meetings", { from: jan1, to: today, donor: donorId }),
    fv("donor-gifts-between", { donor: donorId, from: jan1, to: today }),
  ]);
  const thisYear = {
    from: jan1, to: today,
    emails: { value: emails.value || 0, source: { key: "donor-emails", params: { donor: donorId, from: jan1, to: today } } },
    fromThem: { value: fromThem.value || 0, source: { key: "donor-emails", params: { donor: donorId, from: jan1, to: today, direction: "inbound" } } },
    meetings: { value: meetingsY.value || 0, source: { key: "meetings", params: { from: jan1, to: today, donor: donorId } } },
    given: { value: given.value || 0, source: { key: "donor-gifts-between", params: { donor: donorId, from: jan1, to: today } } },
  };

  // EMAIL THREADS: messages grouped by subject (Re:/Fwd: stripped), newest
  // first, each with its count, attachments and the last reply quoted.
  // SECURE-3: the threads quote the last reply, so they open (one reader).
  const mails = SEALED_MAIL.openInteractions(await query(
    `SELECT id, org_id, note, body_sealed, body_key_id, date, metadata FROM interactions WHERE org_id=? AND donor_id=? AND type='email'
      ORDER BY date DESC NULLS LAST, created_at DESC LIMIT 400`, [orgId, donorId]));
  const threads = new Map();
  // FIX-22 · AN ATTACHMENT THE TIMELINE COUNTS MUST OPEN SOMEWHERE. Mailbox
  // sync counts attachments and never keeps them (shared/mailboxLog.js, and the
  // sentence she agreed to when she connected). The file stays in the mailbox
  // it arrived in, so the count carries a link back to that message there.
  const boxRows = await query(
    `SELECT mc.user_id, mc.provider, mc.address, u.name FROM mailbox_connections mc LEFT JOIN users u ON u.id = mc.user_id
      WHERE mc.org_id=?`, [orgId]);
  const boxOf = new Map(boxRows.map(b => [b.user_id + "|" + b.provider, b]));
  // FIX-25: a demo org's emails were seeded, never sent, so there is no
  // message in any mailbox to open. It says so instead of linking to an inbox.
  const [orgRow] = await orgFacts().rows(orgId, ["orgs"], `SELECT org_kind FROM orgs WHERE id=?`, [orgId]);
  const demoOrg = orgKind().isDemoOrg(orgRow);
  const mailFileOf = (m, meta) => {
    const n = Number(meta.attachments) || 0;
    if (!n || !meta.provider || !meta.message_id) return null;
    if (demoOrg) return { interactionId: m.id, count: n, app: meta.provider === "google" ? "Gmail" : "Outlook", url: null, demo: true,
      owner: null, date: m.date, subject: meta.subject || null };
    const box = boxOf.get(meta.logged_by + "|" + meta.provider) || {};
    const app = meta.provider === "google" ? "Gmail" : "Outlook";
    const url = meta.provider === "google"
      ? `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(box.address || "")}#all/${encodeURIComponent(meta.message_id)}`
      : (/^https:\/\/outlook\.(office|live)\.com\//.test(String(meta.web_link || "")) ? meta.web_link : null);
    const owner = String(box.name || "").split(" ")[0] || null;
    return { interactionId: m.id, count: n, app, url, owner, date: m.date, subject: meta.subject || null };
  };
  for (const m of mails) {
    const meta = typeof m.metadata === "string" ? JSON.parse(m.metadata || "{}") : (m.metadata || {});
    const subject = String(meta.subject || String(m.note || "").split("\n")[0] || "Email").replace(/^\s*((re|fwd?|fw)\s*:\s*)+/i, "").trim() || "Email";
    const k = subject.toLowerCase();
    const t = threads.get(k) || { key: k, subject, count: 0, attachments: 0, lastDate: m.date, lastId: m.id, lastQuote: null, lastDirection: meta.direction || null, ids: [] };
    t.count++; t.attachments += Number(meta.attachments) || 0; t.ids.push(m.id);
    const mf = mailFileOf(m, meta); if (mf) (t.mailFiles = t.mailFiles || []).push(mf);
    if (!t.lastQuote) t.lastQuote = String(m.note || "").split("\n").slice(1).join(" ").replace(/\s+/g, " ").trim().slice(0, 240) || null;
    threads.set(k, t);
  }

  const [thread] = await personHas().read("outreach.threads", orgId, donorId, () => query(
    `SELECT id, next_step_label, due_date FROM threads WHERE org_id=? AND donor_id=? AND closed_at IS NULL LIMIT 1`, [orgId, donorId]));
  // WIRE-1: AN EMPLOYER SEES THE GIFTS IT MATCHED. The employee's gift names
  // the employer (gifts.match_employer_id); on the employer's record each one
  // is a timeline line labelled as matched, opening the employee.
  const TV = theirView();
  const matchedRows = await personHas().read("core.matches", orgId, donorId, () => query(
    `SELECT g.id, g.amount::float AS amount, LEFT(g.date::text,10) AS date, ${require("../../shared/numbers/giftPerson").PERSON_ID("d")} AS donor_id, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name, g.match_pledge_id, d.id AS real
       FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id AND d.deleted_at IS NULL
      WHERE g.org_id=? AND g.match_employer_id=? ORDER BY g.date DESC NULLS LAST, g.created_at DESC NULLS LAST, g.id DESC LIMIT 200`, [orgId, donorId])).catch(() => []);
  const hid = await TV.hiddenSet(req.user, orgId, matchedRows.map(g => g.real));   // FIX-232
  const matchedGifts = matchedRows.filter(g => !hid.has(g.real)).map(({ real, ...g }) => g);
  res.json({
    today, upcoming, past, meetings, nextMeeting, brief, rhythm, thisYear, matchedGifts, signals,
    emailThreads: [...threads.values()],
    nextStep: thread ? { id: thread.id, label: thread.next_step_label, due: thread.due_date } : null,
    // FIX-34: the calendars a visit can be booked on, for "Add to:".
    calendars: await bookingCalendars(req.user.userId, orgId).then(b => ({ defaultProvider: b.defaultProvider,
      list: b.list.map(c => ({ provider: c.provider, label: c.label, healthy: c.healthy })) })).catch(() => null),
    rhythmSentence: "Each cell is a calendar month, this one last. Brass means at least one meeting with them that month; a dashed cell is a meeting still to come.",
  });
}));

// WHO AM I SEEING TODAY. Her own calendar only, each meeting with its brief.
// FIX-12 Part 7a: one composer for Home and for the optional morning email.
// FIX-14 Part 2b — `withLogged` (the morning email): today's meetings from the
// one source (meetings.js), so a meeting she logged ahead for today is in the
// list too, after the calendar's, with no time. A calendar meeting that was
// logged is still listed once, as the calendar meeting.
async function composeTodayMeetings(orgId, userId, { withLogged = false } = {}) {
  const { tz, today } = await meetingTz(orgId);
  const rows = await query(
    `SELECT c.*, u.name AS owner_name FROM calendar_events c LEFT JOIN users u ON u.id = c.owner_user_id
      WHERE ${require("../../shared/numbers/giftPerson").MEETING_STANDS("c")} AND c.org_id=? AND c.owner_user_id=? AND (c.starts_at AT TIME ZONE ?)::date = ?::date
      ORDER BY c.starts_at`, [orgId, userId, tz, today]);
  let logged = [];
  if (withLogged) {
    const { sql, args } = meetingsSrc.meetingsSql(orgId, { staff: userId, from: today, to: today });
    const fromCal = new Set(rows.map(r => r.interaction_id).filter(Boolean));
    logged = (await query(`SELECT * FROM (${sql}) m WHERE m.kind = 'logged' ORDER BY m.id`, args)).filter(m => !fromCal.has(m.id));
  }
  const ids = [...new Set([...rows.flatMap(r => [...(r.person_ids || []), ...(r.candidate_ids || [])]), ...logged.map(m => m.donor_id)])];
  const names = ids.length ? Object.fromEntries((await query(`SELECT id, name FROM donors WHERE org_id=? AND id = ANY(?) AND erased_at IS NULL`, [orgId, ids])).map(r => [r.id, r.name])) : {};
  const out = [];
  for (const r of rows) {
    const people = (r.person_ids || []).map(id => ({ id, name: names[id] })).filter(p => p.name);
    const candidates = (r.candidate_ids || []).map(id => ({ id, name: names[id] })).filter(p => p.name);
    out.push(eventOut(r, { people, candidates, brief: people.length === 1 ? await meetingBrief(orgId, people[0].id, r.starts_at) : null }));
  }
  for (const m of logged) {
    const people = names[m.donor_id] ? [{ id: m.donor_id, name: names[m.donor_id] }] : [];
    out.push({ id: m.id, kind: "logged", title: "Meeting", startsAt: null, location: m.location || null, personIds: [m.donor_id],
      people, brief: people.length ? await meetingBrief(orgId, m.donor_id, new Date().toISOString()) : null });
  }
  return { today, tz, meetings: out };
}
sharedComposeTodayMeetings = composeTodayMeetings;
sharedMeetingBrief = meetingBrief;

app.get("/calendar/today", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const { today, meetings: out } = await composeTodayMeetings(orgId, req.user.userId);
  const [conn] = await query(`SELECT provider FROM mailbox_connections WHERE user_id=? AND org_id=? AND status <> 'disconnected' AND calendar_granted = true LIMIT 1`, [req.user.userId, orgId]);
  res.json({ today, meetings: out, provider: conn?.provider || null,
    sentence: "From your own calendar. Only meetings with people in Steward show here." });
}));

// HOW DID IT GO. Her meetings that ended in the last seven days with nothing
// written down yet, newest first.
app.get("/calendar/to-log", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const rows = await query(
    `SELECT c.* FROM calendar_events c WHERE ${require("../../shared/numbers/giftPerson").MEETING_STANDS("c")} AND c.org_id=? AND c.owner_user_id=? AND c.logged_at IS NULL AND c.dismissed_at IS NULL
        AND c.ends_at <= NOW() AND c.ends_at >= NOW() - INTERVAL '7 days' ORDER BY c.ends_at DESC LIMIT 10`,
    [orgId, req.user.userId]);
  const ids = [...new Set(rows.flatMap(r => r.person_ids || []))];
  const names = ids.length ? Object.fromEntries((await query(`SELECT id, name FROM donors WHERE org_id=? AND id = ANY(?) AND erased_at IS NULL`, [orgId, ids])).map(r => [r.id, r.name])) : {};
  res.json({ meetings: rows.map(r => eventOut(r, { people: (r.person_ids || []).map(id => ({ id, name: names[id] })).filter(p => p.name) })) });
}));

async function ownMeeting(req, res) {
  const [c] = await query(`SELECT * FROM calendar_events WHERE id=? AND org_id=?`, [req.params.id, req.user.orgId]);
  if (!c) { res.status(404).json({ error: "not_found", sentence: "That meeting is not on this organization." }); return null; }
  if (c.owner_user_id !== req.user.userId && !(await require("../auth/access").isAdminHere(req))) {   // FIX-172
    res.status(403).json({ error: "not_yours", sentence: "Only the person whose calendar it is, or an admin, can log this meeting." }); return null;
  }
  return c;
}

// WHAT STEWARD HEARD. Reads her note and offers chips. Writes nothing.
app.post("/calendar/events/:id/suggest", requireAuth, wrap(async (req, res) => {
  const c = await ownMeeting(req, res); if (!c) return;
  const N = await meetingNoteMod();
  const funds = await query(`SELECT id, name FROM fin_funds WHERE org_id=?`, [req.user.orgId]);
  const brief = c.person_ids?.length === 1 ? await meetingBrief(req.user.orgId, c.person_ids[0], c.starts_at) : null;
  const note = String(req.body?.note || "").slice(0, 4000);
  const ctx = { funds, openAsk: brief?.openAsk || null };
  // FIX-12 Part 7b: the Agent engine reads the note, through the one AI door;
  // the simple reader is the fallback when AI is off or nothing it says holds.
  let suggestions = null, source = "reader", aiOff = false;
  if (note.trim()) {
    try {
      const PS = await import("../../shared/agentPersonas.js");
      const prompt = N.buildNoteChipPrompt(note, ctx, PS.MEETING_NOTE.systemPrompt);
      const r = await anthropicFor(req.user.orgId).messages.create({
        model: AGENT_MODEL, max_tokens: 800, system: prompt.system, messages: prompt.messages,
        tools: [N.NOTE_CHIP_TOOL], tool_choice: { type: "tool", name: N.NOTE_CHIP_TOOL.name } });
      const use = (r.content || []).find(c => c.type === "tool_use");
      const chips = N.validateNoteChips(use && use.input && use.input.chips, note, ctx);
      if (chips.length) { suggestions = chips; source = "agent"; }
    } catch (e) {
      if (e instanceof AiOffError) aiOff = e.reason === "ai_disabled";
      else recordAiFallback(req.user.orgId, "meeting_chips", e);
    }
  }
  if (!suggestions) suggestions = N.suggestFromNote(note, ctx);
  res.json({ suggestions, source,
    sentence: aiOff ? AI_OFF_MESSAGE + ". These come from Steward's simple reader. Nothing is recorded until you press save."
      : "Read from your note. Nothing is recorded until you press save." });
}));

// SAVE. Her note goes on the meeting and on each person's record as a
// meeting, which is a touch: it feeds Last met and Last contact and can close
// a contact step. It never touches giving, drift, LYBUNT or SYBUNT; a pledge
// or gift she confirmed is recorded by the page through the ordinary gift and
// pledge routes, before this, so the meeting asks until all of it is in (FIX-242).
require("../shared/outbox").configure(require("../outreach/meetingMoney"));   // FIX-242: the pledge and gift routes ask it
app.post("/calendar/events/:id/log", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const c = await ownMeeting(req, res); if (!c) return;
  const note = String(req.body?.note || "").trim().slice(0, 8000);
  const nextStep = String(req.body?.nextStep || "").trim().slice(0, 300) || null;
  // FIX-33 Part 3b: the meeting card's fields. Each is optional; what she
  // filled in rides on the conversation, and the date, place and who
  // attended come from the meeting itself.
  const B = req.body || {};
  const txt = (v, n) => String(v || "").trim().slice(0, n) || null;
  const nextStepDate = /^\d{4}-\d{2}-\d{2}$/.test(String(B.nextStepDate || "")) ? String(B.nextStepDate) : null;
  const askAmount = B.askAmount != null && B.askAmount !== "" && Number.isFinite(Number(B.askAmount)) && Number(B.askAmount) >= 0 ? Math.round(Number(B.askAmount) * 100) / 100 : null;
  const ASK_OUTCOMES = ["yes", "no", "thinking", "not_asked"];
  const askOutcome = ASK_OUTCOMES.includes(B.askOutcome) ? B.askOutcome : null;
  const card = { takeaways: txt(B.takeaways, 2000), cares: txt(B.cares, 1000), ask_amount: askAmount, ask_outcome: askOutcome,
                 next_step_date: nextStepDate };
  const who = actor(req);
  // FIX-242: the note and its steps are saved together, once (server/outreach/meetingNote.js).
  const MN = require("../outreach/meetingNote");
  const alreadyIn = async x => (await MN.sameNote(x, who, { note, nextStep, card })
    ? res.json({ ok: true, already: true, interactionId: x.interaction_id, sentence: "Saved to the meeting and to the record." })
    : res.status(409).json({ error: "already_logged", sentence: "This meeting already has a note." }));
  if (c.logged_at) return alreadyIn(c);
  const [u] = await query(`SELECT name FROM users WHERE id=?`, [req.user.userId]);
  const attendees = (await query(`SELECT name FROM donors WHERE org_id=? AND id = ANY(?)`, [req.user.orgId, c.person_ids || []])).map(r => r.name);
  // FIX-14 Part 1 — the meeting's day in the ORG's zone. toISOString gave its
  // UTC day, so a 9pm meeting in New York was logged as the next day.
  const tz = await orgTz(req.user.orgId);
  const date = orgToday(tz, new Date(c.starts_at));   // ORG_TZ_SEAM_OK
  const interactionId = await MN.saveMeetingNote(req.user.orgId, { event: c, note, nextStep, nextStepDate, card, attendees, date,
    today: orgToday(tz), who, userName: u?.name || null });   // ORG_TZ_SEAM_OK
  if (!interactionId) { const [now] = await query(`SELECT * FROM calendar_events WHERE id=? AND org_id=?`, [c.id, req.user.orgId]); return alreadyIn(now || c); }
  req.audit && (req.audit.detail = { meeting: c.id, people: (c.person_ids || []).length });
  res.json({ ok: true, interactionId, sentence: "Saved to the meeting and to the record." });
}));

// FIX-14 Part 2 — EDIT STEWARD'S OWN PARTS of a calendar meeting: the note,
// the next step and who it is about. The time, the title and the place belong
// to the calendar it came from; Steward never edits the event, and says where
// to change it instead.
app.put("/calendar/events/:id", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const c = await ownMeeting(req, res); if (!c) return;
  const b = req.body || {};
  const day = new Date(c.starts_at).toISOString().slice(0, 10).replace(/-/g, "/");
  const calendarUrl = c.provider === "google" ? `https://calendar.google.com/calendar/r/day/${day}`
    : `https://outlook.office.com/calendar/view/day/${day}`;
  for (const k of ["title", "startsAt", "endsAt", "location"]) {
    if (b[k] !== undefined) return res.status(409).json({ error: "calendar_owned", calendarUrl,
      sentence: "The time and place come from your calendar. Change it in your calendar." });
  }
  const sets = [], vals = [];
  if (b.note !== undefined) { sets.push("note=?"); vals.push(String(b.note || "").trim().slice(0, 8000) || null); }
  if (b.nextStep !== undefined) { sets.push("next_step=?"); vals.push(String(b.nextStep || "").trim().slice(0, 300) || null); }
  if (b.personIds !== undefined) {
    const ids = [...new Set((Array.isArray(b.personIds) ? b.personIds : []).map(String))];
    if (!ids.length) return res.status(400).json({ error: "no_person", sentence: "A meeting is about at least one person." });
    const ok = await query(`SELECT id FROM donors WHERE org_id=? AND id = ANY(?) AND deleted_at IS NULL`, [req.user.orgId, ids]);
    if (ok.length !== ids.length) return res.status(404).json({ error: "Donor not found" });
    sets.push("person_ids=?"); vals.push(ids);
  }
  if (!sets.length) return res.json({ ok: true, unchanged: true });
  await run(`UPDATE calendar_events SET ${sets.join(", ")}, updated_at=NOW() WHERE id=? AND org_id=?`, [...vals, c.id, req.user.orgId]);
  // The logged note on the record says the same thing as the meeting.
  if (b.note !== undefined && c.interaction_id) {
    const [u] = await query(`SELECT name FROM users WHERE id=?`, [req.user.userId]);
    await run(`UPDATE interactions SET note=?, edited_at=NOW(), edited_by=?, edited_by_name=? WHERE id=? AND org_id=?`,
      [[c.title, String(b.note || "").trim()].filter(Boolean).join("\n\n"), req.user.userId, u?.name || req.user.email || "", c.interaction_id, req.user.orgId]);
  }
  const [out] = await query(`SELECT * FROM calendar_events WHERE id=?`, [c.id]);
  res.json({ ok: true, meeting: out, sentence: "Saved. The event on your calendar is unchanged." });
}));

app.post("/calendar/events/:id/dismiss", requireAuth, wrap(async (req, res) => {
  const c = await ownMeeting(req, res); if (!c) return;
  await run(`UPDATE calendar_events SET dismissed_at=NOW(), updated_at=NOW() WHERE id=?`, [c.id]);
  res.json({ ok: true, sentence: "Fine. It stays on the record from your calendar, without a note." });
}));

// BOOK A VISIT and MOVE IT. Both write to HER OWN calendar through her own
// connection. The donor is invited only if she ticked the box (off by
// default), because an invite is mail from her calendar to the donor.
// FIX-34 · WHICH CALENDAR. With more than one connected, the booking goes on
// the one she picks ("Add to:"), defaulting to the one she used last, but
// never by default onto a calendar whose last read failed while another is
// healthy. She can still pick the failing one explicitly.
const CAL_LABEL = { google: "Google", microsoft: "Outlook" };
async function bookingCalendars(userId, orgId) {
  const rows = await query(
    `SELECT * FROM mailbox_connections WHERE user_id=? AND org_id=? AND status='active' AND calendar_granted=true
      ORDER BY provider`, [userId, orgId]);
  const [u] = await query(`SELECT last_booking_provider FROM users WHERE id=?`, [userId]);
  const list = rows.map(c => {
    const off = apiRefusals(c).some(a => a.what === "calendar" || a.api === "calendar");
    return { provider: c.provider, label: CAL_LABEL[c.provider] || c.provider, address: c.address,
             healthy: !c.calendar_error && !off, conn: c };
  });
  const healthy = list.filter(c => c.healthy);
  const last = list.find(c => c.provider === (u && u.last_booking_provider));
  const def = (last && (last.healthy || !healthy.length)) ? last : (healthy[0] || list[0] || null);
  return { list, defaultProvider: def ? def.provider : null };
}
async function myCalendarConn(req, res, { provider = null } = {}) {
  const ML = await mailboxMod();
  const [org] = await query("SELECT id, org_kind FROM orgs WHERE id=?", [req.user.orgId]);
  if (ML.isDemoMailboxOrg(org)) { res.status(409).json({ error: "demo_org", sentence: ML.DEMO_CONNECT_SENTENCE }); return null; }
  if (await DOORS.refuseAsleep({ query }, req, res, "calendar")) return null;
  const cals = await bookingCalendars(req.user.userId, req.user.orgId);
  const want = provider || cals.defaultProvider;
  const conn = (cals.list.find(c => c.provider === want) || {}).conn || null;
  if (provider && !conn) { res.status(409).json({ error: "no_such_calendar", sentence: `Your ${CAL_LABEL[provider] || provider} calendar is not connected. Choose another one.` }); return null; }
  if (!conn) { res.status(409).json({ error: "no_calendar", sentence: "Connect your calendar first. Settings, Connections, Email and calendar." }); return null; }
  const token = await mailboxAccessToken(conn, req.user.orgId, conn.provider).catch(e => { if (!e.sentence) throw e; return { down: true }; });
  if (token && token.down) { res.status(503).json({ error: "calendar_down", sentence: `${CAL_LABEL[conn.provider] || "Your calendar"} isn't answering right now, so nothing was added. Try again in a few minutes.` }); return null; }
  if (!token) { res.status(409).json({ error: "calendar_broken", sentence: "Your calendar needs connecting again before Steward can add to it." }); return null; }
  if (await DOORS.refuseAsleep({ query }, req, res, "calendar")) return null;   // archived while the access was being renewed
  return { conn, token };
}
const validInstant = v => { const t = Date.parse(String(v || "")); return Number.isFinite(t) ? new Date(t).toISOString() : null; };
// FIX-222 · WHEN A MEETING IS. A form sends the day, the time and the zone it was showing, and how long: the server makes
// the moment (server/shared/clockAsked.js). A start nobody touched comes back as the moment it was, so changing only the
// length never moves it. Undo, and a page open since before this, send both moments. Answers { startsAt, endsAt } or { refuse }.
const BAD_TIME = { error: "bad_time", sentence: "Choose a start and an end, with the end after the start." };
async function whenAsked(orgId, { date, time, zone, minutes, startsAt, endsAt } = {}) {
  const onClock = date !== undefined || time !== undefined;
  const { at, refuse } = onClock ? await clockAsked(date && time ? `${date}T${time}` : "", zone, async () => (await meetingTz(orgId)).tz)
    : { at: validInstant(startsAt) };
  if (refuse) return { refuse };
  if (!at) return { refuse: BAD_TIME };
  const start = new Date(at).toISOString();
  const long = Number(minutes), end = minutes === undefined ? validInstant(endsAt) : validInstant(long > 0 && long <= 527040 ? new Date(Date.parse(start) + Math.round(long * 60000)).toISOString() : "");
  return end && end > start ? { startsAt: start, endsAt: end } : { refuse: BAD_TIME };
}

app.post("/donors/:id/book-visit", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [d] = await query(`SELECT id, name, email FROM donors WHERE id=? AND org_id=? AND deleted_at IS NULL`, [req.params.id, orgId]);
  if (!d) return res.status(404).json({ error: "Donor not found" });
  const { startsAt, endsAt, refuse } = await whenAsked(req.user.orgId, req.body);
  if (refuse) return res.status(400).json(refuse);
  const invite = req.body?.inviteDonor === true;
  if (invite && !d.email) return res.status(400).json({ error: "no_email", sentence: `${d.name} has no email on file, so there is nobody to invite.` });
  const chosen = ["google", "microsoft"].includes(req.body?.provider) ? req.body.provider : null;
  const title = String(req.body?.title || `Visit with ${d.name}`).trim().slice(0, 200);
  const location = String(req.body?.location || "").trim().slice(0, 200) || null;
  // FLOWS-1 item 3: no calendar connected, so the meeting is kept in Steward (it was refused, and nothing saved)
  const demo = await SM.keptInSteward(query, orgId); if (demo && invite) return res.status(409).json({ error: "demo_org", sentence: SM.DEMO_NO_INVITE });   // FLOWS-10 items 1, 9
  if (demo || (!chosen && !invite && !(await bookingCalendars(req.user.userId, orgId)).list.length)) return SM.book({ query, run, actor }, req, res, { donor: d, title, startsAt, endsAt, location, demo });
  const got = await myCalendarConn(req, res, { provider: chosen }); if (!got) return;
  const CL = await calendarMod();
  const timeZone = (await orgTz(orgId)).timezone || "America/New_York";
  const body = CL.bookingBody(got.conn.provider, { title, startsAt, endsAt, location, inviteEmail: invite ? d.email : null, timeZone });
  const url = got.conn.provider === "google"
    ? `${process.env.GOOGLE_CALENDAR_API_BASE || "https://www.googleapis.com"}/calendar/v3/calendars/primary/events?sendUpdates=${CL.googleSendUpdates(invite)}`
    : `${process.env.GRAPH_API_BASE || "https://graph.microsoft.com"}/v1.0/me/events`;
  const r = await fetch(url, { method: "POST", headers: { Authorization: "Bearer " + got.token, "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  const made = r && r.ok ? await r.json().catch(() => null) : null;
  if (!made?.id) return res.status(502).json({ error: "calendar_refused", sentence: "Your calendar did not accept the event. Nothing was added." });
  const who = actor(req);
  const id = newId("cal");
  await run(
    `INSERT INTO calendar_events (id,org_id,owner_user_id,provider,provider_event_id,title,starts_at,ends_at,location,person_ids,booked_in_steward,created_by,created_by_name)
     VALUES (?,?,?,?,?,?,?,?,?,?,true,?,?)`,
    [id, orgId, req.user.userId, got.conn.provider, String(made.id), title, startsAt, endsAt, location, [d.id], who.id, who.name]);
  // The one she used is the one offered first next time.
  await run(`UPDATE users SET last_booking_provider=? WHERE id=? AND org_id=?`, [got.conn.provider, req.user.userId, orgId]);
  // FIX-33 Part 3: the booking reaches the whole record, not only Coming up.
  // The step and tasks carry her NAME (the walk showed her email address there).
  const [me] = await query(`SELECT name FROM users WHERE id=?`, [req.user.userId]);
  await require("../donors/meetingEffects").applyMeeting(id, { actorId: who.id, actorName: me?.name || who.name });
  res.status(201).json({ ok: true, id, sentence: invite
    ? `On your calendar, and ${d.name} was sent the invitation from it.`
    : `On your calendar, with ${d.name}. No invitation was sent; you can send one from your calendar if you want to.` });   // FLOWS-3 (W-1108-Volunteers-19X)
}));

const SAW = require("../core/calendarSaw");
app.post("/calendar/events/:id/move", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const c = await ownMeeting(req, res); if (!c) return;
  if (c.owner_user_id !== req.user.userId) return res.status(403).json({ error: "not_yours", sentence: "Only the person whose calendar it is can move it." });
  const { startsAt, endsAt, refuse } = await whenAsked(req.user.orgId, req.body);
  if (refuse) return res.status(400).json(refuse);
  // FIX-315: a drag sends the two moments it showed; its Undo sends the move it made, read back here the same way.
  const { was } = req.body || {};
  if (was) {
    const w = was.date ? await whenAsked(req.user.orgId, was) : was, sec = v => Math.floor(Date.parse(v) / 1000) || 0;
    if (SAW.moved({ startsAt: sec(w.startsAt), endsAt: sec(w.endsAt) }, { startsAt: sec(c.starts_at), endsAt: sec(c.ends_at) })) return res.status(409).json(SAW.changed("meeting"));
  }
  const kept = c.provider === SM.PROVIDER || await SM.keptInSteward(query, req.user.orgId);
  // The connected calendar moves first only for a request with no `was`. With it the row is taken first, so two drags at once
  // cannot both reach Google; a refusal puts it back.
  const take = async (toS, toE, fromS, fromE) => (await query(`UPDATE calendar_events SET starts_at=?, ends_at=?, updated_at=NOW() WHERE id=? AND org_id=?
      AND date_trunc('milliseconds', starts_at)=date_trunc('milliseconds', ?::timestamptz) AND date_trunc('milliseconds', ends_at)=date_trunc('milliseconds', ?::timestamptz) RETURNING id`,
    [toS, toE, c.id, req.user.orgId, fromS, fromE])).length > 0;
  if (kept) {
    if (was && !(await take(startsAt, endsAt, c.starts_at, c.ends_at))) return res.status(409).json(SAW.changed("meeting"));
    return SM.move({ query, run, actor }, req, res, c, { startsAt, endsAt });   // FLOWS-1, FLOWS-10 item 9: kept in Steward
  }
  const got = await myCalendarConn(req, res, { provider: c.provider }); if (!got) return;
  const google = c.provider === "google";
  const url = google
    ? `${process.env.GOOGLE_CALENDAR_API_BASE || "https://www.googleapis.com"}/calendar/v3/calendars/primary/events/${encodeURIComponent(c.provider_event_id)}?sendUpdates=all`
    : `${process.env.GRAPH_API_BASE || "https://graph.microsoft.com"}/v1.0/me/events/${encodeURIComponent(c.provider_event_id)}`;
  const CLm = await calendarMod();
  const body = CLm.timeBlock(c.provider, startsAt, endsAt, (await orgTz(req.user.orgId)).timezone || "America/New_York");
  if (was && !(await take(startsAt, endsAt, c.starts_at, c.ends_at))) return res.status(409).json(SAW.changed("meeting"));
  const r = await fetch(url, { method: "PATCH", headers: { Authorization: "Bearer " + got.token, "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  if (was && (!r || !r.ok)) await take(c.starts_at, c.ends_at, startsAt, endsAt);
  if (!r || !r.ok) return res.status(502).json({ error: "calendar_refused", sentence: "Your calendar did not accept the change. Nothing moved." });
  await run(`UPDATE calendar_events SET starts_at=?, ends_at=?, updated_at=NOW() WHERE id=?`, [startsAt, endsAt, c.id]);
  const whoM = actor(req);
  const [meM] = await query(`SELECT name FROM users WHERE id=?`, [req.user.userId]);
  await require("../donors/meetingEffects").applyMeeting(c.id, { actorId: whoM.id, actorName: meM?.name || whoM.name, actionKey: SM.actionKeyOf(req) });   // FLOWS-4
  res.json({ ok: true, sentence: "Moved on your calendar, and the prep, the follow-up and the next step moved with it." });
}));

// FIX-33 · CANCEL. Off her calendar, and everything the booking changed on the
// record comes off with it: the tasks close, the step goes back to what it was.
app.post("/calendar/events/:id/cancel", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const c = await ownMeeting(req, res); if (!c) return;
  if (c.owner_user_id !== req.user.userId) return res.status(403).json({ error: "not_yours", sentence: "Only the person whose calendar it is can cancel it." });
  if (c.logged_at) return res.status(409).json({ error: "already_logged", sentence: "This meeting has a note, so it happened. It stays on the record." });
  if (c.provider === SM.PROVIDER || await SM.keptInSteward(query, req.user.orgId)) return SM.cancel({ query, run, actor }, req, res, c);   // FLOWS-1, FLOWS-10: kept in Steward
  const got = await myCalendarConn(req, res, { provider: c.provider }); if (!got) return;
  const url = c.provider === "google"
    ? `${process.env.GOOGLE_CALENDAR_API_BASE || "https://www.googleapis.com"}/calendar/v3/calendars/primary/events/${encodeURIComponent(c.provider_event_id)}?sendUpdates=all`
    : `${process.env.GRAPH_API_BASE || "https://graph.microsoft.com"}/v1.0/me/events/${encodeURIComponent(c.provider_event_id)}`;
  const r = await fetch(url, { method: "DELETE", headers: { Authorization: "Bearer " + got.token } }).catch(() => null);
  if (!r || !(r.ok || r.status === 404 || r.status === 410))
    return res.status(502).json({ error: "calendar_refused", sentence: "Your calendar did not accept the cancellation. Nothing changed." });
  const who = actor(req);
  const [me] = await query(`SELECT name FROM users WHERE id=?`, [req.user.userId]);
  await require("../donors/meetingEffects").revertMeeting(c.id, { actorId: who.id, actorName: me?.name || who.name });
  await run(`DELETE FROM calendar_events WHERE id=? AND org_id=?`, [c.id, req.user.orgId]);
  res.json({ ok: true, sentence: "Cancelled on your calendar. The prep and follow-up are closed and the next step is back to what it was." });
}));

// FIX-33 Part 3b · ADD TO A DONOR'S RECORD. One click from Steward's
// Calendar, Home's today list or the event itself: the person she picks is
// linked, the candidates are cleared, and the booking takes effect.
app.post("/calendar/events/:id/people", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const c = await ownMeeting(req, res); if (!c) return;
  const donorId = String(req.body?.donorId || "");
  const [d] = await query(`SELECT id, name FROM donors WHERE id=? AND org_id=? AND deleted_at IS NULL AND erased_at IS NULL`, [donorId, req.user.orgId]);
  if (!d) return res.status(404).json({ error: "Donor not found" });
  const ids = [...new Set([...(c.person_ids || []), d.id])];
  await run(`UPDATE calendar_events SET person_ids=?, candidate_ids='{}', matched_by='person', updated_at=NOW() WHERE id=? AND org_id=?`,
    [ids, c.id, req.user.orgId]);
  const who = actor(req);
  const [me] = await query(`SELECT name FROM users WHERE id=?`, [req.user.userId]);
  await require("../donors/meetingEffects").applyMeeting(c.id, { actorId: who.id, actorName: me?.name || who.name });
  res.json({ ok: true, personIds: ids, sentence: `On ${d.name}'s record now, ready for notes.` });
}));

// ── CAL-1 · ONE CALENDAR FOR EVERYTHING ─────────────────────────────────────
// GET /calendar/items?from&to&scope=mine|everyone&staff=<user>&types=a,b
// Meetings, next steps and tasks, shifts, events, journey steps, sends,
// pledge instalments and (when asked) birthdays, in the org's own time.
// Read only; a move goes through the item's own route (shared/calendarMoves.js).
const CAL = require("../tasks/calendar");
app.get("/calendar/items", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const D = /^\d{4}-\d{2}-\d{2}$/;
  const from = String(req.query.from || ""), to = String(req.query.to || "");
  if (!D.test(from) || !D.test(to) || to < from) return res.status(400).json({ error: "bad_range", sentence: "Choose a start and an end date." });
  if (orgTime.daysBetween(from, to) > 62) return res.status(400).json({ error: "too_long", sentence: "The calendar shows at most two months at a time." });
  const tzRow = await orgTz(orgId);
  const tz = tzRow.timezone || orgTime.DEFAULT_TZ;
  const isAdmin = req.user.role === "admin";
  const staff = isAdmin && req.query.staff ? String(req.query.staff) : null;
  const types = req.query.types ? String(req.query.types).split(",") : CAL.DEFAULT_ON;
  const items = await CAL.calendarItems(orgId, { from, to, tz, userId: req.user.userId, scope: req.query.scope === "mine" ? "mine" : "everyone", staff, isAdmin, types });
  const staffList = isAdmin ? await query(`SELECT id, name FROM users WHERE org_id = ? AND deactivated_at IS NULL ORDER BY name`, [orgId]).catch(() => []) : [];
  // FIX-31: open tasks with no day yet, so the calendar can offer "Give it a day".
  const owner = staff || (req.query.scope === "mine" ? req.user.userId : null);
  const { MINE } = require("../../shared/numbers/taskDue"), whose = staff ? MINE(false) : MINE(isAdmin);   // FIX-86: Tasks' own rule
  const undated = types.includes("step") ? await query(
    `SELECT t.id, t.title, t.assigned_to_name, d.id AS donor_id, d.name AS donor_name FROM tasks t
       LEFT JOIN donors d ON d.id = t.donor_id AND d.org_id = t.org_id
      WHERE t.org_id = ? AND COALESCE(t.done::text, '0') NOT IN ('1', 'true') AND t.voided_at IS NULL AND COALESCE(t.is_sample, false) = false
        AND COALESCE(t.due, '') = '' AND (t.donor_id IS NULL OR (d.deleted_at IS NULL AND d.erased_at IS NULL)) AND (?::text IS NULL OR ${whose})
      ORDER BY t.created_at DESC LIMIT 25`, [orgId, owner, owner]) : [];
  res.json({ items, undated: undated.map(r => ({ taskId: r.id, title: r.title, ownerName: r.assigned_to_name || "", donorId: r.donor_id || null, donorName: r.donor_name || null })), today: orgToday(tzRow), timezone: tz, timezoneConfirmed: !!tzRow.timezone_confirmed_at, types: CAL.TYPES, defaultOn: CAL.DEFAULT_ON, staff: staffList });
}));

// FIX-28 · HER STEWARD DATES ON HER OWN CALENDAR. Off until she turns it on.
// GET says whether she can and whether it is on; PUT turns it on or off and
// runs once straight away; POST /run brings her calendar up to date now.
app.get("/calendar/push-dates", requireAuth, wrap(async (req, res) => {
  const [conn] = await query(
    `SELECT provider, push_dates FROM mailbox_connections WHERE user_id=? AND org_id=? AND status='active' AND calendar_granted=true
        AND credentials_sealed IS NOT NULL ORDER BY provider LIMIT 1`, [req.user.userId, req.user.orgId]);
  res.json({ connected: !!conn, provider: conn ? conn.provider : null, enabled: !!(conn && conn.push_dates), demo: await SM.keptInSteward(query, req.user.orgId) });   // FLOWS-10: Add meeting says where it goes
}));
app.put("/calendar/push-dates", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  if (await DOORS.refuseAsleep({ query }, req, res, "calendar")) return;
  const [conn] = await query(
    `SELECT id, provider, push_dates FROM mailbox_connections WHERE user_id=? AND org_id=? AND status='active' AND calendar_granted=true
        AND credentials_sealed IS NOT NULL ORDER BY provider LIMIT 1`, [req.user.userId, req.user.orgId]);
  if (!conn) return res.status(409).json({ error: "no_calendar", sentence: "Connect your calendar first. Settings, Connections, Email and calendar." });
  const enabled = req.body?.enabled === true;
  await run(`UPDATE mailbox_connections SET push_dates=? WHERE id=?`, [enabled, conn.id]);
  const r = await pushStewardDates(req.user.userId, req.user.orgId, conn.provider).catch(() => ({ pushed: 0 }));
  // FIX-195: archived while they were going on, so it stopped partway. She is told no, so the switch goes back too, and the
  // first five-minute job after Restore puts right whatever had already changed.
  if (await DOORS.asleep({ query }, req.user.orgId)) await run(`UPDATE mailbox_connections SET push_dates=? WHERE id=?`, [conn.push_dates === true, conn.id]);
  if (await DOORS.refuseAsleep({ query }, req, res, "calendar")) return;
  const where = conn.provider === "microsoft" ? "Outlook" : "Google";
  res.json({ ok: true, enabled, pushed: r.pushed, sentence: enabled
    ? `Your grant deadlines, next steps and journey steps for the next 60 days are on your ${where} calendar.`
    : `Steward took its dates off your ${where} calendar.` });
}));
app.post("/calendar/push-dates/run", requireAuth, wrap(async (req, res) => {
  if (await DOORS.asleep({ query }, req.user.orgId)) return res.json({ ok: true, pushed: 0 });   // FIX-195: no person pressed it
  const [conn] = await query(
    `SELECT provider FROM mailbox_connections WHERE user_id=? AND org_id=? AND status='active' AND calendar_granted=true AND push_dates=true
      ORDER BY provider LIMIT 1`, [req.user.userId, req.user.orgId]);
  if (!conn) return res.json({ ok: true, pushed: 0 });
  const r = await pushStewardDates(req.user.userId, req.user.orgId, conn.provider).catch(() => ({ pushed: 0 }));
  res.json({ ok: true, pushed: r.pushed });
}));

// An event's day and times, on their own: what a drag on the calendar
// changes. These three and nothing else, checked together. (PUT /events/:id
// writes only the fields it names too, since FIX-168.)
app.patch("/events/:id/schedule", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [e] = await query(`SELECT id, date::text AS date, start_time, end_time FROM events WHERE id = ? AND org_id = ?`, [req.params.id, orgId]);
  if (!e) return res.status(404).json({ error: "Not found" });
  const b = req.body || {};
  if (SAW.moved(b.was, { date: String(e.date).slice(0, 10), ...SAW.eventTimes(e) })) return res.status(409).json(SAW.changed("event"));   // FIX-315
  const T = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.date || ""))) return res.status(400).json({ error: "bad_date", sentence: "An event needs a date." });
  const st = b.startTime === undefined ? e.start_time : (b.startTime || null), en = b.endTime === undefined ? e.end_time : (b.endTime || null);
  if ((st && !T.test(st)) || (en && !T.test(en)) || (st && en && en <= st)) return res.status(400).json({ error: "bad_time", sentence: "An event ends after it starts, on the same day." });
  req.audit = { ...(req.audit || {}), before: { date: String(e.date).slice(0, 10), startTime: e.start_time, endTime: e.end_time }, after: { date: b.date, startTime: st, endTime: en } };
  const saved = await query(`UPDATE events SET date = ?, start_time = ?, end_time = ? WHERE id = ? AND org_id = ?
      AND (NOT ?::boolean OR (date::text IS NOT DISTINCT FROM ? AND start_time IS NOT DISTINCT FROM ? AND end_time IS NOT DISTINCT FROM ?)) RETURNING id`,
    [b.date, st, en, e.id, orgId, !!b.was, e.date, e.start_time, e.end_time]);
  if (!saved.length) return res.status(409).json(SAW.changed("event"));
  res.json({ ok: true, date: b.date, startTime: st, endTime: en });
}));

// THE FIRST SYNC, AND WHAT IS WORTH A LOOK. Three numbers from the sources
// the drawer opens, and three kinds of prompt, each from rows that exist.
app.get("/calendar/first-sync", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId, me = req.user.userId;
  const { today } = await meetingTz(orgId);
  const since = orgTime.addDays(today, -730);
  const CL = await calendarMod();
  const winFrom = orgTime.addDays(today, -CL.WINDOW_PAST_DAYS), winTo = orgTime.addDays(today, CL.WINDOW_AHEAD_DAYS);
  const fv = (key, params) => figureSources.figureValue(orgId, { key, params }, {});
  const [emails, meetings, people] = await Promise.all([
    fv("mailbox-emails", { staff: me, since }), fv("meetings", { from: winFrom, to: winTo, staff: me }), fv("mailbox-people", { staff: me, since }),
  ]);
  const look = [];
  const [soon] = await query(
    `SELECT c.id, c.starts_at, c.person_ids FROM calendar_events c WHERE c.org_id=? AND c.owner_user_id=?
        AND c.starts_at > NOW() AND c.starts_at <= NOW() + INTERVAL '2 days' ORDER BY c.starts_at LIMIT 1`, [orgId, me]);
  if (soon) {
    const [p] = await query(`SELECT id, name FROM donors WHERE org_id=? AND id=?`, [orgId, soon.person_ids[0]]);
    if (p) look.push({ kind: "meeting", donorId: p.id, name: p.name, startsAt: soon.starts_at, action: "Open the brief" });
  }
  const [waiting] = await query(
    `SELECT i.donor_id, d.name, MAX(i.date) AS last_in, COUNT(*)::int AS n FROM interactions i JOIN donors d ON d.erased_at IS NULL AND d.id=i.donor_id AND d.org_id=i.org_id
      WHERE i.org_id=? AND i.type='email' AND i.metadata->>'direction'='inbound' AND i.metadata->>'logged_by'=? AND d.deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM interactions o WHERE o.org_id=i.org_id AND o.donor_id=i.donor_id AND o.type='email'
                          AND o.metadata->>'direction'='outbound' AND o.date >= i.date)
      GROUP BY i.donor_id, d.name HAVING MAX(i.date) <= ? ORDER BY MAX(i.date) LIMIT 1`, [orgId, me, orgTime.addDays(today, -7)]);
  if (waiting) look.push({ kind: "unanswered", donorId: waiting.donor_id, name: waiting.name, count: waiting.n,
    days: orgTime.daysBetween(String(waiting.last_in).slice(0, 10), today), action: "Open thread" });
  const [top] = (await figureSources.figure(orgId, { key: "no-recent-meeting", params: { since: orgTime.addDays(today, -365), owner: me } }, {}, { pageSize: 1 })).rows || [];
  if (top && Number(top.amount) > 0) look.push({ kind: "no_meeting", donorId: top.donorId || top.donor_id || top.id, name: top.name, given: Number(top.amount), lastMet: top.date || null, action: "Book a visit" });
  res.json({
    emails: { value: emails.value || 0, source: { key: "mailbox-emails", params: { staff: me, since } } },
    meetings: { value: meetings.value || 0, source: { key: "meetings", params: { from: winFrom, to: winTo, staff: me } } },
    people: { value: people.value || 0, source: { key: "mailbox-people", params: { staff: me, since } } },
    worthALook: look, since, today,
  });
}));

// MOVES MANAGEMENT · MEETINGS PER STAFF MEMBER PER MONTH. Every cell is the
// ONE `meetings` source with that person and that month, so a cell opens
// exactly the rows it counts and the row total is the same source over the
// whole year.
app.get("/meetings/by-staff", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const { today } = await meetingTz(orgId);
  const months = [];
  for (let i = 11; i >= 0; i--) {
    const dt = new Date(today.slice(0, 8) + "01T12:00:00Z"); dt.setUTCMonth(dt.getUTCMonth() - i);
    const from = dt.toISOString().slice(0, 10);
    const end = new Date(dt); end.setUTCMonth(end.getUTCMonth() + 1); end.setUTCDate(0);
    months.push({ month: from.slice(0, 7), from, to: end.toISOString().slice(0, 10) });
  }
  const users = await query(`SELECT id, name, email FROM users WHERE org_id=? ORDER BY name`, [orgId]);
  const staff = [];
  for (const u of users) {
    const cells = await Promise.all(months.map(async m => {
      const params = { from: m.from, to: m.to, staff: u.id };
      const f = await figureSources.figureValue(orgId, { key: "meetings", params }, {});
      return { month: m.month, value: f.value || 0, source: { key: "meetings", params } };
    }));
    const totalParams = { from: months[0].from, to: months[11].to, staff: u.id };
    const total = await figureSources.figureValue(orgId, { key: "meetings", params: totalParams }, {});
    staff.push({ id: u.id, name: u.name || u.email, cells, total: { value: total.value || 0, source: { key: "meetings", params: totalParams } } });
  }
  res.json({ months, staff: staff.sort((a, b) => b.total.value - a.total.value),
    sentence: "Meetings with someone on file, by the staff member who held them, month by month: meetings on that person's connected calendar, and meetings they logged by hand. A calendar meeting that was logged afterwards counts once." });
}));
}

module.exports = {
  routers, mount,
  composeTodayMeetings: (...args) => {
    if (!sharedComposeTodayMeetings) throw new Error("composeTodayMeetings called before routes/finance mount()");
    return sharedComposeTodayMeetings(...args);
  },
  meetingBrief: (...args) => {
    if (!sharedMeetingBrief) throw new Error("meetingBrief called before routes/finance mount()");
    return sharedMeetingBrief(...args);
  },
};
