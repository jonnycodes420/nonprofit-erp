// server/give/planStart.js · FIX-87 item 5. WHOSE A RECURRING PLAN IS AND WHEN IT BEGAN, for planHistory.ended().
"use strict";
const { query } = require("../db/query");
require("../donors/planHistory").on({
  async startOf(orgId, planId) {
    const [s] = await query("SELECT donor_id, EXTRACT(EPOCH FROM created_at)::float8 AS at FROM recurring_subscriptions WHERE id = ? AND org_id = ?", [planId, orgId]);
    return s ? { donorId: s.donor_id, at: s.at } : null;
  },
});
