// FIX-14 Part 2 — EDIT EVERYTHING, AND SAY SO.
//
// Three small pieces every logged item on a profile shares, so a meeting, a
// call, a next step and a task behave the same way:
//   · ItemMenu      Edit and Delete, in one quiet menu on the card.
//   · EditedMarker  "Edited" with who and when; tapping it shows the previous
//                   versions, read from the audit log (the only copy of an old
//                   value once an edit is saved).
//   · useUndo       Delete happens at once, then offers Undo for a minute
//                   (FIX-45), and Recent changes keeps it after that.
//                   The server moved the row aside rather than destroying it,
//                   so Undo puts back exactly what was there. (FIX-22: no
//                   browser confirm in front of a delete that can be undone.)
//   (askConfirm in ConfirmDialog.jsx is the in-app confirm, for the few
//   deletes that cannot be undone or that move money. Never window.confirm.)
// And HistoryList, the person's own audit rows on their profile.
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { apiFetch } from "../api";
import { T } from "./shared";
import { errorMessage } from "../lib/domainError";
import { rememberOffer, markUndone, announceUndone } from "../lib/recentUndo";
import { openRecentChanges } from "../lib/openRecentChanges";

const linkBtn = { background: "none", border: "none", padding: 0, font: "inherit", cursor: "pointer" };
export const UNDO_SHOWN = "steward:undo-shown";   // FIX-103: a saved gift's message (gifts/SavedGift.jsx) steps aside for a newer Undo
const UNDO_TOAST_SECONDS = 60;   // FIX-45: a minute, or until dismissed

// Delete, then Undo. Returns [toast, offer]. `offer` takes the server's
// delete response and what to do once it is back.
// FIX-45: the toast stays until it is dismissed or for a minute (ten seconds
// lost three Undos in one walk), "See all" opens Recent changes, and a second
// tap on Undo while the first is on its way does nothing. Every offer is also
// remembered for Recent changes, and after an Undo every screen listening for
// UNDONE reloads from the server instead of trusting what it drew before.
// FIX-25: the ten seconds count only while someone could be reading it. The
// clock stops while the pointer or focus is on the toast, and while the tab is
// in the background, so Undo is never gone before the person looks for it.
export function useUndo() {
  const [state, setState] = useState(null);   // { undoId, label, onRestored, left, held }
  useEffect(() => {
    if (!state) return undefined;
    if (state.left <= 0) { setState(null); return undefined; }
    const t = setTimeout(() => setState(s => (!s ? s : s.held || (typeof document !== "undefined" && document.hidden) ? { ...s } : { ...s, left: s.left - 1 })), 1000);
    return () => clearTimeout(t);
  }, [state]);
  const hold = held => setState(s => (s ? { ...s, held } : s));
  // CAL-1: the same toast undoes a CHANGE, not only a delete. A screen that
  // moved something passes { undoAction, message }: undoAction puts the old
  // values back through the item's own route (an audited write like any).
  const offer = (resp, label, onRestored) => {
    if (!resp || !(resp.undoId || typeof resp.undoAction === "function")) return;
    // A trash row (undoId) or an offer the server already lists (`listed`) is
    // in Recent changes from the server; anything else is kept for this tab.
    const entry = resp.undoId || resp.listed ? null : rememberOffer({ message: resp.message, action: resp.undoAction, label });
    window.dispatchEvent(new Event(UNDO_SHOWN));
    setState({ undoId: resp.undoId || null, action: resp.undoAction || null, message: resp.message || null, label, onRestored, entry,
      left: Math.max(Number(resp.undoSeconds) || 0, UNDO_TOAST_SECONDS), err: "", busy: false });
  };
  const undo = async () => {
    const s = state; if (!s || s.busy) return;
    setState({ ...s, busy: true });
    try {
      const r = s.action ? await s.action() : await apiFetch(`/deleted-records/${s.undoId}/restore`, { method: "POST" });
      markUndone(s.entry);
      // FIX-209: when some stayed as they are, the answer says so and stays up; otherwise the toast has done its work
      setState(cur => (cur && cur.undoId === s.undoId && cur.action === s.action ? (r && r.stayed > 0 && r.sentence ? { ...cur, busy: false, said: r.sentence, left: UNDO_TOAST_SECONDS } : null) : cur));
      announceUndone({ undoId: s.undoId || null });
      s.onRestored && s.onRestored(r);
    } catch (e) { setState(cur => (cur ? { ...cur, busy: false, err: errorMessage(e, "It could not be put back.") } : cur)); }
  };
  const dismiss = () => setState(null);
  return [<UndoToastView key="undo" state={state} onUndo={undo} onHold={hold} onDismiss={dismiss} />, offer, dismiss];
}

function UndoToastView({ state, onUndo, onHold, onDismiss }) {
  if (!state) return null;
  return (
    <div role="status" data-testid="undo-toast"
      onMouseEnter={() => onHold(true)} onMouseLeave={() => onHold(false)} onFocus={() => onHold(true)} onBlur={() => onHold(false)}
      style={{ position: "fixed", left: "50%", bottom: 24, transform: "translateX(-50%)", zIndex: 400, background: T.inkFill, color: T.onFill, borderRadius: 12, padding: "12px 18px", display: "flex", gap: 14, alignItems: "center", fontSize: 13, boxShadow: "0 8px 24px rgba(var(--t-shade,15,26,18),0.25)", maxWidth: "calc(100vw - 32px)", boxSizing: "border-box" }}>
      {/* FIX-45: on a phone the toast spans the width above the bottom bar,
          so the sentence wraps across it instead of down a narrow column. */}
      <style>{`@media (max-width: 768px) { [data-testid="undo-toast"] { width: calc(100vw - 32px); bottom: calc(84px + env(safe-area-inset-bottom, 0px)) !important; } }`}</style>
      <span style={{ flex: "1 1 auto", minWidth: 0 }}>{state.err || state.said || state.message || `Deleted the ${state.label}.`}</span>
      {!state.said && <button type="button" data-testid="undo-toast-undo" onClick={onUndo} disabled={state.busy} style={{ ...linkBtn, color: T.gold, fontWeight: 800, whiteSpace: "nowrap" }}>{state.busy ? "Putting back…" : "Undo"}</button>}
      <button type="button" data-testid="undo-toast-see-all" onClick={() => { onDismiss(); openRecentChanges(); }} style={{ ...linkBtn, color: T.onFill, textDecoration: "underline", whiteSpace: "nowrap" }}>See all</button>
      <button type="button" data-testid="undo-toast-dismiss" aria-label="Dismiss" onClick={onDismiss} style={{ ...linkBtn, color: T.onFill, fontSize: 16, lineHeight: 1, padding: "0 2px" }}>×</button>
    </div>
  );
}

// FIX-22: THE SAME TOAST, FROM ANYWHERE. A screen calls offerUndo(resp, label,
// onRestored) after its DELETE; the host mounts itself on first use, so the
// screen renders nothing for it. FIX-25: every delete uses this one host. A
// toast drawn inside the screen that deleted went with that screen whenever it
// re-rendered away, and a transformed ancestor can trap a fixed toast; one
// host on document.body has neither problem.
let undoHostOffer = null;
let undoHostDismiss = null;
let undoHostMounted = false;
const undoWaiting = [];
function UndoHost() {
  const [toast, offer, dismiss] = useUndo();
  useEffect(() => {
    undoHostOffer = offer;
    undoHostDismiss = dismiss;
    while (undoWaiting.length) offer(...undoWaiting.shift());
  });
  return toast;
}
// FIX-54: a screen that starts something else (an import) takes the last
// delete's Undo down first, so that Undo is never pressed for the wrong thing.
// The delete is still in Recent changes.
export function dismissUndo() {
  undoWaiting.length = 0;
  if (undoHostDismiss) undoHostDismiss();
}
export function offerUndo(resp, label, onRestored) {
  if (!resp || !(resp.undoId || typeof resp.undoAction === "function")) return;
  if (undoHostOffer) { undoHostOffer(resp, label, onRestored); return; }
  undoWaiting.push([resp, label, onRestored]);
  if (!undoHostMounted && typeof document !== "undefined") {
    undoHostMounted = true;
    const el = document.createElement("div");
    el.setAttribute("data-undo-host", "");
    document.body.appendChild(el);
    createRoot(el).render(<UndoHost />);
  }
}
