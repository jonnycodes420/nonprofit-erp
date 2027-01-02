// server/db/changes/2026-12-29-fix289.js · FIX-289, part 2. WHAT THE DONOR PICKED, ON AN UNFINISHED GIFT.
//
// `amount` is what Stripe was asked for, so it holds the card fee when the donor added it. These are what they picked: the amount
// before that fee, the fund, and whether they added the fee. Null on an older record (server/give/finishLink.js).
exports.run = async db => {
  await db.query(`ALTER TABLE gift_starts ADD COLUMN IF NOT EXISTS picked_amount NUMERIC(14,2)`);
  await db.query(`ALTER TABLE gift_starts ADD COLUMN IF NOT EXISTS picked_fund_id TEXT`);
  await db.query(`ALTER TABLE gift_starts ADD COLUMN IF NOT EXISTS picked_cover_fee BOOLEAN`);
};
