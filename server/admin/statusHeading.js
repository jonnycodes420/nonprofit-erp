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

// { h, note, allClear } for the page. services: the summary's rows ({ label, state, days }); open: open incidents.
function statusHeading(services, open, lastDay) {
  const list = services || [];
  const affected = list.some(s => s.state === "down" || s.state === "degraded") || open > 0;
  if (affected) return { h: "Something is <b>affected.</b>", note: null, allClear: false };
  const unknown = list.filter(s => s.state === "unknown");
  const checkedOn = new Set(list.flatMap(s => (s.days || []).filter(d => d.measured > 0).map(d => d.day)));
  const gaps = gapsOf(windowDays(lastDay), d => checkedOn.has(d));
  const partial = list.some(s => serviceGapSentence(s, lastDay));
  const notes = [];
  if (gaps.length) {
    const missing = gaps.reduce((a, g) => a + g.days, 0);
    notes.push(`No service had a check stored ${stretchWords(gaps[0], lastDay)}${gaps.length > 1 ? `, and ${missing - gaps[0].days} other ${missing - gaps[0].days === 1 ? "day" : "days"} in the last ${WINDOW_DAYS}` : ""}, so nothing can be said about ${gaps.length > 1 || gaps[0].days > 1 ? "those days" : "that day"}.`);
  } else if (partial) notes.push("Some services have days with no stored checks; each card says which.");
  if (unknown.length) notes.push(`${listWords(unknown.map(s => s.label))} ${unknown.length === 1 ? "has" : "have"} nothing real to measure yet, so ${unknown.length === 1 ? "it is" : "they are"} not called working.`);
  if (!gaps.length && !partial && !unknown.length) return { h: "Everything is <b>working.</b>", note: null, allClear: true };
  // Nothing checked and found working now: no heading says working.
  if (!list.some(s => s.state === "up")) return { h: "Not <b>checked yet.</b>", note: notes.join(" "), allClear: false };
  const h = gaps.length ? `<b>Working now</b> · no checks were stored ${stretchWords(gaps[0], lastDay)}` : "Working <b>now.</b>";
  return { h, note: notes.join(" "), allClear: false };
}

module.exports = { statusHeading, serviceGapSentence, gapsOf, windowDays, WINDOW_DAYS };
