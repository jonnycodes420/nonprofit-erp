// server/donors/giftOnFile.js · SAFE-5 item 2. THE GIFT FORM ASKS BEFORE IT RECORDS A GIFT ALREADY ON FILE.
//
// Fleet (5 to 6 Dec): "The identical $25 gift submitted three times in separate forms landed three times."
// The deposit sheet's rule from SAFE-4 (server/imports/depositKnown.js, shared/depositSheet.js), on one gift:
// the same person, the same amount to the cent and the same date as a gift of theirs already on file (a gift,
// not a refund) is "Already on file: $25 from Ana Ruiz, Dec 5. Record it anyway?". It asks; she can still record
// it (confirmOnFile). SAFE-6: asked by server/donors/giftAsks.js, the one step every door a person types a gift
// into calls; a replay of the same press is never asked.
// CONNECT-5 item 5: a gift of theirs that came in from a giving source, Stripe or a file, for the same amount and within
// two days, asks too: "This looks like the $3,000 that came in from PayPal on Dec 10." Whether it looks like it is the
// rule every source and import uses (server/connections/sameGift.js), so the form never misses one they would ask about.
"use strict";
const SAME = require("../connections/sameGift");

// The form's question, or null: { code, sentence, giftId } for a 409. Both questions are one statement (findSameGifts
// "form"): every gift a person types waits on it.
async function askOnFile(query, { orgId, donorId, cents, date }) {
  if (!donorId || !(cents > 0)) return null;
  const g = (await SAME.findSameGifts(query, orgId, [{ donorId, amountCents: cents, occurredAt: String(date || "").slice(0, 10) }], { arrived: "form" })).get(0);
  if (!g) return null;
  const at = { error: "already_on_file", code: "already_on_file", giftId: g.id };
  if (!g.on_file) return { ...at, cameIn: true, donorId: g.donor_id, sentence: `${SAME.cameInSentence(cents, g, date)}.` };
  const { onFileWords } = await import("../../shared/depositSheet.js");
  return { ...at, sentence: `${onFileWords(cents, g.donor_name, g.date)}. Record it anyway?` };
}

module.exports = { askOnFile };
