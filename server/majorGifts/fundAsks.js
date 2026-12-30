// server/majorGifts/fundAsks.js · FIX-264. WHO HAS AN OPEN ASK FOR MORE THAN ONE OF THESE FUNDS (server/core/fundClash.js).
// The same three stages as the database's own rule, opportunities_one_open_per_fund.
"use strict";
require("../core/fundClash").register((query, orgId, funds) => query(
  `SELECT donor_id, array_agg(fund_id) AS funds FROM opportunities
    WHERE org_id = ? AND fund_id = ANY(?::text[]) AND proposal_stage IN ('identified','cultivating','asked') GROUP BY donor_id HAVING COUNT(*) > 1`, [orgId, funds]));
