// lib/openEventPage.js · FIX-68. "Edit page" on an event's row opens the event AND its page editor.
//
// The event's page is edited over the event's own screen (EventPageEditor.jsx). A button
// elsewhere names the event here, then goes to it; the card opens the editor once. An
// address with &edit=page does the same on a fresh load, and is tidied so Back and a
// reload don't open it again.
let want = null;
export const askEventPage = id => { want = id; };
export function takeEventPage(id) {
  if (want && want === id) { want = null; return true; }
  try {
    const u = new URL(window.location.href);
    if (u.searchParams.get("edit") !== "page" || u.searchParams.get("event") !== id) return false;
    u.searchParams.delete("edit");
    window.history.replaceState(window.history.state, "", u.pathname + u.search + u.hash);
    return true;
  } catch { return false; }
}
