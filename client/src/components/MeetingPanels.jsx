// client/src/components/MeetingPanels.jsx — INT-BUILD-1 Parts 3 to 5.
//
// THE CALENDAR AND THE INBOX, ON THE PEOPLE THEY CONCERN.
// docs/int-build-1/Profile.html, Prep.html and After.html are the approved
// drawings; values below are copied from them.
//
//   MeetingCard          the next meeting with this person, inside 7 days,
//                        with the four-line brief from their own record
//   RelationshipTimeline every email thread, meeting and gift, one list,
//                        filter chips with counts, every item opens
//   RelationshipRail     next step, the 12-month rhythm, coming up, this
//                        year, and Book a visit (on HER calendar; inviting
//                        the person is a box, off by default)
//   AfterMeetingForm     "How did coffee with Margaret go?" Nothing is
//                        recorded until she presses save, and then only
//                        through the ordinary gift, pledge and thread routes
//   MorningBrief         today's meetings, each with its brief (Home, 390):
//                        MorningBrief.jsx since PERF-2
//
// No pronoun is ever guessed from a name: the copy says the person's first
// name, or "they".
import { useState, useEffect, useRef, useCallback } from "react";
import { apiFetch } from "../api";
import { track } from "../lib/analyticsDoor";   // ANALYTICS-1
import { T, firstNameOf, fmtFull } from "./shared";
import { displayDate, displayDateShort, humanDates } from "../../../shared/displayDate.js";
import { askConfirm } from "./ConfirmDialog";
import BeforeYourMeeting from "./BeforeYourMeeting";   // VOICE-3
import { Figure } from "./Figure";
import { errorMessage } from "../lib/domainError";
import { meetingKey, findSaved, noAnswer, heldAs, alreadySaved, savedWords, stoppedWords, samePledgeWords, NOT_ANSWERED } from "../lib/meetingSave";   // FIX-242
import { sendAsking, SAME_PLEDGE } from "../lib/farOutside";   // SAFE-6 item 3: the meeting's gift asks like the gift form
import { civilDayOf, daysAgo, orgTodayPlus, orgTodayCivil, orgTimeOf, orgTimezone } from "../lib/orgToday";
import { orgClock, orgZone, otherClock } from "../lib/orgClock";   // FIX-222
import { meetingNote, useMeetingZone } from "../lib/meetingTime";
import { clockTime, zoneWords } from "../../../shared/orgClock.js";
import { TaskTick } from "./profile/TaskTick";   // FLOWS-17: the box beside a task ticks it
import { TaskTitleButton, useProfileTaskSheet } from "./profile/ProfileTaskSheet";   // EDIT-1: a task's title opens it
import { orgDayOf } from "../lib/orgDay";
import { noteFields } from "../../../shared/meetingNote.js";
import { TIMELINE_FILTERS, loadTimelinePrefs, saveTimelinePrefs, isMassEmail, interactionBucket,
  TimelineListView, AttachmentChips, AttachButton, stageMoveOf } from "./ProfileTimelineParts";
import { countLabel, plural } from "../../../shared/countWords.js";
// PERF-2: Home's meetings card and the small pieces it shares with these panels.
import { DARK_BRASS, SERIF, btnPrimary, btnOutline, input, relDay, meetingNoun } from "./MorningBrief";
import { shownNote } from "../lib/internalLabels";
import { RefLink } from "./Linked";
import { refLabel } from "../../../shared/itemLinks.js";
import { PROFILE_ANCHOR } from "../lib/profileAnchor";   // SIGNALS-1
import { giftTypeLabel } from "../../../shared/giftWords.js";   // FEEL-1
import { tributeLine, honoreeLine, honoreeQuiet } from "../../../shared/tributeWords.js";   // SAFE-2 item 2
import DateInput from "./inputs/LazyDateInput";   // POLISH-6: the one date box, loaded when first shown
import TimeInput from "./inputs/TimeInput";   // POLISH-15 item 3
import { TouchIcon } from "./touchIcons";   // TOUCH-1
import { touchLine } from "../../../shared/touchKinds.js";
import { taskRowOf } from "../lib/taskRow";   // FLOWS-6
import { compareTasks } from "../../../shared/nextStep.js";   // EDIT-2: the one task order
import { ANON_MARK } from "../../../shared/anonymousWords.js";   // SAFE-3 item 3
import { thankState, receiptWords, taxLetterWords } from "../../../shared/thankState.js";   // FLOWS-14, THANKS-1
import AmountInput from "./inputs/AmountInput";   // FIX-70 item 4: the one money box
import { amountsOk } from "../lib/amountInput";
export { relDay, meetingNoun, AddToRecord, MorningBrief } from "./MorningBrief";

const CHIP_EDGE = T.bg3;           // the artboards draw a hairline one shade off bg3; bg3 is the token

const PROVIDER_CAL = { google: "Google Calendar", microsoft: "Outlook calendar" };

export function whenLabel(iso) {
  // FIX-222: the organization's day and time, as the Calendar shows them, with the zone when this computer reads something else.
  const zone = orgZone(), local = orgClock(iso, zone), days = -daysAgo(iso);
  const day = days === 0 ? "Today" : days === 1 ? "Tomorrow" : days === -1 ? "Yesterday"
    : new Date(local.slice(0, 10) + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
  return `${day} · ${clockTime(local)}${otherClock(iso, zone) || zone !== orgTimezone() ? ` ${zoneWords(zone)}` : ""}`;
}
const durationOf = (a, b) => {
  const m = Math.round((new Date(b) - new Date(a)) / 60000);
  if (!(m > 0)) return "";
  const h = Math.floor(m / 60), r = m % 60;
  return h ? `${h} hr${r ? ` ${r} min` : ""}` : `${r} min`;
};
const ownerFirst = m => firstNameOf(m?.ownerName || "") || "You";

// ── THE BRIEF, as four labelled lines ───────────────────────────────────────
function BriefLines({ brief, first, columns = 2, onInk = false }) {
  if (!brief) return null;
  const items = [
    brief.lastTime && [`Last time, ${relDay(brief.lastTime.date)}`, brief.lastTime.text],
    brief.openAsk && ["The open ask", brief.openAsk.text],
    brief.lastEmail && [`${first} wrote ${relDay(brief.lastEmail.date).toLowerCase() === "yesterday" ? "yesterday" : relDay(brief.lastEmail.date)}`, `"${brief.lastEmail.quote}"`],
    brief.unthanked && ["Don't forget", brief.unthanked.text],
  ].filter(Boolean);
  if (!items.length) return <div style={{ fontSize: 15, color: onInk ? T.sage400 : T.ink3 }}>Nothing on the record to brief from yet.</div>;
  return (
    <div style={{ display: "grid", gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap: "18px 28px", alignContent: "start" }}>
      {items.map(([k, v]) => (
        <div key={k} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span style={{ fontSize: 12, color: onInk ? T.sage400 : T.ink3 }}>{k}</span>
          <span style={{ fontSize: 15, lineHeight: 1.5 }}>{v}</span>
        </div>
      ))}
    </div>
  );
}

// ── BOOK A VISIT, AND MOVE IT ───────────────────────────────────────────────
// FIX-222: the boxes are the organization's clock. What she doesn't touch stays the meeting's own, to the second: an untouched
// start goes back as the moment it was, so changing only the length never moves it.
function TimeForm({ startsAt = null, endsAt = null, onSubmit, submitLabel, busy, extra }) {
  const { zone, sure } = useMeetingZone();
  const [nextWeek] = useState(() => Date.now() + 7 * 864e5);
  // What she hasn't changed follows the meeting: moved somewhere else while this is open, the boxes show it, so what is saved is what is shown.
  const held = (new Date(endsAt) - new Date(startsAt)) / 60000, given = { at: startsAt || nextWeek, long: startsAt && held > 0 ? held : 60 };
  const [typed, setTyped] = useState({});   // only what she changed
  const [err, setErr] = useState("");
  const going = useRef(false), [pressed, setPressed] = useState(false), saving = busy || pressed;   // it says Saving… from the press: the zone is waited for first
  const was = orgClock(given.at, zone), shownLong = Math.max(1, Math.round(given.long));
  const { date = was.slice(0, 10), time = was.slice(11), mins = shownLong } = typed;
  const sameStart = startsAt && `${date}T${time}` === was, sameLong = Number(mins) === shownLong;
  const type = x => { setErr(""); setTyped(t => ({ ...t, ...x })); };
  const go = async e => {
    e.preventDefault();
    if (going.current) return;
    const why = !date ? "Choose the day first." : !time ? "Choose the time first." : !(Number(mins) > 0) ? "Say how many minutes it is." : "";
    if (why) { setErr(why); return; }
    going.current = true; setPressed(true); setErr("");
    try {
      await sure();
      await onSubmit({ ...(sameStart ? { startsAt } : { date, time, zone }), ...(sameStart && sameLong ? { endsAt } : { minutes: sameLong ? given.long : Number(mins) }) });
    } catch (x) { setErr(x?.sentence || errorMessage(x, "Nothing was saved.")); }
    going.current = false; setPressed(false);
  };
  const note = meetingNote(`${date}T${time}`, zone, sameStart ? Date.parse(startsAt) : undefined);
  return (
    <form onSubmit={go} noValidate style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-end" }}>
      <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, color: "inherit" }}>Day
        <DateInput value={date} onChange={e => type({ date: e.target.value })} required style={{ ...input, width: 160, padding: 8 }}/></label>
      <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, color: "inherit" }}>Time
        <TimeInput hours aria-label="Time" value={time} onChange={e => type({ time: e.target.value })} required style={{ ...input, width: 150, padding: 8 }}/></label>
      <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, color: "inherit" }}>Minutes
        <input type="number" min={15} step={15} value={mins} onChange={e => type({ mins: e.target.value })} style={{ ...input, width: 90, padding: 8 }}/></label>
      {note && <div data-testid="meeting-time-note" style={{ width: "100%", fontSize: 13, lineHeight: 1.45 }}>{note}</div>}
      {extra}
      {err && <div role="alert" data-testid="meeting-time-why" style={{ width: "100%", fontSize: 13, lineHeight: 1.45 }}>{err}</div>}
      <button type="submit" disabled={saving} style={{ ...btnPrimary, opacity: saving ? 0.6 : 1 }}>{saving ? "Saving…" : submitLabel}</button>
    </form>
  );
}

// FIX-33: the Next step's Prep and Reschedule buttons open this card's brief
// or its move form, so there is one brief and one move on the page.
// FIX-61: useAskedMeeting (below) hears the press, on any tab, and hands it here as `ask`.
export const MEETING_ACTION = "steward:meeting-action";
function MeetingCard({ meeting, donor, onReload, before = null, ask = null, take = null, label = "The next meeting" }) {
  const [moving, setMoving] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [marked, setMarked] = useState(0);   // the press that brought her here: the card is ringed for a moment, so a press on a card already open answers too
  const ref = useRef(null);
  const press = ask ? ask.n : 0;
  useEffect(() => {
    if (!press || !take || !take(press)) return;
    if (ask.action === "reschedule") setMoving(true); else setOpen(true);
    setMarked(press);
    ref.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    ref.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [press]);
  useEffect(() => { if (!marked) return; const t = setTimeout(() => setMarked(0), 1600); return () => clearTimeout(t); }, [marked]);
  const cancel = async () => {
    if (!(await askConfirm({ title: "Cancel this meeting?", body: "It comes off your calendar, the prep and follow-up close, and the next step goes back to what it was.", yes: "Cancel the meeting", danger: true }))) return;
    setBusy(true); setMsg("");
    try { const r = await apiFetch(`/calendar/events/${meeting.id}/cancel`, { method: "POST", body: "{}" }); setMsg(r.sentence); onReload && onReload(); }
    catch (e) { setMsg(e?.sentence || errorMessage(e, "That did not cancel.")); }
    setBusy(false);
  };
  if (!meeting) return null;
  const first = firstNameOf(donor?.name) || "them";
  const move = async body => {
    setBusy(true); setMsg("");
    try { const r = await apiFetch(`/calendar/events/${meeting.id}/move`, { method: "POST", body: JSON.stringify(body) }); setMsg(r.sentence); setMoving(false); onReload && onReload(); }
    catch (e) { setMsg(e?.sentence || errorMessage(e, "That did not move.")); }
    setBusy(false);
  };
  return (
    <section ref={ref} tabIndex={-1} aria-label={label} data-testid="dp-meeting-card" data-marked={marked || undefined}
      style={{ background: T.white, outline: marked ? "2px solid " + DARK_BRASS : "none", borderRadius: 20, padding: "30px 34px", display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 32 }}
      className="dp-meeting-card">
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ fontSize: 12, color: DARK_BRASS, fontWeight: 600 }}>{whenLabel(meeting.startsAt)}</div>
        <div style={{ fontFamily: SERIF, fontSize: 30, lineHeight: 1.15 }}>{meeting.title}</div>
        <div style={{ fontSize: 14, color: T.ink3 }}>From {meeting.ownerName ? `${ownerFirst(meeting)}'s` : "a"} {PROVIDER_CAL[meeting.provider] || "calendar"} · {[ownerFirst(meeting), ...(meeting.people || []).map(firstNameOf)].join(" and ")}</div>
        {meeting.location && <div style={{ fontSize: 14, color: T.ink3 }}>{meeting.location}</div>}
        <div style={{ display: "flex", gap: 10, marginTop: 8, flexWrap: "wrap" }}>
          <button type="button" onClick={() => setOpen(o => !o)} style={btnPrimary} aria-expanded={open}>{open ? "Close the brief" : "Open the brief"}</button>
          <button type="button" onClick={() => setMoving(m => !m)} style={btnOutline}>{moving ? "Keep it" : "Move it"}</button>
          <button type="button" data-testid="dp-meeting-cancel" onClick={cancel} disabled={busy} style={{ ...btnOutline, border: "1px solid " + T.hair }}>Cancel it</button>
        </div>
        {moving && <div style={{ marginTop: 8 }}><TimeForm startsAt={meeting.startsAt} endsAt={meeting.endsAt}
          onSubmit={move} submitLabel="Move it" busy={busy}/></div>}
        {msg && <div style={{ fontSize: 13, color: T.ink }}>{msg}</div>}
      </div>
      <div style={{ gridColumn: "span 2", borderLeft: "1px solid " + T.hair, paddingLeft: 32 }}>
        {/* VOICE-3: today or tomorrow, the brief is the "Before your meeting" card. */}
        {before ? <BeforeYourMeeting data={before} showTitle={false}/> : <BriefLines brief={meeting.brief} first={first}/>}
        {open && (
          <div data-testid="dp-brief-full" style={{ marginTop: 18, paddingTop: 16, borderTop: "1px solid " + T.hair, fontSize: 15, fontWeight: 300, lineHeight: 1.6 }}>
            {meeting.brief?.giving && <div><span style={{ color: T.ink3 }}>Gave</span> {meeting.brief.giving.text}</div>}
            {meeting.location && <div><span style={{ color: T.ink3 }}>Where</span> {meeting.location}</div>}
            <div><span style={{ color: T.ink3 }}>When</span> {whenLabel(meeting.startsAt)}, {durationOf(meeting.startsAt, meeting.endsAt)}</div>
            <button type="button" onClick={() => window.print()} style={{ ...btnOutline, marginTop: 10, padding: "8px 14px", minHeight: 36, fontSize: 14 }}>Print the brief</button>
          </div>
        )}
      </div>
    </section>
  );
}

// FIX-61 · A MEETING PRESSED ANYWHERE ON THE PROFILE OPENS.
//
// Coming up (on the rail, beside every tab) and the Next step's Prep and Reschedule each say
// MEETING_ACTION. Only the next meeting's card used to listen, and that card is drawn on the Activity
// tab alone, so on any other tab every meeting was a dead button; so was any meeting after the next
// one, and the next one once its brief was open. The profile hears it now, whatever tab is showing:
// it turns to Activity, draws the card of the meeting asked for, and the card marks itself.
export function useAskedMeeting({ donorId, rel, loadRel, setDpTab }) {
  const [ask, setAsk] = useState(null);   // { eventId, action, n }
  const n = useRef(0), now = useRef({}); now.current = { rel, loadRel, setDpTab };
  const heard = useRef(0);                // the last press a card has answered: coming back to Activity does not open it again
  useEffect(() => { setAsk(null); }, [donorId]);
  useEffect(() => {
    const on = e => {
      setAsk({ eventId: e.detail?.eventId || null, action: e.detail?.action || "prep", n: ++n.current });
      now.current.setDpTab("activity");
      if (!now.current.rel) now.current.loadRel();   // the read failed or is still out: ask again
    };
    window.addEventListener(MEETING_ACTION, on);
    return () => window.removeEventListener(MEETING_ACTION, on);
  }, []);
  const take = useCallback(press => { if (press <= heard.current) return false; heard.current = press; return true; }, []);
  return { ask, take };
}

const askedLine = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 12, padding: "14px 18px", fontSize: 14, color: T.ink };

export function MeetingCards({ asked, rel, donor, before, onReload }) {
  const { ask, take } = asked;
  const next = rel?.nextMeeting || null;
  const other = ask && ask.eventId && (!next || ask.eventId !== next.id) ? (rel?.upcoming || []).find(m => m.id === ask.eventId) : null;
  const unknown = ask && ask.eventId && !other && !(next && ask.eventId === next.id);
  return <>
    {next && <MeetingCard key={next.id} meeting={next} donor={donor} ask={ask && (!ask.eventId || ask.eventId === next.id) ? ask : null} take={take}
      before={before && before.meeting.id === next.id ? before : null} onReload={onReload}/>}
    {other && (other.startsAt
      ? <MeetingCard key={other.id} meeting={{ ...other, brief: rel.brief }} donor={donor} ask={ask} take={take} label="The meeting you opened" onReload={onReload}/>
      : <div key={ask.n} data-testid="dp-meeting-logged" style={askedLine}>
          <div style={{ fontWeight: 700 }}>{other.title}, {displayDate(other.date)}</div>
          {other.note ? <div style={{ marginTop: 6, lineHeight: 1.5 }}>{other.note}</div> : <div style={{ marginTop: 6, color: T.ink3 }}>Nothing is written down for this meeting yet.</div>}
        </div>)}
    {unknown && <div key={ask.n} role="status" data-testid="dp-meeting-asked" style={askedLine}>{rel ? "That meeting is not ahead any more. It may have been moved, cancelled or written up." : "Opening the meeting…"}</div>}
  </>;
}

// ── EVERYTHING WITH THEM ────────────────────────────────────────────────────
const ICON = {
  email: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/></svg>,
  meeting: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4"/></svg>,
};
const TILE_BG = { email: T.bg, meeting: T.inkFill, gift: T.bg2, pledge: T.bg2, talk: T.white };
// FIX-14 Part 3 — calls, notes, asks and stewardship touches join the one
// timeline (the old Touchpoint timeline is gone), with a speech-mark tile.
ICON.talk = <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg>;

// PARITY-1 Part B — the filters are the leader's set (All, Gifts,
// Conversations, Tasks, Notes, Emails, Attachments), Emails carries "Hide mass
// emails", and a list view sits beside the cards. The chosen filter, the switch
// and the view are remembered per viewer (ProfileTimelineParts.jsx). A meeting
// is a Conversation; a note is a Note; a campaign, appeal or sequence send is a
// MASS email; the donor's open and done tasks are Tasks; Attachments lists
// every file on a conversation or a note.
ICON.task = <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8.5 12.5l2.5 2.5 4.5-5"/></svg>;
// FLOWS-6 drew an open task as an empty box that was only a picture; FLOWS-17 made it TaskTick.
ICON.file = <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>;
TILE_BG.task = T.white; TILE_BG.file = T.bg;
// PARITY-3 — a volunteer shift: a hand, in the same stroke as the others.
ICON.service = <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 11V6a1.5 1.5 0 0 1 3 0v5"/><path d="M10 10V4.5a1.5 1.5 0 0 1 3 0V10"/><path d="M13 10V5.5a1.5 1.5 0 0 1 3 0V12"/><path d="M16 9.5a1.5 1.5 0 0 1 3 0V14a7 7 0 0 1-7 7h-1a6 6 0 0 1-5-2.7L3.5 14a1.5 1.5 0 0 1 2.5-1.7L7 14"/></svg>;
TILE_BG.service = T.white;
ICON.signal = <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 12h4l3-8 4 16 3-8h4"/></svg>;
TILE_BG.signal = T.white;
const KIND_LABEL = { email: "Email", meeting: "Meeting", gift: "Gift", pledge: "Pledge", task: "Task", file: "File", service: "Volunteer service", signal: "Activity" };
const TYPE_WORD = { meeting: "Meeting", call: "Call", visit: "Visit", ask: "Ask", stewardship: "Stewardship", event: "Event", letter: "Handwritten note", text: "Text", gift_sent: "Gift sent", event_invite: "Event invite" };
// TOUCH-1 · a touch from "Log a touch" reads in her words: "Handwritten note:
// Sent a thank-you card with a photo of Rocket", then the day, then who did it.
const TOUCH_TYPE_KIND = { call: "call", letter: "letter", text: "text", gift_sent: "gift_sent", event_invite: "event_invite" };
export function touchOf(i) {
  if (!i) return null;
  let m = {}; try { m = typeof i.metadata === "string" ? JSON.parse(i.metadata || "{}") : (i.metadata || {}); } catch { m = {}; }
  const kind = m.touch_kind || TOUCH_TYPE_KIND[i.type] || null;
  if (!kind) return null;
  const label = m.touch_label || TYPE_WORD[i.type] || "Touch";
  const note = String(i.note || "").trim();
  const words = note === `${label}.` ? "" : note;
  return { kind: kind.startsWith("custom:") ? "other" : kind, label, words, by: m.by_name || null, callResult: m.call_result || null };
}

// PROFILE-1 (header) — THE TIMELINE'S ROWS, BUILT ONCE. The profile's tabs
// (Conversations, Emails, Tasks, Notes, Files) and the Overview's Lately list
// are this one list filtered, and the tab row's counts are its lengths, so a
// count and the tab it labels cannot disagree.
export function buildTimelineItems({ rel, gifts = [], pledges = [], interactions = [], tasks = [], attachments = [], service = [], honored = [] }) {
  if (!rel) return { items: [], fileItems: [] };
  const byId = Object.fromEntries((interactions || []).map(i => [i.id, i]));
  const calendarMeetingIds = new Set((rel.past || []).map(e => e.id));
  const items = [];
  for (const t of rel.emailThreads || []) items.push({ kind: "email", bucket: "email", id: "t:" + t.key, date: t.lastDate, t });
  if (Array.isArray(rel.meetings)) {
    // FIX-14 Part 1 — the meetings are the server's ONE source (meetings.js),
    // so this list, the rail and the header count the same rows.
    for (const m of rel.meetings) {
      if (m.kind === "calendar") items.push({ kind: "meeting", bucket: "conversation", id: "c:" + m.id, date: m.date, m });
      else items.push({ kind: "meeting", bucket: "conversation", id: "i:" + m.id, date: m.date, logged: { ...m, ...(byId[m.id] || {}), date: m.date } });
    }
  } else {
    for (const m of rel.past || []) items.push({ kind: "meeting", bucket: "conversation", id: "c:" + m.id, date: m.date || orgDayOf(m.startsAt), m });   // POLISH-5: the org's day, never the UTC one
    for (const i of interactions || []) {
      if (i.type !== "meeting" || calendarMeetingIds.has(i.id)) continue;
      let meta = {}; try { meta = typeof i.metadata === "string" ? JSON.parse(i.metadata || "{}") : (i.metadata || {}); } catch {}
      if (meta.calendar_event_id) continue;    // shown as its calendar meeting
      items.push({ kind: "meeting", bucket: "conversation", id: "i:" + i.id, date: String(i.date).slice(0, 10), logged: i });
    }
  }
  // IMPORT-4: a gift with no date sorts last and says "No date", never a day.
  for (const g of gifts || []) items.push({ kind: "gift", bucket: "gift", id: "g:" + g.id, date: String(g.date || "").slice(0, 10), undated: !g.date, g });
  // PROFILE-3 · a pledge is on the timeline on the day it was made (the org's day, not UTC's): a pledger with no
  // gift yet read "Nothing here yet." beside an open $200 pledge.
  for (const p of pledges || []) if (p && p.id && !p.is_shell) items.push({ kind: "pledge", bucket: "gift", id: "p:" + p.id, date: p.created_at ? civilDayOf(new Date(p.created_at)) : String(p.due_date || "").slice(0, 10), undated: !(p.created_at || p.due_date), p });
  // SAFE-2 item 2: on the honoree, each gift someone gave in their honor or memory.
  for (const h of honored || []) if (h && h.id) items.push({ kind: "gift", bucket: "gift", id: "hg:" + h.id, date: String(h.date || "").slice(0, 10), undated: !h.date, g: { ...h, honoree: true } });
  // WIRE-1 · on an employer, the gifts it matched: the employee's gift, said as matched.
  for (const g of rel.matchedGifts || []) items.push({ kind: "gift", bucket: "gift", id: "mg:" + g.id, date: String(g.date || "").slice(0, 10), g: { ...g, matched: true } });
  // FIX-14 Part 3 — every other hand-logged touch (a call, a note, an ask, a
  // stewardship touch, an email typed in by hand) is on this one timeline too.
  const inThreads = new Set((rel.emailThreads || []).flatMap(t => t.ids || []));
  const meetingIds = new Set(items.filter(i => i.kind === "meeting" && i.logged).map(i => i.logged.id));
  // ONE-MOVE-1 item 5: a pledge is one row. Its "Pledged $X" line (WIRE-1) is the same promise, so it is not listed again beside it.
  const pledgeRows = new Set((pledges || []).filter(p => p && p.id && !p.is_shell).map(p => p.id));
  const metaOf = i => { const m = i && i.metadata; if (!m) return {}; if (typeof m === "string") { try { return JSON.parse(m); } catch { return {}; } } return m; };
  for (const i of interactions || []) {
    if (!i || !i.id || i.type === "gift" || i.type === "meeting" || meetingIds.has(i.id) || inThreads.has(i.id)) continue;
    { const m = metaOf(i); if (m.via === "pledge" && m.pledge_id && pledgeRows.has(m.pledge_id)) continue; }
    items.push({ kind: "talk", bucket: interactionBucket(i), mass: isMassEmail(i), id: "n:" + i.id, date: String(i.date || "").slice(0, 10), logged: i });
  }
  // SIGNALS-1: what another product noticed (came, declined, thanked, opened). One Steward already wrote a line for is
  // that line, with the row it opens; any other is a line of its own.
  for (const s of rel.signals || []) {
    const line = s.lineId && items.find(i => i.logged && i.logged.id === s.lineId);
    // Thanked the day it came: the gift's own card, drawn for that day, says who thanked them.
    if (s.kind === "thanks.sent" && s.count === 1 && s.ref && items.some(i => i.kind === "gift" && i.g.id === s.ref.id && i.date === s.date)) continue;
    if (line) line.sig = s;
    else items.push({ kind: "signal", bucket: "activity", mass: !!s.mass, id: "s:" + s.id, date: s.date || "", undated: !s.date, sig: s });
  }
  for (const t of tasks || []) {
    items.push({ kind: "task", bucket: "task", id: "k:" + t.id, date: taskRowOf(t, orgTodayCivil()).date, task: t });
  }
  // PARITY-3 Part 1 — each logged volunteer shift, with its hours.
  for (const v of service || []) {
    items.push({ kind: "service", bucket: "service", id: "v:" + v.id, date: String(v.date || "").slice(0, 10), v });
  }
  // FEEL-1: a stored day that is not YYYY-MM-DD (an attendance line once wrote
  // "Fri Nov 06") is read as the day the row was written, or "No date"; it is
  // never a 2001 date under an "Invalid Date" month.
  for (const it of items) {
    if (it.undated || !it.date || /^\d{4}-\d{2}-\d{2}$/.test(String(it.date))) continue;
    const at = it.logged && (it.logged.created_at || it.logged.createdAt);
    const day = at ? civilDayOf(new Date(at)) : "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(day || ""))) it.date = day; else { it.date = ""; it.undated = true; }
  }
  items.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  // EDIT-2 · open tasks lead, soonest first, undated last (shared/nextStep.js,
  // the order Coming up uses); the rest stay newest first, done tasks with them.
  // Newest first put a May 2027 task above a December 2026 one.
  const openTask = i => i.kind === "task" && !(Number(i.task.done) === 1 || i.task.done === true);
  const ahead = items.filter(openTask).sort((a, b) => compareTasks(a.task, b.task));
  if (ahead.length) items.splice(0, items.length, ...ahead, ...items.filter(i => !openTask(i)));
  // FIX-22 · and the attachments an email arrived with, which stay in the
  // mailbox they came to: listed here too, each opening that message there.
  const mailFiles = (rel.emailThreads || []).flatMap(t => t.mailFiles || []);
  const fileItems = (attachments || []).map(f => ({ kind: "file", bucket: "file", id: "f:" + f.id,
    date: f.createdAt ? civilDayOf(new Date(f.createdAt)) : "", f }))   // FLOWS-1: the org's day, not the UTC one ("Tomorrow" after 7 pm ET)
    .concat(mailFiles.map(mf => ({ kind: "file", bucket: "file", id: "mf:" + mf.interactionId,
      date: String(mf.date || "").slice(0, 10), mf })))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  return { items, fileItems };
}
export function timelineCounts(built) {
  const c = { file: built.fileItems.length };
  // ONE-MOVE-1 item 5: the Tasks badge is what is still to do; a task ticked done leaves it at once
  for (const it of built.items) { if (it.bucket === "task" && it.task && (it.task.done === true || it.task.done === 1 || it.task.completed_at)) { c.taskDone = (c.taskDone || 0) + 1; continue; } c[it.bucket] = (c[it.bucket] || 0) + 1; }
  return c;
}

// SIGNALS-1: the row a line came from. One on this same page is brought into view here; any other opens its own screen.
function SignalLink({ refItem, donorId }) {
  const here = refItem.donorId && refItem.donorId === donorId;
  return <RefLink refItem={refItem} data-testid="tl-signal-open" style={{ alignSelf: "flex-start", fontSize: 13, fontWeight: 600, color: T.greenText }}
    onOpen={here ? (_r, to) => { window.history.replaceState(window.history.state, "", to); window.dispatchEvent(new Event(PROFILE_ANCHOR)); } : undefined}>Open {refLabel({ ...refItem, name: null })}</RefLink>;
}

export function RelationshipTimeline({ rel, donor, gifts = [], pledges = [], interactions = [], onLog, onChanged, renderActions = null, inboxConnected = true, onConnect = null,
  tasks = [], attachments = [], service = [], canWrite = false, fixed = null, subChips = null, lately = 0, onSeeAll = null,
  byMonth = false, search = "", heading = null, noChips = false, onTaskOutcome = null }) {
  // PROFILE-2: `byMonth` puts a small-caps month in a left gutter beside each
  // month's cards; `search` filters what is shown, live, by its words;
  // `heading` replaces "Everything with …" on the profile's Activity tab.
  // PROFILE-1 (header): `fixed` is a profile tab (one kind, no chip row);
  // `subChips` are the other kinds that tab also offers; `lately` is the
  // Overview's short list of the newest few, of any kind.
  const [prefs, setPrefs] = useState(() => ({ ...loadTimelinePrefs(), ...(fixed ? { filter: fixed } : {}) }));
  const { filter, hideMass } = prefs;
  const view = lately ? "cards" : prefs.view;
  const setPref = patch => setPrefs(p => { const n = { ...p, ...patch }; saveTimelinePrefs(n); return n; });
  const setFilter = f => setPrefs(p => ({ ...p, filter: f }));   // this record only (POLISH-1)
  const [openId, setOpenId] = useState(null);
  const [limit, setLimit] = useState(lately || (/^#(shift|item)-/.test(window.location.hash) ? 500 : 12));   // SIGNALS-1: a link to a shift or a logged line finds it however far back
  const [tickSaid, setTickSaid] = useState({});   // FLOWS-17: what the server said about a tick, by task
  const taskSheet = useProfileTaskSheet({ isReadOnly: !canWrite, onTaskOutcome });   // EDIT-1: the Tasks page's own sheet
  if (!rel) return null;
  const first = firstNameOf(donor?.name) || "them";
  const byId = Object.fromEntries((interactions || []).map(i => [i.id, i]));
  const filesBy = {};
  for (const f of attachments || []) (filesBy[f.interactionId] = filesBy[f.interactionId] || []).push(f);
  const { items, fileItems } = buildTimelineItems({ rel, gifts, pledges, interactions, tasks, attachments, service, honored: donor && donor.honored_by });
  const counts = { email: (rel.emailThreads || []).reduce((s, t) => s + t.count, 0), meeting: items.filter(i => i.kind === "meeting").length };
  // FIX-14 Part 3 — no emails, no meetings and no inbox: one quiet line, not two zeros.
  const quietInbox = !inboxConnected && !counts.email && !counts.meeting;
  const massCount = items.filter(i => i.mass).length;
  const shown = filter === "file" ? fileItems
    : items.filter(i => (filter === "all" || i.bucket === filter) && !(hideMass && i.mass));
  const chip = (key, label) => (
    <button key={key} type="button" onClick={() => setFilter(key)} aria-pressed={filter === key} data-filter={key}
      style={{ padding: "8px 14px", borderRadius: 999, border: filter === key ? 0 : "1px solid " + CHIP_EDGE,
        background: filter === key ? T.inkFill : "transparent", color: filter === key ? T.inkInverse : T.ink,
        font: "500 14px var(--font-sans)", cursor: "pointer" }}>{label}</button>
  );
  const seg = (key, label) => (
    <button type="button" onClick={() => setPref({ view: key })} aria-pressed={view === key} data-view={key}
      style={{ padding: "6px 12px", border: 0, borderRadius: 8, background: view === key ? T.bg2 : "transparent", color: T.ink,
        font: (view === key ? "600" : "500") + " 13px var(--font-sans)", cursor: "pointer" }}>{label}</button>
  );
  const describe = (it) => {
    let title, body = null, meta = null, by = "", type = KIND_LABEL[it.kind] || "";
    if (it.kind === "signal") {
      title = it.sig.sentence; by = it.sig.by || ""; meta = by ? `By ${by}` : null;
    } else if (it.kind === "email") {
      const t = it.t;
      title = t.subject;
      body = t.lastQuote ? `${t.lastDirection === "inbound" ? first : "You"}: "${t.lastQuote}"` : null;
      meta = `${countLabel(t.count, "message")}${t.attachments ? ` · ${countLabel(t.attachments, "attachment")}` : ""}`;
      by = t.lastDirection === "inbound" ? first : "";
    } else if (it.kind === "meeting" && it.m) {
      const m = it.m;
      title = `${m.title}${durationOf(m.startsAt, m.endsAt) ? ` · ${durationOf(m.startsAt, m.endsAt)}` : ""}`;
      body = m.note ? `${ownerFirst(m)}'s note: "${m.note}"` : "No note yet.";
      meta = m.nextStep ? `Next step set: ${m.nextStep}` : null;
      by = ownerFirst(m);
    } else if (it.kind === "talk" && it.logged.type === "stage_change") {
      // FIX-24 2a: a stage change, said as one: never a Meeting, never "null".
      const i = it.logged, mv = stageMoveOf(i.note);
      title = mv ? `Stage: ${mv.from} → ${mv.to}` : "Stage changed";
      body = mv ? (mv.why || null) : <NoteBody note={i.note}/>;
      by = i.logged_by_name || i.created_by_name || "";
      meta = by ? `Moved by ${by}` : null;
      type = "Stage change";
    } else if (it.kind === "talk" && (it.logged.type === "activity" || (it.logged.type === "event" && metaOf(it.logged).via))) {
      // WIRE-1: a line Steward wrote for an act ("Registered for the Gala."):
      // the sentence is the title, never "Meeting".
      const i = it.logged;
      // CHECK-2: a line written before dates were said in words still reads "Fri, Oct 23".
      title = humanDates(String(i.note || ""), orgTodayCivil()).replace(/\.$/, "");
      by = i.logged_by_name || i.created_by_name || "";
      meta = by ? `By ${by}` : null;
      type = i.type === "event" ? "Event" : "Activity";
    } else if (it.kind === "talk" && touchOf(it.logged)) {
      const i = it.logged, tc = touchOf(i);
      const short = tc.words && tc.words.length <= 160 && !/\n/.test(tc.words);
      title = short ? touchLine(tc.label, tc.words) : tc.label;
      body = short ? null : <NoteBody note={tc.words}/>;
      by = tc.by || i.logged_by_name || i.created_by_name || "";
      meta = [tc.callResult ? { reached: "Reached them", voicemail: "Left a voicemail", no_answer: "No answer" }[tc.callResult] : null, by ? `By ${by}` : null].filter(Boolean).join(" · ") || null;
      type = tc.label;
    } else if (it.kind === "talk" || it.kind === "meeting") {
      const i = it.logged;
      title = conversationTitle(i);
      body = <NoteBody note={i.note}/>;
      by = i.logged_by_name || i.ownerName || i.created_by_name || "";
      meta = by ? `Logged by ${by}` : null;
      type = it.mass ? "Email" : it.bucket === "note" ? "Note" : it.bucket === "email" ? "Email" : (TYPE_WORD[i.type] || "Conversation");
    } else if (it.kind === "task") {
      const t = it.task;
      const row = taskRowOf(t, orgTodayCivil());
      title = t.title;
      body = row.done ? row.doneWords : t.due ? `Due ${relDay(String(t.due).slice(0, 10))}.` : "Open, no due date.";
      by = t.assigned_to_name || "";
      meta = by ? `For ${by}` : null;
    } else if (it.kind === "service") {
      const v = it.v;
      title = `Volunteered ${v.hours} ${Number(v.hours) === 1 ? "hour" : "hours"}${v.opportunityName || v.role ? `, ${v.opportunityName || v.role}` : ""}`;
      body = v.note || (v.startTime ? `${v.startTime} to ${v.endTime}.` : null);
      by = v.enteredBy || "";
      meta = by ? `Logged by ${by}` : null;
      type = "Volunteer service";
    } else if (it.kind === "file" && it.mf) {
      const mf = it.mf;
      title = `${mf.count} ${mf.count === 1 ? "attachment" : "attachments"}${mf.subject ? ` on "${mf.subject}"` : ""}`;
      body = `On an email${mf.date ? ` from ${relDay(String(mf.date).slice(0, 10))}` : ""}. Steward does not keep email attachments, so it stays in ${mf.owner ? `${mf.owner}'s` : "the"} ${mf.app} mailbox.`;
    } else if (it.kind === "file") {
      const f = it.f;
      title = f.fileName;
      body = `On a ${String(f.interactionType || "conversation").replace(/_/g, " ")}${f.interactionDate ? ` from ${relDay(f.interactionDate)}` : ""}.`;
      by = f.createdByName || "";
      meta = by ? `Attached by ${by}` : null;
    } else if (it.kind === "pledge") {
      // PROFILE-3: a promise, not money: what was pledged, when it is due, what has come in.
      const p = it.p;
      title = `Pledged ${fmtFull(Number(p.amount))}`;
      const paid = Number(p.paid_amount || 0);
      body = p.status === "fulfilled" || (Number(p.balance) === 0 && paid > 0) ? "Paid in full."
        : [p.due_date ? `Due ${displayDate(String(p.due_date).slice(0, 10))}` : null, `${fmtFull(paid)} received`].filter(Boolean).join(" · ") + ".";
      by = p.created_by_name && !String(p.created_by || "").startsWith("system:") ? p.created_by_name : "";
      meta = by ? `Recorded by ${by}` : null;
    } else {
      const g = it.g;
      if (g.matched) {
        title = `Matched gift: ${g.donor_name || "an employee"} gave ${fmtFull(Number(g.amount))}`;
        body = "Their gift names this organization as the employer that matches it.";
        return { title, body, meta, by, type };
      }
      if (g.credit) {   // FIX-87 item 6: someone else's gift, soft-credited to this person
        title = `Soft credit of ${fmtFull(g.amount_cents / 100)}`;
        body = g.gift_cents == null ? "For a gift somebody else gave. It is recognition: their own giving does not include it." : `${g.anonymous ? "Someone" : g.giver_name} gave ${fmtFull(g.gift_cents / 100)}${g.kept_cents < g.gift_cents ? `, and ${fmtFull((g.gift_cents - g.kept_cents) / 100)} of it was given back` : ""}. It is recognition: their own giving does not include it.`;
        return { title, body, meta, by, type };
      }
      if (g.honoree) {   // SAFE-2 item 2: a gift given in this person's honor or memory, by someone else
        title = g.amount_cents == null ? honoreeQuiet(g.tribute_type) : honoreeLine(g.tribute_type, g.anonymous ? "Someone" : g.giver_name, fmtFull(g.amount_cents / 100));
        body = "Their own giving does not include it.";
        return { title, body, meta, by, type };
      }
      title = `${fmtFull(Number(g.amount))}${g.fund_name ? ` to ${g.fund_name}` : ""}${g.payment_method && g.payment_method !== "Needs you" ? ` · ${g.payment_method}` : ""}`;
      // FLOWS-14 (W-1115-Finance-02X): a refund row has no thank-you state; a gift refunded in full needs none.
      const ts = thankState(g);
      body = !ts ? (g.refund_reason ? `A refund: ${g.refund_reason}.` : "A refund, not a gift.")
        : ts.key === "refunded" ? `${ts.words}.`
        : (ts.key === "thanked" ? `Thanked${g.acknowledged_via ? ` by ${g.acknowledged_via}` : ""}${g.acknowledged_by_name ? `, ${g.acknowledged_by_name}` : ""}.` : `${ts.words}.`)
          + [taxLetterWords(g), receiptWords(g)].filter(Boolean).map(w => ` ${w}.`).join("");   // THANKS-1, FIX-156: the tax letter and the receipt are their own facts
      { const tw = tributeLine(g.tribute_type, g.tribute_name); if (tw) body = `${tw}. ${body}`; }   // SAFE-2 item 2
      if (g.unconfirmed) body = "Amount not confirmed yet, so it is in no total.";   // FIX-70 item 5
      if (g.anonymous) body = `${ANON_MARK}. ${body}`;   // SAFE-3 item 3
      by = g.created_by_name || "";
    }
    return { title, body, meta, by, type };
  };
  const loggedOf = it => it.logged || (it.m && byId[it.m.interactionId]) || null;
  const q = String(search || "").trim().toLowerCase();
  const shownQ = q ? shown.filter(it => { const d = describe(it); return [d.title, d.body, d.meta, d.type, d.by].some(x => typeof x === "string" && x.toLowerCase().includes(q)); }) : shown;
  const monthOf = it => {
    const d = it.undated || !it.date ? null : new Date(String(it.date).slice(0, 10) + "T12:00:00");
    return d && !isNaN(d.getTime()) ? d.toLocaleDateString("en-US", { month: "short", year: "numeric" }) : "No date";   // FEEL-1: never "Invalid Date"
  };
  return (
    <section aria-label={lately ? "Lately" : "Conversations and meetings"} data-testid={lately ? "dp-lately" : "dp-timeline"} data-fixed={fixed || undefined} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {lately ? <h2 style={{ margin: 0, fontSize: 13, fontFamily: "var(--font-sans)", fontWeight: 600 }}>Lately</h2>
      : <div style={{ display: "flex", justifyContent: fixed ? "flex-end" : "space-between", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
        {!fixed && <h2 style={{ margin: 0, fontSize: 13, fontFamily: "var(--font-sans)", fontWeight: 600 }}>{heading || `Everything with ${first}`}</h2>}
        {fixed && subChips && <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginRight: "auto" }} role="group" aria-label="Show">
          {TIMELINE_FILTERS.filter(([k]) => subChips.includes(k) && (k === fixed || items.some(i => i.bucket === k))).map(([k, l]) => chip(k, l))}
        </div>}
        <div role="group" aria-label="View" style={{ display: "inline-flex", gap: 2, padding: 2, border: "1px solid " + CHIP_EDGE, borderRadius: 10 }}>
          {seg("cards", "Timeline")}{seg("list", "List")}
        </div>
      </div>}
      {!fixed && !lately && !noChips && <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }} role="group" aria-label="Show">
        {TIMELINE_FILTERS.filter(([k]) => (k !== "service" || (service || []).length > 0) && ((k !== "stage" && k !== "activity") || items.some(i => i.bucket === k))).map(([k, l]) => chip(k, l))}
      </div>}
      {!lately && (filter === "all" || filter === "email") && massCount > 0 && <label data-testid="dp-hide-mass" style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13, color: T.ink, cursor: "pointer", alignSelf: "flex-start" }}>
        <input type="checkbox" checked={hideMass} onChange={e => setPref({ hideMass: e.target.checked })} style={{ accentColor: T.greenLine }}/>
        Hide mass emails <span style={{ color: T.ink3 }}>(campaigns, appeals and sequence steps sent to many people)</span>
      </label>}
      {quietInbox && !lately && <div data-testid="dp-connect-inbox" style={{ fontSize: 13, color: T.ink3 }}>
        {onConnect ? <button type="button" onClick={onConnect} style={{ background: "none", border: "none", padding: 0, color: T.greenText, fontWeight: 700, textDecoration: "underline", cursor: "pointer", font: "inherit" }}>Connect your inbox</button> : "Connect your inbox"} to see emails and meetings.
      </div>}
      {!shownQ.length && <div style={{ fontSize: 14, color: T.ink3 }}>{q ? `Nothing matches "${search.trim()}".` : filter === "file" ? "No files attached to conversations or notes yet." : filter === "task" ? `No tasks for ${first}.` : "Nothing here yet."}</div>}
      {view === "list" && shownQ.length > 0 && <TimelineListView
        rows={shownQ.slice(0, limit).map(it => { const d = describe(it); const lg = loggedOf(it);
          return { id: it.id, kind: it.kind, dateLabel: (it.undated ? "No date" : relDay(it.date)), type: d.type, mass: !!it.mass,
            summary: typeof d.title === "string" ? d.title : "", by: d.by, files: lg ? (filesBy[lg.id] || []) : [] }; })}
        onOpen={r => { const t = shownQ.find(x => x.id === r.id); if (t && t.kind === "task") { taskSheet.open(t.task); return; } setPref({ view: "cards" }); setOpenId(r.id); }}/>}
      {view !== "list" && shownQ.slice(0, limit).map((it, ix, arr) => {
        const isOpen = openId === it.id;
        const { title, body, meta } = describe(it);
        let extra = null;
        if (it.kind === "email" || (it.kind === "file" && it.mf)) extra = <MailFileLinks files={it.mf ? [it.mf] : (it.t.mailFiles || [])}/>;
        if (it.kind === "email") {
          const t = it.t;
          if (isOpen) extra = <>{extra}{(t.ids || []).map(id => byId[id]).filter(Boolean).map(x => {
            let mm = {}; try { mm = typeof x.metadata === "string" ? JSON.parse(x.metadata || "{}") : (x.metadata || {}); } catch {}
            return <div key={x.id} style={{ borderTop: "1px solid " + T.hair, paddingTop: 10, marginTop: 10, fontSize: 14, lineHeight: 1.55 }}>
              <div style={{ fontSize: 12, color: T.ink3 }}>{relDay(x.date)} · {mm.direction === "inbound" ? `From ${first}` : mm.direction === "outbound" ? `To ${first}` : "Email"}</div>
              <div style={{ whiteSpace: "pre-wrap" }}>{String(x.note || "").split("\n").slice(1).join("\n").trim() || String(x.note || "")}</div>
              {mm.provider && mm.message_id && <button type="button" onClick={async e => { e.stopPropagation();
                if (!(await askConfirm({ title: "Remove this email from the record?", body: "Steward will not log it again. This cannot be undone.", yes: "Remove", danger: true }))) return;
                apiFetch("/mailbox/forget", { method: "POST", body: JSON.stringify({ interactionId: x.id }) }).then(() => onChanged && onChanged()).catch(() => {}); }}
                style={{ background: "none", border: "none", padding: 0, marginTop: 6, color: T.ink3, fontSize: 13, cursor: "pointer", textDecoration: "underline", font: "inherit" }}>Remove from the record</button>}
            </div>;
          })}</>;
        } else if (it.kind === "meeting" && it.m) {
          const m = it.m;
          if (isOpen) extra = <div style={{ fontSize: 14, color: T.ink3, marginTop: 8, lineHeight: 1.6 }}>
            {m.location && <div>{m.location}</div>}
            <div>{whenLabel(m.startsAt)} · from {ownerFirst(m)}'s {PROVIDER_CAL[m.provider] || "calendar"}</div>
            {!m.loggedAt && onLog && <button type="button" onClick={e => { e.stopPropagation(); onLog(m); }} style={{ ...btnOutline, marginTop: 10, padding: "8px 14px", minHeight: 36, fontSize: 14 }}>Log how it went</button>}
          </div>;
        } else if (it.kind === "gift") {
          const g = it.g;
          if (isOpen) extra = <div style={{ fontSize: 14, color: T.ink3, marginTop: 8 }}>{g.type ? `${giftTypeLabel(g.type)} · ` : ""}{displayDate(g.date)}{shownNote(g.notes) ? ` · ${shownNote(g.notes)}` : ""}</div>;
        } else if (it.kind === "file" && it.f) {
          extra = <AttachmentChips files={[it.f]} canRemove={canWrite}/>;
        }
        // PARITY-1 Part B — the files on this entry, and "Attach a file".
        const lg = it.kind === "file" ? null : loggedOf(it);
        const files = lg ? (filesBy[lg.id] || []) : [];
        const attachRow = lg && lg.id && (files.length > 0 || (canWrite && isOpen)) ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 4 }}>
            <AttachmentChips files={files} canRemove={canWrite}/>
            {canWrite && isOpen && <AttachButton interactionId={lg.id}/>}
          </div>) : null;
        const card = (
          <div key={it.id} className="tl-card" id={it.kind === "gift" && !it.g.matched ? `gift-${it.g.id}` : it.kind === "service" ? `shift-${it.v.id}` : it.logged && it.logged.id ? `item-${it.logged.id}` : undefined} role="button" tabIndex={0} aria-expanded={isOpen} data-kind={it.kind}
            data-task-id={it.kind === "task" ? it.task.id : undefined} data-task-state={it.kind === "task" ? taskRowOf(it.task).state : undefined}
            onClick={() => setOpenId(isOpen ? null : it.id)} onKeyDown={e => { if (e.target !== e.currentTarget) return; if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setOpenId(isOpen ? null : it.id); } }}
            style={{ background: T.white, borderRadius: 16, padding: "22px 26px", display: "grid", gridTemplateColumns: "44px minmax(0, 1fr) auto", gap: 18, alignItems: "start", cursor: "pointer" }}>
            {/* FLOWS-17: a task's square is a checkbox that ticks it (TaskTick), never a picture of one. */}
            {it.kind === "task" ? <TaskTick task={it.task} done={taskRowOf(it.task).done} canWrite={canWrite} icon={ICON.task}
              onNeedsOutcome={onTaskOutcome} onSay={w => setTickSaid(m => ({ ...m, [it.task.id]: w }))}/>
            : <div style={{ width: 44, height: 44, borderRadius: 12, background: TILE_BG[it.kind], color: it.kind === "meeting" ? T.inkInverse : T.ink,
              border: it.kind === "talk" ? "1px solid " + T.bg3 : "none", boxSizing: "border-box",
              display: "flex", alignItems: "center", justifyContent: "center", fontFamily: SERIF, fontSize: 20 }}>{it.kind === "gift" || it.kind === "pledge" ? "$" : it.kind === "talk" && touchOf(it.logged) ? <TouchIcon kind={touchOf(it.logged).kind}/> : ICON[it.kind]}</div>}
            <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
              <div style={{ fontSize: 16, fontWeight: 600 }}>{it.kind === "task" ? <TaskTitleButton task={it.task} onOpen={taskSheet.open} testid="tl-task-open">{title}</TaskTitleButton> : title}{it.mass && <span style={{ marginLeft: 8, fontSize: 12, fontWeight: 500, color: T.ink3 }}>Mass email</span>}</div>
              {body && <div style={{ fontSize: 15, fontWeight: 300, lineHeight: 1.5, color: T.ink3, whiteSpace: typeof body === "string" ? "pre-wrap" : undefined }}>{body}</div>}
              {meta && <div style={{ fontSize: 13, color: it.kind === "meeting" && meta.startsWith("Next") ? T.greenText : T.ink3, fontWeight: it.kind === "meeting" && meta.startsWith("Next") ? 600 : 400 }}>{meta}</div>}
              {extra}
              {it.sig && it.sig.ref && <SignalLink refItem={it.sig.ref} donorId={donor && donor.id}/>}
              {it.kind === "task" && tickSaid[it.task.id] && <div role="status" data-testid="tl-task-said" style={{ fontSize: 13, color: T.ink3 }}>{tickSaid[it.task.id]}</div>}
              {attachRow}
            </div>
            <div style={{ fontSize: 14, color: T.ink3, textAlign: "right", whiteSpace: "nowrap" }}>{(it.undated ? "No date" : relDay(it.date))}
              {/* FIX-14 Part 2: Edit/Delete and "Edited" on a logged meeting. */}
              {renderActions && lg && <div>{renderActions(lg)}</div>}
            </div>
          </div>
        );
        if (!byMonth) return card;
        const mo = monthOf(it), firstOfMonth = ix === 0 || monthOf(arr[ix - 1]) !== mo;
        return (
          <div key={it.id} className="tl-month-row" style={{ display: "grid", gridTemplateColumns: "76px minmax(0,1fr)", gap: 16, alignItems: "start" }}>
            <div className="tl-month" data-testid={firstOfMonth ? "tl-month" : undefined} style={{ fontSize: 11, fontWeight: 700, color: T.ink3, paddingTop: 24 }}>{firstOfMonth ? mo : ""}</div>
            {card}
          </div>
        );
      })}
      {!lately && shownQ.length > limit && <button type="button" onClick={() => setLimit(l => l + 20)} style={{ ...btnOutline, alignSelf: "flex-start" }}>Show {Math.min(20, shownQ.length - limit)} more</button>}
      {taskSheet.ui}
      {lately > 0 && onSeeAll && <button type="button" data-testid="dp-lately-see-all" onClick={onSeeAll}
        style={{ background: "none", border: "none", padding: 0, alignSelf: "flex-start", color: T.greenText, fontWeight: 700, fontSize: 14, textDecoration: "underline", cursor: "pointer", fontFamily: "inherit" }}>See everything with {first}</button>}
    </section>
  );
}

// FIX-22 · "1 attachment" on an email opens the message where the file is.
// FIX-25: on a demo org the emails were seeded, so there is no message to
// open; the server marks them `demo` and this says so in place of a link.
function MailFileLinks({ files }) {
  const list = (files || []).filter(f => f.url || f.demo);
  if (!list.length) return null;
  return <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
    {list.map(f => f.demo ? <span key={f.interactionId} data-testid="mail-file-demo" style={{ fontSize: 14, color: T.ink3 }}>
      Demo email: on a real account this opens the message in Gmail or Outlook</span> : <a key={f.interactionId} href={f.url} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}
      data-testid="mail-file-link" style={{ fontSize: 14, color: T.greenText, fontWeight: 600 }}>
      Open {f.count === 1 ? "the attachment" : `the ${f.count} attachments`} in {f.owner ? `${f.owner}'s ` : ""}{f.app}</a>)}
  </div>;
}

// ── FIX-14 Part 1 — A LOGGED CONVERSATION, READABLE ────────────────────────
// Titled by what it was and where ("Meeting at Starbucks", or "Meeting"); the
// first line of the note is not a title. The note keeps its own line breaks,
// and a run of "Label: value" lines (the touchpoint form writes them) shows as
// labelled rows.
const KIND_WORD = { meeting: "Meeting", call: "Call", email: "Email", note: "Note", ask: "Ask", stewardship: "Stewardship", stage_change: "Stage change" };
function metaOf(i) {
  try { return typeof i?.metadata === "string" ? JSON.parse(i.metadata || "{}") : (i?.metadata || {}); } catch { return {}; }
}
// FLOWS-6 (W-1110-Donors-36X): "From your note", drawn only around the chips there are.
export function HeardCard({ last, onChanged }) {
  return <ConversationChips interactionId={last.id} onChanged={onChanged}
    heading={<div style={{ fontSize: 13, fontWeight: 700, color: T.ink }}>From your note: {conversationTitle(last)}, {displayDateShort(last.date, orgTodayCivil())}</div>}
    wrap={inner => <section data-testid="dp-heard" style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 12, padding: "14px 18px", display: "flex", flexDirection: "column", gap: 6 }}>{inner}</section>}/>;
}
export function conversationTitle(i) {
  const meta = metaOf(i);
  const word = meta.touch === "visit" ? "Visit" : KIND_WORD[i?.type || "meeting"] || "Meeting";
  const place = i?.location || meta.location || (noteFields(i?.note).find(f => /^location$/i.test(f.label)) || {}).value || "";
  return place ? `${word} at ${place}` : word;
}
export function NoteBody({ note }) {
  const text = String(note || "").trim();
  if (!text) return null;
  const lines = text.split(/\r?\n/);
  const fields = noteFields(text);
  if (fields.length >= 2) {
    const rows = lines.map((line, k) => {
      const f = noteFields(line)[0];
      return f ? { k, label: f.label, value: f.value } : line.trim() ? { k, text: line.trim() } : null;
    }).filter(Boolean).filter(r => !(r.label && /^location$/i.test(r.label)));
    return (
      <dl data-testid="note-fields" style={{ margin: 0, display: "grid", gridTemplateColumns: "minmax(0, max-content) minmax(0, 1fr)", gap: "4px 14px" }}>
        {rows.map(r => r.label
          ? [<dt key={r.k + "l"} style={{ fontSize: 12, color: T.ink3, paddingTop: 3 }}>{r.label}</dt>,
             <dd key={r.k + "v"} style={{ margin: 0, color: T.ink, whiteSpace: "pre-wrap" }}>{r.value}</dd>]
          : <dd key={r.k} style={{ margin: 0, gridColumn: "1 / -1", color: T.ink, whiteSpace: "pre-wrap" }}>{r.text}</dd>)}
      </dl>
    );
  }
  return <div style={{ whiteSpace: "pre-wrap", color: T.ink3 }}>{text}</div>;
}

// What Steward heard in a note, as chips. Each one does nothing until a person
// presses it; "Not now" is remembered too. POSTs from this page only.
// FLOWS-6 (W-1110-Donors-36X): `heading` and `wrap` draw the card around the
// chips only when there is something to answer: a heading over nothing read as
// a Coming up entry with no date and no Mark done.
export function ConversationChips({ interactionId, onChanged, heading = null, wrap = null }) {
  const [d, setD] = useState(null);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  useEffect(() => {
    let alive = true;
    setD(null); setMsg("");
    apiFetch(`/interactions/${interactionId}/suggest`, { method: "POST", body: "{}" })
      .then(r => { if (alive) setD(r); }).catch(() => { if (alive) setD({ suggestions: [] }); });
    return () => { alive = false; };
  }, [interactionId]);
  const framed = node => wrap ? wrap(<>{heading}{node}</>) : node;
  if (!d || !(d.suggestions || []).length) return msg ? framed(<div role="status" style={{ fontSize: 13, color: T.ink }}>{msg}</div>) : null;
  const answer = async (c, yes) => {
    setBusy(c.kind); setMsg("");
    try {
      const body = { kind: c.kind, answer: yes ? "yes" : "no" };
      if (yes && c.kind === "next") Object.assign(body, { label: c.stepLabel || "Follow up", due: c.due });
      if (yes && c.kind === "spouse") Object.assign(body, { name: c.fullName || c.name, matchId: c.matchId || undefined });
      const r = await apiFetch(`/interactions/${interactionId}/chips`, { method: "POST", body: JSON.stringify(body) });
      setD(prev => ({ ...prev, suggestions: prev.suggestions.filter(x => x.kind !== c.kind) }));
      setMsg(r.sentence || "");
      if (yes && onChanged) onChanged();
    } catch (e) { setMsg(errorMessage(e, "That did not save.")); }
    setBusy("");
  };
  return framed(
    <div data-testid="conversation-chips" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ fontSize: 12, color: T.ink3 }}>{d.sentence}</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {d.suggestions.map(c => (
          <span key={c.kind} style={{ display: "inline-flex", alignItems: "center", border: "1px solid " + T.ink, borderRadius: 999, background: T.white }}>
            <button type="button" data-chip={c.kind} disabled={!!busy} onClick={() => answer(c, true)} title={c.quote ? `From the note: "${c.quote}"` : undefined}
              style={{ background: "none", border: "none", padding: "7px 6px 7px 14px", font: "600 14px var(--font-sans)", color: T.ink, cursor: busy ? "wait" : "pointer" }}>
              {busy === c.kind ? "Saving…" : c.label}
            </button>
            <button type="button" aria-label={`Not now: ${c.label}`} disabled={!!busy} onClick={() => answer(c, false)}
              style={{ background: "none", border: "none", padding: "7px 12px 7px 6px", fontSize: 13, color: T.ink3, cursor: "pointer" }}>Not now</button>
          </span>
        ))}
      </div>
      {msg && <div role="status" style={{ fontSize: 13, color: T.ink }}>{msg}</div>}
    </div>
  );
}

// ── THE RAIL ────────────────────────────────────────────────────────────────
export function RelationshipRail({ rel, donor, onReload, nextSlot = null, rhythmSlot = null, inboxConnected = true, yearOnly = false }) {
  const [booking, setBooking] = useState(false);
  const [invite, setInvite] = useState(false);
  const [title, setTitle] = useState("");
  const [place, setPlace] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  // FIX-34: with more than one calendar connected, "Add to:" picks which one.
  const [calPick, setCalPick] = useState(null);
  if (!rel) return null;
  const first = firstNameOf(donor?.name) || "them";
  const cals = (rel.calendars && rel.calendars.list) || [];
  const calChoice = calPick || (rel.calendars && rel.calendars.defaultProvider) || null;
  const y = rel.thisYear || {};
  const n = y.meetings?.value || 0;
  const monthsElapsed = Math.max(1, Number(String(rel.today || "").slice(5, 7)) || new Date().getMonth() + 1);
  const next = (rel.upcoming || [])[0];
  const book = async body => {
    setBusy(true); setMsg("");
    try {
      const r = await apiFetch(`/donors/${donor.id}/book-visit`, { method: "POST",
        body: JSON.stringify({ ...body, title: title.trim() || `Visit with ${donor.name}`, location: place.trim() || undefined, inviteDonor: invite,
          ...(cals.length > 1 && calChoice ? { provider: calChoice } : {}) }) });
      setMsg(r.sentence); setBooking(false); onReload && onReload();
    } catch (e) { setMsg(e?.sentence || errorMessage(e, "Nothing was added to your calendar.")); }
    setBusy(false);
  };
  // PROFILE-3: on the profile's rail (yearOnly) this is one white card under a brass label, like every rail section.
  const INK_ON = yearOnly ? T.ink : T.inkInverse, DIM_ON = yearOnly ? T.ink3 : T.sage400;
  const H = ({ children, gold }) => <div style={{ fontSize: 12, color: gold ? (yearOnly ? T.brassText : T.gold) : DIM_ON }}>{children}</div>;
  const Row = ({ k, v }) => <div style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 15 }}><span>{k}</span><span style={{ textAlign: "right" }}>{v}</span></div>;
  return (
    <div data-testid="dp-rail-relationship" style={yearOnly ? { display: "flex", flexDirection: "column", gap: 8, padding: "0 0 16px" } : { display: "flex", flexDirection: "column", gap: 30, paddingBottom: 24, marginBottom: 8, borderBottom: "1px solid " + T.green650 }}>
      {/* PROFILE-1 (header): yearOnly is the profile's rail, which draws Next
          step, Coming up and the journey as cards of its own. */}
      {!yearOnly && (nextSlot || <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <H gold>Next step</H>
        <div style={{ fontFamily: SERIF, fontSize: 26, lineHeight: 1.2 }}>{rel.nextStep?.label || "Nothing planned yet."}</div>
        {rel.nextStep?.due && <div style={{ fontSize: 14, color: T.sage400 }}>Due {relDay(rel.nextStep.due)}</div>}
      </div>)}
      {!yearOnly && (rhythmSlot || <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <H>Meeting rhythm · last 12 months</H>
        <div role="img" aria-label={rel.rhythmSentence} title={rel.rhythmSentence}
          style={{ display: "grid", gridTemplateColumns: "repeat(12, minmax(0, 1fr))", gap: 5 }}>
          {(rel.rhythm || []).map(m => (
            <div key={m.month} data-month={m.month} data-count={m.count}
              title={`${new Date(m.from + "T12:00:00").toLocaleDateString("en-US", { month: "long", year: "numeric" })}: ${countLabel(m.count, "meeting")}${m.upcoming ? ", one still to come" : ""}`}
              style={{ height: 30, borderRadius: 4, boxSizing: "border-box",
                background: m.count > 0 ? T.gold : m.upcoming ? "transparent" : "rgba(240,237,230,0.12)",
                border: m.count === 0 && m.upcoming ? "1.5px dashed " + T.gold : "none" }}/>
          ))}
        </div>
        <div style={{ fontSize: 14, color: T.sage400, lineHeight: 1.5 }}>
          {n ? `${countLabel(n, "meeting")} this year${n > 1 ? `, about every ${Math.max(1, Math.round(monthsElapsed / n))} ${plural(Math.round(monthsElapsed / n), "month")}` : ""}.` : "No meetings yet this year."}
          {next ? ` The next one is ${relDay(next.date || next.startsAt).toLowerCase() === "tomorrow" ? "tomorrow" : relDay(next.date || next.startsAt)}.` : ""}
        </div>
      </div>)}
      {!yearOnly && (inboxConnected || (rel.upcoming || []).length > 0) && <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <H>Coming up</H>
        {(rel.upcoming || []).slice(0, 4).map(e => <Row key={e.id} k={e.title} v={<span style={{ color: T.sage400 }}>{relDay(e.date || e.startsAt)}</span>}/>)}
        {!(rel.upcoming || []).length && <div style={{ fontSize: 14, color: T.sage400 }}>Nothing coming up, on a calendar or logged ahead.</div>}
      </div>}
      {yearOnly && <h4 style={{ margin: 0, fontSize: 12.5, fontWeight: 700, fontVariantCaps: "small-caps", letterSpacing: "0.04em", color: T.gold500, lineHeight: 1.3 }}>This fiscal year</h4>}
      <div style={yearOnly ? { display: "flex", flexDirection: "column", gap: 12, background: T.white, color: T.ink, borderRadius: 12, padding: "14px 16px" } : { display: "flex", flexDirection: "column", gap: 12 }}>
        {!yearOnly && <H>This fiscal year</H>}
        {(inboxConnected || y.emails?.value || n) ? <><Row k="Emails" v={<><Figure value={y.emails?.value || 0} kind="count" label="Emails this fiscal year" definition="Every email with this person on the record since the start of your fiscal year, either way." source={y.emails?.source} variant="inline"/>{" · "}<Figure value={y.fromThem?.value || 0} kind="count" label={`Emails from ${first} this year`} definition={`Every email from ${first} on the record this year.`} source={y.fromThem?.source} variant="inline"/> from {first}</>}/>
        <Row k="Meetings" v={<Figure value={n} kind="count" label="Meetings this fiscal year" definition="Every meeting with this person since the start of your fiscal year, from a connected calendar or logged by hand." source={y.meetings?.source} variant="inline"/>}/></>
          : <div data-testid="dp-rail-connect-inbox" style={{ fontSize: yearOnly ? 13 : 14, color: DIM_ON }}>Connect your inbox to see emails and meetings.</div>}
        <Row k="Given" v={<Figure value={y.given?.value || 0} kind="money" label="Given this fiscal year" definition="Every gift from this person since the start of your fiscal year, to the cent." source={y.given?.source} variant="inline"/>}/>
      </div>
      {!booking && <button type="button" data-testid="dp-book-visit" onClick={() => setBooking(true)}
        style={yearOnly ? { padding: "0 14px", minHeight: 40, border: "1px solid " + T.bg3, borderRadius: 9, background: T.white, color: T.ink, font: "700 13px var(--font-sans)", cursor: "pointer" } : { padding: "14px 18px", minHeight: 48, border: "1.5px solid " + T.inkInverse, borderRadius: 10, background: "transparent", color: T.inkInverse, font: "600 15px var(--font-sans)", cursor: "pointer" }}>Book a visit on your calendar</button>}
      {booking && (
        <div data-testid="dp-book-form" style={{ display: "flex", flexDirection: "column", gap: 10, color: T.inkInverse }}>{/* FIX-222: it sits on the dark rail itself, not on a white card: its words were ink on dark green */}
          <div style={{ fontSize: 12, color: T.sage400 }}>Book a visit</div>
          <input value={title} onChange={e => setTitle(e.target.value)} placeholder={`Visit with ${donor.name}`} aria-label="Title" style={{ ...input, padding: 8 }}/>
          <input value={place} onChange={e => setPlace(e.target.value)} placeholder="Where (optional)" aria-label="Where" style={{ ...input, padding: 8 }}/>
          <TimeForm onSubmit={book} submitLabel="Add to my calendar" busy={busy}
            extra={<>
              {cals.length > 1 && <label data-testid="dp-book-calendar" style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 14, width: "100%" }}>
                Add to:
                <select value={calChoice || ""} onChange={e => setCalPick(e.target.value)} aria-label="Add to which calendar"
                  style={{ ...input, width: "auto", padding: "4px 8px" }}>
                  {cals.map(c => <option key={c.provider} value={c.provider}>{c.label}{c.healthy ? "" : " (last read failed)"}</option>)}
                </select>
              </label>}
              <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 14, width: "100%" }}>
                <input type="checkbox" checked={invite} onChange={e => setInvite(e.target.checked)}/>
                Also invite {first}. Their invitation comes from your calendar.
              </label></>}/>
          <button type="button" onClick={() => setBooking(false)} style={{ background: "none", border: "none", color: T.sage400, cursor: "pointer", fontSize: 14, alignSelf: "flex-start" }}>Cancel</button>
        </div>
      )}
      {msg && <div role="status" style={{ fontSize: 14, color: T.inkInverse, lineHeight: 1.5 }}>{msg}</div>}
    </div>
  );
}

// ── HOW DID IT GO ───────────────────────────────────────────────────────────
// FIX-14 Part 1 — the org's calendar (this was the UTC day of a local instant).
const plus = (iso, days) => orgTodayPlus(days, new Date(iso));
const chipId = c => [c.kind, c.amount || "", c.payments || "", c.fundId || "", c.label].join("|");   // FIX-242: what the chip says, not its place
const FREQ_FOR = { 2: "semiannual", 4: "quarterly", 12: "monthly" };

export function AfterMeetingForm({ meeting, onDone }) {
  const person = (meeting.people || [])[0] || null;
  const first = firstNameOf(person?.name) || "them";
  const [note, setNote] = useState("");
  const [chips, setChips] = useState([]);
  const [chipNote, setChipNote] = useState("");   // FIX-12 Part 7b: says so when AI is off
  const [removed, setRemoved] = useState({});
  const [confirmed, setConfirmed] = useState({});
  const [next, setNext] = useState("");
  const [nextTouched, setNextTouched] = useState(false);
  const [due, setDue] = useState(plus(Date.now(), 7));
  // FIX-33 Part 3b: the meeting card's fields. The date, place and who
  // attended come from the meeting itself and are shown, not asked.
  const [takeaways, setTakeaways] = useState("");
  const [cares, setCares] = useState("");
  const [askAmount, setAskAmount] = useState("");
  const [askOutcome, setAskOutcome] = useState("");
  const [noNext, setNoNext] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const held = useRef({});      // FIX-242: the money that is in, by kind, as the server holds it
  const unsure = useRef({});    // and the money whose answer never came, by kind, as it was asked
  const noteUnsure = useRef(false);   // the same for the note
  const msgRef = useRef(null);
  useEffect(() => { if (msg) msgRef.current?.scrollIntoView({ block: "nearest" }); }, [msg]);   // it can sit below the edge of the box
  const timer = useRef(null);
  useEffect(() => {
    clearTimeout(timer.current);
    // FIX-242: a confirmation belongs to what she read. A chip that is gone, or now says something else, is asked again.
    const show = list => { setChips(list); setConfirmed(x => Object.fromEntries(list.map(chipId).filter(i => x[i]).map(i => [i, true]))); };
    let current = true;   // an answer about older words never replaces a newer one's chips
    if (!note.trim()) { show([]); return; }
    timer.current = setTimeout(() => {
      apiFetch(`/calendar/events/${meeting.id}/suggest`, { method: "POST", body: JSON.stringify({ note }) })
        .then(r => {
          if (!current) return;
          show(r.suggestions || []);
          setChipNote(/AI is turned off/.test(r.sentence || "") ? r.sentence : "");
          const n = (r.suggestions || []).find(c => c.kind === "next");
          if (n && !nextTouched) setNext(n.text);
        }).catch(() => {});
    }, 500);
    return () => { current = false; clearTimeout(timer.current); };
  }, [note]);
  // FIX-246: she picks the day the pledge is due. It was the day they met, so it was late, and chased, the next morning.
  const inAMonth = plus(meeting.startsAt, 30);
  const [pledgeDue, setPledgeDue] = useState(inAMonth);
  const [askDue, setAskDue] = useState(false);
  const samePledge = useRef("");   // the pledge she said is already on file, as it was asked
  const live = chips.filter(c => !removed[chipId(c)] && c.kind !== "next");
  const isOn = c => !!confirmed[chipId(c)];
  const pledge = live.find(c => c.kind === "pledge" && isOn(c));
  const gift = live.find(c => c.kind === "gift" && isOn(c));
  const fund = live.find(c => c.kind === "fund" && isOn(c));
  // FIX-242: THE MONEY FIRST, THE NOTE LAST, so the meeting keeps asking until everything she confirmed is in. The note
  // used to go first: when the pledge's own request then failed, Save again was refused ("already has a note") and the
  // pledge was lost. The money carries a key made of the meeting and the person, so pressing again never makes a second.
  const isIn = kind => findSaved(meeting.id, person.id, kind);
  const save = async e => {
    e.preventDefault();
    if (!amountsOk(askAmount)) return;   // FIX-70 item 4: nothing is sent while a box says it can't read the amount
    if (person && pledge && !pledgeDue) { setAskDue(true); return; }   // FIX-246: said under the box
    setBusy(true); setMsg("");
    const meetingDay = civilDayOf(meeting.startsAt);   // FIX-14 Part 1
    const asks = person ? [pledge && { kind: "pledge", amount: pledge.amount, payments: pledge.payments > 1 ? pledge.payments : 1, due: pledgeDue },
      gift && { kind: "gift", amount: gift.amount, fundId: fund?.fundId || null, fund: fund?.label }].filter(Boolean) : [];
    const send = {
      // FIX-246: one like it on file, or a year that looks like a slip, asks first.
      pledge: ask => sendAsking(a => apiFetch(`/donors/${person.id}/pledges`, { method: "POST", body: JSON.stringify({ idempotencyKey: meetingKey(meeting.id, person.id, "pledge"),
        amount: ask.amount, dueDate: ask.due, notes: `From the meeting on ${meetingDay}${fund ? `, for ${fund.label}` : ""}.`,
        ...(ask.payments > 1 ? { installmentCount: ask.payments, frequency: FREQ_FOR[ask.payments] || "annual" } : {}), ...a }) }), askConfirm),
      // SAFE-6 item 3: far outside the pattern or already on file asks first; "Go back" leaves the gift unrecorded.
      gift: ask => sendAsking(a => apiFetch(`/donors/${person.id}/gifts`, { method: "POST", body: JSON.stringify({ idempotencyKey: meetingKey(meeting.id, person.id, "gift"), amount: ask.amount, date: meetingDay,
        fundId: ask.fundId || undefined, askIfOnFile: true, ...a }) }), askConfirm),
    };
    const kept = [];
    let doing = null, giftLeft = false;
    try {
      // Turned off after its answer was lost: it may be in all the same, and the last line has to be true.
      for (const kind of Object.keys(unsure.current)) if (!asks.some(a => a.kind === kind)) {
        doing = unsure.current[kind];
        const row = await isIn(kind).catch(err => { throw Object.assign(err, { cantTell: true }); });
        if (row) { held.current[kind] = row; delete unsure.current[kind]; }   // not there yet can still be on its way: ask again next time
      }
      for (const ask of asks) {
        doing = ask;
        const asked = JSON.stringify(ask);
        if (samePledge.current === asked) { kept.push(samePledgeWords(ask)); continue; }
        let row;
        try {
          const r = await send[ask.kind](ask);
          if (r === SAME_PLEDGE) { samePledge.current = asked; delete unsure.current.pledge; kept.push(samePledgeWords(ask)); continue; }
          if (!r && ask.kind === "pledge") throw NOT_ANSWERED;   // closed without an answer: nothing is dropped, the form stays
          if (!r) { giftLeft = true; delete unsure.current.gift; continue; }
          row = heldAs(ask.kind, r.gift || r);
          if (ask.kind === "gift" && !r.duplicate) track("gift_recorded", { via: "meeting" });
        } catch (err) {
          // Refused, or nobody answered: said as it is. Failed on the way: it can have failed just after it was saved, so ask.
          // Refused after an answer was lost: the refusal is about this press, and the earlier one may have saved it, so ask too.
          if (noAnswer(err) || !(err?.status >= 500 || unsure.current[ask.kind])) throw err;
          row = await isIn(ask.kind).catch(() => { throw Object.assign(err, { cantTell: true }); });
          if (!row) { delete held.current[ask.kind]; throw err; }
        }
        held.current[ask.kind] = row; delete unsure.current[ask.kind];
        kept.push(alreadySaved(ask, row));
      }
      doing = null;
      await apiFetch(`/calendar/events/${meeting.id}/log`, { method: "POST", body: JSON.stringify({ note, nextStep: next.trim() || null,
        nextStepDate: next.trim() ? due : null, takeaways, cares, askAmount: askAmount === "" ? null : Number(askAmount), askOutcome: askOutcome || null }) });
      // The server opens the next step with its date when she saved one (FIX-33); a second request here would make it twice.
      onDone && onDone(savedWords({ held: Object.values(held.current), nextStep: !!(person && next.trim()), giftLeft, kept }));
    } catch (err) {
      const known = !!doing && !!held.current[doing.kind];   // it was already in: only the note is waiting
      if (!doing && noAnswer(err)) noteUnsure.current = true;
      const cantTell = !known && (noAnswer(err) || !!err?.cantTell);   // about what it stopped at; the note's own lost answer is said apart
      if (doing && cantTell) unsure.current[doing.kind] = doing;
      const from = doing ? asks.findIndex(a => a.kind === doing.kind) : asks.length;
      const waiting = (from < 0 ? [doing, ...asks] : asks.slice(from)).filter(a => !held.current[a.kind]);
      setMsg(stoppedWords(err, { held: Object.values(held.current), waiting, kept, unsure: cantTell, noteUnsure: noteUnsure.current }));
    }
    setBusy(false);
  };
  const saveLabel = pledge ? "Save and record the pledge" : gift ? "Save and record the gift" : "Save";
  const end = new Date(meeting.endsAt);
  const hhmm = d => orgTimeOf(d).replace(/ [AP]M$/, "");
  return (
    <div data-testid="after-meeting" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <div style={{ fontSize: 12, color: DARK_BRASS, fontWeight: 600 }}>
          {Date.now() - end.getTime() < 3 * 3600e3 ? "Just now" : relDay(meeting.startsAt)} · {hhmm(meeting.startsAt)} to {hhmm(meeting.endsAt)}
        </div>
        <h2 style={{ margin: 0, fontFamily: SERIF, fontWeight: 400, fontSize: 32, lineHeight: 1.12 }}>How did {meetingNoun(meeting.title)} with {first} go?</h2>
      </div>
      <form onSubmit={save} style={{ background: T.white, borderRadius: 20, padding: 20, display: "flex", flexDirection: "column", gap: 16 }}>
        <label htmlFor={`note-${meeting.id}`} style={{ fontSize: 13, color: T.ink3 }}>What happened</label>
        <textarea id={`note-${meeting.id}`} rows={5} value={note} onChange={e => setNote(e.target.value)}
          style={{ font: "16px/1.5 var(--font-sans)", color: T.ink, border: "1px solid " + T.hair, borderRadius: 12, padding: 12, resize: "none" }}/>
        {live.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <span style={{ fontSize: 13, color: T.ink3 }}>Steward heard</span>
            {chipNote && <span data-testid="chips-ai-off" style={{ fontSize: 13, color: T.ink3 }}>{chipNote}</span>}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {live.map(c => { const i = chipId(c); const on = isOn(c); return (
                <span key={i} data-chip={c.kind} data-confirmed={on ? "1" : "0"} style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "7px 12px", borderRadius: 999,
                  background: on ? T.bg2 : T.white, border: on ? "1px solid " + T.hair : "1px dashed " + CHIP_EDGE, fontSize: 14 }}>
                  <button type="button" onClick={() => setConfirmed(x => ({ ...x, [i]: !on }))} aria-pressed={on}
                    style={{ background: "none", border: "none", padding: 0, font: "inherit", color: T.ink, cursor: "pointer" }}>{on ? "✓ " : "Confirm "}{c.label}</button>
                  <button type="button" onClick={() => setRemoved(x => ({ ...x, [i]: true }))} aria-label={`Remove ${c.label}`}
                    style={{ background: "none", border: "none", padding: 0, color: T.ink3, cursor: "pointer", fontSize: 15 }}>×</button>
                </span>); })}
            </div>
            {pledge && <label style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", fontSize: 14, color: T.ink3 }}>{pledge.payments > 1 ? "First payment due" : "Pledge due"}
              <DateInput data-testid="after-pledge-due" value={pledgeDue} onChange={e => { setPledgeDue(e.target.value); if (e.target.value) setAskDue(false); }} style={{ ...input, width: 170, padding: 8 }}/>
              {pledgeDue === inAMonth && <span data-testid="after-pledge-due-why" style={{ fontSize: 13 }}>30 days after you met. Change it if you agreed another day.</span>}
              {askDue && !pledgeDue && <span role="alert" data-testid="after-pledge-due-needed" style={{ fontSize: 13, color: T.brassText }}>Pick when it is due.</span>}</label>}
            <span style={{ fontSize: 12, color: T.ink3 }}>Read from your note. Only what you confirm is recorded, and only when you save.</span>
          </div>
        )}
        <div data-testid="after-meeting-facts" style={{ fontSize: 14, color: T.ink3, lineHeight: 1.5 }}>
          {civilDayOf(meeting.startsAt)}{meeting.location ? ` · ${meeting.location}` : ""}{(meeting.people || []).length ? ` · with ${(meeting.people || []).map(p => p.name).join(", ")}` : ""}
        </div>
        <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13, color: T.ink3 }}>Key takeaways
          <textarea data-testid="after-takeaways" rows={2} value={takeaways} onChange={e => setTakeaways(e.target.value)} style={{ ...input, resize: "none", textTransform: "none", letterSpacing: 0 }}/></label>
        <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13, color: T.ink3 }}>What they care about
          <input data-testid="after-cares" value={cares} onChange={e => setCares(e.target.value)} style={{ ...input, textTransform: "none", letterSpacing: 0 }}/></label>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
          <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13, color: T.ink3 }}>Ask made
            <AmountInput data-testid="after-ask-amount" placeholder="Amount" value={askAmount} onChange={e => setAskAmount(e.target.value)} style={{ ...input, width: 150, textTransform: "none", letterSpacing: 0 }}/></label>
          <select data-testid="after-ask-outcome" aria-label="What they said" value={askOutcome} onChange={e => setAskOutcome(e.target.value)} style={{ ...input, width: 190 }}>
            <option value="">What they said</option><option value="yes">Yes</option><option value="thinking">Thinking about it</option>
            <option value="no">No</option><option value="not_asked">No ask this time</option>
          </select>
        </div>
        <label htmlFor={`next-${meeting.id}`} style={{ fontSize: 13, color: T.ink3 }}>Next step</label>
        <input id={`next-${meeting.id}`} value={next} onChange={e => { setNext(e.target.value); setNextTouched(true); }} style={input}/>
        {next.trim() && <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 14, color: T.ink3 }}>Due
          <DateInput value={due} onChange={e => setDue(e.target.value)} style={{ ...input, width: 170, padding: 8 }}/></label>}
        <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 14, color: T.ink3 }}>
          <input type="checkbox" checked={noNext} onChange={e => setNoNext(e.target.checked)}/> No next step for now</label>
        {!next.trim() && !noNext && (note.trim() || takeaways.trim()) && <div data-testid="after-needs-next" style={{ fontSize: 13, color: T.brassText }}>What happens next? Add a next step with a date, or tick "No next step for now".</div>}
        <button type="submit" disabled={busy || (!note.trim() && !next.trim() && !takeaways.trim()) || (!next.trim() && !noNext)}
          style={{ padding: 15, minHeight: 52, border: 0, borderRadius: 12, background: T.greenDk, color: T.onFill, font: "600 16px var(--font-sans)",
            cursor: "pointer", opacity: busy || (!note.trim() && !next.trim() && !takeaways.trim()) || (!next.trim() && !noNext) ? 0.6 : 1 }}>{busy ? "Saving…" : saveLabel}</button>
        {msg && <div role="status" ref={msgRef} data-testid="after-meeting-said" style={{ fontSize: 14, color: T.ink }}>{msg}</div>}
      </form>
      <div style={{ fontSize: 13, color: T.ink3, lineHeight: 1.5, padding: "0 4px" }}>
        The meeting is already on {first}'s profile from your calendar. Saving adds your note{pledge ? ", the pledge" : gift ? ", the gift" : ""}{next.trim() ? " and the next step" : ""}.
      </div>
    </div>
  );
}

// ── FIX-33 Part 3b · ADD TO A DONOR'S RECORD ────────────────────────────────
// One click on an event Steward was not sure about (a title that named two
// people on file, or nobody it could match): the likely people first, then a
// search. Picking one links the meeting, and the booking takes effect on
// their record (Next step, prep task, after task, timeline).
