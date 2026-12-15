// shared/importShape/systems/paypal.js · PayPal: the Giving Fund's donations and the activity download.
//
// SPLIT-5: moved VERBATIM from shared/exportShapes.js and shared/sourcePresets.js. Nothing in it changed.

// SHAPES: its exports' columns, as the one reader knows them (shared/exportShapes.js reads this)
export const SHAPES = [
  {
    key: "ppgf", system: "PayPal Giving Fund", part: "donations",
    signals: ["payout transaction id", "program name", "reference information", "payout date", "donor first name"],
    columns: {
      "donation date": "date", "donor first name": "first", "donor last name": "last", "donor email": "email", "donation amount": "amount", "gross amount": "amount",
      "program name": "giftNote", "reference information": "giftNote", "payout date": "giftNote", "payout transaction id": "giftNote",
      "currency code": { role: "ignore", reason: "the currency, read with the amount" },
    },
  },
];

// STATEMENT: its statement file, as a preset on the mapper (shared/sourcePresets.js reads this)
export const STATEMENT = {
  // ── PAYPAL ACTIVITY DOWNLOAD ─────────────────────────────────────────────
  // The best-documented of the three. Its columns have been stable for years.
  paypal_csv: {
    key: "paypal_csv",
    label: "PayPal activity download",
    provider: "paypal",
    paymentMethod: "PayPal",
    confidence: "documented",
    help: "In PayPal, open Activity, then Statements, then Custom. Download the range as CSV.",
    // Candidate header spellings per mapper field, most likely first.
    columns: {
      date: ["date", "transaction date"],
      externalId: ["transaction id", "transaction reference id", "txn id"],
      amount: ["gross", "amount", "gross amount"],
      donorName: ["name", "from name", "payer name"],
      donorEmail: ["from email address", "sender email", "email", "payer email"],
      notes: ["item title", "subject", "note", "invoice number"],
      currency: ["currency"],
      fee: ["fee"],
    },
    typeColumn: ["type", "transaction type"],
    statusColumn: ["status"],
    // PayPal marks a completed payment plainly; anything else waits.
    completedStatuses: ["completed", "succeeded", "cleared"],
    required: ["date", "amount", "externalId"],
  },
};
