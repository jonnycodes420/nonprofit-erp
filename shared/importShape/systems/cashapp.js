// shared/importShape/systems/cashapp.js · Cash App.
//
// SPLIT-5: moved VERBATIM from shared/sourcePresets.js. Nothing in it changed.

// STATEMENT: its statement file, as a preset on the mapper (shared/sourcePresets.js reads this)
export const STATEMENT = {

  // ── CASH APP STATEMENT ───────────────────────────────────────────────────
  // THE LEAST CONFIRMED OF THE THREE, and the brief said so: sources disagree
  // about whether Cash App exports a CSV at all or only monthly PDF
  // statements. The columns below are the commonly-reported CSV shape. If the
  // real export turns out to be PDF-only, this preset is withdrawn rather than
  // propped up — see NEEDS-JONATHAN.md §6. NO PDF PARSER WAS BUILT.
  cashapp_csv: {
    key: "cashapp_csv",
    label: "Cash App statement",
    provider: "cashapp",
    paymentMethod: "Cash App",
    confidence: "unconfirmed",
    help: "In Cash App, open your profile, then Documents, then Account Statements, and export the month as CSV.",
    columns: {
      date: ["date", "transaction date"],
      externalId: ["transaction id", "id", "reference id"],
      amount: ["amount", "net amount", "amount (usd)"],
      donorName: ["name of sender/receiver", "sender", "name", "counterparty"],
      notes: ["notes", "note", "description"],
      fee: ["fee", "fees"],
      currency: ["currency"],
    },
    typeColumn: ["transaction type", "type"],
    statusColumn: ["status"],
    completedStatuses: ["complete", "completed", "settled", "paid"],
    required: ["date", "amount"],
  },
};
