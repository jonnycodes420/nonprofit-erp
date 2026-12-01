// HONEST-6 item 4 · A WAITING AMOUNT THE OLD READER CUT SHORT IS SET ASIDE, NOT SHOWN BESIDE THE RIGHT ONE.
//
// Fleet: "Atlas banner on the Fundraising page shows the Ottoline gift twice, at $6,345.50 and $6,345." MONEY-1
// (W-1130-Atlas-01) fixed the reader, so a new line reads $6,345.50; the line written before it still waited on its
// old $6,345, and the page listed both. A fix that stops new bad rows does not clear the old ones, so this reads
// each waiting gift or pledge line's own words again with today's reader. When today's reader finds the same
// whole dollars plus the cents the old one dropped, the line is that misreading: it is set aside, with a sentence
// that says why, and the line read right stays. Nothing else is called a misreading (two numbers in one sentence,
// a different amount): only the cents MONEY-1's reader lost.
"use strict";

// The cents today's reader takes from the card's words when the card's amount is that same reading with its cents
// dropped; otherwise null. `read` is shared/atlas.js amountFromWords.
function misreadCents(card, read) {
  // A card's cents are stored as a whole number of cents (routes/atlas.js addCard), so they are compared as they are.
  if (!card || card.kind !== "money" || !Number.isInteger(card.cents) || !card.quote) return null;
  const now = read(String(card.quote));
  const was = card.cents;
  if (!now || now === was || now % 100 === 0) return null;
  return Math.floor(now / 100) * 100 === was ? now : null;
}

const SET_ASIDE = (usd, was, now) => `Set aside: an older reading took ${usd(was)} from these words. They say ${usd(now)}, and that line is the one to use.`;

module.exports = { misreadCents, SET_ASIDE };
