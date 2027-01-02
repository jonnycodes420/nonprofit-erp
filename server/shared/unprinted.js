// server/shared/unprinted.js · WHY A LETTER ISN'T PRINTED: WORDS THE PDF CAN'T DRAW. Read by the letter batches (receipts/letterSet.js) and a
// letter from a Settings template (routes/templates.js).
"use strict";
// FIX-312: a letter or label whose letters the PDF can't print isn't made: somebody else's letters, or a gap, never go in an
// envelope. The Word file prints any name, so `word` keeps them there.
const BY_HAND = "or write to them by hand";
const unprinted = (name, address, words = []) => {
  const { canPrint } = require("./pdfDoc");
  return !canPrint(name) ? `Steward can't print the letters in this name yet. Put the spelling you use on mail in the name on their record, ${BY_HAND}`
    : !address.every(canPrint) ? `Steward can't print the letters in this address yet. Put the address on their record the way you write it on mail, ${BY_HAND}`
    : !words.every(w => String(w || "").split(/\s+/).every(x => canPrint(x) || !/[\p{L}\p{N}]/u.test(x))) ? `Steward can't print some of the letters in this letter's own words yet. Change those words, ${BY_HAND}` : null;
};

const GOODS_UNPRINTED = `Steward can't print the letters in a gift's description yet. Change the Description of property on the gift, ${BY_HAND}`;

module.exports = { unprinted, GOODS_UNPRINTED };
