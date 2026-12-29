// server/majorGifts/journeySince.js · FIX-242. THE JOURNEY STEPS OPENED BY A JOURNEY THAT STARTED SINCE A MOMENT.
//
// The note after a meeting (server/outreach/meetingNote.js) must not answer a step the meeting's own gift has just set off.
// Handed over through the outbox's deps (plans.js). Call both with the person's journey turn held (personLock "journey").
"use strict";
const { query, run } = require("../db/query");

// [{ stepId, threadId }] of the open steps of journeys started at `at` or later.
const openSince = (orgId, donorId, at) => query(
  `SELECT s.id AS "stepId", s.thread_id AS "threadId" FROM cultivation_plan_steps s JOIN cultivation_plans p ON p.id = s.plan_id
    WHERE p.org_id=? AND p.donor_id=? AND s.status='open' AND s.thread_id IS NOT NULL AND p.created_at >= ?::timestamptz`, [orgId, donorId, at]);

// Its turn comes after the step a person put in its place, as when it finds the person's one open step taken.
const waitItsTurn = (orgId, stepId) => run(`UPDATE cultivation_plan_steps SET status='pending', thread_id=NULL WHERE id=? AND org_id=? AND status='open'`, [stepId, orgId]);

module.exports = { journeyStepsSince: openSince, journeyStepWaits: waitItsTurn };
