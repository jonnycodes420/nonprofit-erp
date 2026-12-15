// shared/importShape/systems/kindful.js · Kindful.
//
// SPLIT-5: moved VERBATIM from shared/migrationPresets.js. Nothing in it changed.

// MIGRATION: its answers for the column mapper (shared/migrationPresets.js reads this)
export const MIGRATION = {
  kindful: {
    label: "Kindful",
    confidence: "documented-not-walked",
    signals: ["contact id", "transaction type"],
    columns: {
      firstName: ["first name"], lastName: ["last name"], donorName: ["name"],
      donorEmail: ["email"], externalId: ["transaction id"],
      date: ["transaction date", "date"], amount: ["amount"],
      fund: ["fund"], campaign: ["campaign"], paymentMethod: ["payment type"], type: ["transaction type"],
    },
    noTarget: { "contact id": "Kindful's contact id; kept on each record and matched on FIRST when you re-import, before email or name" },
    checklist: [
      "In Kindful, export Transactions for all dates.",
      "Import that file here.",
      "Compare the total against Kindful's transaction total for the same dates.",
    ],
    loses: ["Notes and tasks, a separate export"],
  },
};
