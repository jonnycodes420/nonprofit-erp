// shared/numbers/dateQuery.js · FIX-101 item 5. A SEARCH BOX THAT TAKES A DATE.
//
// readDate was the top bar's (server/donors/searchTerms.js, SEARCH-2) and moved here so that Finance's Transactions reads a
// day the same way. Transactions also takes a month and a span:
//   "Mar 15", "Mar 15 2026", "3/15", "3/15/2026", "2026-03-15"   a day
//   "Mar 2026", "March 2026", "2026-03"                           a month
//   "Jan 1 to Mar 31", "Jan 2026 to Mar 2026"                     from the first to the last, both included
// A month by itself ("May") is a word: it is also part of a name or a fund. "250-300" and "3-15" are amounts.
// Pure: no clock. A day with no year is that day in whatever years the list is showing.
"use strict";

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function monthIndex(word) {
  const w = String(word || "").toLowerCase().replace(/\.$/, "");
  if (w.length < 3) return -1;
  const i = MONTHS.indexOf(w.slice(0, 3));
  if (i < 0) return -1;
  // "sept" and the full name are fine; "octopus" is not.
  const full = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"][i];
  return (full.startsWith(w) || w === "sept") ? i : -1;
}

function validDay(y, m, d) {
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return false;
  const yy = y || 2024; // a leap year, so "Feb 29" with no year is a real day
  const dt = new Date(Date.UTC(yy, m - 1, d));
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function fullYear(y) {
  if (y == null) return null;
  const n = Number(y);
  if (String(y).length === 2) return 2000 + n;
  return n >= 1900 && n <= 2100 ? n : NaN;
}

// "Oct 3" -> { month: 10, day: 3, year: null }; null when it is not a day.
function readDate(q) {
  const s = String(q || "").trim().replace(/,/g, " ").replace(/\s+/g, " ");
  let m, y, d;
  let hit = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (hit) { y = Number(hit[1]); m = Number(hit[2]); d = Number(hit[3]); }
  if (!hit && (hit = s.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/))) {
    m = Number(hit[1]); d = Number(hit[2]); y = fullYear(hit[3]);
  }
  if (!hit && (hit = s.match(/^([A-Za-z]+\.?) (\d{1,2})(?:st|nd|rd|th)?(?: (\d{4}))?$/))) {
    m = monthIndex(hit[1]) + 1; d = Number(hit[2]); y = hit[3] ? Number(hit[3]) : null;
  }
  if (!hit && (hit = s.match(/^(\d{1,2}) ([A-Za-z]+\.?)(?: (\d{4}))?$/))) {
    m = monthIndex(hit[2]) + 1; d = Number(hit[1]); y = hit[3] ? Number(hit[3]) : null;
  }
  if (!hit || Number.isNaN(y) || !validDay(y, m, d)) return null;
  const mm = String(m).padStart(2, "0"), dd = String(d).padStart(2, "0");
  return { year: y || null, month: m, day: d, monthDay: `${mm}-${dd}`, iso: y ? `${y}-${mm}-${dd}` : null,
    label: `${MONTHS[m - 1].charAt(0).toUpperCase()}${MONTHS[m - 1].slice(1)} ${d}${y ? " " + y : ""}` };
}

// "Mar 2026", "2026-03" -> { year, month }.
function readMonth(q) {
  const s = String(q || "").trim().replace(/,/g, " ").replace(/\s+/g, " ");
  let m = 0, y = NaN, hit = s.match(/^(\d{4})-(\d{2})$/);
  if (hit) { y = fullYear(hit[1]); m = Number(hit[2]); }
  else if ((hit = s.match(/^([A-Za-z]+\.?) (\d{4})$/))) { m = monthIndex(hit[1]) + 1; y = fullYear(hit[2]); }
  return hit && m >= 1 && m <= 12 && !Number.isNaN(y) ? { year: y, month: m } : null;
}

const two = n => String(n).padStart(2, "0");
// One end of a span, or the whole of what was typed: its first and last day, "MM-DD", and its year when it has one.
function readEnd(text) {
  const d = readDate(text);
  if (d) return { year: d.year, first: d.monthDay, last: d.monthDay };
  const m = readMonth(text);
  return m && { year: m.year, first: `${two(m.month)}-01`, last: `${two(m.month)}-${new Date(Date.UTC(m.year, m.month, 0)).getUTCDate()}` };
}

// What Transactions' box asks for, or null when it is not a date.
//   with a year:  { from: "2026-01-01", to: "2026-03-31", years: [2026, 2026] }
//   with none:    { from: "01-01", to: "03-31", years: null }   those days, in the years the list shows
function parseDateQuery(text) {
  const s = String(text == null ? "" : text).trim();
  let a = readEnd(s), b = a;
  if (!a) {
    const cut = s.match(/^(.+?)(?:\s+to\s+|\s*[\u2013\u2014]\s*|\s+-\s+)(.+)$/i);
    if (!cut) return null;
    a = readEnd(cut[1]); b = readEnd(cut[2]);
    if (!a || !b) return null;
    // A year said once is the year of both ends: "Jan 1 to Mar 31 2026".
    if (!a.year !== !b.year) { const year = a.year || b.year; a = { ...a, year }; b = { ...b, year }; }
  }
  if (!a.year) return { from: a.first, to: b.last, years: null };
  const day = (e, md) => `${e.year}-${md}`;
  if (day(a, a.first) > day(b, b.first)) [a, b] = [b, a];   // the earlier first, as a range of amounts reads the smaller first
  return { from: day(a, a.first), to: day(b, b.last), years: [a.year, b.year] };
}

// Is a row's own date ("2026-03-15", or a stamp that starts with it) one of them?
function onDates(date, q) {
  const iso = String(date == null ? "" : date).slice(0, 10);
  if (!q || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  if (q.years) return iso >= q.from && iso <= q.to;
  const md = iso.slice(5);
  return q.from <= q.to ? md >= q.from && md <= q.to : md >= q.from || md <= q.to;   // "Dec 15 to Jan 15" goes round the year's end
}

module.exports = { readDate, readMonth, parseDateQuery, onDates };
