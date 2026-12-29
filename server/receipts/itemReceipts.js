// server/receipts/itemReceipts.js · FIX-231. WHAT A RECEIPT ALREADY SENT SAYS about a gift that turned out to be the payment for an
// auction item (server/core/itemPaid.js). It reads; a person voids the receipt and sends a new one.
"use strict";
const { query } = require("../db/query");
const { storedCentsOr0 } = require("../money/cents");

require("../core/itemPaid").answer("money", {
  // Receipts that say more is deductible than is. Map(gift id → { receiptNumber, saysCents, all, deductibleCents }).
  async overstated(orgId, giftIds) {
    if (!giftIds.length) return new Map();
    const rows = await query(`SELECT r.gift_id, r.receipt_number, r.deductible_amount AS says, g.deductible_amount AS is_now, g.amount FROM receipts r JOIN gifts g ON g.id = r.gift_id AND g.org_id = r.org_id
        WHERE r.org_id = ? AND r.gift_id = ANY(?::text[]) AND r.voided_at IS NULL AND g.deductible_amount IS NOT NULL AND r.deductible_amount > g.deductible_amount`, [orgId, giftIds]);
    return new Map(rows.map(r => [r.gift_id, { receiptNumber: r.receipt_number, saysCents: storedCentsOr0(r.says), all: storedCentsOr0(r.says) === storedCentsOr0(r.amount), deductibleCents: storedCentsOr0(r.is_now) }]));
  },
  // The number of a standing receipt that already takes something off for what they received, or null.
  statesValue: async (orgId, giftId) => ((await query("SELECT receipt_number FROM receipts WHERE org_id = ? AND gift_id = ? AND voided_at IS NULL AND deductible_amount < amount", [orgId, giftId]))[0] || {}).receipt_number || null,
});
