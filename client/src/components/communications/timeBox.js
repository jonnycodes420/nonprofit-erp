// communications/timeBox.js · FIX-222. THE "SEND IT LATER" BOX IS THE ORGANIZATION'S CLOCK, BOTH WAYS.
// It is filled on that clock, read on that clock, and says whose clock it is. One she didn't touch sends back the very
// moment it was given, so a save never moves a time she didn't change. `form.zone` is the clock the box was opened on: if
// an admin changes the organization's time zone while she writes, the email still goes at the time she read.
import { orgTimezone } from "../../lib/orgToday";
import { orgClock, orgZone, otherClock, momentOf } from "../../lib/orgClock";
import { displayDateLong } from "../../../../shared/displayDate.js";
import { clockTime, noSuchTime, zoneWords } from "../../../../shared/orgClock.js";

export const PAST = "That time has already gone. Pick a time from now on.";

// What opening an email puts in the form.
export const fillBox = at => { const zone = orgZone(); return { scheduledAt: at ? orgClock(at, zone) : "", zone }; };
export const boxZone = form => form.zone || orgZone();

// The moment she opened it with, while the box still shows it. Null once she picks another time, and in a new email.
const given = form => { const at = form.source && form.source.scheduled_at; return at && orgClock(at, boxZone(form)) === form.scheduledAt ? at : null; };
const moment = form => new Date(given(form) || momentOf(form.scheduledAt, boxZone(form)));

// What a save sends.
export const timeOf = form => (!form.scheduledAt ? {} : given(form) ? { scheduledAt: given(form) } : { scheduledAt: form.scheduledAt, scheduledZone: boxZone(form) });

// Why this time can't be used, or "".
export function badTime(form) {
  if (!form.scheduledAt) return "";
  const at = moment(form);
  if (!(at > new Date())) return isNaN(at) ? "Steward can't read that time. Pick it again." : PAST;   // a year half typed is long gone
  return orgClock(at, boxZone(form)) === form.scheduledAt ? "" : noSuchTime(form.scheduledAt);
}
// FIX-134: what holds Approve. The time staff asked for may have passed (it goes out within five minutes); one she types may not.
export const approveTime = form => { const bad = badTime(form); return bad === PAST && given(form) ? { passed: true, bad: "" } : { passed: false, bad }; };
export const earliest = form => orgClock(Date.now() + 60000, boxZone(form));

// The line under the box.
export function boxNote(form, isAdmin) {
  const zone = boxZone(form), words = zoneWords(zone);
  const yours = zone === orgTimezone() ? ", your organization's time zone" : "";   // not when it was changed since she opened this
  if (!form.scheduledAt) return `Not scheduled. Leave it empty and send it yourself.${otherClock(Date.now(), zone) || !yours ? ` Times here are ${words}${yours}.` : ""}`;
  const bad = badTime(form);
  if (bad && isAdmin && form.status === "awaiting_approval" && approveTime(form).passed) return "That time has passed. Once you approve it, it goes out within five minutes.";
  if (bad) return bad;
  const here = otherClock(moment(form), zone), after = isAdmin ? "" : ", once an admin approves it";
  if (!here) return `Goes out at ${clockTime(form.scheduledAt)} ${words}${after}.`;
  const day = here.slice(0, 10) === form.scheduledAt.slice(0, 10) ? "" : ` on ${displayDateLong(here).replace(/, \d{4}$/, "")}`;
  return `Goes out at ${clockTime(form.scheduledAt)} ${words}${yours}${after}. That's ${clockTime(here)}${day} where you are.`;
}
