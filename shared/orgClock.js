// shared/orgClock.js · FIX-222. THE ORGANIZATION'S CLOCK, IN WORDS AND IN A TIME BOX. One copy, read by the screens and by the server's refusals.
// Its own file, not displayDate.js, because every page loads that one and only Communications needs this.
import { displayDate, displayDateLong } from "./displayDate.js";

// A MOMENT ON THE ORGANIZATION'S CLOCK, as a time box holds it: "2031-01-05T09:00". Never the browser's.
const CLOCKS = new Map();
export function clockIn(tz, instant) {
  const at = instant instanceof Date ? instant : new Date(instant);
  if (instant == null || instant === "" || isNaN(at.getTime())) return "";
  if (!CLOCKS.has(tz)) CLOCKS.set(tz, new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }));
  const p = Object.fromEntries(CLOCKS.get(tz).formatToParts(at).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
// "9:00 AM", "January 5, 2031 at 9:00 AM" and "Jan 5, 2031, 9:00 AM", read off a clock's own text.
export const clockTime = local => { const [h, m] = String(local).slice(11, 16).split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
export const clockLong = local => `${displayDateLong(local)} at ${clockTime(local)}`;
export const clockShort = local => `${displayDate(local)}, ${clockTime(local)}`;
// "December 30 at 9:00 AM", "today at 5:00 PM", and the year only when it isn't this one. `now` is the same clock's text.
// "9:00" and "AM" stay on one line.
export function clockSoon(local, now) {
  const at = clockTime(local).replace(" ", "\u00a0");
  if (local.slice(0, 10) === now.slice(0, 10)) return `today at ${at}`;
  return `${local.slice(0, 4) === now.slice(0, 4) ? displayDateLong(local).replace(/, \d{4}$/, "") : displayDateLong(local)} at ${at}`;
}
export const knowsZone = tz => { try { clockIn(tz, 0); return true; } catch { return false; } };
// "Eastern Time": the zone as a person says it, the same all year. A browser too old to know it says the zone's own name.
export function zoneWords(tz) {
  try { return new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longGeneric" }).formatToParts(new Date()).find(p => p.type === "timeZoneName").value; } catch { return tz; }
}
// The hour the clocks skip in spring. The server refuses it and the editor says so first, in the same words.
export const noSuchTime = local => `There is no ${clockTime(local)} on ${displayDateLong(local)}, because the clocks change that night. Pick another time.`;
