// shared/formChecks.js · SAFE-5 item 6. A FORM REFUSES INPUT THAT CANNOT BE TRUE, IN ONE PLAIN SENTENCE.
//
// Fleet (5 to 6 Dec): "An event with end before start (created, displayed 'Dec 6, 2026 to Dec 1, 2026'); a task
// due Jan 1, 1900 (counted overdue); a grant with a negative ask ('$-10,000 requested across 1 open grant'); a
// volunteer with an invalid email." Each check answers null (fine) or the sentence the form shows at Save. The
// server's routes read the same functions (server/forms/refuse.js), so an API write can't slip past the form.

import AMOUNT from "./numbers/amount.js";   // MONEY-1: the one amount reader

const DAY = /^(\d{4})-(\d{2})-(\d{2})/;
const day = v => { const m = DAY.exec(String(v || "")); return m ? `${m[1]}-${m[2]}-${m[3]}` : null; };

// An event's end before its start. Same-day events compare by time when both carry one.
export function eventDatesProblem(start, end) {
  const s = day(start), e = day(end);
  if (!s || !e) return null;
  if (e < s) return "The event ends before it starts. Change the end date so it is on or after the start date.";
  if (e === s && String(start).length > 10 && String(end).length > 10 && String(end) < String(start))
    return "The event ends before it starts. Change the end time so it is after the start time.";
  return null;
}

// A task's due date: a real day, not before 1970 (the gift form's floor) and not more than ten years ahead.
export const TASK_DUE_FLOOR = "1970-01-01";
export function taskDueProblem(due, today) {
  if (due == null || due === "") return null;
  const d = day(due);
  if (!d || Number.isNaN(Date.parse(d + "T12:00:00Z"))) return "That due date is not a date. Pick one from the calendar.";
  if (d < TASK_DUE_FLOOR) return "A task can't be due before 1970. Check the year.";
  const t = day(today);
  if (t && d > `${Number(t.slice(0, 4)) + 10}${t.slice(4)}`) return "A task can't be due more than ten years from now. Check the year.";
  return null;
}

// A grant's amount (asked or awarded): a number, never below zero.
export function grantAmountProblem(amount) {
  if (amount == null || amount === "") return null;
  const { cents } = AMOUNT.readAmount(amount);
  if (cents == null) return "Type the amount as a number, like 10000.";
  if (cents < 0) return "A grant amount can't be below zero. Type the amount without a minus sign.";
  return null;
}

// An email address someone typed: empty is fine (not everyone has one); anything else must be one.
const EMAIL = /^[^\s@<>(),;:"\[\]]+@[^\s@<>(),;:"\[\]]+\.[A-Za-z]{2,}$/;
export function emailProblem(email) {
  const e = String(email == null ? "" : email).trim();
  if (!e) return null;
  if (!EMAIL.test(e) || e.length > 254) return `"${e.slice(0, 60)}" is not an email address. Check it, or leave the box empty.`;
  return null;
}
