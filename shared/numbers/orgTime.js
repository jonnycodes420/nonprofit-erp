// orgTime.js — BUILD-72 Part 4. THE ONE SEAM for civil dates.
//
// ── THE TYPE DISCIPLINE ────────────────────────────────────────────────────
// Two kinds of time exist in this product and they never touch except here.
//
//   INSTANTS     A moment on the world clock. created_at, webhook receipt
//                times, payment times, session times. `timestamptz`, always
//                UTC, never rendered without a timezone. `now()` on one of
//                these is correct and is not this module's business.
//
//   CIVIL DATES  A day on a calendar. Gift date, pledge due date, task due
//                date, campaign start/end. `YYYY-MM-DD`. NO TIMEZONE, and
//                NEVER CONVERTED — a gift given on March 15 was given on
//                March 15 in every timezone on earth, and any code that
//                shifts it is wrong.
//
// ── THE RULE ───────────────────────────────────────────────────────────────
// Never compare a civil date to `now()`, `CURRENT_DATE`, `CURRENT_TIMESTAMP`
// or a JavaScript `new Date()`. That comparison IS the bug, in all ~150 of the
// forms `scripts/build72-date-audit.js` (removed by ARCH-1; docs/architecture/scripts-removed.md) enumerates.
//
// BUILD-72 Part 0 captured it live. A task due today, on the day view, with
// nothing changing but the wall clock:
//
//     19:59:58 EDT  (23:59:58 UTC, 2026-08-29)  daysOverdue 0
//     20:00:58 EDT  (00:00:58 UTC, 2026-08-30)  daysOverdue 1
//
// The org is still on Saturday. The task is still due Saturday. Only the UTC
// calendar date moved. Four hours early, every evening, on the first screen of
// the product — during the hours the demos actually happen.
//
// ── THE SEAM ───────────────────────────────────────────────────────────────
// Everything here answers in CIVIL DATES computed in the ORGANIZATION's
// timezone. Nothing here returns an instant, so nothing downstream can
// accidentally compare one to a date.

const DEFAULT_TZ = "America/New_York";

// Format an instant as the civil date it is IN A GIVEN ZONE. Intl is the only
// correct way to do this — it knows the offset for that instant, including DST
// and half-hour zones. Manual offset arithmetic is what produced the bug.
const _fmt = new Map();
function partsIn(tz, instant) {
  let f = _fmt.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hour12: false,
    });
    _fmt.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(instant).map(x => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, hh: +p.hour % 24, mm: +p.minute };
}

// ── BUILD-94 Part 4 — A LOCAL WALL-CLOCK TIME → THE INSTANT IT NAMES ───────
// "Send it at 9:00 on Thursday" is a wall-clock time IN THE ORGANISATION's
// zone. A `datetime-local` input carries no zone at all, and storing its
// string straight into a `timestamptz` makes Postgres read it in the SERVER's
// zone — 9:00 typed in Chicago became 9:00 UTC, which is 4:00 in the morning
// for the person who typed it.
//
// There is no Intl API that converts the other way, so this does the standard
// two-pass fix: guess the instant as if the wall time were UTC, measure how
// that instant actually reads in the target zone, correct by the difference,
// then measure once more (the second pass is what makes it right across a DST
// boundary, where the first correction can land on the other side of the jump).
// Returns a Date, or null for an unparseable input.
function localToInstant(localStr, tz) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(String(localStr || "").trim());
  if (!m) return null;
  const zone = normalizeTimezone(tz);
  const want = { y: +m[1], m: +m[2], d: +m[3], hh: +m[4], mm: +m[5] };
  const asUtc = Date.UTC(want.y, want.m - 1, want.d, want.hh, want.mm);
  // The zone's offset at a given instant: local-as-if-UTC minus the instant.
  const offsetAt = (guess) => {
    const p = partsIn(zone, new Date(guess));
    return Date.UTC(p.y, p.m - 1, p.d, p.hh, p.mm) - guess;
  };
  let t = asUtc - offsetAt(asUtc);
  // Second pass is a RESIDUAL against the target, not a second correction —
  // applying offsetAt again would double the shift (five hours became ten).
  const residual = (guess) => {
    const p = partsIn(zone, new Date(guess));
    return Date.UTC(p.y, p.m - 1, p.d, p.hh, p.mm) - asUtc;
  };
  t = t - residual(t);
  return new Date(t);
}

// FIX-96: building a formatter to check a name costs about 70 microseconds, and one donor's page asked dozens of
// times about the same name. Each name is checked once and its answer kept, for CHECKED_MAX names at most.
const CHECKED_MAX = 1000;
const _checked = new Map();
function isValidTimezone(tz) {
  if (!tz || typeof tz !== "string") return false;
  const known = _checked.get(tz);
  if (known !== undefined) return known;
  let ok = true;
  try { new Intl.DateTimeFormat("en-CA", { timeZone: tz }); } catch { ok = false; }
  if (_checked.size >= CHECKED_MAX) _checked.clear();
  if (tz.length <= 64) _checked.set(tz, ok);   // a zone's name is short; anything longer is checked and forgotten
  return ok;
}
function normalizeTimezone(tz) { return isValidTimezone(tz) ? tz : DEFAULT_TZ; }

const pad = n => String(n).padStart(2, "0");
const ymd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;

// ── Civil-date arithmetic. Pure calendar math on Y/M/D — NEVER milliseconds.
// `+ 7 * 24 * 60 * 60 * 1000` is wrong by definition: a week containing a DST
// transition is 167 or 169 hours long, so millisecond arithmetic silently
// lands on the wrong day twice a year.
// SCALE-1: a fast path for the common string "YYYY-MM-DD...", read by char
// code (the same digits the regex accepts: ASCII 0-9 only), because Drift
// calls this hundreds of thousands of times for a large org. Anything else
// takes the regex, so the result is the same for every input.
const _isDigit = c => c >= 48 && c <= 57;
function parseCivil(s) {
  if (typeof s === "string" && s.length >= 10 && s.charCodeAt(4) === 45 && s.charCodeAt(7) === 45) {
    const c0 = s.charCodeAt(0), c1 = s.charCodeAt(1), c2 = s.charCodeAt(2), c3 = s.charCodeAt(3);
    const c5 = s.charCodeAt(5), c6 = s.charCodeAt(6), c8 = s.charCodeAt(8), c9 = s.charCodeAt(9);
    if (_isDigit(c0) && _isDigit(c1) && _isDigit(c2) && _isDigit(c3) && _isDigit(c5) && _isDigit(c6) && _isDigit(c8) && _isDigit(c9)) {
      return { y: (c0 - 48) * 1000 + (c1 - 48) * 100 + (c2 - 48) * 10 + (c3 - 48), m: (c5 - 48) * 10 + (c6 - 48), d: (c8 - 48) * 10 + (c9 - 48) };
    }
    return null;
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ""));
  return m ? { y: +m[1], m: +m[2], d: +m[3] } : null;
}
// Days since epoch for a civil date — a pure calendar quantity with no zone.
function civilToDays(c) { return Math.floor(Date.UTC(c.y, c.m - 1, c.d) / 86400000); }
function daysToCivil(n) {
  const dt = new Date(n * 86400000);
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}
function addDays(dateStr, n) {
  const c = parseCivil(dateStr); if (!c) return null;
  const r = daysToCivil(civilToDays(c) + n);
  return ymd(r.y, r.m, r.d);
}
// 0 = Monday … 6 = Sunday, matching the product's Monday-based week.
function dayOfWeek(dateStr) {
  const c = parseCivil(dateStr); if (!c) return null;
  return (new Date(Date.UTC(c.y, c.m - 1, c.d)).getUTCDay() + 6) % 7;
}
function compareCivil(a, b) {
  const ca = parseCivil(a), cb = parseCivil(b);
  if (!ca || !cb) return null;
  return civilToDays(ca) - civilToDays(cb);
}
function daysBetween(a, b) { const d = compareCivil(b, a); return d == null ? null : d; }

// ── THE PUBLIC SEAM ────────────────────────────────────────────────────────

// today(org) — the civil date it currently IS for that organization.
function orgToday(org, atInstant = new Date()) {
  const tz = normalizeTimezone(org && (org.timezone || org.tz));
  const p = partsIn(tz, atInstant);
  return ymd(p.y, p.m, p.d);
}

// The org's current local wall-clock hour/minute, for the few surfaces gated on
// a time of day (the morning-reminder window).
function orgClock(org, atInstant = new Date()) {
  const tz = normalizeTimezone(org && (org.timezone || org.tz));
  const p = partsIn(tz, atInstant);
  return { hour: p.hh, minute: p.mm, date: ymd(p.y, p.m, p.d) };
}

// isOverdue(dueDate, org) — a comparison of TWO CIVIL DATES and nothing else.
// This is the function whose absence produced the Part 0 capture.
function orgIsOverdue(dueDate, org, atInstant = new Date()) {
  const c = compareCivil(dueDate, orgToday(org, atInstant));
  return c == null ? false : c < 0;
}
function orgDaysOverdue(dueDate, org, atInstant = new Date()) {
  const n = daysBetween(dueDate, orgToday(org, atInstant));
  return n == null || n <= 0 ? 0 : n;
}

// range(org, period[, offset]) — inclusive civil-date {start, end} for a named
// period, in the organization's timezone. offset 0 = current, -1 = previous.
const PERIODS = ["today", "week", "month", "quarter", "year", "fiscal_year"];
// BUILD-86 Part B — the fiscal year's first month, from the org's own
// vocabulary. Deliberately parsed here rather than imported from
// shared/vocabulary.js: orgTime.js is CommonJS, loaded synchronously by every
// caller, and a dynamic import for one integer would make the whole date seam
// async. The DEFAULT is the number that was hardcoded, so the no-op path is
// byte-identical; a malformed value degrades to it rather than throwing.
const FISCAL_START_MONTH_DEFAULT = 7;
function orgFiscalStartMonth(org) {
  // NUMBERS-2: orgTz() carries the month itself; the vocabulary is the source.
  if (org && org.vocabulary_json == null && Number.isInteger(org.fiscal_year_start_month)
      && org.fiscal_year_start_month >= 1 && org.fiscal_year_start_month <= 12) return org.fiscal_year_start_month;
  let v = org && org.vocabulary_json;
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { v = null; } }
  const n = v && typeof v === "object" ? parseInt(v.fiscal_year_start_month, 10) : NaN;
  return Number.isFinite(n) && n >= 1 && n <= 12 ? n : FISCAL_START_MONTH_DEFAULT;
}

function orgPeriodBounds(org, period, offset = 0, atInstant = new Date()) {
  const today = orgToday(org, atInstant);
  const c = parseCivil(today);

  switch (period) {
    case "today": {
      const d = addDays(today, offset);
      return { start: d, end: d, key: `day:${d}` };
    }
    case "week": {
      // Monday-based. Calendar arithmetic, never + 7*24*60*60*1000.
      const monday = addDays(today, -dayOfWeek(today) + offset * 7);
      return { start: monday, end: addDays(monday, 6), key: `wk:${monday}` };
    }
    case "month": {
      const mIdx = c.y * 12 + (c.m - 1) + offset;
      const y = Math.floor(mIdx / 12), m = (mIdx % 12) + 1;
      const start = ymd(y, m, 1);
      const endIdx = mIdx + 1;
      const ey = Math.floor(endIdx / 12), em = (endIdx % 12) + 1;
      return { start, end: addDays(ymd(ey, em, 1), -1), key: `mo:${y}-${pad(m)}` };
    }
    case "quarter": {
      const qIdx = Math.floor((c.m - 1) / 3) + offset + c.y * 4;
      const y = Math.floor(qIdx / 4), q = qIdx % 4;
      const start = ymd(y, q * 3 + 1, 1);
      const nIdx = qIdx + 1, ny = Math.floor(nIdx / 4), nq = nIdx % 4;
      return { start, end: addDays(ymd(ny, nq * 3 + 1, 1), -1), key: `q:${y}-Q${q + 1}` };
    }
    case "year": {
      const y = c.y + offset;
      return { start: ymd(y, 1, 1), end: ymd(y, 12, 31), key: `cy:${y}` };
    }
    case "fiscal_year": {
      // FY labelled by its START year. BUILD-86 Part B — the start month is
      // the ORG's, read off the row every caller already passes here; this is
      // the ONE place the boundary is decided, so there is no second source of
      // truth for "this year". DEFAULT 7 (July), which is what was hardcoded
      // before, so no existing org's figure moves by a cent.
      const startMonth = orgFiscalStartMonth(org);          // 1..12
      const zero = startMonth - 1;                          // 0-indexed
      const fyStart = (c.m - 1 < zero ? c.y - 1 : c.y) + offset;
      return {
        start: ymd(fyStart, zero + 1, 1),
        end: addDays(ymd(fyStart + 1, zero + 1, 1), -1),
        key: `fy:${fyStart}`,
      };
    }
    default:
      throw new Error(`orgPeriodBounds: unknown period "${period}" (known: ${PERIODS.join(", ")})`);
  }
}

// The current fiscal-year START date, the single most-repeated boundary in the
// codebase (31 hand-rolled copies before this build).
function orgFiscalYearStart(org, atInstant = new Date()) {
  return orgPeriodBounds(org, "fiscal_year", 0, atInstant).start;
}
// Display-format a CIVIL DATE without ever constructing an instant from it.
// `new Date("2026-03-15").toLocaleDateString()` parses as UTC midnight and
// re-renders in the process timezone — correct only when the process runs in
// UTC, and off by one day west of it. A civil date is formatted from its own
// Y/M/D, never round-tripped through a clock. (BUILD-75 A.1 — receipts print
// their issue and gift dates through this.)
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"];
function formatCivil(dateStr) {
  const c = parseCivil(dateStr);
  return c ? `${MONTHS_LONG[c.m - 1]} ${c.d}, ${String(c.y).padStart(4, "0")}` : "";
}

// HARDEN-1 · A STORED DATE IS ITS OWN DAY. A gift's date is text ("2026-01-01");
// a DATE column comes back from pg as a Date at LOCAL midnight. `new Date(text)`
// is UTC midnight, so a local getter or formatter reads Dec 31 anywhere west of
// UTC, and toISOString() on pg's Date reads the day before anywhere east of it.
// civilOf reads either as its own "YYYY-MM-DD" (or null); civilLocale formats it
// the way toLocaleDateString(locale, opts) would, pinned so no zone moves it.
function civilOf(v) {
  if (v == null || v === "") return null;
  if (v instanceof Date) return isNaN(v.getTime()) ? null : ymd(v.getFullYear(), v.getMonth() + 1, v.getDate());
  const c = parseCivil(String(v));
  return c ? ymd(c.y, c.m, c.d) : null;
}
function civilLocale(v, opts = {}, locale = "en-US") {
  const c = parseCivil(civilOf(v) || "");
  return c ? new Date(Date.UTC(c.y, c.m - 1, c.d)).toLocaleDateString(locale, { ...opts, timeZone: "UTC" }) : "";
}

// The year a report labels "current", for both bases. BUILD-86 Part B — reads
// the ORG's start month, like orgPeriodBounds. It used the hardcoded constant,
// so an org with a January fiscal year would have got the right period bounds
// and the WRONG YEAR LABEL on the same report: two sources of truth for one
// fact, which tests/vocabulary.test.js §5 now forbids by construction.
function orgReportYear(org, yearMode, atInstant = new Date()) {
  const c = parseCivil(orgToday(org, atInstant));
  if (yearMode === "fiscal") return c.m < orgFiscalStartMonth(org) ? c.y : c.y + 1;
  return c.y;
}

// FIX-3 E — "THE SAME POINT LAST YEAR", the one definition. Given a window
// [from, to] and today, the stretch a year earlier that compares like for like:
//   · a window still running (to is after today) is cut at today, and last
//     year's stretch runs from the same first day, a year back, for the same
//     number of days — the Board's rule, which it has always used;
//   · a finished window compares with the same dates a year earlier;
//   · the earlier stretch never reaches into the window itself;
//   · a window that has not begun has nothing to compare (null).
// The Board's "Same point last year" and the giving summary's comparison both
// read their window from here (routes/crm.js samePointLastYearSource).
function shiftYearBack(dateStr) {
  const c = parseCivil(dateStr);
  if (!c) return null;
  const dim = new Date(Date.UTC(c.y - 1, c.m, 0)).getUTCDate();
  return ymd(c.y - 1, c.m, Math.min(c.d, dim));
}
function samePointLastYear(from, to, today) {
  if (!parseCivil(from) || !parseCivil(to) || !parseCivil(today)) return null;
  const running = compareCivil(to, today) > 0;
  const end = running ? today : to;
  if (compareCivil(end, from) < 0) return null;
  const prevFrom = shiftYearBack(from);
  let prevTo = running ? addDays(prevFrom, daysBetween(from, end)) : shiftYearBack(end);
  const dayBefore = addDays(from, -1);
  if (compareCivil(prevTo, dayBefore) > 0) prevTo = dayBefore;
  return { from: prevFrom, to: prevTo, through: end };
}

// FIX-60 — EQUAL SPANS ACROSS YEARS. A row of whole years (newest first, each
// { from, to }) compared side by side: when the newest is still running, every
// year is cut to the same stretch, each one a year before the next through
// samePointLastYear (THE one window, so a Report's "same days last year" is
// the Board's to the day), and four months are never set against twelve. That
// window counts days, so across a Feb 29 a column ends a day off the newest
// one's date; the caller names it (routes/crm.js yearSpans). A finished newest
// year keeps every year whole. `cut` says which happened.
function equalYearSpans(years, today) {
  const list = (years || []).map(y => ({ from: y.from, to: y.to }));
  if (!list.length || !parseCivil(today)) return { years: list, cut: false };
  const newest = list[0];
  const running = compareCivil(newest.to, today) > 0 && compareCivil(newest.from, today) <= 0;
  if (!running) return { years: list, cut: false };
  const out = [{ from: newest.from, to: today }];
  for (let i = 1; i < list.length; i++) {
    const sp = samePointLastYear(list[i - 1].from, list[i - 1].to, out[i - 1].to);
    out.push(sp ? { from: sp.from, to: sp.to } : list[i]);
  }
  return { years: out, cut: true };
}

// ARCH-1 · AN INSTANT IN A WINDOW OF THE ORG'S DAYS, IN SQL. The one way a
// timestamptz (started_at, created_at, sent_at) is tested against civil
// bounds ("this month" from orgPeriodBounds, a report's from/to). Comparing it
// to `?::date`, or to date_trunc('month', NOW()), cuts the day at the
// DATABASE's midnight (UTC on prod and CI), so a gift started at 8 PM in New
// York on the 31st counted in the next month. Here each bound is the org's
// midnight as an instant: `(day)::timestamp AT TIME ZONE tz`, which Postgres
// works out with the zone's own offset on that day (DST included), and which
// still lets an index on the column answer.
//   col      the timestamptz column, e.g. "s.started_at"
//   tzSql    SQL that yields the org's zone name: orgTzSql("s.org_id"), or "?"
//   fromSql  SQL for the first civil day, inclusive ("?" for a parameter), or null
//   toSql    SQL for the last civil day, inclusive, or null
function orgTzSql(orgIdSql) {
  return `COALESCE((SELECT NULLIF(otz.timezone, '') FROM orgs otz WHERE otz.id = ${orgIdSql}), '${DEFAULT_TZ}')`;
}
function orgDayWindowSql(col, tzSql, fromSql, toSql) {
  const parts = [];
  if (fromSql) parts.push(`${col} >= ((${fromSql})::date::timestamp AT TIME ZONE ${tzSql})`);
  if (toSql) parts.push(`${col} < (((${toSql})::date + 1)::timestamp AT TIME ZONE ${tzSql})`);
  return parts.length ? `(${parts.join(" AND ")})` : "TRUE";
}
// CLOCK-1 · THE ORG'S TODAY, AND THE ORG'S DAY OF AN INSTANT, IN SQL. The two
// companions of orgDayWindowSql for the windows that compare a civil date (a
// gift's `date`, a grant's `report_due`) to "today": CURRENT_DATE is the
// DATABASE's day (UTC on prod), a day ahead of New York from 8 PM, and it is a
// keyword, so a test run's clock cannot move it either. NOW() moves with both.
function orgTodaySql(tzSql) {
  return `((NOW() AT TIME ZONE ${tzSql})::date)`;
}
// `ts::date` is the instant's day in the database's zone; this is the org's.
function orgDateOfSql(col, tzSql) {
  return `((${col}) AT TIME ZONE ${tzSql})::date`;
}

// FIX-89 item 3 · A day somebody picked ("resume on Feb 1") is that day on the org's calendar, from its first minute.
// new Date("2027-02-01") is midnight in London, which is still Jan 31 in New York.
function chosenDayInstant(value, org) {
  const s = String(value == null ? "" : value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return civilOf(s) ? localToInstant(`${s}T00:00`, org && org.timezone) : null;
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

// FIX-89 item 3 · A MOMENT'S DAY AS TEXT, "YYYY-MM-DD", ON THE ORG'S CALENDAR. TO_CHAR(moment, …) and LEFT(moment::text, 10)
// are the database session's day (UTC): a monthly gift started at 7:05 PM Eastern said Jan 23 on its confirmation and
// Jan 24 on the donor's page. `orgIdSql` is the row's own org id column.
function orgDayTextSql(col, orgIdSql) {
  return `TO_CHAR(${orgDateOfSql(col, orgTzSql(orgIdSql))}, 'YYYY-MM-DD')`;
}

// HONEST-15 item 5 · "TODAY", "YESTERDAY", "N DAYS AGO", ONE WAY. A day counted as milliseconds over 86,400,000 is the
// server's clock, or UTC's: a gift at 11:52 PM Eastern read "yesterday" a few minutes later. An instant is first put on
// the org's calendar; a civil date already is a day. Then calendar days are counted to the org's today.
// The client's half is client/src/lib/orgToday.js daysAgo.
const INSTANT = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:/;
function orgDayOf(value, org) {
  if (value == null || value === "") return null;
  if (value instanceof Date) return isNaN(value.getTime()) ? null : orgToday(org, value);
  const s = String(value);
  if (INSTANT.test(s)) { const d = new Date(s); return isNaN(d.getTime()) ? null : orgToday(org, d); }
  return civilOf(s.slice(0, 10));
}
function daysAgo(value, org, atInstant = new Date()) {
  const day = orgDayOf(value, org);
  return day ? daysBetween(day, orgToday(org, atInstant)) : null;
}
const { agoWords } = require("./ago");   // FIX-72 item 1: the words, written once

module.exports = {
  orgDayTextSql, chosenDayInstant, orgDayOf, daysAgo, agoWords,
  samePointLastYear, equalYearSpans,
  DEFAULT_TZ, PERIODS,
  isValidTimezone, normalizeTimezone,
  orgToday, orgClock, orgIsOverdue, orgDaysOverdue,
  orgPeriodBounds, orgFiscalYearStart, orgReportYear, formatCivil, orgFiscalStartMonth,
  addDays, dayOfWeek, compareCivil, daysBetween, parseCivil, localToInstant,
  civilOf, civilLocale,
  orgTzSql, orgDayWindowSql, orgTodaySql, orgDateOfSql,
};
