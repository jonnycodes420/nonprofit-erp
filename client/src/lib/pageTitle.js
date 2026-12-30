// pageTitle.js · FIX-298. THE BROWSER TAB SAYS WHERE SHE IS: "Donors · Steward", a profile "Margaret Chen · Steward".
//
// It is the first thing a screen reader says on a page, and how ten open tabs are told apart. The screen's word is the
// menu's own (lib/tabRegistry.js TABS), given once, by App.jsx. A record open over the screen names the tab until it
// closes. On staging lib/stagingStrip.js puts its mark back in front of whatever is written here.
import { useEffect } from "react";
import { readyToAnnounce } from "./announce";

let screen = "", record = "";
const write = () => { document.title = [record || screen, "Steward"].filter(Boolean).join(" \u00b7 "); };

// In the signed-in app, once: names each screen, and leaves the title as it was found.
export function ScreenName({ name }) {
  useEffect(() => { screen = name || ""; write(); }, [name]);
  useEffect(() => { readyToAnnounce(); return () => { screen = ""; write(); }; }, []);
  return null;
}

export function useRecordName(name) {
  useEffect(() => { record = name || ""; write(); return () => { record = ""; write(); }; }, [name]);
}
