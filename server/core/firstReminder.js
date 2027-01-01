// server/core/firstReminder.js · FIX-246. NOBODY IS REMINDED OF A PLEDGE THEY ONLY JUST MADE.
//
// A pledge confirmed after Monday's coffee was due that Monday, so on Tuesday the donor was emailed that no gift had come.
// Whatever its due date, nothing chases a pledge in the first 14 days after it is recorded: not the email to the donor
// (processPledgeReminders) and not the late-payment task for staff (processPledgeInstallmentReminders). It still reads
// overdue from its due date, and a person can still press Send reminder.
//
// Counted in the organization's own days, from the day the pledge was saved (created_at): recorded on Dec 29, the first
// can go on Jan 12. A pledge that has had a reminder carries on: this is only about the first.
"use strict";
const T = require("../../shared/numbers/orgTime");

const HOLD_DAYS = 14;
// The day it was recorded, and the first day anything may chase it. org: anything with a timezone.
const recordedOn = (createdAt, org) => (createdAt ? T.orgDayOf(new Date(createdAt), org) : null);
const firstDay = (createdAt, org) => { const d = recordedOn(createdAt, org); return d ? T.addDays(d, HOLD_DAYS) : null; };
const isTooNew = (createdAt, org, today) => { const d = firstDay(createdAt, org); return !!d && today < d; };
// The reminder pass's question: no reminder has gone, and it is too soon for the first.
const waits = (p, org, today) => !(Number(p.reminder_step) > 0) && isTooNew(p.created_at, org, today);

module.exports = { HOLD_DAYS, recordedOn, firstDay, isTooNew, waits };
