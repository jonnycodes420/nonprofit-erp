// lib/profileAnchor.js · SIGNALS-1. THE PARTS OF A PERSON'S PAGE A LINK CAN NAME, AND WHICH TAB EACH IS ON.
// /donors/<id>#membership opens the Giving tab at the membership. A row's own anchor (gift-, pledge-, plan-, item-, shift-) is
// read beside this (useProfileFiles.jsx). PROFILE_ANCHOR is sent when a link on the page names another part of it.
export const PROFILE_ANCHOR = "steward:profile-anchor";
export const PART_TAB = { gifts: "giving", membership: "giving", emails: "emails" };
