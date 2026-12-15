// shared/importShape/systems/zeffy.js · Zeffy.
//
// SPLIT-5: moved VERBATIM from shared/migrationPresets.js. Nothing in it changed.

// MIGRATION: its answers for the column mapper (shared/migrationPresets.js reads this)
export const MIGRATION = {
  zeffy: {
    label: "Zeffy",
    confidence: "documented-not-walked",
    signals: ["form name", "payment status", "payment id"],
    columns: {
      firstName: ["first name"], lastName: ["last name"], donorName: ["name"],
      donorEmail: ["email"], externalId: ["payment id"],
      date: ["payment date", "date"], amount: ["amount"],
      campaign: ["form name"], paymentMethod: ["payment method"], stage: ["payment status"],
    },
    noTarget: {},
    checklist: [
      "In Zeffy, open Payments and export all of them.",
      "Import that file here. Refunded payments are set aside and listed, never counted.",
      "If Zeffy is staying, connect it under Settings → Integrations instead, so new gifts arrive on their own.",
    ],
    loses: ["Zeffy's tip line, which is Zeffy's revenue, not the organisation's"],
  },
};
