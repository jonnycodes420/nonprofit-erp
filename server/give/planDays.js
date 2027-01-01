// server/give/planDays.js · FIX-199. THE DAYS A RUNNING GIFT CHARGES, AND WHAT A PAUSE MISSES.
//
// Stripe charges a plan at the same moment every month (or year), on the day it began: one begun on the 31st charges on
// Feb 28 and then on Mar 31. While a plan is paused its months still turn over, and the charges that fall in the pause are voided.
// So a pause is a day to start again, and this says which charges it misses and which is next.
//
//   SKIPPING is not a state of its own: it is a pause that misses exactly one charge. Every screen says it from here.
//
// Pure: no database, no clock. A moment is a Date; a day is "YYYY-MM-DD" on the organization's calendar.
"use strict";
const { orgDayOf, localToInstant } = require("../../shared/numbers/orgTime");

const DAY = 86400e3, HOUR = 3600e3;
const lastDay = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

// plan: { next: a moment it charges, interval, count, anchorDay: the day of the month it began on }. The charge `n` after `next`.
function chargeAt({ next, interval = "month", count = 1, anchorDay = null }, n) {
  const d = new Date(next), by = n * (count || 1);
  if (interval === "week" || interval === "day") return new Date(d.getTime() + by * DAY * (interval === "week" ? 7 : 1));
  const months = d.getUTCMonth() + by * (interval === "year" ? 12 : interval === "quarter" ? 3 : 1);
  const y = d.getUTCFullYear() + Math.floor(months / 12), m = ((months % 12) + 12) % 12;
  return new Date(Date.UTC(y, m, Math.min(anchorDay || d.getUTCDate(), lastDay(y, m)), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()));
}
// The first charge at or after a moment.
function firstFrom(plan, at) {
  const step = chargeAt(plan, 1).getTime() - new Date(plan.next).getTime();
  let n = Math.floor((new Date(at).getTime() - new Date(plan.next).getTime()) / step) - 2;
  while (chargeAt(plan, n) < at) n++;
  return { n, at: chargeAt(plan, n) };
}
// When to start again so that this charge is made and the one before it isn't: the first minute of its day, or an hour before
// a charge that comes in that first hour.
function restartFor(charge, org) {
  const start = localToInstant(`${orgDayOf(charge, org)}T00:00`, org && org.timezone);
  return new Date(Math.min(start.getTime(), charge.getTime() - HOUR));
}
// Stripe's own copy of the plan, as this file reads it. `end` is when its period ends, which is its next charge.
const fromStripe = (s, end, price) => ({ next: new Date(end), interval: (price && price.rec.interval) || "month", count: (price && price.rec.interval_count) || 1,
  anchorDay: s.billing_cycle_anchor ? new Date(s.billing_cycle_anchor * 1000).getUTCDate() : null });
// Steward's row, when Stripe isn't asked. On a month's last day the day it began may be a later one, which its own dates tell.
function fromRow(row) {
  if (!row.current_period_end) return null;
  const next = new Date(row.current_period_end), day = next.getUTCDate();
  const days = [row.created_at, row.resume_at].filter(Boolean).map(d => new Date(d).getUTCDate());
  return { next, interval: row.interval || "month", count: 1, anchorDay: day === lastDay(next.getUTCFullYear(), next.getUTCMonth()) ? Math.max(day, ...days) : day };
}

// What a pause comes to: null when it isn't paused.
//   { open: true }                          until somebody starts it again
//   { skips, next }                         misses one charge, on `skips`; the next is on `next`
//   { until, next }                         misses more or none; it starts again on `until`, and first charges on `next` (null: not known)
// `plan` is fromStripe() or fromRow(); null when neither is known.
function pauseOf(row, plan, org) {
  if (row.status !== "paused") return null;
  if (!row.resume_at) return { open: true };
  const at = new Date(row.resume_at), day = d => orgDayOf(d, org);
  if (!plan) return { until: day(at), next: null };
  const first = firstFrom(plan, at), since = row.paused_at ? new Date(row.paused_at) : null;
  if (since && chargeAt(plan, first.n - 1) > since && chargeAt(plan, first.n - 2) <= since) return { skips: day(chargeAt(plan, first.n - 1)), next: day(first.at) };
  return { until: first.at - at < 2 * HOUR ? day(first.at) : day(at), next: day(first.at) };
}

module.exports = { chargeAt, firstFrom, restartFor, fromStripe, fromRow, pauseOf };
