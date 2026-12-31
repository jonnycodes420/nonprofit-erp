// server/receipts/giftPapers.js · FIX-212. WHAT HAS GONE OUT FOR THESE GIFTS: receipts and statements sent or mailed, and the entries
// made in QuickBooks or Xero. An import that offers to move a gift's day says so first (server/core/savedGiftFacts.js).
//   gifts: [{ id, donor_id, household_id, years }]   `years`: the two years a move is between, or none
"use strict";
async function papers(query, orgId, gifts) {
  const ids = gifts.map(g => g.id), cross = gifts.filter(g => g.years.length), years = [...new Set(cross.flatMap(g => g.years))].map(Number);
  const sent = await query(`SELECT id, gift_id, donor_id, household_id, type, tax_year, receipt_number, sent_at, mailed_at FROM receipts
      WHERE org_id=? AND voided_at IS NULL AND (sent_at IS NOT NULL OR mailed_at IS NOT NULL)
        AND ((type='gift' AND gift_id = ANY(?::text[])) OR (type='year_end' AND donor_id = ANY(?::text[]) AND tax_year = ANY(?::int[])) OR (type='household_year_end' AND household_id = ANY(?::text[]) AND tax_year = ANY(?::int[])))
      ORDER BY COALESCE(sent_at, mailed_at)`, [orgId, ids, cross.map(g => g.donor_id), years, cross.map(g => g.household_id).filter(Boolean), years]);
  const books = await query("SELECT gift_id, vendor, synced_at FROM gift_bookkeeping_syncs WHERE org_id=? AND gift_id = ANY(?::text[]) AND status='synced' ORDER BY synced_at", [orgId, ids]);
  return { sent, books };
}
require("../core/savedGiftFacts").register({ papers });
module.exports = { papers };
