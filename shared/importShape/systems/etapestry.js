// shared/importShape/systems/etapestry.js · Blackbaud eTapestry.
//
// SPLIT-5: moved VERBATIM from shared/exportShapes.js. Nothing in it changed.

// SHAPES: its exports' columns, as the one reader knows them (shared/exportShapes.js reads this)
export const SHAPES = [
  {
    key: "etapestry", system: "Blackbaud eTapestry", part: "journal",
    signals: ["journal entry date", "journal entry type", "approach", "letter", "received", "account number"],
    columns: {
      "account number": "externalId", "journal entry date": "date", "received": "amount", "fund": "fund", "campaign": "campaign",
      "approach": "giftNote", "letter": "giftNote",
      "journal entry type": { role: "status", values: { gift: "received", payment: "received", "recurring gift": "received", "split gift": "received",
        pledge: "pledged", "recurring gift schedule": "void", note: "void", contact: "void" } },
      "account name": { role: "ignore", reason: "the same person as First Name and Last Name, which Steward reads" },
    },
  },
];
