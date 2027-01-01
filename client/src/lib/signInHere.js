// lib/signInHere.js · FIX-288. THE ONE WAY A PAGE SIGNS SOMEBODY IN TO THIS BROWSER.
//
// The sign-in page, an invitation, a finished signup and joining the network all sign in here: what somebody else left in the browser goes first (lib/signOutClear.js), then the sign-in is kept, then
// this tab is theirs and the other tabs hear it (lib/orgBinding.js). The organization is kept before the person, so a tab
// that hears the person change reads the right organization.
import { setPageOrg } from "./orgBinding";
import { clearForNewPerson, markSignedIn } from "./signOutClear";

export function signInHere({ token, user, org }) {
  let last = null;
  try { last = JSON.parse(localStorage.getItem("npe_user") || "null"); } catch { /* unreadable: nobody */ }
  clearForNewPerson(last, user);
  markSignedIn();   // SAFE-8
  localStorage.setItem("npe_token", token);
  localStorage.setItem("npe_org", JSON.stringify(org));
  localStorage.setItem("npe_user", JSON.stringify(user));
  setPageOrg(org, { announce: true, user });
}
