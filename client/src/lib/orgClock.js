// lib/orgClock.js · FIX-222 · THE ORGANIZATION'S CLOCK. `zone` is the one a screen is showing, when that isn't simply the organization's now.
import { orgTimezone } from "./orgToday";
import { clockIn, clockShort, zoneWords } from "../../../shared/orgClock.js";

export const orgClock = (at, zone = orgTimezone()) => clockIn(zone, at);
// This computer's clock at a moment, or null when it reads the same as the organization's then.
export function otherClock(at, zone = orgTimezone()) {
  const d = new Date(at), here = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  return here === clockIn(zone, d) ? null : here;
}
// "Jan 5, 2031, 9:00 AM", with "Eastern Time" after it when this computer's clock reads something else then.
export const orgWhen = at => `${clockShort(orgClock(at))}${otherClock(at) ? ` ${zoneWords(orgTimezone())}` : ""}`;
// The moment a clock's text names, for the words on the screen and what has gone. The server works out the one it saves
// (orgTime.localToInstant), and this reads it the same way.
export function momentOf(local, zone = orgTimezone()) {
  const want = Date.parse(local + ":00Z"), reads = t => Date.parse(clockIn(zone, t) + ":00Z");
  const t = want - (reads(want) - want);
  return t - (reads(t) - want);
}
