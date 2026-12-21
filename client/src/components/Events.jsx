import { useState, useEffect, useRef, useMemo } from "react";
import RemoveMenu, { removeOne } from "./RemoveMenu";
import { createPortal } from "react-dom";
import { apiFetch } from "../api";
import { sayOnScreen } from "../lib/downloadFile";   // HOUSE-2: it always says what happened
import { SkeletonBar } from "./Skeleton";
import { usePeoplePicker } from "../lib/people";
import { T, alpha, interactive, fmtFull, fmtTotal, SC, Pill, Card, Modal, stageName } from "./shared";
import EventsTitle from "./events/EventsTitle";
import { errorMessage } from "../lib/domainError";
import { displayDate } from "../../../shared/displayDate";
import { RecordLink, useUrlWriter } from "./RecordLink";
import { tabHref, urlParam, donorHref } from "../lib/appUrls";
import LettersButton from "./letters/LettersButton";   // LETTERS-1
import { EventPageEditor } from "./EventPageEditor";
import { SaveAsGroup } from "./groups/GroupPickers";
import { Figure } from "./Figure";
import EventRaised, { EventStory, peopleLine } from "./EventRaised";   // HOME-3 · FUNDRAISING-2 · EVENTS-3
import { eventProgress, attendanceRate, seatingChart, nameTags, parties, seatFit, EVENT_FIGURES } from "../../../shared/eventShape";
import { countLabel } from "../../../shared/countWords.js";
import { eventRowsChanged, useEventRowsRev, withinWrite, useLatestRead, useLatestLoad } from "../lib/eventRows";
import GuestPickerStatus from "./events/GuestPickerStatus";   // FLOWS-10 items 2, 3
import { EventVolunteerTeam } from "./events/EventVolunteerTeam";   // VOL-3: an event has a volunteer team
import { useLive } from "../lib/liveRead";   // STALE-1, FRESH-2   // COUNTS-1: every panel re-reads the guest rows
import RecordGiftDialog from "./gifts/RecordGiftDialog";   // GIFTS-1: a gift for this event, from its page
import { eventStatus, eventTab } from "../../../shared/eventStatus.js";
import { eventEditForm } from "../lib/eventEditForm.js";
import { EventCardFigure, EventGoalInput } from "./events/EventCardFigure";   // HONEST-11: no rows, no button; New event's goal   // WALKB-2: the dialog opens with the date
import EventRemoveButton, { AttendeeLabel } from "./events/EventRemoveButton.jsx";   // WALKB-2
import { orgTodayCivil } from "../lib/orgToday";   // MOPUP-1: the org's day
import { GuestOfPicker } from "./events/GuestOfPicker";   // CONNECT-1: "Guest of…" when a guest is added
import { GuestChip } from "./events/GuestChip";   // CONNECT-1: moved out whole, Events.jsx stays under its size baseline
import { addGuests, newGuestOrOnFile } from "../lib/eventCapacity";   // STALE-2: past capacity asks first
import DateInput from "./inputs/LazyDateInput";   // POLISH-6: the one date box, loaded when first shown
import { EventAuction, EventsAuctions } from "./events/EventAuction";   // NAV-1 (menu): auctions on the event, and an Auctions list
import EventTicketTypes from "./events/EventTicketTypes";   // EVENTS-4: tickets made where the event is
import { civil } from "../../../shared/eventPage";   // EVENTS-4: a one-day event is one date
import KioskWalkIn from "./events/KioskWalkIn";   // EVENTS-4: the door's walk-in part, moved out whole
import { checkInOnTheDay, confirmNewEventDates } from "../lib/checkInDay";   // INPUT-1: check-in happens on the day; SAFE-5: an end before the start
import AmountInput, { amountsOk } from "./inputs/AmountInput";   // FIX-70 item 4: the one money box

// PARITY-4: one chair on the drawn seating chart, in px (the phone tap target).
const CHAIR = 44;

const EVENT_TYPES = {
  gala:          { label: "Gala",           icon: "•", color: T.ink },
  cultivation:   { label: "Cultivation",    icon: "•", color: T.greenText },
  site_visit:    { label: "Site Visit",     icon: "•", color: T.greenText },
  board_meeting: { label: "Board Meeting",  icon: "•", color: T.greenText },
  volunteer:     { label: "Volunteer Day",  icon: "•", color: T.gold500 },
  webinar:       { label: "Webinar",        icon: "•", color: T.brassText },
  other:         { label: "Other",          icon: "•", color: T.ink3 },
};

const STATUS_COLORS = { upcoming: T.greenText, today: T.greenText, past: T.ink3, canceled: T.ink3 };
// FIX-59: a guest is in when the door checked them in OR somebody marked them
// as attending (an import, by hand): the same people the event's Came counts.
const isIn = g => !!(g && (g.in || g.status === "attended" || g.checked_in_at));

const ATT_COLORS = {
  invited: T.ink3, registered: T.greenText, confirmed: T.greenText, attended: T.greenText,
  no_show: T.brassText, declined: T.ink3, cancelled: T.ink3,
};
const ATT_LABELS = {
  invited: "Invited", registered: "Registered", confirmed: "Confirmed", attended: "Attended",
  no_show: "No Show", declined: "Declined", cancelled: "Cancelled",
};

function fmtDate(d) {
  if (!d) return "No date";
  return displayDate(d) || "No date"; // FIX-2 finding 10 — the one formatter
}

// MOPUP-1: the badge reads the event's date (shared/eventStatus.js), not the
// status stored when it was made: a gala held last month says Past.
function StatusBadge({ event, small, onDark }) {
  const st = eventStatus(event, orgTodayCivil());
  const color = STATUS_COLORS[st.key] || T.ink3;
  // SWEEP-4: emerald on the dark header was a whisper; on dark it is cream
  const look = onDark ? { background: "rgba(240,237,230,0.14)", color: T.inkInverse, border: "1px solid rgba(240,237,230,0.4)" }
    : { background: color + "22", color, border: `1px solid ${color}44` };
  return (
    <span style={{
      ...look,
      borderRadius: 99, padding: small ? "2px 8px" : "3px 10px",
      fontSize: small ? 10 : 11, fontWeight: 700, letterSpacing: "0.04em",
    }} data-testid="event-status" data-status={st.key}>{st.label}</span>
  );
}

function AttBadge({ status }) {
  const color = ATT_COLORS[status] || T.ink3;
  return (
    <span style={{
      background: color + "22", color, border: `1px solid ${color}44`,
      borderRadius: 99, padding: "2px 8px", fontSize: 10, fontWeight: 700,
    }}>{ATT_LABELS[status] || status}</span>
  );
}

function TypeBadge({ type }) {
  // FUNDRAISING-2: "Other" is a blank in a form, not a kind of event.
  if (!EVENT_TYPES[type] || type === "other") return null;
  const t = EVENT_TYPES[type];
  return (
    <span style={{
      background: t.color + "22", color: t.color, border: `1px solid ${t.color}44`,
      borderRadius: 99, padding: "2px 10px", fontSize: 10, fontWeight: 700,
    }}>{t.label}</span>
  );
}

// ── New Event Form Panel ────────────────────────────────────────────────────
function NewEventPanel({ onSave, onClose }) {
  const [err, setErr] = useState("");
  const [form, setForm] = useState({
    name: "", eventType: "gala", date: (d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`)(new Date()),   // her today, not London's
    endDate: "", location: "", description: "", capacity: "", cost: "", goalAmount: "",
  });
  const [saving, setSaving] = useState(false);
  const set = k => e => setForm(p => ({ ...p, [k]: e.target.value }));
  const INP = { width: "100%", background: T.bg, border: "1px solid " + T.bg3, borderRadius: 8, padding: "9px 12px", fontSize: 13, color: T.ink, outline: "none", fontFamily: "inherit", boxSizing: "border-box" };
  const LBL = { fontSize: 11, fontWeight: 700, color: T.ink3, marginBottom: 4, display: "block" };

  const save = async () => {
    if (!amountsOk(form.cost, form.goalAmount)) return; if (!form.name.trim() || !form.date) return;
    if (!(await confirmNewEventDates(form.date, form.endDate, orgTodayCivil(), displayDate(form.date), setErr))) return;   // SAFE-5 item 6 refuses an end before the start; INPUT-1: a past date asks first
    setSaving(true);
    try {
      const evt = await apiFetch("/events", {
        method: "POST",
        body: JSON.stringify({
          name: form.name.trim(), eventType: form.eventType, date: form.date,
          endDate: form.endDate || null, location: form.location || null,
          description: form.description || null,
          capacity: form.capacity ? parseInt(form.capacity) : null,
          cost: form.cost ? parseFloat(form.cost) : 0,
          goalAmount: form.goalAmount === "" ? null : form.goalAmount,   // HONEST-11 item 2
        }),
      });
      onSave(evt);
    } catch(e) { setErr(errorMessage(e, "The event was not created.")); }
    setSaving(false);
  };

  return (
    <div className="fullscreen-takeover" data-form-guard="" style={{ position: "fixed", top: 52, left: 0, right: 0, bottom: 0, zIndex: 200, display: "flex", justifyContent: "flex-end" }}>
      <div onClick={onClose} style={{ position: "absolute", inset: 0, background: alpha(T.onBrass, "aa") }} />
      <div style={{ position: "relative", width: 420, background: T.white, height: "100%", overflowY: "auto", padding: "28px 28px 40px", boxShadow: "-8px 0 40px rgba(0,0,0,0.15)", display: "flex", flexDirection: "column", gap: 16 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
          <div style={{ fontSize: 18, fontWeight: 800, color: T.ink, fontFamily: "var(--font-serif)" }}>New Event</div>
          <button onClick={onClose} style={{ background: "none", border: "none", fontSize: 22, color: T.ink3, cursor: "pointer", lineHeight: 1 }}>×</button>
        </div>

        <div><label style={LBL}>Event Name *</label><input value={form.name} onChange={set("name")} placeholder="e.g. Spring Gala 2026" style={INP} autoFocus /></div>
        <div>
          <label style={LBL}>Event Type *</label>
          <select value={form.eventType} onChange={set("eventType")} style={{ ...INP, cursor: "pointer" }}>
            {Object.entries(EVENT_TYPES).map(([k, v]) => <option key={k} value={k}>{v.icon} {v.label}</option>)}
          </select>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <div><label style={LBL}>Date *</label><DateInput value={form.date} onChange={set("date")} style={INP} /></div>
          <div><label style={LBL}>End Date</label><DateInput value={form.endDate} onChange={set("endDate")} style={INP} /></div>
        </div>
        <div><label style={LBL}>Location</label><input value={form.location} onChange={set("location")} placeholder="Venue name or address" style={INP} /></div>
        <div><label style={LBL}>Description</label><textarea value={form.description} onChange={set("description")} rows={3} placeholder="What is this event about?" style={{ ...INP, resize: "vertical" }} /></div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <div><label style={LBL}>Capacity</label><input type="number" value={form.capacity} onChange={set("capacity")} placeholder="Max guests" style={INP} /></div>
          <div><label style={LBL}>Est. Cost ($)</label><AmountInput value={form.cost} onChange={set("cost")} placeholder="0" style={INP} /></div>
        </div>
        <EventGoalInput value={form.goalAmount} onChange={set("goalAmount")} labelStyle={LBL} inputStyle={INP} />{/* HONEST-11 item 2 */}

        {/* SWEEP-4: the button said nothing and did nothing without a date */}
        {err && <div role="alert" style={{ fontSize: 12.5, color: T.ink }}>{err}</div>}
        {form.name.trim() && !form.date && <div style={{ fontSize: 12.5, color: T.ink3 }}>Give it a date, then it can be made.</div>}
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <button onClick={save} disabled={saving || !form.name.trim() || !form.date} style={{ flex: 1, background: form.name.trim() && form.date ? T.greenDk : T.bg3, border: "none", borderRadius: 10, padding: "12px", color: T.onFill, fontSize: 14, fontWeight: 700, cursor: form.name.trim() && form.date ? "pointer" : "not-allowed" }}>
            {saving ? "Saving…" : "Create the event"}
          </button>
          <button onClick={onClose} style={{ background: T.bg, border: "none", borderRadius: 10, padding: "12px 16px", color: T.ink3, fontSize: 13, cursor: "pointer" }}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

// ── Event Card ──────────────────────────────────────────────────────────────
function EventCard({ event, onManage, onAddAttendees, onOpenRows }) {
  const t = EVENT_TYPES[event.event_type] || EVENT_TYPES.other;
  const attended = parseInt(event.attendee_count) || 0;
  const goal = parseFloat(event.goal_amount) || 0;
  // HOME-3: raised the way she says it (received + pledged for the event's
  // year), from the one server function (numbers.eventsRaised).
  const money = event.money || null;
  const raised = money ? money.raised : (parseFloat(event.raised) || 0);
  const registered = parseInt(event.registered_count) || 0;
  const progress = eventProgress({ raisedCents: Math.round(raised * 100),
                                   goalCents: goal ? Math.round(goal * 100) : null });

  return (
    <div {...interactive(() => onManage(event), { href: tabHref("events", { eventId: event.id }), role: "link" })} data-testid="event-card"
      style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 14, overflow: "hidden", borderLeft: `3px solid ${t.color}`, display: "flex", flexDirection: "column", boxShadow: T.shadow }}>
      <div style={{ padding: "16px 18px 12px" }}>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8, marginBottom: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flex: 1, minWidth: 0 }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 16, fontWeight: 700, color: T.ink, fontFamily: "var(--font-serif)", lineHeight: 1.2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                <RecordLink to={tabHref("events", { eventId: event.id })} onOpen={() => onManage(event)} data-record-link="event">{event.name}</RecordLink>
              </div>
              <div style={{ fontSize: 12, color: T.ink3, marginTop: 2 }}>
                {event.date_unknown ? "Date not known" : fmtDate(event.date)}{event.location ? ` · ${event.location}` : ""}
              </div>
            </div>
          </div>
          <StatusBadge event={event} small />
        </div>

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
          <TypeBadge type={event.event_type} />
        </div>

        {/* ── EVENTS-1 item 1 · THE THREE NUMBERS ON A CARD ──────────────
            Goal, raised and registered, and every one of them opens its own
            rows. RAISED is summed from the gifts stamped with this event, not
            from the `revenue` figure somebody typed: the card's number and
            the list behind it are one query. */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 8, marginBottom: 10 }}>
          {[
            ["Goal", goal ? fmtFull(goal) : "None set", null, "The amount this event is aiming at."],
            ["Raised", fmtFull(raised), "raised", money ? money.definitions.raised : "Every gift attributed to this event, at its full amount."],
            ["Registered", String(registered), "registered", EVENT_FIGURES.registered],
          ].map(([label, value, rowsKey, sentence]) => label === "Raised" && money ? (
            <div key={label} data-testid="ev-card-raised" title={sentence}
              style={{ background: T.bg, border: "1px solid " + T.bg3, borderRadius: 9, padding: "7px 9px", textAlign: "left" }}>
              <div style={{ fontSize: 9.5, fontWeight: 800, color: T.ink3 }}>{label}</div>
              <div style={{ fontSize: 14, fontWeight: 800, color: T.ink, fontFamily: "var(--font-serif)", lineHeight: 1.25 }}>
                <Figure variant="inline" kind="money" value={money.raised} label={`${event.name}, raised`} definition={sentence} source={money.sources.raised} why={false} />
              </div>
            </div>
          ) : <EventCardFigure key={label} label={label} value={value} sentence={sentence}
              onOpen={rowsKey && onOpenRows ? () => onOpenRows(event, rowsKey, label, sentence) : null} />
          )}
        </div>
        {money && (money.pledgedCents || money.laterCents) ? <EventRaised e={money} showName={false} style={{ fontSize: 12, color: T.ink3, marginBottom: 10 }} /> : null}

        {goal > 0 && (
          <div style={{ marginBottom: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: T.ink3, marginBottom: 4 }}>
              <span>{progress.sentence}</span>
            </div>
            <div style={{ height: 5, background: T.bg2, borderRadius: 3, overflow: "hidden" }}>
              <div style={{ height: "100%", width: `${Math.min(100, progress.percent || 0)}%`,
                            background: progress.met ? T.greenDk : t.color, borderRadius: 3, transition: "width 0.4s" }} />
            </div>
          </div>
        )}

        {attended > 0 && (
          <div style={{ fontSize: 11.5, color: T.ink3, marginBottom: 6 }}>{attended} came{registered ? ` of ${registered} registered` : ""}</div>
        )}
      </div>

      <div style={{ borderTop: "1px solid " + T.hair, padding: "10px 14px", display: "flex", gap: 6 }}>
        <button onClick={() => onManage(event)} style={{ flex: 2, background: T.greenDk, border: "none", borderRadius: 7, padding: "7px 0", color: T.onFill, fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
          Manage →
        </button>
        <button onClick={() => onAddAttendees(event)} style={{ flex: 1, background: T.bg, border: "1px solid " + T.bg3, borderRadius: 7, padding: "7px 0", color: T.ink3, fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
          + Guests
        </button>
      </div>
    </div>
  );
}

// ── Follow-up Task Modal ────────────────────────────────────────────────────
// SWEEP-4 · FOLLOW-UP TASKS, COUNTED FIRST. The server says how many it will
// make (one per person who came, never a second for somebody who already has
// one open) before anything is made, and the result carries an Undo.
function FollowUpModal({ eventId, onDone, onClose }) {
  const [plan, setPlan] = useState(null);
  const [taskTitle, setTaskTitle] = useState("");
  const [dueDate, setDueDate] = useState(() => {
    const d = new Date(); d.setDate(d.getDate() + 7);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  const [priority, setPriority] = useState("medium");
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);
  const [err, setErr] = useState("");
  const INP = { width: "100%", background: T.bg, border: "1px solid " + T.bg3, borderRadius: 8, padding: "9px 12px", fontSize: 13, color: T.ink, outline: "none", fontFamily: "inherit", boxSizing: "border-box" };
  const LBL = { fontSize: 12, fontWeight: 700, color: T.ink2, marginBottom: 4 };
  const readPlan = () => apiFetch(`/events/${eventId}/follow-up`).then(p => { setPlan(p); setTaskTitle(t => t || p.title); })
    .catch(e => setErr(errorMessage(e, "Could not count who came. Try again in a moment.")));
  useEffect(() => { readPlan(); }, [eventId]);   // eslint-disable-line react-hooks/exhaustive-deps

  const create = async () => {
    setSaving(true); setErr("");
    try {
      setResult(await apiFetch(`/events/${eventId}/follow-up`, { method: "POST", body: JSON.stringify({ taskTitle, dueDate, priority }) }));
    } catch (e) { setErr(errorMessage(e, "The tasks were not made.")); }
    setSaving(false);
  };
  const undo = async () => {
    setSaving(true); setErr("");
    try {
      const r = await apiFetch(`/events/${eventId}/follow-up/undo`, { method: "POST", body: JSON.stringify({ batch: result.batch }) });
      setResult({ count: 0, undone: true, sentence: r.sentence });
      await readPlan();
    } catch (e) { setErr(errorMessage(e, "Undo did not go through.")); }
    setSaving(false);
  };
  const n = plan ? plan.toCreate : 0;

  return (
    <Modal onClose={onClose} width={440} zIndex={400} blur={false} padding="28px 28px 24px"
      ariaLabel="Follow-up tasks for who came">
      <div data-testid="ev-followup">
        <div style={{ fontSize: 17, fontWeight: 800, color: T.ink, marginBottom: 6 }}>Follow-up tasks for who came</div>
        <div data-testid="ev-followup-plan" style={{ fontSize: 13, color: T.ink2, lineHeight: 1.55, marginBottom: 18, minHeight: 20 }}>
          {plan ? plan.sentence : "Counting who came…"}
        </div>
        {err && <div role="alert" style={{ fontSize: 12.5, color: T.ink, marginBottom: 12 }}>{err}</div>}

        {result ? (
          <div style={{ padding: "4px 0" }}>
            <div role="status" data-testid="ev-followup-result" style={{ fontSize: 14, color: T.ink, lineHeight: 1.55, marginBottom: 16 }}>{result.sentence}</div>
            <div style={{ display: "flex", gap: 8 }}>
              <button onClick={onDone} style={{ flex: 1, background: T.greenDk, border: "none", borderRadius: 10, padding: "10px 24px", color: T.onFill, fontSize: 14, fontWeight: 700, cursor: "pointer" }}>Done</button>
              {result.count > 0 && result.batch && (
                <button data-testid="ev-followup-undo" onClick={undo} disabled={saving} style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 10, padding: "10px 16px", color: T.ink, fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
                  {saving ? "Undoing…" : "Undo"}
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            <div style={{ display: "flex", flexDirection: "column", gap: 14, marginBottom: 20 }}>
              <div>
                <div style={LBL}>Each task says</div>
                <input value={taskTitle} onChange={e => setTaskTitle(e.target.value)} style={INP} aria-label="What each task says" />
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <div>
                  <div style={LBL}>Due</div>
                  <DateInput value={dueDate} onChange={e => setDueDate(e.target.value)} style={INP} aria-label="Due" />
                </div>
                <div>
                  <div style={LBL}>Priority</div>
                  <select value={priority} onChange={e => setPriority(e.target.value)} style={{ ...INP, cursor: "pointer" }} aria-label="Priority">
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </div>
              </div>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" data-testid="ev-followup-make" onClick={create} disabled={saving || !plan || n === 0}
                style={{ flex: 1, background: T.greenDk, border: "none", borderRadius: 10, padding: "12px", color: T.onFill, fontSize: 14, fontWeight: 700,
                         cursor: saving || !plan || n === 0 ? "not-allowed" : "pointer", opacity: !plan || n === 0 ? 0.45 : 1 }}>
                {saving ? "Making them…" : !plan ? "Counting…" : n === 0 ? "Nothing to make" : `Make ${countLabel(n, "task")}`}
              </button>
              <button type="button" onClick={onClose} style={{ background: T.bg, border: "none", borderRadius: 10, padding: "12px 16px", color: T.ink3, fontSize: 13, cursor: "pointer" }}>Cancel</button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
//  EVENTS-1 · THE THREE PANELS THE NIGHT NEEDS
// ═══════════════════════════════════════════════════════════════════════════

// ── item 6 · AFTER THE EVENT ───────────────────────────────────────────────
// Raised against goal, attended against registered, first-time givers and
// sponsors. Every figure opens its rows, and the caveat is in the payload
// rather than in a caption somebody can delete: an event is not the reason
// anybody gave, and a report that implies it is a report that flatters itself.
function EventReport({ eventId, onOpenRows }) {
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const rowsRev = useEventRowsRev(eventId);
  // FLOWS-8 (W-1112-Volunteers-01X): the newest answer only, and no old count while it comes.
  const [r, updating] = useLatestRead(() => apiFetch(`/events/${eventId}/report`), [eventId, rowsRev]);
  const thanks = async () => {
    setBusy(true); setMsg("");
    try { const out = await apiFetch(`/events/${eventId}/sponsor-thanks`, { method: "POST", body: "{}" }); setMsg(out.sentence); }
    catch (e) { setMsg(errorMessage(e, "Those drafts were not written.")); }
    setBusy(false);
  };
  if (!r) return null;
  return (
    <div data-testid="ev-report" style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 14, padding: "16px 18px", marginBottom: 14 }}>
      <div style={{ fontSize: 10, fontWeight: 800, color: T.ink3, marginBottom: 10 }}>{r.guests && r.guests.past === false ? "So far" : "After the event"}</div>
      {updating ? <div data-testid="ev-report-updating" role="status" style={{ fontSize: 13, color: T.ink3, padding: "6px 0" }}>Updating the counts for what you just changed…</div> : <>
      {/* HOME-3: raised the way she says it, each part opening its rows. */}
      {r.money && <EventRaised e={r.money} style={{ marginBottom: 12 }} />}
      {/* FUNDRAISING-2: the night's story, each figure opening its people. */}
      {r.story && <EventStory s={r.story} noGiftShownBelow={!!(r.guests && r.guests.cameNoGift.length + r.guests.cameGave.length + r.guests.invitedNoShow.length)} style={{ marginBottom: 12 }} />}
      {/* SWEEP-4 + EVENTS-3: one tile look, the white figure tiles, and every
          tile a <Figure> that opens its rows: First-time givers and Sponsors too.
          A guest count is parties, its people under it. */}
      <div data-testid="ev-report-tiles" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 10, marginBottom: 12 }}>
        {r.figures.filter(f => !(r.money && f.key === "raised") && !(r.story && f.key === "attended") && !["cameNoGift", "cameGave", "invitedNoShow"].includes(f.key) && !(r.story && ["gave", "gaveNotCame"].includes(f.key))).map(f => (
          <div key={f.key} data-testid={"ev-fig-" + f.key} style={{ minWidth: 0, display: "flex", flexDirection: "column" }}>
            <Figure kind={f.money ? "money" : "count"} whole value={f.value} label={f.label} definition={f.sentence} source={f.source}
              figureKey={"event.report." + f.key} sub={f.peopleWords || null} />
          </div>
        ))}
      </div>
      {r.guests && (r.guests.cameNoGift.length + r.guests.cameGave.length + r.guests.invitedNoShow.length) > 0 && (
        <div data-testid="ev-guest-lists" style={{ marginBottom: 12 }}>
          {r.guests.sentence && <div style={{ fontSize: 13.5, color: T.ink, fontWeight: 700, marginBottom: 8 }}>{r.guests.sentence}</div>}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 10 }}>
            {[["cameNoGift", "Came, didn't give"], ["cameGave", "Came, gave"], ...(r.guests.past ? [["invitedNoShow", "Said yes, didn't come"]] : [])].map(([k, label]) => {
              const list = r.guests[k] || [];
              const fig = r.figures.find(f => f.key === k) || {};
              return (
                <div key={k} data-testid={"ev-guests-" + k} style={{ background: T.bg, borderRadius: 11, padding: "10px 12px" }}>
                  <div style={{ fontSize: 12.5, fontWeight: 800, color: T.ink }}>{label} · {list.length.toLocaleString("en-US")}</div>
                  <div style={{ fontSize: 11.5, color: T.ink3, lineHeight: 1.45, margin: "2px 0 6px" }}>{fig.sentence}</div>
                  {list.slice(0, 8).map(p => <div key={p.id} style={{ fontSize: 13, color: T.ink, lineHeight: 1.5 }}>{p.name}</div>)}
                  {list.length > 0 && (
                    <button type="button" data-testid={"ev-guests-all-" + k} onClick={() => onOpenRows(k, label, fig.sentence)}
                      style={{ background: "none", border: "none", padding: 0, marginTop: 4, color: T.greenText, textDecoration: "underline", cursor: "pointer", fontSize: 12.5, fontFamily: "inherit" }}>
                      See all {list.length.toLocaleString("en-US")}</button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
      <div style={{ fontSize: 13, color: T.ink, lineHeight: 1.6, marginBottom: 4 }}>{r.progress.sentence}</div>
      <div style={{ fontSize: 13, color: T.ink, lineHeight: 1.6 }}>{r.attendance.sentence}</div>
      <p data-testid="ev-report-caveat" style={{ fontSize: 12, color: T.ink3, lineHeight: 1.55, margin: "10px 0 0", maxWidth: 620 }}>{r.caveat}</p>
      </>}
      <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 12, flexWrap: "wrap" }}>
        <button onClick={thanks} disabled={busy} data-testid="ev-sponsor-thanks"
          style={{ background: T.greenDk, border: "none", borderRadius: 9, padding: "9px 15px", color: T.onFill, fontSize: 13, fontWeight: 700, cursor: busy ? "wait" : "pointer" }}>
          {busy ? "Writing…" : "Draft a thank-you per sponsor"}
        </button>
        {msg && <span role="status" data-testid="ev-thanks-result" style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.5 }}>{msg}</span>}
      </div>
    </div>
  );
}

// ── item 4 · THE SEATING CHART ────────────────────────────────────────────
// FIX-11 Part 2 — REWRITTEN, because on a real gala this card said "Drag a
// name onto a table to seat them" over a single "No seat yet" box and two
// Print buttons. There were no tables, no way to make one, and a guest called
// Jon had nowhere to go. Drag was also the only way to seat anybody, which is
// no way at all on a phone.
//
// A table is a row now, with a number of seats, so a table can be empty and
// still exist. What changed on the screen:
//   · empty states that say the next thing to do rather than describing a
//     gesture there is nothing to perform it on
//   · tables added, renamed, resized and removed in place
//   · seat by TAP: pick guests, "Seat at…" lists the tables with room. Drag
//     stays as a desktop shortcut, and both go through the same route
//   · a party on one ticket moves together and only where they all fit
//   · "Seat everyone", shown as a plan before it touches anything, with undo
//   · the Print buttons say why they are off instead of printing nothing
function EventSeating({ eventId }) {
  const [data, setData] = useState(null);
  const [drag, setDrag] = useState(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [picked, setPicked] = useState([]);       // guests ticked for "Seat at…"
  const [seatMenu, setSeatMenu] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [addForm, setAddForm] = useState({ count: 10, seats: 8 });
  const [namedForm, setNamedForm] = useState({ label: "", seats: 8, sponsorName: "" });
  const [editing, setEditing] = useState(null);    // { id, label, seats, sponsorName }
  const [plan, setPlan] = useState(null);          // the Seat everyone preview
  const [undo, setUndo] = useState(null);          // { label, moves }
  const [busy, setBusy] = useState(false);
  const [printing, setPrinting] = useState(null);  // PARITY-4: "chart" | "list", the sheet print media shows

  // FLOWS-10 item 3: "No guests yet" beside Attendees (1) was the read from before the guest landed.
  const [load, reading] = useLatestLoad(() => apiFetch(`/events/${eventId}/guests`), setData);
  const rowsRev = useEventRowsRev(eventId);
  useEffect(() => { load(); }, [eventId, rowsRev]);   // eslint-disable-line react-hooks/exhaustive-deps

  // Every write lands here, so one place clears the message, keeps the undo
  // the server handed back, and refreshes from the response rather than
  // guessing what the new state is.
  const write = async (path, opts, { undoLabel } = {}) => {
    setErr(""); setMsg(""); setBusy(true);
    try {
      const r = await apiFetch(path, opts);
      if (r && r.guests) setData(d => ({ ...(d || {}), guests: r.guests, tables: r.tables || (d && d.tables) || [] }));
      else await load();
      eventRowsChanged(eventId);
      if (r && r.sentence) setMsg(r.sentence);
      if (undoLabel && r && Array.isArray(r.undo) && r.undo.length) setUndo({ label: undoLabel, moves: r.undo });
      setBusy(false);
      return r;
    } catch (e) { setErr(errorMessage(e, "That did not go through.")); setBusy(false); return null; }
  };

  // PARITY-4: `chair` is the numbered chair at that table; left out, the
  // server gives the lowest free one. A party moves with its host either way.
  const move = (attendeeId, table, chair) =>
    write(`/events/${eventId}/seat`, { method: "POST", body: JSON.stringify({ attendeeIds: [attendeeId], table, seat: chair || undefined }) },
      { undoLabel: table ? "Put them back" : "Seat them again" });

  const seatPicked = (table, chair) => {
    setSeatMenu(false);
    const ids = picked.slice();
    setPicked([]);
    return write(`/events/${eventId}/seat`, { method: "POST", body: JSON.stringify({ attendeeIds: ids, table, seat: chair || undefined }) },
      { undoLabel: "Undo" });
  };

  // THE TAP PATH, which is also the keyboard path: a chair is a button. With
  // somebody picked, an empty chair seats them there. With nobody picked, a
  // filled chair picks the person on it, so they can be moved.
  const tapChair = (t, chair, g) => {
    if (picked.length) {
      if (g && !picked.includes(g.id)) { setErr(`Chair ${chair} at ${t.label} is ${g.name}'s. Pick an empty chair.`); return; }
      if (g && picked.includes(g.id)) { setPicked(p => p.filter(x => x !== g.id)); return; }
      return seatPicked(t.label, chair);
    }
    if (g) setPicked([g.id]);
  };

  const toggleVip = async g => {
    setErr("");
    try {
      await apiFetch(`/events/${eventId}/attendees/${g.id}`, { method: "PATCH", body: JSON.stringify({ vip: !g.vip }) });
      setMsg(g.vip ? `${g.name} is no longer marked VIP.` : `${g.name} is marked VIP.`);
      await load();
    } catch (e) { setErr(errorMessage(e, "That did not go through.")); }
  };

  const addTables = () =>
    write(`/events/${eventId}/tables`, { method: "POST", body: JSON.stringify({ count: addForm.count, seats: addForm.seats }) })
      .then(r => { if (r) { setAddOpen(false); setMsg(`${r.created} ${r.created === 1 ? "table" : "tables"} of ${addForm.seats} seats.`); } });

  const addNamed = () => {
    if (!namedForm.label.trim()) return;
    return write(`/events/${eventId}/tables`, { method: "POST", body: JSON.stringify(namedForm) })
      .then(r => { if (r) { setNamedForm({ label: "", seats: 8, sponsorName: "" }); setMsg("Added."); } });
  };

  const saveTable = () => {
    if (!editing) return;
    return write(`/events/${eventId}/tables/${editing.id}`, { method: "PUT", body: JSON.stringify(editing) })
      .then(r => { if (r) setEditing(null); });
  };

  // FIX-41: the one Remove. It asks once, saying how many guests go back to
  // Not seated, and Undo puts the table and those guests back as they were.
  const removeTable = t => removeOne({ kind: "table", id: t.id, onDone: load });

  const previewEveryone = () =>
    apiFetch(`/events/${eventId}/seat-everyone`, { method: "POST", body: JSON.stringify({}) })
      .then(setPlan).catch(e => setErr(errorMessage(e, "Could not work out a plan.")));

  const applyEveryone = () => {
    setPlan(null);
    return write(`/events/${eventId}/seat-everyone`, { method: "POST", body: JSON.stringify({ apply: true }) },
      { undoLabel: "Undo seating everyone" });
  };

  const doUndo = async () => {
    if (!undo) return;
    const u = undo; setUndo(null);
    // A removed table has to come back before its guests can sit at it again.
    if (u.restore && u.restore.label) {
      await write(`/events/${eventId}/tables`, { method: "POST",
        body: JSON.stringify({ label: u.restore.label, seats: u.restore.seats, sponsorName: u.restore.sponsorName || "" }) });
    }
    await write(`/events/${eventId}/seat`, { method: "POST", body: JSON.stringify({ moves: u.moves, withParty: false }) });
    setMsg("Put back.");
  };

  if (!data) return null;
  const guests = (data.guests || []).filter(g => g.status !== "cancelled");
  const tableRows = data.tables || [];
  // SWEEP-4: once the day has passed the chart is who came, and seating
  // anyone still unseated is not the job any more
  const today = orgTodayCivil();
  const past = !!(data.event && data.event.date && String(data.event.date).slice(0, 10) < today);
  const chart = seatingChart(data.guests || [], { tables: tableRows, cameOnly: past });
  const tags = nameTags(data.guests || []);
  const pickedGuests = guests.filter(g => picked.includes(g.id));
  // A party moves together, so the count the button shows is the count that
  // will actually move.
  const partyOf = ids => {
    const keys = new Set(ids);
    for (const g of guests) if (keys.has(g.id) && g.guest_of) keys.add(g.guest_of);
    return guests.filter(g => keys.has(g.id) || (g.guest_of && keys.has(g.guest_of)));
  };
  const movingParty = picked.length ? partyOf(picked) : [];

  const card = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 14, padding: "16px 18px", marginBottom: 14 };
  const label = { fontSize: 10, fontWeight: 800, color: T.ink3 };
  const btn = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 8, padding: "6px 12px", fontSize: 12, fontWeight: 700, color: T.ink, cursor: "pointer" };
  const go = { ...btn, background: T.greenDk, border: "none", color: T.onFill };
  const inp = { background: T.bg, border: "1px solid " + T.bg3, borderRadius: 8, padding: "7px 10px", color: T.ink, fontSize: 12.5, outline: "none", fontFamily: "inherit" };

  const print = (title, rows) => {
    const w = window.open("", "_blank");
    if (!w) { sayOnScreen({ ok: false, sentence: "Your browser blocked the print window. Allow pop-ups for Steward and try again." }); return; }
    w.document.write(`<title>${title}</title><style>
      body{font-family:var(--font-sans);color:#0F1A12;padding:28px}
      h1{font-family:Georgia,serif;font-weight:400;font-size:26px;margin:0 0 4px}
      .sub{color:#5a554f;font-size:13px;margin-bottom:22px}
      .t{break-inside:avoid;margin-bottom:18px}
      .t h2{font-size:14px;margin:0 0 6px;letter-spacing:.06em;text-transform:uppercase;color:#5a554f}
      .t div{font-size:14px;line-height:1.7}
      .tag{border:1px solid #d4cfc6;border-radius:10px;padding:16px 18px;margin:0 8px 8px 0;display:inline-block;width:250px;break-inside:avoid}
      .tag b{display:block;font-size:19px;font-family:Georgia,serif;font-weight:400}
      .tag span{font-size:12px;color:#5a554f}
    </style>${rows}`);
    w.document.close(); w.focus(); w.print();
  };
  // PARITY-4: THE CHART AND THE LIST PRINT FROM THIS PAGE, not a popup: the
  // sheet below is mounted into <body>, hidden on screen, and is the only thing
  // print media shows. One page for the room, then a guest-by-table list.
  const printSheet = kind => {
    setPrinting(kind);
    setTimeout(() => { try { window.print(); } catch { /* the sheet is still there for the browser's own Print */ } }, 80);
  };
  // A name tag carries a name and the table to find, and nothing else: a badge
  // that prints somebody's giving level is a badge that tells the room what
  // they gave.
  const printTags = () => print(`${data.event.name} name tags`,
    tags.map(t => `<div class="tag"><b>${t.name}</b><span>${t.table || "Please see the desk"}</span></div>`).join(""));

  // THE PRINT BUTTONS SAY WHY THEY ARE OFF. Printing a chart with no tables on
  // it produced a blank page, which reads as a broken button.
  const chartWhy = !guests.length ? "There are no guests to print yet."
    : !chart.tables.length ? "There are no tables yet, so there is no chart to print."
    : chart.seated === 0 ? "Nobody has a seat yet, so the chart would be empty."
    : null;
  const tagsWhy = !guests.length ? "There are no guests to print tags for yet." : null;

  const registrationUrl = data.event && data.event.public_slug
    ? `${window.location.origin}/e/${encodeURIComponent(data.event.public_slug)}` : null;

  // ── THE TWO EMPTY STATES ────────────────────────────────────────────────
  if (!guests.length && reading) return <div data-testid="ev-seating" style={card}><div style={{ ...label, marginBottom: 10 }}>Tables and seating</div><div data-testid="ev-seating-updating" style={{ fontSize: 13, color: T.ink3 }}>Updating…</div></div>;
  if (!guests.length) {
    return (
      <div data-testid="ev-seating" style={card}>
        <div style={{ ...label, marginBottom: 10 }}>Tables and seating</div>
        <div data-testid="ev-seating-empty-guests" style={{ fontSize: 14, fontWeight: 700, color: T.ink, marginBottom: 4 }}>No guests yet.</div>
        <div style={{ fontSize: 13, color: T.ink3, lineHeight: 1.6, marginBottom: 14, maxWidth: 420 }}>
          Guests show up here once people register or you add them.
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button data-testid="ev-add-guest" onClick={() => {
            const panel = document.querySelector('[data-testid="ev-guest-panel"]') || document.querySelector('[data-testid="ev-attendees"]');
            if (panel) panel.scrollIntoView({ behavior: "smooth", block: "center" });
            setMsg("Add a guest in the panel on the right.");
          }} style={go}>Add a guest</button>
          {registrationUrl
            ? <button data-testid="ev-share-reg" onClick={() => {
                navigator.clipboard?.writeText(registrationUrl).then(() => setMsg("The registration link is on your clipboard."),
                  () => setMsg(registrationUrl));
              }} style={btn}>Share the registration page</button>
            : <span style={{ fontSize: 12, color: T.ink3, alignSelf: "center" }}>
                Give this event a public page (below) to take registrations.
              </span>}
        </div>
        {msg && <div role="status" style={{ fontSize: 12.5, color: T.ink3, marginTop: 10 }}>{msg}</div>}
      </div>
    );
  }

  const TableAdder = ({ testid }) => (
    <div data-testid={testid} style={{ background: T.bg, border: "1px solid " + T.bg3, borderRadius: 11, padding: "12px 14px" }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <span style={{ fontSize: 12.5, color: T.ink }}>How many</span>
        <input data-testid="ev-tables-count" type="number" min="1" max="60" value={addForm.count}
          onChange={e => setAddForm(f => ({ ...f, count: e.target.value }))} style={{ ...inp, width: 68 }} aria-label="How many tables" />
        <span style={{ fontSize: 12.5, color: T.ink }}>seats each</span>
        <input data-testid="ev-tables-seats" type="number" min="1" max="60" value={addForm.seats}
          onChange={e => setAddForm(f => ({ ...f, seats: e.target.value }))} style={{ ...inp, width: 68 }} aria-label="Seats at each table" />
        <button data-testid="ev-tables-add" onClick={addTables} disabled={busy} style={go}>Add tables</button>
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 10 }}>
        <input value={namedForm.label} onChange={e => setNamedForm(f => ({ ...f, label: e.target.value }))}
          placeholder="Or name one: Sponsor table, Smith Co." style={{ ...inp, flex: "1 1 220px" }} aria-label="Name one table" />
        <input type="number" min="1" max="60" value={namedForm.seats}
          onChange={e => setNamedForm(f => ({ ...f, seats: e.target.value }))} style={{ ...inp, width: 68 }} aria-label="Seats" />
        <input value={namedForm.sponsorName} onChange={e => setNamedForm(f => ({ ...f, sponsorName: e.target.value }))}
          placeholder="Held for (optional)" style={{ ...inp, width: 150 }} aria-label="Held for" />
        <button onClick={addNamed} disabled={busy || !namedForm.label.trim()} style={btn}>Add</button>
      </div>
    </div>
  );

  if (!chart.tables.length) {
    return (
      <div data-testid="ev-seating" style={card}>
        <div style={{ ...label, marginBottom: 10 }}>Tables and seating</div>
        <div data-testid="ev-seating-empty-tables" style={{ fontSize: 14, fontWeight: 700, color: T.ink, marginBottom: 4 }}>
          You have {guests.length} {guests.length === 1 ? "guest" : "guests"} and no tables yet.
        </div>
        <div style={{ fontSize: 13, color: T.ink3, lineHeight: 1.6, marginBottom: 14, maxWidth: 440 }}>
          Lay the room out first. Ten tables of eight is the usual shape for a gala.
        </div>
        <TableAdder testid="ev-tables-adder" />
        {err && <div role="alert" style={{ fontSize: 12.5, color: T.ink, marginTop: 10 }}>{err}</div>}
        {msg && <div role="status" style={{ fontSize: 12.5, color: T.ink3, marginTop: 10 }}>{msg}</div>}
      </div>
    );
  }

  // ── THE CHART ───────────────────────────────────────────────────────────
  const openTables = chart.tables.filter(t => seatFit({ table: t, party: Math.max(1, movingParty.length) }).ok);

  return (
    <div data-testid="ev-seating" style={card}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
        <div style={label}>Tables and seating</div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {!past && <button onClick={previewEveryone} disabled={busy || !chart.unseated.length}
            data-testid="ev-seat-everyone"
            title={chart.unseated.length ? undefined : "Everybody already has a seat."}
            style={{ ...btn, opacity: chart.unseated.length ? 1 : 0.45, cursor: chart.unseated.length ? "pointer" : "not-allowed" }}>
            Seat everyone
          </button>}
          <button onClick={chartWhy ? undefined : () => printSheet("chart")} data-testid="ev-print-chart"
            disabled={!!chartWhy} title={chartWhy || undefined}
            style={{ ...btn, opacity: chartWhy ? 0.45 : 1, cursor: chartWhy ? "not-allowed" : "pointer" }}>Print the chart</button>
          <button onClick={chartWhy ? undefined : () => printSheet("list")} data-testid="ev-print-list"
            disabled={!!chartWhy} title={chartWhy || undefined}
            style={{ ...btn, opacity: chartWhy ? 0.45 : 1, cursor: chartWhy ? "not-allowed" : "pointer" }}>Print guests by table</button>
          <button onClick={tagsWhy ? undefined : printTags} data-testid="ev-print-tags"
            disabled={!!tagsWhy} title={tagsWhy || undefined}
            style={{ ...btn, opacity: tagsWhy ? 0.45 : 1, cursor: tagsWhy ? "not-allowed" : "pointer" }}>Print name tags</button>
        </div>
      </div>
      <div style={{ fontSize: 13, color: T.ink3, marginBottom: 4 }} data-testid="ev-seating-sentence">{chart.sentence}</div>
      {(chartWhy || tagsWhy) && (
        <div data-testid="ev-print-why" style={{ fontSize: 12, color: T.ink3, marginBottom: 8 }}>{chartWhy || tagsWhy}</div>
      )}
      <div style={{ fontSize: 12, color: T.ink3, marginBottom: 12 }}>
        Tap a guest, then tap an empty chair (or Seat at). On a computer you can also drag a name onto a chair or a table.
        A brass ring is a VIP; a green chair is somebody already through the door.
      </div>
      <style>{`
        .ev-table-long { grid-column: span 2; }
        @media (max-width: 760px) { .ev-seating-grid { grid-template-columns: minmax(0,1fr) !important; } .ev-room { grid-template-columns: minmax(0,1fr) !important; } .ev-table-long { grid-column: auto !important; } }
        .ev-print-sheet { display: none; }
        @media print {
          body > *:not(.ev-print-sheet) { display: none !important; }
          .ev-print-sheet { display: block !important; }
        }
      `}</style>
      {printing && createPortal(<SeatingPrintSheet kind={printing} event={data.event} chart={chart} />, document.body)}

      {err && <div role="alert" style={{ fontSize: 12.5, color: T.ink, marginBottom: 8 }}>{err}</div>}
      {msg && <div role="status" style={{ fontSize: 12.5, color: T.ink3, marginBottom: 8, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <span>{msg}</span>
        {undo && <button data-testid="ev-undo" onClick={doUndo} style={{ ...btn, padding: "4px 10px" }}>{undo.label}</button>}
      </div>}

      {/* THE PLAN, BEFORE IT TOUCHES ANYTHING. A chart somebody has worked on
          for an hour is not a thing to rearrange without asking. */}
      {plan && (
        <div data-testid="ev-plan" style={{ background: T.bg, border: "1px solid " + alpha(T.greenDk, "40"), borderRadius: 11, padding: "12px 14px", marginBottom: 12 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: T.ink, marginBottom: 6 }}>{plan.sentence}</div>
          <div style={{ maxHeight: 160, overflowY: "auto", fontSize: 12.5, color: T.ink, lineHeight: 1.7, marginBottom: 8 }}>
            {plan.moves.map(m => <div key={m.attendeeId}>{m.name} to {m.table}</div>)}
            {plan.refused.map((r, i) => (
              <div key={"r" + i} style={{ color: T.brassText }}>{r.name} ({r.size}): {r.reason}</div>
            ))}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button data-testid="ev-plan-apply" onClick={applyEveryone} disabled={!plan.moves.length} style={go}>Seat them</button>
            <button onClick={() => setPlan(null)} style={btn}>Leave it as it is</button>
          </div>
        </div>
      )}

      {/* SEAT AT… the tables that have room for everyone picked. */}
      {picked.length > 0 && (
        <div data-testid="ev-seat-bar" style={{ background: T.bg2, border: "1px solid " + T.bg3, borderRadius: 11, padding: "10px 12px", marginBottom: 12 }}>
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <span style={{ fontSize: 12.5, color: T.ink, fontWeight: 700 }}>
              {movingParty.length} {movingParty.length === 1 ? "guest" : "guests"} picked
              {movingParty.length > picked.length ? " (a party moves together)" : ""}
            </span>
            <button data-testid="ev-seat-at" onClick={() => setSeatMenu(v => !v)} aria-expanded={seatMenu} style={go}>Seat at…</button>
            <button onClick={() => seatPicked("")} style={btn}>Not seated</button>
            {pickedGuests.length === 1 && (
              <button data-testid="ev-vip-toggle" onClick={() => toggleVip(pickedGuests[0])} aria-pressed={!!pickedGuests[0].vip}
                style={{ ...btn, borderColor: T.gold500 }}>{pickedGuests[0].vip ? "Not VIP" : "Mark VIP"}</button>
            )}
            <span style={{ fontSize: 12, color: T.ink3 }}>or tap an empty chair</span>
            <button onClick={() => { setPicked([]); setSeatMenu(false); }} style={{ ...btn, border: "none", background: "transparent", color: T.ink3 }}>Clear</button>
          </div>
          {seatMenu && (
            <div data-testid="ev-seat-menu" role="menu" style={{ marginTop: 10, display: "flex", gap: 6, flexWrap: "wrap" }}>
              {openTables.length === 0
                ? <span style={{ fontSize: 12.5, color: T.brassText }}>
                    No table has {movingParty.length} {movingParty.length === 1 ? "seat" : "seats"} open together. Add a table or make one bigger.
                  </span>
                : openTables.map(t => (
                    <button key={t.label} role="menuitem" onClick={() => seatPicked(t.label)} style={btn}>
                      {t.label} · {t.open} open
                    </button>
                  ))}
            </div>
          )}
        </div>
      )}

      <div className="ev-seating-grid" style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,3fr)", gap: 12 }}>
        {/* NOT SEATED, at the side, because the people without a seat are the
            ones this screen exists to find. */}
        <div data-testid="ev-unseated" onDragOver={e => e.preventDefault()} onDrop={() => drag && move(drag, "")}
          style={{ background: T.white, border: "1.5px dashed " + T.bg3, borderRadius: 11, padding: "10px 12px", minHeight: 96, alignSelf: "start", minWidth: 0 }}>
          <div style={{ fontSize: 11.5, fontWeight: 800, color: T.ink3, marginBottom: 6 }}>{past ? "Came, no seat recorded" : "Not seated"} · {chart.unseated.length}</div>
          {chart.unseated.length === 0 && <div style={{ fontSize: 12.5, color: T.ink3, fontStyle: "italic" }}>{past ? "Everybody who came had a seat." : "Everybody has a seat."}</div>}
          {chart.unseated.map(g => (
            <GuestChip key={g.id} g={g} picked={picked.includes(g.id)}
              onToggle={() => setPicked(p => p.includes(g.id) ? p.filter(x => x !== g.id) : [...p, g.id])}
              onDragStart={() => setDrag(g.id)} onDragEnd={() => setDrag(null)} />
          ))}
        </div>

        {/* PARITY-4 · THE ROOM. Each table drawn as it stands, round or long,
            with its chairs round it. A chair is a button: drop a name on it,
            or pick a name and tap it. The table itself takes a drop too, for
            "anywhere at this table". */}
        <div data-testid="ev-room" className="ev-room" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(250px,1fr))", gap: 10, alignContent: "start", minWidth: 0 }}>
          {chart.tables.map(t => (
            <div key={t.label} data-testid="ev-table" data-table-full={t.full ? "1" : "0"} data-shape={t.shape}
              className={t.shape === "long" && t.capacity > 8 ? "ev-table-long" : undefined}
              onDragOver={e => e.preventDefault()} onDrop={() => drag && move(drag, t.label)}
              style={{ background: T.bg, border: "1px solid " + (t.full ? T.gold500 : T.bg3), borderRadius: 11, padding: "10px 12px", minHeight: 96, minWidth: 0 }}>
              {editing && editing.id === t.id ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <input value={editing.label} onChange={e => setEditing(v => ({ ...v, label: e.target.value }))} style={inp} aria-label="Table name" />
                  <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                    <span style={{ fontSize: 11.5, color: T.ink3 }}>Seats</span>
                    <input type="number" min="1" max="60" value={editing.seats}
                      onChange={e => setEditing(v => ({ ...v, seats: e.target.value }))} style={{ ...inp, width: 64 }} aria-label="Seats" />
                    <select value={editing.shape || "round"} onChange={e => setEditing(v => ({ ...v, shape: e.target.value }))} style={inp} aria-label="Shape">
                      <option value="round">Round</option>
                      <option value="long">Long</option>
                    </select>
                  </div>
                  <input value={editing.sponsorName || ""} onChange={e => setEditing(v => ({ ...v, sponsorName: e.target.value }))}
                    placeholder="Held for (optional)" style={inp} aria-label="Held for" />
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button onClick={saveTable} disabled={busy} style={{ ...go, padding: "5px 10px" }}>Save</button>
                    <button onClick={() => setEditing(null)} style={{ ...btn, padding: "5px 10px" }}>Cancel</button>
                    <button data-testid="ev-table-delete" onClick={() => { setEditing(null); removeTable(t); }}
                      style={{ ...btn, padding: "5px 10px", color: T.terraText, marginLeft: "auto" }}>Remove</button>
                  </div>
                </div>
              ) : (
                <>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 6, marginBottom: 6 }}>
                    <div data-testid="ev-table-head" style={{ fontSize: 11.5, fontWeight: 800, color: t.full ? T.brassText : T.ink }}>
                      {t.sentence}{t.shape === "long" ? " · long" : ""}
                    </div>
                    {t.id && <button onClick={() => setEditing({ id: t.id, label: t.label, seats: t.capacity, sponsorName: t.sponsorName || "", shape: t.shape })}
                      aria-label={`Edit ${t.label}`}
                      style={{ background: "none", border: "none", color: T.ink3, fontSize: 11, cursor: "pointer", padding: 0 }}>Edit</button>}
                  </div>
                  {t.sponsorName && <div style={{ fontSize: 11, color: T.brassText, marginBottom: 4 }}>Held for {t.sponsorName}</div>}
                  <TableDrawing t={t} picked={picked} busy={busy}
                    onChair={(chair, g) => tapChair(t, chair, g)}
                    onCentre={() => { if (picked.length) seatPicked(t.label); }}
                    onDropChair={chair => { if (drag) move(drag, t.label, chair); }}
                    onDragGuest={id => setDrag(id)} onDragEnd={() => setDrag(null)} />
                  {t.seats.length === 0 && <div style={{ fontSize: 12.5, color: T.ink3, fontStyle: "italic" }}>Empty</div>}
                  {t.places.map((g, i) => g && (
                    <GuestChip key={g.id} g={g} chair={i < t.capacity ? i + 1 : null} picked={picked.includes(g.id)}
                      onToggle={() => setPicked(p => p.includes(g.id) ? p.filter(x => x !== g.id) : [...p, g.id])}
                      onDragStart={() => setDrag(g.id)} onDragEnd={() => setDrag(null)} />
                  ))}
                  {!t.declared && (
                    <div style={{ fontSize: 10.5, color: T.brassText, marginTop: 4 }}>From an older chart. Edit to give it seats.</div>
                  )}
                </>
              )}
            </div>
          ))}
        </div>
      </div>

      <div style={{ marginTop: 12 }}><TableAdder testid="ev-tables-adder" /></div>
    </div>
  );
}

// ── PARITY-4 · ONE TABLE, DRAWN ───────────────────────────────────────────
// A round table is a circle with its chairs round it; a long table is a
// rectangle with chairs down both sides, numbered along the top and then the
// bottom. Every chair is a 44px button (the phone tap target), labelled for a
// screen reader with the table, the chair and who is on it.
function chairInitials(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return ((parts[0][0] || "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}
function TableDrawing({ t, picked, busy, onChair, onCentre, onDropChair, onDragGuest, onDragEnd }) {
  const n = Math.max(1, t.capacity);
  let w, h, spots, centre;
  if (t.shape === "long") {
    const top = Math.ceil(n / 2), bottom = n - top;
    const step = CHAIR + 6;
    w = Math.max(top, bottom, 1) * step + 12;
    const tableTop = CHAIR + 6, tableH = 52;
    h = tableTop + tableH + 6 + CHAIR;
    spots = [];
    for (let i = 0; i < top; i++) spots.push({ x: 6 + i * step, y: 0 });
    for (let i = 0; i < bottom; i++) spots.push({ x: 6 + i * step, y: tableTop + tableH + 6 });
    centre = { left: 4, top: tableTop, width: w - 8, height: tableH, radius: 8 };
  } else {
    const r = Math.max(70, Math.ceil((n * (CHAIR + 4)) / (2 * Math.PI)));
    w = h = 2 * r + CHAIR;
    spots = [];
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
      spots.push({ x: r + r * Math.cos(a), y: r + r * Math.sin(a) });
    }
    const d = Math.max(64, 2 * r - CHAIR - 14);
    centre = { left: (w - d) / 2, top: (h - d) / 2, width: d, height: d, radius: "50%" };
  }
  return (
    <div style={{ display: "flex", justifyContent: "safe center", margin: "4px 0 8px", overflowX: "auto" }}>
      <div data-testid="ev-table-drawing" style={{ position: "relative", width: w, height: h, flexShrink: 0 }}>
        <button type="button" data-testid="ev-table-centre" onClick={onCentre} disabled={busy}
          aria-label={`${t.label}, ${t.over ? `${t.count} seated at ${t.capacity} seats, ${t.over} over` : `${t.count} of ${t.capacity} seats`}${picked.length ? ". Seat the picked guests here" : ""}`}
          style={{ position: "absolute", left: centre.left, top: centre.top, width: centre.width, height: centre.height,
                   borderRadius: centre.radius, background: T.white, border: "1.5px solid " + (t.full ? T.gold500 : T.bg3),
                   display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
                   font: "inherit", color: T.ink, cursor: picked.length ? "pointer" : "default", padding: 4 }}>
          <span style={{ fontSize: 12.5, fontWeight: 800, lineHeight: 1.2, textAlign: "center" }}>{t.label}</span>
          <span style={{ fontSize: 11, color: t.full ? T.brassText : T.ink3 }}>{t.fill}</span>
        </button>
        {spots.map((p, i) => {
          const g = t.places[i] || null;
          const isPicked = g && picked.includes(g.id);
          const inside = isIn(g);
          return (
            <button key={i} type="button" data-testid="ev-chair" data-chair={i + 1} data-filled={g ? "1" : "0"}
              draggable={!!g} onDragStart={() => g && onDragGuest(g.id)} onDragEnd={onDragEnd}
              onDragOver={e => { e.preventDefault(); e.stopPropagation(); }}
              onDrop={e => { e.preventDefault(); e.stopPropagation(); onDropChair(i + 1); }}
              onClick={() => onChair(i + 1, g)} disabled={busy}
              title={g ? `${g.name}${g.vip ? " (VIP)" : ""}` : `Chair ${i + 1}, empty`}
              aria-label={`${t.label}, chair ${i + 1}: ${g ? g.name + (g.vip ? ", VIP" : "") + (inside ? ", checked in" : "") : "empty"}`}
              aria-pressed={!!isPicked}
              style={{ position: "absolute", left: p.x, top: p.y, width: CHAIR, height: CHAIR, borderRadius: "50%",
                       boxSizing: "border-box", padding: 0, font: "inherit", cursor: "pointer",
                       fontSize: g ? 12 : 10.5, fontWeight: g ? 800 : 600,
                       background: g ? (inside ? T.greenDk : T.bg2) : T.white,
                       color: g ? (inside ? T.onFill : T.ink) : T.ink3,
                       border: g ? (g.vip ? "3px solid " + T.gold500 : "1.5px solid " + T.bg3) : "1.5px dashed " + T.bg3,
                       boxShadow: isPicked ? "0 0 0 3px " + T.greenLine : "none" }}>
              {g ? chairInitials(g.name) : i + 1}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ── PARITY-4 · THE PRINTED SHEETS ─────────────────────────────────────────
// "chart": the whole room on one landscape page, every table with its chairs
// numbered and named. "list": every guest A to Z with the table and chair to
// find, which is what the person at the door actually reads from. Only what
// the screen shows is printed: names, tables, chairs, VIP and dietary notes,
// never a giving level.
function SeatingPrintSheet({ kind, event, chart }) {
  const day = event && event.date ? displayDate(event.date) : "";
  const many = chart.tables.length > 12;
  const rows = [];
  for (const t of chart.tables) t.places.forEach((g, i) => { if (g) rows.push({ g, table: t.label, chair: i < t.capacity ? i + 1 : null }); });
  for (const g of chart.unseated) rows.push({ g, table: "Not seated", chair: null });
  rows.sort((a, b) => String(a.g.name).localeCompare(String(b.g.name)));
  const ink = "#0F1A12", grey = "#5a554f";
  return (
    <div className="ev-print-sheet" data-testid="ev-print-sheet" data-kind={kind}
      style={{ fontFamily: "var(--font-sans)", color: ink, background: T.white, padding: 0 }}>
      <style>{kind === "chart" ? "@page { size: landscape; margin: 10mm; }" : "@page { size: portrait; margin: 12mm; }"}</style>
      <div style={{ fontFamily: "var(--font-serif)", fontSize: 22, marginBottom: 2 }}>{event && event.name}</div>
      <div style={{ fontSize: 11, color: grey, marginBottom: 10 }}>
        {day}{day ? " · " : ""}{kind === "chart" ? chart.sentence : `${rows.length} guests, A to Z, with the table and chair to find.`}
      </div>
      {kind === "chart" ? (
        <div style={{ display: "grid", gridTemplateColumns: `repeat(${many ? 6 : 4}, minmax(0,1fr))`, gap: 8 }}>
          {chart.tables.map(t => (
            <div key={t.label} style={{ border: "1px solid #d4cfc6", borderRadius: t.shape === "long" ? 4 : 14, padding: "6px 8px", breakInside: "avoid" }}>
              <div style={{ fontSize: many ? 9.5 : 11, fontWeight: 800, marginBottom: 3 }}>
                {t.label} <span style={{ fontWeight: 400, color: grey }}>· {t.fill}{t.shape === "long" ? " · long" : ""}</span>
              </div>
              {t.places.slice(0, Math.max(t.capacity, t.places.length)).map((g, i) => (
                <div key={i} style={{ fontSize: many ? 8 : 9.5, lineHeight: 1.35, color: g ? ink : "#b9b2a6" }}>
                  {i + 1}. {g ? g.name : "open"}{g && g.vip ? " (VIP)" : ""}{g && g.dietary ? ` · ${g.dietary}` : ""}
                </div>
              ))}
            </div>
          ))}
          {chart.unseated.length > 0 && (
            <div style={{ border: "1px dashed #d4cfc6", borderRadius: 4, padding: "6px 8px" }}>
              <div style={{ fontSize: many ? 9.5 : 11, fontWeight: 800, marginBottom: 3 }}>Not yet seated · {chart.unseated.length}</div>
              {chart.unseated.map(g => <div key={g.id} style={{ fontSize: many ? 8 : 9.5, lineHeight: 1.35 }}>{g.name}</div>)}
            </div>
          )}
        </div>
      ) : (
        <div style={{ columnCount: 2, columnGap: 24 }}>
          {rows.map(r => (
            <div key={r.g.id} style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 10.5, lineHeight: 1.6, borderBottom: "1px solid #ece8e1", breakInside: "avoid" }}>
              <span>{r.g.name}{r.g.vip ? " (VIP)" : ""}</span>
              <span style={{ color: grey, whiteSpace: "nowrap" }}>{r.table}{r.chair ? `, chair ${r.chair}` : ""}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── item 5 · CHECK-IN, AT THE DOOR ────────────────────────────────────────
// The kiosk shape VOL-1 built, for a guest list: type a few letters, tap the
// name, and they are in. It is deliberately one big list and one big box,
// because it is used standing up, on a phone, by somebody holding a pen.
//
// PARITY-4: SCAN WITH THE PHONE'S OWN CAMERA. The browser's BarcodeDetector
// reads the EVENTS-2 ticket QR (shared/passCode.js) straight off the camera,
// and the string goes to the server whole: the signature, the org and the
// ticket are checked there, never here. Where a browser has no detector, the
// code box below still takes a typed or Bluetooth-scanned code, and the name
// search still checks anybody in. The answer is a colour as well as words:
// emerald for in, brass for "already in", plain for anything else.
//
// FIX-26: Safari and Firefox have no BarcodeDetector, and most door
// volunteers hold an iPhone. Where it is missing, jsQR (pure JavaScript, no
// network fetch) reads the same frames. It is imported only when the camera
// is started on this screen, so no other screen downloads it. The detector it
// stands in for keeps the same shape: detect(video) -> [{ rawValue }].
async function jsqrDetector() {
  const mod = await import("jsqr");
  const jsQR = mod.default || mod;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  return {
    async detect(video) {
      const w = video && video.videoWidth, h = video && video.videoHeight;
      if (!w || !h || !ctx) return [];
      // A ticket fills the middle of the frame; 640 wide reads it and keeps
      // each look well under the 250ms between looks on an older phone.
      const scale = Math.min(1, 640 / w);
      canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const hit = jsQR(img.data, img.width, img.height, { inversionAttempts: "dontInvert" });
      return hit && hit.data ? [{ rawValue: hit.data }] : [];
    },
  };
}

export function EventKiosk({ eventId }) {
  const [data, setData] = useState(null);
  const [term, setTerm] = useState("");
  const [msg, setMsg] = useState("");
  const [code, setCode] = useState("");
  const [result, setResult] = useState(null);      // { tone: "in"|"again"|"no", title, sentence }
  const [view, setView] = useState("all");          // "all" | "in": the count opens the rows behind it
  const [listOpen, setListOpen] = useState(false);   // EVENTS-3: the full list folds under the search
  const [camOn, setCamOn] = useState(false);
  const [camErr, setCamErr] = useState("");
  const [walkins, setWalkins] = useState([]);
  const [walkGuestOf, setWalkGuestOf] = useState("");   // CONNECT-1
  const [walkEmail, setWalkEmail] = useState("");   // EVENTS-4: a new walk-in is matched on file by email first
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const detectorRef = useRef(null);
  const lastRef = useRef({ code: "", at: 0 });
  const handleRef = useRef(null);
  const codeBoxRef = useRef(null);

  const [load, reading] = useLatestLoad(() => apiFetch(`/events/${eventId}/kiosk`), setData);   // FLOWS-10 item 3 (lib/eventRows.js)
  const rowsRev = useEventRowsRev(eventId);
  useEffect(() => { load(); }, [eventId, rowsRev]);   // eslint-disable-line react-hooks/exhaustive-deps

  const show = (r, fallback) => {
    if (r && r.ok) {
      setResult({ tone: "in", title: "Checked in", sentence: r.sentence || fallback });
      try { navigator.vibrate && navigator.vibrate(60); } catch { /* not every phone */ }
    } else if (r && (r.already || r.reason === "already_in")) {
      setResult({ tone: "again", title: "Already checked in", sentence: r.sentence });
      try { navigator.vibrate && navigator.vibrate([60, 80, 60]); } catch { /* not every phone */ }
    } else {
      setResult({ tone: "no", title: "Not checked in", sentence: (r && r.sentence) || fallback || "That code did not read." });
    }
  };

  // THE ONE HANDLER a code arrives at, from the camera or from the code box.
  // The same code seen twice inside three seconds is the camera still looking
  // at the same ticket, not a second scan, so it is ignored.
  const handleCode = async (raw, { fromCamera = false } = {}) => {
    const c = String(raw || "").trim();
    if (!c) return;
    const now = Date.now();
    if (fromCamera && lastRef.current.code === c && now - lastRef.current.at < 3000) return;
    lastRef.current = { code: c, at: now };
    try {
      const r = await apiFetch(`/events/${eventId}/scan`, { method: "POST", body: JSON.stringify({ code: c }) });
      show(r, "In.");
      if (r && r.ok) eventRowsChanged(eventId);
    } catch (e) { setResult({ tone: "no", title: "Not checked in", sentence: errorMessage(e, "That code did not read.") }); }
  };
  handleRef.current = handleCode;

  const stopCamera = () => {
    const s = streamRef.current;
    if (s && s.getTracks) s.getTracks().forEach(tr => { try { tr.stop(); } catch { /* already stopped */ } });
    streamRef.current = null;
    setCamOn(false);
  };

  const startCamera = async () => {
    setCamErr("");
    const Detector = typeof window !== "undefined" ? window.BarcodeDetector : null;
    if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)) {
      setCamErr("This browser cannot open the camera. Type or paste the code below, or find the guest by name.");
      if (codeBoxRef.current) codeBoxRef.current.focus();
      return;
    }
    try {
      // The built-in reader where there is one (Chrome, Android); jsQR where
      // there is not (Safari on every iPhone, Firefox).
      let supported = [];
      try { supported = Detector && Detector.getSupportedFormats ? await Detector.getSupportedFormats() : []; } catch { supported = []; }
      detectorRef.current = Detector && supported.includes("qr_code")
        ? new Detector({ formats: ["qr_code"] })
        : await jsqrDetector();
    } catch {
      setCamErr("The code reader did not load. Check the connection and try again, or type the code below, or find the guest by name.");
      return;
    }
    try {
      streamRef.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
      setCamOn(true);
    } catch {
      setCamErr("The camera did not open. Allow the camera for this site, or type the code below, or find the guest by name.");
    }
  };

  // While the camera is on: show it, and look for a code four times a second.
  useEffect(() => {
    if (!camOn) return undefined;
    const v = videoRef.current;
    if (v && streamRef.current) {
      try { v.srcObject = streamRef.current; } catch { /* an older browser */ }
      const p = v.play && v.play();
      if (p && p.catch) p.catch(() => {});
    }
    let stopped = false;
    let timer = null;
    const tick = async () => {
      if (stopped) return;
      try {
        const found = await detectorRef.current.detect(v);
        const hit = found && found.find(f => f && f.rawValue);
        if (hit && handleRef.current) await handleRef.current(hit.rawValue, { fromCamera: true });
      } catch { /* no frame yet */ }
      if (!stopped) timer = setTimeout(tick, 250);
    };
    timer = setTimeout(tick, 250);
    return () => { stopped = true; clearTimeout(timer); };
  }, [camOn]);
  useEffect(() => () => stopCamera(), []);

  const scanTyped = () => { const c = code; setCode(""); return handleCode(c); };

  const tap = async (g) => {
    setMsg("");
    try {
      const r = await checkInOnTheDay(`/events/${eventId}/check-in`, { attendeeId: g.id });
      if (!r) { setMsg("Nothing was recorded. Check them in on the day."); return; }
      show(r, `${g.name} is in.`); if (r.ok) eventRowsChanged(eventId);
    } catch (e) { setMsg(errorMessage(e, "That did not go through.")); }
  };
  const undoIn = async (g) => {
    try {
      const r = await apiFetch(`/events/${eventId}/check-in`, { method: "POST", body: JSON.stringify({ attendeeId: g.id, undo: true }) });
      setResult(null); setMsg(r.sentence); eventRowsChanged(eventId);
    } catch (e) { setMsg(errorMessage(e, "That did not go through.")); }
  };

  // WALK-INS. Somebody at the door who is not on the list: find them in the
  // people already on file (one person record), or add the name as typed, and
  // check them in in the same tap.
  const q = term.trim().toLowerCase();
  useEffect(() => {
    if (q.length < 2) { setWalkins([]); return undefined; }
    let live = true;
    const t = setTimeout(() => {
      apiFetch(`/donors?search=${encodeURIComponent(q)}&limit=5`)
        .then(r => { if (live) setWalkins((r && r.donors) || []); })
        .catch(() => { if (live) setWalkins([]); });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [q]);

  const addWalkIn = async ({ donorId, name, email }) => {
    setMsg("");
    try {
      const r = await addGuests(eventId, { ...(donorId ? { donorIds: [donorId] } : { name, ...(email ? { email } : {}) }), ...(walkGuestOf ? { guestOfDonorId: walkGuestOf } : {}) });
      if (!r) return;
      const id = r && r.ids && r.ids[0];
      if (!id) { setMsg("They are already on the list. Find them by name above."); return; }
      const c = await checkInOnTheDay(`/events/${eventId}/check-in`, { attendeeId: id });
      if (!c) { setMsg("They are on the list. Nothing else was recorded; check them in on the day."); eventRowsChanged(eventId); return; }
      show(c, "In.");
      setTerm(""); setWalkGuestOf(""); setWalkEmail("");
      eventRowsChanged(eventId);
    } catch (e) { setMsg(errorMessage(e, "That did not go through.")); }
  };

  if (!data) return null;
  const guests = data.guests || [];
  // EVENTS-3: checked in and expected are the event page's Came and
  // Registered, by party (a household once); the people are in the sentence.
  const inCount = data.checkedIn ?? guests.filter(isIn).length;
  const expected = data.expected ?? guests.length;
  const base = view === "in" ? guests.filter(isIn) : guests;
  // EVENTS-4 item 3: the search reads the invited too, by name or email, before
  // it offers Add (server/events/doorSearch.js); the count and list stay Registered.
  const others = data.others || { invited: [], waiting: [] };
  const hit = g => (g.name || "").toLowerCase().includes(q) || (!!g.email && g.email.toLowerCase().includes(q));
  const shown = q ? [...base, ...(view === "in" ? [] : others.invited)].filter(hit) : base;
  const waitingHits = q.length >= 2 ? others.waiting.filter(hit) : [];
  const onList = new Set([...guests, ...others.invited].map(g => g.donor_id).filter(Boolean));
  // FIX-27 Part 6: a guest the name search has picked out (one match, not yet
  // in) is SELECTED, and Check checks them in. Check is ready the moment a
  // guest is selected or a code is typed, never only after something else.
  const notIn = shown.filter(g => !isIn(g));
  const picked = q && notIn.length === 1 ? notIn[0] : null;
  const canCheck = !!code.trim() || !!picked;
  const submitCheck = () => (code.trim() ? scanTyped() : picked ? tap(picked).then(() => setTerm("")) : null);
  const offList = walkins.filter(d => !onList.has(d.id));
  const tones = {
    in: { background: T.greenDk, color: T.onFill, border: T.greenDk },
    again: { background: T.gold500, color: T.onBrass, border: T.gold500 },
    no: { background: T.bg, color: T.ink, border: T.bg3 },
  };
  const big = { border: "none", borderRadius: 10, padding: "12px 16px", fontSize: 15, fontWeight: 800, fontFamily: "inherit", cursor: "pointer", minHeight: 48 };

  return (
    <div data-testid="ev-kiosk" id={`ev-kiosk-${eventId}`} style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 14, padding: "16px 18px", marginBottom: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
        <div style={{ fontSize: 10, fontWeight: 800, color: T.ink3 }}>Check-in</div>
        {/* THE LIVE COUNT, and it opens: tap it for the people behind it. */}
        <button type="button" data-testid="ev-kiosk-count" onClick={() => setView(v => (v === "in" ? "all" : "in"))}
          aria-pressed={view === "in"} title="Checked in of everybody expected. Tap for the list."
          style={{ background: view === "in" ? T.wash : T.white, border: "1.5px solid " + T.greenLine, borderRadius: 999,
                   padding: "8px 14px", fontFamily: "inherit", cursor: "pointer", color: T.ink, minHeight: 44 }}>
          {reading ? <span data-testid="ev-kiosk-updating" style={{ fontSize: 13 }}>Updating…</span> : <>
          <span style={{ fontSize: 18, fontWeight: 800, color: T.greenText, fontVariantNumeric: "tabular-nums" }}>{inCount}</span>
          <span style={{ fontSize: 13 }}> of {expected} checked in{data.early ? ` · ${data.early} marked in early` : ""}</span></>}
        </button>
      </div>
      <div style={{ fontSize: 12, color: T.ink3, marginBottom: 10 }} data-testid="ev-kiosk-sentence">
        {data.sentence} Checked in counts everybody marked in, at the door or as attending; expected is everybody who said they were coming or came.
      </div>

      {/* EVENTS-3: the door search is the page. Who is at the door types a name
          (or scans); the whole list is folded under it, open on request. */}
      <input data-testid="ev-kiosk-search" value={term} onChange={e => setTerm(e.target.value)} placeholder="Find a guest or a walk-in by name"
        onKeyDown={e => { if (e.key === "Enter" && picked) { e.preventDefault(); submitCheck(); } }}
        aria-label="Find a guest or a walk-in by name"
        style={{ width: "100%", boxSizing: "border-box", border: "2px solid " + T.greenLine, borderRadius: 12, padding: "14px 16px", fontSize: 18, fontFamily: "inherit", color: T.ink, marginBottom: 10 }} />
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        {!camOn
          ? <button type="button" data-testid="ev-kiosk-camera" onClick={startCamera} style={{ ...big, flex: "1 1 160px", background: T.greenDk, color: T.onFill }}>Scan</button>
          : <button type="button" data-testid="ev-kiosk-camera-stop" onClick={stopCamera} style={{ ...big, flex: "1 1 160px", background: T.white, color: T.ink, border: "1.5px solid " + T.bg3 }}>Stop the camera</button>}
      </div>
      {camOn && (
        <div style={{ position: "relative", borderRadius: 12, overflow: "hidden", background: T.inkFill, marginBottom: 10, aspectRatio: "4 / 3", maxHeight: 360 }}>
          <video ref={videoRef} data-testid="ev-kiosk-video" playsInline muted autoPlay
            style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
          <div aria-hidden="true" style={{ position: "absolute", inset: "18%", border: "3px solid " + T.white, borderRadius: 14, opacity: 0.85 }} />
          <div style={{ position: "absolute", left: 0, right: 0, bottom: 8, textAlign: "center", color: T.onFill, fontSize: 13, fontWeight: 700 }}>
            Hold the ticket's code in the square
          </div>
        </div>
      )}
      {camErr && <div role="status" data-testid="ev-kiosk-camera-why" style={{ fontSize: 13, color: T.ink, background: T.bg, border: "1px solid " + T.bg3, borderRadius: 10, padding: "10px 12px", marginBottom: 10 }}>{camErr}</div>}

      {result && (
        <div role="status" aria-live="polite" data-testid="ev-kiosk-result" data-tone={result.tone}
          style={{ ...tones[result.tone], border: "1px solid " + tones[result.tone].border, borderRadius: 12, padding: "14px 16px", marginBottom: 10 }}>
          <div style={{ fontSize: 18, fontWeight: 800, marginBottom: 2 }}>{result.title}</div>
          <div data-testid="ev-kiosk-scan-msg" style={{ fontSize: 14.5, fontWeight: 600, lineHeight: 1.45 }}>{result.sentence}</div>
        </div>
      )}

      {/* The code box: a Bluetooth scanner or a scanner app types into it, and
          a code can be pasted or typed. Same handler as the camera. */}
      <form onSubmit={e => { e.preventDefault(); submitCheck(); }} style={{ display: "flex", gap: 6, marginBottom: 10 }}>
        <input ref={codeBoxRef} data-testid="ev-kiosk-scan" value={code} onChange={e => setCode(e.target.value)}
          placeholder="Or type the code on the ticket" autoComplete="off" aria-label="Ticket or member card code"
          style={{ flex: 1, minWidth: 0, boxSizing: "border-box", border: "1.5px solid " + T.bg3, borderRadius: 10, padding: "12px 14px", fontSize: 16, fontFamily: "inherit", color: T.ink }} />
        <button type="submit" disabled={!canCheck} data-testid="ev-kiosk-scan-go"
          aria-label={picked && !code.trim() ? `Check in ${picked.name}` : "Check the code"}
          style={{ ...big, background: picked && !code.trim() ? T.greenDk : T.white, color: picked && !code.trim() ? T.onFill : T.ink, border: "1.5px solid " + (picked && !code.trim() ? T.greenLine : T.bg3), cursor: canCheck ? "pointer" : "not-allowed", opacity: canCheck ? 1 : 0.5 }}>
          {picked && !code.trim() ? "Check in" : "Check"}</button>
      </form>

      {msg && <div role="status" style={{ fontSize: 13, color: T.ink, marginBottom: 8 }}>{msg}</div>}
      {view === "in" && (
        <div data-testid="ev-kiosk-in-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 6 }}>
          <span style={{ fontSize: 12.5, fontWeight: 800, color: T.ink }}>Checked in · {base.length} {base.length === 1 ? "guest" : "guests"}</span>
          <button type="button" onClick={() => setView("all")} style={{ background: "none", border: "none", color: T.greenText, fontWeight: 700, fontSize: 12.5, cursor: "pointer", minHeight: 44 }}>Show everyone</button>
        </div>
      )}
      {!q && view !== "in" && !listOpen ? (
        <button type="button" data-testid="ev-kiosk-show-all" onClick={() => setListOpen(true)}
          style={{ background: "none", border: "none", padding: "6px 0", minHeight: 44, color: T.greenText, fontWeight: 700, fontSize: 13.5, cursor: "pointer", fontFamily: "inherit" }}>
          {/* the list is one row per person; when a household makes the
              parties above fewer, say people, as the sentence does */}
          Show all {guests.length.toLocaleString("en-US")} {guests.length === expected ? (guests.length === 1 ? "guest" : "guests") : (guests.length === 1 ? "person" : "people")}</button>
      ) : (
      <div data-own-scroll="pick-list" style={{ maxHeight: 360, overflowY: "auto" }}>
        {!q && view !== "in" && (
          <button type="button" data-testid="ev-kiosk-hide-all" onClick={() => setListOpen(false)}
            style={{ background: "none", border: "none", padding: "0 0 6px", color: T.greenText, fontWeight: 700, fontSize: 12.5, cursor: "pointer", fontFamily: "inherit" }}>Fold the list</button>
        )}
        {shown.slice(0, 200).map(g => (
          <div key={g.id} style={{ display: "flex", gap: 6, marginBottom: 6 }}>
            <div role="button" tabIndex={0} data-testid="ev-kiosk-row" data-selected={picked && picked.id === g.id ? "1" : undefined}
              onClick={() => tap(g)} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); tap(g); } }}
              style={{ flex: 1, minWidth: 0, textAlign: "left", background: isIn(g) ? T.wash : T.white,
                       border: (picked && picked.id === g.id ? "2px solid " + T.greenLine : "1px solid " + T.bg3), borderRadius: 10, padding: "11px 13px", minHeight: 48,
                       cursor: "pointer", fontFamily: "inherit", display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
              <span style={{ fontSize: 14.5, color: T.ink, fontWeight: 600, overflowWrap: "anywhere" }}>
                {/* FIX-27 Part 6: the name opens their person; the rest of the row checks them in. */}
                {g.donor_id
                  ? <RecordLink to={donorHref(g.donor_id)} data-testid="ev-kiosk-name" style={{ textDecoration: "underline dotted", textUnderlineOffset: 3 }}>{g.name}</RecordLink>
                  : g.name}{g.vip ? <span style={{ color: T.brassText, fontWeight: 800 }}> · VIP</span> : null}
              </span>
              <span style={{ fontSize: 12, color: isIn(g) ? T.greenText : T.ink3 }}>
                {g.onList && !isIn(g) ? <span data-testid="ev-kiosk-invited">{g.onList === "declined" ? "Said no" : "Invited, not registered"} · </span> : null}
                {isIn(g) ? "In" : g.table_label || "No seat"}{isIn(g) && g.table_label ? ` · ${g.table_label}` : ""}{g.dietary ? ` · ${g.dietary}` : ""}
              </span>
            </div>
            {isIn(g) && (
              <button type="button" onClick={() => undoIn(g)} aria-label={`Undo check-in for ${g.name}`}
                style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 10, padding: "0 12px", fontSize: 12, color: T.ink3, cursor: "pointer", fontFamily: "inherit", minHeight: 48 }}>Undo</button>
            )}
          </div>
        ))}
        {!shown.length && <div style={{ fontSize: 13, color: T.ink3, marginBottom: 6 }}>{view === "in" && !q ? "Nobody is checked in yet." : "Nobody by that name on the list."}</div>}
      </div>
      )}
      {q.length >= 2 && <KioskWalkIn term={term} guests={guests} waitingHits={waitingHits} offList={offList} addWalkIn={addWalkIn}
        walkGuestOf={walkGuestOf} setWalkGuestOf={setWalkGuestOf} walkEmail={walkEmail} setWalkEmail={setWalkEmail} />}
    </div>
  );
}

// ── Event Detail ────────────────────────────────────────────────────────────
function EventDetail({ eventId, onClose, onEventUpdated }) {
  useEffect(() => { if (typeof window !== "undefined") window.scrollTo(0, 0); }, [eventId]);   // PROFILE-2 Part 1
  // SWEEP-4: a failed save says so on the page; it was a browser alert()
  const [actErr, setActErr] = useState("");
  const [event, setEvent] = useState(null);
  const [loading, setLoading] = useState(true);
  const [editingStatus, setEditingStatus] = useState(null);
  const [savingAtt, setSavingAtt] = useState(null);
  const [notes, setNotes] = useState("");
  const [notesSaving, setNotesSaving] = useState(false);
  const [notesSaved, setNotesSaved] = useState(false);
  const [donorSearch, setDonorSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [addingDonors, setAddingDonors] = useState(false);
  const [guestForm, setGuestForm] = useState({ name: "", email: "", guestOfDonorId: "" });
  const [addingGuest, setAddingGuest] = useState(false);
  const [addMode, setAddMode] = useState("directory");
  const [showFollowUp, setShowFollowUp] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState({});
  const [editSaving, setEditSaving] = useState(false);
  // EVENTS-1 — the rows behind a report figure, opened over the detail.
  const [detailRows, setDetailRows] = useState(null);
  const [giftFor, setGiftFor] = useState(null);   // GIFTS-1: { person } for Record a gift

  // FLOWS-8/FLOWS-10 (W-1112-Volunteers-01X): the newest read wins and an older one landing last never puts the
  // old guest list back (lib/eventRows.js useLatestLoad); while it is on its way the header says "Updating…".
  const [reload, reading, setReading] = useLatestLoad(() => apiFetch(`/events/${eventId}`), d => { if (d) { setEvent(d); setNotes(d.notes || ""); } setLoading(false); });

  const rowsRev = useEventRowsRev(eventId);
  useEffect(() => { reload(); }, [eventId, rowsRev]);

  // FLOWS-8 (W-1112-Volunteers-21): a save that never answers (the connection
  // dropped between the browser and Steward) stops waiting, says so, and the
  // row goes back to what is saved; it never sits on "Saving…".
  const patchAttendee = async (attId, patch) => {
    setSavingAtt(attId); setActErr("");
    try {
      const updated = await withinWrite(apiFetch(`/events/${eventId}/attendees/${attId}`, {
        method: "PATCH", body: JSON.stringify(patch),
      }));
      setEvent(ev => ({
        ...ev,
        attendees: ev.attendees.map(a => a.id === attId ? { ...a, ...updated } : a),
      }));
      eventRowsChanged(eventId);
    } catch(e) { setActErr((e && e.sentence) || errorMessage(e, "That did not save.")); reload(); }
    setSavingAtt(null);
  };


  const saveNotes = async () => {
    setNotesSaving(true);
    try {
      await apiFetch(`/events/${eventId}`, {
        method: "PUT",
        body: JSON.stringify({ ...event, notes, eventType: event.event_type }),
      });
      setNotesSaved(true);
      setTimeout(() => setNotesSaved(false), 2000);
    } catch { }
    setNotesSaving(false);
  };

  const addFromDirectory = async () => {
    if (!selectedIds.size) return;
    setAddingDonors(true);
    try {
      if (!(await addGuests(eventId, { donorIds: [...selectedIds] }))) { setSelectedIds(new Set()); setAddingDonors(false); return; }   // FLOWS-3 (W-1108-Volunteers-23X): No leaves nobody checked
      setSelectedIds(new Set());
      setDonorSearch("");
      setReading(true); eventRowsChanged(eventId);   // FLOWS-10 item 3: "Updating…" until the re-read lands, never the old count between
      if (onEventUpdated) onEventUpdated();
    } catch(e) { setActErr(errorMessage(e, "That did not save.")); }
    setAddingDonors(false);
  };

  const addGuest = async () => {
    if (!guestForm.name.trim()) return;
    setAddingGuest(true);
    try {
      if (!(await newGuestOrOnFile(guestForm.name))) { setAddMode("directory"); setDonorSearch(guestForm.name.trim()); setAddingGuest(false); return; }   // FLOWS-8 (W-20)
      if (!(await addGuests(eventId, guestForm))) { setAddingGuest(false); return; }
      setGuestForm({ name: "", email: "", guestOfDonorId: "" });
      setReading(true); eventRowsChanged(eventId);
      if (onEventUpdated) onEventUpdated();
    } catch(e) { setActErr(errorMessage(e, "That did not save.")); }
    setAddingGuest(false);
  };

  const saveEdit = async () => {
    if (!amountsOk(editForm.cost, editForm.revenue, editForm.goalAmount)) return; setEditSaving(true);
    try {
      const updated = await apiFetch(`/events/${eventId}`, {
        method: "PUT", body: JSON.stringify(editForm),
      });
      setEvent(ev => ({ ...ev, ...updated }));
      setEditing(false);
      if (onEventUpdated) onEventUpdated();
    } catch(e) { setActErr(errorMessage(e, "That did not save.")); }
    setEditSaving(false);
  };

  // SCALE-2: the directory picker asks the server for people as she types
  // (name or email), rather than filtering a whole-org list held in memory.
  // Enough rows are asked for that forty remain after the people already here.
  const attendeeCount = (event?.attendees || []).filter(a => a.donor_id).length;
  // FLOWS-8 (W-1112-Volunteers-20): everyone on file, by the Donors list's own person search.
  const [pickedPeople, pickPending, pickFailed] = usePeoplePicker(donorSearch, { match: "person", limit: 40 + attendeeCount, emptyToo: true });   // FLOWS-10 items 2, 3
  if (loading || !event) return (
    <div style={{ position: "fixed", inset: 0, zIndex: 300, background: T.inkFill, display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div style={{ color: "rgba(240,237,230,0.7)", fontSize: 13 }}>Loading…</div>
    </div>
  );

  const t = EVENT_TYPES[event.event_type] || EVENT_TYPES.other;
  const confirmedCount = event.attendees?.filter(a => a.status === "confirmed").length || 0;
  const dayAhead = !event.date_unknown && !!event.date && String(event.date).slice(0, 10) > orgTodayCivil();   // FIX-73 item 6: Came is 0 until the day (numbers/events.js), so a row marked in before it says "Marked in early"
  const attendedCount = dayAhead ? 0 : event.attendees?.filter(a => a.status === "attended").length || 0;
  const totalCount = event.attendees?.length || 0;
  // FIX-59: received for the event is the gifts themselves (numbers.eventsRaised), never amounts typed onto guest rows.
  const totalGifts = event.money ? Number(event.money.received) || 0 : 0;

  const existingDonorIds = new Set((event.attendees || []).filter(a => a.donor_id).map(a => a.donor_id));
  const filteredDonors = pickedPeople.filter(d => !existingDonorIds.has(d.id));

  const INP_DARK = { background: T.inkFill, border: "1px solid "+T.green650, borderRadius: 8, padding: "8px 10px", color: T.inkInverse, fontSize: 13, outline: "none", fontFamily: "inherit", boxSizing: "border-box", width: "100%" };

  return (
    // PROFILE-2 Part 1: the event page is the page, in the content area, and
    // the window scrolls it. It was a fixed panel over the whole screen whose
    // two columns each scrolled on their own.
    <div className="page-takeover" data-testid="event-detail" data-event-id={event.id} style={{ position: "relative", background: T.inkFill, display: "flex", flexDirection: "column" }}>
      {actErr && <div role="alert" data-testid="ev-action-error" onClick={() => setActErr("")}
        style={{ position: "fixed", bottom: 20, left: "50%", transform: "translateX(-50%)", zIndex: 400, background: T.white, color: T.ink, border: "1px solid " + T.bg3,
                 borderRadius: 10, padding: "10px 16px", boxShadow: T.shadow, fontSize: 13, maxWidth: "90vw", cursor: "pointer" }}>{actErr}</div>}
      {/* Header */}
      <div style={{ background: T.inkFill, borderBottom: "1px solid "+T.bgElevated, padding: "14px 24px", display: "flex", alignItems: "center", gap: 14, flexShrink: 0, flexWrap: "wrap" }}>
        <button onClick={onClose} style={{ background: "transparent", border: "1px solid "+T.green650, borderRadius: 8, padding: "6px 12px", color: "rgba(240,237,230,0.7)", fontSize: 12, cursor: "pointer", flexShrink: 0 }}>
          ← Back
        </button>
        {/* SWEEP-4: the name keeps at least 200px; on a phone the buttons wrap below it */}
        <div style={{ flex: "1 1 200px", minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <div style={{ fontSize: 20, fontWeight: 700, color: T.inkInverse, fontFamily: "var(--font-serif)", lineHeight: 1.2 }}>{event.name}</div>
            <TypeBadge type={event.event_type} />
            <StatusBadge event={event} small onDark />
          </div>
          <div style={{ fontSize: 12, color: "rgba(240,237,230,0.7)", marginTop: 3 }}>
            {event.date_unknown ? "Date not known: the import's file did not give it" : fmtDate(event.date)}{civil(event.end_date) && civil(event.end_date) !== civil(event.date) ? ` – ${fmtDate(event.end_date)}` : ""}{event.location ? ` · ${event.location}` : ""}
            {event.seats && <span data-testid="ev-seats-left" data-reading={reading || addingDonors || addingGuest || savingAtt ? "1" : "0"} title="Places on the guest list that haven't declined, against the event's capacity."> · {reading || addingDonors || addingGuest || savingAtt ? "Updating…" : event.seats.sentence}</span>}
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, flexShrink: 0, flexWrap: "wrap" }}>
          {/* PARITY-4: the door, one tap from the top on a phone. */}
          <button data-testid="ev-open-checkin" onClick={() => {
            const k = document.getElementById(`ev-kiosk-${eventId}`);
            if (k) k.scrollIntoView({ behavior: "smooth", block: "start" });
          }} style={{ background: T.greenDk, border: "none", borderRadius: 8, padding: "7px 14px", color: T.onFill, fontSize: 12, fontWeight: 700, cursor: "pointer", minHeight: 36 }}>
            Check-in
          </button>
          <button data-testid="ev-record-gift" onClick={() => setGiftFor({ person: null })}
            style={{ background: T.bgElevated, border: "1px solid "+T.green650, borderRadius: 8, padding: "7px 14px", color: T.inkInverse, fontSize: 12, fontWeight: 600, cursor: "pointer" }}>Record a gift</button>
          <LettersButton eventId={event.id} testid="ev-letters" style={{ background: T.bgElevated, border: "1px solid "+T.green650, borderRadius: 8, padding: "7px 14px", color: T.inkInverse, fontSize: 12, fontWeight: 600, cursor: "pointer" }} />
          <button data-testid="ev-edit" onClick={() => { setEditing(true); setEditForm(eventEditForm(event)); }}
            style={{ background: T.bgElevated, border: "1px solid "+T.green650, borderRadius: 8, padding: "7px 14px", color: T.inkInverse, fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
            Edit event
          </button>
          <EventRemoveButton event={event} onArchived={a => { setEvent(ev => ({ ...ev, archived_at: a })); if (onEventUpdated) onEventUpdated(); }}
            onDeleted={() => { if (onEventUpdated) onEventUpdated(); onClose(); }} />
        </div>
      </div>

      {/* Body */}
      <div className="event-detail-body" style={{ flex: 1, display: "grid", gridTemplateColumns: "minmax(0,1.5fr) minmax(0,1fr)" }}>

        {/* LEFT */}
        <div style={{ minWidth: 0, padding: "20px 20px 32px 24px", display: "flex", flexDirection: "column", gap: 20, borderRight: "1px solid "+T.bgElevated }}>

          {/* ── EVENTS-1 · THE THREE PANELS ────────────────────────────
              The report first, because the morning after is when this screen
              is opened most; then the seating; then the door. */}
          <div>
            <EventReport eventId={eventId} onOpenRows={async (key, label, sentence) => {
              try {
                const r = await apiFetch(`/events/${eventId}/rows?rows=${key}`);
                setDetailRows({ ...r, label, sentence, eventName: event.name });
              } catch { setDetailRows({ label, sentence, eventName: event.name, donors: [], count: 0 }); }
            }} />
            <EventSeating eventId={eventId} />
            <EventVolunteerTeam eventId={eventId} initial={event.volunteerTeam || null} />
            <EventKiosk eventId={eventId} />
            <EventPageEditor eventId={eventId} event={event} />
            <div style={{ marginTop: 14 }}><EventTicketTypes eventId={eventId} initial={event.levels} paymentsConnected={event.payments_connected} onChanged={() => eventRowsChanged(eventId)} /></div>
            <EventAuction eventId={eventId} />
          </div>

          {/* FIX-59: the Invited / Confirmed / Attended / No Show tiles are gone.
              "Invited" counted every row, declined included, beside a
              Registered that does not; After the event says each of these
              once, with its sentence and its rows. */}

          {/* Revenue vs Cost */}
          {(parseFloat(event.cost) > 0 || parseFloat(event.revenue) > 0 || totalGifts > 0) && (() => {
            const totalRev = totalGifts || parseFloat(event.revenue) || 0;
            const cost = parseFloat(event.cost) || 0;
            const net = totalRev - cost;
            const maxVal = Math.max(totalRev, cost, 1);
            return (
              <div style={{ background: T.bgElevated, border: "1px solid "+T.green650, borderRadius: 14, padding: "16px 18px" }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: "rgba(240,237,230,0.7)", marginBottom: 12 }}>Received against cost</div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {/* SWEEP-4: four colours: cost is brass, never terracotta */}
                  {[["Received", totalRev, T.greenText], ["Cost", cost, T.brassText]].map(([lbl, val, col]) => (
                    <div key={lbl} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <div style={{ width: 60, fontSize: 11, color: "rgba(240,237,230,0.7)", textAlign: "right", flexShrink: 0 }}>{lbl}</div>
                      <div style={{ flex: 1, height: 16, background: T.inkFill, borderRadius: 4, overflow: "hidden" }}>
                        <div style={{ height: "100%", width: `${val > 0 ? Math.max((val / maxVal) * 100, 4) : 0}%`, background: col, borderRadius: 4, transition: "width 0.4s" }} />
                      </div>
                      <div style={{ width: 72, fontSize: 11, fontWeight: 700, color: T.inkInverse, textAlign: "right", flexShrink: 0 }}>{fmtFull(val)}</div>
                    </div>
                  ))}
                </div>
                <div style={{ marginTop: 10, paddingTop: 10, borderTop: "1px solid "+T.green650, display: "flex", justifyContent: "flex-end", gap: 8, alignItems: "center" }}>
                  <span style={{ fontSize: 11, color: "rgba(240,237,230,0.7)" }}>Net</span>
                  <span style={{ fontSize: 15, fontWeight: 800, color: net >= 0 ? T.inkInverse : T.gold500, fontFamily: "var(--font-serif)" }}>{net >= 0 ? "+" : ""}{fmtFull(net)}</span>
                </div>
                <div style={{ fontSize: 11, color: "rgba(240,237,230,0.7)", marginTop: 6, lineHeight: 1.5 }}>Received is the gifts that came in for this event. A pledge counts here once it is paid.</div>
              </div>
            );
          })()}

          {/* Notes */}
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: "rgba(240,237,230,0.7)", marginBottom: 8 }}>
              Notes {notesSaved && <span style={{ color: T.greenText, fontSize: 10, fontWeight: 600, marginLeft: 6 }}>Saved ✓</span>}
            </div>
            <textarea
              value={notes}
              onChange={e => setNotes(e.target.value)}
              onBlur={saveNotes}
              rows={4}
              placeholder="Event notes, debrief, next steps…"
              style={{ ...INP_DARK, resize: "vertical", lineHeight: 1.6 }}
            />
          </div>

          {/* Attendee table */}
          <div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: "rgba(240,237,230,0.7)" }}>Attendees ({totalCount})</div>
              {/* WIRE-1: the guest list as a group by rule, kept up to date. */}
              {totalCount > 0 && (
                <SaveAsGroup name={`${event.name} guests`} rules={{ registeredEvent: event.id }} label="Save these guests as a group" testid="event-save-group"
                  style={{ background: "transparent", color: T.inkInverse, border: "1px solid " + T.green650, fontSize: 11, fontWeight: 700 }} />
              )}
              {attendedCount > 0 && (
                <button onClick={() => setShowFollowUp(true)} style={{ background: T.bgElevated, border: "1px solid "+T.green650, borderRadius: 8, padding: "5px 12px", color: T.gold500, fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
                  Follow-up tasks
                </button>
              )}
            </div>

            {/* Bulk mark attended */}
            {confirmedCount > 0 && (
              <button onClick={async () => {
                const confirmed = event.attendees.filter(a => a.status === "confirmed");
                for (const a of confirmed) await patchAttendee(a.id, { status: "attended" });
              }} style={{ background: T.wash, border: "1px solid "+alpha(T.greenDk, "44"), borderRadius: 8, padding: "6px 12px", color: T.greenText, fontSize: 11, fontWeight: 700, cursor: "pointer", marginBottom: 10 }}>
                ✓ Mark all confirmed as attended
              </button>
            )}

            {event.attendees?.length === 0 ? (
              <div style={{ fontSize: 13, color: "rgba(240,237,230,0.7)", fontStyle: "italic", padding: "16px 0" }}>No attendees yet. Add guests from the panel on the right.</div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
                {/* Table header */}
                <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1.4fr) minmax(0,1fr) 80px 90px 80px 32px", gap: 6, padding: "6px 10px", borderRadius: 8, background: T.inkFill }}>
                  {["Name", "Email", "Stage", "Status", "Gift", ""].map(h => (
                    <div key={h} style={{ fontSize: 10, fontWeight: 700, color: "rgba(240,237,230,0.7)" }}>{h}</div>
                  ))}
                </div>
                {event.attendees.map(a => (
                  <div key={a.id} style={{ display: "grid", gridTemplateColumns: "minmax(0,1.4fr) minmax(0,1fr) 80px 90px 80px 32px", gap: 6, padding: "8px 10px", borderRadius: 8, background: T.bgElevated, border: "1px solid "+T.green650, alignItems: "center" }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: T.inkInverse, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.name}</div>
                    <div style={{ fontSize: 11, color: "rgba(240,237,230,0.7)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.email || "No email"}</div>
                    <div data-testid="ev-att-label"><AttendeeLabel a={a} /></div>
                    <div>
                      {savingAtt === a.id ? (
                        <span style={{ fontSize: 11, color: "rgba(240,237,230,0.7)" }}>Saving…</span>
                      ) : editingStatus === a.id ? (
                        <select
                          value={a.status}
                          onChange={async e => {
                            setEditingStatus(null);
                            await patchAttendee(a.id, { status: e.target.value });
                          }}
                          onBlur={() => setEditingStatus(null)}
                          autoFocus
                          style={{ background: T.inkFill, border: "1px solid "+T.green650, borderRadius: 6, padding: "3px 6px", color: T.inkInverse, fontSize: 11, outline: "none", cursor: "pointer" }}
                        >
                          {Object.keys(ATT_LABELS).map(s => <option key={s} value={s}>{ATT_LABELS[s]}</option>)}
                        </select>
                      ) : (
                        <button onClick={() => setEditingStatus(a.id)} style={{ background: "none", border: "none", padding: 0, cursor: "pointer" }}>
                          {dayAhead && isIn(a) ? <span data-testid="ev-att-early" style={{ fontSize: 11, fontWeight: 700, color: T.gold500 }}>Marked in early</span> : <AttBadge status={a.status} />}
                        </button>
                      )}
                    </div>
                    <div>
                      {/* FIX-59: what they gave for this event or pledged at it
                          (event-gave, per person), not an amount typed on the row. */}
                      {/* GIFTS-1: a guest who came says whether they gave ("Came, gave $250"). */}
                      <span data-testid="ev-att-given" title={event.givenSentence}
                        style={{ fontSize: 11, color: a.event_given ? T.greenText : "rgba(240,237,230,0.7)", fontWeight: a.event_given ? 700 : 400 }}>
                        {!dayAhead && isIn(a) ? (a.event_given ? `Came, gave ${fmtFull(a.event_given)}` : "Came, didn't give") : a.event_given ? fmtFull(a.event_given) : "None"}
                      </span>
                    </div>
                    <RemoveMenu kind="guest" id={a.id} label="⋯" onDone={reload}
                      items={[a.donor_id && { label: "Record a gift", onClick: () => setGiftFor({ person: { id: a.donor_id, name: a.name } }) }]} />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* RIGHT */}
        <div style={{ minWidth: 0, padding: "20px 24px 32px 20px", display: "flex", flexDirection: "column", gap: 20, background: T.inkFill }}>

          {/* FUNDRAISING-2: the "Event Stats" box is gone. It read amounts typed
              onto guest rows, so it said "Avg Gift: Not set" beside $45,340
              received; the night's story (After the event) says it from the
              gifts and pledges themselves. */}
          {/* Add attendees */}
          <div>
            <div style={{ fontSize: 10, fontWeight: 700, color: "rgba(240,237,230,0.7)", marginBottom: 10 }}>Add Attendees</div>

            {/* Toggle */}
            <div style={{ display: "flex", gap: 4, marginBottom: 12, background: T.bgElevated, borderRadius: 8, padding: 3 }}>
              {[["directory", "From Directory"], ["guest", "Add Guest"]].map(([mode, label]) => (
                <button key={mode} onClick={() => setAddMode(mode)} style={{ flex: 1, background: addMode === mode ? T.inkFill : "transparent", border: addMode === mode ? "1px solid "+T.green650 : "none", borderRadius: 6, padding: "5px 0", color: addMode === mode ? T.inkInverse : "rgba(240,237,230,0.7)", fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
                  {label}
                </button>
              ))}
            </div>

            {addMode === "directory" ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <input
                  value={donorSearch} onChange={e => setDonorSearch(e.target.value)}
                  placeholder="Search everyone…" aria-label="Search everyone on file" data-testid="ev-dir-search"
                  style={INP_DARK}
                />
                <div data-own-scroll="pick-list" style={{ maxHeight: 240, overflowY: "auto", display: "flex", flexDirection: "column", gap: 2 }}>
                  {filteredDonors.slice(0, 40).map(d => (
                    <button key={d.id} onClick={() => setSelectedIds(s => {
                      const n = new Set(s);
                      n.has(d.id) ? n.delete(d.id) : n.add(d.id);
                      return n;
                    })} style={{ display: "flex", alignItems: "center", gap: 8, background: selectedIds.has(d.id) ? T.wash : T.bgElevated, border: `1px solid ${selectedIds.has(d.id) ? T.greenLine : T.green650}`, borderRadius: 8, padding: "8px 10px", cursor: "pointer", textAlign: "left" }}>
                      <div style={{ width: 18, height: 18, borderRadius: 4, border: `2px solid ${selectedIds.has(d.id) ? T.greenLine : T.green650}`, background: selectedIds.has(d.id) ? T.greenDk : "transparent", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
                        {selectedIds.has(d.id) && <span style={{ color: T.onFill, fontSize: 10, lineHeight: 1 }}>✓</span>}
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 12, fontWeight: 600, color: T.inkInverse, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{d.name}</div>
                        {d.lastAmount > 0 && <div style={{ fontSize: 10, color: "rgba(240,237,230,0.7)" }}>Last gift: {fmtFull(d.lastAmount)}</div>}
                      </div>
                      {d.stage && <Pill label={stageName(d.stage)} color={SC[d.stage] || T.ink3} />}
                    </button>
                  ))}
                  {filteredDonors.length === 0 && <GuestPickerStatus pending={pickPending} failed={pickFailed} search={donorSearch} />}
                </div>
                {selectedIds.size > 0 && (
                  <button onClick={addFromDirectory} disabled={addingDonors} style={{ background: T.greenDk, border: "none", borderRadius: 8, padding: "9px", color: T.onFill, fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
                    {addingDonors ? "Adding…" : `Add ${selectedIds.size} ${selectedIds.size > 1 ? "people" : "person"} →`}
                  </button>
                )}
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <input value={guestForm.name} onChange={e => setGuestForm(f => ({ ...f, name: e.target.value }))} placeholder="Guest name *" style={INP_DARK} />
                <input value={guestForm.email} onChange={e => setGuestForm(f => ({ ...f, email: e.target.value }))} placeholder="Email (optional)" style={INP_DARK} />
                <GuestOfPicker guests={event.attendees || []} value={guestForm.guestOfDonorId} onChange={v => setGuestForm(f => ({ ...f, guestOfDonorId: v }))} style={INP_DARK} />
                <button onClick={addGuest} disabled={addingGuest || !guestForm.name.trim()} style={{ background: guestForm.name.trim() ? T.greenDk : T.bgElevated, border: "none", borderRadius: 8, padding: "9px", color: T.onFill, fontSize: 12, fontWeight: 700, cursor: guestForm.name.trim() ? "pointer" : "not-allowed" }}>
                  {addingGuest ? "Adding…" : "Add Guest →"}
                </button>
              </div>
            )}
          </div>

          {/* Follow-up tasks call-to-action */}
          {attendedCount > 0 && (
            <div style={{ background: T.bgElevated, border: "1px solid "+alpha(T.gold500, "44"), borderRadius: 14, padding: "14px 16px" }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: T.gold500, marginBottom: 8 }}>Follow-up tasks</div>
              <div style={{ fontSize: 12, color: "rgba(240,237,230,0.7)", marginBottom: 10 }}>{countLabel(attendedCount, "person", "people")} came. Make a task to thank each one; you'll see how many before anything is made.</div>
              <button onClick={() => setShowFollowUp(true)} style={{ background: T.wash, border: "1px solid "+alpha(T.gold500, "44"), borderRadius: 8, padding: "8px 14px", color: T.gold500, fontSize: 12, fontWeight: 700, cursor: "pointer", width: "100%" }}>
                Plan follow-up tasks
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Edit event modal */}
      {editing && (
        <Modal onClose={()=>setEditing(null)} width={480} zIndex={400} blur={false} padding={28}
          ariaLabel="Edit event">
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 20 }}>
              <div style={{ fontSize: 17, fontWeight: 800, color: T.ink }}>Edit Event</div>
              <button onClick={() => setEditing(false)} style={{ background: "none", border: "none", fontSize: 22, color: T.ink3, cursor: "pointer" }}>×</button>
            </div>
            {[
              ["name", "Event Name", "text"],
              ["date", "Date", "date"],
              ["startTime", "Starts at", "time"],
              ["endDate", "End Date", "date"],
              ["endTime", "Ends at", "time"],
              ["location", "Location", "text"],
              ["capacity", "Capacity", "number"],
              ["cost", "Cost ($)", "money"],
              ["revenue", "Revenue ($)", "money"],
              ["goalAmount", "Goal ($)", "money"],   // HONEST-11 item 2
            ].map(([k, lbl, type]) => (
              <div key={k} style={{ marginBottom: 12 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: T.ink3, marginBottom: 4 }}>{lbl}</div>
                {type === "money" ? <AmountInput aria-label={lbl} data-testid={"ev-edit-" + k} value={editForm[k] || ""} onChange={e => setEditForm(f => ({ ...f, [k]: e.target.value }))}
                  style={{ width: "100%", background: T.bg, border: "1px solid " + T.bg3, borderRadius: 8, padding: "9px 12px", fontSize: 13, color: T.ink, outline: "none", fontFamily: "inherit", boxSizing: "border-box" }}
                />
                  : <input type={type} aria-label={lbl} data-testid={"ev-edit-" + k} value={editForm[k] || ""} onChange={e => setEditForm(f => ({ ...f, [k]: e.target.value }))}
                  style={{ width: "100%", background: T.bg, border: "1px solid " + T.bg3, borderRadius: 8, padding: "9px 12px", fontSize: 13, color: T.ink, outline: "none", fontFamily: "inherit", boxSizing: "border-box" }}
                />}
              </div>
            ))}
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: T.ink3, marginBottom: 4 }}>Status</div>
              <select value={editForm.status || "upcoming"} onChange={e => setEditForm(f => ({ ...f, status: e.target.value }))}
                style={{ width: "100%", background: T.bg, border: "1px solid " + T.bg3, borderRadius: 8, padding: "9px 12px", fontSize: 13, color: T.ink, outline: "none", cursor: "pointer", boxSizing: "border-box" }}>
                <option value="upcoming">Upcoming</option>
                <option value="completed">Completed</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
              <button onClick={saveEdit} disabled={editSaving} style={{ flex: 1, background: T.greenDk, border: "none", borderRadius: 10, padding: "12px", color: T.onFill, fontSize: 14, fontWeight: 700, cursor: "pointer" }}>
                {editSaving ? "Saving…" : "Save Changes"}
              </button>
              <button onClick={() => setEditing(false)} style={{ background: T.bg, border: "none", borderRadius: 10, padding: "12px 16px", color: T.ink3, fontSize: 13, cursor: "pointer" }}>Cancel</button>
            </div>
          </div>
        </Modal>
      )}

      {showFollowUp && (
        <FollowUpModal
          eventId={eventId}
          onDone={() => setShowFollowUp(false)}
          onClose={() => setShowFollowUp(false)}
        />
      )}

      {/* The rows behind a report figure. Same SQL as the figure. */}
      {giftFor && <RecordGiftDialog person={giftFor.person} eventId={eventId} title={giftFor.person ? `Record a gift from ${giftFor.person.name}` : "Record a gift"}
        onClose={() => setGiftFor(null)} testid="ev-gift" />}{/* STALE-1: the gift's write names this event, and every panel hears it (lib/changes.js) */}
      {detailRows && (
        <Modal onClose={() => setDetailRows(null)} width={620}
          title={`${detailRows.label} · ${detailRows.count}`}>
          <p style={{ fontSize: 13, color: T.ink3, lineHeight: 1.6, marginTop: 0 }}>{detailRows.sentence}</p>
          <div style={{ maxHeight: 360, overflowY: "auto" }} data-testid="ev-report-rows">
            {(detailRows.donors || []).map((r, i) => (
              <div key={(r.id || r.donor_id || "") + i} style={{ padding: "8px 0", borderBottom: "1px solid " + T.bg3, display: "flex", gap: 10, justifyContent: "space-between" }}>
                <span style={{ fontSize: 13.5, color: T.ink, fontWeight: 600 }}>{r.name}</span>
                <span style={{ fontSize: 12.5, color: T.ink3, whiteSpace: "nowrap" }}>
                  {r.amount != null ? fmtFull(Number(r.amount)) : ""}
                  {r.level_name ? ` · ${r.level_name}` : ""}
                  {r.table_label ? ` · ${r.table_label}` : ""}
                </span>
              </div>
            ))}
            {!(detailRows.donors || []).length && <div style={{ fontSize: 13, color: T.ink3 }}>Nobody yet.</div>}
          </div>
        </Modal>
      )}
    </div>
  );
}

// ── Main Events Component ───────────────────────────────────────────────────
export function Events({ data, isReadOnly }) {
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState(() => (urlParam("events", "list") === "auctions" ? "auctions" : "upcoming"));   // NAV-1 (menu)
  // FIX-14 Part 5: an event is /app/events?event=<id>, so a fresh tab opens
  // on it, and opening or closing one here moves the address bar with it.
  // FIX-60: ?eventId=<id> (the name tabHref takes) opens it too.
  const [selectedId, setSelectedIdRaw] = useState(() => urlParam("events", "event") || urlParam("events", "eventId"));
  const goUrl = useUrlWriter();
  const setSelectedId = id => { setSelectedIdRaw(id); goUrl(tabHref("events", id ? { eventId: id } : undefined)); };
  const [showNew, setShowNew] = useState(false);
  const [addTarget, setAddTarget] = useState(null);
  // EVENTS-1 item 1 — every number on a card opens its rows.
  const [rowsPanel, setRowsPanel] = useState(null);
  const openRows = async (event, key, label, sentence) => {
    try {
      const r = await apiFetch(`/events/${event.id}/rows?rows=${key}`);
      setRowsPanel({ ...r, label, sentence, eventName: event.name });
    } catch { setRowsPanel({ label, sentence, eventName: event.name, donors: [], count: 0 }); }
  };

  const listSeq = useRef(0);   // FLOWS-8 (W-1112-Volunteers-01X): the newest read of the list wins
  const reload = async () => {
    const t = ++listSeq.current;
    try {
      const rows = await apiFetch("/events");
      if (t !== listSeq.current) return;
      setEvents(Array.isArray(rows) ? rows : []);
    } catch { }
    if (t === listSeq.current) setLoading(false);
  };

  // STALE-1: a gift for any event, made anywhere, moves its card's Raised. FRESH-2: one place (lib/liveRead.js).
  useEffect(() => { reload(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  useLive("events.list", ["event", "gift"], () => { reload(); });

  // SWEEP-4, MOPUP-1: today is the org's day, not London's: at 8pm in New York an event
  // tonight moved to Past.
  const today = orgTodayCivil();
  const filtered = events.filter(e => {
    const tab = eventTab(e, today);   // ATLAS-25: shared/eventStatus.js, the rule Atlas counts by
    if (filter === "archived") return tab === "archived";   // WALKB-2: archived events sit apart, their gifts still counted
    if (filter === "upcoming" || filter === "past") return tab === filter;
    return tab !== "archived";
  });

  // Stats. FIX-60: each of the four is its figure source's own value
  // (figureSources.js events-year-*), so a click opens the rows that make it
  // and they foot to it; the list does no arithmetic of its own.
  const currentYear = new Date().getFullYear();
  const yearSrc = useMemo(() => {
    const params = { from: `${currentYear}-01-01`, to: `${currentYear}-12-31` };
    return Object.fromEntries(["events", "came", "received", "rate"].map(k => [k, { key: "events-year-" + k, params }]));
  }, [currentYear]);
  const [yearFig, setYearFig] = useState({});
  useEffect(() => {
    // PROFILE-SPEED-1: once the list has answered, so the four are asked for
    // once on open (they were asked for, then again when the list arrived).
    if (loading) return undefined;
    let live = true;
    const qs = p => Object.entries(p).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
    Promise.all(Object.entries(yearSrc).map(([k, src]) =>
      apiFetch(`/figures/${src.key}/rows?${qs(src.params)}&pageSize=1`).then(r => [k, r]).catch(() => [k, null])))
      .then(all => { if (live) setYearFig(Object.fromEntries(all)); });
    return () => { live = false; };
  }, [yearSrc, events, loading]);
  const yv = k => (yearFig[k] && !yearFig[k].blank ? yearFig[k].value : null);
  // FLOWS-9 (W-1113-Volunteers-06X): the archived events dated this year, out of the count and named beside it.
  const archivedThisYear = events.filter(e => e.archived_at && String(e.date || "").slice(0, 4) === String(currentYear)).length;
  const yearLoaded = Object.keys(yearFig).length > 0;

  if (selectedId) {
    return (
      <EventDetail
        eventId={selectedId}
        onClose={() => { setSelectedId(null); reload(); }}
        onEventUpdated={reload}
      />
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <EventsTitle events={events} today={today} onOpen={evt => setSelectedId(evt.id)} />

      {/* Stats strip. SWEEP-4: each number says what it counts (a sentence on
          its "?"), in sentence case, and an average with nothing to average is
          said, not drawn as 0%. */}
      <div className="events-stats-grid" style={{ display: "grid", gridTemplateColumns: "repeat(4,minmax(0,1fr))", gap: 12 }}>
        {yearLoaded ? <>
        <Figure kind="count" value={yv("events")} label="Events this year" figureKey="events.thisYear" source={yearSrc.events}
          sub={archivedThisYear > 0 ? <button type="button" data-testid="events-archived-link" onClick={() => setFilter("archived")}
            style={{ background: "none", border: "none", padding: 0, font: "inherit", color: T.greenText, textDecoration: "underline", cursor: "pointer" }}>{archivedThisYear} archived</button> : undefined}
          definition={`Every event dated in ${currentYear}, upcoming and past. An archived event is not counted; it is on the Archived tab.`} />
        {/* EVENTS-3: parties, as the guest list counts them, with the people under */}
        <Figure kind="count" value={yv("came")} label="Came, this year" figureKey="events.came" source={yearSrc.came}
          sub={peopleLine(yearFig.came)}
          definition={`Each party that came to an event dated in ${currentYear}, once per event. A household is one party.`} />
        <Figure kind="money" whole value={yv("received")} label="Received at events" figureKey="events.received" source={yearSrc.received}
          definition={`Every gift received for an event dated in ${currentYear}, the same figure each event's page calls Received. Pledges are not in it.`} />
        <Figure kind="percent" value={yv("rate")} label="Came of registered" figureKey="events.rate" source={yearSrc.rate}
          blank="No event this year has anybody registered yet." blankShort="No guest lists yet"
          definition={`Of every party registered for an event dated in ${currentYear}, the share that came, counted once per event.`} />
        </> : [0, 1, 2, 3].map(i => (
          <div key={i} aria-hidden="true" style={{ background: T.bgCard, border: "1px solid " + T.hair, borderRadius: 12, padding: "16px 18px", display: "flex", flexDirection: "column", gap: 10 }}>
            <SkeletonBar width="55%" /><SkeletonBar width="40%" height={26} />
          </div>
        ))}
      </div>

      {/* Toolbar */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div style={{ display: "flex", gap: 4, background: T.bg2, borderRadius: 10, padding: 3 }}>
          {[["upcoming", "Upcoming"], ["past", "Past"], ["all", "All"], ...(events.some(e => e.archived_at) ? [["archived", "Archived"]] : []), ["auctions", "Auctions"]].map(([v, l]) => (
            <button key={v} aria-pressed={filter === v} onClick={() => setFilter(v)} style={{ background: filter === v ? T.white : "transparent", border: filter === v ? "1px solid " + T.bg3 : "none", borderRadius: 7, padding: "6px 16px", color: filter === v ? T.ink : T.ink3, fontSize: 13, fontWeight: filter === v ? 700 : 400, cursor: "pointer", boxShadow: filter === v ? T.shadow : "none" }}>
              {l}
            </button>
          ))}
        </div>
        <button onClick={() => setShowNew(true)} disabled={isReadOnly} title={isReadOnly?"Reactivate your subscription to make changes.":undefined} style={{ background: T.greenDk, border: "none", borderRadius: 10, padding: "9px 20px", color: T.onFill, fontSize: 13, fontWeight: 700, cursor: isReadOnly?"not-allowed":"pointer", opacity: isReadOnly?0.45:1 }}>
          New event
        </button>
      </div>

      {/* Event grid */}
      {filter === "auctions" ? <EventsAuctions isReadOnly={isReadOnly} /> : loading ? (
        <div style={{ fontSize: 13, color: T.ink3, padding: "32px 0", textAlign: "center" }}>Loading events…</div>
      ) : filtered.length === 0 ? (
        <div style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 16, padding: "48px 24px", textAlign: "center" }}>
          <div style={{ fontSize: 15, fontWeight: 700, color: T.ink, marginBottom: 6 }}>{filter === "past" ? "No past events yet" : filter === "upcoming" ? "Nothing coming up" : "No events yet"}</div>
          <div style={{ fontSize: 13, color: T.ink3, marginBottom: 20 }}>Track galas, cultivation dinners, site visits, and more.</div>
          <button onClick={() => setShowNew(true)} disabled={isReadOnly} title={isReadOnly?"Reactivate your subscription to make changes.":undefined} style={{ background: T.greenDk, border: "none", borderRadius: 10, padding: "10px 24px", color: T.onFill, fontSize: 13, fontWeight: 700, cursor: isReadOnly?"not-allowed":"pointer", opacity: isReadOnly?0.45:1 }}>Create an event</button>
        </div>
      ) : (
        <div className="events-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: 14 }}>
          {filtered.map(e => (
            <EventCard
              key={e.id}
              event={e}
              onManage={evt => setSelectedId(evt.id)}
              onAddAttendees={evt => setSelectedId(evt.id)}
              onOpenRows={openRows}
            />
          ))}
        </div>
      )}

      {showNew && (
        <NewEventPanel
          onSave={evt => { setEvents(prev => [evt, ...prev]); setShowNew(false); setSelectedId(evt.id); }}
          onClose={() => setShowNew(false)}
        />
      )}

      {addTarget && (
        <div style={{ position: "fixed", inset: 0, zIndex: 200, background: alpha(T.onBrass, "aa") }} onClick={() => setAddTarget(null)} />
      )}

      {/* EVERY NUMBER OPENS ITS ROWS. The same SQL the figure was built from,
          re-run, so a count and its list cannot drift. */}
      {rowsPanel && (
        <Modal onClose={() => setRowsPanel(null)} width={620}
          title={`${rowsPanel.label} · ${rowsPanel.count} · ${rowsPanel.eventName}`}>
          <p style={{ fontSize: 13, color: T.ink3, lineHeight: 1.6, marginTop: 0 }}>{rowsPanel.sentence}</p>
          <div style={{ maxHeight: 360, overflowY: "auto" }} data-testid="ev-rows">
            {(rowsPanel.donors || []).map((r, i) => (
              <div key={(r.id || r.donor_id || "") + i} style={{ padding: "8px 0", borderBottom: "1px solid " + T.bg3, display: "flex", gap: 10, justifyContent: "space-between" }}>
                <span style={{ fontSize: 13.5, color: T.ink, fontWeight: 600 }}>{r.name}</span>
                <span style={{ fontSize: 12.5, color: T.ink3, whiteSpace: "nowrap" }}>
                  {r.amount != null ? fmtFull(Number(r.amount)) : ""}
                  {r.level_name ? ` · ${r.level_name}` : ""}
                  {r.table_label ? ` · ${r.table_label}` : ""}
                  {r.quantity > 1 ? ` · ${r.quantity} places` : ""}
                </span>
              </div>
            ))}
            {!(rowsPanel.donors || []).length && <div style={{ fontSize: 13, color: T.ink3 }}>Nobody yet.</div>}
          </div>
        </Modal>
      )}
    </div>
  );
}
