// shared/importShape/systems/littlegreenlight.js · Little Green Light.
//
// SPLIT-5: moved VERBATIM from shared/exportShapes.js and shared/migrationPresets.js. Nothing in it changed.

// SHAPES: its exports' columns, as the one reader knows them (shared/exportShapes.js reads this)
export const SHAPES = [
  {
    key: "lgl", system: "Little Green Light", part: "gifts",
    signals: ["lgl constituent id", "lgl gift id", "constituent name", "gift amount", "payment type", "sort name", "deductible amount"],
    columns: {
      "lgl constituent id": "externalId", "lgl gift id": "giftId", "gift date": "date", "gift amount": "amount", "amount": "amount", "payment type": "method",
      "gift type": { role: "status", values: { gift: "received", "in-kind": "received", "in kind": "received", pledge: "pledged", "pledge payment": "received",
        "soft credit": "soft credit", matching: "soft credit", "peer credit": "soft credit", "other income": "received", "matching gift": "received" } },
      // IMPORT-12: LGL's own columns
      "deductible amount": { role: "ignore", reason: "the part of the gift that is tax-deductible; Amount is the gift" },
      "sort name": { role: "ignore", reason: "the same person as First Name and Last Name, which Steward reads" },
      "preferred email": "email", "preferred phone": "phone", "tribute name": "tributeName", "tribute dedication": "tributeType", "parent gift id": "giftLink",
      "appeal": "giftNote", "fund": "fund", "campaign": "campaign",
      "constituent name": { role: "ignore", reason: "the same person as First Name and Last Name, which Steward reads" },
    },
  },
];

// MIGRATION: its answers for the column mapper (shared/migrationPresets.js reads this)
export const MIGRATION = {
  littlegreenlight: {
    label: "Little Green Light",
    confidence: "documented-not-walked",
    signals: ["lgl constituent id", "lgl gift id", "constituent name"],
    columns: {
      donorName: ["constituent name", "name"], firstName: ["first name"], lastName: ["last name"],
      donorEmail: ["email", "email address"], externalId: ["lgl gift id"],
      date: ["gift date", "date"], amount: ["gift amount", "amount"], type: ["gift type"],
      fund: ["fund"], campaign: ["campaign"], paymentMethod: ["payment type"],
    },
    noTarget: {
      "lgl constituent id": "LGL's constituent id; kept on each record and matched on FIRST when you re-import, before email or name",
      "appeal": "Steward has one campaign field, and Campaign took it",
    },
    checklist: [
      "In Little Green Light, run a Gifts query with every gift and export it as CSV.",
      "Import that file here; each gift carries its constituent.",
      "Compare the total against LGL's gift total for the same dates.",
    ],
    loses: ["Appeals (Steward keeps the Campaign)", "Notes and contact reports, a separate LGL export"],
  },
};
