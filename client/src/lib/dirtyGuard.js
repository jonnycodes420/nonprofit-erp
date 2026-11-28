// BUILD-54 §6 — unsaved-state handling, one mechanism for every settings/
// editor surface. A form with unsaved edits registers itself via
// useDirtyGuard(dirty); navigation choke points (App tab switches, Settings
// section switches) call confirmIfDirty() before moving, and the browser's
// own beforeunload guard covers closing/refreshing the tab. Born of a real
// incident: an image was uploaded, Save was never clicked, and the product
// appeared broken.
//
// SAFE-EDIT-1 item 2 · LEAVING AN EDIT WITH CHANGES ASKS FIRST, IN STEWARD'S OWN DIALOG.
// Duet changed a profile's name and employer in Edit, pressed Back, and the
// changes were gone with no question: the profile's forms never registered
// here, and Back (a URL change inside the same tab) never asked. Now every
// edit form on the profile registers, every navigation asks through
// leaveIfClean (App's navigateTo, which Back and every rail link go through,
// and Settings' sections), and the question is the app's own confirm
// (ConfirmDialog.jsx), not the browser's window.confirm. confirmIfDirty keeps
// its old synchronous answer for a caller that cannot wait (none today).
import { useEffect, useRef } from "react";
// ConfirmDialog (and the shared Modal it pulls in) loads only when there is
// something unsaved to ask about, so Home's first look stays in its budget (perf-app).
const askLeave = () => import("../components/ConfirmDialog").then(m => m.askConfirm({ title: "Leave without saving?", body: "You have changes you haven't saved. If you leave now, they are gone.", yes: "Leave without saving", no: "Keep editing", danger: true }));

const holders = new Set();

export function markDirty(token, dirty) {
  if (dirty) holders.add(token); else holders.delete(token);
}

// NUMBERS-11 item 6 (W-1128-Volunteers-02) · TYPING IN ANY FORM COUNTS, WITH NO CODE IN THE FORM.
// A New Event with a name typed was thrown away by Back: only the forms that called useDirtyGuard
// were known here. Now a keystroke (an `input` event) inside a shared dialog (Modal's
// .modal-sheet-inner) or a panel marked data-form-guard marks that form unsaved, until it closes
// (it leaves the page), a write lands (its save; api.js calls formSaved), or she chooses
// Leave without saving. A search box (type=search, data-no-guard) is not a form.
const typedIn = new Set();
const GUARDED = ".modal-sheet-inner,[data-form-guard]";
const typedLive = () => { for (const b of typedIn) if (!b.isConnected) typedIn.delete(b); return typedIn.size; };
const onUnload = (e) => { if (typedLive()) { e.preventDefault(); e.returnValue = ""; } };
const unloadWatch = on => { if (typeof window === "undefined") return; window.removeEventListener("beforeunload", onUnload); if (on) window.addEventListener("beforeunload", onUnload); };
export function formSaved() { if (typedIn.size) { typedIn.clear(); unloadWatch(false); } }
if (typeof document !== "undefined") {
  document.addEventListener("input", (e) => {
    const t = e.target;
    if (!t || !t.closest || t.type === "search" || t.closest("[data-no-guard]")) return;
    const box = t.closest(GUARDED);
    if (box && !typedIn.has(box)) { typedIn.add(box); unloadWatch(true); }
  }, true);
}
export const isDirty = () => holders.size > 0 || typedLive() > 0;

// Returns true when it's OK to navigate. Confirming clears the registry (the
// forms unmount with the navigation).
export function confirmIfDirty(message) {
  if (!isDirty()) return true;
  const ok = window.confirm(message || "You have unsaved changes, leave without saving them?");
  if (ok) { holders.clear(); formSaved(); }
  return ok;
}

// Runs go() now when nothing is unsaved (and answers true). Otherwise asks in
// Steward's dialog and answers false; go() runs on "Leave without saving",
// onStay() on "Keep editing". One question at a time: a second navigation
// while it is open waits on the same answer.
let asking = null;
export function leaveIfClean(go, onStay) {
  if (!isDirty()) { go(); return true; }
  if (!asking) asking = askLeave().then(ok => { asking = null; if (ok === true) { holders.clear(); formSaved(); } return ok === true; });
  asking.then(ok => { if (ok) go(); else if (onStay) onStay(); });
  return false;
}

// Returns release(): a form that just saved calls it before it moves on, so
// its own save never asks "Leave without saving?".
export function useDirtyGuard(dirty) {
  const token = useRef({});
  const released = useRef(false);
  const live = !!dirty && !released.current;
  useEffect(() => {
    const t = token.current;
    markDirty(t, live);
    return () => markDirty(t, false);
  }, [live]);
  useEffect(() => {
    if (!live) return;
    const h = (e) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [live]);
  return () => { released.current = true; markDirty(token.current, false); };
}
// The form hooks (useFormDirty, useOpenFormDirty) live in lib/formDirty.js, off Home's first look.
