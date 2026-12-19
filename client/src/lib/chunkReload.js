// lib/chunkReload.js · FRESH-1 item 2. A SHIP NEVER CRASHES AN OPEN PAGE.
//
// Jarvis, 24 Nov: "'Record a gift' crashed the Donors view ('Something went
// wrong while loading donors') and 'Add Gift' on Margaret's profile crashed
// twice with a dynamic-module fetch failure." A page left open across a deploy
// still names the old chunk files, which the new deploy no longer serves.
// FIX-56's retryImport asked once more and then drew "Steward was updated"
// for the few lazy() calls wrapped in it; every other import (a route's
// React.lazy, a modal's import() on a click) reached an error boundary.
//
// Now any chunk that fails to load reopens the page ONCE, at the same address,
// with "Steward was just updated. Reopening…" on screen. A draft the page
// already keeps (lib/drafts and the editors' own) survives a reload, as it
// does any reload. If the reopened page fails to load a chunk again within a
// minute, nothing reloads: the error shows with a Reload button, so a broken
// deploy never loops. JSX-free and dependency-free: main.jsx installs it in
// the eager entry chunk, before any lazy code is asked for.
//
// FIX-68 item 4: "the first press went Home or did nothing, the second worked." Three ways a Ship did that:
//   · A chunk nobody was waiting for (the page-view beacon, a dialog's typing guard, the form drafts) failed to
//     load and reopened the page over what she had just pressed. Those go through quietly(): the page stays.
//   · A press that left the page (Edit, New giving page) was overtaken by a reopening already on its way. A page
//     that is leaving is left to go.
//   · A press whose panel lives on the same address (a figure's rows) came back to a page with nothing open. The
//     reopened page now says so, and what to press. And a tab left open across a Ship reopens on the new build
//     as she comes back to it, before the press, when nothing is typed and no dialog is open.

const KEY = "steward_chunk_reopen", AGAIN = "steward_press_again";
let reopening = false;
let offlineAt = 0;   // the last moment the browser said it was offline
let leavingAt = 0;   // the last moment this page began to go somewhere else
let quiet = 0;       // background imports on their way
let press = null;    // her last press: { at, href, label }

// A chunk the page can do without: its failure is the caller's to ignore, never a reason to reopen.
export function quietly(load) {
  quiet++;
  return load().finally(() => { quiet--; });
}

// A failed dynamic import, in each browser's words for it.
const WORDS = /dynamically imported module|Importing a module script|Unable to preload|ChunkLoadError|Loading (CSS )?chunk|not a valid JavaScript MIME/i;
export const isChunkError = err => !!err && WORDS.test(err.name + " " + (err.message || err));

export const REOPENING_WORDS = "Steward was just updated. Reopening…";

// True when the page is reopening (now or already); false when it reopened for
// this inside the last minute, or cannot remember that it did, so the caller
// shows the error with its Reload button instead.
export function reopenAfterUpdate(err) {
  if (reopening) return true;
  // Offline, or just back from it, a chunk that will not load is the network, not a deploy: the page says so as it always did.
  if (typeof window === "undefined" || !isChunkError(err)) return false;
  if (navigator.onLine === false) offlineAt = Date.now();
  if (Date.now() - offlineAt < 60000) return false;
  try {
    if (Date.now() - (Number(sessionStorage.getItem(KEY)) || 0) < 60000) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
    // Pressed here, and still here: what it opens has no address, so the reopened page asks for the press again.
    if (press && Date.now() - press.at < 5000 && press.href === location.href) sessionStorage.setItem(AGAIN, JSON.stringify(press));
  } catch { return false; }
  reopening = true;
  // The cream notice, drawn straight onto the page: React may be mid-crash.
  try { const d = document.createElement("div"); d.setAttribute("role", "status"); d.dataset.testid = "steward-reopening"; d.textContent = REOPENING_WORDS; d.style.cssText = "position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;background:#F0EDE6;color:#0F1A12;font:600 16px system-ui"; document.body.appendChild(d); } catch { /* no document */ }
  const go = () => (Date.now() - leavingAt < 8000 ? setTimeout(go, 8000) : location.reload());   // a page already leaving goes where she asked
  setTimeout(go, 60);
  return true;
}
export const isReopening = () => reopening;

export function installChunkReload(staff = /^$/) {
  addEventListener("offline", () => { offlineAt = Date.now(); });
  addEventListener("online", () => { offlineAt = Date.now(); });
  addEventListener("beforeunload", () => { leavingAt = Date.now(); });
  addEventListener("click", e => {
    const b = e.target?.closest?.("button,a,[role=button]"), label = b ? (b.innerText || b.getAttribute("aria-label") || "").trim() : "";
    press = b ? { at: Date.now(), href: location.href, label: label.length < 31 && /[a-z]/i.test(label) && !label.includes("\n") ? label : "" } : null;
  }, true);
  // Vite's own signal for a failed preload or import, and an import() on a click nobody caught. While a
  // background import is on its way the signal may be its own: the import's caller is asked instead
  // (retryImport, an error boundary, the rejection nobody caught).
  addEventListener("vite:preloadError", e => { if (!quiet && reopenAfterUpdate(e.payload)) e.preventDefault(); });
  addEventListener("unhandledrejection", e => { if (isChunkError(e.reason) && reopenAfterUpdate(e.reason)) e.preventDefault(); });
  // A page that has run 15 s without one has recovered: the next failure is a new deploy.
  setTimeout(() => { try { if (!reopening) sessionStorage.removeItem(KEY); } catch { /* storage blocked */ } }, 15000);
  let was = null;
  try { was = JSON.parse(sessionStorage.getItem(AGAIN)); sessionStorage.removeItem(AGAIN); } catch { /* none kept */ }
  const ship = () => quietly(() => import("./shipWatch.js"));   // kept off the entry's bytes: lib/shipWatch.js
  if (was) ship().then(m => m.askForThePressAgain(was)).catch(() => {});
  setTimeout(() => ship().then(m => m.watchForShip(staff)).catch(() => {}), 5000);
}
