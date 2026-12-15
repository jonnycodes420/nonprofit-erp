// shared/importShape/systems/networkforgood.js · Network for Good.
//
// SPLIT-5: moved VERBATIM from shared/migrationPresets.js. Nothing in it changed.

// MIGRATION: its answers for the column mapper (shared/migrationPresets.js reads this)
export const MIGRATION = {
  networkforgood: {
    label: "Network for Good",
    confidence: "documented-not-walked",
    signals: ["donor first name", "donor last name", "designation"],
    columns: {
      firstName: ["donor first name"], lastName: ["donor last name"], donorEmail: ["donor email"],
      externalId: ["donation id", "transaction id"],
      date: ["donation date"], amount: ["donation amount"],
      fund: ["designation"], campaign: ["campaign"], paymentMethod: ["payment method"], stage: ["status"],
    },
    noTarget: {},
    checklist: [
      "In Network for Good, run the Donations report for all dates and export it.",
      "Import that file here. Refunded and failed donations are set aside and listed, never counted.",
      "Compare the total against the report's own total of completed donations.",
    ],
    loses: ["Fees (Steward records the gift, not the processor's cut)"],
  },
};
