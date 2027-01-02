#!/usr/bin/env node
// FIX-258 · JOURNEYS A SERVER STOP LEFT HALF MOVED, COUNTED.
//
// Run it BEFORE the Ship that carries FIX-258: the second count is people an automatic email may still reach although a person already
// finished the step. After that Ship the hourly check finishes those of the last two days, and no older one is emailed.
// A paused journey waits on purpose, so the third count leaves those out.
//
// READ ONLY: one read-only transaction, and there is no --apply. It prints counts, and nothing about anybody.
//
//   DATABASE_URL=… node scripts/ops/fix258-half-moved-readonly.js
"use strict";
const { Client } = require("pg");
const { PAUSED } = require("../../server/shared/journeyPaused");
if (!process.env.DATABASE_URL) { console.error("Set DATABASE_URL."); process.exit(1); }
const PEOPLE = `cultivation_plans p JOIN donors d ON d.id=p.donor_id AND d.org_id=p.org_id AND d.deleted_at IS NULL AND d.erased_at IS NULL`;
const ASK = {
  "steps finished by hand whose journey never moved on (an automatic email may still go)": `SELECT count(*) FROM ${PEOPLE} JOIN cultivation_plan_steps s ON s.plan_id=p.id AND s.status='open' LEFT JOIN threads t ON t.id=s.thread_id WHERE p.status='active' AND (t.id IS NULL OR t.closed_at < NOW()-INTERVAL '10 minutes')`,
  "  of those, with an automatic email still to go": `SELECT count(*) FROM ${PEOPLE} JOIN cultivation_plan_steps s ON s.plan_id=p.id AND s.status='open' LEFT JOIN threads t ON t.id=s.thread_id JOIN journey_sends j ON j.step_id=s.id AND j.status IN ('scheduled','failed') AND j.attempts<3 WHERE p.status='active' AND (t.id IS NULL OR t.closed_at < NOW()-INTERVAL '10 minutes')`,
  "journeys with steps left, none open, and nothing on the person's list (paused ones left out)": `SELECT count(*) FROM ${PEOPLE} WHERE p.status='active' AND NOT EXISTS (SELECT 1 FROM cultivation_templates ct WHERE ct.id=p.template_id AND ct.org_id=p.org_id AND ${PAUSED("ct")}) AND EXISTS (SELECT 1 FROM cultivation_plan_steps s WHERE s.plan_id=p.id AND s.status='pending') AND NOT EXISTS (SELECT 1 FROM cultivation_plan_steps s WHERE s.plan_id=p.id AND s.status='open') AND NOT EXISTS (SELECT 1 FROM threads t WHERE t.org_id=p.org_id AND t.donor_id=p.donor_id AND t.closed_at IS NULL)`,
  "next steps on a list that no journey step points to, matching one that waits": `SELECT count(DISTINCT t.id) FROM threads t JOIN cultivation_plans p ON p.org_id=t.org_id AND p.donor_id=t.donor_id AND p.status='active' JOIN cultivation_plan_steps s ON s.plan_id=p.id AND s.status='pending' AND s.label=t.next_step_label AND s.due_date=t.due_date WHERE t.closed_at IS NULL AND NOT EXISTS (SELECT 1 FROM cultivation_plan_steps x WHERE x.thread_id=t.id)`,
  "automatic emails that were being sent when the server stopped": `SELECT count(*) FROM journey_sends WHERE status='claimed' AND updated_at < NOW()-INTERVAL '10 minutes'`,
  "open email steps with no email scheduled and no draft": `SELECT count(*) FROM ${PEOPLE} JOIN cultivation_plan_steps s ON s.plan_id=p.id AND s.status='open' WHERE p.status='active' AND s.draft_kind LIKE 'template:%' AND NOT EXISTS (SELECT 1 FROM journey_sends j WHERE j.step_id=s.id) AND NOT EXISTS (SELECT 1 FROM milestone_drafts m WHERE m.org_id=s.org_id AND m.milestone_key='journey-step:'||s.id)`,
};
(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: /localhost|127\.0\.0\.1|\.internal/.test(process.env.DATABASE_URL) ? false : { rejectUnauthorized: false } });
  await c.connect(); await c.query("BEGIN TRANSACTION READ ONLY");
  for (const [what, sql] of Object.entries(ASK)) console.log(String((await c.query(sql)).rows[0].count).padStart(6), what);
  await c.query("ROLLBACK"); await c.end();
})().catch(e => { console.error("could not count:", e.message); process.exit(1); });
