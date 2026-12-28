// client/src/components/events/EventNotes.jsx · FIX-168. AN EVENT'S NOTES ARE SAVED WHEN SHE LEAVES THE BOX.
//
// Lifted out of Events.jsx. It used to send the whole event back with the notes, the server refused it (typedAmounts.js
// can't read the sentence about the money as an amount) and the screen said nothing, so no note was ever kept. Only the
// notes are sent now, only when she changed them, and a save that fails says so and leaves her words in the box.
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../../api";
import { T } from "../shared";
import { errorMessage } from "../../lib/domainError";

export default function EventNotes({ eventId, notes, onSaved, onError, style }) {
  const [text, setText] = useState(notes || "");
  const [tick, setTick] = useState(false);
  const now = useRef(text);          // what the box holds
  const known = useRef(text);        // what was saved when she last read it or saved it
  const saving = useRef(false), again = useRef(false);
  const show = v => { now.current = v; setText(v); };

  // The event was read again. A box she hasn't touched shows the newer notes; one she has keeps her words.
  useEffect(() => { if (now.current === known.current) { known.current = notes || ""; show(known.current); } }, [notes]);

  const save = async () => {
    if (saving.current) { again.current = true; return; }   // the one on its way saves the rest after it
    saving.current = true;
    try {
      do {
        again.current = false;
        const mine = now.current;
        if (mine === known.current) break;
        const updated = await apiFetch(`/events/${eventId}`, { method: "PUT", body: JSON.stringify({ notes: mine }) });
        known.current = mine;
        onSaved(updated);
        setTick(true); setTimeout(() => setTick(false), 2000);
      } while (again.current);
    } catch (e) { setTick(false); onError(errorMessage(e.status >= 500 && !e.sentence ? null : e, "That did not save.")); }   // a fault of ours has no words worth showing her
    saving.current = false;
  };

  return (
    <div>
      <div style={{ fontSize: 11, fontWeight: 700, color: "rgba(240,237,230,0.7)", marginBottom: 8 }}>
        Notes {tick && <span style={{ color: T.greenText, fontSize: 10, fontWeight: 600, marginLeft: 6 }}>Saved ✓</span>}
      </div>
      <textarea value={text} onChange={e => show(e.target.value)} onBlur={save} rows={4}
        placeholder="Event notes, debrief, next steps…" style={{ ...style, resize: "vertical", lineHeight: 1.6 }} />
    </div>
  );
}
