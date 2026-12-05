// client/src/lib/signedOutTab.js · SAFE-3 item 4. SIGNING OUT SIGNS OUT EVERY TAB.
//
// Fleet (3 to 4 Dec): "signing out in one tab leaves the other tab showing the full signed-in
// dashboard; navigating there shows '0 donors' with a 'The list didn't load' banner." The session
// lives in localStorage, which every tab shares, so signing out in one tab takes the token from all
// of them; the other tab kept its page and sent its next reads with no token, and each 401 painted
// an empty list.
//
// Two doors, one answer (api.js handleAuthFailure: the login page, this tab's address kept as `next`):
//   · the storage event: another tab took the token away, so this signed-in tab goes now;
//   · a 401 on a request this signed-in tab sent with no token (api.js apiFetchNow).
// "Signed in" is this tab's page org (lib/orgBinding.js), set only when the app rendered for a
// session, so a public page (a giving page, /status) is never sent to the login page.
import { pageOrgId } from "./orgBinding";

export const SIGNED_OUT_ELSEWHERE = "signed_out_elsewhere";
export const tabWasSignedIn = () => !!pageOrgId();

let installed = false;
export function installSignedOutTab(onSignedOut) {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("storage", e => {
    // A removed token (newValue null), or the whole store cleared (key null) with no token left.
    const gone = (e.key === "npe_token" && !e.newValue) || (e.key === null && !window.localStorage.getItem("npe_token"));
    if (!gone || !tabWasSignedIn()) return;
    onSignedOut(SIGNED_OUT_ELSEWHERE);
  });
}
