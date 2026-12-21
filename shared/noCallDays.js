// shared/noCallDays.js · FIX-75 item 5. THE DAYS JONATHAN DOESN'T TAKE CALLS, ONE LIST.
//
// Fleet (20 to 21 Dec): staging /book offered Fri Jan 1, 2027 at 11:00 AM to 1:30 PM, while Dec 25 correctly showed none.
// Calendly's own calendar blocked Christmas and nothing blocked New Year's Day. /book reads this one list for every week it
// shows (server/admin/sales/calendlyTimes.js): a day on it is listed with no times, and a time on it is never booked.
//
// The list is the US federal holidays (5 U.S.C. 6103), each on the weekday it is observed (a Saturday holiday on the
// Friday before, a Sunday one on the Monday after), plus BLOCKED, the days blocked by hand. Computed per year, so it never
// runs out. Plain dates, YYYY-MM-DD, Eastern civil days. Reads nothing, writes nothing.
// Days blocked by hand, beyond the federal list: YYYY-MM-DD.
export const BLOCKED = Object.freeze([]);

const iso = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const dow = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();
// The nth weekday `w` (0 = Sunday) of a month; n = -1 is the last.
function nthWeekday(y, m, w, n) {
  if (n > 0) { const first = dow(y, m, 1); return iso(y, m, 1 + ((w - first + 7) % 7) + 7 * (n - 1)); }
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return iso(y, m, last - ((dow(y, m, last) - w + 7) % 7));
}
// A fixed-date holiday on the day it is observed.
function observed(y, m, d) {
  const w = dow(y, m, d);
  const t = Date.UTC(y, m - 1, d) + (w === 6 ? -1 : w === 0 ? 1 : 0) * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}

// The federal holidays of a year: [{ date, name }], in date order.
export function federalHolidays(y) {
  return [
    { date: observed(y, 1, 1), name: "New Year's Day" },
    { date: nthWeekday(y, 1, 1, 3), name: "Martin Luther King Jr. Day" },
    { date: nthWeekday(y, 2, 1, 3), name: "Presidents' Day" },
    { date: nthWeekday(y, 5, 1, -1), name: "Memorial Day" },
    { date: observed(y, 6, 19), name: "Juneteenth" },
    { date: observed(y, 7, 4), name: "Independence Day" },
    { date: nthWeekday(y, 9, 1, 1), name: "Labor Day" },
    { date: nthWeekday(y, 10, 1, 2), name: "Columbus Day" },
    { date: observed(y, 11, 11), name: "Veterans Day" },
    { date: nthWeekday(y, 11, 4, 4), name: "Thanksgiving" },
    { date: observed(y, 12, 25), name: "Christmas Day" },
  ];
}

// Why there are no calls on this day ("New Year's Day", "Blocked"), or null when there are. A Saturday New Year's Day is
// observed on the Friday before, in the year before, so the next year's list is read too.
export function noCallReason(date) {
  const m = /^(\d{4})-\d{2}-\d{2}$/.exec(String(date || "").slice(0, 10));
  if (!m) return null;
  const d = m[0];
  if (BLOCKED.includes(d)) return "Blocked";
  const y = Number(m[1]);
  const hit = [...federalHolidays(y), ...federalHolidays(y + 1)].find(h => h.date === d);
  return hit ? hit.name : null;
}
export const isNoCallDay = date => noCallReason(date) != null;

