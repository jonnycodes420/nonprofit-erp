// server/shared/templateLeft.js · FIX-277. A FIELD NOBODY FILLED IN A SAVED LETTER OR ONE-PERSON EMAIL (message_templates).
// Brand kit's templates and the email editor save the same words, so both ask here, and so does every use of them.
"use strict";
const U = require("../../shared/numbers/unfilled");
const NAMES = require("./fieldNames");
const KIT = import("../../shared/brandKit.js");

// Filled the way a draft is, with every field having something: what still shows is what nobody can fill.
// "[Add a line of your own]" stays: it is hers to write over, and the send stops it until she does.
async function leftInTemplate(...texts) {
  const B = await KIT, all = Object.fromEntries(B.MERGE_FIELDS.map(f => [f.key, "x"]));
  return [...new Set(texts.flatMap(t => [...U.unfilledIn(t, { paper: true }), ...U.spelledRight(B.renderTemplate(t, all).text),
    ...NAMES.bracketed(t), ...B.placeholdersIn(t).filter(p => /^\[(?!add )/i.test(p))]))];
}
const pick = left => (left.length === 1 ? "Pick the field from the list" : "Pick the fields from the list");
const refuseSave = left => `${U.wouldReach(left)} ${pick(left)}.`;
const refuseUse = left => `This template still has ${U.andList(left)} in it. Open it, ${pick(left).toLowerCase()}, and save it.`;

module.exports = { leftInTemplate, refuseSave, refuseUse };
