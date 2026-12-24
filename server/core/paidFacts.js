// server/core/paidFacts.js · FIX-90 item 3. WHAT A PAYMENT'S THANK-YOU SAYS ABOUT IT, FOR ANOTHER PRODUCT.
//
// The amount, the number to quote and the next charge are money's facts. A membership is paid for and thanked on its own
// page, so money registers the reader here (server/give/confirmation.js) and the page asks for it, naming no money table.
//
//   read(query, { orgId, tz, giftId, subscriptionId }) -> { amountWords, reference, referenceKind, nextCharge } or null
"use strict";
let read = null;
const register = fn => { read = fn; };
const paidFacts = async (query, about) => (read && about.giftId ? read(query, about) : null);

module.exports = { register, paidFacts };
