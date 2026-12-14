// lib/busyPage.js · POOL-2 item 4. A BLANK PAGE NEVER STANDS FOR "BUSY".
//
// When a read gives up waiting for a database connection, the server answers
// 503 "Steward is busy" (server/shared/requestLimits.js) and api.js asks once
// more (lib/busyRetry.js). If the second answer is busy too, or the read never
// reached Steward at all, each screen used to catch the error its own way, and
// most drew what they draw for no rows: "Donors empty state while 99 donors
// exist" (the fleet, 14 Dec). Now api.js says so here, and the app's page frame
// (components/BusyNotice.jsx) puts "Steward is busy" and Try again where the
// page was, so an empty list is never read as no data.
export const BUSY_EVENT = "steward:busy";
export const SAID = {
  busy: "Steward is busy",
  unreachable: "Steward couldn't be reached",
};

// kind: "busy" (a second busy answer) or "unreachable" (the read never reached Steward).
export function noteBusy(path, kind = "busy") {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new CustomEvent(BUSY_EVENT, { detail: { path: String(path || ""), kind, at: Date.now() } })); } catch { /* no window events: nothing to tell */ }
}
