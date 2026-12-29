// server/give/trashPlans.js · FIX-161. THE PLANS' OWN ROWS, for who stays in the Trash.
//
// server/donors/trashHolds.js decides who that is and says it. It asks here for the card plans that can still charge
// (recurringPlans.CAN_CHARGE, the one list of statuses) and for which Stripe subscriptions Steward holds a row of.
"use strict";
const { storedCentsOr0 } = require("../money/cents");
const { CAN_CHARGE } = require("../../shared/numbers/recurringPlans");

// `ids`: only these people's; null for the whole organization's. `q` is the caller's, so a transaction reads through its own.
const canCharge = (q, orgId, ids = null) => q(
  `SELECT rs.id, rs.donor_id, rs.amount, rs.interval, rs.status FROM recurring_subscriptions rs
    WHERE rs.org_id = ?${ids ? " AND rs.donor_id = ANY(?::text[])" : ""} AND ${CAN_CHARGE("rs", { cardTable: true })} ORDER BY rs.donor_id, rs.id`, ids ? [orgId, ids] : [orgId]);
const known = async (q, orgId, subscriptionIds) => new Set((await q(
  "SELECT stripe_subscription_id AS s FROM recurring_subscriptions WHERE org_id = ? AND stripe_subscription_id = ANY(?::text[])", [orgId, subscriptionIds])).map(r => r.s));

// A plan as the Cancel the plan button shows it.
const shown = p => ({ id: p.id, amount: p.amount == null ? null : storedCentsOr0(p.amount) / 100, interval: p.interval || "month", status: p.status });

require("../donors/trashHolds").onPlans({ canCharge, known, shown });
module.exports = { canCharge, known, shown };
