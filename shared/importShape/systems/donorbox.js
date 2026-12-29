// shared/importShape/systems/donorbox.js · Donorbox.
//
// SPLIT-5: moved VERBATIM from shared/exportShapes.js. Nothing in it changed.
import { FEES } from "./words.js";

// SHAPES: its exports' columns, as the one reader knows them (shared/exportShapes.js reads this)
export const SHAPES = [
  {
    key: "donorbox", system: "Donorbox", part: "donations", adaptive: true,
    fees: [["total fee"], ["processing fee", "platform fee"]],
    signals: ["make donation anonymous", "converted amount", "processing fee", "platform fee", "net amount", "donor first name", "recurring donation"],
    columns: {
      "donor first name": "first", "donor last name": "last", "donor email": "email", "donation date": "date", "amount": "amount",
      "donation type": "method", "designation": "fund", "campaign": "campaign", "comment": "note", "recurring donation": "giftNote",
      "make donation anonymous": "anonymous",   // FIX-200: it was only a note, and the donor who asked not to be named was named
      "receipt id": "giftNote", "receipt number": "giftNote",   // FIX-112: the number on the receipt the donor holds
      "name": { role: "ignore", reason: "the same person as Donor First Name and Donor Last Name, which Steward reads" },
      "converted amount": { role: "ignore", reason: "the amount in another currency; Amount is the gift" },
      "processing fee": { role: "ignore", reason: FEES }, "platform fee": { role: "ignore", reason: FEES }, "total fee": { role: "ignore", reason: FEES },
      "net amount": { role: "ignore", reason: FEES }, "fee covered": { role: "ignore", reason: FEES },
      "currency": { role: "ignore", reason: "the currency, read with the amount" }, "donor's phone": "phone", "phone": "phone",
    },
  },
];
