// server/give/offlineMovement.js · ATLAS-16 item 5. "CHANGE THIS MONTH" MOVES WHEN AN OFFLINE PLAN STARTS OR STOPS.
//
// Jarvis (3 to 4 Dec): "creating a $25/mo plan moved MRR $20 to $45 but 'Change this month' stayed New: None, Net
// +$0." The waterfall read recurring_change_log, which only the card plans write; MONEY-4's offline plans count in
// the MRR (recurringPlans.js) and moved nothing below it. Here the offline plans started this month (created in
// the org's month) are New, and the ones stopped this month (canceled_at in it) are Canceled, each at its monthly
// equivalent (offlineMrr.js MONTHLY_OF, the MRR's own rule), so the waterfall foots to the MRR's movement.
"use strict";

const { MONTHLY_OF } = require("../../shared/numbers/offlineMrr");
const orgTime = require("../../shared/numbers/orgTime");

// { started: { count, amount }, stopped: { count, amount } } in dollars, for the org's month starting `monthStart`.
async function offlineMovement(query, orgId, monthStart, timezone) {
  const [r] = await query(
    `SELECT COUNT(*) FILTER (WHERE d.deleted_at IS NULL AND ${orgTime.orgDayWindowSql("pl.created_at", "?", "?", null)})::int AS started_n,
            COALESCE(SUM(ROUND(${MONTHLY_OF("pl")}, 2)) FILTER (WHERE d.deleted_at IS NULL AND ${orgTime.orgDayWindowSql("pl.created_at", "?", "?", null)}), 0) AS started_amt,
            COUNT(*) FILTER (WHERE d.deleted_at IS NULL AND pl.canceled_at IS NOT NULL AND ${orgTime.orgDayWindowSql("pl.canceled_at", "?", "?", null)})::int AS stopped_n,
            COALESCE(SUM(ROUND(${MONTHLY_OF("pl")}, 2)) FILTER (WHERE d.deleted_at IS NULL AND pl.canceled_at IS NOT NULL AND ${orgTime.orgDayWindowSql("pl.canceled_at", "?", "?", null)}), 0) AS stopped_amt,
            COUNT(*) FILTER (WHERE d.deleted_at IS NOT NULL AND pl.canceled_at IS NOT NULL AND ${orgTime.orgDayWindowSql("pl.canceled_at", "?", "?", null)})::int AS trash_n   -- FIX-89 item 6: left out of both, and said
       FROM offline_recurring_plans pl JOIN donors d ON d.id = pl.donor_id AND d.org_id = pl.org_id
      WHERE pl.org_id = ?`,
    [monthStart, timezone, monthStart, timezone, monthStart, timezone, monthStart, timezone, monthStart, timezone, orgId]);
  return { started: { count: Number(r && r.started_n) || 0, amount: Number(r && r.started_amt) || 0 },
    stopped: { count: Number(r && r.stopped_n) || 0, amount: Number(r && r.stopped_amt) || 0 }, trash: Number(r && r.trash_n) || 0 };
}

// The waterfall's buckets, with this month's offline starts in New and stops in Canceled (voluntary: staff stopped them).
async function addOffline(buckets, query, orgId, monthStart, timezone) {
  const off = await offlineMovement(query, orgId, monthStart, timezone);
  buckets.new.count += off.started.count; buckets.new.amount += off.started.amount;
  buckets.voluntaryChurn.count += off.stopped.count; buckets.voluntaryChurn.amount += off.stopped.amount;
  return off;
}

module.exports = { offlineMovement, addOffline };
