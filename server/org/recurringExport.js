// server/org/recurringExport.js · ATLAS-16 item 5. YOUR DATA'S recurring.csv IS EVERY PLAN THE RECURRING PAGE LISTS.
//
// Jarvis (3 to 4 Dec): "recurring.csv has 0 rows, and Atlas answers '0 recurring gifts on file', while the Recurring
// page lists 6 records (1 past due, 5 canceled, all offline staff-recorded) and MRR $20." The export read the card
// table (recurring_subscriptions) alone. It now reads shared/numbers/recurringPlans.js PLANS, the one table of card
// and offline plans the Recurring page's headline counts, every standing included (an export is the whole record),
// with each plan's Source and Standing said, and the card's own columns where it is a card plan.
//
// FIX-89 item 6: a canceled plan whose person is in the Trash was left out here while the page listed it and Atlas counted
// it, so the file had no rows beside 7 on screen. Every surface reads recurringPlans.LISTED now; the file says which are.
"use strict";

const RP = require("../../shared/numbers/recurringPlans");
const GP = require("../../shared/numbers/giftPerson");   // ERASE-2

// Rows for recurring.csv, newest first. `today`: the org's day (YYYY-MM-DD), which decides an offline plan's standing.
async function recurringRows(query, orgId, today) {
  return query(
    `SELECT p.id, p.source, CASE WHEN ${RP.CANCELED("p")} THEN 'canceled' ELSE p.standing END AS standing, p.status, (d.deleted_at IS NOT NULL) AS in_trash, p.amount, p.every AS interval, p.monthly, p.failure_count, p.created_at,
            ${GP.PERSON_NAME("d")} AS donor_name, ${GP.PERSON_FIELD("d", "d.email")} AS donor_email,
            rs.first_failed_at, rs.recovered_at, rs.stripe_subscription_id,
            COALESCE(rs.canceled_at, pl.canceled_at) AS canceled_at,
            pl.start_date, pl.end_date, pl.method, pl.created_by_name AS recorded_by
       FROM ${RP.PLANS("?")} p
       JOIN donors d ON d.id = p.donor_id AND d.org_id = p.org_id AND ${RP.LISTED("p", "d")}
       LEFT JOIN recurring_subscriptions rs ON p.source = 'card' AND rs.id = p.id AND rs.org_id = p.org_id
       LEFT JOIN offline_recurring_plans pl ON p.source = 'offline' AND pl.id = p.id AND pl.org_id = p.org_id
      WHERE p.org_id = ?
      ORDER BY p.created_at DESC NULLS LAST, p.id`, [today, today, orgId]);
}

// The CSV's columns: the card plan's as before, then what an offline plan carries.
const COLUMNS = [
  ["Donor name", "donor_name"], ["Donor email", "donor_email"],
  ["Source", r => (r.source === "offline" ? "Offline, recorded by staff" : "Card")], ["Standing", "standing"],
  ["Amount", "amount"], ["Interval", "interval"], ["Monthly equivalent", "monthly"], ["Status", "status"],
  ["Failure count", "failure_count"], ["First failed", "first_failed_at"],
  ["Card fixed", "recovered_at"], ["Canceled", "canceled_at"],
  ["Stripe subscription", "stripe_subscription_id"], ["Start date", "start_date"], ["End date", "end_date"],
  ["Person in the Trash", r => (r.in_trash ? "Yes" : "")], ["Method", "method"], ["Recorded by", "recorded_by"], ["Created", "created_at"],
];

module.exports = { recurringRows, COLUMNS };
