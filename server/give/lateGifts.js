// server/give/lateGifts.js · FIX-273, FIX-280. WHAT GIVING KNOWS OF A SILENCE: the monthly plans, and which connections can't be
// read. The rules that use it are in server/core/missedStep.js; this answers their questions.
"use strict";
const { query, run } = require("../../db");

// Plans of this connection that are paid past the day their open step is about.
const paidSteps = (orgId, sourceId) => query(
  `SELECT r.id AS plan_id, r.donor_id, r.missed_thread_id AS step_id, r.amount_cents::float8 AS cents, r.last_gift_on
     FROM giving_recurring r
    WHERE r.org_id = ? AND r.source_id = ? AND r.missed_thread_id IS NOT NULL AND r.status = 'active' AND (r.missed_for IS NULL OR r.expected_next > r.missed_for)`, [orgId, sourceId]);
// The plan lets go of a step that closed, so one somebody opens again stays open.
const letGo = (orgId, planIds) => run("UPDATE giving_recurring SET missed_thread_id = NULL WHERE org_id = ? AND id = ANY(?::text[])", [orgId, planIds]);
// A person has one open step, so a second plan missed meanwhile was only marked. It is judged again at its next whole read.
const judgeAgain = (orgId, donorIds) => run("UPDATE giving_recurring SET status = 'active', missed_for = NULL, updated_at = NOW() WHERE org_id = ? AND donor_id = ANY(?::text[]) AND status = 'missed' AND missed_thread_id IS NULL", [orgId, donorIds]);
const hasPlan = async (orgId, sourceId, donorIds) => (await query("SELECT 1 FROM giving_recurring WHERE org_id=? AND source_id=? AND donor_id = ANY(?::text[]) LIMIT 1", [orgId, sourceId, donorIds])).length > 0;

// The connections that send their own gifts and hold a plan that could be late: nothing fetches them, so the clock asks.
const sendTheirOwn = orgId => query(
  `SELECT DISTINCT s.org_id, s.id FROM giving_sources s JOIN giving_recurring r ON r.source_id = s.id AND r.status='active'
    WHERE ${require("../orgs/asleep").CAUGHT_UP_ORG("s.org_id")} AND s.status='active' AND s.provider LIKE 'custom-%' AND (?::text IS NULL OR s.org_id = ?)`, [orgId, orgId]);

// Every connection that is on, with what says whether it can be read (server/core/missedStep.js blind).
// One somebody disconnected isn't here.
async function maybeBlind(q, orgId) {
  const rows = await q(`SELECT s.id, s.provider, s.display_name, s.status, s.config, s.last_synced_at, s.quiet_incident, s.sync_cursor IS NOT NULL AS half_read
                          FROM giving_sources s WHERE s.org_id = ? AND s.status <> 'disconnected'`, [orgId]);
  if (!rows.length) return rows;
  const { sourceLabel } = await import("../../shared/givingSources.js");
  return rows.map(s => ({ ...s, name: sourceLabel(s) }));
}
// Has this organization any connection at all? A column for a read that is made anyway, so one with none asks nothing more.
const HAS_SOURCES = "EXISTS (SELECT 1 FROM giving_sources s WHERE s.org_id = ? AND s.status <> 'disconnected')";

// The "stopped working" incident of a connection is over, and the next one is an incident of its own.
const quietOver = s => run("UPDATE giving_sources SET quiet_notified_at = NULL, quiet_incident = NULL, quiet_task_id = NULL, updated_at = NOW() WHERE id = ? AND org_id = ?", [s.id, s.org_id]);

require("../core/missedStep").register({ paidSteps, letGo, judgeAgain, hasPlan, sendTheirOwn, maybeBlind, HAS_SOURCES, quietOver, ...require("./sourceChecked") });
