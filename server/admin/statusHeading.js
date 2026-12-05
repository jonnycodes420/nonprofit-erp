// HONEST-6 item 1 · THE STATUS PAGE'S HEADING SAYS WHAT WAS CHECKED.
//
// Fleet: "/status heading 'Everything is working' over bars that are mostly 'No checks stored'." The
// heading was worked out in the browser from each service's latest check alone, and a service with
// nothing to measure counted as working. Now the server words it from the same stored checks the bars
// draw: "Everything is working" only when every service was checked and found working now and every
// day of the 90 was checked; otherwise "Working now", with the stretch nobody checked named
// ("no checks were stored Sep 3 to Nov 10") and the services with nothing to measure said as such.
// Each service also carries its own longest unchecked stretch, for its card. Pure: the caller passes
// the window's last day (UTC, as the bars are cut).
"use strict";

const WINDOW_DAYS = 90;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayAdd = (day, n) => new Date(Date.parse(day + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const words = (day, lastDay) => {
  const [y, m, d] = day.split("-").map(Number);
  return `${MON[m - 1]} ${d}${String(y) !== lastDay.slice(0, 4) ? `, ${y}` : ""}`;
};

// The window's days, oldest first, ending on lastDay.
function windowDays(lastDay, n = WINDOW_DAYS) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) out.push(dayAdd(lastDay, -i));
  return out;
}

// Runs of days (inclusive) on which checked(day) is false, longest first, then latest first.
function gapsOf(days, checked) {
  const runs = [];
  let start = null;
  days.forEach((day, i) => {
    if (!checked(day)) { if (start == null) start = i; }
    else if (start != null) { runs.push([start, i - 1]); start = null; }
  });
  if (start != null) runs.push([start, days.length - 1]);
  return runs.map(([a, b]) => ({ from: days[a], to: days[b], days: b - a + 1 }))
    .sort((x, y) => y.days - x.days || (x.to < y.to ? 1 : -1));
}

const listWords = xs => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const stretchWords = (g, lastDay) => (g.from === g.to ? words(g.from, lastDay) : `${words(g.from, lastDay)} to ${words(g.to, lastDay)}`);

// One service's sentence about its unchecked days, or null when every day of the window was checked.
function serviceGapSentence(service, lastDay) {
  const by = new Set((service.days || []).filter(d => d.measured > 0).map(d => d.day));
  const gaps = gapsOf(windowDays(lastDay), d => by.has(d));
  if (!gaps.length) return null;
  const missing = gaps.reduce((a, g) => a + g.days, 0);
  const more = gaps.length > 1 ? ` (${missing} of the last ${WINDOW_DAYS} days in all)` : "";
  return `No checks were stored ${stretchWords(gaps[0], lastDay)}${more}, so those days are left out of the percentage.`;
}

// SAFE-3 item 1 · SILENT FOR N DAYS. Fleet: "/status headlines 'Everything is working' while gift sync
// has measured nothing." A check family with nothing measured (a stored check that found something to
// measure, state other than 'unknown') in over 24 hours is "silent", whatever its latest check says, and
// the heading names it. N counts from its last measured check, or from its first stored check when it
// has never measured anything. `now` is passed in (ms).
const SILENT_MS = 24 * 60 * 60 * 1000;
function silentOf(service, now) {
  const last = service.lastMeasuredAt ? new Date(service.lastMeasuredAt).getTime() : NaN;
  const first = service.firstCheckedAt ? new Date(service.firstCheckedAt).getTime() : NaN;
  const from = Number.isFinite(last) ? last : first;
  if (!Number.isFinite(from) || now - from <= SILENT_MS) return null;
  const days = Math.max(1, Math.floor((now - from) / 864e5));
  // HONEST-7 item 5: the day it went quiet, so a page read twelve hours apart shows why N is the same number.
  const since = MON[new Date(from).getUTCMonth()] + " " + new Date(from).getUTCDate();
  return { days, since, words: `Silent for ${days} ${days === 1 ? "day" : "days"}`, measuredEver: Number.isFinite(last) };
}
// Marks each silent service in place (state "silent", `silent`), and answers how many were.
function markSilent(services, now) {
  let n = 0;
  for (const s of services || []) {
    const q = silentOf(s, now);
    if (!q) continue;
    s.silent = q; s.state = "silent"; n++;
  }
  return n;
}

// { h, note, allClear } for the page. services: the summary's rows ({ label, state, days }); open: open incidents.
function statusHeading(services, open, lastDay) {
  const list = services || [];
  const affected = list.some(s => s.state === "down" || s.state === "degraded") || open > 0;
  if (affected) return { h: "Something is <b>affected.</b>", note: null, allClear: false };
  // HONEST-7 item 5 (fleet: "Headline 'Working now' sits over Stripe gift sync and Other syncs both 'Silent for 6
  // days'"): the heading reads the worst family. A silent family is named in the heading itself, never under "Working now".
  const unknown = list.filter(s => s.state === "unknown");
  const silent = list.filter(s => s.state === "silent");   // SAFE-3: never called working
  const checkedOn = new Set(list.flatMap(s => (s.days || []).filter(d => d.measured > 0).map(d => d.day)));
  const gaps = gapsOf(windowDays(lastDay), d => checkedOn.has(d));
  const partial = list.some(s => serviceGapSentence(s, lastDay));
  const notes = [];
  if (gaps.length) {
    const missing = gaps.reduce((a, g) => a + g.days, 0);
    notes.push(`No service had a check stored ${stretchWords(gaps[0], lastDay)}${gaps.length > 1 ? `, and ${missing - gaps[0].days} other ${missing - gaps[0].days === 1 ? "day" : "days"} in the last ${WINDOW_DAYS}` : ""}, so nothing can be said about ${gaps.length > 1 || gaps[0].days > 1 ? "those days" : "that day"}.`);
  } else if (partial) notes.push("Some services have days with no stored checks; each card says which.");
  if (silent.length) notes.push(silent.map(s => `${s.label} has been silent for ${s.silent.days} ${s.silent.days === 1 ? "day" : "days"}: ${s.silent.measuredEver ? "nothing it checks has been measured since then" : "it has never measured anything"}, so it is not called working.`).join(" "));
  if (unknown.length) notes.push(`${listWords(unknown.map(s => s.label))} ${unknown.length === 1 ? "has" : "have"} nothing real to measure yet, so ${unknown.length === 1 ? "it is" : "they are"} not called working.`);
  if (!gaps.length && !partial && !unknown.length && !silent.length) return { h: "Everything is <b>working.</b>", note: null, allClear: true };
  // Nothing checked and found working now: no heading says working.
  if (!list.some(s => s.state === "up")) return { h: "Not <b>checked yet.</b>", note: notes.join(" "), allClear: false };
  if (silent.length) return { h: `${listWords(silent.map(s => s.label))} ${silent.length === 1 ? "is" : "are"} <b>silent.</b>`, note: notes.join(" "), allClear: false };
  const h = gaps.length ? `<b>Working now</b> · no checks were stored ${stretchWords(gaps[0], lastDay)}` : "Working <b>now.</b>";
  return { h, note: notes.join(" "), allClear: false };
}

module.exports = { statusHeading, silentOf, markSilent, SILENT_MS, serviceGapSentence, gapsOf, windowDays, WINDOW_DAYS };
