// server/money/finishGift.js · FIX-163. THE STEPS A SAVED GIFT STILL OWES, IN ONE PLACE.
//
// recordGift (server/boot/helpers-1.js) saves the gift first and then does what follows it, one statement after another: the
// donor role, the timeline line, the pledge payment it is, the renewal it is, the audit row. A deploy or a crash can end it
// after any of them. An import's gift is never written again (its key says it's in), so those steps were never done: a pledge
// that was paid still read as owed, and an overdue one goes on reminding the donor by itself.
//
//   donorToo, toldOnce, payInstallment   three of the steps, as recordGift takes them
//   unfinished                            which of these gifts were stopped before their last step
//   finish                                does what one of them is missing, and nothing it already has
//
// HOW A STOPPED GIFT IS TOLD FROM A FINISHED ONE. Its gift.recorded event isn't `ready`: that is recordGift's last word. Never
// from what is missing: a finished gift can rightly have paid no pledge.
"use strict";
const OUTBOX = require("../shared/outbox");
const { newId } = require("../shared/newId");
const { storedCentsOr0 } = require("./cents");

// BUILD-94 Part 2 — A VOLUNTEER WHO GIVES BECOMES A DONOR TOO, on the SAME record. "other" means "we do not know what they
// are": a gift answers that, so it is REPLACED rather than accumulated beside "donor".
const donorToo = (run, orgId, donorId) => run(
  `UPDATE donors
      SET person_types = CASE
            WHEN person_types IS NULL THEN '["donor"]'::jsonb
            WHEN person_types @> '["donor"]'::jsonb THEN person_types
            ELSE (person_types - 'other') || '["donor"]'::jsonb
          END,
          updated_at = NOW()
    WHERE id = ? AND org_id = ?`, [donorId, orgId]);

// ONE timeline entry for each gift, linked, with no copy of the amount: the screen reads the money off the gift.
async function toldOnce(run, { orgId, giftId, donorId, note, date, actorId, actorName, source }) {
  const id = newId("int");
  await run(
    `INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by,logged_by_name,gift_id,metadata)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [id, orgId, donorId, "gift", String(note || "").slice(0, 2000), date, actorId, actorName, giftId, source ? JSON.stringify({ via: source }) : null]);
  return id;
}

// The installment this gift pays, marked paid by it: the one she named, or the oldest unpaid one of exactly this amount on an
// open pledge. Answers { installmentId, pledgeId } or null. The pledge's own standing is worked out after it, by the caller.
async function payInstallment({ query, run }, { orgId, donorId, giftId, cents, pledgeId = null, namedId = null }) {
  const [inst] = namedId
    ? await query(
      `SELECT i.id, i.pledge_id FROM pledge_installments i
         JOIN pledges p ON p.id = i.pledge_id AND p.org_id = i.org_id
        WHERE i.org_id=? AND p.donor_id=? AND i.id=? AND i.paid_gift_id IS NULL AND p.status='open'`,
      [orgId, donorId, String(namedId)])
    : await query(
      `SELECT i.id, i.pledge_id FROM pledge_installments i
         JOIN pledges p ON p.id = i.pledge_id AND p.org_id = i.org_id
        WHERE i.org_id=? AND p.donor_id=? AND i.paid_gift_id IS NULL
          AND p.status='open' AND round(i.amount::numeric * 100)::bigint = ?
          AND (?::text IS NULL OR p.id = ?)
        ORDER BY i.due_date ASC, i.seq ASC LIMIT 1`,
      // GIFTS-1: a payment made against one pledge is applied to that
      // pledge's oldest unpaid installment, never another pledge's.
      [orgId, donorId, cents, pledgeId, pledgeId]);
  if (!inst) return null;
  const upd = await query(
    `UPDATE pledge_installments SET paid_gift_id=?, paid_at=NOW()
      WHERE id=? AND org_id=? AND paid_gift_id IS NULL RETURNING id`, [giftId, inst.id, orgId]);
  if (!upd.length) return null;
  await onPledge(run, orgId, giftId, inst.pledge_id);
  return { installmentId: inst.id, pledgeId: inst.pledge_id };
}
const onPledge = (run, orgId, giftId, pledgeId) => run(
  "UPDATE gifts SET pledge_id=COALESCE(pledge_id,?), type=CASE WHEN type='cash' THEN 'pledge payment' ELSE type END WHERE id=? AND org_id=?", [pledgeId, giftId, orgId]);

// Of these gifts, the ones recordGift never finished: gift id -> its event. An event is kept a week after it is relayed, and
// a gift whose event is gone is left as it is.
async function unfinished(query, orgId, giftIds) {
  if (!giftIds.length) return new Map();
  const rows = await query(
    `SELECT e.id, e.payload->>'giftId' AS "giftId", e.payload->>'door' AS door, e.payload->>'source' AS source, e.relayed_at IS NOT NULL AS relayed FROM events_outbox e
      WHERE e.org_id = ? AND e.type = 'gift.recorded' AND NOT e.ready AND e.payload->>'giftId' = ANY(?::text[])
        AND e.donor_ids && (SELECT array_agg(DISTINCT g.donor_id) FROM gifts g WHERE g.org_id = ? AND g.id = ANY(?::text[]))`, [orgId, giftIds, orgId, giftIds]);
  return new Map(rows.map(r => [r.giftId, r]));
}

// What gift `giftId` is missing, done now. `deps`: query, run, recalcPledgePayment, onPledgeSettled,
// applyGiftAsMembershipRenewal. The gift is read as it stands: an amount she changed since is the amount. A pledge she closed
// is not open, so nothing pays it, and one she put the gift on herself is left as she put it. Answers what couldn't be done:
// one step's fault never stops the others.
async function finish(deps, orgId, ev) {
  const { query, run } = deps, wrong = [];
  const step = async (what, fn) => { try { return await fn(); } catch (e) { console.error(`[gift] finish, ${what}:`, e.message); wrong.push(e.message); return null; } };
  const [g] = await query(
    `SELECT g.*, EXISTS (SELECT 1 FROM interactions i WHERE i.gift_id = g.id AND i.org_id = g.org_id) AS told,
            EXISTS (SELECT 1 FROM fin_audit_log a WHERE a.org_id = g.org_id AND a.entity_id = g.id AND a.action = 'created') AS audited,
            (SELECT jsonb_build_object('installmentId', i.id, 'pledgeId', i.pledge_id) FROM pledge_installments i WHERE i.org_id = g.org_id AND i.paid_gift_id = g.id ORDER BY i.seq LIMIT 1) AS paid
       FROM gifts g WHERE g.id = ? AND g.org_id = ?`, [ev.giftId, orgId]);
  if (!g) return wrong;
  const cents = storedCentsOr0(g.amount), who = { actorId: g.created_by, actorName: g.created_by_name };
  await step("donor role", () => donorToo(run, orgId, g.donor_id));
  if (!g.told) await step("timeline", () => toldOnce(run, { orgId, giftId: g.id, donorId: g.donor_id, note: g.notes, date: g.date, ...who, source: ev.source }));
  let paid = g.paid;
  if (!paid && !g.pledge_id) paid = await step("pledge payment", () => payInstallment(deps, { orgId, donorId: g.donor_id, giftId: g.id, cents }));
  else if (paid && !g.pledge_id) await step("pledge payment", () => onPledge(run, orgId, g.id, paid.pledgeId));
  if (paid) await step("pledge", async () => { await deps.recalcPledgePayment(paid.pledgeId, orgId); await deps.onPledgeSettled(orgId, paid.pledgeId); });
  // A gift that renewed a membership says what it bought, in the same transaction as the new term (renewMembership).
  let renewed = g.quid_pro_quo_value != null;
  if (!renewed && !paid && !g.pledge_id && g.date) renewed = !!(await step("renewal", () => deps.applyGiftAsMembershipRenewal({ orgId, donorId: g.donor_id, giftId: g.id, amount: g.amount, ...who })));
  if (!g.audited) await step("audit row", () => require("./giftAudit").afterGift(query, { orgId, giftId: g.id, donorId: g.donor_id, amount: g.amount, date: g.date, door: ev.door, ...who, posted: false, reference: g.stripe_payment_id || g.external_id || null }));
  if (wrong.length) return wrong;
  const facts = await step("event", () => factsNow(query, orgId, g.id, g.donor_id));
  await step("event", async () => { await OUTBOX.markReady(ev.id, { ...facts, appliedInstallment: !!paid, appliedMembership: renewed }); if (!ev.relayed) await OUTBOX.relay([ev.id]); });
  return wrong;
}

// What the gift's event is decided on (recordGift states the same before it marks its own ready).
async function factsNow(query, orgId, giftId, donorId) {
  const [d] = await query(
    `SELECT d.gift_count, d.stage, d.status, d.stripe_subscription_status,
            (SELECT COUNT(*)::int FROM gifts x WHERE x.org_id = d.org_id AND x.donor_id = d.id AND x.id <> ?
                AND (x.notes ILIKE '%recurring%' OR x.type = 'recurring')) AS prior_recurring_noted,
            (SELECT COUNT(*)::int FROM gifts x WHERE x.org_id = d.org_id AND x.donor_id = d.id AND x.id <> ? AND x.amount > 0
                AND (x.recurring_subscription_id IS NOT NULL OR x.type = 'recurring')) AS prior_recurring
       FROM donors d WHERE d.id = ? AND d.org_id = ?`, [giftId, giftId, donorId, orgId]);
  return { giftCount: d ? Number(d.gift_count) : null, status: d ? d.status : null, stage: d ? d.stage : null, subscriptionStatus: d ? d.stripe_subscription_status || null : null,
    priorRecurringNoted: d ? d.prior_recurring_noted : null, priorRecurring: d ? d.prior_recurring : null };
}

module.exports = { donorToo, toldOnce, payInstallment, unfinished, finish, factsNow };
