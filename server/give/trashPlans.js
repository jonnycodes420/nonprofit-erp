// server/give/trashPlans.js · FIX-161. THE PLANS' OWN ROWS, for who stays in the Trash.
//
// server/donors/trashHolds.js decides who that is and says it. It asks here for the card plans that can still charge
// (recurringPlans.CAN_CHARGE, the one list of statuses) and for which Stripe subscriptions Steward holds a row of.
"use strict";
const { CAN_CHARGE } = require("../../shared/numbers/recurringPlans");

// `ids`: only these people's; null for the whole organization's. `q` is the caller's, so a transaction reads through its own.
const canCharge = (q, orgId, ids = null) => q(
  `SELECT rs.id, rs.donor_id, rs.amount, rs.interval, rs.status FROM recurring_subscriptions rs
    WHERE rs.org_id = ?${ids ? " AND rs.donor_id = ANY(?::text[])" : ""} AND ${CAN_CHARGE("rs", { cardTable: true })} ORDER BY rs.donor_id, rs.id`, ids ? [orgId, ids] : [orgId]);
const known = async (q, orgId, subscriptionIds) => new Set((await q(
  "SELECT stripe_subscription_id AS s FROM recurring_subscriptions WHERE org_id = ? AND stripe_subscription_id = ANY(?::text[])", [orgId, subscriptionIds])).map(r => r.s));

require("../donors/trashHolds").onPlans({ canCharge, known });
module.exports = { canCharge, known };
