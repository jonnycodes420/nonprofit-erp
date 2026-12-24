// client/src/components/PreviewAsMenu.jsx · the menu under "Preview as" (PreviewAs.jsx): find one of her people, or herself.
// Its own file, so an editor downloads the search, and asks for people, when the menu is opened (page-budget, FIX-89).
import { useState } from "react";
import { apiFetch } from "../api";
import { usePeoplePicker } from "../lib/people";
import { useLatestSearch, personStillMatches } from "../lib/latestSearch";   // POLISH-9: the never-given half, kept off the shell's people.js
import { T, Spin } from "./shared";
import { railInput, railQuietBtn, railNote } from "./StewardEditor";

export default function PreviewAsMenu({ onPick }) {
  const [q, setQ] = useState("");
  const [givers, loading1] = usePeoplePicker(q, { match: "name", limit: 8, emptyToo: true });
  // POLISH-9: people who never gave, on their own (the no-gift version of the email), never crowded out by givers
  const term = q.trim();
  const [never, loading2] = useLatestSearch(term, `${term}|never`, t => apiFetch(`/donors/pick?${new URLSearchParams({ q: t, match: "name", limit: "5", gave: "0" })}`).then(r => (Array.isArray(r) ? r : [])),
    { narrow: personStillMatches });
  const loading = loading1 || loading2;
  const people = [...givers, ...never.filter(n => !givers.some(g => g.id === n.id)).map(n => ({ ...n, neverGave: true }))];
  return (
    <div data-testid="preview-as-menu" style={{ position: "absolute", top: "calc(100% + 6px)", left: 0, zIndex: 30, width: 280, background: T.white, border: "1px solid " + T.bg3, borderRadius: 10, boxShadow: "0 10px 30px rgba(0,0,0,.15)", padding: 8 }}>
      <input autoFocus style={railInput} placeholder="Find one of your people" value={q} onChange={e => setQ(e.target.value)} aria-label="Find a person to preview as" />
      <div style={{ maxHeight: 260, overflowY: "auto", marginTop: 6 }}>
        {loading && <div style={{ padding: 6 }}><Spin /></div>}
        {people.map(p => (
          <button key={p.id} type="button" data-testid="preview-as-person" onClick={() => { onPick(p); }}
            style={{ display: "block", width: "100%", textAlign: "left", background: "none", border: "none", borderTop: "1px solid " + T.hair, padding: "7px 8px", cursor: "pointer", fontFamily: "inherit", fontSize: 13, color: T.ink }}>{p.name}{p.neverGave ? <span style={{ color: T.ink3 }}> · never given</span> : null}</button>
        ))}
        {!loading && !people.length && <div style={{ ...railNote, padding: 6 }}>Nobody by that name.</div>}
      </div>
      <button type="button" onClick={() => { onPick(null); }} style={{ ...railQuietBtn, marginTop: 6, width: "100%" }}>Preview as yourself</button>
    </div>
  );
}
