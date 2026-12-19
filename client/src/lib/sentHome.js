// lib/sentHome.js · FIX-68 item 4. A REDIRECT TO HOME NOBODY ASKED FOR SAYS SO, TO SENTRY.
//
// She pressed a page and Home opened. Each place that can still do that (an address with no screen, a
// screen her plan or role does not have) reports the route it came from and why, once per page load.
// The route only: an id, a name or anything in the query is never sent.
import * as Sentry from "@sentry/react";

const told = new Set();
export const routeOnly = from => String(from || "").split(/[?#]/)[0]
  .split("/").map(p => (!p || /^[a-z][a-z-]{0,30}$/.test(p) ? p : ":id")).join("/");

export function sentHome(from, why) {
  const route = routeOnly(from);
  if (told.has(route + why)) return;
  told.add(route + why);
  (window.__stewardSentHome = window.__stewardSentHome || []).push({ route, why });   // for a check to read
  try { Sentry.captureMessage(`Sent to Home from ${route}`, { level: "warning", tags: { sent_home_from: route, sent_home_why: why } }); } catch { /* reporting never breaks a page */ }
}
