// calendar.js · CAL-1. ONE CALENDAR FOR EVERYTHING WITH A DATE.
//
// Meetings live on the profile and Home, shifts in Volunteers, events in
// Events, next steps on the Thread. This reads them all for one date range,
// in the organisation's own timezone, as one list of typed items. It never
// writes: every move and every edit goes through the item's own route, so
// each keeps its one audit write and its Undo.
//
// An item: { id, type, title, start, end, allDay, ownerId, ownerName,
//   donorId, donorName, detail, editable: { move, resize }, ref, conflict }
//   start/end are org-local civil: "YYYY-MM-DD" (all day) or "YYYY-MM-DDTHH:MM".
//   ref carries the ids the item's own routes need.
//
// Org-scoped on every query; deleted people and cancelled or dismissed items
// are left out.
//
// FIX-28: THE ONE RULE. Every dated thing in Steward is on this calendar:
// meetings, next steps and tasks, grant deadlines, shifts, events, journey
// steps, campaign sends and pledge instalments, memberships ending, auctions
// closing, campaigns and giving pages ending (WIRE-1), monthly gifts expected
// (THREAD-3) (birthdays when asked). A new
// kind of dated row joins TYPES here, or it is not on the calendar.
const { query } = require("../../db");

const TYPES = ["meeting", "step", "deadline", "shift", "event", "journey", "send", "pledge", "membership", "auction", "campaign", "recurring", "birthday"];
const DEFAULT_ON = ["meeting", "step", "deadline", "shift", "event", "journey", "send", "pledge", "membership", "auction", "campaign", "recurring"];   // birthdays off by default

const pad = n => String(n).padStart(2, "0");
// The labels shared/grantMilestones.js gives each kind (an ES module, so the
// words are repeated here rather than imported into this CommonJS read).
const DEADLINE_LABEL = { loi_due: "LOI due", proposal_due: "Proposal due", decision: "Decision expected", report_due: "Report due", renewal_opens: "Renewal window opens" };
const addMin = (hhmm, m) => { const [h, mm] = String(hhmm).split(":").map(Number); const t = Math.min(23 * 60 + 59, h * 60 + mm + m); return `${pad(Math.floor(t / 60))}:${pad(t % 60)}`; };
const hm = v => (v ? String(v).slice(0, 5) : null);

async function calendarItems(orgId, { from, to, tz, userId, scope = "everyone", staff = null, isAdmin = false, types = DEFAULT_ON }) {
  const want = new Set(types.filter(t => TYPES.includes(t)));
  const owner = staff || (scope === "mine" ? userId : null);
  const out = [];
  const jobs = [];
  // FIX-86 item 6: whose tasks, and which are live, by the one rule Home and Tasks count with (shared/numbers/taskDue.js).
  // A declined card's task stood here for a person deleted since, and an admin's unowned tasks stood in Tasks and not here.
  const TD = require("../../shared/numbers/taskDue"), whose = staff ? TD.MINE(false) : TD.MINE(isAdmin);

  if (want.has("meeting")) {
    jobs.push(query(
      `SELECT ce.id, ce.title, ce.provider, ce.booked_in_steward, ce.owner_user_id, u.name AS owner_name, ce.location, ce.person_ids,
              (SELECT COALESCE(json_agg(json_build_object('id', cd.id, 'name', cd.name)), '[]'::json) FROM donors cd
                WHERE cd.org_id = ce.org_id AND cd.id = ANY(ce.candidate_ids) AND cd.deleted_at IS NULL AND cd.erased_at IS NULL) AS candidates,
              to_char(ce.starts_at AT TIME ZONE ?, 'YYYY-MM-DD"T"HH24:MI') AS s, to_char(ce.ends_at AT TIME ZONE ?, 'YYYY-MM-DD"T"HH24:MI') AS e,
              to_char(ce.starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS si, to_char(ce.ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS ei,
              d.id AS donor_id, d.name AS donor_name, d.last_gift_date, d.last_gift_amount, ce.interaction_id, ce.logged_at
         FROM calendar_events ce
         LEFT JOIN users u ON u.id = ce.owner_user_id AND u.org_id = ce.org_id
         LEFT JOIN donors d ON d.org_id = ce.org_id AND d.id = ce.person_ids[1] AND d.deleted_at IS NULL AND d.erased_at IS NULL
        WHERE ce.org_id = ? AND ce.dismissed_at IS NULL AND ${require("../../shared/numbers/giftPerson").MEETING_STANDS("ce")}
          AND (ce.starts_at AT TIME ZONE ?)::date <= ?::date AND (ce.ends_at AT TIME ZONE ?)::date >= ?::date
          AND (?::text IS NULL OR ce.owner_user_id = ?)`,
      [tz, tz, orgId, tz, to, tz, from, owner, owner]).then(rows => rows.forEach(r => out.push({
        id: `meeting:${r.id}`, type: "meeting", title: r.title || (r.donor_name ? `Meeting with ${r.donor_name}` : "Meeting"),
        start: r.s, end: r.e, allDay: false, ownerId: r.owner_user_id, ownerName: r.owner_name || "",
        donorId: r.donor_id || null, donorName: r.donor_name || null,
        lastGift: r.donor_id && r.last_gift_date ? { date: String(r.last_gift_date).slice(0, 10), amount: Number(r.last_gift_amount) || 0 } : null,
        detail: [r.location, r.provider && r.provider !== "steward" ? `on your ${r.provider === "microsoft" ? "Outlook" : "Google"} calendar` : null].filter(Boolean).join(" · "),
        // FIX-33 Part 3b: an event Steward is not sure about asks who it is with.
        unsure: !r.donor_id, candidates: Array.isArray(r.candidates) ? r.candidates : [],
        // CHECK-2: a meeting that has been written up carries its conversation, so the day shows it once.
        ...(r.logged_at ? { happened: true } : {}),
        editable: { move: true, resize: true }, ref: { calendarEventId: r.id, startsAt: r.si, endsAt: r.ei, provider: r.provider || null, synced: !!(r.provider && r.provider !== "steward" && !r.booked_in_steward),
          ...(r.interaction_id ? { interactionId: r.interaction_id } : {}) },
      }))));
    // A meeting logged on the timeline (a conversation that happened) shows on its day.
    jobs.push(query(
      `SELECT i.id, i.date, i.note, i.created_by, i.metadata->>'calendar_event_id' AS calendar_event_id, d.id AS donor_id, d.name AS donor_name
         FROM interactions i JOIN donors d ON d.id = i.donor_id AND d.org_id = i.org_id AND d.deleted_at IS NULL AND d.erased_at IS NULL
        WHERE i.org_id = ? AND i.type = 'meeting' AND LEFT(i.date, 10) >= ? AND LEFT(i.date, 10) <= ?
          AND (?::text IS NULL OR i.created_by = ?)`,
      [orgId, from, to, owner, owner]).then(rows => rows.forEach(r => out.push({
        id: `logged:${r.id}`, type: "meeting", title: `Met ${r.donor_name}`, start: String(r.date).slice(0, 10), end: String(r.date).slice(0, 10), allDay: true,
        ownerId: r.created_by, donorId: r.donor_id, donorName: r.donor_name, detail: String(r.note || "").slice(0, 140), logged: true,
        editable: { move: false, resize: false }, ref: { interactionId: r.id, ...(r.calendar_event_id ? { calendarEventId: r.calendar_event_id } : {}) },
      }))));
  }
  if (want.has("step")) {
    jobs.push(query(
      `SELECT t.id, t.next_step_label, t.next_step_type, t.due_date, t.due_time, t.calendar_event_id, t.owner_id, t.owner_name, d.id AS donor_id, d.name AS donor_name,
              (SELECT k.id FROM tasks k WHERE k.thread_id = t.id AND k.org_id = t.org_id) AS task_id
         FROM threads t JOIN donors d ON d.id = t.donor_id AND d.org_id = t.org_id AND d.deleted_at IS NULL AND d.erased_at IS NULL
        WHERE t.org_id = ? AND t.closed_at IS NULL AND t.due_date IS NOT NULL AND LEFT(t.due_date::text, 10) >= ? AND LEFT(t.due_date::text, 10) <= ?
          AND (t.snoozed_until IS NULL OR t.snoozed_until::date <= t.due_date::date)
          AND (?::text IS NULL OR t.owner_id = ?)`,
      [orgId, from, to, owner, owner]).then(rows => rows.forEach(r => {
        const day = String(r.due_date).slice(0, 10), time = hm(r.due_time);
        out.push({ id: `step:${r.id}`, type: "step", title: `${r.next_step_label || "Next step"}: ${r.donor_name}`,
          start: time ? `${day}T${time}` : day, end: time ? `${day}T${addMin(time, 30)}` : day, allDay: !time,
          ownerId: r.owner_id, ownerName: r.owner_name || "", donorId: r.donor_id, donorName: r.donor_name, detail: r.next_step_label || "",
          // FIX-33: a meeting step moves by moving the meeting, never on its own.
          stepType: r.next_step_type || null,
          editable: { move: r.next_step_type !== "meeting", resize: false }, ref: { threadId: r.id, taskId: r.task_id || null, calendarEventId: r.calendar_event_id || null } });
      })));
    jobs.push(query(
      `SELECT t.id, t.title, t.due, t.assigned_to, t.assigned_to_name, d.id AS donor_id, d.name AS donor_name
         FROM tasks t LEFT JOIN donors d ON d.id = t.donor_id AND d.org_id = t.org_id
        WHERE t.org_id = ? AND ${require("./openTaskRule").OPEN("t")} AND ${require("./openTaskRule").ONE_THANKS("t")}   -- FLOWS-5: the Tasks tab's rule
          -- FIX-31: a next step's or a deadline's own task is drawn once, as that step or deadline.
          AND COALESCE(t.link_kind, '') NOT IN ('next_step', 'deadline')
          AND t.due IS NOT NULL AND LEFT(t.due::text, 10) >= ? AND LEFT(t.due::text, 10) <= ?
          AND (t.donor_id IS NULL OR d.erased_at IS NULL) AND ${TD.LIVE_SQL} AND (?::text IS NULL OR ${whose})`,
      [orgId, from, to, owner, owner]).then(rows => rows.forEach(r => {
        const day = String(r.due).slice(0, 10);
        out.push({ id: `task:${r.id}`, type: "step", title: r.title, start: day, end: day, allDay: true, ownerId: r.assigned_to, ownerName: r.assigned_to_name || "",
          donorId: r.donor_id || null, donorName: r.donor_name || null, detail: "A task", editable: { move: true, resize: false }, ref: { taskId: r.id } });
      })));
  }
  if (want.has("deadline")) {
    // Grant deadlines, open and done (FIX-31), owned by the grant's officer. Moved here
    // through the deadline's own route, which moves its follow-up with it.
    jobs.push(query(
      `SELECT m.id, m.kind, m.label, m.due_date, m.grant_id, m.thread_id, m.state, m.completed_by_name, g.program, g.officer_id, u.name AS officer_name,
              ${require("../../shared/numbers/giftPerson").PERSON_NAME("d", "COALESCE(d.name, g.funder)", "grant")} AS funder_name, ${require("../../shared/numbers/giftPerson").PERSON_ID("d")} AS donor_id
         FROM grant_milestones m JOIN grants g ON g.id = m.grant_id AND g.org_id = m.org_id
         LEFT JOIN donors d ON d.id = g.funder_donor_id AND d.org_id = g.org_id AND d.deleted_at IS NULL
         LEFT JOIN users u ON u.id = g.officer_id AND u.org_id = g.org_id
        WHERE m.org_id = ? AND m.state <> 'skipped' AND g.is_sample IS NOT TRUE
          AND ${require("../grants/applicationOpen").APPLICATION_DEADLINE_SHOWS("m", "g")}
          AND LEFT(m.due_date, 10) >= ? AND LEFT(m.due_date, 10) <= ?
          AND (?::text IS NULL OR g.officer_id = ?)`,
      [orgId, from, to, owner, owner]).then(rows => rows.forEach(r => {
        const day = String(r.due_date).slice(0, 10);
        const name = DEADLINE_LABEL[r.kind] && !(r.kind === "custom" && r.label) ? DEADLINE_LABEL[r.kind] : (r.label || "Deadline");
        out.push({ id: `deadline:${r.id}`, type: "deadline", title: `${name}: ${r.funder_name || "a grant"}`, start: day, end: day, allDay: true,
          ownerId: r.officer_id || null, ownerName: r.officer_name || "", donorId: r.donor_id || null, donorName: r.funder_name || null,
          detail: [r.program ? `Grant: ${r.program}` : "A grant deadline", r.state === "done" ? `Done${r.completed_by_name ? ` by ${r.completed_by_name}` : ""}` : null].filter(Boolean).join(" · "),
          // FIX-31: a done deadline stays on its day, struck through, so the history shows.
          done: r.state === "done", editable: { move: r.state !== "done", resize: false }, ref: { milestoneId: r.id, grantId: r.grant_id },
          ...(r.thread_id && r.state !== "done" ? { opensThread: r.thread_id } : {}) });
      })));
    // WIRE-1: a grant report with its own due date and no deadline behind it
    // (a report with a milestone is already on the calendar as that milestone).
    jobs.push(query(
      `SELECT r.id, r.title, r.due_date, r.grant_id, g.program, g.officer_id, u.name AS officer_name,
              ${require("../../shared/numbers/giftPerson").PERSON_NAME("d", "COALESCE(d.name, g.funder)", "grant")} AS funder_name, ${require("../../shared/numbers/giftPerson").PERSON_ID("d")} AS donor_id
         FROM grant_reports r JOIN grants g ON g.id = r.grant_id AND g.org_id = r.org_id
         LEFT JOIN donors d ON d.id = g.funder_donor_id AND d.org_id = g.org_id AND d.deleted_at IS NULL
         LEFT JOIN users u ON u.id = g.officer_id AND u.org_id = g.org_id
        WHERE r.org_id = ? AND r.milestone_id IS NULL AND r.submitted_on IS NULL AND COALESCE(r.status, '') <> 'submitted'
          AND g.is_sample IS NOT TRUE AND r.due_date IS NOT NULL
          AND LEFT(r.due_date, 10) >= ? AND LEFT(r.due_date, 10) <= ?
          AND (?::text IS NULL OR g.officer_id = ?)`,
      [orgId, from, to, owner, owner]).then(rows => rows.forEach(r => {
        const day = String(r.due_date).slice(0, 10);
        out.push({ id: `report:${r.id}`, type: "deadline", title: `Report due: ${r.funder_name || r.title || "a grant"}`, start: day, end: day, allDay: true,
          ownerId: r.officer_id || null, ownerName: r.officer_name || "", donorId: r.donor_id || null, donorName: r.funder_name || null,
          detail: r.title || (r.program ? `Grant: ${r.program}` : "A grant report"), editable: { move: false, resize: false }, ref: { reportId: r.id, grantId: r.grant_id } });
      })));
  }
  if (want.has("shift")) {
    // FEEL-1: a shift's people are counted once, by the Volunteers schedule's
    // own footer (people with a place, role by role), so the Calendar and the
    // schedule never say two numbers for one shift.
    jobs.push(require("../../routes/volunteerScheduling").scheduleRows(orgId, { from, to }).then(({ shifts }) => shifts.forEach(r => {
        const needed = r.footer.needed || null, filled = r.footer.scheduled;
        const short = needed ? r.footer.short : 0;
        // FLOWS-5 (W-1110-Volunteers-08X): a draft is never shown as an ordinary upcoming shift.
        out.push({ id: `shift:${r.id}`, type: "shift", title: `${r.published === false ? "Draft: " : ""}${r.name || "Shift"}`, start: `${r.date}T${hm(r.startTime) || "09:00"}`, end: `${r.date}T${hm(r.endTime) || "12:00"}`,
          allDay: false, draft: r.published === false, detail: `${r.published === false ? "Draft, volunteers cannot see it · " : ""}${needed ? `${filled} of ${needed} filled` : `${filled} signed up`}`, filled, needed,
          short, editable: { move: true, resize: true }, ref: { slotId: r.id }, ...shiftMarks(short, r.conflicts) });
      })));
  }
  if (want.has("event")) {
    jobs.push(query(
      `SELECT e.id, e.name, e.date::text AS date, e.start_time, e.end_time, e.location FROM events e
        WHERE e.org_id = ? AND e.date IS NOT NULL AND LEFT(e.date::text, 10) >= ? AND LEFT(e.date::text, 10) <= ?
          AND e.archived_at IS NULL   -- FLOWS-4 (W-1109-Volunteers-06X): an archived event leaves the Calendar; it stays in history`,
      [orgId, from, to]).then(rows => rows.forEach(r => {
        const day = String(r.date).slice(0, 10), st = hm(r.start_time), en = hm(r.end_time);
        out.push({ id: `event:${r.id}`, type: "event", title: r.name, start: st ? `${day}T${st}` : day, end: st ? `${day}T${en || addMin(st, 120)}` : day,
          allDay: !st, detail: r.location || "", editable: { move: true, resize: !!st }, ref: { eventId: r.id } });
      })));
  }
  if (want.has("journey")) {
    jobs.push(query(
      `SELECT st.id, st.label, st.due_date::text AS due, st.owner_id, st.owner_name, st.thread_id, d.id AS donor_id, d.name AS donor_name
         FROM cultivation_plan_steps st JOIN cultivation_plans p ON p.id = st.plan_id AND p.org_id = st.org_id
         JOIN donors d ON d.id = p.donor_id AND d.org_id = p.org_id AND d.deleted_at IS NULL AND d.erased_at IS NULL
        WHERE st.org_id = ? AND st.closed_at IS NULL AND COALESCE(st.status, 'open') NOT IN ('done','skipped')
          AND st.due_date IS NOT NULL AND LEFT(st.due_date::text, 10) >= ? AND LEFT(st.due_date::text, 10) <= ?
          AND (?::text IS NULL OR st.owner_id = ? OR p.owner_id = ?)`,
      [orgId, from, to, owner, owner, owner]).then(rows => rows.forEach(r => {
        const day = String(r.due).slice(0, 10);
        out.push({ id: `journey:${r.id}`, type: "journey", title: `${r.label}: ${r.donor_name}`, start: day, end: day, allDay: true,
          ownerId: r.owner_id, ownerName: r.owner_name || "", donorId: r.donor_id, donorName: r.donor_name, detail: "A journey step", editable: { move: false, resize: false }, ref: { stepId: r.id },
          ...(r.thread_id ? { opensThread: r.thread_id } : {}) });
      })).catch(() => {}));
  }
  if (want.has("send")) {
    jobs.push(query(
      `SELECT c.id, c.name, c.subject, to_char(COALESCE(c.sent_at, c.scheduled_at) AT TIME ZONE ?, 'YYYY-MM-DD"T"HH24:MI') AS at, c.sent_at IS NOT NULL AS sent
         FROM campaigns c WHERE c.org_id = ? AND COALESCE(c.sent_at, c.scheduled_at) IS NOT NULL
          AND (COALESCE(c.sent_at, c.scheduled_at) AT TIME ZONE ?)::date BETWEEN ?::date AND ?::date`,
      [tz, orgId, tz, from, to]).then(rows => rows.forEach(r => out.push({
        id: `send:${r.id}`, type: "send", title: `${r.sent ? "Sent" : "Sends"}: ${r.name || r.subject || "a campaign"}`, start: r.at, end: `${r.at.slice(0, 11)}${addMin(r.at.slice(11), 30)}`,
        allDay: false, detail: r.subject || "", editable: { move: false, resize: false }, ref: { campaignId: r.id },
      }))));
  }
  if (want.has("pledge")) {
    // PLEDGES-3 (W-1107-Finance-20): an installment shows while something is
    // left on it once the payments are applied oldest due first
    // (shared/numbers/pledges.js), at what is left, never by a stale paid flag
    // or at its face amount; its line says the pledge's five values.
    const P = require("../../shared/numbers/pledges");
    jobs.push(query(
      `SELECT oi.id, oi.due, oi.left_amount AS amount, ${require("../../shared/numbers/giftPerson").PERSON_ID("d")} AS donor_id, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name,
              ${P.SUMMARY_WORDS_SQL("p.amount", "COALESCE(pp.paid, 0)")} AS words
         FROM (${P.OPEN_INSTALLMENTS_SQL}) oi
         JOIN pledges p ON p.id = oi.pledge_id AND p.org_id = ?
         JOIN donors d ON d.id = p.donor_id AND d.org_id = p.org_id AND d.deleted_at IS NULL
         LEFT JOIN ${P.PAID_BY_PLEDGE} pp ON pp.pledge_id = p.id
         ${P.NEXT_INSTALLMENT("p")}
        WHERE oi.due >= ? AND oi.due <= ?
       UNION ALL
       SELECT p.id, LEFT(p.due_date::text, 10), ROUND(GREATEST(p.amount - COALESCE(pp.paid, 0), 0)::numeric, 2), ${require("../../shared/numbers/giftPerson").PERSON_ID("d")}, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")},
              ${P.SUMMARY_WORDS_SQL("p.amount", "COALESCE(pp.paid, 0)").replace(/nx\.next_left/g, "NULL::numeric").replace(/nx\.next_due/g, "NULL::text")}
         FROM pledges p JOIN donors d ON d.id = p.donor_id AND d.org_id = p.org_id AND d.deleted_at IS NULL
         LEFT JOIN ${P.PAID_BY_PLEDGE} pp ON pp.pledge_id = p.id
        WHERE p.org_id = ? AND p.status = 'open' AND p.due_date IS NOT NULL AND LEFT(p.due_date::text, 10) >= ? AND LEFT(p.due_date::text, 10) <= ?
          AND p.amount > COALESCE(pp.paid, 0)
          AND NOT EXISTS (SELECT 1 FROM pledge_installments x WHERE x.org_id = p.org_id AND x.pledge_id = p.id)`,
      [orgId, orgId, orgId, from, to, orgId, orgId, from, to]).then(rows => rows.forEach(r => {
        const day = String(r.due).slice(0, 10);
        out.push({ id: `pledge:${r.id}`, type: "pledge", title: `Pledge due: ${r.donor_name}`, start: day, end: day, allDay: true,
          donorId: r.donor_id, donorName: r.donor_name, amount: Number(r.amount) || 0,
          detail: `$${Number(r.amount || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })} due · ${r.words}`,
          editable: { move: false, resize: false }, ref: { pledgeId: r.id } });
      })));
  }
  // WIRE-1: memberships ending. Active and grace rows only; a lapsed or
  // cancelled membership has already ended. Read only: the end date is set
  // by the level and the renewal, on the membership itself.
  if (want.has("membership")) {
    jobs.push(query(
      `SELECT m.id, m.expires_on, m.status, l.name AS level_name, d.id AS donor_id, d.name AS donor_name
         FROM memberships m JOIN donors d ON d.id = m.donor_id AND d.org_id = m.org_id AND d.deleted_at IS NULL AND d.erased_at IS NULL
         LEFT JOIN membership_levels l ON l.id = m.level_id AND l.org_id = m.org_id
        WHERE m.org_id = ? AND m.status IN ('active','grace') AND m.expires_on IS NOT NULL
          AND LEFT(m.expires_on, 10) >= ? AND LEFT(m.expires_on, 10) <= ?`,
      [orgId, from, to]).then(rows => rows.forEach(r => {
        const day = String(r.expires_on).slice(0, 10);
        out.push({ id: `membership:${r.id}`, type: "membership", title: `Membership ends: ${r.donor_name}`, start: day, end: day, allDay: true,
          donorId: r.donor_id, donorName: r.donor_name, detail: [r.level_name, r.status === "grace" ? "in its grace period" : null].filter(Boolean).join(" · "),
          editable: { move: false, resize: false }, ref: { membershipId: r.id } });
      })));
  }
  // WIRE-1: an auction closing, at its own time in the org's timezone.
  if (want.has("auction")) {
    jobs.push(query(
      `SELECT a.id, a.title, to_char(a.closes_at AT TIME ZONE ?, 'YYYY-MM-DD"T"HH24:MI') AS at
         FROM auctions a WHERE a.org_id = ? AND a.status = 'active'
          AND (a.closes_at AT TIME ZONE ?)::date BETWEEN ?::date AND ?::date`,
      [tz, orgId, tz, from, to]).then(rows => rows.forEach(r => out.push({
        id: `auction:${r.id}`, type: "auction", title: `Auction closes: ${r.title}`, start: r.at, end: `${r.at.slice(0, 11)}${addMin(r.at.slice(11), 30)}`,
        allDay: false, detail: "Bidding ends", editable: { move: false, resize: false }, ref: { auctionId: r.id },
      }))));
  }
  // WIRE-1: a campaign's end date, and a giving page's (peer-to-peer pages
  // are giving pages with the switch on, so they come with it).
  if (want.has("campaign")) {
    jobs.push(query(
      `SELECT c.id, c.name, c.end_date::text AS day FROM campaigns c
        WHERE c.org_id = ? AND c.end_date IS NOT NULL AND c.is_sample IS NOT TRUE
          AND c.end_date >= ?::date AND c.end_date <= ?::date`,
      [orgId, from, to]).then(rows => rows.forEach(r => {
        const day = String(r.day).slice(0, 10);
        out.push({ id: `campaign:${r.id}`, type: "campaign", title: `${r.name || "A campaign"} ends`, start: day, end: day, allDay: true,
          detail: "The campaign's end date", editable: { move: false, resize: false }, ref: { campaignId: r.id } });
      })));
    jobs.push(query(
      `SELECT p.id, p.title, p.ends_on::text AS day, p.p2p_enabled FROM giving_pages p
        WHERE p.org_id = ? AND p.ends_on IS NOT NULL AND COALESCE(p.status, 'active') <> 'archived'
          AND p.ends_on >= ?::date AND p.ends_on <= ?::date`,
      [orgId, from, to]).then(rows => rows.forEach(r => {
        const day = String(r.day).slice(0, 10);
        out.push({ id: `page:${r.id}`, type: "campaign", title: `${r.title || "A giving page"} ends`, start: day, end: day, allDay: true,
          detail: r.p2p_enabled ? "A peer-to-peer page" : "A giving page", editable: { move: false, resize: false }, ref: { givingPageId: r.id } });
      })));
  }
  // THREAD-3 · MONTHLY GIFTS. Not one entry per plan: seventy plans would bury
  // the month. ONE line a day, "12 monthly gifts expected, $640", that opens
  // its rows. The dates are Stripe's own next charge (current_period_end) and
  // the same day each interval after it, from today forward; a plan with no
  // date from Stripe is left off rather than guessed. What needs a person
  // shows on its own: a charge that failed (on the day it failed) and a card
  // that expires this month (on the month's last day).
  if (want.has("recurring")) {
    const ownerOk = "(?::text IS NULL OR d.assigned_to = ?)";
    jobs.push(Promise.all([
      query(`SELECT to_char((now() AT TIME ZONE ?)::date, 'YYYY-MM-DD') AS today`, [tz]),
      query(
        `SELECT rs.id, rs.amount, rs.interval, to_char(rs.current_period_end AT TIME ZONE ?, 'YYYY-MM-DD') AS next, ${require("../../shared/numbers/giftPerson").PERSON_ID("d")} AS donor_id, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name
           FROM recurring_subscriptions rs JOIN donors d ON d.id = rs.donor_id AND d.org_id = rs.org_id AND d.deleted_at IS NULL
          WHERE rs.org_id = ? AND rs.status IN ('active','recovering','recovered') AND rs.current_period_end IS NOT NULL
            AND (rs.current_period_end AT TIME ZONE ?)::date <= ?::date AND ${ownerOk}`,
        [tz, orgId, tz, to, owner, owner]),
      query(
        `SELECT rs.id, rs.amount, rs.interval, to_char(COALESCE(rs.last_failed_at, rs.first_failed_at) AT TIME ZONE ?, 'YYYY-MM-DD') AS day, ${require("../../shared/numbers/giftPerson").PERSON_ID("d")} AS donor_id, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name
           FROM recurring_subscriptions rs JOIN donors d ON d.id = rs.donor_id AND d.org_id = rs.org_id AND d.deleted_at IS NULL
          WHERE rs.org_id = ? AND rs.status = 'past_due' AND COALESCE(rs.last_failed_at, rs.first_failed_at) IS NOT NULL
            AND (COALESCE(rs.last_failed_at, rs.first_failed_at) AT TIME ZONE ?)::date BETWEEN ?::date AND ?::date AND ${ownerOk}
            -- FIX-86 item 6: a failed card is a task now, drawn once, as that task (cardFailedTask.js)
            AND NOT EXISTS (SELECT 1 FROM tasks k WHERE k.org_id = rs.org_id AND k.id = ${require("../../shared/numbers/recurringPlans").FAILURE_KEY("rs")})`,
        [tz, orgId, tz, from, to, owner, owner]),
      query(
        `SELECT rs.id, rs.amount, rs.card_brand, rs.card_last4, rs.card_exp_month, rs.card_exp_year, ${require("../../shared/numbers/giftPerson").PERSON_ID("d")} AS donor_id, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name
           FROM recurring_subscriptions rs JOIN donors d ON d.id = rs.donor_id AND d.org_id = rs.org_id AND d.deleted_at IS NULL
          WHERE rs.org_id = ? AND rs.status IN ('active','recovering','recovered','past_due') AND rs.card_exp_month IS NOT NULL AND rs.card_exp_year IS NOT NULL
            AND make_date(rs.card_exp_year, rs.card_exp_month, 1) + INTERVAL '1 month' - INTERVAL '1 day' BETWEEN ?::date AND ?::date AND ${ownerOk}`,
        [orgId, from, to, owner, owner]),
    ]).then(([[t], plans, failed, cards]) => {
      const today = t.today;
      const usd = v => "$" + Number(v || 0).toLocaleString("en-US", { minimumFractionDigits: Number(v) % 1 ? 2 : 0, maximumFractionDigits: 2 });
      const byDay = new Map();
      for (const p of plans) for (const day of chargeDays(p.next, p.interval, today, from, to)) {
        if (!byDay.has(day)) byDay.set(day, []);
        byDay.get(day).push({ planId: p.id, donorId: p.donor_id, donorName: p.donor_name, amount: Number(p.amount) || 0 });
      }
      for (const [day, rows] of byDay) {
        rows.sort((a, b) => b.amount - a.amount || String(a.donorName).localeCompare(String(b.donorName)));
        const total = Math.round(rows.reduce((t2, r) => t2 + r.amount, 0) * 100) / 100;
        out.push({ id: `recurring:${day}`, type: "recurring", title: `${rows.length} monthly ${rows.length === 1 ? "gift" : "gifts"} expected, ${usd(total)}`,
          start: day, end: day, allDay: true, amount: total, rows,
          detail: "The next charge Stripe has for each plan. A charge is a gift only once it arrives.",
          editable: { move: false, resize: false }, ref: { day } });
      }
      for (const f of failed) out.push({ id: `recurring-failed:${f.id}`, type: "recurring", title: `Card failed: ${f.donor_name}, ${usd(f.amount)}`,
        start: f.day, end: f.day, allDay: true, donorId: f.donor_id, donorName: f.donor_name, amount: Number(f.amount) || 0, needsPerson: true,
        detail: "Their last monthly charge did not go through.", editable: { move: false, resize: false }, ref: { planId: f.id } });
      for (const c of cards) {
        const last = new Date(Date.UTC(c.card_exp_year, c.card_exp_month, 0)).toISOString().slice(0, 10);
        out.push({ id: `recurring-card:${c.id}`, type: "recurring", title: `Card expires: ${c.donor_name}`,
          start: last, end: last, allDay: true, donorId: c.donor_id, donorName: c.donor_name, amount: Number(c.amount) || 0, needsPerson: true,
          detail: `${c.card_brand ? c.card_brand.charAt(0).toUpperCase() + c.card_brand.slice(1) + " " : ""}card ending ${c.card_last4 || "?"} expires at the end of this month, under a ${usd(c.amount)} plan.`,
          editable: { move: false, resize: false }, ref: { planId: c.id } });
      }
    }));
  }
  if (want.has("birthday")) {
    jobs.push(query(
      `SELECT id, name, birth_month, birth_day FROM donors WHERE org_id = ? AND deleted_at IS NULL AND erased_at IS NULL AND deceased IS NOT TRUE
          AND birth_month IS NOT NULL AND birth_day IS NOT NULL`, [orgId]).then(rows => {
        const years = [...new Set([from.slice(0, 4), to.slice(0, 4)])];
        for (const r of rows) for (const y of years) {
          const day = `${y}-${pad(r.birth_month)}-${pad(r.birth_day)}`;
          if (day >= from && day <= to) out.push({ id: `birthday:${r.id}:${y}`, type: "birthday", title: `${r.name}'s birthday`, start: day, end: day, allDay: true,
            donorId: r.id, donorName: r.name, detail: "", editable: { move: false, resize: false }, ref: {} });
        }
      }));
  }
  await Promise.all(jobs);
  const items = foldLoggedMeetings(foldMeetingSteps(dedupeOpenedSteps(out)));
  markConflicts(items);
  items.sort((a, b) => String(a.start).localeCompare(String(b.start)) || a.type.localeCompare(b.type));
  return items;
}

// THREAD-3: the days a plan charges inside [from, to], counted from Stripe's
// next charge date and never before today (a past charge is a gift already).
function chargeDays(next, interval, today, from, to) {
  const out = [];
  if (!next) return out;
  let y = +next.slice(0, 4), m = +next.slice(5, 7);
  const dom = +next.slice(8, 10);
  const at = () => { const last = new Date(Date.UTC(y, m, 0)).getUTCDate(); return `${y}-${pad(m)}-${pad(Math.min(dom, last))}`; };
  let day = next;
  for (let n = 0; n < 400 && day <= to; n++) {
    if (day >= from && day >= today) out.push(day);
    if (interval === "week") { const d = new Date(day + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 7); day = d.toISOString().slice(0, 10); continue; }
    if (interval === "year") y += 1; else { m += 1; if (m > 12) { m = 1; y += 1; } }
    day = at();
  }
  return out;
}

// WIRE-1: ONE THING, ONCE. A journey step or a grant deadline that opened a
// Thread step is the same commitment as that step. The journey or deadline
// item is kept (it says what the step is for) and the step item for that
// thread is dropped, so the day shows it once and Google or Outlook gets it
// once. The kept item takes the step's owner when it has none of its own.
function dedupeOpenedSteps(items) {
  const byThread = new Map();
  for (const i of items) if (i.opensThread) byThread.set(String(i.opensThread), i);
  if (!byThread.size) return items;
  return items.filter(i => {
    if (i.type !== "step" || !i.ref || !i.ref.threadId) return true;
    const keep = byThread.get(String(i.ref.threadId));
    if (!keep) return true;
    if (!keep.ownerId && i.ownerId) { keep.ownerId = i.ownerId; keep.ownerName = i.ownerName || ""; }
    return false;
  });
}

// FIX-34: A BOOKED MEETING IS ONE THING. When a next step IS a meeting
// (meetingEffects.js points the thread at the calendar event), the day showed
// the meeting block and, beside it, the step that points at it. The meeting is
// kept and carries the step (its thread and task) so its card offers the
// step's own actions; the step item is dropped. A step whose meeting is not in
// this read (meetings toggled off, another owner) is kept as it was.
function foldMeetingSteps(items) {
  const byEvent = new Map();
  for (const i of items) if (i.type === "meeting" && i.ref && i.ref.calendarEventId) byEvent.set(String(i.ref.calendarEventId), i);
  if (!byEvent.size) return items;
  return items.filter(i => {
    if (i.type !== "step" || !i.ref || !i.ref.calendarEventId || !i.ref.threadId) return true;
    const m = byEvent.get(String(i.ref.calendarEventId));
    if (!m) return true;
    m.step = { threadId: i.ref.threadId, taskId: i.ref.taskId || null, label: i.detail || "", stepType: i.stepType || "meeting" };
    return false;
  });
}

// CHECK-2 (Jonathan, 21 Oct: "Met Margaret C..." twice on Wed 21 for one
// conversation). ONE CONVERSATION, ONCE. A conversation is written as an
// interaction and drawn as "Met <name>"; the calendar meeting it was logged
// against is drawn too, and when the meeting was written up twice (its card's
// "How did it go", then Tell Steward about the same lunch) there are two
// interactions for one sitting. The meeting is kept and the conversations
// logged against it are dropped; for one person on one day the "Met" lines
// with no meeting fold into one, the later notes joined to its detail.
function foldLoggedMeetings(items) {
  const events = new Map(), byConv = new Set(), happenedOn = new Map();
  for (const i of items) if (i.type === "meeting" && !i.logged && i.ref && i.ref.calendarEventId) {
    events.set(String(i.ref.calendarEventId), i);
    if (i.ref.interactionId) byConv.add(String(i.ref.interactionId));
    // A written-up meeting with a person is that day's sitting with them: a
    // second write-up that was never linked to it (told to Steward after the
    // card was filled in) is the same conversation.
    if (i.happened && i.donorId) happenedOn.set(`${i.donorId}|${String(i.start).slice(0, 10)}`, i);
  }
  const seen = new Map();
  return items.filter(i => {
    if (!i.logged || !i.ref) return true;
    const ev = (i.ref.calendarEventId && events.get(String(i.ref.calendarEventId)))
      || happenedOn.get(`${i.donorId}|${String(i.start).slice(0, 10)}`) || null;
    if (byConv.has(String(i.ref.interactionId)) || ev) {
      const keep = ev || [...events.values()].find(e => String(e.ref.interactionId) === String(i.ref.interactionId));
      if (keep) { keep.happened = true; if (!keep.ref.interactionId) keep.ref.interactionId = i.ref.interactionId; }
      return false;
    }
    const k = `${i.donorId}|${String(i.start).slice(0, 10)}`;
    const first = seen.get(k);
    if (!first) { seen.set(k, i); return true; }
    if (i.detail && i.detail !== first.detail) first.detail = [first.detail, i.detail].filter(Boolean).join(" · ").slice(0, 280);
    return false;
  });
}

// FLOWS-3 (W-1108-Volunteers-10X): ONE CONFLICT RULE. A shift's clash on the
// Calendar is the Schedule's own: somebody with a place on it who also holds a
// place on another shift at the same time (scheduleRows' `conflicts`, from
// shared/volunteerShifts.js findConflicts). An event that merely shares the
// hour with a shift is not a clash: the Calendar said "Clashes with the shift"
// while the Schedule counted 0 conflicts.
function shiftMarks(short, conflicts) {
  const words = [short ? `Short ${short} ${short === 1 ? "person" : "people"}` : "",
    conflicts ? `${conflicts} ${conflicts === 1 ? "person is" : "people are"} on another shift at the same time` : ""].filter(Boolean);
  return words.length ? { conflict: words.join(" · ") } : {};
}

// Two of one person's meetings at once. A shift's people on two shifts at once
// and a shift short of people are marked where the shift is read (shiftMarks).
// Quiet markers only.
function markConflicts(items) {
  const timed = items.filter(i => !i.allDay && i.start && i.end && i.start.length > 10);
  const overlap = (a, b) => a.start < b.end && b.start < a.end;
  const meets = timed.filter(i => i.type === "meeting");
  for (let i = 0; i < meets.length; i++) for (let j = i + 1; j < meets.length; j++) {
    const a = meets[i], b = meets[j];
    if (a.ownerId && a.ownerId === b.ownerId && overlap(a, b)) { a.conflict = a.conflict || "Overlaps another of your meetings"; b.conflict = b.conflict || "Overlaps another of your meetings"; }
  }
}

module.exports = { calendarItems, TYPES, DEFAULT_ON, markConflicts, shiftMarks, chargeDays, foldMeetingSteps, foldLoggedMeetings };
