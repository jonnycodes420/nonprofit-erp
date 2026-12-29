// CAL-1 — ONE CALENDAR FOR EVERYTHING WITH A DATE.
//
// A director plans her week in one place: meetings, next steps and tasks,
// volunteer shifts (filled of needed), events, journey steps, campaign sends,
// pledge instalments and, when she wants them, birthdays. Day, Week (the
// default), Month and Agenda (the default on a phone). Each type has its own
// tint from the four colours and its own toggle.
//
// NOTHING HERE WRITES ON ITS OWN ACCOUNT. A block dragged (or stretched by
// its bottom edge) becomes the request its own screen makes
// (shared/calendarMoves.js): one audit write, and the shared Undo toast puts
// it back through the same route. A synced meeting moves on Google or Outlook
// first, or the calendar says why it could not. An empty slot offers Meeting,
// Call, Next step, Shift and Event, each the existing form, prefilled.
import { Fragment, useState, useEffect, useMemo, useRef, useCallback } from "react";
import { apiFetch } from "../api";
import { T, Modal } from "./shared";
import { offerUndo } from "./EditHistory";
import { thanksAnswer } from "../lib/completeTask";   // MONEY-3 item 6
import { DonorLink, RecordLink } from "./RecordLink";
import { AskBox } from "./AskPanel";
import { useStewardTold } from "../lib/stewardTold";
import { ShiftEditor, ShiftDrawerFor } from "./VolunteerSchedule";
import { errorMessage } from "../lib/domainError";
import { orgTodayCivil } from "../lib/orgToday";   // MOPUP-1: pre-filled dates are the org's day
import { tabHref, urlParam } from "../lib/appUrls";
import { useGridDrag, dropOf } from "./calendar/gridDrag";   // POLISH-15 item 3
import { moveRequest, movedWords, addDaysCivil } from "../../../shared/calendarMoves.js";
import { entryKey } from "../lib/entryKey";   // FLOWS-4: one action, one key
import { displayDay } from "../../../shared/displayDate.js";
import { AddToRecord } from "./MeetingPanels";
import { meetingNote, useMeetingZone } from "../lib/meetingTime";   // FIX-222
import { orgClock } from "../lib/orgClock";
import { knowsZone } from "../../../shared/orgClock.js";
import { FinishSheet } from "./Tasks";
import BeforeYourMeeting, { useBeforeMeeting } from "./BeforeYourMeeting";   // VOICE-3
import DateInput from "./inputs/LazyDateInput";   // POLISH-6: the one date box, loaded when first shown
import TimeInput from "./inputs/TimeInput";   // POLISH-15 item 3: the one time box, its hours in the page

// ── Shared consts (the TDZ rule: above every line that reads them) ─────────
const HOUR_PX = 48, DAY_START = 7, DAY_END = 21, SNAP = 15;
const VIEWS = [["day", "Day"], ["week", "Week"], ["month", "Month"], ["agenda", "Agenda"]];
// The tints: the four colours and their shades, one per type.
const TYPE_META = {
  meeting: { label: "Meetings", bg: T.wash, bar: T.greenDk, ink: T.ink },
  step:    { label: "Next steps and tasks", bg: T.gold100, bar: T.gold, ink: T.ink },
  deadline:{ label: "Grant deadlines", bg: T.wash, bar: T.greenDk, ink: T.ink, outline: true },
  shift:   { label: "Volunteer shifts", bg: T.bg2, bar: T.ink, ink: T.ink },
  event:   { label: "Events", bg: T.greenDk, bar: T.greenDk, ink: T.onFill },
  journey: { label: "Journey steps", bg: T.white, bar: T.gold, ink: T.ink, outline: true },
  send:    { label: "Campaign sends", bg: T.white, bar: T.ink, ink: T.ink, outline: true },
  pledge:  { label: "Pledge installments", bg: T.gold100, bar: T.gold, ink: T.ink },
  membership:{ label: "Memberships ending", bg: T.gold100, bar: T.greenDk, ink: T.ink },
  auction: { label: "Auctions closing", bg: T.bg2, bar: T.gold, ink: T.ink },
  campaign:{ label: "Campaign and page end dates", bg: T.white, bar: T.greenDk, ink: T.ink, outline: true },
  recurring:{ label: "Monthly gifts", bg: T.wash, bar: T.gold, ink: T.ink, outline: true },
  birthday:{ label: "Birthdays", bg: T.bg, bar: T.bg3, ink: T.ink },
};
const TYPE_ORDER = ["meeting", "step", "deadline", "shift", "event", "journey", "send", "pledge", "membership", "auction", "campaign", "recurring", "birthday"];
const TYPES_KEY = "steward_calendar_types";
const chip = { background: T.white, color: T.ink, border: "1px solid " + T.bg3, borderRadius: 999, padding: "6px 12px", fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" };
const btn = { background: T.greenDk, color: T.onFill, border: "none", borderRadius: 8, padding: "8px 14px", fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" };
const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const pad = n => String(n).padStart(2, "0");
const mondayOf = iso => { const d = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10))); return addDaysCivil(iso, -((d.getUTCDay() + 6) % 7)); };
const minsOf = s => (String(s).length > 10 ? +s.slice(11, 13) * 60 + +s.slice(14, 16) : 0);
const t12 = hhmm => { const [h, m] = String(hhmm).split(":").map(Number); return `${h % 12 || 12}${m ? ":" + pad(m) : ""}${h >= 12 ? "pm" : "am"}`; };
const dayWords = iso => new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10))).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const monthWords = iso => new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
function rangeFor(view, anchor) {
  if (view === "day") return { from: anchor, to: anchor };
  if (view === "week") { const f = mondayOf(anchor); return { from: f, to: addDaysCivil(f, 6) }; }
  if (view === "month") { const f = mondayOf(anchor.slice(0, 8) + "01"); return { from: f, to: addDaysCivil(f, 41) }; }
  return { from: anchor, to: addDaysCivil(anchor, 13) };
}
function step(view, anchor, dir) {
  if (view === "day") return addDaysCivil(anchor, dir);
  if (view === "month") { let y = +anchor.slice(0, 4), m = +anchor.slice(5, 7) + dir; if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; } return `${y}-${pad(m)}-01`; }
  return addDaysCivil(anchor, (view === "agenda" ? 14 : 7) * dir);
}
// FIX-28: a kind added since the choice was saved is shown, so a saved
// choice from before grant deadlines existed does not hide them.
const KNOWN_KEY = "steward_calendar_types_known";
function loadTypes(defaults) {
  try {
    const v = JSON.parse(window.localStorage.getItem(TYPES_KEY) || "null");
    if (Array.isArray(v)) {
      const known = JSON.parse(window.localStorage.getItem(KNOWN_KEY) || "null") || ["meeting", "step", "shift", "event", "journey", "send", "pledge", "birthday"];
      const added = defaults.filter(t => !known.includes(t) && !v.includes(t));
      window.localStorage.setItem(KNOWN_KEY, JSON.stringify(TYPE_ORDER));
      return [...v, ...added];
    }
  } catch { /* private mode */ }
  return defaults;
}
const narrowNow = () => typeof window !== "undefined" && window.innerWidth < 760;

export default function CalendarPage({ isReadOnly, onNavigate, isAdmin }) {
  const [narrow, setNarrow] = useState(narrowNow);
  useEffect(() => { const r = () => setNarrow(narrowNow()); window.addEventListener("resize", r); return () => window.removeEventListener("resize", r); }, []);
  const [view, setView] = useState(() => (narrowNow() ? "agenda" : "week"));
  const [anchor, setAnchor] = useState(null);
  const [scope, setScope] = useState("everyone");
  const [staff, setStaff] = useState("");
  const [types, setTypes] = useState(null);
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  const [card, setCard] = useState(null);       // { item, x, y }
  const [adding, setAdding] = useState(null);   // { date, time }
  const [form, setForm] = useState(null);       // { kind, date, time, item? }
  const [note, setNote] = useState("");
  const [summary, setSummary] = useState(null);
  const [showFilters, setShowFilters] = useState(false);   // on a phone the filters fold away
  const range = anchor ? rangeFor(view, anchor) : null;

  const load = useCallback(() => {
    if (!range || !types) return;
    const qs = new URLSearchParams({ from: range.from, to: range.to, scope, types: types.join(","), ...(staff ? { staff } : {}) });
    apiFetch(`/calendar/items?${qs}`).then(d => { setData(d); setErr(""); }).catch(e => setErr(errorMessage(e, "The calendar did not load just now.")));
  }, [range && range.from, range && range.to, scope, staff, types && types.join(",")]);   // eslint-disable-line react-hooks/exhaustive-deps
  useStewardTold(() => { load(); });   // VOICE-4: a meeting Tell Steward marked happened shows at once

  // The first read learns the org's today and default types.
  useEffect(() => {
    apiFetch(`/calendar/items?from=2000-01-01&to=2000-01-01`).then(d => {
      // SEARCH-2: ⌘K opens the calendar on a meeting's day (?day=YYYY-MM-DD).
      const asked = urlParam("calendar", "day");
      setAnchor(/^\d{4}-\d{2}-\d{2}$/.test(asked || "") ? asked : d.today); setTypes(loadTypes(d.defaultOn));
    }).catch(() => { const t = orgTodayCivil(); setAnchor(t); setTypes(loadTypes(["meeting", "step", "deadline", "shift", "event", "journey", "send", "pledge"])); });
  }, []);
  useEffect(() => { load(); }, [load]);
  // FIX-28: her own dates on her own connected calendar, when she turns it on.
  const [push, setPush] = useState(null);
  const [pushNote, setPushNote] = useState("");
  useEffect(() => {
    apiFetch("/calendar/push-dates").then(p => {
      setPush(p);
      if (p.enabled) apiFetch("/calendar/push-dates/run", { method: "POST", body: "{}" }).catch(() => {});
    }).catch(() => setPush(null));
  }, []);
  const togglePush = async () => {
    const enabled = !push.enabled;
    setPushNote("");
    try {
      const r = await apiFetch("/calendar/push-dates", { method: "PUT", body: JSON.stringify({ enabled }) });
      setPush({ ...push, enabled }); setPushNote(r.sentence || "");
      offerUndo({ message: r.sentence || "Saved.", undoAction: async () => { const x = await apiFetch("/calendar/push-dates", { method: "PUT", body: JSON.stringify({ enabled: !enabled }) }); setPush(p => ({ ...p, enabled: !enabled })); setPushNote(""); return x; } }, "calendar setting");
    } catch (e) { setPushNote((e && e.sentence) || errorMessage(e, "That did not save.")); }
  };
  const toggleType = k => setTypes(cur => { const next = cur.includes(k) ? cur.filter(x => x !== k) : [...cur, k]; try { window.localStorage.setItem(TYPES_KEY, JSON.stringify(next)); } catch { /* */ } return next; });

  // ── A MOVE: the item's own route, then Undo the same way ─────────────────
  const move = async (item, d) => {
    const req = moveRequest(item, d, data && data.timezone);
    if (req.refused) { setNote(req.refused); return; }
    try {
      // FLOWS-4 (W-1109-Volunteers-18X): one drag is one action, with one key, so the meeting's note is written once.
      await apiFetch(req.path, { method: req.method, body: JSON.stringify(item.type === "meeting" ? { ...req.body, actionKey: entryKey() } : req.body) });
      setNote("");
      load();
      offerUndo({ message: movedWords(item, req), undoAction: async () => { const r = await apiFetch(req.undo.path, { method: req.undo.method, body: JSON.stringify(req.undo.body) }); load(); return r; } }, item.title);
    } catch (e) { setNote((e && e.sentence) || errorMessage(e, "That did not move.")); load(); }
  };

  if (!anchor || !types) return <div style={{ padding: 24, color: T.ink3, fontSize: 14 }}>Loading the calendar…</div>;
  const items = data ? data.items : [];
  const today = data ? data.today : anchor;
  const title = view === "month" ? monthWords(anchor) : view === "day" ? dayWords(anchor) : `${dayWords(range.from)} to ${dayWords(range.to)}`;

  const openItem = (item, ev) => setCard({ item, x: ev ? ev.clientX : 0, y: ev ? ev.clientY : 0 });
  const addAt = (date, time) => !isReadOnly && setAdding({ date, time });

  const side = (
    <div data-testid="cal-side" style={{ display: "flex", flexDirection: "column", gap: 14, minWidth: 0 }}>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {VIEWS.map(([k, l]) => <button key={k} type="button" data-testid={`cal-view-${k}`} aria-pressed={view === k} onClick={() => setView(k)}
          style={{ ...chip, background: view === k ? T.inkFill : T.white, color: view === k ? T.onFill : T.ink }}>{l}</button>)}
      </div>
      {narrow && <button type="button" data-testid="cal-filters" aria-expanded={showFilters} onClick={() => setShowFilters(v => !v)} style={{ ...chip, alignSelf: "flex-start" }}>{showFilters ? "Hide filters" : "Filters"}</button>}
      {(!narrow || showFilters) && <>
      <div style={{ display: "flex", gap: 6 }}>
        {[["mine", "Mine"], ["everyone", "Everyone"]].map(([k, l]) => <button key={k} type="button" data-testid={`cal-scope-${k}`} aria-pressed={scope === k} onClick={() => setScope(k)}
          style={{ ...chip, background: scope === k ? T.greenDk : T.white, color: scope === k ? T.onFill : T.ink }}>{l}</button>)}
      </div>
      {isAdmin && data && data.staff && data.staff.length > 1 && (
        <select aria-label="Staff" value={staff} onChange={e => setStaff(e.target.value)} style={{ border: "1px solid " + T.bg3, borderRadius: 8, padding: "6px 8px", fontSize: 13, fontFamily: "inherit" }}>
          <option value="">All staff</option>
          {data.staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>)}
      <div data-testid="cal-types" style={{ display: "flex", flexDirection: narrow ? "row" : "column", flexWrap: "wrap", gap: 6 }}>
        {TYPE_ORDER.map(k => (
          <label key={k} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, color: T.ink, cursor: "pointer" }}>
            <input type="checkbox" data-testid={`cal-type-${k}`} checked={types.includes(k)} onChange={() => toggleType(k)} />
            <span aria-hidden style={{ width: 12, height: 12, borderRadius: 3, background: TYPE_META[k].outline ? T.white : TYPE_META[k].bg, border: `2px solid ${TYPE_META[k].bar}` }} />
            {TYPE_META[k].label}
          </label>))}
      </div>
      </>}
      {/* FIX-31: a task with no day yet is still hers; one tap gives it one. */}
      {data && Array.isArray(data.undated) && data.undated.length > 0 && (
        <div data-testid="cal-undated" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ fontSize: 11, fontWeight: 800, color: T.ink3 }}>No date yet</div>
          {data.undated.map(u => <UndatedRow key={u.taskId} u={u} today={data.today} isReadOnly={isReadOnly} onSaved={(m, undo) => { setNote(m); load(); offerUndo({ message: m, undoAction: async () => { const r = await undo(); load(); return r; } }, u.title); }} />)}
        </div>)}
      {push && push.connected && !isReadOnly && (
        <label data-testid="cal-push" style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 12.5, color: T.ink2, cursor: "pointer", lineHeight: 1.4 }}>
          <input type="checkbox" checked={push.enabled} onChange={togglePush} data-testid="cal-push-toggle" style={{ marginTop: 2 }} />
          <span>Put my deadlines, next steps and journey steps on my {push.provider === "microsoft" ? "Outlook" : "Google"} calendar too</span>
        </label>)}
      {pushNote && <div role="status" style={{ fontSize: 12, color: T.ink3 }}>{pushNote}</div>}
      {data && <div data-testid="cal-tz" style={{ fontSize: 12, color: T.ink3 }}>Times are {data.timezone.replace(/_/g, " ")}{data.timezoneConfirmed ? "" : " (Steward's default; set yours in Settings)"}.</div>}
    </div>
  );

  return (
    <div data-testid="calendar-page" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <h1 style={{ fontFamily: "var(--font-serif)", fontWeight: 400, fontSize: narrow ? 26 : 32, margin: 0, color: T.ink }}>Calendar</h1>
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <button type="button" style={chip} onClick={() => setAnchor(today)} aria-current={anchor === today ? "date" : undefined} title={anchor === today ? "Showing today" : "Go to today"}>Today</button>
          <button type="button" aria-label="Back" style={chip} onClick={() => setAnchor(a => step(view, a, -1))}>‹</button>
          <button type="button" aria-label="Forward" style={chip} onClick={() => setAnchor(a => step(view, a, 1))}>›</button>
          <span data-testid="cal-title" style={{ fontSize: 14, fontWeight: 700, color: T.ink, marginLeft: 4 }}>{title}</span>
          {/* FLOWS-1 item 3: a clear way to add a meeting (clicking an empty slot adds one there too) */}
          {!isReadOnly && !narrow && <button type="button" data-testid="cal-add-meeting" onClick={() => setForm({ kind: "meeting", date: today >= range.from && today <= range.to ? today : range.from, time: null })}
            style={{ ...btn, marginLeft: 8 }}>Add meeting</button>}
        </div>
      </div>
      {/* Part 4: ask from the calendar, scoped to the dates on screen. */}
      <div data-testid="cal-ask-line" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" data-testid="cal-q-week" style={chip} onClick={() => setSummary("week")}>{view === "day" ? "What's my day look like?" : view === "month" ? "What's my month look like?" : "What's my week look like?"}</button>
          <button type="button" data-testid="cal-q-meeting" style={chip} onClick={() => setSummary("meeting")}>Who am I meeting {view === "day" ? "today" : view === "month" ? "this month" : "this week"} and when did they last give?</button>
        </div>
        <AskBox scope={{ from: range.from, to: range.to }} isReadOnly={isReadOnly} testid="cal-ask" label="Ask" starters={[]} placeholder="Ask anything about these dates" />
      </div>
      {summary && <Summary kind={summary} items={items} scope={scope} range={range} onClose={() => setSummary(null)} onOpen={openItem} />}
      {note && <div role="status" data-testid="cal-note" style={{ fontSize: 13, color: T.ink, background: T.bg, borderRadius: 8, padding: "8px 12px" }}>{note}</div>}
      {err && <div role="alert" data-testid="cal-quick-why" style={{ fontSize: 13 }}>{err}</div>}
      <div style={{ display: narrow ? "flex" : "grid", flexDirection: "column", gridTemplateColumns: "220px minmax(0,1fr)", gap: 16, alignItems: "start" }}>
        {side}
        <div style={{ minWidth: 0 }}>
          {view === "agenda" && <AgendaView items={items} range={range} today={today} narrow={narrow} anchor={anchor} setAnchor={setAnchor} onOpen={openItem} />}
          {view === "month" && <MonthView items={items} range={range} anchor={anchor} today={today} onOpen={openItem} onAdd={d => addAt(d, null)} onDay={d => { setAnchor(d); setView("day"); }} />}
          {(view === "week" || view === "day") && <TimeGrid days={view === "day" ? [anchor] : Array.from({ length: 7 }, (_, i) => addDaysCivil(range.from, i))}
            items={items} today={today} isReadOnly={isReadOnly} onOpen={openItem} onAdd={addAt} onMove={move} />}
        </div>
      </div>
      {narrow && !isReadOnly && <button type="button" data-testid="cal-add" aria-label="Add" onClick={() => setAdding({ date: anchor, time: null })}
        style={{ position: "fixed", right: 18, bottom: "calc(148px + env(safe-area-inset-bottom, 0px))", width: 52, height: 52, borderRadius: 99, background: T.greenDk, color: T.onFill, border: "none", fontSize: 28, lineHeight: 1, boxShadow: "0 6px 18px rgba(var(--t-shade,15,26,18),0.25)", zIndex: 260 }}>+</button>}
      {card && <ItemCard card={card} today={today} zone={data && data.timezone} onMove={move} isReadOnly={isReadOnly} onClose={() => setCard(null)} onNavigate={onNavigate} onChanged={m => { setCard(null); setNote(m || ""); load(); }}
        onEditShift={it => { setCard(null); setForm({ kind: "shift", item: it }); }} />}
      {adding && <AddMenu at={adding} onClose={() => setAdding(null)} onPick={kind => { setForm({ kind, date: adding.date, time: adding.time }); setAdding(null); }} />}
      {form && <AddForm form={form} calendar={push} onClose={() => setForm(null)} onSaved={m => { setForm(null); setNote(m || ""); load(); }} />}
    </div>
  );
}


// ── BLOCK ──────────────────────────────────────────────────────────────────
function Block({ item, onOpen, style, compact, children }) {
  const m = TYPE_META[item.type] || TYPE_META.step;
  return (
    <div role="button" tabIndex={0} data-testid="cal-item" data-type={item.type} data-id={item.id} title={item.conflict || item.title}
      onClick={e => { e.stopPropagation(); onOpen(item, e); }} onKeyDown={e => { if (e.key === "Enter") onOpen(item, e); }}
      style={{ background: m.bg, color: m.ink, borderLeft: `3px solid ${m.bar}`, border: m.outline ? `1px solid ${m.bar}` : undefined, borderLeftWidth: 3,
               borderRadius: 6, padding: compact ? "1px 6px" : "3px 6px", fontSize: 12, lineHeight: 1.3, overflow: "hidden", cursor: "pointer", boxSizing: "border-box", ...style }}>
      <div style={{ fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
        {item.conflict && <span data-testid="cal-conflict" aria-label={item.conflict} style={{ display: "inline-block", width: 7, height: 7, borderRadius: 99, background: T.gold, marginRight: 5, verticalAlign: "middle" }} />}
        {item.done && <span data-testid="cal-done-check" aria-label="Done" style={{ marginRight: 4 }}>✓</span>}
        <span style={item.done ? { textDecoration: "line-through" } : undefined}>{item.title}</span>
      </div>
      {!compact && item.type === "shift" && item.detail && <div style={{ opacity: 0.85 }}>{item.detail}</div>}
      {children}
    </div>
  );
}

// Side-by-side lanes for items that overlap in time on one day: each item
// gets a lane and the number of lanes in its cluster, like a paper diary.
function lanesFor(list) {
  const sorted = [...list].sort((a, b) => String(a.start).localeCompare(String(b.start)) || String(b.end).localeCompare(String(a.end)));
  const out = new Map();
  let cluster = [], clusterEnd = "";
  const flush = () => { const n = Math.max(1, ...cluster.map(c => out.get(c.id).lane + 1)); for (const c of cluster) out.get(c.id).of = n; cluster = []; };
  for (const it of sorted) {
    if (cluster.length && String(it.start) >= clusterEnd) flush();
    const used = new Set(cluster.filter(c => String(c.end) > String(it.start)).map(c => out.get(c.id).lane));
    let lane = 0; while (used.has(lane)) lane++;
    out.set(it.id, { lane, of: 1 });
    cluster.push(it); if (String(it.end) > clusterEnd) clusterEnd = String(it.end);
  }
  if (cluster.length) flush();
  return out;
}

// ── DAY AND WEEK: THE TIME GRID ────────────────────────────────────────────
function TimeGrid({ days, items, today, isReadOnly, onOpen, onAdd, onMove }) {
  const gridRef = useRef(null);
  const [now, setNow] = useState(() => new Date());
  // CHECK-2: "3 more" in the all-day row opens that day's whole list, never the add form.
  const [moreDay, setMoreDay] = useState(null);
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 60000); return () => clearInterval(t); }, []);
  const hours = Array.from({ length: DAY_END - DAY_START }, (_, i) => DAY_START + i);
  const colW = () => { const g = gridRef.current; return g ? (g.getBoundingClientRect().width - 52) / days.length : 100; };
  const allDay = d => items.filter(i => (i.allDay || String(i.start).length === 10) && String(i.start).slice(0, 10) <= d && String(i.end || i.start).slice(0, 10) >= d);
  const timed = d => items.filter(i => !(i.allDay || String(i.start).length === 10) && String(i.start).slice(0, 10) === d);
  const top = s => Math.max(0, ((minsOf(s) - DAY_START * 60) / 60) * HOUR_PX);
  const nowMins = minsOf(orgClock(now));   // FIX-222: the page's clock, not this computer's
  // POLISH-15 item 3: the drag's listeners are added on the press, and a drag is 6 px of travel (calendar/gridDrag.js).
  const { drag, begin, justDragged } = useGridDrag(d => {
    const { days, minutes } = dropOf(d, { colW: colW(), hourPx: HOUR_PX, snap: SNAP });
    if (days || minutes) onMove(d.item, d.mode === "move" ? { days, minutes } : { endMinutes: minutes });
  });
  const start = (e, item, mode, allDayRow = false) => {
    if (isReadOnly || !(item.editable && item.editable[mode === "move" ? "move" : "resize"])) return;
    e.stopPropagation(); e.preventDefault();
    begin(e, { item, mode, allDay: allDayRow });
  };
  // POLISH-15 item 3: where the item will land, drawn as a dashed ghost while it is dragged.
  const ghostAt = d => dropOf(d, { colW: colW(), hourPx: HOUR_PX, snap: SNAP });
  const ghostStyle = { position: "absolute", border: `2px dashed ${T.greenLine}`, borderRadius: 6, boxSizing: "border-box", pointerEvents: "none", zIndex: 4 };
  return (
    <div data-testid="cal-grid" style={{ border: "1px solid " + T.bg3, borderRadius: 12, background: T.white, overflow: "hidden" }}>
      <div style={{ display: "grid", gridTemplateColumns: `52px repeat(${days.length}, minmax(0,1fr))`, borderBottom: "1px solid " + T.hair }}>
        <div />
        {days.map((d, i) => (
          <div key={d} data-testid="cal-day-head" style={{ padding: "8px 6px", fontSize: 12, fontWeight: 700, color: d === today ? T.greenText : T.ink3, textAlign: "center", borderLeft: "1px solid " + T.hair }}>
            {days.length > 1 ? WD[i] : ""} <span style={{ fontSize: 15, color: d === today ? T.onFill : T.ink, background: d === today ? T.greenDk : "transparent", borderRadius: 99, padding: "1px 7px" }}>{+d.slice(8, 10)}</span>
          </div>))}
      </div>
      {/* The all-day row: next steps with no time, journey steps, pledges, birthdays. */}
      <div data-testid="cal-allday" style={{ display: "grid", gridTemplateColumns: `52px repeat(${days.length}, minmax(0,1fr))`, borderBottom: "1px solid " + T.hair, minHeight: 28 }}>
        <div style={{ fontSize: 10, color: T.ink3, padding: "6px 4px", textAlign: "right" }}>All day</div>
        {days.map(d => (
          <div key={d} data-testid="cal-allday-day" data-day={d} onClick={() => { if (!justDragged.current) onAdd(d, null); }} style={{ borderLeft: "1px solid " + T.hair, padding: 3, display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
            {allDay(d).slice(0, 4).map(it => {
              // FLOWS-1 item 3: a task dragged from Wednesday to Thursday moves (it stayed put: this row had no drag)
              const dragging = drag && drag.item.id === it.id && drag.moved;
              const g = dragging ? ghostAt(drag) : null;
              return <div key={it.id + d} onPointerDown={e => start(e, it, "move", true)}
                style={{ transform: dragging ? `translate(${drag.dx}px, ${drag.dy}px)` : undefined, position: "relative", zIndex: dragging ? 5 : 1, touchAction: "none", opacity: dragging ? 0.85 : 1 }}>
                <Block item={it} onOpen={(x, e) => { if (!justDragged.current && !(drag && drag.moved)) onOpen(x, e); }} compact />
                {g && <div data-testid="cal-drag-ghost" aria-hidden style={{ ...ghostStyle, inset: 0, transform: `translate(${g.days * colW() - drag.dx}px, ${-drag.dy}px)` }} />}
              </div>;
            })}
            {allDay(d).length > 4 && <button type="button" data-testid="cal-allday-more" onClick={e => { e.stopPropagation(); setMoreDay(d); }}
              style={{ background: "none", border: "none", padding: 0, fontSize: 11, color: T.greenText, textAlign: "left", cursor: "pointer" }}>{allDay(d).length - 4} more</button>}
          </div>))}
      </div>
      {moreDay && <DayList day={moreDay} items={[...allDay(moreDay), ...timed(moreDay).sort((a, b) => String(a.start).localeCompare(String(b.start)))]}
        onOpen={it => { setMoreDay(null); onOpen(it); }} onClose={() => setMoreDay(null)} />}
      <div ref={gridRef} style={{ position: "relative", display: "grid", gridTemplateColumns: `52px repeat(${days.length}, minmax(0,1fr))`, maxHeight: 620, overflowY: "auto" }}>
        <div>{hours.map(h => <div key={h} style={{ height: HOUR_PX, fontSize: 10.5, color: T.ink3, textAlign: "right", paddingRight: 6, boxSizing: "border-box" }}>{t12(`${h}:00`)}</div>)}</div>
        {days.map((d, di) => (
          <div key={d} data-testid="cal-col" data-day={d} style={{ position: "relative", borderLeft: "1px solid " + T.hair, background: d === today ? T.wash : T.white }}>
            {hours.map(h => <div key={h} data-testid="cal-slot" onClick={() => onAdd(d, `${pad(h)}:00`)} style={{ height: HOUR_PX, borderTop: "1px solid " + T.hair, boxSizing: "border-box", cursor: "pointer" }} />)}
            {d === today && nowMins >= DAY_START * 60 && nowMins <= DAY_END * 60 && (
              <div data-testid="cal-now" aria-hidden style={{ position: "absolute", left: 0, right: 0, top: ((nowMins - DAY_START * 60) / 60) * HOUR_PX, borderTop: `2px solid ${T.greenLine}`, zIndex: 3 }} />)}
            {(() => { const lanes = lanesFor(timed(d)); return timed(d).map(it => {
              const t0 = top(it.start), h = Math.max(20, top(it.end) - t0);
              const ln = lanes.get(it.id) || { lane: 0, of: 1 };
              const dragging = drag && drag.item.id === it.id && drag.moved;
              const dx = dragging && drag.mode === "move" ? drag.dx : 0, dy = dragging && drag.mode === "move" ? drag.dy : 0;
              const dh = dragging && drag.mode === "resize" ? drag.dy : 0;
              const g = dragging ? ghostAt(drag) : null;
              const gTop = g && drag.mode === "move" ? t0 + (g.minutes / 60) * HOUR_PX : t0;
              const gH = g && drag.mode === "resize" ? Math.max(20, h + (g.minutes / 60) * HOUR_PX) : h;
              return (<Fragment key={it.id}>
                {g && <div data-testid="cal-drag-ghost" aria-hidden style={{ ...ghostStyle, left: `calc(${(ln.lane / ln.of) * 100}% + 2px)`, width: `calc(${100 / ln.of}% - 4px)`, top: gTop, height: gH, transform: `translateX(${g.days * colW()}px)` }} />}
                <div key={it.id} onPointerDown={e => start(e, it, "move")}
                  style={{ position: "absolute", left: `calc(${(ln.lane / ln.of) * 100}% + 2px)`, width: `calc(${100 / ln.of}% - 4px)`, top: t0, height: Math.max(20, h + dh), transform: `translate(${dx}px, ${dy}px)`, zIndex: dragging ? 5 : 2, touchAction: "none", opacity: dragging ? 0.85 : 1 }}>
                  <Block item={it} onOpen={(x, e) => { if (!justDragged.current && !(drag && drag.moved)) onOpen(x, e); }} style={{ height: "100%" }}>
                    {!isReadOnly && it.editable && it.editable.resize && <div data-testid="cal-resize" onPointerDown={e => start(e, it, "resize")}
                      style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 7, cursor: "ns-resize" }} />}
                  </Block>
                </div></Fragment>);
            }); })()}
          </div>))}
      </div>
    </div>
  );
}

// CHECK-2: everything on one day, as a list. Each line opens the item.
function DayList({ day, items, onOpen, onClose }) {
  return (
    <Modal onClose={onClose} width={440} ariaLabel={`Everything on ${displayDay(day)}`} title={displayDay(day)}
      subtitle={`${items.length} ${items.length === 1 ? "thing" : "things"} on this day.`}>
      <div data-testid="cal-day-list" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {items.map(it => <Block key={it.id} item={it} onOpen={onOpen} compact />)}
      </div>
    </Modal>
  );
}

// ── MONTH ──────────────────────────────────────────────────────────────────
function MonthView({ items, range, anchor, today, onOpen, onAdd, onDay }) {
  const days = Array.from({ length: 42 }, (_, i) => addDaysCivil(range.from, i));
  const on = d => items.filter(i => String(i.start).slice(0, 10) <= d && String(i.end || i.start).slice(0, 10) >= d);
  return (
    <div data-testid="cal-month" style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0,1fr))", border: "1px solid " + T.bg3, borderRadius: 12, overflow: "hidden", background: T.white }}>
      {WD.map(w => <div key={w} style={{ padding: "6px", fontSize: 11, fontWeight: 700, color: T.ink3, borderBottom: "1px solid " + T.hair }}>{w}</div>)}
      {days.map(d => (
        <div key={d} onClick={() => onAdd(d)} style={{ minHeight: 96, borderTop: "1px solid " + T.hair, borderLeft: "1px solid " + T.hair, padding: 4, display: "flex", flexDirection: "column", gap: 2, minWidth: 0, opacity: d.slice(5, 7) === anchor.slice(5, 7) ? 1 : 0.85 }}>
          <button type="button" onClick={e => { e.stopPropagation(); onDay(d); }} style={{ alignSelf: "flex-start", background: d === today ? T.greenDk : "none", color: d === today ? T.onFill : T.ink, border: "none", borderRadius: 99, padding: "0 6px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>{+d.slice(8, 10)}</button>
          {on(d).slice(0, 3).map(it => <Block key={it.id + d} item={it} onOpen={onOpen} compact />)}
          {on(d).length > 3 && <button type="button" onClick={e => { e.stopPropagation(); onDay(d); }} style={{ background: "none", border: "none", padding: 0, fontSize: 11, color: T.greenText, textAlign: "left", cursor: "pointer" }}>{on(d).length - 3} more</button>}
        </div>))}
    </div>
  );
}

// ── AGENDA (the default on a phone): a day strip and the list ────────────
function AgendaView({ items, range, today, narrow, anchor, setAnchor, onOpen }) {
  const days = Array.from({ length: 14 }, (_, i) => addDaysCivil(range.from, i));
  const by = d => items.filter(i => String(i.start).slice(0, 10) <= d && String(i.end || i.start).slice(0, 10) >= d)
    .sort((a, b) => (a.allDay === b.allDay ? String(a.start).localeCompare(String(b.start)) : a.allDay ? -1 : 1));
  const [pick, setPick] = useState(null);
  const shown = narrow ? [pick || anchor] : days;
  return (
    <div data-testid="cal-agenda" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {narrow && (
        <div data-testid="cal-strip" style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0,1fr))", gap: 4 }}>
          {days.slice(0, 7).map((d, i) => (
            <button key={d} type="button" onClick={() => { setPick(d); setAnchor(range.from); }} aria-pressed={(pick || anchor) === d}
              style={{ border: "1px solid " + T.bg3, borderRadius: 10, padding: "6px 0", background: (pick || anchor) === d ? T.inkFill : T.white, color: (pick || anchor) === d ? T.onFill : T.ink, fontFamily: "inherit", minWidth: 0 }}>
              <div style={{ fontSize: 10.5 }}>{WD[(new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10))).getUTCDay() + 6) % 7]}</div>
              <div style={{ fontSize: 15, fontWeight: 700 }}>{+d.slice(8, 10)}</div>
              {by(d).length > 0 && <div aria-hidden style={{ width: 5, height: 5, borderRadius: 99, background: (pick || anchor) === d ? T.gold : T.greenDk, margin: "2px auto 0" }} />}
            </button>))}
        </div>)}
      {shown.map(d => (
        <div key={d} data-testid="cal-agenda-day">
          <div style={{ fontSize: 12, fontWeight: 800, color: d === today ? T.greenText : T.ink3, margin: "4px 0 6px" }}>{dayWords(d)}{d === today ? " · today" : ""}</div>
          {by(d).length === 0 ? <div style={{ fontSize: 13, color: T.ink3 }}>Nothing on the calendar.</div>
            : by(d).map(it => (
              <div key={it.id + d} style={{ display: "grid", gridTemplateColumns: "64px minmax(0,1fr)", gap: 10, alignItems: "start", padding: "6px 0", borderTop: "1px solid " + T.hair }}>
                <span style={{ fontSize: 12, color: T.ink3 }}>{it.allDay || String(it.start).length === 10 ? "All day" : t12(String(it.start).slice(11, 16))}</span>
                <Block item={it} onOpen={onOpen}>{it.detail && it.type !== "shift" && <div style={{ fontWeight: 400, opacity: 0.85, whiteSpace: "normal" }}>{it.detail}</div>}</Block>
              </div>))}
        </div>))}
    </div>
  );
}

// ── "WHAT'S MY WEEK LOOK LIKE?" ─────────────────────────────────────────────
// Answered from the calendar's own rows for the dates on screen: how many of
// each kind, what needs a person (a short shift, a clash), and for the second
// question each meeting's person with their last gift from their record.
function Summary({ kind, items, scope, range, onClose, onOpen }) {
  const count = t => items.filter(i => i.type === t).length;
  const meetings = items.filter(i => i.type === "meeting" && !i.logged).sort((a, b) => String(a.start).localeCompare(String(b.start)));
  const flagged = items.filter(i => i.conflict);
  const parts = [["meeting", "meeting", "meetings"], ["step", "next step or task", "next steps and tasks"], ["deadline", "grant deadline", "grant deadlines"], ["shift", "shift", "shifts"], ["event", "event", "events"],
    ["journey", "journey step", "journey steps"], ["send", "campaign send", "campaign sends"], ["pledge", "pledge installment", "pledge installments"]]
    .filter(([t]) => count(t)).map(([t, one, many]) => `${count(t)} ${count(t) === 1 ? one : many}`);
  const who = scope === "mine" ? "You have" : "The calendar has";
  return (
    <div data-testid="cal-summary" style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 12, padding: "14px 16px", display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
        <div style={{ fontSize: 11, fontWeight: 800, color: T.ink3 }}>{dayWords(range.from)} to {dayWords(range.to)}</div>
        <button type="button" aria-label="Close" onClick={onClose} style={{ background: "none", border: "none", fontSize: 18, cursor: "pointer", color: T.ink3 }}>×</button>
      </div>
      {kind === "week" ? <>
        <div data-testid="cal-summary-sentence" style={{ fontSize: 16, color: T.ink, fontFamily: "var(--font-serif)", lineHeight: 1.5 }}>
          {parts.length ? `${who} ${parts.join(", ")}.` : "Nothing is on the calendar for these dates."}
          {flagged.length ? ` ${flagged.length === 1 ? "One needs" : `${flagged.length} need`} a look.` : ""}
        </div>
        {flagged.map(i => <div key={i.id} style={{ fontSize: 13.5, borderLeft: `3px solid ${T.gold}`, paddingLeft: 8, cursor: "pointer" }} onClick={e => onOpen(i, e)}><strong>{i.title}</strong>: {i.conflict}</div>)}
        <div style={{ fontSize: 12, color: T.ink3 }}>Counted from the calendar on screen, with the types you have switched on.</div>
      </> : <>
        <div data-testid="cal-summary-sentence" style={{ fontSize: 16, color: T.ink, fontFamily: "var(--font-serif)" }}>
          {meetings.length ? `${meetings.length} ${meetings.length === 1 ? "meeting" : "meetings"} on these dates.` : "No meetings on these dates."}
        </div>
        {meetings.map(m => (
          <div key={m.id} data-testid="cal-summary-meeting" style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto", gap: 8, borderTop: "1px solid " + T.hair, paddingTop: 6, fontSize: 13.5 }}>
            <span style={{ cursor: "pointer" }} onClick={e => onOpen(m, e)}><strong>{dayWords(m.start.slice(0, 10))}, {t12(m.start.slice(11, 16))}</strong> · {m.donorName || m.title}</span>
            <span style={{ color: T.ink2, whiteSpace: "nowrap" }}>{m.lastGift ? `last gave $${Number(m.lastGift.amount).toLocaleString("en-US")} on ${dayWords(m.lastGift.date)}` : m.donorId ? "no gift on record" : "nobody on file"}</span>
          </div>))}
        <div style={{ fontSize: 12, color: T.ink3 }}>Each last gift is from that person's record.</div>
      </>}
    </div>
  );
}

// FIX-31: "Give it a day": the task's own day route, then Undo puts it back.
function UndatedRow({ u, today, isReadOnly, onSaved }) {
  const [day, setDay] = useState("");
  const [open, setOpen] = useState(false);
  const save = async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
    const path = `/tasks/${encodeURIComponent(u.taskId)}/due`;
    await apiFetch(path, { method: "PATCH", body: JSON.stringify({ due: day }) });
    onSaved(`${u.title} is on ${dayWords(day)}.`, () => apiFetch(path, { method: "PATCH", body: JSON.stringify({ due: "" }) }));
  };
  return (
    <div data-testid="cal-undated-row" style={{ fontSize: 12.5, color: T.ink, display: "flex", flexDirection: "column", gap: 4, borderLeft: `3px solid ${T.bg3}`, paddingLeft: 8 }}>
      <span style={{ fontWeight: 600 }}>{u.title}{u.donorName ? <span style={{ color: T.ink3, fontWeight: 400 }}> · {u.donorName}</span> : null}</span>
      {!isReadOnly && (open
        ? <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <DateInput aria-label={`A day for ${u.title}`} value={day} min={today} onChange={e => setDay(e.target.value)} style={{ fontSize: 12.5, padding: "4px 6px", border: `1px solid ${T.bg3}`, borderRadius: 6 }} />
            <button type="button" style={{ ...chip, padding: "4px 10px" }} disabled={!day} onClick={save}>Save</button>
          </span>
        : <button type="button" data-testid="cal-give-day" style={{ ...chip, alignSelf: "flex-start", padding: "4px 10px" }} onClick={() => setOpen(true)}>Give it a day</button>)}
    </div>
  );
}

// ── THE CARD: essentials and one main action ───────────────────────────────
function ItemCard({ card, today, zone, onMove, isReadOnly, onClose, onNavigate, onChanged, onEditShift }) {
  const it = card.item;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // FIX-34: a call or a meeting step is finished the way Tasks finishes it,
  // with "How did it go?" and "What's next?" (the server refuses a bare tick).
  const [finish, setFinish] = useState(null);
  const [resched, setResched] = useState(null);
  // VOICE-3: this meeting, today or tomorrow, carries the brief for it.
  const before = useBeforeMeeting(it.type === "meeting" && it.donorId ? it.donorId : null);
  const briefHere = before && it.ref && before.meeting.id === it.ref.calendarEventId ? before : null;
  // FIX-34: a booked meeting that IS the next step carries that step, so its
  // card offers the step's actions and the day shows the meeting once.
  const stepRef = it.type === "meeting" && it.step ? { threadId: it.step.threadId, taskId: it.step.taskId } : it.ref;
  const when = it.allDay || String(it.start).length === 10 ? `${dayWords(String(it.start).slice(0, 10))}, all day`
    : `${dayWords(it.start.slice(0, 10))}, ${t12(it.start.slice(11, 16))} to ${t12(String(it.end).slice(11, 16))}`;
  const go = (tab, opts) => { onClose(); onNavigate && onNavigate(tab, opts); };
  // FIX-31: done here is the same tick as in Tasks and on the Thread, with Undo.
  const done = async () => {
    setBusy(true); setErr("");
    try {
      if (it.type === "deadline") {
        const path = `/grants/milestones/${encodeURIComponent(it.ref.milestoneId)}`;
        await apiFetch(`${path}/done`, { method: "POST", body: "{}" });
        offerUndo({ message: `Marked done: ${it.title}.`, undoAction: async () => { const r = await apiFetch(`${path}/reopen`, { method: "POST", body: "{}" }); onChanged(""); return r; } }, it.title);
      } else if (stepRef.taskId) {
        const path = `/tasks/${encodeURIComponent(stepRef.taskId)}/complete`;
        const thanks = await thanksAnswer({ taskId: stepRef.taskId });   // MONEY-3 item 6: was the thank-you given another way?
        if (!thanks) { setBusy(false); return; }
        await apiFetch(path, { method: "POST", body: JSON.stringify({ ...thanks, done: true }) });
        offerUndo({ listed: true, message: `Marked done: ${it.title}.`, undoAction: async () => { const r = await apiFetch(path, { method: "POST", body: JSON.stringify({ done: false }) }); onChanged(""); return r; } }, it.title);
      } else {
        await apiFetch(`/threads/${stepRef.threadId}/dismiss`, { method: "POST", body: JSON.stringify({ reason: "handled_outside" }) });
      }
      onChanged("Marked done.");
    } catch (e) {
      if (e && e.error === "needs_outcome" && it.donorId) {
        setFinish({ id: stepRef.taskId, kind: e.kind === "call" ? "call" : "meeting", donor_id: it.donorId, donor_name: it.donorName, title: it.title });
      } else setErr((e && e.sentence) || errorMessage(e, "That did not save."));
    }
    setBusy(false);
  };
  const finished = async () => {
    setFinish(null);
    const path = `/tasks/${encodeURIComponent(stepRef.taskId)}/complete`;
    offerUndo({ listed: true, message: `Marked done: ${it.title}.`, undoAction: async () => { const r = await apiFetch(path, { method: "POST", body: JSON.stringify({ done: false }) }); onChanged(""); return r; } }, it.title);
    onChanged("Marked done.");
  };
  // Reschedule: the meeting moves through its own route (and on Google or
  // Outlook first), with Undo, exactly as a drag does.
  const reschedule = async () => {
    if (!resched || !resched.day) return;
    const from = it.start.slice(0, 10), fromT = it.start.slice(11, 16);
    const days = Math.round((Date.UTC(+resched.day.slice(0, 4), +resched.day.slice(5, 7) - 1, +resched.day.slice(8, 10)) - Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10))) / 86400000);
    const [h1, m1] = fromT.split(":").map(Number), [h2, m2] = String(resched.time || fromT).split(":").map(Number);
    onClose();
    await onMove(it, { days, minutes: (h2 * 60 + m2) - (h1 * 60 + m1) });
  };
  const reschedNote = resched && resched.day && resched.time && knowsZone(zone) ? meetingNote(`${resched.day}T${resched.time}`, zone) : "";
  // SENDS-1 (W-1107-Fundraising-29): a task on the calendar can be deleted here, with Undo,
  // the same DELETE /tasks/:id the Tasks page uses (a next step is dismissed on its Thread).
  const del = async () => {
    setBusy(true); setErr("");
    try {
      const r = await apiFetch(`/tasks/${encodeURIComponent(it.ref.taskId)}`, { method: "DELETE" });
      offerUndo({ message: `Deleted: ${it.title}.`, undoAction: async () => { const u = await apiFetch(`/deleted-records/${encodeURIComponent(r.undoId)}/restore`, { method: "POST" }); onChanged(""); return u; } }, it.title);
      onChanged("Deleted.");
    } catch (e) { setErr((e && e.sentence) || errorMessage(e, "That did not delete.")); }
    setBusy(false);
  };
  // FORMS-1 item 4: a meeting comes off the calendar here, as on the profile, with Undo (lib/cancelMeeting.js).
  const cancelMeeting = async () => {
    setBusy(true); setErr("");
    const r = await (await import("../lib/cancelMeeting")).cancelMeeting(it, onChanged).catch(e => ({ error: (e && e.sentence) || errorMessage(e, "That meeting was not cancelled.") }));
    if (r && r.error) setErr(r.error); else if (r && r.done) onClose();
    setBusy(false);
  };
  const cancelBtn = !isReadOnly && it.type === "meeting" && !it.happened && !it.logged && it.ref && it.ref.calendarEventId && String(it.id).startsWith("meeting:")
    ? <button type="button" data-testid="cal-card-cancel-meeting" style={chip} disabled={busy} onClick={cancelMeeting}>Cancel meeting</button> : null;
  const delBtn = !isReadOnly && it.type === "step" && it.ref && it.ref.taskId && !it.ref.threadId
    ? <button type="button" data-testid="cal-card-delete" style={chip} disabled={busy} onClick={del}>Delete</button> : null;
  const doneBtn = !isReadOnly && !it.done ? <><button type="button" data-testid="cal-card-done" style={btn} disabled={busy} onClick={done}>{busy ? "Saving…" : "Mark done"}</button>{delBtn}</> : null;
  const action = (() => {
    if (it.type === "shift") return <button type="button" style={btn} onClick={() => onEditShift(it)}>Change this shift</button>;
    if (it.type === "event") return <RecordLink to={tabHref("fundraising", { frSection: "events", eventId: it.ref.eventId })} onOpen={() => go("fundraising", { frSection: "events", eventId: it.ref.eventId })} style={{ ...btn, display: "inline-block", textDecoration: "none" }}>Open the event to check in</RecordLink>;
    if (it.type === "step" && (it.ref.threadId || it.ref.taskId)) return doneBtn;
    if (it.type === "meeting" && it.step && !isReadOnly) return <>
      {it.donorId && <DonorLink id={it.donorId} onOpen={() => go("donors", { selectDonorId: it.donorId })} style={{ ...chip, display: "inline-block", textDecoration: "none" }} data-testid="cal-card-prep">Prep</DonorLink>}
      {it.editable && it.editable.move && <button type="button" data-testid="cal-card-reschedule" style={chip} onClick={() => setResched(r => r ? null : { day: it.start.slice(0, 10), time: it.start.slice(11, 16) })}>Reschedule</button>}
      {doneBtn}</>;
    if (it.type === "deadline") return <>{it.ref.milestoneId ? doneBtn : null}<RecordLink to={tabHref("grants", {})} onOpen={() => go("grants", { grantId: it.ref.grantId })} style={{ ...chip, display: "inline-block", textDecoration: "none" }}>Open the grant</RecordLink></>;
    if (it.type === "send") return <RecordLink to={tabHref("communications", {})} onOpen={() => go("communications", {})} style={{ ...btn, display: "inline-block", textDecoration: "none" }}>Open the campaign</RecordLink>;
    if (it.donorId) return <DonorLink id={it.donorId} onOpen={() => go("donors", { selectDonorId: it.donorId })} style={{ ...btn, display: "inline-block", textDecoration: "none" }}>Open {it.donorName}</DonorLink>;
    return null;
  })();
  // FIX-33 Part 3b · every meeting on the calendar can be put on a donor's
  // record; an unsure one leads with it and lists who the title could mean.
  const addToRecord = it.type === "meeting" && it.ref && it.ref.calendarEventId && !isReadOnly
    ? <AddToRecord eventId={it.ref.calendarEventId} candidates={it.candidates || []} compact={!it.unsure} onDone={s => onChanged(s)}/> : null;
  if (finish) return <FinishSheet t={finish} today={today} onClose={() => setFinish(null)} onDone={finished} />;
  return (
    <Modal onClose={onClose} width={420} ariaLabel={it.title}>
      <div data-testid="cal-card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ fontSize: 11, fontWeight: 800, color: T.ink3 }}>{(TYPE_META[it.type] || {}).label}</div>
        <div style={{ fontSize: 18, fontWeight: 800, color: T.ink }}>{it.title}</div>
        <div style={{ fontSize: 13.5, color: T.ink2 }}>{when}</div>
        {it.detail && <div style={{ fontSize: 13.5, color: T.ink2 }}>{it.detail}</div>}
        {/* THREAD-3: the day's monthly gifts, one row per plan, each opening the person. */}
        {Array.isArray(it.rows) && it.rows.length > 0 && (
          <div data-testid="cal-card-rows" style={{ display: "flex", flexDirection: "column", maxHeight: 260, overflowY: "auto", borderTop: "1px solid " + T.hair }}>
            {it.rows.map(r => (
              <div key={r.planId} data-testid="cal-card-row" style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto", gap: 8, padding: "6px 0", borderBottom: "1px solid " + T.hair, fontSize: 13.5 }}>
                <DonorLink id={r.donorId} onOpen={() => go("donors", { selectDonorId: r.donorId, anchor: "plan-" + r.planId })} style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.donorName}</DonorLink>
                <span style={{ color: T.ink2, fontVariantNumeric: "tabular-nums" }}>${Number(r.amount).toLocaleString("en-US", { minimumFractionDigits: r.amount % 1 ? 2 : 0, maximumFractionDigits: 2 })}</span>
              </div>))}
          </div>)}
        {it.donorId && it.type !== "birthday" && it.type !== "deadline" && <div style={{ fontSize: 13.5 }}>With <DonorLink id={it.donorId} onOpen={() => go("donors", { selectDonorId: it.donorId })} style={{ fontWeight: 700, textDecoration: "underline dotted" }}>{it.donorName}</DonorLink></div>}
        {briefHere && <BeforeYourMeeting data={briefHere} showTitle={false} compact/>}
        {it.conflict && <div data-testid="cal-card-conflict" style={{ fontSize: 13, color: T.ink, borderLeft: `3px solid ${T.gold}`, paddingLeft: 8 }}>{it.conflict}</div>}
        {it.ref && it.ref.synced && <div style={{ fontSize: 12.5, color: T.ink3 }}>Moving it here moves it on your connected calendar too.</div>}
        {err && <div role="alert" data-testid="cal-quick-why" style={{ fontSize: 13 }}>{err}</div>}
        {it.unsure && <div data-testid="cal-card-unsure" style={{ fontSize: 13.5, color: T.ink2 }}>Steward could not tell who this meeting is with.</div>}
        {addToRecord}
        {it.step && <div data-testid="cal-card-step" style={{ fontSize: 13.5, color: T.ink2 }}>The next step with {it.donorName || "them"}.</div>}
        {resched && <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <DateInput aria-label="New day" value={resched.day} onChange={e => setResched({ ...resched, day: e.target.value })} style={chip} />
          <TimeInput hours aria-label="New time" value={resched.time} onChange={e => setResched({ ...resched, time: e.target.value })} style={chip} />
          <button type="button" data-testid="cal-card-reschedule-save" style={btn} onClick={reschedule}>Move it</button>
          {reschedNote && <div data-testid="meeting-time-note" style={{ width: "100%", fontSize: 13, color: T.ink3, lineHeight: 1.45 }}>{reschedNote}</div>}
        </div>}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 6 }}>{action}{cancelBtn}<button type="button" style={chip} onClick={onClose}>Close</button></div>
      </div>
    </Modal>
  );
}

// ── AN EMPTY SLOT: what to add there ───────────────────────────────────────
function AddMenu({ at, onClose, onPick }) {
  return (
    <Modal onClose={onClose} width={360} ariaLabel="Add to the calendar">
      <div data-testid="cal-add-menu" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ fontSize: 15, fontWeight: 800, color: T.ink }}>{dayWords(at.date)}{at.time ? `, ${t12(at.time)}` : ""}</div>
        {[["meeting", "Meeting"], ["call", "Call"], ["step", "Next step"], ["shift", "Shift"], ["event", "Event"]].map(([k, l]) => (
          <button key={k} type="button" data-testid={`cal-add-${k}`} style={{ ...chip, textAlign: "left", borderRadius: 10, padding: "10px 14px" }} onClick={() => onPick(k)}>{l}</button>))}
      </div>
    </Modal>
  );
}

// The existing forms, prefilled with the slot's date and time: a meeting is
// booked on her connected calendar (POST /donors/:id/book-visit), a call or a
// next step is a Thread step (POST /donors/:id/threads), a shift is the shift
// form, an event is the events form's own route (POST /events).
function AddForm({ form, calendar, onClose, onSaved }) {
  if (form.kind === "shift") {
    const it = form.item;
    if (it) return <ShiftFromCalendar slotId={it.ref.slotId} date={it.start.slice(0, 10)} onClose={onClose} onSaved={onSaved} />;
    return <ShiftEditor date={form.date} startTime={form.time || "09:00"} endTime={form.time ? `${pad(Math.min(23, +form.time.slice(0, 2) + 3))}:00` : "12:00"} onClose={onClose} onSaved={onSaved} />;
  }
  return <QuickForm form={form} calendar={calendar} onClose={onClose} onSaved={onSaved} />;
}
// FLOWS-5 (W-1110-Volunteers-07X): a shift opens the one shift dialog, the Schedule's drawer.
function ShiftFromCalendar({ slotId, date, onClose, onSaved }) {
  return <ShiftDrawerFor slotId={slotId} date={date} onClose={() => { onClose(); if (onSaved) onSaved(); }} />;
}
function QuickForm({ form, calendar, onClose, onSaved }) {
  const title = { meeting: "Meeting", call: "Call", step: "Next step", event: "Event" }[form.kind];
  const saving = useRef(false);   // FLOWS-1: a second press while the first is saving is not a second save
  const [q, setQ] = useState("");
  const [hits, setHits] = useState([]);
  const [who, setWho] = useState(null);
  const [date, setDate] = useState(form.date);
  const [time, setTime] = useState(form.time || "");
  const [mins, setMins] = useState("60");
  const [label, setLabel] = useState(form.kind === "call" ? "Call" : form.kind === "meeting" ? "" : "");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const needsDonor = form.kind !== "event";
  const { zone, sure } = useMeetingZone(form.kind === "meeting");   // FIX-222: the boxes are the organization's clock, as the Calendar is
  const at = time || "10:00", note = form.kind === "meeting" && date ? meetingNote(`${date}T${at}`, zone) : "";
  useEffect(() => {
    if (!needsDonor || q.trim().length < 2) { setHits([]); return undefined; }
    const t = setTimeout(() => apiFetch(`/donors?search=${encodeURIComponent(q.trim())}&limit=8`).then(r => setHits((r.donors || r.rows || r || []).slice(0, 8))).catch(() => setHits([])), 200);
    return () => clearTimeout(t);
  }, [q]);   // eslint-disable-line react-hooks/exhaustive-deps
  // FLOWS-8 (W-1112-Volunteers-17): Add is never a dead button. With nobody
  // picked yet, a name typed exactly as one of the hits is that person; any
  // other case says, in the dialog, what is missing. Nothing is sent until then.
  const missing = () => {
    if (form.kind === "event") return name.trim() ? "" : "Give the event a name first.";
    if (who) return "";
    return q.trim() ? `Pick who the ${title.toLowerCase()} is with from the names under the search${hits.length ? "" : `: nobody matches "${q.trim()}" yet`}.`
      : `Find who the ${title.toLowerCase()} is with first: type their name, then pick it.`;
  };
  const save = async () => {
    if (saving.current) return;
    let person = who;
    if (needsDonor && !person) {
      const exact = hits.filter(h => String(h.name || "").trim().toLowerCase() === q.trim().toLowerCase());
      if (exact.length === 1) { person = { id: exact[0].id, name: exact[0].name }; setWho(person); setHits([]); }
    }
    const why = (needsDonor ? (person ? "" : missing()) : missing())
      || (/^\d{4}-\d{2}-\d{2}$/.test(String(date || "")) ? "" : "Choose the day first.");
    if (why) { setErr(why); return; }
    saving.current = true;
    setBusy(true); setErr("");
    const chosen = person;
    try {
      if (form.kind === "event") {
        await apiFetch("/events", { method: "POST", body: JSON.stringify({ name, date, eventType: "other", ...(time ? { startTime: time } : {}) }) });
        onSaved(`${name} is on the calendar.`);
      } else if (form.kind === "meeting") {
        await sure();
        const r = await apiFetch(`/donors/${chosen.id}/book-visit`, { method: "POST", body: JSON.stringify({ date, time: at, zone, minutes: Number(mins), title: label || undefined }) });
        onSaved(r.sentence || "On your calendar.");
      } else {
        await apiFetch(`/donors/${chosen.id}/threads`, { method: "POST", body: JSON.stringify({ label: label || (form.kind === "call" ? "Call" : "Follow up"), due: date, ...(time ? { time } : {}) }) });
        onSaved(`${label || "The step"} with ${chosen.name} is on the calendar.`);
      }
    } catch (e) { setErr((e && e.sentence) || errorMessage(e, "That was not added.")); }
    finally { saving.current = false; setBusy(false); }
  };
  const inp = { border: "1px solid " + T.bg3, borderRadius: 8, padding: "8px 10px", fontSize: 13.5, fontFamily: "inherit", boxSizing: "border-box" };
  return (
    <Modal onClose={onClose} width={440} ariaLabel={title}>
      <div data-testid="cal-quick-form" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ fontSize: 17, fontWeight: 800, color: T.ink }}>{title}</div>
        {needsDonor && (who
          ? <div style={{ fontSize: 14 }}>With <strong>{who.name}</strong> <button type="button" style={{ ...chip, padding: "2px 8px", fontSize: 12 }} onClick={() => setWho(null)}>Change</button></div>
          : <>
            <input aria-label="Find a person" data-testid="cal-donor-search" placeholder="Find a person" value={q} onChange={e => setQ(e.target.value)} style={inp} autoFocus />
            {hits.map(h => <button key={h.id} type="button" style={{ ...chip, textAlign: "left", borderRadius: 8 }} onClick={() => { setWho({ id: h.id, name: h.name }); setHits([]); }}>{h.name}</button>)}
          </>)}
        {form.kind === "event" && <input aria-label="Event name" placeholder="Event name" value={name} onChange={e => setName(e.target.value)} style={inp} />}
        {(form.kind === "call" || form.kind === "step" || form.kind === "meeting") && <input aria-label="What" placeholder={form.kind === "meeting" ? `Visit with ${who ? who.name : "them"}` : "Call"} value={label} onChange={e => setLabel(e.target.value)} style={inp} />}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <DateInput aria-label="Date" value={date} onChange={e => setDate(e.target.value)} style={{ ...inp, flex: "1 1 140px" }} />
          <TimeInput hours aria-label="Time" value={time} onChange={e => setTime(e.target.value)} style={{ ...inp, flex: "0 1 150px" }} />
          {form.kind === "meeting" && <select aria-label="How long" value={mins} onChange={e => setMins(e.target.value)} style={inp}>{["30", "45", "60", "90"].map(m => <option key={m} value={m}>{m} minutes</option>)}</select>}
        </div>
        {note && <div data-testid="meeting-time-note" style={{ fontSize: 12.5, color: T.ink3 }}>{note}</div>}
        {/* FLOWS-1: one sentence, true either way: her calendar when one is connected, Steward's when not */}
        {form.kind === "meeting" && <div data-testid="cal-meeting-where" style={{ fontSize: 12.5, color: T.ink3 }}>{calendar && calendar.demo
          ? `It goes on Steward's calendar${who ? `, with ${who.name}` : ""}. This is a demonstration organization, so nothing goes to a real calendar and nobody is invited.`
          : calendar && calendar.connected
          ? `It goes on your ${calendar.provider === "microsoft" ? "Outlook" : "Google"} calendar${who ? `, with ${who.name}` : ""}. No invitation is sent.`
          : `It goes on Steward's calendar${who ? `, with ${who.name}` : ""}. No invitation is sent.`}</div>}
        {err && <div role="alert" data-testid="cal-quick-why" style={{ fontSize: 13 }}>{err}</div>}
        <div style={{ display: "flex", gap: 8 }}>
          <button type="button" data-testid="cal-quick-save" style={btn} disabled={busy} onClick={save}>{busy ? "Saving…" : "Add"}</button>
          <button type="button" style={chip} onClick={onClose}>Cancel</button>
        </div>
      </div>
    </Modal>
  );
}
