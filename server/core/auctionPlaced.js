// server/core/auctionPlaced.js · FIX-163. WHAT AN AUCTION GIFT BOUGHT, placed in its event's auction, once.
//
// The gift is Core's; auctions are the programs product's (server/events/auctionPlaced.js registers here).
"use strict";
let P = null;
const register = f => { P = f; };
// gift: { giftId, item, fmvCents, cents }
async function placeOnce(x, orgId, { eventId, importId, who, gift }) {
  if (!P) require("../boot/signalReaders");
  return P(x, orgId, { eventId, importId, who, gift });
}
module.exports = { register, placeOnce };
