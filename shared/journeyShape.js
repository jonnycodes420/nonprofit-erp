// shared/journeyShape.js — THREAD-2a. A JOURNEY IS A PLAN WITH A TRIGGER.
//
// It is NOT a second follow-up engine, and that is the whole design. Steward
// already has Plans (shared/planShape.js, BUILD-99): an ordered list of steps,
// each of which becomes a BUILD-81 thread when its turn comes, with exactly
// one open at a time and a partial unique index enforcing it. A journey adds
// exactly two things to that:
//
//   1. a TRIGGER — the event that starts it, instead of an officer choosing
//   2. a PRIORITY — which one wins when a donor qualifies for two
//
// Everything else is the Plan machinery unchanged: the same `cultivation_*`
// tables, the same apply path, the same mark-done and skip, the same one
// active plan per person. An old plan and a journey are the same row; the
// journey ones simply know why they started. Old plans and sequences keep
// working and deep-link, because there is nothing new for them to break
// against.
//
// ── WHAT A JOURNEY MAY NOT DO ────────────────────────────────────────────
// SEND ANYTHING. A journey step is a reminder that becomes a thread, and a
// thread closes when a person logs that they did something. There is no
// schedule that fires, no template that mails, no "auto" anything. A step may
// carry a DRAFT — Steward writing words for her to read — and a draft is not
// a send: `requiresConfirmation` is true for every step that has one, and
// tests/thread2a-no-send.test.js is the guard.
//
// Pure: no DB, no network, no clock, no JSX.

import {
  validateTemplate, MAX_STEPS, MAX_OFFSET_DAYS, sanitizeName, sanitizeLabel,
} from "./planShape.js";
import { TASK_OUTCOMES, TASK_OUTCOME_KEYS, taskOutcomeLabel, yearlyOn, nextYearlyOn } from "./taskShape.js";
import { countLabel } from "./countWords.js";
import { FIELD_DATE, cleanFieldDate } from "./fieldDate.js";   // FIX-116

// ── THE TRIGGERS ──────────────────────────────────────────────────────────
// Eight, and each one is an event Steward already observes. `needsAmount` marks
// the only one that carries a number the org sets for itself — there is no
// universal figure for "a big gift", and picking one for them would be
// pretending we know their shop.
//
// EVERY DATE A TRIGGER PRODUCES IS THE ORG'S CIVIL DATE. The trigger fires on
// a row, but the step dates are computed from the organisation's own today in
// its own timezone (orgTime.js), never from a UTC instant — a gift recorded
// at 9pm Eastern must not start a journey "tomorrow".
export const TRIGGERS = [
  { key: "first_gift",     label: "They give for the first time",
    sentence: "Starts when someone gives for the first time." },
  { key: "gift_over",      label: "They give more than a set amount", needsAmount: true,
    sentence: "Starts when a gift comes in over the amount you set." },
  { key: "stage_change",   label: "Their stage changes",
    sentence: "Starts when someone is moved into a new stage." },
  { key: "lapsed_return",  label: "A lapsed donor gives again",
    sentence: "Starts when someone who had stopped giving gives again." },
  { key: "new_volunteer",  label: "Someone signs up to volunteer",
    sentence: "Starts when a new volunteer signs up." },
  // FIX-4 1c — the two events an org already records and could not act on.
  // Coming to an event and joining as a member are both moments somebody
  // stepped closer, and both were invisible to a journey until now.
  { key: "attended_event", label: "They attend an event",
    sentence: "Starts when somebody is marked as having attended an event." },
  { key: "became_member",  label: "They become a member",
    sentence: "Starts when somebody's membership begins." },
  // PARITY-1 Part D — the rest of the entry triggers a fundraiser expects.
  // Each one is an event Steward already records; none of them sends anything.
  { key: "first_recurring", label: "They start giving monthly", gift: true,
    sentence: "Starts on the first successful payment of someone's first recurring gift." },
  { key: "next_gift",      label: "They give again", gift: true,
    sentence: "Starts on any gift after somebody's first." },
  { key: "membership_payment", label: "They pay for a membership", gift: true,
    sentence: "Starts when a membership is paid for: a new one, or a renewal." },
  { key: "became_prospect", label: "They become a prospect",
    sentence: "Starts when somebody is moved into the Prospect stage." },
  { key: "joined_group",   label: "They join a group", needsGroup: true,
    sentence: "Starts when somebody joins the group you pick. Added by hand, it starts at once; for a group by rule, it starts when something you do moves them in, or at the next hourly check. People already in the group, or brought in by a file, are not started." },
  { key: "giving_anniversary", label: "The anniversary of their first gift",
    sentence: "Starts each year on the day of somebody's first gift, checked every morning." },
  // PARITY-3 6a — the one PARITY-1 had to skip: there was no birth date.
  { key: "birthday",       label: "Their birthday",
    sentence: "Starts each year on somebody's birthday, by your organization's date, checked every morning. Only people with a birthday on file." },
  // FIX-116 — a date the organization keeps on its own people ("Pledge visit").
  { key: FIELD_DATE,       label: "A date you keep about them",
    sentence: "Starts from a date you keep about each person, checked every hour. If the date changes, the reminder moves with it." },
  // JOURNEYS-3 — the moments a small team misses. Each is checked every hour
  // by the journey sweep (like anniversaries), in the org's own calendar, and
  // each enrols a person once per event: this membership's end, this plan's
  // failure, this card's month, this many hours, this grant, this page.
  { key: "membership_ending", label: "Their membership ends in 30 days", sweep: true,
    sentence: "Starts 30 days before somebody's membership ends, checked every hour. Once per membership term." },
  { key: "membership_lapsed", label: "Their membership lapses", sweep: true,
    sentence: "Starts when somebody's membership ends and they have not renewed, checked every hour, within 30 days of the end." },
  { key: "recurring_failed", label: "Their monthly gift fails", sweep: true,
    sentence: "Starts when a payment on somebody's monthly gift does not go through, checked every hour. Once per failure." },
  { key: "recurring_cancelled", label: "Their monthly gift is cancelled", sweep: true,
    sentence: "Starts when somebody's monthly gift is cancelled, checked every hour. Once per plan." },
  { key: "card_expiring", label: "Their card expires next month", sweep: true,
    sentence: "Starts when the card on a running monthly gift expires next month, checked every hour. Once per card month." },
  { key: "volunteer_hours", label: "They reach a volunteer hours milestone", sweep: true, needsHours: true,
    sentence: "Starts when somebody's volunteer hours pass 10, 25, 50 or 100, checked every hour. Once per milestone." },
  { key: "first_event", label: "They come to their first event",
    sentence: "Starts the first time somebody is marked as having come to one of your events." },
  { key: "grant_awarded", label: "A grant is awarded", sweep: true,
    sentence: "Starts on the funder when one of their grants is marked awarded, checked every hour. Once per grant." },
  { key: "p2p_goal", label: "Their fundraising page reaches its goal", sweep: true,
    sentence: "Starts on the fundraiser when their peer-to-peer page reaches its goal, checked every hour. Once per page." },
  // JOURNEYS-4 — everything else a donor does in Steward. Each is checked every
  // hour by the journey sweep AND at once after your team records something,
  // and each enrols a person once per thing: this pledge, this instalment,
  // this page, this item, this event, this task, this email.
  { key: "pledge_made", label: "They make a pledge", sweep: true,
    sentence: "Starts when somebody makes a pledge. Once per pledge." },
  { key: "pledge_late", label: "A pledge installment is 14 days late", sweep: true,
    sentence: "Starts when an installment on somebody's pledge is 14 days past its due date and still unpaid. A pledge recorded in the last 14 days waits. Once per installment." },
  { key: "pledge_paid", label: "They pay a pledge in full", sweep: true,
    sentence: "Starts when somebody's pledge is paid in full. Once per pledge." },
  { key: "page_first_gift", label: "They give through a giving page for the first time", sweep: true,
    sentence: "Starts on somebody's first gift through any of your giving pages. Once per person." },
  { key: "p2p_created", label: "They create a fundraising page", sweep: true,
    sentence: "Starts when somebody makes their own peer-to-peer page. Once per page." },
  { key: "auction_won", label: "They win an auction item", sweep: true,
    sentence: "Starts on the winner when an auction item they bid highest on closes. Once per item." },
  { key: "auction_lost", label: "They bid but don't win", sweep: true,
    sentence: "Starts when an auction closes and somebody who bid in it won nothing. Once per auction." },
  { key: "auction_donated", label: "They donate an auction item", sweep: true,
    sentence: "Starts when an item somebody gave is added to an auction. Once per item." },
  { key: "event_registered", label: "They register for an event", sweep: true,
    sentence: "Starts when somebody registers for one of your events. Once per event." },
  { key: "event_no_show", label: "They register but don't come", sweep: true,
    sentence: "Starts when somebody registered for an event is marked as not coming, or the event has passed and they were never checked in. Once per event." },
  { key: "task_outcome", label: "A call or meeting ends with an outcome you pick", sweep: true, needsOutcome: true,
    sentence: "Starts when a call or meeting task with somebody is finished with the outcome you pick. Once per task." },
  { key: "email_engaged_no_gift", label: "They open or click an appeal but don't give", sweep: true, needsOpenData: true,
    sentence: "Starts 14 days after somebody opened or clicked an appeal, from Steward or Mailchimp, if they have not given since. Once per appeal." },
  // FIX-49 decision 6: the one lapse rule (lapseRule.js) as two moments.
  // Each starts once per lapse (a new gift starts a new episode), and only for
  // a lapse that happened while the person was in Steward: a file imported
  // already lapsed is history, not something that just happened.
  { key: "lapsed", label: "They stop giving", sweep: true,
    sentence: "Starts when somebody who has given before goes 12 months without a gift, checked every hour. Once each time they lapse." },
  { key: "lapsing", label: "They are lapsing", sweep: true,
    sentence: "Starts when somebody's last gift was 9 months ago and nothing has come since, checked every hour. Once each time." },
  { key: "by_hand",        label: "You put them in it yourself",
    sentence: "Never starts on its own, you choose who goes in it." },
  // DATES-1 · a date on the calendar, the same one every year, for the people
  // the org picks. Checked by the morning look in the org's own date; once a
  // year per person (the event key holds the year).
  { key: "yearly_date",    label: "A date every year", needsDate: true,
    sentence: "Starts on the month and day you pick, every year, by your organization's date, for the people you pick. Once a year for each person." },
];
// JOURNEYS-4 — attended_event is also read by the sweep (a check-in at the
// door that no route announced), and so is first_event.
for (const t of TRIGGERS) if (t.key === "attended_event") { t.sweep = true;
  t.sentence = "Starts when somebody is marked as having attended an event or is checked in at the door. Once per event."; }

// JOURNEYS-4 · THE OUTCOMES A CALL OR A MEETING CAN END WITH live with the
// task (shared/taskShape.js); a task_outcome journey watches one of them.
export { TASK_OUTCOMES, TASK_OUTCOME_KEYS, taskOutcomeLabel };

// JOURNEYS-4 · THE EMAIL TRIGGER NEEDS OPENS. An org with no open or click on
// file, from Steward's own appeals or from Mailchimp, cannot have this trigger
// on: there is nothing for it to read, and a journey that can never start is a
// promise the screen would be making falsely.
export const EMAIL_WAIT_DAYS = 14;
export function emailTriggerAvailability({ stewardOpens = 0, mailchimpOpens = 0 } = {}) {
  const s = Number(stewardOpens) || 0, m = Number(mailchimpOpens) || 0;
  if (s + m > 0) {
    const from = [s ? "Steward's own appeals" : null, m ? "Mailchimp" : null].filter(Boolean).join(" and ");
    return { ok: true, sentence: `Reads opens and clicks from ${from}.` };
  }
  return { ok: false, sentence: "Your organization has no email opens or clicks on file yet, from Steward or Mailchimp, so this trigger stays off until there are some." };
}

// JOURNEYS-4 · DOES THIS JOURNEY ASK FOR MONEY? Read from its steps, never a
// box somebody ticks: a step that is the ask, or carries the ask's draft. A
// journey that asks skips anybody marked do not solicit; a thank-you journey
// still reaches them (the FIX-35 rule: do not solicit means no asks).
export const ASK_STEP_TYPES = ["check_in_ask"];
export const ASK_DRAFTS = ["the_ask"];
export function journeyAsks(steps = []) {
  return (Array.isArray(steps) ? steps : []).some(s =>
    ASK_STEP_TYPES.includes(s && (s.type || s.step_type)) || ASK_DRAFTS.includes(s && (s.draft || s.draft_kind)));
}
// The triggers a gift fires. Each can be narrowed by an amount, a fund and a
// campaign (gift_over needs the amount; the rest take it if you set one).
const GIFT_ORIGINALS = ["first_gift", "gift_over", "lapsed_return"];
for (const t of TRIGGERS) if (GIFT_ORIGINALS.includes(t.key)) t.gift = true;
export const GIFT_TRIGGER_KEYS = TRIGGERS.filter(t => t.gift).map(t => t.key);
export const isGiftTrigger = k => GIFT_TRIGGER_KEYS.includes(k);

// ── PARITY-1 Part D · THE FOUR STATES A JOURNEY IS IN ──────────────────────
// Derived, never stored, so `journey_enabled` keeps meaning exactly what it
// always has (it fires on its own):
//   archived  it was archived
//   running   it is switched on
//   paused    it is off now, but it has been on, or somebody is in it
//   draft     it has never been switched on and nobody has ever been in it
export const STATES = [
  { key: "running", label: "Running", sentence: "Switched on: it starts by itself when its trigger happens." },
  { key: "paused", label: "Paused", sentence: "Switched off after running. Nobody new goes in, and people already in it wait at the step they are on until it is turned back on." },
  { key: "draft", label: "Draft", sentence: "Never switched on and nobody has been in it yet." },
  { key: "archived", label: "Archived", sentence: "Put away. It starts nothing and is kept so the people who went through it still have a record." },
];
export function journeyState({ enabled, everEnabled, archived, everIn } = {}) {
  if (archived) return "archived";
  if (enabled) return "running";
  if (everEnabled || Number(everIn) > 0) return "paused";
  return "draft";
}
export const TRIGGER_KEYS = TRIGGERS.map(t => t.key);
// ── DATES-1 · THE TRIGGERS AS PEOPLE THINK OF THEM ───────────────────────
// A date on the calendar first (three that come round every year, and FIX-116 a
// date she keeps about each person), then
// everything that happens. The builder lists them in this order.
export const CALENDAR_TRIGGER_KEYS = ["yearly_date", "birthday", "giving_anniversary", FIELD_DATE];
for (const t of TRIGGERS) if (CALENDAR_TRIGGER_KEYS.includes(t.key)) t.calendar = true;
export const TRIGGER_GROUPS = [
  { key: "calendar", label: "A date on the calendar", keys: CALENDAR_TRIGGER_KEYS },
  { key: "event", label: "Something happens", keys: TRIGGERS.map(t => t.key).filter(k => !CALENDAR_TRIGGER_KEYS.includes(k)) },
];
// The people a yearly-date journey starts for on its day.
export const YEARLY_AUDIENCES = [
  { key: "everyone",    label: "Everyone",                     sentence: "Everyone in Steward who may be contacted." },
  { key: "group",       label: "A group",                      sentence: "The people in the group you pick, on the day." },
  { key: "stage",       label: "A stage",                      sentence: "The people in the stage you pick, on the day." },
  { key: "open_pledge", label: "People with an open pledge",   sentence: "The people with a pledge still open on the day." },
];
export const YEARLY_AUDIENCE_KEYS = YEARLY_AUDIENCES.map(a => a.key);
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
export const validMonthDay = (m, d) => Number.isInteger(m) && m >= 1 && m <= 12 && Number.isInteger(d) && d >= 1 && d <= MONTH_DAYS[m - 1];
// The day a yearly-date journey runs in a given year: Feb 29 runs on Feb 28 in
// the years without one.
export function yearlyRunDay(month, day, year) { return yearlyOn(Number(year), Number(month), Number(day)); }
// Does it run today (the org's civil date)?
export function yearlyRunsOn(month, day, today) {
  return yearlyRunDay(month, day, String(today).slice(0, 4)) === String(today).slice(0, 10);
}
const shortDate = iso => { const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number); return `${MONTH_NAMES[m - 1].slice(0, 3)} ${d}, ${y}`; };
// "First runs Dec 1, 2026." A date already past this year runs next year.
export function firstRunSentence(month, day, today) {
  if (!validMonthDay(Number(month), Number(day)) || !today) return "";
  return `First runs ${shortDate(nextYearlyOn(Number(month), Number(day), today))}.`;
}
export function yearlyDateLabel(month, day) {
  return validMonthDay(Number(month), Number(day)) ? `${MONTH_NAMES[Number(month) - 1]} ${Number(day)}` : "";
}
// DATES-1 · a birthday journey may start some days BEFORE the birthday (the
// card has to be in the post a week ahead). 0 is on the day.
export const BIRTHDAY_LEAD_MAX = 60;

// ── DATES-1 · WHY SOMEBODY DID NOT START, IN WORDS ───────────────────────
// One table for the bulk preview ("4 are already in a journey that comes
// first") and the yearly journey's skipped count, so the two say the same.
export const SKIP_REASONS = {
  already_in_a_journey:    { one: "is already in a journey that comes first", many: "are already in a journey that comes first" },
  already_in_this_journey: { one: "is already in this journey", many: "are already in this journey" },
  in_another_journey:      { one: "is in another journey, and you chose to leave people where they are", many: "are in another journey, and you chose to leave people where they are" },
  do_not_contact:          { one: "is marked do not contact", many: "are marked do not contact" },
  deceased:                { one: "has died", many: "have died" },
  do_not_solicit:          { one: "is marked do not solicit, and this journey asks for money", many: "are marked do not solicit, and this journey asks for money" },
  donor_not_found:         { one: "is no longer in Steward", many: "are no longer in Steward" },
  already_enrolled_for_event: { one: "already started it for this date", many: "already started it for this date" },
  no_field_date:           { one: "has no date for this journey to start from", many: "have no date for this journey to start from" },
  field_date_passed:       { one: "has a date that has already passed", many: "have a date that has already passed" },
};
export function skipLine(reason, n) {
  const r = SKIP_REASONS[reason] || { one: "could not start", many: "could not start" };
  return `${n} ${n === 1 ? r.one : r.many}`;
}
// One person's reason, as a sentence on their row.
export function skipSentence(reason, currentName = "") {
  if (reason === "already_in_a_journey" && currentName) return `Already in "${currentName}", which comes first.`;
  const t = skipLine(reason, 1).replace(/^1 /, "");
  return t.charAt(0).toUpperCase() + t.slice(1) + ".";
}
// JOURNEYS-3 — the triggers the hourly sweep looks for, and the milestones.
export const SWEEP_TRIGGER_KEYS = TRIGGERS.filter(t => t.sweep).map(t => t.key);
export const HOUR_MILESTONES = [10, 25, 50, 100];
export const triggerByKey = k => TRIGGERS.find(t => t.key === k) || null;

// ── FIX-4 1c · WHO IT IS FOR ──────────────────────────────────────────────
// A trigger says WHEN a journey starts. An audience says WHO it may start on,
// and until now the answer was "anybody the trigger touched" — which is why
// applying a welcome journey to everyone who qualified swept in the board,
// the monthly givers and the volunteers who had never given.
//
// Seven filters, and every one of them is a fact Steward already holds about
// a person rather than a segment somebody has to maintain by hand. They are
// AND-ed: each one narrows, none of them widens. An empty audience is the
// honest default — no filter at all is "everyone the trigger touched", which
// is what the button did before and still says on its face.
//
// `kind` tells the UI what control to draw and the server how to read the
// value. Pure data: no SQL here, because this file is shared with the
// browser. routes/crm.js owns the one translation into SQL.
export const AUDIENCE_FILTERS = [
  { key: "volunteers",    kind: "flag", label: "Volunteers",
    sentence: "Only people who are on the volunteer roster." },
  { key: "attendedEvent", kind: "flag", label: "Attended an event",
    sentence: "Only people marked as having attended an event." },
  { key: "members",       kind: "flag", label: "Members",
    sentence: "Only people whose membership is active or in its grace period." },
  { key: "recurring",     kind: "flag", label: "Recurring givers",
    sentence: "Only people with a recurring gift that is still running." },
  { key: "stage",         kind: "choice", label: "Stage",
    sentence: "Only people in the stage you pick." },
  { key: "tag",           kind: "text", label: "Tag",
    sentence: "Only people carrying the tag you name." },
  { key: "giftSize",      kind: "range", label: "Gift size",
    sentence: "Only people whose largest single gift falls inside the range you set." },
  // PARITY-1 Part D — a Group is an audience: only the people in it right now.
  { key: "groupId",       kind: "group", label: "Group",
    sentence: "Only people in the group you pick, at the moment the trigger happens." },
  // JOURNEYS-4 — event guests are an audience anywhere a list works.
  { key: "eventGuests",   kind: "choice", label: "Event guests",
    sentence: "Only people on one of your event guest lists, in the way you pick." },
];
// JOURNEYS-4 · THE FOUR WAYS SOMEBODY IS AN EVENT GUEST. One definition, read
// by the journey audience here and the Group rule in groups.js (eventGuest).
export const EVENT_GUEST_CHOICES = [
  { key: "registered", label: "Registered",
    sentence: "Registered for an event (not cancelled)." },
  { key: "attended", label: "Came", sentence: "Marked as attended, or checked in at the door." },
  { key: "no_show", label: "Registered but didn't come",
    sentence: "Marked as not coming, or registered for an event that has passed with a check-in list and never checked in." },
  { key: "brought_guest", label: "Came as someone's guest, not a donor yet",
    sentence: "Named as a guest on somebody else's registration, with no gift of their own yet." },
];
export const EVENT_GUEST_KEYS = EVENT_GUEST_CHOICES.map(c => c.key);
AUDIENCE_FILTERS.find(f => f.key === "eventGuests").options = EVENT_GUEST_CHOICES;

// Normalise whatever the page sent into the shape the query builder reads.
// Anything unrecognised is DROPPED rather than guessed at: a filter nobody
// understands must not silently widen who a journey reaches.
export function validateAudience(input = {}) {
  const raw = input && typeof input === "object" ? input : {};
  const out = {};
  for (const f of AUDIENCE_FILTERS) {
    const v = raw[f.key];
    if (v === undefined || v === null || v === "" || v === false) continue;
    if (f.kind === "flag") { out[f.key] = true; continue; }
    if (f.kind === "choice" || f.kind === "text" || f.kind === "group") {
      const s = String(v).trim().slice(0, 80);
      if (f.key === "eventGuests" && !EVENT_GUEST_KEYS.includes(s)) continue;
      if (s) out[f.key] = s;
      continue;
    }
    if (f.kind === "range") {
      const min = Number(v.minCents), max = Number(v.maxCents);
      const range = {};
      if (Number.isInteger(min) && min > 0) range.minCents = min;
      if (Number.isInteger(max) && max > 0) range.maxCents = max;
      // A range whose floor is above its ceiling selects nobody, which is
      // never what somebody meant. Swap rather than refuse.
      if (range.minCents && range.maxCents && range.minCents > range.maxCents) {
        const t = range.minCents; range.minCents = range.maxCents; range.maxCents = t;
      }
      if (range.minCents || range.maxCents) out[f.key] = range;
    }
  }
  return out;
}

// The sentence under the count, built from what is actually set — so a
// narrowed audience says how it was narrowed instead of leaving somebody to
// guess why the number dropped.
export function audienceSentence(audience = {}) {
  const set = AUDIENCE_FILTERS.filter(f => audience[f.key] !== undefined);
  if (!set.length) return "Everyone the trigger touched. No filters are set.";
  const parts = set.map(f => {
    if (f.kind === "flag") return f.label.toLowerCase();
    if (f.kind === "group") return "membership of the group you picked";
    if (f.key === "eventGuests") return `an event guest list: ${(EVENT_GUEST_CHOICES.find(c => c.key === audience.eventGuests) || {}).label || ""}`.toLowerCase();
    if (f.key === "giftSize") {
      const r = audience.giftSize || {};
      const d = c => "$" + Math.round(Number(c) / 100).toLocaleString("en-US");
      if (r.minCents && r.maxCents) return `a largest gift between ${d(r.minCents)} and ${d(r.maxCents)}`;
      if (r.minCents) return `a largest gift of ${d(r.minCents)} or more`;
      return `a largest gift of ${d(r.maxCents)} or less`;
    }
    return `${f.label.toLowerCase()} ${audience[f.key]}`;
  });
  return `Narrowed to people with ${parts.join(", and ")}.`;
}

// ── PRIORITY ──────────────────────────────────────────────────────────────
// A donor is in AT MOST ONE journey. When somebody qualifies for two, the
// higher number wins and the lower one is replaced, with the reason written
// down. Major gifts outrank a first-gift welcome because a $25,000 first gift
// is a major gift before it is a first gift, and answering that the other way
// round would put the biggest donor of the year on the standard drip.
//
// The numbers are spaced by ten so an org can slot one between two without
// renumbering everything.
export const PRIORITY_MIN = 0, PRIORITY_MAX = 1000, PRIORITY_DEFAULT = 50;

// ── THE FIVE PRESETS, IN PLAIN FUNDRAISING LANGUAGE ──────────────────────
// Every label is something a person would actually say out loud. No "touch
// point", no "cadence", no "nurture". `offsetDays` is days from the trigger,
// and the step types are the ones the Thread engine already knows (planShape
// PLAN_STEP_TYPES), so a preset cannot hold a step the engine would refuse.
//
// `draft` names what Steward would write for her to read and send herself. A
// step with no `draft` is one she does entirely in her own hands — a call is
// a call, and Steward has no business drafting a phone conversation.
export const PRESETS = [
  {
    key: "new_donor_first_year",
    name: "New donor, first year",
    trigger: "first_gift",
    priority: 50,
    blurb: "Thank them properly, show them what it did, then ask again.",
    // FIX-4 1a — SEVEN TOUCHES OVER TWELVE MONTHS, not seven. The first year
    // of a donor's life is a year, and the old timing spent all seven touches
    // inside seven months and then went quiet for five — which is precisely
    // the stretch a first-year donor lapses in. The last step is the ask, and
    // it now lands at month twelve, where the renewal conversation belongs.
    steps: [
      { type: "thank",        label: "Call to say thank you",        offsetDays: 2,   draft: null },
      { type: "send",         label: "Send a handwritten note",      offsetDays: 7,   draft: null },
      { type: "send",         label: "Send the impact report",       offsetDays: 90,  draft: "impact_report" },
      { type: "follow_up",    label: "Ask them for a visit",         offsetDays: 150, draft: null },
      { type: "follow_up",    label: "Invite them to something",     offsetDays: 210, draft: "event_invitation" },
      { type: "follow_up",    label: "Check in, no ask",             offsetDays: 270, draft: null },
      { type: "check_in_ask", label: "Make the ask",                 offsetDays: 360, draft: "the_ask" },
    ],
  },
  {
    key: "major_donor",
    name: "Major donor",
    trigger: "gift_over",
    priority: 90,   // outranks the first-year welcome, deliberately
    blurb: "Slower, fewer, and every one of them by a person.",
    steps: [
      { type: "thank",        label: "Call them the same week",           offsetDays: 3,   draft: null },
      { type: "follow_up",    label: "Ask them for a visit",              offsetDays: 21,  draft: null },
      { type: "send",         label: "Send what their gift paid for",     offsetDays: 120, draft: "impact_report" },
      { type: "follow_up",    label: "Check in, no ask",                  offsetDays: 240, draft: null },
      { type: "check_in_ask", label: "Talk about next year",              offsetDays: 330, draft: null },
    ],
  },
  {
    key: "welcome_back",
    name: "Welcome back",
    trigger: "lapsed_return",
    priority: 70,
    blurb: "Someone who had stopped has come back. Say so.",
    steps: [
      { type: "thank",     label: "Call and say you noticed",  offsetDays: 2,  draft: null },
      { type: "send",      label: "Send what has changed since they left", offsetDays: 14, draft: "impact_report" },
      { type: "follow_up", label: "Check in, no ask",          offsetDays: 42, draft: null },
    ],
  },
  {
    key: "monthly_giver",
    name: "Monthly giver",
    trigger: "by_hand",
    priority: 30,
    blurb: "Quiet. They already said yes every month.",
    steps: [
      { type: "thank",     label: "Thank them for setting it up", offsetDays: 3,   draft: null },
      { type: "send",      label: "Send the spring update",       offsetDays: 90,  draft: "impact_report" },
      { type: "send",      label: "Send the autumn update",       offsetDays: 270, draft: "impact_report" },
      { type: "follow_up", label: "Check the card is still good", offsetDays: 330, draft: null },
    ],
  },
  {
    key: "new_volunteer",
    name: "New volunteer",
    trigger: "new_volunteer",
    priority: 40,
    blurb: "Thank them, check the first shift, then ask how it went.",
    steps: [
      { type: "thank",     label: "Thank them for signing up",     offsetDays: 1,  draft: null },
      { type: "follow_up", label: "Check they know when to come",  offsetDays: 7,  draft: null },
      { type: "follow_up", label: "Ask how the first shift went",  offsetDays: 30, draft: null },
    ],
  },
];
// JOURNEYS-3 — ONE READY-MADE JOURNEY PER NEW TRIGGER. Each arrives OFF (the
// org turns it on). A step that names a `starter` drafts from the org's own
// copy of that EMAIL-1 email (saved from the starter when the journey is
// made); every other step is a call or a task. Nothing sends without a person.
// `exclusive` marks the two that ask the same thing of a monthly giver: a
// person is in only one of those at a time, and the higher one wins.
PRESETS.push(
  { key: "membership_ending", name: "Membership ending soon", trigger: "membership_ending", priority: 55,
    blurb: "A friendly word a month before it ends, then a call if they have not renewed.",
    steps: [
      { type: "send",      label: "Send the renewal note",        offsetDays: 0,  starter: "membership_renewal" },
      { type: "follow_up", label: "Call if they have not renewed", offsetDays: 21 },
    ] },
  { key: "membership_lapsed", name: "Membership lapsed", trigger: "membership_lapsed", priority: 65,
    blurb: "Their membership ended. Ask what changed before asking again.",
    steps: [
      { type: "follow_up", label: "Call and ask how they are",     offsetDays: 3 },
      { type: "send",      label: "Send the invitation to rejoin", offsetDays: 14, starter: "membership_renewal" },
    ] },
  { key: "recurring_failed", name: "Monthly gift failed", trigger: "recurring_failed", priority: 80, exclusive: true,
    blurb: "A card did not go through. Help them fix it, kindly, and call if it stays stuck.",
    steps: [
      { type: "send",      label: "Send the update-your-card note", offsetDays: 1, starter: "failed_card" },
      { type: "follow_up", label: "Call if the card is still not fixed", offsetDays: 10 },
    ] },
  { key: "recurring_cancelled", name: "Monthly gift cancelled", trigger: "recurring_cancelled", priority: 60,
    blurb: "They stopped their monthly gift. Thank them for every month, no ask.",
    steps: [
      { type: "send",      label: "Send a thank-you for every month", offsetDays: 2, starter: "thank_you" },
      { type: "follow_up", label: "Check in, no ask",                 offsetDays: 60 },
    ] },
  { key: "card_expiring", name: "Card expiring", trigger: "card_expiring", priority: 60, exclusive: true,
    blurb: "Their card runs out next month. One note so the gift does not stop.",
    steps: [
      { type: "send", label: "Send the update-your-card note", offsetDays: 0, starter: "failed_card" },
    ] },
  { key: "volunteer_hours", name: "Volunteer hours milestone", trigger: "volunteer_hours", priority: 35,
    blurb: "They have given you real time. Say so, by name and by number.",
    steps: [
      { type: "send",  label: "Send the volunteer thank-you", offsetDays: 2, starter: "volunteer_thank_you" },
      { type: "thank", label: "Thank them at their next shift", offsetDays: 14 },
    ] },
  { key: "first_event", name: "First event", trigger: "first_event", priority: 45,
    blurb: "They came for the first time. Thank them, then ask what brought them.",
    steps: [
      { type: "send",      label: "Send the event thank-you",   offsetDays: 1,  starter: "event_thank_you" },
      { type: "follow_up", label: "Ask what brought them",      offsetDays: 21 },
    ] },
  { key: "grant_awarded", name: "Grant awarded", trigger: "grant_awarded", priority: 85,
    blurb: "Thank the funder the same week, then show them the work.",
    steps: [
      { type: "thank", label: "Call the funder to say thank you", offsetDays: 2 },
      { type: "send",  label: "Send the funder thank-you letter", offsetDays: 5,  starter: "thank_you" },
      { type: "send",  label: "Send the first progress update",   offsetDays: 90, starter: "grant_funder_update" },
    ] },
  { key: "p2p_goal", name: "Fundraising page reached its goal", trigger: "p2p_goal", priority: 60,
    blurb: "They asked their friends and it worked. Celebrate it with them.",
    steps: [
      { type: "thank", label: "Call to celebrate their page",     offsetDays: 1 },
      { type: "send",  label: "Send the thank-you",               offsetDays: 3, starter: "thank_you" },
    ] },
);
// JOURNEYS-4 — the two the brief names, plus one per new trigger family, all
// OFF until the org turns them on. None asks for money except where it says so.
PRESETS.push(
  { key: "auction_winner_thanks", name: "Auction winner thank-you", trigger: "auction_won", priority: 60,
    blurb: "Thank them for the item, then invite them to the spring event.",
    steps: [
      { type: "thank",     label: "Call to thank them for bidding",  offsetDays: 2 },
      { type: "send",      label: "Send the event invitation",       offsetDays: 21, draft: "event_invitation" },
    ] },
  { key: "event_no_show", name: "Event no-show follow-up", trigger: "event_no_show", priority: 45,
    blurb: "They meant to come. Say they were missed, then share what they missed.",
    steps: [
      // No starter: the event thank-you thanks people for coming. She writes this one.
      { type: "send",      label: "Send a we-missed-you note",       offsetDays: 1 },
      { type: "follow_up", label: "Invite them to the next one",     offsetDays: 30, draft: "event_invitation" },
    ] },
  { key: "pledge_thanks", name: "Thank you for your pledge", trigger: "pledge_made", priority: 55,
    blurb: "A promise is a gift already. Thank them for it.",
    steps: [
      { type: "thank", label: "Call to thank them for the pledge", offsetDays: 2 },
      { type: "send",  label: "Send the pledge thank-you",         offsetDays: 5, starter: "thank_you" },
    ] },
  { key: "pledge_late", name: "Pledge installment late", trigger: "pledge_late", priority: 70,
    blurb: "A kind word, not a bill. Ask if anything has changed.",
    steps: [
      { type: "follow_up", label: "Call and ask how they are", offsetDays: 0 },
    ] },
  { key: "bigger_gift", name: "Interested in a bigger gift", trigger: "task_outcome", priority: 85,
    triggerFilters: { outcome: "bigger_gift" },
    blurb: "They said so. Visit, show them the plan, then ask.",
    steps: [
      { type: "follow_up",    label: "Ask them for a visit",      offsetDays: 7 },
      { type: "send",         label: "Send what a bigger gift would do", offsetDays: 21, draft: "impact_report" },
      { type: "check_in_ask", label: "Make the ask",              offsetDays: 45, draft: "the_ask" },
    ] },
);
// DATES-1 — the two a development director asked for, both OFF until the
// org turns them on. Neither sends: the report step carries a draft she reads.
PRESETS.push(
  { key: "year_end_impact", name: "Year-end impact report", trigger: "yearly_date", priority: 45,
    triggerFilters: { month: 12, day: 1, who: "everyone" },
    blurb: "Every December 1, show them what this year's giving did.",
    steps: [
      { type: "send", label: "Send the impact report", offsetDays: 0, draft: "impact_report" },
    ] },
  { key: "birthday_card", name: "Birthday card", trigger: "birthday", priority: 35,
    triggerFilters: { daysBefore: 7 },
    blurb: "A week before their birthday, so the card arrives on time.",
    steps: [
      { type: "send", label: "Mail a birthday card", offsetDays: 0 },
    ] },
);
// JOURNEYS-5 — three lifecycle journeys, offered first, beside "Create a
// journey". Every step is a draft (a starter: her own saved copy of that
// email, written for review when the step opens) or a task she does herself.
// All arrive OFF. `giftBand` keeps a step only for a first gift in that band,
// so each person gets one of the three thank-yous; `askLastGift` names their
// last gift on the step ("Ask for $250, what they gave last time").
PRESETS.push(
  { key: "new_donor_welcome", name: "New donor welcome", trigger: "first_gift", priority: 50, lifecycle: true,
    blurb: "A thank-you within two days, a story of what the gift did at three weeks, an invitation at two months.",
    steps: [
      { type: "send",      label: "Send the thank-you",                  offsetDays: 2,  starter: "first_gift_welcome" },
      { type: "send",      label: "Send a story of what their gift did", offsetDays: 21, starter: "impact_report" },
      { type: "follow_up", label: "Send the invitation",                 offsetDays: 60, starter: "event_invitation" },
    ] },
  { key: "first_gift_by_amount", name: "First gift thank-you by amount", trigger: "first_gift", priority: 55, lifecycle: true,
    blurb: "A call for $250 and up, a handwritten note for $100 to $249, an email for less.",
    steps: [
      { type: "thank", label: "Call to say thank you",              offsetDays: 2, giftBand: { minCents: 25000 } },
      { type: "send",  label: "Write a handwritten thank-you note", offsetDays: 2, giftBand: { minCents: 10000, maxCents: 24999 } },
      { type: "send",  label: "Send the thank-you email",           offsetDays: 2, giftBand: { maxCents: 9999 }, starter: "thank_you" },
    ] },
  { key: "lapsed_comeback", name: "Bring back a lapsed donor", trigger: "lapsed", priority: 45, lifecycle: true,
    blurb: "A personal note, a story a month later, then an ask for what they gave last.",
    steps: [
      { type: "send",         label: "Write them a personal note",       offsetDays: 0 },
      { type: "send",         label: "Send a story of what giving did",  offsetDays: 30, starter: "impact_report" },
      { type: "check_in_ask", label: "Ask for what they gave last time", offsetDays: 60, askLastGift: true },
    ] },
);
export const LIFECYCLE_PRESET_KEYS = PRESETS.filter(p => p.lifecycle).map(p => p.key);

// ── JOURNEYS-5 · A STEP FOR ONE SIZE OF GIFT ─────────────────────────────
// A band is cents, both ends included; a step with no band is for everyone.
export function sanitizeGiftBand(b) {
  if (!b || typeof b !== "object") return null;
  const out = {};
  const min = Number(b.minCents), max = Number(b.maxCents);
  if (Number.isInteger(min) && min > 0) out.minCents = min;
  if (Number.isInteger(max) && max > 0) out.maxCents = max;
  if (out.minCents && out.maxCents && out.minCents > out.maxCents) return null;
  return out.minCents || out.maxCents ? out : null;
}
export const inGiftBand = (band, cents) => !band
  || (Number.isFinite(cents) && (!band.minCents || cents >= band.minCents) && (!band.maxCents || cents <= band.maxCents));
// The steps one person gets for a gift of `cents`. An unknown amount keeps
// only the steps every gift gets: a banded step is never guessed into.
export const stepsForGift = (steps = [], cents = null) =>
  steps.filter(s => !s.giftBand || (Number.isFinite(cents) && inGiftBand(s.giftBand, cents)));
const bandDollars = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
export function giftBandWords(band) {
  if (!band) return "";
  // A top of $249.99 is said the way a person says it: "$100 to $249".
  const top = c => (c % 100 === 99 ? bandDollars(c - 99) : bandDollars(c));
  if (band.minCents && band.maxCents) return `for a gift of ${bandDollars(band.minCents)} to ${top(band.maxCents)}`;
  if (band.minCents) return `for a gift of ${bandDollars(band.minCents)} or more`;
  return `for a gift under ${bandDollars(band.maxCents + 1)}`;
}
// The label on the Thread for an ask that names their last gift.
export function askLastGiftLabel(label, lastGiftCents) {
  return Number(lastGiftCents) > 0 ? `Ask for ${bandDollars(Number(lastGiftCents))}, what they gave last time` : label;
}
// How many touches one person gets: the banded steps are one touch between them.
export function touchCount(steps = []) {
  const banded = steps.filter(s => s && s.giftBand);
  return steps.length - banded.length + (banded.length ? 1 : 0);
}
export const PRESET_KEYS = PRESETS.map(p => p.key);
export const presetByKey = k => PRESETS.find(p => p.key === k) || null;

// ── DRAFTS, AND WHY EVERY ONE OF THEM STILL NEEDS A PERSON ───────────────
// AUTO-1: the one exception is an email step an owner or admin turned on to
// send itself, for words staff saved (routes/crm.js, journey_auto_steps). The
// catalogue below never carries that: it is a switch on the org, not a step key.
// A draft is words Steward writes for her to read. It is not a send and it
// never becomes one: the step is still a thread, the thread still closes on a
// logged human action, and `requiresConfirmation` is true for EVERY step that
// carries a draft. This constant exists so the guard can assert the property
// over the whole catalogue rather than step by step.
export const DRAFT_KINDS = ["impact_report", "event_invitation", "the_ask", "thank_you"];
// EMAIL-1 — a step's draft may instead name one of the org's email templates:
// `template:<id>`. When the step opens, the template's subject and words (as
// text, with the person's name in them) become a draft in the review queue.
// It is still a draft: a person reads it and sends it. Whether the id is one
// of THIS org's templates is checked by the server, which can see the table.
const TEMPLATE_DRAFT_RE = /^template:([A-Za-z0-9_-]{1,64})$/;
export const templateIdOfDraft = d => { const m = TEMPLATE_DRAFT_RE.exec(String(d || "")); return m ? m[1] : null; };
export const isKnownDraft = d => DRAFT_KINDS.includes(d) || !!templateIdOfDraft(d);

// ── FIX-5 · HOW A STEP'S TIMING IS EXPRESSED, AND WHAT IS STORED ──────────
// "Fourteen days after the trigger" and "two weeks after the previous step"
// are two ways of saying a thing, and a fundraiser says whichever one the step
// actually is: the thank-you call is three days after the gift, and the
// follow-up is a fortnight after the call, not day seventeen.
//
// BUT THE ENGINE KEEPS ONE NUMBER. `offsetDays` is days from the trigger,
// full stop, because that is what plan dates are computed from and a second
// unit would be a second source of truth for a date. So timing is INPUT and
// `offsetDays` is DERIVED: `resolveTiming` turns what she said into the one
// number, and the `timing` object is stored alongside so the screen can show
// her back the words she chose rather than an arithmetic result.
//
// A month is 30 days here. It is a plan's spacing, not an invoice's due date,
// and "month 3" on a cultivation timeline has never meant the 3rd.
export const TIMING_UNITS = [
  { key: "days",   label: "days",   days: 1 },
  { key: "weeks",  label: "weeks",  days: 7 },
  { key: "months", label: "months", days: 30 },
];
export const TIMING_FROM = [
  { key: "trigger",  label: "after the trigger" },
  { key: "previous", label: "after the previous step" },
];
const unitDays = k => (TIMING_UNITS.find(u => u.key === k) || TIMING_UNITS[0]).days;

// What one step's timing means, given the step before it. Returns the timing as
// it will be stored AND the offsetDays it resolves to. A first step can only be
// "after the trigger" — there is no previous step for it to follow, and reading
// "after the previous step" on step one would be reading nothing.
export function resolveTiming(raw = {}, prevOffsetDays = null) {
  const t = raw && typeof raw.timing === "object" && raw.timing ? raw.timing : null;
  const hasPrev = Number.isInteger(prevOffsetDays);
  if (!t) {
    // No timing given: the step is whatever `offsetDays` says, expressed in
    // days from the trigger. Every journey stored before FIX-5 lands here, so
    // an old journey opens with correct words rather than blank controls.
    const off = Math.max(0, Math.round(Number(raw.offsetDays) || 0));
    return { timing: { from: "trigger", value: off, unit: "days" }, offsetDays: off };
  }
  const unit = TIMING_UNITS.some(u => u.key === t.unit) ? t.unit : "days";
  const from = hasPrev && t.from === "previous" ? "previous" : "trigger";
  const value = Math.max(0, Math.round(Number(t.value) || 0));
  const span = value * unitDays(unit);
  const offsetDays = from === "previous" ? prevOffsetDays + span : span;
  return { timing: { from, value, unit }, offsetDays };
}

// The words under a node: "Day 3", "Week 2", "Month 12" when it hangs off the
// trigger, and "+2 weeks" when it hangs off the step before it. Built from the
// timing so a retimed step relabels itself and cannot disagree with its date.
export function timingWord(timing = {}, offsetDays = 0) {
  const value = Math.max(0, Math.round(Number(timing.value) || 0));
  const unit = TIMING_UNITS.find(u => u.key === timing.unit) || TIMING_UNITS[0];
  if (timing.from === "previous") {
    if (!value) return "Same day";
    return `+${value} ${value === 1 ? unit.label.replace(/s$/, "") : unit.label}`;
  }
  return dayWord(offsetDays);
}

// FIX-67 item 5 (FIX-67-F8) · DAY N IS N DAYS AFTER THE START. FLOWS-4 called the start Day 1, so a step two days in
// read "Day 3" while the builder's own timing said "2 days after the start", and the fleet read "a step labelled Day 3
// runs at 2 days". The start is "Same day" (day 0), a step `offsetDays` after it is Day offsetDays, and Day N falls on
// start + N. One helper for the label (dayWord, which the builder and the server both read) and the date
// (dayOfJourney), so they cannot disagree. Stored offsets are unchanged, so no running journey moves a day: only the
// label now says the offset it always ran at. Weeks and months stay counts of time ("Week 2" is two weeks in).
export function dayNumber(offsetDays) {
  return Math.max(0, Math.round(Number(offsetDays) || 0));
}
export function dayOfJourney(startIso, n) {
  const [y, m, d] = String(startIso || "").slice(0, 10).split("-").map(Number);
  if (!y || !m || !d || !(Number(n) >= 0)) return null;
  return new Date(Date.UTC(y, m - 1, d + Math.round(Number(n)))).toISOString().slice(0, 10);
}
export function dayWord(offsetDays) {
  const d = Math.max(0, Math.round(Number(offsetDays) || 0));
  if (d === 0) return "Same day";
  if (d < 14) return `Day ${dayNumber(d)}`;
  if (d < 45) return `Week ${Math.round(d / 7)}`;
  return `Month ${Math.round(d / 30)}`;
}

// The one-line description under a journey's name. Not a second name and not a
// paragraph: one sentence a person reads in a row without opening it.
export function sanitizeDescription(s) {
  return String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, 200);
}
// A step's private note. Longer, because it is where "she hates the phone" goes.
export function sanitizeNote(s) {
  return String(s == null ? "" : s).replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 500);
}

// TRUE FOR EVERY STEP, DRAFT OR NOT. It is not a per-step setting an org can
// turn off — it is what a journey step IS. A function rather than a constant
// so a caller reads it as a question about the step it is holding.
export function requiresConfirmation(/* step */) {
  return true;
}

// Every step in the catalogue, flattened — what a guard walks.
export function allPresetSteps() {
  const out = [];
  for (const p of PRESETS) for (const s of p.steps) out.push({ preset: p.key, ...s });
  return out;
}

// ── VALIDATION ────────────────────────────────────────────────────────────
// Delegates the STEP rules to planShape.validateTemplate — there is one set
// of rules about what a step may be, and a journey does not get its own — and
// adds only what a journey has that a plan does not.
export function validateJourney(input = {}) {
  // FIX-5 — TIMING IS RESOLVED BEFORE THE STEPS ARE VALIDATED. A step that says
  // "two weeks after the previous step" has to become a number of days from the
  // trigger before planShape can check the ordering rule, or every relative
  // step would read as offset 14 and the second one would look like it goes
  // backwards. Resolved left to right, because "the previous step" means the
  // one already resolved.
  const rawSteps = Array.isArray(input.steps) ? input.steps : [];
  const timed = [];
  let prev = null;
  for (const s of rawSteps) {
    const r = resolveTiming(s, prev);
    timed.push({ ...s, offsetDays: r.offsetDays, timing: r.timing });
    prev = r.offsetDays;
  }

  const base = validateTemplate({ name: input.name, steps: timed });
  const errors = [...base.errors];

  const trigger = String(input.trigger || "").trim();
  if (!TRIGGER_KEYS.includes(trigger)) {
    errors.push({ field: "trigger",
      message: `A journey needs a trigger, one of: ${TRIGGER_KEYS.join(", ")}.` });
  }

  const t = triggerByKey(trigger);
  let amountCents = null;
  if (t && t.needsAmount) {
    amountCents = Number(input.amountCents);
    if (!Number.isInteger(amountCents) || amountCents <= 0) {
      errors.push({ field: "amountCents",
        message: "Set the amount that counts as a big gift for your organization. There is no universal figure and Steward will not pick one for you." });
    }
  } else if (t && t.gift && input.amountCents !== undefined && input.amountCents !== null && input.amountCents !== "") {
    // PARITY-1 Part D — any gift trigger may carry a floor. Optional here.
    const a = Number(input.amountCents);
    if (Number.isInteger(a) && a > 0) amountCents = a;
  }
  // PARITY-1 Part D — what narrows a trigger beyond its amount. A fund and a
  // campaign only mean something on a gift; the group only on "joins a group".
  const rawF = input.triggerFilters && typeof input.triggerFilters === "object" ? input.triggerFilters : {};
  const triggerFilters = {};
  const idOf = v => (v === undefined || v === null || v === "" ? null : String(v).trim().slice(0, 80) || null);
  if (t && t.gift) {
    if (idOf(rawF.fundId)) triggerFilters.fundId = idOf(rawF.fundId);
    if (idOf(rawF.campaignId)) triggerFilters.campaignId = idOf(rawF.campaignId);
  }
  // JOURNEYS-3 — an hours journey may watch one milestone; none means any.
  if (t && t.needsHours && rawF.hours !== undefined && rawF.hours !== null && rawF.hours !== "") {
    const h = Number(rawF.hours);
    if (HOUR_MILESTONES.includes(h)) triggerFilters.hours = h;
    else errors.push({ field: "triggerFilters.hours", message: `Pick one of the milestones: ${HOUR_MILESTONES.join(", ")} hours.` });
  }
  // JOURNEYS-4 — a task-outcome journey names the outcome it watches.
  if (t && t.needsOutcome) {
    const o = String(rawF.outcome || "").trim();
    if (TASK_OUTCOME_KEYS.includes(o)) triggerFilters.outcome = o;
    else errors.push({ field: "triggerFilters.outcome", message: "Pick the outcome this journey watches for." });
  }
  if (t && t.needsGroup) {
    if (idOf(rawF.groupId)) triggerFilters.groupId = idOf(rawF.groupId);
    else errors.push({ field: "triggerFilters.groupId", message: "Pick the group this journey watches." });
  }
  // DATES-1 · a date every year: the month and day, and who it starts for.
  if (t && t.needsDate) {
    const m = Number(rawF.month), d = Number(rawF.day);
    if (validMonthDay(m, d)) { triggerFilters.month = m; triggerFilters.day = d; }
    else errors.push({ field: "triggerFilters.month", message: "Pick the month and day it starts on every year." });
    const who = YEARLY_AUDIENCE_KEYS.includes(rawF.who) ? rawF.who : "everyone";
    triggerFilters.who = who;
    if (who === "group") {
      if (idOf(rawF.groupId)) triggerFilters.groupId = idOf(rawF.groupId);
      else errors.push({ field: "triggerFilters.groupId", message: "Pick the group it starts for." });
    }
    if (who === "stage") {
      const st = String(rawF.stage || "").trim().slice(0, 80);
      if (st) triggerFilters.stage = st;
      else errors.push({ field: "triggerFilters.stage", message: "Pick the stage it starts for." });
    }
  }
  // DATES-1 · a birthday journey may start some days before the birthday.
  if (t && t.key === "birthday" && rawF.daysBefore !== undefined && rawF.daysBefore !== null && rawF.daysBefore !== "") {
    const n = Number(rawF.daysBefore);
    if (Number.isInteger(n) && n >= 0 && n <= BIRTHDAY_LEAD_MAX) { if (n) triggerFilters.daysBefore = n; }
    else errors.push({ field: "triggerFilters.daysBefore", message: `Start it from 0 to ${BIRTHDAY_LEAD_MAX} days before their birthday.` });
  }
  if (t && t.key === FIELD_DATE) Object.assign(triggerFilters, cleanFieldDate(rawF, errors));   // FIX-116: which date, how long before, how often

  let priority = input.priority === undefined || input.priority === null
    ? PRIORITY_DEFAULT : Number(input.priority);
  if (!Number.isInteger(priority) || priority < PRIORITY_MIN || priority > PRIORITY_MAX) {
    errors.push({ field: "priority",
      message: `Priority must be a whole number from ${PRIORITY_MIN} to ${PRIORITY_MAX}. The higher one wins when a donor qualifies for two.` });
    priority = PRIORITY_DEFAULT;
  }

  // The draft kind, per step, checked here because planShape does not know
  // about drafts. An unknown kind is refused rather than ignored: a step that
  // silently loses its draft is a step that quietly asks her to write it.
  const steps = base.steps.map((s, i) => {
    const raw = timed[i] || {};
    const draft = raw.draft == null || raw.draft === "" ? null : String(raw.draft);
    if (draft && !isKnownDraft(draft)) {
      errors.push({ field: `steps.${i}.draft`,
        message: `Step ${i + 1} names a draft Steward does not write: ${draft}.` });
    }
    // `ownerMode` defaults to the relationship owner, which is the answer in
    // almost every case and the one the brief names.
    const ownerMode = raw.ownerMode === "specific" ? "specific" : "relationship_owner";
    // FIX-5 — the timing as she expressed it, carried through. `base.steps` has
    // already thrown everything but type/label/offsetDays away, so the words
    // have to come back from the resolved copy rather than from base.
    const timing = i === 0 && raw.timing && raw.timing.from === "previous"
      ? { ...raw.timing, from: "trigger" } : (raw.timing || { from: "trigger", value: s.offsetDays, unit: "days" });
    // JOURNEYS-5 — a step for one size of gift, and an ask that names their last gift.
    const giftBand = sanitizeGiftBand(raw.giftBand);
    return { ...s, timing, note: sanitizeNote(raw.note),
             ...(giftBand ? { giftBand } : {}), ...(raw.askLastGift === true ? { askLastGift: true } : {}),
             draft: isKnownDraft(draft) ? draft : null, ownerMode,
             ownerId: ownerMode === "specific" ? (raw.ownerId || null) : null,
             ownerName: ownerMode === "specific" ? sanitizeLabel(raw.ownerName) : "" };
  });

  return { ok: errors.length === 0, name: base.name, description: sanitizeDescription(input.description),
           trigger, amountCents, priority, steps, triggerFilters, exclusive: input.exclusive === true,
           audience: validateAudience(input.audience), errors };
}

// ── JOURNEYS-3 · ONE TOUCH A WEEK, ACROSS EVERY JOURNEY ──────────────────
// A person may be in several journeys at once. Their steps are spaced so that
// no two steps from DIFFERENT journeys fall within `gapDays` of each other
// (7 by default, set in Journey settings). A journey's own steps keep the
// spacing she wrote for them.
//
// HOW IT IS DECIDED. Open steps never move (someone may already be on them).
// Then the journeys are placed highest priority first (a tie goes to the one
// they entered first): each pending step keeps its date unless a step from
// another journey is already within the gap, in which case it moves to the
// first day the gap allows, and every later step of its own journey moves no
// earlier than it. So the higher-ranked journey goes first and the other
// step waits for the next open week, and each move carries the reason.
//
// FIX-116 · A step may carry `latest`, the last day it is any use: a call to
// remind her of a visit can't wait until the visit. When making room would
// push it past that day it keeps the day it has, and the other journey's steps
// (placed after it) are the ones that make room.
//
// `plans`: [{ id, name, priority, appliedOn, steps: [{ id, seq, dueDate, status, latest? }] }]
// Returns [{ stepId, planId, from, to, becausePlanId, becauseName }].
export const TOUCH_GAP_DEFAULT = 7, TOUCH_GAP_MIN = 1, TOUCH_GAP_MAX = 60;
const dayNum = d => { const [y, m, dd] = String(d).slice(0, 10).split("-").map(Number); return Math.round(Date.UTC(y, m - 1, dd) / 86400000); };
const dayStr = n => new Date(n * 86400000).toISOString().slice(0, 10);
export function spaceTouches(plans = [], gapDays = TOUCH_GAP_DEFAULT) {
  const gap = Math.max(TOUCH_GAP_MIN, Math.min(TOUCH_GAP_MAX, Number(gapDays) || TOUCH_GAP_DEFAULT));
  const placed = [];   // { day, planId, name }
  for (const p of plans) for (const s of p.steps || []) {
    if (s.status === "open" && s.dueDate) placed.push({ day: dayNum(s.dueDate), planId: p.id, name: p.name });
  }
  const order = plans.slice().sort((a, b) =>
    (Number(b.priority) || 0) - (Number(a.priority) || 0)
    || String(a.appliedOn || "").localeCompare(String(b.appliedOn || ""))
    || String(a.id).localeCompare(String(b.id)));
  const moves = [];
  for (const p of order) {
    const steps = (p.steps || []).slice().sort((a, b) => Number(a.seq) - Number(b.seq));
    let floor = null;
    for (const s of steps) {
      if (s.status === "open" && s.dueDate) { floor = dayNum(s.dueDate); continue; }
      if (s.status !== "pending" || !s.dueDate) continue;
      let day = dayNum(s.dueDate);
      if (floor != null && day < floor) day = floor;
      let because = null;
      for (let guard = 0; guard < 400; guard++) {
        const clash = placed.find(x => x.planId !== p.id && Math.abs(x.day - day) < gap);
        if (!clash) break;
        because = because || clash;
        day = Math.max(day, clash.day + gap);
      }
      if (s.latest && day > dayNum(s.latest)) { day = dayNum(s.dueDate); because = null; }
      if (day !== dayNum(s.dueDate)) {
        moves.push({ stepId: s.id, planId: p.id, from: String(s.dueDate).slice(0, 10), to: dayStr(day),
                     becausePlanId: because ? because.planId : null, becauseName: because ? because.name : null });
      }
      placed.push({ day, planId: p.id, name: p.name });
      floor = day;
    }
  }
  return moves;
}
// The line written on the step and on the timeline when a step moves.
export function movedSentence(move, journeyName) {
  return move.becauseName
    ? `"${journeyName}" moved to ${move.to} because "${move.becauseName}" has a touch that week and goes first.`
    : `"${journeyName}" moved to ${move.to} to keep it after the step before it.`;
}

// ── WHICH JOURNEY WINS ───────────────────────────────────────────────────
// Given the journeys a donor qualifies for, the one that should run. Highest
// priority; a tie is broken by the LOWER id so the answer is stable and two
// servers deciding at the same moment agree.
export function winningJourney(candidates = []) {
  const list = candidates.filter(Boolean);
  if (!list.length) return null;
  return list.slice().sort((a, b) => {
    const p = Number(b.priority || 0) - Number(a.priority || 0);
    return p !== 0 ? p : String(a.id || "").localeCompare(String(b.id || ""));
  })[0];
}

// Should an incoming journey REPLACE the plan a donor is already in? Only if
// it outranks it. Equal priority does not replace — being in a journey is a
// commitment somebody may already have acted on, and shuffling a donor between
// two equally good journeys helps nobody.
export function shouldReplace(current, incoming) {
  if (!current) return true;
  if (!incoming) return false;
  return Number(incoming.priority || 0) > Number(current.priority || 0);
}

// The reason, written down, in words a person reads in the timeline. This is
// the sentence stored on the replaced plan AND logged on the donor, so the
// record and the screen cannot disagree about why somebody moved.
export function replacementReason(current, incoming) {
  return `Moved from "${current}" to "${incoming}" because "${incoming}" takes priority.`;
}

// ── THE SENTENCES ────────────────────────────────────────────────────────
// "7 touches over 7 months. Nothing is sent without you." — built, not typed,
// so it cannot drift from the steps it describes.
// POLISH-7 (W-1108-Atlas-11X): the span is computed here once, from the
// steps, and every screen (the list, the template chooser, the builder) reads it.
export function journeySpan(steps = []) {
  if (!steps.length) return "";
  const last = Math.max(...steps.map(s => Number(s.offsetDays ?? s.offset_days) || 0));
  return last < 45 ? countLabel(Math.max(1, Math.round(last / 7)), "week") : countLabel(Math.round(last / 30), "month");
}
// FIX-67 item 5 (FIX-67-F8): the card said "1 touch" (touchCount: the gift-size steps are one touch between them) while
// the builder said "3 touches over 1 week" (its own steps.length). Both now read this one schedule line: every step,
// and when some steps are one per size of gift, how many each person gets.
export function touchesWords(steps = []) {
  const list = Array.isArray(steps) ? steps : [];
  if (!list.length) return "";
  const banded = list.filter(s => s && s.giftBand).length;
  const each = touchCount(list);
  const head = `${countLabel(list.length, "touch", "touches")} over ${journeySpan(list)}.`;
  if (banded < 2) return head;
  return `${head} ${banded === list.length ? "One is" : `${banded} of them are one`} for each size of gift, so each person gets ${countLabel(each, "touch", "touches")}.`;
}
export function touchesSentence(steps = []) {
  const w = touchesWords(steps);
  return w ? `${w} Nothing is sent without you.` : "No steps yet.";
}

export { MAX_STEPS, MAX_OFFSET_DAYS, sanitizeName, sanitizeLabel };

// HONEST-13 item 4 (fleet: "Turn it on" worked on a journey whose first step was empty). A STEP NOBODY FILLED IN KEEPS A
// JOURNEY OFF. A step is empty when it has no name, or when it is the builder's own new step exactly as it was added:
// still called "New step", with no note and no draft. The server asks this of the saved steps before a journey may run
// (journeyCannotRun), and the screen asks it of the steps in front of her, so a name she cleared and has not saved
// counts as empty too. Returns the sentence that says why, or null.
export const NEW_STEP_LABEL = "New step";
export function emptyStepWhy(steps) {
  const list = Array.isArray(steps) ? steps : [];
  if (!list.length) return "This journey has no steps yet. Add one, save the journey, then turn it on.";
  const i = list.findIndex(s => {
    const label = String((s && s.label) || "").trim();
    return !label || (label === NEW_STEP_LABEL && !String(s.note || "").trim() && !s.draft);
  });
  return i < 0 ? null : `Step ${i + 1} is empty. Say what happens in it, save the journey, then turn it on.`;
}
