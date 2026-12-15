// shared/importShape/systems/quickbooks.js · QuickBooks.
//
// SPLIT-5: moved VERBATIM from shared/exportShapes.js. Nothing in it changed.

// SHAPES: its exports' columns, as the one reader knows them (shared/exportShapes.js reads this)
export const SHAPES = [
  {
    key: "quickbooks", system: "QuickBooks", part: "Sales by Customer",
    signals: ["transaction type", "num", "product/service", "memo/description", "sales price", "balance", "customer"],
    columns: {
      "customer": "name", "date": "date", "transaction type": "type", "num": "giftId", "amount": "amount", "memo/description": "note", "product/service": "giftNote",
      "qty": { role: "ignore", reason: "the quantity on the sales receipt; Amount is the gift" },
      "sales price": { role: "ignore", reason: "the price of one item; Amount is the gift" },
      "balance": { role: "ignore", reason: "a running balance down the report, not a gift" },
    },
  },
];
