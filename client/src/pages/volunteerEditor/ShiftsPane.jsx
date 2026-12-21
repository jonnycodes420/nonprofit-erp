// client/src/pages/volunteerEditor/ShiftsPane.jsx · DONOR-2. THE SHIFTS ON A VOLUNTEER PAGE, IN ITS EDITOR.
//
// Props:
//   pageId         the volunteer page's id (for the test ids only; a shift is
//                  the org's, not the page's, and saves through its own route)
//   shifts         `shifts` from GET /giving-pages/:id/volunteer-data
//   opportunities  `opportunities` from the same read (for + Add shift)
//   onChanged()    called after a save lands, so the editor re-reads the data
//
// "SHIFTS ON THIS PAGE · + Add shift": a card per shift (its name, "Every
// Saturday · 8:00 – 11:30 AM", "16 spots · 11 signed up" or Full in brass), and
// the chosen shift's settings below it: day and time, spots, the youngest age,
// and three switches (Text a reminder the day before, Waitlist when full, Ask
// them to log hours after). Each change saves through the shift's own route,
// PATCH /volunteer-hub/slots/:id (writer role, org-scoped, audited by the one
// audit write), the very route Volunteers saves a shift with. A new shift is
// POST /volunteer-hub/slots, the same route Volunteers adds one with.
//
// This pane reads nothing itself: the editor hands it the data and re-reads on
// onChanged(), and every write announces "volunteer" (lib/changes.js), so
// Volunteers and the page preview re-read too.
import { useState, useEffect } from "react";
import { apiFetch } from "../../api";
import { T } from "../../components/shared";
import { errorMessage } from "../../lib/domainError";
import DateInput from "../../components/inputs/LazyDateInput";   // POLISH-6: the one date box

const box = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 12 };
const lbl = { display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 600, color: T.ink2 };
const inp = { border: "1px solid " + T.bg3, borderRadius: 8, padding: "8px 10px", fontSize: 13, color: T.ink, background: T.white, minHeight: 36, boxSizing: "border-box", width: "100%" };

function spotsLine(s) {
  if (s.full) return null;
  if (s.needed == null) return `${s.filled} signed up, no limit`;
  return `${s.needed} ${s.needed === 1 ? "spot" : "spots"} · ${s.filled} signed up`;
}

function Switch({ on, onChange, label, testid, disabled }) {
  return (
    <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, fontSize: 13, color: T.ink, padding: "8px 0", borderTop: "1px solid " + T.hair, cursor: disabled ? "default" : "pointer" }}>
      <span>{label}</span>
      <button type="button" role="switch" aria-checked={on ? "true" : "false"} data-testid={testid} disabled={disabled} title={disabled ? "Saving the last change" : undefined} onClick={() => onChange(!on)}
        style={{ width: 38, height: 22, borderRadius: 99, border: "none", padding: 2, background: on ? T.green : T.bg3, cursor: "inherit", flex: "none", display: "flex", justifyContent: on ? "flex-end" : "flex-start" }}>
        <span style={{ width: 18, height: 18, borderRadius: 99, background: T.white, display: "block" }} />
      </button>
    </label>
  );
}

function Settings({ s, onSaved }) {
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState(false);
  const [say, setSay] = useState("");
  useEffect(() => {
    setF({ date: s.date, startTime: s.start || "", endTime: s.end || "", capacity: s.needed == null ? "" : String(s.needed), minAge: s.minAge == null ? "" : String(s.minAge) });
    setSay("");
  }, [s.slotId, s.date, s.start, s.end, s.needed, s.minAge]);
  if (!f) return null;
  async function save(patch) {
    setBusy(true); setSay("");
    try {
      const r = await apiFetch(`/volunteer-hub/slots/${encodeURIComponent(s.slotId)}`, { method: "PATCH", body: JSON.stringify(patch) });
      setSay((r && r.message) || "Saved.");
      onSaved();
    } catch (e) { setSay(errorMessage(e, "That did not save. Try again.")); }
    setBusy(false);
  }
  const dirty = f.date !== s.date || f.startTime !== (s.start || "") || f.endTime !== (s.end || "")
    || f.capacity !== (s.needed == null ? "" : String(s.needed)) || f.minAge !== (s.minAge == null ? "" : String(s.minAge));
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  return (
    <div style={{ ...box, padding: "14px 14px 6px", marginTop: 12 }} data-testid="shift-settings" data-slot={s.slotId}>
      <div style={{ fontSize: 13, fontWeight: 700, color: T.ink, marginBottom: 10 }}>{s.oppName}</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(110px,1fr))", gap: 10 }}>
        <label style={lbl}>Day<DateInput style={inp} value={f.date} onChange={e => set("date", e.target.value)} data-testid="shift-date" /></label>
        <label style={lbl}>Starts<input type="time" style={inp} value={f.startTime} onChange={e => set("startTime", e.target.value)} data-testid="shift-start" /></label>
        <label style={lbl}>Ends<input type="time" style={inp} value={f.endTime} onChange={e => set("endTime", e.target.value)} data-testid="shift-end" /></label>
        <label style={lbl}>Spots<input inputMode="numeric" style={inp} value={f.capacity} placeholder="No limit" onChange={e => set("capacity", e.target.value.replace(/[^0-9]/g, ""))} data-testid="shift-capacity" /></label>
        <label style={lbl}>Youngest age<input inputMode="numeric" style={inp} value={f.minAge} placeholder="Any age" onChange={e => set("minAge", e.target.value.replace(/[^0-9]/g, ""))} data-testid="shift-min-age" /></label>
      </div>
      {s.repeats && <div style={{ fontSize: 12, color: T.ink3, marginTop: 8, lineHeight: 1.5 }}>This changes this {s.weekday} only. The shift repeats {s.repeats.toLowerCase()}; each week is its own shift in Volunteers.</div>}
      {dirty && (
        <button type="button" disabled={busy} data-testid="shift-save" onClick={() => save({ date: f.date, startTime: f.startTime, endTime: f.endTime, capacity: f.capacity === "" ? null : Number(f.capacity), minAge: f.minAge === "" ? null : Number(f.minAge) })}
          style={{ marginTop: 10, background: T.green, color: T.onFill, border: "none", borderRadius: 8, padding: "8px 14px", fontSize: 13, fontWeight: 700, cursor: busy ? "wait" : "pointer" }}>
          {busy ? "Saving…" : "Save shift"}
        </button>)}
      <div style={{ marginTop: 10 }}>
        <Switch label="Text a reminder the day before" on={!!s.textReminder} disabled={busy} testid="shift-text-reminder" onChange={v => save({ textReminder: v })} />
        <Switch label="Waitlist when full" on={s.waitlist !== false} disabled={busy} testid="shift-waitlist" onChange={v => save({ waitlist: v })} />
        <Switch label="Ask them to log hours after" on={!!s.askHours} disabled={busy} testid="shift-ask-hours" onChange={v => save({ askHours: v })} />
      </div>
      {s.textReminder && <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5, padding: "2px 0 8px" }}>The page asks for a mobile number, for shift reminders. Steward drafts each reminder for you to send; nothing goes by itself.</div>}
      {say && <div role="status" style={{ fontSize: 12.5, color: T.ink, padding: "4px 0 8px" }}>{say}</div>}
    </div>
  );
}

function AddShift({ opportunities, onSaved, onClose }) {
  const [f, setF] = useState({ opportunityId: (opportunities[0] && opportunities[0].id) || "", date: "", startTime: "09:00", endTime: "12:00", capacity: "", weekly: false, until: "" });
  const [busy, setBusy] = useState(false);
  const [say, setSay] = useState("");
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  if (!opportunities.length) return <div style={{ ...box, padding: 14, marginTop: 12, fontSize: 13, color: T.ink2 }}>Add a public volunteer role in Volunteers first; a shift belongs to a role.</div>;
  async function add() {
    setBusy(true); setSay("");
    try {
      await apiFetch("/volunteer-hub/slots", { method: "POST", body: JSON.stringify({
        opportunityId: f.opportunityId, date: f.date, startTime: f.startTime, endTime: f.endTime,
        capacity: f.capacity === "" ? null : Number(f.capacity), ...(f.weekly && f.until ? { repeat: { weeklyUntil: f.until } } : {}) }) });
      onSaved(); onClose();
    } catch (e) { setSay(errorMessage(e, "That shift was not added. Try again.")); }
    setBusy(false);
  }
  return (
    <div style={{ ...box, padding: 14, marginTop: 12 }} data-testid="shift-add-form">
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(120px,1fr))", gap: 10 }}>
        <label style={{ ...lbl, gridColumn: "1/-1" }}>Role<select style={inp} value={f.opportunityId} onChange={e => set("opportunityId", e.target.value)}>
          {opportunities.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
        <label style={lbl}>Day<DateInput style={inp} value={f.date} onChange={e => set("date", e.target.value)} data-testid="shift-add-date" /></label>
        <label style={lbl}>Starts<input type="time" style={inp} value={f.startTime} onChange={e => set("startTime", e.target.value)} /></label>
        <label style={lbl}>Ends<input type="time" style={inp} value={f.endTime} onChange={e => set("endTime", e.target.value)} /></label>
        <label style={lbl}>Spots<input inputMode="numeric" style={inp} value={f.capacity} placeholder="No limit" onChange={e => set("capacity", e.target.value.replace(/[^0-9]/g, ""))} /></label>
      </div>
      <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, color: T.ink, marginTop: 10 }}>
        <input type="checkbox" checked={f.weekly} onChange={e => set("weekly", e.target.checked)} /> Every week until
        <DateInput style={{ ...inp, width: "auto" }} value={f.until} disabled={!f.weekly} onChange={e => set("until", e.target.value)} />
      </label>
      {say && <div role="status" style={{ fontSize: 12.5, color: T.ink, marginTop: 8 }}>{say}</div>}
      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <button type="button" disabled={busy || !f.date} title={f.date ? undefined : "Pick the day first"} onClick={add} data-testid="shift-add-save"
          style={{ background: T.green, color: T.onFill, border: "none", borderRadius: 8, padding: "8px 14px", fontSize: 13, fontWeight: 700, cursor: busy ? "wait" : "pointer", opacity: f.date ? 1 : 0.6 }}>{busy ? "Adding…" : "Add shift"}</button>
        <button type="button" onClick={onClose} style={{ background: "transparent", color: T.ink2, border: "1px solid " + T.bg3, borderRadius: 8, padding: "8px 14px", fontSize: 13, cursor: "pointer" }}>Cancel</button>
      </div>
    </div>
  );
}

export default function ShiftsPane({ pageId, shifts = [], opportunities = [], onChanged = () => {} }) {
  const [pick, setPick] = useState(null);
  const [adding, setAdding] = useState(false);
  const chosen = shifts.find(s => s.slotId === pick) || null;
  return (
    <div data-testid="shifts-pane" data-page={pageId}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
        <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: ".08em", textTransform: "uppercase", color: T.ink3 }}>Shifts on this page</div>
        <button type="button" data-testid="shift-add" onClick={() => { setAdding(a => !a); setPick(null); }}
          style={{ background: "transparent", border: "none", color: T.greenText, fontWeight: 700, fontSize: 13, cursor: "pointer", padding: 0 }}>+ Add shift</button>
      </div>
      {adding && <AddShift opportunities={opportunities} onSaved={onChanged} onClose={() => setAdding(false)} />}
      {!shifts.length && !adding && <div style={{ fontSize: 13, color: T.ink2, lineHeight: 1.5 }}>No upcoming shifts. Add one and it shows on the page.</div>}
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {shifts.map(s => (
          <button type="button" key={s.slotId} data-testid="shift-card" data-slot={s.slotId} onClick={() => { setPick(p => (p === s.slotId ? null : s.slotId)); setAdding(false); }}
            style={{ ...box, textAlign: "left", padding: "10px 12px", cursor: "pointer", borderColor: pick === s.slotId ? T.greenLine : T.bg3, boxShadow: pick === s.slotId ? "0 0 0 1px " + T.greenLine + " inset" : "none" }}>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: T.ink }}>{s.oppName}</div>
            <div style={{ fontSize: 12.5, color: T.ink2, marginTop: 2 }}>{s.label}{s.repeats ? " · repeats weekly" : ""}</div>
            <div style={{ fontSize: 12.5, marginTop: 2, color: s.full ? T.brassText : T.ink3, fontWeight: s.full ? 700 : 400 }} data-testid="shift-card-spots">{s.full ? "Full" : spotsLine(s)}</div>
          </button>
        ))}
      </div>
      {chosen && <Settings s={chosen} onSaved={onChanged} />}
    </div>
  );
}
