// client/src/components/import/SavedAnyway.jsx · FIX-237 item 5. "CHECK, THEN TRY AGAIN" BECOMES AN ANSWER.
//
// An import whose answer never came (the connection dropped, or the server stopped) may be in. Only the server knows, so the screen
// asks it about this import's own id (GET /imports/:id/standing) before a word is said. "Not imported" is said only once the import
// is on no list and nobody is still writing it, a few times in a row. The id stays the same for every press, so even a press that
// lands late is written once.
import { useEffect, useRef, useState } from "react";
import { T } from "../shared";
import { apiFetch } from "../../api";
import { useLive } from "../../lib/liveRead";
import { isNetworkFailure } from "../../lib/domainError";
import { tabHref } from "../../lib/appUrls";
import { RecordLink } from "../RecordLink";

const EVERY_MS = 2000, NOT_IN_TIMES = 3, GIVE_UP_MS = 3 * 60 * 1000, ONE_ASK_MS = 15000;

// Nobody told this screen how the import ended: no answer came, or the server failed partway. Every other error is an answer.
export const answerLost = e => isNetworkFailure(e) || Number(e && e.status) >= 500;

const standing = (importId, signal) => apiFetch(`/imports/${encodeURIComponent(importId)}/standing`, { signal, quiet: true });

// Asks until it knows. Gives back "in", "undone", "not_in" or "unknown" (no answer for three minutes).
async function howItEnded(importId, live) {
  let heard = Date.now(), notIn = 0;
  while (live()) {
    const stop = new AbortController(), t = setTimeout(() => stop.abort(), ONE_ASK_MS);
    const r = await standing(importId, stop.signal).catch(e => (e && e.status === 404 && e.in === false ? e : null));
    clearTimeout(t);
    if (r) {
      heard = Date.now();
      if (r.in) return r.undone ? "undone" : "in";
      notIn = r.running ? 0 : notIn + 1;
      if (notIn >= NOT_IN_TIMES) return "not_in";
    } else {
      notIn = 0;
      if (Date.now() - heard >= GIVE_UP_MS) return "unknown";
    }
    await new Promise(go => setTimeout(go, EVERY_MS));
  }
  return null;
}

// state is null, "asking", or how it ended. ask(id, e) is false when the server itself said why nothing was written (a plain error,
// no lost connection): the caller then shows that.
export function useSavedAnyway() {
  const [state, setState] = useState(null);
  const live = useRef(true), asked = useRef(null);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const land = how => { if (how && live.current) setState(how); };
  // The answer stays on screen, so it moves with the import: one undone in another tab stops saying it is in.
  useLive("imports.saved-anyway", ["import"], () => {
    const id = asked.current;
    if (id && state && state !== "asking") standing(id).then(r => { if (r.in && live.current && asked.current === id) setState(r.undone ? "undone" : "in"); }, () => {});
  });
  const ask = async (importId, e) => {
    asked.current = importId;
    setState("asking");
    const how = await howItEnded(importId, () => live.current);
    if (how === "not_in" && e && e.status === 500) { if (live.current) setState(null); return false; }
    land(how);
    return true;
  };
  return { state, ask, clear: () => { asked.current = null; setState(null); }, saved: importId => { asked.current = importId; land("in"); } };
}

// what: "workbook" or "notes".
export function SavedAnyway({ state, what, onDone }) {
  if (!state) return null;
  const notes = what === "notes", isIn = state === "in";
  const box = { background: T.bg, border: `1px solid ${isIn ? T.greenLine : T.gold500}`, borderRadius: 10, padding: "14px 16px", margin: "10px 0", color: T.ink };
  const line = { fontSize: 13.5, lineHeight: 1.5 }, head = { fontSize: 15, fontWeight: 700, marginBottom: 4 };
  const settings = <RecordLink to={tabHref("settings", { section: "imports" })} style={{ color: T.greenText, fontWeight: 600, textDecoration: "underline" }}>Settings, Imports</RecordLink>;
  if (state === "asking") return <div style={box} role="status" data-testid="saved-anyway-asking"><div style={line}>Steward lost the connection. Checking what was saved…</div></div>;
  if (state === "unknown") return <div style={box} role="alert" data-testid="saved-anyway-unknown"><div style={line}>Steward still can't be reached. Before you import this again, look in {settings}.</div></div>;
  if (state === "undone") return <div style={box} role="alert" data-testid="saved-anyway-undone"><div style={line}>This import was undone. Open the file again to bring it in.</div></div>;
  if (state === "not_in") return (
    <div style={box} role="alert" data-testid="saved-anyway-not-in">
      <div style={head}>Not imported</div>
      <div style={line}>The connection was lost before your {what} {notes ? "were" : "was"} saved. Nothing was written. Try again.</div>
    </div>
  );
  return (
    <div style={box} role="status" data-testid="saved-anyway">
      <div style={head}>Your {what} {notes ? "are" : "is"} in</div>
      <div style={line}>The connection was lost after everything was saved, so don't import it again. Steward is finishing the totals now. To see what came in, or undo it, open {settings}.</div>
      <button type="button" data-testid="saved-anyway-done" onClick={onDone}
        style={{ marginTop: 12, background: T.greenDk, color: T.onFill, border: "none", borderRadius: 8, padding: "9px 18px", fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>Done</button>
    </div>
  );
}
