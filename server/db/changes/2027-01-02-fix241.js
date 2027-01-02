// server/db/changes/2027-01-02-fix241.js · FIX-241. TWO ERASED BIDDERS IN ONE AUCTION.
//
// An erased person's bids stay, with no address on them. "One address, one bidder" counts only bidders who have one, or the second person
// erased from the same auction would be refused by the first.
// Safe because: the build before this one only reads the rule as a refusal of a
// second bidder with the same address, and that refusal stands under the new name.
exports.run = async db => {
  await db.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_auction_bidders_one_address ON auction_bidders (auction_id, lower(email)) WHERE email <> ''`);
  await db.query(`DROP INDEX IF EXISTS uq_auction_bidders_email`);
};
