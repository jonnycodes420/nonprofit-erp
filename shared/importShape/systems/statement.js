// shared/importShape/systems/statement.js · A bank or other statement.
//
// SPLIT-5: moved VERBATIM from shared/sourcePresets.js. Nothing in it changed.

// STATEMENT: its statement file, as a preset on the mapper (shared/sourcePresets.js reads this)
export const STATEMENT = {

  // ── A BANK OR OTHER STATEMENT (BUILD-92 A4) ──────────────────────────────
  // THE GENERIC ONE, and deliberately the ONLY new preset this build adds.
  //
  // The brief's rule, kept: no named preset for Givelify, Tithe.ly or anyone
  // else without a REAL exported file in the repo to build it against. There
  // is none for any of them (and none for the three above either — see
  // NEEDS-JONATHAN.md §6), so guessing a vendor's column spellings would be a
  // preset that fails quietly on the one file that matters. Instead there is
  // one preset that admits it knows nothing about the file and asks.
  //
  // She picks the date, amount and name columns ONCE, names the source
  // ("Zelle at Central Bank"), says whether negative rows are dropped, and the
  // mapping is SAVED under that name. Next month is zero clicks.
  //
  // `generic: true` keeps it out of detectSourcePreset: a preset that matches
  // any file with a date and an amount would win against every real one.
  generic_statement: {
    key: "generic_statement",
    label: "A bank or other statement",
    provider: "statement",
    paymentMethod: "Bank statement",
    confidence: "asked",
    generic: true,
    help: "Export the month from your bank or payment app as CSV. Steward will ask which columns are the date, the amount and the name, and remember your answer.",
    // Candidates are a STARTING GUESS for the three questions, never an
    // answer: whatever the file calls its columns, the human confirms.
    columns: {
      date: ["date", "transaction date", "posted date", "posting date", "value date"],
      amount: ["amount", "credit", "deposit", "amount (usd)", "transaction amount"],
      donorName: ["name", "description", "payer", "sender", "from", "counterparty", "payee"],
      donorEmail: ["email", "from email", "payer email"],
      notes: ["memo", "note", "notes", "reference", "details", "description"],
      externalId: ["transaction id", "reference id", "id", "reference number", "confirmation number"],
    },
    typeColumn: ["type", "transaction type"],
    statusColumn: ["status"],
    completedStatuses: ["complete", "completed", "settled", "posted", "cleared", "paid"],
    // NO externalId requirement. That is the whole point: a bank statement
    // usually has no transaction id, and the hash below stands in for one.
    required: ["date", "amount"],
  },
};
