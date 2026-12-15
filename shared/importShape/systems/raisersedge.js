// shared/importShape/systems/raisersedge.js · Raiser's Edge.
//
// SPLIT-5: moved VERBATIM from shared/exportShapes.js. Nothing in it changed.

// SHAPES: its exports' columns, as the one reader knows them (shared/exportShapes.js reads this)
export const SHAPES = [
  {
    key: "raisers-edge", system: "Raiser's Edge", part: "gifts",
    signals: ["constituent id", "key indicator", "fund description", "campaign description", "appeal description", "gift payment type"],
    columns: {
      "constituent id": "externalId", "gift id": "giftId", "gift date": "date", "gift amount": "amount", "gift payment type": "method",
      "fund description": "fund", "campaign description": "campaign", "appeal description": "giftNote",
      "key indicator": { role: "ignore", reason: "Raiser's Edge's I (a person) or O (an organization); Steward reads that from the name" },
      // Raiser's Edge's gift type is what the gift is, not how it was paid
      "gift type": { role: "status", values: { cash: "received", "pay-cash": "received", "recurring gift pay-cash": "received", "stock/property": "received",
        "stock/property (sold)": "received", "gift-in-kind": "received", "other": "received", pledge: "pledged", "mg pledge": "pledged",
        "recurring gift": "void", "write off": "void", "mg write off": "void" } },
    },
  },
];
