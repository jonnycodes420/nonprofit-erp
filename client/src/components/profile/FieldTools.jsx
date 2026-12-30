// components/profile/FieldTools.jsx · DATA-1 item 4. EACH FIELD SHOWS ITS HISTORY.
//
// Hovering (or focusing) a field in the profile's About and Contact offers
// Copy and History. The two small buttons float over the field's own row, so
// they add no layout (the profile mockup rule's exception). History opens a
// dialog with each change the audit trail holds for that field: old value, new
// value, who, when and where from (GET /donors/:id/field-history). Where the
// trail keeps no copy of a value (a person's contact details, FIX-12), the
// dialog says so instead of showing a blank.
import { useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { T, Modal } from "../shared";
import { displayOrgDate } from "../../lib/orgDay";
import { useLiveRev } from "../../lib/liveRead";

const TOOL = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 6, padding: "1px 7px", fontSize: 11, fontWeight: 700,
  color: T.ink2, cursor: "pointer", fontFamily: "inherit", lineHeight: 1.6 };

function HistoryDialog({ donorId, field, onClose }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  const rev = useLiveRev("profile.field-history", ["person"], { person: donorId });
  useEffect(() => {
    apiFetch(`/donors/${encodeURIComponent(donorId)}/field-history?field=${encodeURIComponent(field)}`)
      .then(setD).catch(e => setErr(e.sentence || e.message || "The history didn't load."));
  }, [donorId, field, rev]);
  const when = at => { try { return displayOrgDate(at); } catch { return String(at).slice(0, 10); } };
  return (
    <Modal onClose={onClose} title={d ? `${d.label}: its history` : "History"} width={520} ariaLabel="Field history">
      <div data-testid="dp-field-history" style={{ fontSize: 13, color: T.ink }}>
        {err && <div role="alert">{err}</div>}
        {!d && !err && <div style={{ color: T.ink3 }}>Reading the audit log…</div>}
        {d && <>
          <div style={{ color: T.ink3, marginBottom: 10 }}>Now: <span style={{ color: T.ink, fontWeight: 700 }}>{d.current || "empty"}</span></div>
          {!d.rows.length && <div data-testid="dp-field-history-empty">No change to this field is in the audit log.</div>}
          {d.rows.map(r => (
            <div key={r.id} data-testid="dp-field-history-row" style={{ padding: "8px 0", borderTop: "1px solid " + T.hair }}>
              <div style={{ fontWeight: 700 }}>{r.what}{r.valuesKept && (r.old || r.new) ? <span style={{ fontWeight: 400 }}>{": "}{r.old ? <><span style={{ textDecoration: "line-through", color: T.ink3 }}>{r.old}</span>{" → "}</> : null}{r.new || "empty"}</span> : null}</div>
              <div style={{ color: T.ink3, marginTop: 2 }}>{r.who} · {when(r.at)} · {r.from}</div>
            </div>))}
          {d.note && <div data-testid="dp-field-history-note" style={{ color: T.ink3, marginTop: 10, lineHeight: 1.45 }}>{d.note}</div>}
        </>}
      </div>
    </Modal>
  );
}

// Wraps a field's value. `text` is what Copy copies.
// `under` puts the buttons below the value instead of over its end, for a value with something else on its right.
export function FieldTools({ donorId, field, text, children, under = false }) {
  const [on, setOn] = useState(false);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(String(text || "")); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { setCopied("fail"); setTimeout(() => setCopied(false), 1800); }   // GUARD-1: a refusal says so
  };
  return (
    <span data-testid={`dp-field-${field}`} style={{ position: "relative", display: "block" }}
      onMouseEnter={() => setOn(true)} onMouseLeave={() => setOn(false)} onFocus={() => setOn(true)} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOn(false); }}>
      {children}
      {/* drawn only while hovered or focused, so the field's own text reads as before */}
      {donorId && on && <span data-testid={`dp-field-tools-${field}`} style={{ position: "absolute", top: under ? "100%" : -2, right: 0, zIndex: under ? 1 : undefined, display: "flex", gap: 4, background: T.white, borderRadius: 6 }}>
        {text ? <button type="button" data-testid={`dp-field-copy-${field}`} onClick={copy} style={TOOL} aria-label={`Copy ${field.replace(/_/g, " ")}`}>{copied === "fail" ? "Couldn't copy" : copied ? "Copied" : "Copy"}</button> : null}
        <button type="button" data-testid={`dp-field-history-${field}`} onClick={() => setOpen(true)} style={TOOL} aria-label={`History of ${field.replace(/_/g, " ")}`}>History</button>
      </span>}
      {open && <HistoryDialog donorId={donorId} field={field} onClose={() => setOpen(false)} />}
    </span>
  );
}
