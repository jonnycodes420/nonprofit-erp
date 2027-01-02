// server/money/finishGift.js · FIX-163. THE STEPS A SAVED GIFT STILL OWES, IN ONE PLACE.
//
// recordGift (server/boot/helpers-1.js) saves the gift first and then does what follows it, one statement after another: the
// donor role, the timeline line, the pledge payment it is, the renewal it is, the audit row. A deploy or a crash can end it
// after any of them. An import's gift is never written again (its key says it's in), so those steps were never done: a pledge
// that was paid still read as owed, and an overdue one goes on reminding the donor by itself.
//
//   donorToo, toldOnce   two of the steps, as recordGift takes them (the pledge payment is server/core/pledgePaid.js)
//   unfinished           which of these gifts were stopped before their last step
//   finish               does what one of them is missing, and nothing it already has
//
// HOW A STOPPED GIFT IS TOLD FROM A FINISHED ONE. Its gift.recorded event isn't `ready`: that is recordGift's last word. Never
// from what is missing: a finished gift can rightly have paid no pledge.
"use strict";
const OUTBOX = require("../shared/outbox");
const { newId } = require("../shared/newId");
const { storedCentsOr0 } = require("./cents");
const PAID = require("../core/pledgePaid");

// BUILD-94 Part 2 — A VOLUNTEER WHO GIVES BECOMES A DONOR TOO, on the SAME record. "other" means "we do not know what they
// are": a gift answers that, so it is REPLACED rather than accumulated beside "donor".
// One person, or (FIX-255) everyone on a bank slip.
const donorToo = (run, orgId, donorId) => run(
  `UPDATE donors
      SET person_types = CASE
            WHEN person_types IS NULL THEN '["donor"]'::jsonb
            WHEN person_types @> '["donor"]'::jsonb THEN person_types
            ELSE (person_types - 'other') || '["donor"]'::jsonb
          END,
          updated_at = NOW()
    WHERE id = ANY(?::text[]) AND org_id = ?`, [[].concat(donorId), orgId]);

// ONE timeline entry for each gift, linked, with no copy of the amount: the screen reads the money off the gift.
async function toldOnce(run, { orgId, giftId, donorId, note, date, actorId, actorName, source }) {
  const id = newId("int");
  await run(
    `INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by,logged_by_name,gift_id,metadata)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [id, orgId, donorId, "gift", String(note || "").slice(0, 2000), date, actorId, actorName, giftId, source ? JSON.stringify({ via: source }) : null]);
  return id;
}

// Of these gifts of one import, the ones recordGift never finished: gift id -> its event. Found by the import (its index:
// server/db/fix80Indexes.js), never by the person: two records may have been merged since. An event is kept a week after it
// is relayed, and a gift whose event is gone is left as it is. importId null: one gift whose import was undone.
async function unfinished(query, orgId, importId, giftIds) {
  if (!giftIds.length) return new Map();
  const rows = await query(
    `SELECT e.id, e.payload->>'giftId' AS "giftId", e.payload->>'door' AS door, e.payload->>'source' AS source, (e.payload->>'history')::boolean AS history, (e.payload->>'oldHistory')::boolean AS old, (e.payload->>'thankedElsewhere')::boolean AS thanked, e.payload->>'paysPledge' AS pays, e.relayed_at IS NOT NULL AS relayed FROM events_outbox e
      WHERE e.org_id = ? AND ${importId ? "e.payload->>'importId' = ? AND " : ""}e.type = 'gift.recorded' AND NOT e.ready AND e.payload->>'giftId' = ANY(?::text[])`, importId ? [orgId, importId, giftIds] : [orgId, giftIds]);
  return new Map(rows.map(r => [r.giftId, r]));
}

// Today on the organization's calendar
const dayOf = async (query, orgId) => require("../../shared/numbers/orgTime").orgToday((await query("SELECT timezone FROM orgs WHERE id=?", [orgId]))[0]);

// What gift `giftId` is missing, done now. `deps`: query, run, recalcPledgePayment, onPledgeSettled,
// applyGiftAsMembershipRenewal, giftFactsNow. The gift is read as it stands: an amount she changed since is the amount. A
// pledge she closed is not open, so nothing pays it, and one she put the gift on herself is left as she put it. Answers what
// couldn't be done: one step's fault never stops the others. `applyInstallment: false` is recordGift's own: a door that names the
// pledge itself, or none, says so, and no other pledge of the same amount is paid. A payment already on an installment is still finished.
async function finish(deps, orgId, ev, { applyInstallment = true } = {}) {
  const { query, run } = deps, wrong = [];
  const step = async (what, fn) => { try { return await fn(); } catch (e) { console.error(`[gift] finish, ${what}:`, e.message); wrong.push(e.message); return null; } };
  const [g] = await query(
    `SELECT g.*, EXISTS (SELECT 1 FROM interactions i WHERE i.gift_id = g.id AND i.org_id = g.org_id) AS told,
            EXISTS (SELECT 1 FROM fin_audit_log a WHERE a.org_id = g.org_id AND a.entity_id = g.id AND a.action = 'created') AS audited
       FROM gifts g WHERE g.id = ? AND g.org_id = ?`, [ev.giftId, orgId]);
  if (!g) return wrong;
  const cents = storedCentsOr0(g.amount), who = { actorId: g.created_by, actorName: g.created_by_name };
  await step("donor role", () => donorToo(run, orgId, g.donor_id));
  if (!g.told) await step("timeline", () => toldOnce(run, { orgId, giftId: g.id, donorId: g.donor_id, note: g.notes, date: g.date, ...who, source: ev.source }));
  let paid = await PAID.paidBy(deps, orgId, g.id);
  if (!paid && !g.pledge_id && applyInstallment && ev.pays !== "no") paid = await step("pledge payment", async () => PAID.payInstallment(deps, { orgId, donorId: g.donor_id, giftId: g.id, cents, history: ev.history ? { importId: g.import_id || null, date: g.date, which: ev.pays || "open", today: await dayOf(query, orgId) } : null }));
  else if (paid && !g.pledge_id) await step("pledge payment", () => PAID.putOnPledge(deps, orgId, g.id, paid.pledgeId));
  // In the order it happened: the gift paid the pledge, then what staff gave back of it while Steward was stopped opened it again.
  // The other way round, a pledge that was paid once would go on with its reminders. Whether it is finished, and thanked for as
  // finished, is asked last.
  if (paid) await step("pledge", async () => {
    await deps.recalcPledgePayment(paid.pledgeId, orgId);
    if (await PAID.givenBack(deps, orgId, g.id, paid.pledgeId)) await deps.recalcPledgePayment(paid.pledgeId, orgId);
    await deps.onPledgeSettled(orgId, paid.pledgeId, { thank: !(ev.old || ev.thanked) });
  });
  // A gift that renewed a membership says what it bought, in the same transaction as the new term (renewMembership).
  let renewed = g.quid_pro_quo_value != null;
  if (!renewed && !paid && !g.pledge_id && g.date) renewed = !!(await step("renewal", () => deps.applyGiftAsMembershipRenewal({ orgId, donorId: g.donor_id, giftId: g.id, amount: g.amount, ...who })));
  if (!g.audited) await step("audit row", () => require("./giftAudit").afterGift(query, { orgId, giftId: g.id, donorId: g.donor_id, amount: g.amount, date: g.date, door: ev.door, ...who, posted: false, reference: g.stripe_payment_id || g.external_id || null }));
  if (wrong.length) return wrong;
  const facts = await step("event", () => deps.giftFactsNow(orgId, g.id, g.donor_id));
  await step("event", async () => { await OUTBOX.markReady(ev.id, { ...facts, donorId: g.donor_id, appliedInstallment: !!paid, appliedMembership: renewed, timelineOwed: false }); if (!ev.relayed) await OUTBOX.relay([ev.id]); });
  return wrong;
}

module.exports = { donorToo, toldOnce, unfinished, finish };
