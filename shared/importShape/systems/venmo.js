// shared/importShape/systems/venmo.js · Venmo.
//
// SPLIT-5: moved VERBATIM from shared/sourcePresets.js. Nothing in it changed.

// STATEMENT: its statement file, as a preset on the mapper (shared/sourcePresets.js reads this)
export const STATEMENT = {

  // ── VENMO STATEMENT ──────────────────────────────────────────────────────
  // Venmo's CSV carries a preamble row before the header and signs its amounts
  // ("+ $50.00" / "- $20.00"), which `normalizeMoney` already reads. The
  // `Amount (total)` spelling, with the parenthesis, is the distinctive one.
  venmo_csv: {
    key: "venmo_csv",
    label: "Venmo statement",
    provider: "venmo",
    paymentMethod: "Venmo",
    confidence: "reported",
    help: "In Venmo on the web, open Statement, choose the month, and download the CSV.",
    columns: {
      date: ["datetime", "date"],
      externalId: ["id", "transaction id"],
      amount: ["amount (total)", "amount total", "amount"],
      donorName: ["from", "sender", "name"],
      donorEmail: ["from email", "email"],
      notes: ["note", "memo", "description"],
      fee: ["amount (fee)", "amount fee"],
    },
    typeColumn: ["type", "transaction type"],
    statusColumn: ["status"],
    completedStatuses: ["complete", "completed", "settled", "issued"],
    required: ["date", "amount", "externalId"],
  },
};
