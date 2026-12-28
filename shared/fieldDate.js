// shared/fieldDate.js · FIX-116. A REMINDER THAT STARTS FROM A DATE SHE KEEPS
// HERSELF ("Pledge visit", "Wedding anniversary"), AND EVERY WORD SAID ABOUT IT.
//
// THE RULE, ONCE. A person starts on any day from (their date minus the days
// before) up to and including the date, and never after it. "Once" is the date
// exactly as typed; "every year" is the next time its month and day come round
// (February 29 on the 28th in other years), and never before the first date
// itself. The event key holds it to one start: the whole date for "once", the
// year OF THE DATE for "every year", so a January 3 date that starts on
// December 27 belongs to the new year.
//
// The sweep, a start by hand, the live preview, the card under it, the dialog
// that turns it on, the lists behind them and the import's own summary all read
// this file, so no two of them can name different people or a different day.
// Pure: no database, no browser. All days are the organization's own civil days.
import { nextYearlyOn } from "./taskShape.js";

export const FIELD_DATE = "field_date";
export const FIELD_DATE_LEAD_MAX = 60;   // the birthday trigger's own limit
export const HOW_OFTEN = [
  { key: "once", label: "Once, for that date" },
  { key: "year", label: "Every year" },
];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const dayNum = iso => Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000);
const dayStr = n => new Date(n * 86400000).toISOString().slice(0, 10);
export const addDays = (iso, n) => dayStr(dayNum(iso) + n);
export const daysBetween = (from, to) => dayNum(to) - dayNum(from);

// A value is a date only when it is a real YYYY-MM-DD day. Old files left words
// ("spring", "TBD") in these fields, and "2026-02-30" is not a day either.
export function realDay(v) {
  const s = typeof v === "string" ? v.trim() : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || s < "1000") return null;
  const n = Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  return Number.isFinite(n) && new Date(n).toISOString().slice(0, 10) === s ? s : null;
}

// The journey's settings, read the same way everywhere.
export function fieldDateSettings(tf) {
  const f = tf || {};
  const n = Number(f.daysBefore);
  return {
    fieldId: typeof f.fieldId === "string" ? f.fieldId : "",
    daysBefore: Number.isInteger(n) && n > 0 && n <= FIELD_DATE_LEAD_MAX ? n : 0,
    every: f.every === "year" ? "year" : "once",
  };
}
// What a journey may be saved with. Adds to `errors`, returns the kept settings.
export function cleanFieldDate(raw, errors) {
  const f = raw || {}, out = {};
  if (typeof f.fieldId === "string" && f.fieldId.trim()) out.fieldId = f.fieldId.trim().slice(0, 80);
  else errors.push({ field: "triggerFilters.fieldId", message: "Pick the date it starts from." });
  const n = f.daysBefore === undefined || f.daysBefore === null || f.daysBefore === "" ? 0 : Number(f.daysBefore);
  if (Number.isInteger(n) && n >= 0 && n <= FIELD_DATE_LEAD_MAX) { if (n) out.daysBefore = n; }
  else errors.push({ field: "triggerFilters.daysBefore", message: `Start it from 0 to ${FIELD_DATE_LEAD_MAX} days before the date.` });
  if (f.every !== undefined && f.every !== null && f.every !== "" && !["once", "year"].includes(f.every)) {
    errors.push({ field: "triggerFilters.every", message: "Pick once or every year." });
  }
  out.every = f.every === "year" ? "year" : "once";
  return out;
}

// THE WINDOW. null when the value isn't a date. `state`: ahead (starts later),
// due (starts today), passed (never starts for this date).
export function dateWindow(value, tf, today) {
  const v = realDay(value), t = String(today || "").slice(0, 10);
  if (!v || !realDay(t)) return null;
  const s = fieldDateSettings(tf);
  const day = s.every === "year" && t > v ? nextYearlyOn(+v.slice(5, 7), +v.slice(8, 10), t) : v;
  const start = addDays(day, -s.daysBefore);
  return { value: v, day, start, state: t > day ? "passed" : t >= start ? "due" : "ahead", eventKey: eventKeyFor(s, day) };
}
export function eventKeyFor(tf, day) {
  const s = fieldDateSettings(tf);
  return `${FIELD_DATE}:${s.fieldId}:${s.every === "year" ? day.slice(0, 4) : day}`;
}
// THE DAY EACH STEP IS DUE. Steps count from the window's first day, so they
// keep their distance to the date however late somebody starts. One whose day
// has already gone by is due on the day they start.
export function stepDay(start, offsetDays, from) {
  const d = addDays(start, Number(offsetDays) || 0);
  return d < from ? from : d;
}

// ── THE WORDS ─────────────────────────────────────────────────────────────
// A field's name in the middle of a sentence: "Pledge visit" is "pledge
// visit", "Wedding Anniversary" is "wedding anniversary", "NTEE review" and
// "Met in Paris" keep their capitals.
export function inWords(label) {
  const words = String(label || "").trim().split(/\s+/).filter(Boolean);
  const titled = w => /^[A-Z][a-z'’-]*$/.test(w);
  const all = words.length > 1 && words.every(titled);
  return words.map((w, i) => (titled(w) && (i === 0 || all) ? w.toLowerCase() : w)).join(" ") || "date";
}
const aOrAn = w => (/^[aeiou]/i.test(w) ? "an " : "a ") + w;
export const oneOf = label => aOrAn(inWords(label));
const NOUNS = ["visit", "anniversary", "meeting", "call", "tour", "lunch", "dinner", "birthday", "renewal", "appointment", "interview", "review", "deadline", "date", "event", "ceremony"];
export function shortNoun(label) {
  const last = inWords(label).split(" ").pop().toLowerCase();
  return NOUNS.includes(last) ? last : "date";
}
const n0 = n => Number(n || 0).toLocaleString("en-US");
const people = n => `${n0(n)} ${n === 1 ? "person" : "people"}`;
const days = n => `${n} ${n === 1 ? "day" : "days"}`;
const possessive = name => `${name}'s`;
// "Jan 5", and the year too once it is far enough off to be unclear.
export function shortDay(iso, today) {
  const d = realDay(iso); if (!d) return "";
  const s = `${MONTHS[+d.slice(5, 7) - 1].slice(0, 3)} ${+d.slice(8, 10)}`;
  return today && realDay(today) && Math.abs(daysBetween(today, d)) < 330 ? s : `${s}, ${d.slice(0, 4)}`;
}
export function longDay(iso) { const d = realDay(iso); return d ? `${MONTHS[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}` : ""; }

// "7 days before each person's pledge visit" / "on the day of each person's pledge visit"
const when = (label, tf) => {
  const s = fieldDateSettings(tf);
  return s.daysBefore ? `${days(s.daysBefore)} before each person's ${inWords(label)}` : `on the day of each person's ${inWords(label)}`;
};
// The sentence under the three settings.
export function fieldDateSentence(label, tf) {
  if (!label) return "Starts from a date you keep about each person. Pick which one.";
  return fieldDateSettings(tf).every === "year"
    ? `Starts ${when(label, tf)}, every year. February 29 counts as February 28 in other years.`
    : `Starts ${when(label, tf)}. If the date changes, the reminder moves with it.`;
}
// The dialog's first sentence.
export const dialogSentence = (label, tf) => {
  const s = fieldDateSettings(tf), w = inWords(label);
  const at = s.daysBefore ? `${days(s.daysBefore)} before their ${w}` : `on the day of their ${w}`;
  return `It starts for each person ${at}${s.every === "year" ? ", every year" : ""}. Each step is a task for the person who looks after them.`;
};
// Beside the preview: "Pledge visit January 5 · starts Dec 29, 2026, 7 days before"
export function basisSentence(label, tf, w) {
  const s = fieldDateSettings(tf);
  return `${label} ${longDay(w.day)} · starts ${shortDay(w.start)}${s.daysBefore ? `, ${days(s.daysBefore)} before` : ", on the day"}`;
}
// One person's line on the card.
export function startLine(label, tf, w, today) {
  if (w.state !== "due") return `Starts ${shortDay(w.start, today)}`;
  const left = daysBetween(today, w.day), noun = shortNoun(label);
  if (left <= 0) return `Starts today. The ${noun} is today.`;
  return left < fieldDateSettings(tf).daysBefore ? `Starts today. The ${noun} is less than ${days(fieldDateSettings(tf).daysBefore)} away.` : "Starts today.";
}
export const comingTitle = (label, n) => (n ? `${people(n)} ${n === 1 ? "has" : "have"} ${oneOf(label)} coming up` : `Nobody has ${oneOf(label)} yet.`);
export const nobodyLine = (n = 0) => (n
  ? "Nobody has one coming up. It starts for someone once their date is typed in or comes in from a file."
  : "You can turn this on now. It starts for someone once their date is typed in or comes in from a file.");
// "1 person starts today, and 5 more by Feb 11"
export function dialogCount(todayN, laterN, lastStart, today) {
  const by = lastStart ? ` by ${shortDay(lastStart, today)}` : "";
  if (!todayN) return laterN ? `Nobody starts today, and ${people(laterN)} ${laterN === 1 ? "starts" : "start"}${by}` : "";
  const head = `${people(todayN)} ${todayN === 1 ? "starts" : "start"} today`;
  return laterN ? `${head}, and ${n0(laterN)} more${by}` : head;
}
// WHO DOESN'T START, AND WHY. One line per reason, in one order, each with its
// people behind it. `rows` is that reason's list.
export const LEFT_OUT = ["passed", "unreadable", "do_not_contact", "deceased", "do_not_solicit", "blocked", "started"];
export function leftOutLine(kind, n) {
  const one = n === 1;
  switch (kind) {
    case "passed": return one ? "1 date has already passed, so nothing starts for it." : `${n0(n)} dates have already passed, so nothing starts for them.`;
    case "unreadable": return one ? "1 date can't be read, so nothing starts for it." : `${n0(n)} dates can't be read, so nothing starts for them.`;
    case "do_not_contact": return `Nothing starts for ${people(n)} who ${one ? "is" : "are"} marked do not contact.`;
    case "deceased": return `Nothing starts for ${people(n)} who ${one ? "has" : "have"} died.`;
    case "do_not_solicit": return `Nothing starts for ${people(n)} marked do not solicit, because this journey asks for money.`;
    case "blocked": return `${people(n)} ${one ? "is" : "are"} in this journey already, or in one that comes first, so nothing new starts today.`;
    case "started": return `It has already started for ${people(n)}.`;
    default: return "";
  }
}
export function leftOutNote(kind, rows = []) {
  if (kind === "do_not_contact") return "They stay on this list, so you can see why.";
  if (kind !== "unreadable") return "";
  const said = [...new Set(rows.map(r => String(r.value || "").trim().slice(0, 40)).filter(Boolean))].slice(0, 3).map(s => `"${s}"`);
  const list = said.length < 2 ? said[0] : said.slice(0, -1).join(", ") + " and " + said[said.length - 1];
  return said.length ? `${rows.length === 1 ? "It" : "They"} came from an old file as ${list}.` : "";
}
export function passedInDialog(label, rows, today) {
  if (!rows.length) return "";
  if (rows.length === 1) return `${possessive(rows[0].name)} ${shortNoun(label)} was ${shortDay(rows[0].day, today)}, so nothing starts for them.`;
  return leftOutLine("passed", rows.length);
}
// ── WHEN THE DATE CHANGES ─────────────────────────────────────────────────
// `next`: null (cleared, or no longer a date) or the new window. `restart`:
// will a new reminder really start for them. `done`: the last step already
// done, { word, dueDate }. `open`: the day of the step that was waiting.
export function changedLine({ name, label, next, restart, done, open, journeyOn = true, today }) {
  const w = inWords(label);
  const head = next ? `${possessive(name)} ${w} moved to ${shortDay(next.day, today)}.` : `${name} has no ${w} now.`;
  const kept = done ? `The ${shortDay(done.dueDate, today)} ${done.word} stays on record.` : "";
  if (!next) {
    return `${head} ${kept ? `${kept} ` : ""}${open ? "Their reminder was taken off the list. " : ""}Nothing else changed.`;
  }
  const gone = open ? `The ${shortDay(open, today)} reminder was taken off the list.` : "";
  const what = kept && !open ? "A new reminder" : "A new one";
  const then = !journeyOn ? "" : next.state === "passed" ? "That day has passed, so nothing new starts."
    : restart ? `${what} starts ${next.state === "due" ? "today" : shortDay(next.start, today)}.` : "";
  return [head, kept, gone, then].filter(Boolean).join(" ");
}
export const stepWord = step => (/\bcall\b/i.test(`${step && step.step_type || ""} ${step && step.label || ""}`) ? "call" : "step");

// ── ARCHIVING THE FIELD ───────────────────────────────────────────────────
export const archivedWhy = label => `Off. Its date, ${label}, is archived. Restore it, or pick another date.`;
export const archivedRefusal = label => `Its date, ${label}, is archived. Restore it, or pick another date.`;
const quoted = names => names.map(n => `"${n}"`).reduce((s, n, i, a) => (i === 0 ? n : i === a.length - 1 ? `${s} and ${n}` : `${s}, ${n}`), "");
export function archiveQuestion(label, journeys, dates) {
  const on = journeys.filter(j => j.on), many = journeys.length > 1;
  const kept = !dates ? "Nobody has a date in it yet." : dates === 1 ? "The 1 date is kept, and comes back if you restore it."
    : `The ${n0(dates)} dates are kept, and come back if you restore it.`;
  const them = many ? "they" : "it";
  return {
    title: `Archive "${label}"?`,
    sentence: `${quoted(journeys.map(j => j.name))} ${many ? "start" : "starts"} from this date. `
      + (on.length ? `${on.length < journeys.length ? "What is on" : many ? "They" : "It"} will be turned off, and ${on.length < journeys.length ? "none of them" : them} ${on.length < journeys.length ? "will" : "won't"} start for anyone. `
        : `${many ? "They are" : "It is"} already off, and can't be turned on while the date is archived. `) + kept,
    confirm: !on.length ? "Archive it" : on.length > 1 ? "Archive it and turn off the reminders" : "Archive it and turn off the reminder",
    keep: "Keep it",
  };
}
// ── NOTHING SENDS ─────────────────────────────────────────────────────────
export const NO_AUTO = "A reminder that starts from your own date can't send by itself. Steward writes it, and you send it.";
// The import's own summary: how many of the people it wrote start today.
export function importLine({ label, daysBefore, n }) {
  const one = n === 1;
  return `${people(n)} ${one ? "has" : "have"} ${oneOf(label)} ${daysBefore ? `in the next ${days(daysBefore)}` : "today"}, so their ${one ? "reminder starts" : "reminders start"} today.`;
}
// A by-hand start that can't happen (shared/journeyStartRule.js, journeyShape.js).
export const byHandReason = w => (!w ? "no_field_date" : w.state === "passed" ? "field_date_passed" : null);

export default { FIELD_DATE, dateWindow, realDay, fieldDateSettings, stepDay };
