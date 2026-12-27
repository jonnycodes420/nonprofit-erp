// server/give/onlinePerson.js · FIX-93. WHO MONEY THAT ARRIVED ONLINE BELONGS TO.
//
// Fleet: a donor in the Trash gave $15 a month and $20 once with the same email, and neither gift showed anywhere. Each
// webhook looked the person up by email in its own words; none asked whether they were in the Trash, and all of them used
// ILIKE, where "_" matches any letter, so jo_lee@ could land on joxlee@.
//
// Every door that money from Stripe comes in by asks here now:
//   liveByEmail  the person on file with exactly this address: not in the Trash, not erased; the oldest of two. A record
//                merged into another answers with the one that was kept.
//   personFor    that person, or a new one, under the one per-email lock, so two events of one new plan make one person.
//   planOwner    who a plan's next charge belongs to: its own person, or what is known about one she can't see.
//   planPerson   the same, and when that person is in the Trash or erased, the plan moves to the live one in the same step.
//
// It NEVER brings anybody back from the Trash and never changes their record: that is hers to do (server/donors/trashTwin.js
// asks her). Of an erased person it says nothing: no name, no address and no line about where the plan was.
"use strict";
const { query, run, withAdvisoryLock, withTransaction, queryTx, runTx } = require("../../db");
const { newId } = require("../shared/newId");

const SYS = { id: "system:stripe-webhook", name: "Stripe (online)" };
const norm = e => String(e || "").trim().toLowerCase();
const LIVE = "deleted_at IS NULL AND erased_at IS NULL";
const lockOf = (orgId, email) => `donor:${orgId}:${norm(email)}`;

async function liveByEmail(orgId, email, q = query) {
  const e = norm(email);
  if (!e) return null;
  const [hit] = await q(`SELECT id, name, email FROM donors WHERE org_id = ? AND ${LIVE} AND LOWER(TRIM(email)) = ? ORDER BY created_at ASC NULLS LAST, id LIMIT 1`, [orgId, e]);
  if (hit) return hit;
  const [gone] = await q(`SELECT d.id FROM donors d JOIN donor_merges m ON m.org_id = d.org_id AND m.merged_id = d.id AND m.undone_at IS NULL
                           WHERE d.org_id = ? AND d.erased_at IS NULL AND LOWER(TRIM(d.email)) = ? ORDER BY m.created_at DESC LIMIT 1`, [orgId, e]);
  return gone ? keptOf(orgId, gone.id, q) : null;
}
// The live record a merged one went into, however many merges since; null when there is none.
async function keptOf(orgId, id, q = query) {
  for (let at = id, k = 0; k < 10; k++) {
    const [m] = await q("SELECT kept_id FROM donor_merges WHERE org_id = ? AND merged_id = ? AND undone_at IS NULL ORDER BY created_at DESC LIMIT 1", [orgId, at]);
    if (!m) return null;
    const [d] = await q(`SELECT id, name, email FROM donors WHERE id = ? AND org_id = ? AND ${LIVE}`, [m.kept_id, orgId]);
    if (d) return d;
    at = m.kept_id;
  }
  return null;
}

// Caller holds the lock.
async function findOrMake(orgId, { email, name, who }) {
  const found = await liveByEmail(orgId, email);
  if (found) return { ...found, created: false };
  const id = newId("d"), e = norm(email) || null, called = String(name || "").trim() || e || "Online donor";
  await run(`INSERT INTO donors (id, org_id, name, email, status, stage, total_giving, gift_count, created_by, created_by_name)
             VALUES (?,?,?,?,'active','steward',0,0,?,?)`, [id, orgId, called, e, who.id, who.name]);
  return { id, name: called, email: e, created: true };
}
const personFor = (orgId, { email, name, who = SYS }) => withAdvisoryLock(lockOf(orgId, email), () => findOrMake(orgId, { email, name, who }));

// { live: the person } or { live: null, trashed, email, name }. An erased person's name and address are gone, and stay gone.
async function planOwner(orgId, donorId) {
  const [d] = await query("SELECT id, name, email, deleted_at, erased_at FROM donors WHERE id = ? AND org_id = ?", [donorId, orgId]);
  if (d && !d.deleted_at && !d.erased_at) return { live: d };
  const kept = await keptOf(orgId, donorId);
  if (kept) return { live: kept };
  return d && !d.erased_at ? { live: null, trashed: true, email: norm(d.email) || null, name: d.name } : { live: null, trashed: false, email: null, name: null };
}

// The plan Steward already holds for a Stripe subscription, or null.
const planOf = async (orgId, subscriptionId) => (await query("SELECT id, donor_id, status FROM recurring_subscriptions WHERE stripe_subscription_id = ? AND org_id = ?", [subscriptionId, orgId]))[0] || null;

// The live person a plan's money lands on. `plan`: { id, donor_id }; `email` and `name`: what this event knows of them.
// `to`: the live person this charge is already on, when the event named one itself.
async function planPerson(orgId, plan, { email = null, name = null, to = null, who = SYS } = {}) {
  const own = await planOwner(orgId, plan.donor_id);
  if (own.live && own.live.id === plan.donor_id) return own.live;
  const e = own.email || norm(email) || null, called = own.name || name;
  return withAdvisoryLock(e ? lockOf(orgId, e) : `plan-person:${plan.id}`, async () => {
    // A sibling event may have moved it while this one waited.
    const [now] = await query(`SELECT d.id, d.name, d.email FROM recurring_subscriptions s JOIN donors d ON d.id = s.donor_id AND d.org_id = s.org_id
                                WHERE s.id = ? AND s.org_id = ? AND d.deleted_at IS NULL AND d.erased_at IS NULL`, [plan.id, orgId]);
    if (now) return now;
    const goes = own.live || (to ? { id: to } : await findOrMake(orgId, { email: e, name: called, who }));
    await movePlan(orgId, plan.id, plan.donor_id, goes.id, { trashed: !!own.trashed, who });
    return goes;
  });
}

// The plan, the history of its changes and any change waiting on the donor go together, or not at all. The gifts already on
// the other record stay there, and that record isn't touched.
async function movePlan(orgId, planId, fromId, toId, { trashed, who }) {
  const moved = await withTransaction(async c => {
    const [p] = await queryTx(c, `UPDATE recurring_subscriptions SET donor_id = ?, updated_at = NOW() WHERE id = ? AND org_id = ? AND donor_id = ?
                                   RETURNING id, amount, interval, status, stripe_subscription_id, stripe_customer_id`, [toId, planId, orgId, fromId]);
    if (!p) return null;
    await runTx(c, "UPDATE recurring_change_log SET donor_id = ? WHERE org_id = ? AND subscription_id = ?", [toId, orgId, planId]);
    await runTx(c, "UPDATE recurring_proposals SET donor_id = ? WHERE org_id = ? AND subscription_id = ? AND status = 'pending'", [toId, orgId, planId]);
    await runTx(c, `UPDATE donors SET stripe_subscription_id = ?, stripe_customer_id = COALESCE(?, stripe_customer_id),
                           stripe_subscription_status = CASE WHEN ? IN ('past_due','recovering') THEN 'past_due' WHEN ? = 'canceled' THEN 'canceled' ELSE 'active' END, updated_at = NOW() WHERE id = ? AND org_id = ?`,
      [p.stripe_subscription_id, p.stripe_customer_id, p.status, p.status, toId, orgId]);
    return p;
  });
  if (!moved) return;
  const TL = require("../donors/timelineLine");
  const plan = `${TL.lineMoney(Number(moved.amount) || 0)} ${TL.intervalWords(moved.interval)}`;
  await TL.timelineLine({ orgId, donorId: toId, actorId: who.id, actorName: who.name, key: `plan_moved:${planId}:${toId}`, metadata: { via: "recurring" },
    note: trashed ? `Gives ${plan}. The plan was on a record in the Trash, so it moved here with this charge.` : `Gives ${plan}.` });
  const [d] = await query("SELECT name FROM donors WHERE id = ? AND org_id = ?", [toId, orgId]);
  await require("../../middleware/auditTrail").insertAuditRow({ orgId, actorId: who.id, actorName: who.name, actorKind: "system", action: "moved a monthly plan",
    entityType: "donor", entityId: toId, entityLabel: d ? d.name : null, changes: { plan_id: planId }, before: null, after: null,
    summary: trashed ? `A ${plan} plan moved here from a record in the Trash, so its charges can be seen. The record in the Trash didn't change.` : `A ${plan} plan was put on this person, so its charges can be seen.`,
    recordCount: 1, method: null, path: null, status: null, ip: null }).catch(e => console.error("[plan] audit:", e.message));
}

module.exports = { liveByEmail, personFor, planOf, planOwner, planPerson, SYS };
