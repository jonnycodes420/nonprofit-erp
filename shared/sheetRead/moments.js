// shared/sheetRead/moments.js · FIX-210. A time a file gives in UTC, or in any zone it names, is the organization's day.
//
// The one rule for the day of a file's gifts and refunds. A cell with only a day keeps that day, and so does a time that names
// no zone: nothing here guesses one. normalizeDate keeps the day as written, for the older readers. The live connections'
// rule is sources/field.js toCivilDate; both end in orgToday, and tests/lib/fix210Checks.js holds them together.
import orgTime from "../numbers/orgTime.js";
import { s, hnorm } from "./cells.js";
import { OFFSET } from "./zoneWords.js";

const TIME = new RegExp(`[T ,]\\s*(\\d{1,2}):(\\d{2})(?::(\\d{2})(?:\\.\\d+)?)?\\s*([ap]\\.?m\\.?)?(?:\\s*(z|utc|gmt|${OFFSET}(?:\\s*(?:utc|gmt))?))?$`, "i");
const UTC_HEADER = /\b(utc|gmt)\b(?!\s*[+\-\u2212\u2013]\s*\d)/;
// Givebutter dates every export in UTC, whatever the header says (help.givebutter.com, article 2219206)
const ALWAYS_UTC = new Set(["givebutter"]);
// Its file holds only payments, so midnight there is a time. In any other, exactly midnight is how a system writes a plain day.
const MIDNIGHT_IS_A_TIME = new Set(["stripe"]);
// A zone in a column of its own: hours from UTC as PayPal prints them, or the place as Square prints it.
const HOURS = { utc: 0, gmt: 0, z: 0, est: -5, edt: -4, cst: -6, cdt: -5, mst: -7, mdt: -6, pst: -8, pdt: -7, akst: -9, akdt: -8, hst: -10 };
const PLACES = { "eastern time (us & canada)": "America/New_York", "central time (us & canada)": "America/Chicago", "mountain time (us & canada)": "America/Denver",
  "pacific time (us & canada)": "America/Los_Angeles", arizona: "America/Phoenix", alaska: "America/Anchorage", hawaii: "Pacific/Honolulu" };

// "12:30 AM" -> { h, m, s }, or null when it is no time of day
function clock(m) {
  const pm = (m[4] || "").toLowerCase()[0], h = pm ? (+m[1] % 12) + (pm === "p" ? 12 : 0) : +m[1], c = { h, m: +m[2], s: +(m[3] || 0) };
  return c.h > 23 || c.m > 59 || c.s > 59 ? null : c;
}
const midnight = c => !c.h && !c.m && !c.s;
const at = (day, c, minutesEast) => new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10), c.h, c.m, c.s) - minutesEast * 60000);
const minutesOf = said => { const z = said.replace(/\s*(utc|gmt)$/, ""); return /^[+-]/.test(z) ? (z[0] === "-" ? -1 : 1) * (+z.slice(1, 3) * 60 + +(z.slice(3).replace(":", "") || 0)) : 0; };

// The moment a cell names, or null when it is only a day or names no zone. `day`: the day as written (cells.js dateOf).
function momentOf({ day, raw, utc, midnightIsDay }) {
  const m = TIME.exec(s(raw)), c = m && clock(m), z = m && (m[5] || "").toLowerCase();
  if (!c || !(z || utc) || (midnightIsDay && midnight(c))) return null;
  return at(day, c, minutesOf(z));
}
// The same from three cells: a day, a time and a zone.
function momentBeside(day, time, zone, midnightIsDay) {
  const m = TIME.exec(" " + s(time)), c = m && clock(m), z = s(zone).toLowerCase();
  if (!c || !z || (midnightIsDay && midnight(c))) return null;
  if (Object.hasOwn(HOURS, z)) return at(day, c, HOURS[z] * 60);
  const place = Object.hasOwn(PLACES, z) ? PLACES[z] : /^[a-z_]+\/[a-z_/+-]+$/.test(z) && orgTime.isValidTimezone(s(zone)) ? s(zone) : null;
  return place ? orgTime.localToInstant(`${day}T${String(c.h).padStart(2, "0")}:${String(c.m).padStart(2, "0")}`, place) : null;
}

// One table's reader of days. dateCol: its gift date column. A due date, or a day something was promised, is never moved.
//   read(day, raw, col, b) -> { day, fileDay, ... }: the organization's day, and the day as written
//   count(what read said): this row is money that moved, so the import page's sentence counts it
export function dayReader({ t, cellOf, timezone, dateCol }) {
  const system = ((t.shape && t.shape.system) || "").toLowerCase(), cols = t.cols || [];
  const isUtc = c => !!c && (UTC_HEADER.test(hnorm(c.header)) || (ALWAYS_UTC.has(system) && !/\blocal\b/.test(hnorm(c.header))));
  const beside = dateCol && hnorm(dateCol.header) === "date" ? [["time"], ["timezone", "time zone"]].map(names => cols.find(c => names.includes(hnorm(c.header)))) : [];
  const [timeCol, zoneCol] = beside, three = !!(timeCol && zoneCol);
  const seen = { times: 0, moved: 0, first: null };
  return {
    seen, isUtc,
    read(day, raw, col, b) {
      const asWritten = { day, fileDay: day };
      if (!timezone || !day || !col || !(col === dateCol || col.role === "refundDate") || raw instanceof Date || typeof raw === "number") return asWritten;
      const cells = three && col === dateCol && !TIME.test(s(raw)) ? [cellOf(t, b, timeCol), cellOf(t, b, zoneCol)] : null;
      const midnightIsDay = !MIDNIGHT_IS_A_TIME.has(system);
      const moment = cells ? momentBeside(day, ...cells, midnightIsDay) : momentOf({ day, raw, utc: isUtc(col), midnightIsDay });
      return moment ? { day: orgTime.orgToday({ timezone }, moment), fileDay: day, moment, line: b.line, said: [raw, ...(cells || [])].map(s).join(" ") } : asWritten;
    },
    count(r) {
      if (!r.moment) return;
      seen.times++;
      if (r.day !== r.fileDay) { seen.moved++; seen.first = seen.first || r; }
    },
  };
}

const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const long = iso => `${MONTH[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}, ${iso.slice(0, 4)}`;
const zoneName = tz => { try { return new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longGeneric" }).formatToParts(new Date()).find(p => p.type === "timeZoneName").value; } catch { return tz; } };

// What the import page says about it, in the box "What Steward tidied or read a particular way". Null when there is nothing to say.
export function momentSentence({ days, dateCol, timezone, rows, t, cellOf }) {
  const { times, moved, first } = days.seen, utc = days.isUtc(dateCol);
  if (!times) {
    const cells = rows.map(b => s(cellOf(t, b, dateCol))).filter(Boolean);
    return UTC_HEADER.test(hnorm(dateCol.header)) && cells.length && !cells.some(x => /\d:\d{2}/.test(x))
      ? `${dateCol.header} is in UTC, and this file has only days, with no times. A gift given in the evening may be dated the next day. The file as you downloaded it has the times.` : null;
  }
  const said = `The times in ${dateCol.header} ${utc ? "are in UTC" : "name a time zone"}, so each new gift is dated by your organization's own time zone, ${zoneName(orgTime.normalizeTimezone(timezone))}.`;
  if (!moved) return said;
  const row = `row ${first.line}, "${first.said}", which is ${long(first.day)}.`;
  return moved === 1 ? `${said} 1 row falls on a different day from the one written: ${row}` : `${said} ${moved.toLocaleString("en-US")} rows fall on a different day from the one written, such as ${row}`;
}
