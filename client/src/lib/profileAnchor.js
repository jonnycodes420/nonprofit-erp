// lib/profileAnchor.js · SIGNALS-1. THE PARTS OF A PERSON'S PAGE A LINK CAN NAME, AND WHICH TAB EACH IS ON.
// /donors/<id>#membership opens the Giving tab at the membership. A row's own anchor (gift-, pledge-, plan-, item-, shift-) is
// read beside this (useProfileFiles.jsx). PROFILE_ANCHOR is sent when a link on the page names another part of it.
export const PROFILE_ANCHOR = "steward:profile-anchor";
export const PART_TAB = { gifts: "giving", membership: "giving", emails: "emails" };
// FIX-74 item 1: the tab an address's #anchor names, when it can be told before anything is read (a part, a gift,
// a pledge, a plan, a shift), so the profile's first frame is that tab. A timeline #item- waits for its kind.
export function tabOfAnchor(hash) {
  const h = decodeURIComponent(String(hash || "").replace(/^#/, ""));
  const m = h.match(/^(gift|pledge|plan|shift)-(.+)$/);
  return m ? (m[1] === "shift" ? "activity" : "giving") : (PART_TAB[h] || null);
}
