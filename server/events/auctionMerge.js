// server/events/auctionMerge.js · FIX-231. Events' part of a merge (server/donors/mergeParts.js): of two copies of one gift, the
// one that paid for an auction item is never the one taken off, or the item would be unpaid and its winner asked again.
"use strict";
require("../donors/mergeParts").on("auctions", {
  async about(query, orgId, giftIds) {
    const rows = await query("SELECT DISTINCT i.paid_gift_id AS id FROM auction_items i WHERE i.org_id = ? AND i.paid_gift_id = ANY(?::text[])", [orgId, giftIds]);
    return Object.fromEntries(rows.map(r => [r.id, { auction: true }]));
  },
});
