// client/src/lib/signOutClear.js · SAFE-8 item 5. SIGN-OUT LEAVES NOTHING BEHIND.
//
// Fleet (13 to 14 Dec): "Sign out from the Fenwick profile, press Back once, and the full cached profile renders with
// lifetime giving, soft credit, and next step intact, no sign-in ... The Atlas conversation also persists across
// sign-out." Sign-out took the token and went to /login, but kept the Ask rail's conversation (localStorage) and the
// mic's asks (sessionStorage), and the browser could hand the signed-in page back whole on Back (its back/forward
// cache keeps the live page, with everything it had drawn, and the app shell was only `no-cache`).
// Now both doors out (main.jsx logout, api.js handleAuthFailure) call clearSignedIn, and every page listens for a
// restore: a page put back by Back after this tab signed out goes to the sign-in page at once. The app shell is
// `no-store` (vercel.json), and so is every API answer (middleware/noStore.js).

const SIGNED_OUT = "steward_signed_out";   // this tab signed out; cleared at the next sign-in
// What a signed-in person leaves in the browser that names their donors or their questions.
const LOCAL = ["npe_token", "npe_user", "npe_org", "steward_ask_thread", "steward:hero", "npe_support_return"];   // PHOTO-1: the address of Home's photo; FIX-288: a sign-in put aside
const SESSION = ["steward_mic_asks"];

// `keepDrafts`: an idle sign-out keeps what was being typed for the same person (lib/idleDraft.js, SECURE-2 item 7).
export function clearSignedIn({ keepDrafts = false, forgetReads } = {}) {
  try { for (const k of LOCAL) localStorage.removeItem(k); } catch { /* private mode */ }
  // FIX-66 item 5: a form's local draft names donors too (lib/formDraft.js); an idle sign-out keeps it, as above.
  try { if (!keepDrafts) for (const k of Object.keys(localStorage)) if (k.startsWith("steward:draft:")) localStorage.removeItem(k); } catch { /* private mode */ }
  try {
    for (const k of SESSION) sessionStorage.removeItem(k);
    if (!keepDrafts) sessionStorage.removeItem("steward_idle_drafts");
    sessionStorage.setItem(SIGNED_OUT, "1");
  } catch { /* private mode */ }
  if (typeof forgetReads === "function") forgetReads();
  try { window.__stewardSignedOut = true; } catch { /* no window */ }
  forgetOffline();
}
// The offline copies the service worker kept (client/public/sw.js caches same-origin reads).
function forgetOffline() {
  try { if (window.caches) window.caches.keys().then(ks => ks.filter(k => /^steward-/.test(k)).forEach(k => window.caches.delete(k))).catch(() => {}); } catch { /* no caches */ }
}

// FIX-288: at a sign-in, before the new one is kept (lib/signInHere.js). What somebody else left goes, as if they had signed
// out: `last` is whoever was signed in here. After an idle sign-out nobody is, and their typing is still here, so a draft
// also says whose it is: in its key (lib/formDraft.js, lib/eventNotesKeep.js) or inside (lib/idleDraft.js). One that
// doesn't is from before this and could be anybody's, so it goes. The new person's own drafts stay.
export function clearForNewPerson(last, next) {
  const me = String((next && next.id) || ""), another = !!(last && last.id && String(last.id) !== me);
  const ownerOf = k => { const p = k.split(":"); return p[2] === "event-notes" ? p[4] : p[3]; };
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith("steward:draft:") && (another || ownerOf(k) !== me)) localStorage.removeItem(k);
    if (another) for (const k of LOCAL) if (!/^npe_(token|user|org)$/.test(k)) localStorage.removeItem(k);   // those three are written over: taking them out would sign out the other tabs
  } catch { /* private mode */ }
  try { if (another) for (const k of [...SESSION, "steward_idle_drafts"]) sessionStorage.removeItem(k); } catch { /* private mode */ }
  if (another) forgetOffline();
}

// At sign-in: this tab is signed in again.
export function markSignedIn() {
  try { sessionStorage.removeItem(SIGNED_OUT); } catch { /* private mode */ }
  try { window.__stewardSignedOut = false; } catch { /* no window */ }
}

// A page the browser restores on Back (pageshow with `persisted`) after this tab signed out goes to sign-in.
let installed = false;
export function installBackAfterSignOut() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("pageshow", e => {
    if (!e.persisted) return;
    let out = !!window.__stewardSignedOut;
    try { out = out || sessionStorage.getItem(SIGNED_OUT) === "1"; } catch { /* private mode */ }
    if (out && !localStorage.getItem("npe_token") && !window.location.pathname.startsWith("/login")) {
      document.documentElement.style.visibility = "hidden";   // nothing of the old page shows while it goes
      window.location.replace("/login");
    }
  });
}
