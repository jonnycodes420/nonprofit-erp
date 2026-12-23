// components/RecordHistory.jsx · COMMS-4. WHAT CHANGED ON A RECORD: the Edit and Delete menu, "Edited by",
// and one person's history. Out of EditHistory.jsx, which every page carries for its Undo toast: Home
// downloaded these on its first look and drew none of them.
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../api";
import { T, firstNameOf } from "./shared";
import { errorMessage } from "../lib/domainError";
import { quietly } from "../lib/chunkReload.js";   // FIX-68: a background chunk never reopens the page
import { useLiveRev } from "../lib/liveRead";   // FIX-71 item 2

const linkBtn = { background: "none", border: "none", padding: 0, font: "inherit", cursor: "pointer" };

// When, in the organisation's zone, with the zone named.
export function fmtInZone(iso, tz) {
  if (!iso) return "";
  const d = new Date(iso);
  const o = { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" };
  try { return d.toLocaleString("en-US", tz ? { ...o, timeZone: tz } : o); }
  catch { return d.toLocaleString("en-US", o); }
}

export function ItemMenu({ onEdit, onDelete, label = "entry", disabled = false, deleteLabel = "Delete" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = e => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  if (disabled || (!onEdit && !onDelete)) return null;
  const item = { ...linkBtn, display: "block", width: "100%", textAlign: "left", padding: "8px 14px", fontSize: 13, color: T.ink };
  return (
    <div ref={ref} style={{ position: "relative", flexShrink: 0 }} onClick={e => e.stopPropagation()}>
      <button type="button" aria-label={`Edit or delete this ${label}`} aria-haspopup="menu" aria-expanded={open}
        data-testid="item-menu" onClick={() => setOpen(o => !o)}
        style={{ ...linkBtn, color: T.ink3, fontSize: 16, lineHeight: 1, padding: "2px 6px", minWidth: 32, minHeight: 32, margin: "-6px 0", borderRadius: 6 }}>⋯</button>
      {open && (
        <div role="menu" style={{ position: "absolute", right: 0, top: "100%", zIndex: 20, background: T.white, border: "1px solid " + T.bg3, borderRadius: 10, minWidth: 120, boxShadow: "0 6px 18px rgba(var(--t-shade,15,26,18),0.12)", overflow: "hidden" }}>
          {onEdit && <button type="button" role="menuitem" style={item} onClick={() => { setOpen(false); onEdit(); }}>Edit</button>}
          {onDelete && <button type="button" role="menuitem" style={item}
            onClick={() => { setOpen(false); onDelete(); }}>{deleteLabel}</button>}
        </div>
      )}
    </div>
  );
}

// "Edited", with who and when. Tapping it opens the previous versions.
export function EditedMarker({ item }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState(null);
  const [tz, setTz] = useState(null);
  if (!item || !item.edited_at || !item.id) return null;
  const who = firstNameOf(item.edited_by_name) || "someone";
  const toggle = e => {
    e.stopPropagation();
    if (!open && rows === null) {
      apiFetch(`/records/${encodeURIComponent(item.id)}/history`)
        .then(r => { setRows(r.rows || []); setTz(r.timezone || null); })
        .catch(() => setRows([]));
    }
    setOpen(o => !o);
  };
  const show = v => v === null || v === undefined || v === "" ? "nothing" : typeof v === "object" ? "details" : String(v);   // POLISH-7: never raw JSON
  return (
    <span style={{ position: "relative" }} onClick={e => e.stopPropagation()}>
      <button type="button" onClick={toggle} aria-expanded={open} data-testid="edited-marker"
        title={`Edited by ${who}, ${fmtInZone(item.edited_at)}`}
        style={{ ...linkBtn, fontSize: 11, color: T.ink3, textDecoration: "underline dotted" }}>
        Edited by {who}
      </button>
      {open && (
        <div style={{ position: "absolute", right: 0, top: "100%", zIndex: 20, marginTop: 4, width: 320, maxWidth: "80vw", background: T.white, border: "1px solid " + T.bg3, borderRadius: 10, padding: "10px 14px", boxShadow: "0 6px 18px rgba(var(--t-shade,15,26,18),0.12)", cursor: "default" }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: T.ink3, marginBottom: 6 }}>Previous versions</div>
          {rows === null && <div style={{ fontSize: 12, color: T.ink3 }}>Loading…</div>}
          {rows && rows.length === 0 && <div style={{ fontSize: 12, color: T.ink3 }}>No earlier versions are on record.</div>}
          {rows && rows.filter(r => r.action === "updated" && r.before).map(r => (
            <div key={r.id} style={{ borderTop: "1px solid " + T.hair, padding: "8px 0", fontSize: 12, lineHeight: 1.5, color: T.ink }}>
              <div style={{ color: T.ink3 }}>{fmtInZone(r.created_at, tz)} · {r.user_name || "System"}</div>
              {Object.keys(r.before).map(k => (
                <div key={k}><span style={{ color: T.ink3 }}>{k.replace(/_/g, " ")} was </span><span style={{ whiteSpace: "pre-wrap" }}>{show(r.before[k])}</span></div>
              ))}
            </div>
          ))}
        </div>
      )}
    </span>
  );
}

// ONE PERSON'S HISTORY: every audit row about them, newest first, each a
// plain sentence, in the organisation's zone with the zone named.
export function HistoryList({ donorId }) {
  const [state, setState] = useState({ loading: true, rows: [], tz: null, err: "" });
  const [open, setOpen] = useState(null);
  // POLISH-7: the words for a list or object load with the history, never on
  // Home's first look (this file hosts the undo toast, which Home carries).
  const [words, setWords] = useState(null);
  useEffect(() => { let alive = true; quietly(() => import("../lib/auditWords")).then(m => { if (alive) setWords(() => m.auditValue); }).catch(() => {}); return () => { alive = false; }; }, []);
  const liveRev = useLiveRev("profile.history", ["person", "gift", "pledge", "note", "task"]);
  useEffect(() => {
    let alive = true;
    apiFetch(`/donors/${encodeURIComponent(donorId)}/history`)
      .then(r => { if (alive) setState({ loading: false, rows: r.rows || [], tz: r.timezone || null, err: "" }); })
      .catch(e => { if (alive) setState({ loading: false, rows: [], tz: null, err: errorMessage(e, "Could not load the history.") }); });
    return () => { alive = false; };
  }, [donorId, liveRev]);
  if (state.loading) return <div style={{ fontSize: 12, color: T.ink3, padding: 16 }}>Loading…</div>;
  if (state.err) return <div style={{ fontSize: 12, color: T.ink, padding: 16 }}>{state.err}</div>;
  if (!state.rows.length) return <div style={{ fontSize: 12, color: T.ink3, padding: 16 }}>Nothing has been changed on this record yet. Every change from here on shows up here.</div>;
  const show = words || (v => v === null || v === undefined || v === "" ? "not set" : typeof v === "object" ? "details" : String(v));   // POLISH-7: words, never raw JSON
  return (
    <div data-testid="dp-history" style={{ display: "flex", flexDirection: "column", gap: 0, background: T.white, border: "1px solid " + T.bg3, borderRadius: 10 }}>
      {state.rows.map((r, i) => {
        const moved = r.before && r.after && r.action === "updated";
        return (
          <div key={r.id} style={{ borderTop: i ? "1px solid " + T.bg3 : "none", padding: "10px 14px" }}>
            <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
              <span style={{ fontSize: 13, color: T.ink, flex: "1 1 240px" }}>{r.description}</span>
              <span style={{ fontSize: 11.5, color: T.ink3 }}>{r.user_name || "System"} · {fmtInZone(r.created_at, state.tz)}</span>
              {moved && <button type="button" onClick={() => setOpen(open === r.id ? null : r.id)}
                style={{ ...linkBtn, fontSize: 11.5, color: T.greenText, fontWeight: 700 }}>{open === r.id ? "Hide" : "What changed"}</button>}
            </div>
            {open === r.id && moved && (
              <div style={{ marginTop: 6, fontSize: 12, lineHeight: 1.5 }}>
                {Object.keys({ ...r.before, ...r.after }).filter(k => !/^geocode/.test(k)).map(k => (
                  <div key={k}><span style={{ color: T.ink3 }}>{k.replace(/_/g, " ")}: </span>{show(r.before[k])} <span style={{ color: T.ink3 }}>became</span> {show(r.after[k])}</div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
