// server/shared/clockAsked.js · FIX-222. A TIME A PERSON PICKED ON A SCREEN, TURNED INTO A MOMENT ONCE, HERE.
//
// Text is a clock's text ("2031-01-05T09:00"): the zone the screen was showing when it says one it knows, else the
// organization's. A moment (a Z or an offset) is honoured as sent: it is what a screen sends for a time nobody touched.
// Answers { at }, or { refuse } for a time that can't be kept, and then the caller saves nothing. `at` is null when no
// time was asked for. Campaign emails and meetings both read their times through it.
const orgTime = require("../../shared/numbers/orgTime");

async function clockAsked(asked, zone, orgZone) {
  const raw = asked ? String(asked).trim() : "";
  if (!raw) return { at: null };
  const no = (error, sentence) => ({ refuse: { error, sentence } }), unread = () => no("time_unreadable", "Steward couldn't read that time. Pick it again.");
  if (/[Zz]$|[+-]\d{2}:?\d{2}$/.test(raw)) { const at = new Date(raw); return isNaN(at) ? unread() : { at }; }
  const tz = orgTime.isValidTimezone(zone) ? zone : await orgZone();      // ORG_TZ_SEAM_OK
  const at = orgTime.localToInstant(raw, tz), local = raw.slice(0, 16).replace(" ", "T");
  const day = new Date(local + "Z");
  if (!at || isNaN(day) || !/^[1-9]/.test(local) || day.toISOString().slice(0, 16) !== local) return unread();   // February 31, or a year half typed
  // Turned back into text it isn't what was asked for: the hour the clocks skip in spring.
  const { clockIn, noSuchTime } = await import("../../shared/orgClock.js");
  return clockIn(tz, at) === local ? { at } : no("no_such_time", noSuchTime(local));
}

module.exports = { clockAsked };
