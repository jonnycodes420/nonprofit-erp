// lib/safeNext.js · main-fix. Its own file because main.jsx reads it at the sign-in, and a
// shared module the entry imports lands whole in the entry chunk (page-budget's 32 KB):
// importing it from appUrls.js put appUrls and the tab registry there too.
// A same-origin path only: the sign-in page's ?next= can never send anyone
// to another site.
export function safeNext(next) {
  if (typeof next !== "string" || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return null;
  if (/^\/(login|signup|welcome)\b/.test(next)) return null;
  // Rebuilt from a parsed URL on this origin, so only a path ever leaves.
  try {
    const u = new URL(next, window.location.origin);
    if (u.origin !== window.location.origin) return null;
    return u.pathname + u.search + u.hash;
  } catch { return null; }
}
