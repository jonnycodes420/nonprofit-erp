// shared/importShape/systems/givebutter.js · Givebutter.
//
// SPLIT-5: moved VERBATIM from shared/exportShapes.js and shared/migrationPresets.js. Nothing in it changed.
import { FEES } from "./words.js";

// SHAPES: its exports' columns, as the one reader knows them (shared/exportShapes.js reads this)
export const SHAPES = [
  {
    key: "givebutter", system: "Givebutter", part: "transactions",
    signals: ["campaign title", "campaign code", "fund code", "fee covered", "payout"],
    columns: { "transaction id": "giftId", "campaign title": "campaign", "campaign code": "giftNote", "fund code": "fund", "transaction date": "date",
      "fee": { role: "ignore", reason: FEES }, "fee covered": { role: "ignore", reason: FEES }, "payout": { role: "ignore", reason: FEES },
      "method": "method", "status": "status" },
  },
];

// MIGRATION: its answers for the column mapper (shared/migrationPresets.js reads this)
export const MIGRATION = {
  givebutter: {
    label: "Givebutter",
    confidence: "documented-not-walked",
    signals: ["campaign title", "fund code", "status"],
    columns: {
      firstName: ["first name"], lastName: ["last name"], donorName: ["name"],
      donorEmail: ["email"], externalId: ["transaction id"],
      date: ["transaction date", "date"], amount: ["amount"],
      campaign: ["campaign title"], fund: ["fund code", "fund"], paymentMethod: ["method", "payment method"],
      stage: ["status"],
    },
    noTarget: {
      "fee": "Steward records the gift, not the processor's cut",
      "fee covered": "Steward records the gift, not the processor's cut",
    },
    checklist: [
      "In Givebutter, open Transactions and export all of them.",
      "Import that file here. Refunded and failed transactions are set aside and listed, never counted.",
      "If Givebutter is staying, connect it under Settings → Integrations instead, so new gifts arrive on their own.",
    ],
    loses: ["Fees", "Teams and peer fundraiser pages"],
  },
};
