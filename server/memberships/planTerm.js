// server/memberships/planTerm.js · FIX-199. THE MEMBERSHIP A MONTHLY PLAN RENEWS.
//
//   named(orgId, planId)            a membership points at this plan, so its amount is the membership's price
//   about(orgId, plan)              { level, through } of the membership it renews, or null: the plan's own level, or one that
//                                   points at it
//   unhook(client, orgId, planId)   the plan stopped: nothing renews the membership any more. The time paid for stays, so its
//                                   status and its last day are left as they are.
"use strict";
const { query, runTx } = require("../../db");

require("../donors/planLines").onTerm({
  named: async (orgId, planId) => (await query("SELECT 1 AS x FROM memberships WHERE org_id = ? AND auto_renew_subscription_id = ? LIMIT 1", [orgId, planId])).length > 0,
  about: async (orgId, plan) => {
    const [m] = await query(`SELECT l.name AS level, m.expires_on::text AS through FROM membership_levels l
        LEFT JOIN memberships m ON m.level_id = l.id AND m.org_id = l.org_id AND m.donor_id = ? AND m.status IN ('active','grace')
       WHERE l.org_id = ? AND (l.id = ? OR m.auto_renew_subscription_id = ?) ORDER BY m.expires_on DESC NULLS LAST LIMIT 1`, [plan.donor_id, orgId, plan.membership_level_id || null, plan.id]);
    return m || null;
  },
  unhook: (client, orgId, planId) => runTx(client, "UPDATE memberships SET auto_renew_subscription_id = NULL, updated_at = NOW() WHERE org_id = ? AND auto_renew_subscription_id = ?", [orgId, planId]),
});
