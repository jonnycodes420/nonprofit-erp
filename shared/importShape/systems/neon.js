// shared/importShape/systems/neon.js · Neon CRM.
//
// SPLIT-5: moved VERBATIM from shared/exportShapes.js and shared/migrationPresets.js. Nothing in it changed.

// SHAPES: its exports' columns, as the one reader knows them (shared/exportShapes.js reads this)
export const SHAPES = [
  {
    // IMPORT-12: Neon's account search export, paired with its donations by Account ID
    key: "neon-accounts", system: "Neon CRM", part: "Accounts", pairWith: "neon",
    signals: ["account id", "email 1", "account type", "company name", "household name", "phone 1 full number (f)", "email opt-out"],
    signature: ["email 1", "phone 1 full number (f)", "email opt-out"],
    columns: {
      "account id": "externalId", "email 1": "email", "phone 1 full number (f)": "phone", "company name": "org", "household name": "householdName", "zip code": "zip",
      "account type": { role: "ignore", reason: "Neon's Individual or Company; Steward reads that from the name" },
      "email opt-out": "optOut", "account created date": { role: "ignore", reason: "when the account was made in Neon, not a gift" },
    },
  },
  {
    key: "neon", system: "Neon CRM", part: "Donations", pairWith: "neon-accounts",
    signals: ["account id", "email 1", "tender type", "donation id", "donation amount", "purpose"],
    columns: { "account id": "externalId", "email 1": "email", "donation id": "giftId", "donation date": "date", "donation amount": "amount",
      "tender type": "method", "campaign name": "campaign", "purpose": "giftNote", "fund": "fund",
      "account name": { role: "name", reason: "the donor's name as Neon writes it on each donation" },
      "donation status": { role: "status", values: { succeeded: "received", refunded: "received", pending: "pending", failed: "failed", canceled: "canceled" } },
      "tribute name": "tributeName", "tribute type": "tributeType", "soft credit name": "softCredit", "anonymous type": "anonymous", "pledge id": "pledgeLink",
      "recurring donation": "recurring" },
  },
];

// MIGRATION: its answers for the column mapper (shared/migrationPresets.js reads this)
export const MIGRATION = {
  neon: {
    label: "Neon CRM",
    confidence: "documented-not-walked",
    signals: ["account id", "email 1", "tender type"],
    columns: {
      firstName: ["first name"], lastName: ["last name"], donorName: ["full name", "account name"],
      donorEmail: ["email 1", "email"], externalId: ["donation id"],
      date: ["donation date"], amount: ["donation amount"],
      fund: ["fund"], campaign: ["campaign name", "campaign"], paymentMethod: ["tender type", "payment method"],
    },
    noTarget: {
      "account id": "Neon's account id; kept on each record and matched on FIRST when you re-import, before email or name",
      "purpose": "Steward reads the Fund as the designation; Purpose has no second home",
    },
    checklist: [
      "In Neon, search Donations with no date limit and export the results with the account columns included.",
      "Import that file here.",
      "Compare the total against Neon's donation total for the same dates.",
    ],
    loses: ["Purpose", "Soft credits, which Neon exports separately"],
  },
};
