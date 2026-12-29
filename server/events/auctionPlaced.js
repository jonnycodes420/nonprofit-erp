// server/events/auctionPlaced.js · FIX-163. One gift's item, placed as an import places it (auctionImport.js). An item this gift
// already paid for is left alone, and the item, its bidder and the winning bid are saved together, so it is safe to ask twice.
"use strict";
const { newId, randomHex } = require("../shared/newId");
require("../core/auctionPlaced").register(async ({ query, run }, orgId, { eventId, importId, who, gift }) => {
  if ((await query("SELECT 1 FROM auction_items WHERE org_id=? AND paid_gift_id=? LIMIT 1", [orgId, gift.giftId])).length) return null;
  return require("../core/signals").together(() => require("./auctionImport").placeAuctionItems({ query, run, newId, randomHex }, orgId, { eventId, importId, who, written: [gift] }));
});
