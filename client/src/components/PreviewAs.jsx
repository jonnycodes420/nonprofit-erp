// client/src/components/PreviewAs.jsx · FIX-69 item 1. PREVIEW AS A PERSON, FOR EVERY EDITOR.
//
// The button and its menu: find one of her people (givers, then people who never
// gave), or herself. Moved out of EmailEditor.jsx so the page editor wears the same
// one: what the preview does with the person is the editor's (an email fills its
// fields; a page shows what that person is shown).
import { useState, useEffect, useRef } from "react";
import { apiFetch } from "../api";
import { usePeoplePicker } from "../lib/people";
import { useLatestSearch, personStillMatches } from "../lib/latestSearch";   // POLISH-9: the never-given half, kept off the shell's people.js
import { T, Spin } from "./shared";
import { railInput, railQuietBtn, railNote, builderQuiet } from "./StewardEditor";

export default function PreviewAs({ as, onPick, bar = false }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [givers, loading1] = usePeoplePicker(q, { match: "name", limit: 8, emptyToo: true });
  // POLISH-9: people who never gave, on their own (the no-gift version of the email), never crowded out by givers
  const term = q.trim();
  const [never, loading2] = useLatestSearch(term, `${term}|never`, t => apiFetch(`/donors/pick?${new URLSearchParams({ q: t, match: "name", limit: "5", gave: "0" })}`).then(r => (Array.isArray(r) ? r : [])),
    { narrow: personStillMatches });
  const loading = loading1 || loading2;
  const people = [...givers, ...never.filter(n => !givers.some(g => g.id === n.id)).map(n => ({ ...n, neverGave: true }))];
  // CAMPAIGN-2 item 6: the editors' menu closes on Escape and on a click outside it (BUILDER-1's
  // Fields tab replaced the "+ Field" menu Jarvis found open; this is the menu left in the top bar).
  const boxRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const esc = e => { if (e.key === "Escape") setOpen(false); };
    const away = e => { if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false); };
    window.addEventListener("keydown", esc); window.addEventListener("mousedown", away);
    return () => { window.removeEventListener("keydown", esc); window.removeEventListener("mousedown", away); };
  }, [open]);
  return (
    <div ref={boxRef} style={{ position: "relative" }}>
      <button type="button" data-testid="preview-as" onClick={() => setOpen(o => !o)} aria-expanded={open}
        style={bar ? builderQuiet(open) : { ...railQuietBtn, padding: "5px 10px" }}>Preview as {as && as.name ? as.name.split(/\s+/)[0] : "you"} {"▾"}</button>
      {open && (
        <div data-testid="preview-as-menu" style={{ position: "absolute", top: "calc(100% + 6px)", left: 0, zIndex: 30, width: 280, background: T.white, border: "1px solid " + T.bg3, borderRadius: 10, boxShadow: "0 10px 30px rgba(0,0,0,.15)", padding: 8 }}>
          <input autoFocus style={railInput} placeholder="Find one of your people" value={q} onChange={e => setQ(e.target.value)} aria-label="Find a person to preview as" />
          <div style={{ maxHeight: 260, overflowY: "auto", marginTop: 6 }}>
            {loading && <div style={{ padding: 6 }}><Spin /></div>}
            {people.map(p => (
              <button key={p.id} type="button" data-testid="preview-as-person" onClick={() => { onPick(p); setOpen(false); setQ(""); }}
                style={{ display: "block", width: "100%", textAlign: "left", background: "none", border: "none", borderTop: "1px solid " + T.hair, padding: "7px 8px", cursor: "pointer", fontFamily: "inherit", fontSize: 13, color: T.ink }}>{p.name}{p.neverGave ? <span style={{ color: T.ink3 }}> · never given</span> : null}</button>
            ))}
            {!loading && !people.length && <div style={{ ...railNote, padding: 6 }}>Nobody by that name.</div>}
          </div>
          <button type="button" onClick={() => { onPick(null); setOpen(false); }} style={{ ...railQuietBtn, marginTop: 6, width: "100%" }}>Preview as yourself</button>
        </div>
      )}
    </div>
  );
}

