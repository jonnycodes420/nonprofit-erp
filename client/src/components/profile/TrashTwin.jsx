// components/profile/TrashTwin.jsx · FIX-93. A PERSON MADE BY AN ONLINE GIFT, WHOSE EMAIL IS ON SOMEBODY IN THE TRASH.
//
// Their page and Home both ask: "Someone with this email is in Trash. Bring them back and merge?" (the server's words,
// server/donors/trashTwin.js). Yes opens the same Merge screen More → Merge with… opens; she sees both and presses Merge
// herself. FIX-137: nothing changes before that. The merge brings them back (server/dataHealth/mergeFromTrash.js), so Cancel
// leaves them in the Trash, Undo puts them back there, and either way the question is still asked. No is "not the same person", kept like Data health's.
import { useRef, useState } from "react";
import { useLiveRead } from "../../lib/liveRead";
import { apiFetch } from "../../api";
import { T } from "../shared";
import { errorMessage } from "../../lib/domainError";
import { MergeWithModal } from "./MergeWith";

const quiet = { background: "none", border: "none", padding: "8px 4px", font: "inherit", fontSize: 12.5, fontWeight: 700, color: T.ink, textDecoration: "underline", textUnderlineOffset: 3, cursor: "pointer" };

// On the person's own page. The answer rides on GET /people/:id, the read the profile already makes.
export function ProfileTrashTwin({ donor, isAdmin, isReadOnly, onChanged, onMerging }) {
  const { data } = useLiveRead("profile.trash-twin", ["person"], () => apiFetch(`/people/${encodeURIComponent(donor.id)}`), [donor.id]);
  const [held, setHeld] = useState(null);   // see onHold below
  const at = held && held.for === donor.id ? held.twin : data && data.id === donor.id ? data.inTrash : null;
  return at ? <TrashTwin key={donor.id} twin={at} person={donor} isAdmin={isAdmin} isReadOnly={isReadOnly} onHold={on => { setHeld(on ? { for: donor.id, twin: at } : null); onMerging && onMerging(on); }} onChanged={onChanged} /> : null;
}

// `onHold`: the merge settles the question on the server while the Merge screen, with its Undo, is still up, so whoever draws
// this line keeps it until she closes that screen.
export function TrashTwin({ twin, person, isAdmin, isReadOnly, lead = null, onHold, onChanged }) {
  const kept = useRef(null), changed = useRef(false);   // who was kept, if a merge stands; whether she merged at all
  const [busy, setBusy] = useState(""), [msg, setMsg] = useState(""), [merging, setMerging] = useState(null), [over, setOver] = useState(false);
  const act = async (what, f) => { setBusy(what); setMsg(""); try { await f(); } catch (e) { setMsg(errorMessage(e, "That did not go through. Nothing changed.")); } setBusy(""); };
  const compare = () => { setMsg(""); onHold && onHold(true); setMerging({ id: twin.trashedId }); };
  const closed = () => {
    setMerging(null); onHold && onHold(false);
    if (kept.current) setOver(true);   // merged, and not undone
    if (changed.current) { changed.current = false; onChanged && onChanged(kept.current); }
  };
  const leave = () => act("leave", async () => {
    await apiFetch("/data-health/pairs/dismiss", { method: "POST", body: JSON.stringify({ a: person.id, b: twin.trashedId }) });
    setOver(true); onChanged && onChanged(null);
  });
  if (over) return null;
  return (
    <div data-testid="trash-twin" data-person={person.id} role="status" style={{ display: "flex", gap: "8px 12px", alignItems: "center", flexWrap: "wrap", background: T.white, border: "1px solid " + T.gold500, borderRadius: 10, padding: "10px 14px", margin: "12px 0 0", fontSize: 13, color: T.ink, lineHeight: 1.5 }}>
      <span style={{ flex: "1 1 280px", minWidth: 0 }}>{lead}{twin.sentence}{!isAdmin && !isReadOnly ? " An admin can do this." : ""}</span>
      {isAdmin && !isReadOnly && <>
        <button type="button" data-testid="trash-twin-back" disabled={!!busy} title={busy ? "Saving your last answer first." : undefined} onClick={compare}
          style={{ background: T.greenDk, color: T.onFill, border: "none", borderRadius: 8, padding: "8px 14px", fontSize: 12.5, fontWeight: 700, cursor: busy ? "wait" : "pointer", fontFamily: "inherit" }}>
          Bring them back and merge</button>
        <button type="button" data-testid="trash-twin-leave" disabled={!!busy} onClick={leave} title="They are different people, or you don't want the old record." style={quiet}>{busy === "leave" ? "Saving…" : "Leave them in Trash"}</button>
      </>}
      {msg && <span role="alert" style={{ flex: "1 1 100%" }}>{msg}</span>}
      {merging && <MergeWithModal donor={person} other={merging} onMerged={id => { kept.current = id; changed.current = true; }} onClose={closed} />}
    </div>);
}
