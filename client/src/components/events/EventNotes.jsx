// client/src/components/events/EventNotes.jsx · FIX-168. AN EVENT'S NOTES ARE SAVED WHEN SHE LEAVES THE BOX.
//
// Lifted out of Events.jsx. It used to send the whole event back with the notes, the server refused it (typedAmounts.js
// can't read the sentence about the money as an amount) and the screen said nothing, so no note was ever kept. Only the
// notes are sent now, only when she changed them. Leaving the box by leaving the page counts too, and a save that fails
// says so on whatever screen she is on by then, with her words kept (lib/eventNotesKeep.js).
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../../api";
import { T } from "../shared";
import { errorMessage, NETWORK_FAILURE_SENTENCE } from "../../lib/domainError";
import { withinWrite } from "../../lib/eventRows";
import { notesBox } from "../../lib/eventNotesKeep";

// The event screen's own "That did not save." (Events.jsx ev-action-error), on the page itself so it stays when the
// screen goes. A click puts it away, and so does the note being saved.
let notice = null;
function say(id, e) {
  if (notice && (e || notice.dataset.event === id)) { notice.remove(); notice = null; }
  if (!e || window.__stewardSignedOut) return;
  const el = document.createElement("div"), phone = window.innerWidth <= 768;   // on a phone, above the tab bar
  el.setAttribute("role", "alert"); el.setAttribute("data-testid", "ev-action-error"); el.dataset.event = id;
  Object.assign(el.style, { position: "fixed", bottom: phone ? "calc(84px + env(safe-area-inset-bottom, 0px))" : "20px", left: "50%", transform: "translateX(-50%)", zIndex: "400",
    background: T.white, color: T.ink, border: "1px solid " + T.bg3, borderRadius: "10px", padding: "10px 16px", boxShadow: T.shadow, fontSize: "13px", width: "max-content", maxWidth: "90vw", boxSizing: "border-box", cursor: "pointer" });
  el.textContent = e.noAnswer ? NETWORK_FAILURE_SENTENCE : errorMessage(e.status >= 500 && !e.sentence ? null : e, "That did not save.");   // a fault of ours has no words worth showing her
  el.onclick = () => say(id, null);
  document.body.appendChild(el); notice = el;
}

export default function EventNotes({ eventId, notes, onSaved, style }) {
  const [box] = useState(() => notesBox(eventId, notes || "", { say,
    send: text => withinWrite(apiFetch(`/events/${eventId}`, { method: "PUT", body: JSON.stringify({ notes: text }) })) }));
  const [text, setText] = useState(box.now);
  const [tick, setTick] = useState(false);
  const saved = useRef(onSaved); saved.current = onSaved;

  useEffect(() => {
    box.open({ show: setText, saved: e => { saved.current(e); setTick(true); setTimeout(() => setTick(false), 2000); } });
    return box.close;
  }, [box]);
  useEffect(() => { box.heard(notes || ""); }, [box, notes]);

  return (
    <div>
      <div style={{ fontSize: 11, fontWeight: 700, color: "rgba(240,237,230,0.7)", marginBottom: 8 }}>
        Notes {tick && <span style={{ color: T.greenText, fontSize: 10, fontWeight: 600, marginLeft: 6 }}>Saved ✓</span>}
      </div>
      <textarea value={text} onChange={e => box.type(e.target.value)} onBlur={() => { setTick(false); box.save(); }} rows={4}
        placeholder="Event notes, debrief, next steps…" style={{ ...style, resize: "vertical", lineHeight: 1.6 }} />
    </div>
  );
}
