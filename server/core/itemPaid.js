// server/core/itemPaid.js · FIX-231. WHETHER A WON AUCTION ITEM IS PAID, for a product that isn't Events.
//
// Events keeps the auction and answers here (server/events/auctionPaid.js, where each of these is explained). When an item is
// paid, two other products have something to put right: Outreach closes the step and sets aside the email that asked for the
// money (server/outreach/itemPaid.js), and Money says what a receipt already sent claims (server/receipts/itemReceipts.js).
// server/boot/signalReaders.js loads all three.
"use strict";
const P = {};
const answer = (product, fns) => { P[product] = fns; };
const ask = (product, name) => (...x) => {
  if (!P[product]) require("../boot/signalReaders");
  return P[product][name](...x);
};
const events = Object.fromEntries(["PAID_SQL", "itemPaid", "cardPage", "winningBid", "claim", "mark", "settle", "fits", "unpaidWinner", "saysWhatItBought", "valueOf", "notSent"].map(n => [n, ask("events", n)]));

module.exports = { answer, ...events, closeStep: ask("outreach", "closeStep"), setAside: ask("outreach", "setAside"), overstated: ask("money", "overstated"), statesValue: ask("money", "statesValue") };
