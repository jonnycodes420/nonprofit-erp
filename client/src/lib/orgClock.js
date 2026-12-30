// lib/orgClock.js · FIX-222 · THE ORGANIZATION'S CLOCK. `zone` is the one a screen is showing, when that isn't simply the organization's now.
import { apiFetch } from "../api";
import { orgTimezone, setOrgTimezone } from "./orgToday";
import { displayDateLong } from "../../../shared/displayDate.js";
import { clockIn, clockShort, clockTime, knowsZone, zoneWords } from "../../../shared/orgClock.js";

// The clock this screen can show. A browser too old to know the organization's zone shows Eastern, says so, and sends that zone,
// so what is read is still what is saved.
export const orgZone = () => (knowsZone(orgTimezone()) ? orgTimezone() : "America/New_York");
// Asked of the server, past every cache: an admin may have changed the zone since this tab opened, here or on another computer.
export const readZone = () => apiFetch("/org", { signal: AbortSignal.timeout(10000) }).then(o => { setOrgTimezone(o.timezone); });

export const orgClock = (at, zone = orgZone()) => clockIn(zone, at);
// This computer's clock at a moment, or null when it reads the same as the organization's then.
export function otherClock(at, zone = orgZone()) {
  const d = new Date(at), here = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  return here === clockIn(zone, d) ? null : here;
}
// "That's 6:00 AM where you are.", with the day when it isn't the one she picked.
export const whereYouAre = (here, local) => `That's ${clockTime(here)}${here.slice(0, 10) === local.slice(0, 10) ? "" : ` on ${displayDateLong(here).replace(/, \d{4}$/, "")}`} where you are.`;
// "Jan 5, 2031, 9:00 AM", with "Eastern Time" after it when this computer's clock, or the organization's, reads something else.
export const orgWhen = at => { const zone = orgZone(); return `${clockShort(orgClock(at, zone))}${otherClock(at, zone) || zone !== orgTimezone() ? ` ${zoneWords(zone)}` : ""}`; };
// The moment a clock's text names, for the words on the screen and what has gone. The server works out the one it saves
// (orgTime.localToInstant), and this reads it the same way.
export function momentOf(local, zone = orgZone()) {
  const want = Date.parse(local + ":00Z"), reads = t => Date.parse(clockIn(zone, t) + ":00Z");
  const t = want - (reads(want) - want);
  return t - (reads(t) - want);
}
