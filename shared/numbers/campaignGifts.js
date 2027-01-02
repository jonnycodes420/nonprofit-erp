// shared/numbers/campaignGifts.js · FIX-124. WHAT A CAMPAIGN'S GIFTS COME TO, WHEN ITS NAME CHANGES.
//
// Said in one sentence of a rename ("2 gifts ($502.00) that only say Winter Warmth stay with the other campaign"), and asked before a
// campaign is removed. Which gifts are a campaign's is server/money/campaignMatch.js, handed in as SQL over gift `g` and campaign `c`.
"use strict";
const { GIFT } = require("./money"), { GIVEN, KEPT_AMOUNT } = require("./refunds");

// The gifts `which` picks that count toward the campaign: { n, cents }. Args: campaign id, org, then `which`'s own.
// `cents` is what was kept of them, as the campaign's own total says (FIX-215): a refund comes off its gift, and is no row of its own.
const THESE = (campaigns, which, counts) => `SELECT COUNT(*) FILTER (WHERE ${GIFT("g")})::int AS n, COALESCE(SUM(ROUND(${KEPT_AMOUNT("g")} * 100)), 0)::bigint AS cents
      FROM gifts g JOIN ${campaigns} c ON c.id = ? AND c.org_id = g.org_id WHERE g.org_id = ? AND ${GIVEN("g")} AND ${which} AND ${counts}`;
// Every row that is the campaign's at all, a refund or one outside its dates too: what keeps it from being deleted. Args: campaign id, org.
const ANY_OF = (campaigns, own) => `SELECT COUNT(*)::int AS n FROM gifts g JOIN ${campaigns} c ON c.id = ? AND c.org_id = g.org_id WHERE g.org_id = ? AND ${own}`;

module.exports = { THESE, ANY_OF };
