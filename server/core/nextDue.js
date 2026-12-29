// server/core/nextDue.js · FIX-190 (from server/outreach/sequencePlaces.js, FIX-167). WHEN THE NEXT EMAIL OF A SERIES IS DUE:
// its day counted from the start, and never sooner after the one before it than the days set between the two. So a series held
// back for weeks isn't sent all in one morning. Four hours are taken off the gap, so an email that went at 10:50 doesn't make
// the next one miss that morning. `next` and `before` are { delay_days }.
"use strict";
const DAY = 86400000;
function dueAfter(joined, next, before, sentAt) {
  const day = s => parseInt(s && s.delay_days, 10) || 0;
  const own = new Date(joined).getTime() + day(next) * DAY;
  return new Date(before && sentAt ? Math.max(own, new Date(sentAt).getTime() + (day(next) - day(before)) * DAY - DAY / 6) : own).toISOString();
}

module.exports = { dueAfter };
