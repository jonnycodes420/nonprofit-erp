// server/orgs/comeBack.js · FIX-203. AN ORGANIZATION COMES BACK FROM THE ARCHIVE.
//
// restore() is the press: it wakes the organization and writes the sleep down in one transaction, then queues the job.
// comeBack() is the job. In this order, and nothing automatic goes out, is posted or starts until its last line:
//   1. read the payment companies, so every gift made meanwhile is here once
//   2. read QuickBooks, which then finds those gifts already here
//   3. read the email tool: who unsubscribed there, before anything is sent to it
//   4. after a long sleep, put away what piled up (server/outreach/putAway.js, server/pledges/putAway.js), so nobody gets months of old email
//   5. caught_up_at
// A company that can't be read keeps its own alert and never holds up the rest. Every step is safe to run again, and the queue
// never runs two jobs with one key, so there is one catch-up at a time.
"use strict";
const { query, withTransaction, queryTx } = require("../../db");
const { newId } = require("../shared/newId");
const A = require("./asleep");
const JQ = require("../jobs/jobQueue");

// What piled up, put away: each product registers its own part here. Every one is safe to run again.
const parts = new Map();
const register = (name, fn) => { parts.set(name, fn); };

const queue = orgId => JQ.enqueue({ name: "comeBack", orgId, key: `comeBack:${orgId}`, payload: { orgId }, priority: 2 });

async function restore(orgId, who) {
  const out = await withTransaction(async client => {
    const [o] = await queryTx(client, `SELECT id, timezone, archived_at FROM orgs WHERE id=? FOR UPDATE`, [orgId]);
    if (!o) return { changes: 0 };
    if (!o.archived_at) return { changes: 1 };
    const T = require("../../shared/numbers/orgTime"), slept = new Date(o.archived_at);
    const first = T.orgToday(o, slept), last = T.addDays(T.orgToday(o), -1);   // ORG_TZ_SEAM_OK
    await queryTx(client, `UPDATE orgs SET archived_at=NULL, archived_by=NULL WHERE id=?`, [orgId]);
    await queryTx(client, `INSERT INTO org_sleeps (id, org_id, slept_at, woke_at, first_day, last_day, long, created_by, created_by_name) VALUES (?,?,?,NOW(),?,?,?,?,?)`,
      [newId("slp"), orgId, o.archived_at, first, last < first ? null : last, Date.now() - slept.getTime() >= A.LONG_DAYS * 86400000, who.id, who.name]);
    return { changes: 1, woke: true };
  });
  // Asked for again by the hourly look when this is lost.
  if (out.woke) await queue(orgId).catch(e => console.error(`[come-back] ${orgId} not queued, the hourly look asks again:`, e.message));
  return out;
}

async function comeBack(orgId, deps) {
  // More than one is open when it was archived again before the last catch-up ended: one catch-up is for them all.
  const [z] = await query(`SELECT bool_or(long) AS long, MAX(woke_at) AS woke_at, MAX(last_day)::text AS last_day FROM org_sleeps WHERE org_id=? AND caught_up_at IS NULL`, [orgId]);
  if (!z || !z.woke_at || await A.isAsleep(query, orgId)) return { done: false };
  const tried = async (what, fn) => { try { await fn(); } catch (e) { console.error(`[come-back] ${orgId} ${what}:`, e.message); } };
  await tried("payments", () => deps.processGivingSources({ orgId }));
  await tried("quickbooks", () => deps.processQboAutoRead(orgId, { catchingUp: true }));
  await tried("email tool", () => deps.processEmailMarketing(orgId, { catchingUp: true }));
  if (z.long) for (const put of parts.values()) await put(orgId, { wokeAt: z.woke_at, lastDay: z.last_day }, deps);
  // Archived again meanwhile: it isn't done, and the next Restore's catch-up is for this sleep too.
  const done = await query(`UPDATE org_sleeps z SET caught_up_at=NOW() FROM orgs o WHERE o.id=z.org_id AND ${A.AWAKE()} AND z.org_id=? AND z.caught_up_at IS NULL RETURNING z.id`, [orgId]);
  return { done: done.length > 0 };
}

// The hourly look: a job lost to a restart, or given up on, is asked for again.
async function sweep() {
  for (const { org_id } of await query(`SELECT DISTINCT z.org_id FROM org_sleeps z JOIN orgs o ON o.id=z.org_id WHERE z.caught_up_at IS NULL AND ${A.AWAKE()}`, [])) await queue(org_id);
}
module.exports = { register, restore, comeBack, sweep };
