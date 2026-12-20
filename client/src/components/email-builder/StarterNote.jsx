// email-builder/StarterNote.jsx · HUB-1 item 5. "STARTER WORDS FROM STEWARD ARE STILL IN …", WITH AN X.
//
// The note (DONOR-3 item 3) can be dismissed. Dismissing hides it for that email for that person (kept in this
// browser under their user id, so it stays hidden on reload) and it comes back only when a layer it hasn't seen
// before has starter words. The layer markers that show which parts still have starter words are not this note:
// they stay. `id` is the template's or campaign's id; without one (a new, unsaved email) there is no X.
import { useState } from "react";
import { T } from "../shared";

const me = () => { try { return (JSON.parse(localStorage.getItem("npe_user") || "null") || {}).id || "anon"; } catch { return "anon"; } };
const keyOf = id => `npe_starter_note_${me()}_${id}`;
const seenOf = id => { try { return JSON.parse(localStorage.getItem(keyOf(id)) || "[]"); } catch { return []; } };

export default function StarterNote({ id, sentence, layers, style }) {
  const [seen, setSeen] = useState(() => (id ? seenOf(id) : []));
  if (!sentence) return null;
  const fresh = !id || !seen.length || (layers || []).some(l => !seen.includes(l));
  if (!fresh) return null;
  const dismiss = () => {
    const all = [...new Set([...seen, ...(layers || [])])];
    try { localStorage.setItem(keyOf(id), JSON.stringify(all)); } catch { /* private window: hidden for this visit */ }
    setSeen(all);
  };
  return (
    <div data-testid="starter-words-banner" data-layers={(layers || []).join("|")} role="status" style={{ ...style, display: "flex", gap: 10, alignItems: "flex-start" }}>
      <span style={{ flex: 1, minWidth: 0 }}>✨ {sentence}</span>
      {id && <button type="button" data-testid="starter-words-dismiss" aria-label="Hide this note" title="Hide this note" onClick={dismiss}
        style={{ background: "none", border: "none", padding: "0 2px", margin: "-2px -4px 0 0", fontSize: 17, lineHeight: 1, color: T.ink2, cursor: "pointer", fontFamily: "inherit" }}>×</button>}
    </div>
  );
}
