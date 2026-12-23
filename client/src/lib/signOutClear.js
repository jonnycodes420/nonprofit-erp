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
const LOCAL = ["npe_token", "npe_user", "npe_org", "steward_ask_thread", "steward:hero"];   // PHOTO-1: the address of Home's photo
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
  // The offline copies the service worker kept (client/public/sw.js caches same-origin reads).
  try { if (window.caches) window.caches.keys().then(ks => ks.filter(k => /^steward-/.test(k)).forEach(k => window.caches.delete(k))).catch(() => {}); } catch { /* no caches */ }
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
