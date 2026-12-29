// server/donors/trashHolds.js · FIX-161. WHO STAYS IN THE TRASH: anybody whose card can still be charged for a plan.
//
// Emptying the Trash took the person and their plan's row away while Stripe went on charging the card: no screen showed the
// plan, nobody could cancel it, and "do not email" went with them. So they stay until the plan is canceled or they are
// restored. Steward never cancels a plan by itself, and one person who stays never keeps the others from going.
//
// Somebody in the Trash stays when either is true:
//   · they have a card plan that is running or paused (recurringPlans.CAN_CHARGE);
//   · their own record names a Stripe subscription that isn't canceled, and Steward holds no plan row of it.
// Sample people never do.
//
// purgePeople (records.js) decides by this under its own lock; the count before it, its sentences and the Trash list read
// the same answer. The plans' rows are giving's: server/give/trashPlans.js registers them here.
"use strict";
const { IN_TRASH } = require("../../shared/numbers/trash");

let PLANS = null;
const onPlans = p => { PLANS = p; };
const plans = () => {
  if (!PLANS) require("../boot/signalReaders");
  if (!PLANS) throw new Error("trashHolds: nobody registered the plans, so nobody can be deleted for good");
  return PLANS;
};

// Map of id → { name, plans } for those of `ids` (null: the whole Trash) who stay, by name. `plans` is empty when the plan is
// known only from their own record.
async function whoStays(q, orgId, ids = null) {
  if (ids && !ids.length) return new Map();
  const mine = ids ? " AND d.id = ANY(?::text[])" : "", args = ids ? [orgId, ids] : [orgId];
  const running = await plans().canCharge(q, orgId, ids);
  const own = await q(`SELECT d.id, d.stripe_subscription_id AS s FROM donors d WHERE d.org_id = ?${mine} AND ${IN_TRASH("d")}
      AND COALESCE(d.stripe_subscription_id, '') <> '' AND COALESCE(d.stripe_subscription_status, 'active') NOT IN ('canceled', 'cancelled')`, args);
  const known = own.length ? await plans().known(q, orgId, own.map(o => o.s)) : new Set();
  const held = [...new Set([...running.map(p => p.donor_id), ...own.filter(o => !known.has(o.s)).map(o => o.id)])];
  if (!held.length) return new Map();
  const people = await q(`SELECT d.id, d.name FROM donors d WHERE d.org_id = ? AND d.id = ANY(?::text[]) AND ${IN_TRASH("d")} AND d.is_sample IS NOT TRUE ORDER BY d.name, d.id`, [orgId, held]);
  const out = new Map(people.map(d => [d.id, { name: d.name, plans: [] }]));
  for (const p of running) if (out.has(p.donor_id)) out.get(p.donor_id).plans.push(p);
  return out;
}

// "Rowena Tidewell stays in the Trash: they have a plan that can still charge their card. Restore them, or cancel the plan."
function staySentence(stay) {
  if (!stay.size) return "";
  const one = stay.size === 1 ? [...stay.values()][0] : null, several = !one || one.plans.length > 1;
  return `${one ? `${String(one.name || "").trim() || "1 person"} stays` : `${stay.size.toLocaleString("en-US")} people stay`} in the Trash: they have ${several ? "plans" : "a plan"} that can still charge their ${one ? "card" : "cards"}. Restore them, or cancel the ${several ? "plans" : "plan"}.`;
}

module.exports = { onPlans, whoStays, staySentence };
