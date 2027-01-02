// server/memberships/publicPageRows.js · DONOR-1. THE MEMBERSHIP TAB OF PUBLIC PAGES, AS PROGRAMS STATES IT.
//
// The org's membership page (/give/<org>?memberships) is open while a level is
// for sale and not hidden: the same rule waysToGive uses. Programs reads it here;
// the boot wiring hands this function to Public pages (Money).
"use strict";
const { query } = require("../../db");

async function membershipPageRow(orgId) {
  const [lv] = await query(
    `SELECT COUNT(*) FILTER (WHERE active IS NOT FALSE AND hidden IS NOT TRUE)::int AS for_sale,
            COUNT(*)::int AS levels
       FROM membership_levels WHERE org_id = ?`, [orgId]);
  return { levels: (lv && lv.levels) || 0, forSale: (lv && lv.for_sale) || 0 };
}

// FIX-322: the levels on her own website: the line to paste, and whether anybody can join from it. `org` = publicFacts.orgPayState.
async function membershipSite(orgId, org) {
  const E = require("./embed");
  return { line: E.embedLine(org.org_slug), open: E.joinState(org, (await membershipPageRow(orgId)).forSale).open };
}

module.exports = { membershipPageRow, membershipSite };
