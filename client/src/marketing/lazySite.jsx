// HARDEN-2 item 2 · THE MARKETING SITE, LOADED WHEN IT IS NEEDED. Its pages,
// articles, guides and glossary were in main.jsx's own chunk, so every person
// opening the app on a phone downloaded the whole public website before the
// app could even ask for its own code. main.jsx now carries only the list of
// marketing paths (virtual:marketing-paths, computed from routes.js at build
// time) and this file.
//
// No flash on a marketing page: a prerendered page's HTML is already on the
// screen, and main.jsx waits for loadMarketing() before React draws over it,
// so MarketingRoute finds the module loaded and renders straight away. Only a
// click from the app to a marketing page waits on the chunk, under Suspense.
import { lazy } from "react";

let site = null, pending = null;
// PIPE-2: app.html carries the site's stylesheet switched off (scripts/prerender.mjs), so Home does not download it. A person
// who goes from the app to a public page gets it here, with the site's code, before the page draws.
function siteStyles() {
  const off = document.querySelector("link[data-site-css][disabled]");
  if (!off) return null;
  // FIX-92: a front page is drawn by its own stylesheet, in its head; this one is only for the older pages a click away
  if (off.dataset.siteCss === "later") { off.removeAttribute("media"); off.removeAttribute("disabled"); return null; }
  return new Promise(done => { off.onload = off.onerror = done; off.removeAttribute("media"); off.removeAttribute("disabled"); });
}
export function loadMarketing() {
  if (!pending) pending = Promise.all([import("./siteBundle.js"), siteStyles()]).then(([m]) => (site = m));
  return pending;
}
const byPath = path => site.ROUTES.find(r => r.path === path);
const Waiting = lazy(() => loadMarketing().then(m => ({ default: ({ path }) => <m.default route={byPath(path)} /> })));

export function MarketingRoute({ path }) {
  if (site) { const Page = site.default; return <Page route={byPath(path)} />; }
  return <Waiting path={path} />;
}
