// shared/importShape/systems/bloomerang.js · Bloomerang.
//
// SPLIT-5: moved VERBATIM from shared/exportShapes.js and shared/migrationPresets.js. Nothing in it changed.

// SHAPES: its exports' columns, as the one reader knows them (shared/exportShapes.js reads this)
export const SHAPES = [
  {
    // IMPORT-12: Bloomerang's constituent report, paired with its transactions by Account Number
    key: "bloomerang-constituents", system: "Bloomerang", part: "Constituents", pairWith: "bloomerang",
    signals: ["account number", "household name", "communication restrictions", "email interest type", "primary zip code", "primary street", "primary email"],
    signature: ["communication restrictions", "email interest type", "household name"],
    columns: {
      "account number": "externalId", "primary email": "email", "primary phone": "phone", "primary street": "address", "primary city": "city", "primary state": "state",
      "primary zip code": "zip", "household name": "householdName", "organization name": "org", "communication restrictions": "commRestrictions",
      "name": { role: "ignore", reason: "the same person as First Name and Last Name, which Steward reads" },
      "type": { role: "ignore", reason: "Bloomerang's Individual or Organization; Steward reads that from the name" },
      "status": { role: "deceased", values: { deceased: "yes", active: "no", inactive: "no" } },
      "email interest type": { role: "optOut", values: { "opted out": "yes", all: "no", custom: "no" } },
      "created date": { role: "ignore", reason: "when the record was made in Bloomerang, not a gift" },
    },
  },
  {
    key: "bloomerang", system: "Bloomerang", part: "Transactions", pairWith: "bloomerang-constituents",
    signals: ["account number", "transaction number", "appeal", "email address", "soft credit name(s)", "is refunded", "pledge transaction number", "has tribute"],
    columns: { "account number": "externalId", "transaction number": "giftId", "appeal": "giftNote", "method": "method", "fund": "fund", "campaign": "campaign",
      // IMPORT-14: Bloomerang's transaction report heads them "Transaction Fund", "Transaction Campaign"
      "transaction fund": "fund", "transaction campaign": "campaign", "transaction appeal": "giftNote",
      "name": { role: "ignore", reason: "the same person as First Name and Last Name, which Steward reads" },
      // IMPORT-12: Bloomerang's own transaction types; a pledge is a promise, its payments are money
      "type": { role: "status", values: { donation: "received", "pledge payment": "received", "recurring donation payment": "received", pledge: "pledged",
        "recurring donation": "void" } },
      "soft credited amount": { role: "ignore", reason: "what the soft credit recognizes, the same money as the gift; never added to anyone's giving" },
      "has tribute": { role: "ignore", reason: "whether the gift has a tribute; the Tribute column names it" },
      "pledge amount": { role: "ignore", reason: "the pledge's whole amount, on its own Pledge row" },
      "pledge balance": { role: "ignore", reason: "what was still owed when the file was made; Steward works it out from the payments" },
    },
  },
];

// MIGRATION: its answers for the column mapper (shared/migrationPresets.js reads this)
export const MIGRATION = {
  bloomerang: {
    label: "Bloomerang",
    confidence: "documented-not-walked",
    signals: ["account number", "transaction number", "appeal"],
    columns: {
      firstName: ["first name"], lastName: ["last name"], donorName: ["name", "full name"],
      donorEmail: ["email address", "email", "primary email"],
      externalId: ["transaction number"],
      date: ["date", "transaction date"], amount: ["amount"],
      fund: ["fund"], campaign: ["campaign"], paymentMethod: ["method", "payment method"], type: ["type"],
    },
    noTarget: {
      "account number": "Bloomerang's constituent number; kept on each record and matched on FIRST when you re-import, before email or name",
      "appeal": "Steward has one campaign field, and Campaign took it",
    },
    checklist: [
      "In Bloomerang, open Reports → Transactions and export every transaction (all dates, all types).",
      "Import that one file here. People come with their gifts; there is no separate constituent export to run.",
      "Compare the total this screen shows against Bloomerang's own transaction total for the same dates.",
    ],
    loses: ["Appeals (Steward keeps the Campaign)", "Interactions and notes, which are a separate Bloomerang export"],
  },
};
