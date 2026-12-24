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
// FIX-66 item 5: leaving the PAGE (a reload, Back, a rail link) keeps her typing as a draft (lib/formDraft.js), and
// says so; Cancel or the ✕ on a form lets it go. lib/formDraft.js (loaded with the first form) hears each save here.
export const askLeave = keep => import("../components/ConfirmDialog").then(m => m.askConfirm({ title: "Leave without saving?",
  body: keep ? "Your changes will be kept as a draft." : "You have changes you haven't saved. If you leave now, they are gone.", yes: keep ? "Leave" : "Leave without saving", no: "Keep editing", danger: !keep }));
const savedHooks = new Set();
export const onFormSaved = fn => savedHooks.add(fn);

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
// SAFE-5 item 4: the fields typed into, per box, so a shared dialog can judge which typing Leave would lose
// (lib/modalGuard.js, loaded with the first dialog, not here on Home's first look).
const typedFields = new WeakMap();
const GUARDED = ".modal-sheet-inner,[data-form-guard]";
const typedLive = () => { for (const b of typedIn) if (!b.isConnected) typedIn.delete(b); return typedIn.size; };
const onUnload = (e) => { if (typedLive()) { e.preventDefault(); e.returnValue = ""; } };
const unloadWatch = on => { if (typeof window === "undefined") return; window.removeEventListener("beforeunload", onUnload); if (on) window.addEventListener("beforeunload", onUnload); };
// HONEST-6 item 6 (fleet: "Browser Back on a gift form FAIL: the half filled form is discarded silently with no
// warning"). NUMBERS-11 left a known edge: ANY write that landed cleared every form's typing, a background one
// included, so a gift form typed into before an unrelated write was dropped by Back with no question. A write now
// clears only the form whose own press sent it: api.js asks writeStarted() as it sends (the form a click, a submit
// or Enter was pressed in within the last few seconds) and hands that to formSaved when the write lands.
const SAVE_GESTURE_MS = 4000;
const FILE_GESTURE_MS = 120000;   // a chosen file is opened and read in the browser before its first write is sent
let gesture = null;   // { box, at, ms }: the guarded form a person last pressed in
export function writeStarted() {
  if (!gesture || Date.now() - gesture.at > gesture.ms) return null;
  return gesture.box;
}
// She chose Leave without saving: every form's typing is let go.
export function forgetTyping() { if (typedIn.size) { typedIn.clear(); unloadWatch(false); } }
export function formSaved(box = null) {
  if (box) savedHooks.forEach(fn => fn(box));
  if (!box || !typedIn.has(box)) return;
  typedIn.delete(box);
  if (!typedIn.size) unloadWatch(false);
}
if (typeof document !== "undefined") {
  document.addEventListener("input", (e) => {
    const t = e.target;
    if (!t || !t.closest || t.type === "search" || t.closest("[data-no-guard]")) return;
    const box = t.closest(GUARDED);
    if (box && !typedIn.has(box)) { typedIn.add(box); unloadWatch(true); }
    if (box) { if (!typedFields.has(box)) typedFields.set(box, new Set()); typedFields.get(box).add(t); }
  }, true);
  // Choosing or dropping a file is the press that sends it (the read starts at once, with no click inside the
  // form when the file is dropped or set by a test), so the read that lands is that form's save.
  const pressed = (e) => {
    if (e.type === "keydown" && e.key !== "Enter") return;
    if (e.type === "change" && !(e.target && e.target.type === "file")) return;
    const t = e.target, box = t && t.closest ? t.closest(GUARDED) : null;
    // FIX-66 item 5: the yes in a question her Save raised ("Save anyway") is still that form's press.
    if (gesture && t.closest && t.closest("[data-testid^=confirm-y],[data-testid=confirm-alt]")) { gesture.at = Date.now(); return; }
    const ms = e.type === "change" || e.type === "drop" ? FILE_GESTURE_MS : SAVE_GESTURE_MS;
    gesture = box ? { box, at: Date.now(), ms } : null;
  };
  for (const k of ["click", "submit", "keydown", "change", "drop"]) document.addEventListener(k, pressed, true);
}
export const isDirty = () => holders.size > 0 || typedLive() > 0;
// SAFE-5 item 4: the fields she has typed into in THIS dialog (the shared Modal's .modal-sheet-inner), unsaved.
export const typedInto = box => (box && typedLive() > 0 && typedIn.has(box) && typedFields.get(box)) || null;

// Returns true when it's OK to navigate. Confirming clears the registry (the
// forms unmount with the navigation).
export function confirmIfDirty(message) {
  if (!isDirty()) return true;
  const ok = window.confirm(message || "You have unsaved changes, leave without saving them?");
  if (ok) { holders.clear(); forgetTyping(); }
  return ok;
}

// Runs go() now when nothing is unsaved (and answers true). Otherwise asks in
// Steward's dialog and answers false; go() runs on "Leave without saving",
// onStay() on "Keep editing". One question at a time: a second navigation
// while it is open waits on the same answer.
let asking = null;
export function leaveIfClean(go, onStay) {
  if (!isDirty()) { go(); return true; }
  if (!asking) asking = askLeave(![...holders].some(h => h.lost)).then(ok => { asking = null; if (ok === true) { holders.clear(); forgetTyping(); } return ok === true; });
  asking.then(ok => { if (ok) go(); else if (onStay) onStay(); });
  return false;
}

// Returns release(): a form that just saved calls it before it moves on, so
// its own save never asks "Leave without saving?".
// lost (REPORTS-9): what is unsaved here is not typing a draft keeps (a report's checked boxes), so the question says it goes.
export function useDirtyGuard(dirty, lost) {
  const token = useRef({ lost });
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
