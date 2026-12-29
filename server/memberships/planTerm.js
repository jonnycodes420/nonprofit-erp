// server/memberships/planTerm.js · FIX-199. THE MEMBERSHIP A MONTHLY PLAN RENEWS.
//
//   named(orgId, planId)            a membership points at this plan, so its amount is the membership's price
//   unhook(client, orgId, planId)   the plan stopped: nothing renews the membership any more. The time paid for stays, so its
//                                   status and its last day are left as they are.
"use strict";
const { query, runTx } = require("../../db");

require("../donors/planLines").onTerm({
  named: async (orgId, planId) => (await query("SELECT 1 AS x FROM memberships WHERE org_id = ? AND auto_renew_subscription_id = ? LIMIT 1", [orgId, planId])).length > 0,
  unhook: (client, orgId, planId) => runTx(client, "UPDATE memberships SET auto_renew_subscription_id = NULL, updated_at = NOW() WHERE org_id = ? AND auto_renew_subscription_id = ?", [orgId, planId]),
});
