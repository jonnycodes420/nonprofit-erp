// lib/openTarget.js · DONOR-1, COMMS-4. WHERE A PAGE'S "EDIT" GOES, as the server states it: a path, or an
// app tab with its options. Moved out of Your pages whole, so Everything you've made opens the same editors.
import { editPageHref } from "./appUrls";
import { askEventPage } from "./openEventPage";

// FIX-68: the editor's Back with no `back` went Home; it comes back to this screen.
const withBack = href => (/^\/portal-editor\?/.test(href) && !/[?&]back=/.test(href) ? editPageHref(href.split("?")[1]) : href);
// Where a stated `open` goes: an app tab with its options, or a path. An
// /app/<tab>?… path opens in the app without a reload.
export function openTarget(o, onNavigate) {
  if (!o) return;
  if (typeof o === "string") {
    const m = o.match(/^\/app\/([a-z]+)(?:\?(.*))?$/);
    if (m && m[1] === "events" && m[2]) { const qs = new URLSearchParams(m[2]), id = qs.get("event"); if (id && qs.get("edit") === "page") askEventPage(id); onNavigate("events", id ? { eventId: id } : {}); return; }
    if (m && !m[2]) { onNavigate(m[1], {}); return; }
    window.location.href = withBack(o); return;
  }
  if (o.href) { window.location.href = withBack(o.href); return; }
  if (o.tab) onNavigate(o.tab, o.opts || {});
}
