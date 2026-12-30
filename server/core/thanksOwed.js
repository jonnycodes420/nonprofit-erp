// server/core/thanksOwed.js · FIX-309. WHAT A GIFT THAT IS LEAVING THE FILE ASKS OF CORE, for its thank-you
// (server/donors/giftThanks.js). It reads, and holds; it writes nothing. `query` is the caller's transaction's.
"use strict";
const { THANKED } = require("../../shared/numbers/thanks");

// The gift, and whether it was thanked: { id, donor_id, thanked }, or null when it is gone.
const theGift = async (query, orgId, giftId) => (await query(`SELECT g.id, g.donor_id, ${THANKED("g")} AS thanked FROM gifts g WHERE g.id = ? AND g.org_id = ?`, [giftId, orgId]))[0] || null;
const isThanked = async (query, orgId, giftId) => ((await theGift(query, orgId, giftId)) || {}).thanked === true;

// A person's gifts owed a thank-you (shared/numbers/mayAsk.js), newest first. `opens`: a gift of its kind opens a step; an
// imported one and a monthly plan's own charge never do.
const owed = async (query, orgId, donorId) => query(
  `SELECT g.id, g.created_at, g.import_id IS NULL AND g.recurring_subscription_id IS NULL AS opens
     FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
    WHERE g.org_id = ? AND g.donor_id = ? AND ${require("../../shared/numbers/mayAsk").OWED("g", "d")}
    ORDER BY g.date DESC, g.created_at DESC, g.id DESC`, [orgId, donorId, await require("../../shared/numbers/stewardStart").stewardStartFor(query, orgId), orgId]);
// The same, held in id order until the transaction ends, `giftId` among them: one being thanked at this moment is waited for.
async function holdOwed(query, orgId, donorId, giftId) {
  const seen = donorId ? await owed(query, orgId, donorId) : [];
  if (!seen.length) return seen;
  await query("SELECT id FROM gifts WHERE org_id = ? AND id = ANY(?::text[]) ORDER BY id FOR UPDATE", [orgId, [...new Set([giftId, ...seen.map(g => g.id)])]]);
  return owed(query, orgId, donorId);
}
// Outside any removal: the gift a step thanked for is gone, and nothing else of theirs waits.
const nothingLeft = async (query, orgId, donorId, giftId) => !(await theGift(query, orgId, giftId)) && !(await owed(query, orgId, donorId)).length;

module.exports = { theGift, isThanked, holdOwed, nothingLeft };
