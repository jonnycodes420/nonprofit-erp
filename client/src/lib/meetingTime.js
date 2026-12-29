// lib/meetingTime.js · FIX-222 part 2. A MEETING'S TIME BOXES ARE THE ORGANIZATION'S CLOCK, on every computer, as the Calendar is.
// The Calendar's Add meeting, Book a visit and Move it all use this. The boxes say whose clock it is when this computer's reads
// something else, and the server makes the moment from the day, the time and the zone the form was showing.
import { useCallback, useEffect, useRef, useState } from "react";
import { orgTimezone } from "./orgToday";
import { orgClock, orgZone, otherClock, momentOf, readZone, whereYouAre } from "./orgClock";
import { clockTime, zoneWords } from "../../../shared/orgClock.js";

const UNREAD = "Steward couldn't check your organization's time zone, so nothing was saved. Try again.";
const refuse = sentence => { throw Object.assign(new Error(sentence), { sentence }); };

// The zone the form shows, asked of the server as the form opens: an admin may have changed it since this tab did.
// `sure()` is called by Save. It waits for that answer, asks again if it never came, and stops with a sentence rather than
// save a time she read on another clock. Later, while she writes, the form keeps the zone it shows.
export function useMeetingZone(on = true) {
  const [zone, setZone] = useState(orgZone);
  const asked = useRef(null), shown = useRef(zone); shown.current = zone;
  const ask = useCallback(() => {
    const p = readZone().then(() => { const z = orgZone(); setZone(z); return z; });
    p.catch(() => { if (asked.current === p) asked.current = null; });
    return (asked.current = p);
  }, []);
  useEffect(() => { if (on) ask().catch(() => {}); }, [on, ask]);
  const sure = async () => {
    const was = shown.current;
    const now = await (asked.current || ask()).catch(() => refuse(UNREAD));
    if (now !== was) refuse(`Your organization's time zone is now ${zoneWords(now)}. Check the time, then save.`);
    return now;
  };
  return { zone, sure };
}

// The line under the boxes, only when this computer reads another time then. A time the clocks skip is the server's to refuse.
export function meetingNote(local, zone, at = momentOf(local, zone)) {
  if (!Number.isFinite(at) || orgClock(at, zone) !== local) return "";
  const here = otherClock(at, zone);
  return here ? `${clockTime(local)} ${zoneWords(zone)}${zone === orgTimezone() ? ", your organization's time zone" : ""}. ${whereYouAre(here, local)}` : "";
}
