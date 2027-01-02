// server/receipts/itemReceipts.js · FIX-231. WHAT A RECEIPT ALREADY SENT SAYS about a gift that turned out to be the payment for an
// auction item (server/core/itemPaid.js). It reads; a person voids the receipt and sends a new one.
"use strict";
const { query } = require("../db/query");
const { storedCentsOr0 } = require("../money/cents");
const { stillDeductible } = require("../core/giftThatPays");

require("../core/itemPaid").answer("money", {
  // Receipts that say more is deductible than is. Map(gift id → { receiptNumber, saysCents, all, deductibleCents }).
  async overstated(orgId, giftIds) {
    if (!giftIds.length) return new Map();
    const now = new Map((await stillDeductible(orgId, giftIds)).map(g => [g.id, g]));
    const rows = await query("SELECT gift_id, receipt_number, deductible_amount AS says FROM receipts WHERE org_id = ? AND gift_id = ANY(?::text[]) AND voided_at IS NULL AND deductible_amount IS NOT NULL", [orgId, giftIds]);
    return new Map(rows.map(r => ({ r, g: now.get(r.gift_id), says: storedCentsOr0(r.says) })).filter(({ g, says }) => g && says > storedCentsOr0(g.deductible_amount))
      .map(({ r, g, says }) => [r.gift_id, { receiptNumber: r.receipt_number, saysCents: says, all: says === storedCentsOr0(g.amount), deductibleCents: storedCentsOr0(g.deductible_amount) }]));
  },
  // The number of a standing receipt that already takes something off for what they received, or null.
  statesValue: async (orgId, giftId) => ((await query("SELECT receipt_number FROM receipts WHERE org_id = ? AND gift_id = ? AND voided_at IS NULL AND deductible_amount < amount", [orgId, giftId]))[0] || {}).receipt_number || null,
});
