// server/outreach/draftGifts.js · ONE-MOVE-1 item 3. THE GIFTS ONE THANK-YOU DRAFT THANKS FOR.
//
// One person's gifts on one day make one draft (the fleet saw six donors with two drafts each
// for one day's giving). The draft keeps its first gift in gift_id and the day's others in
// also_gift_ids; every door that marks a draft sent thanks them all, and Undo puts each back.
"use strict";
const { ANY_AWAITING, SAME_DAY } = require("../../shared/numbers/thanks");

// The draft's gifts, first one first.
const giftIdsOf = d => [d.gift_id, ...((d && d.also_gift_ids) || [])].filter(Boolean);

// SQL: thank-you draft `t` thanks gift id placeholder `?` (its own, or one folded into it).
const COVERS = (t = "t") => `(${t}.gift_id = ? OR ? = ANY(${t}.also_gift_ids))`;
// SQL: draft `t` thanks any of the gift ids in array placeholder `?`.
const COVERS_ANY = (t = "t") => `(${t}.gift_id = ANY(?) OR ${t}.also_gift_ids && ?::text[])`;
// SQL: letter `t` waits, thanks for one gift alone, and isn't the one for a finished pledge (placeholder `finished`: its words).
const LONE = (t, finished) => `(${t}.sent_at IS NULL AND ${t}.skipped_at IS NULL AND cardinality(${t}.also_gift_ids) = 0 AND ${t}.body NOT LIKE ${finished})`;
// SQL: gift `g` has a letter of its own that stays its own: waiting, sent or set aside, but not one that waits for it alone (LONE).
const HAS_OWN = (g, finished) => `EXISTS (SELECT 1 FROM thank_you_drafts o WHERE o.org_id = ${g}.org_id AND o.gift_id = ${g}.id AND NOT ${LONE("o", finished)})`;

// FIX-70 item 2. These gifts were thanked another way: an open draft whose every gift is now thanked is done (marked sent); one with a gift
// still waiting stays in the queue for that gift. Answers the ids marked.
async function settle(query, orgId, giftIds) {
  return (await query(
    `UPDATE thank_you_drafts t SET sent_at = NOW()
      WHERE t.org_id = ? AND t.sent_at IS NULL AND t.skipped_at IS NULL AND ${COVERS_ANY("t")}
        AND NOT ${ANY_AWAITING("t.org_id", "t.gift_id || t.also_gift_ids")} RETURNING t.id`,
    [orgId, giftIds, giftIds])).map(r => r.id);
}

// The open draft for the same person's same day is found by queueThankYouDraft's own gift read
// (server/boot/helpers-2.js), so a gift costs no extra statement (capture1-zero-day's budget).

// FIX-270: this person's waiting letters that say these words, each with the gifts it covers.
const finishedLetters = async (query, orgId, donorId, words) => (await query(
  "SELECT gift_id, also_gift_ids FROM thank_you_drafts WHERE org_id = ? AND donor_id = ? AND sent_at IS NULL AND skipped_at IS NULL AND body LIKE ?",
  [orgId, donorId, `%${words}%`])).map(giftIdsOf);

// FIX-270: this gift's own letter, while it waits: the other gifts it covers. null when none waits.
const letterWaits = async (query, orgId, giftId) => {
  const [t] = await query("SELECT also_gift_ids FROM thank_you_drafts WHERE org_id = ? AND gift_id = ? AND sent_at IS NULL AND skipped_at IS NULL", [orgId, giftId]);
  return t ? t.also_gift_ids || [] : null;
};

// The waiting draft kept on this gift that thanks for others of its day too, or null.
const sharedDraftOf = async (query, orgId, giftId) => (await query(
  `SELECT id, gift_id, also_gift_ids, body FROM thank_you_drafts WHERE org_id = ? AND gift_id = ? AND cardinality(also_gift_ids) > 0 AND sent_at IS NULL AND skipped_at IS NULL`,
  [orgId, giftId]))[0] || null;

// Writes the shared letter `open` for its gifts, only while it still says and covers what was read. This gift's own LONE letter goes in
// the same statement, so the gift is never in two letters and never in none; if it has one that stays its own, nothing is written.
const join = async (query, orgId, open, { giftId, body, also, finished }) => (await query(
  `WITH j AS (UPDATE thank_you_drafts SET body = ?, also_gift_ids = ?
       WHERE id = ? AND org_id = ? AND sent_at IS NULL AND skipped_at IS NULL AND also_gift_ids = ?::text[] AND body = ?
         AND NOT EXISTS (SELECT 1 FROM thank_you_drafts o WHERE o.org_id = ? AND o.gift_id = ? AND o.id <> ? AND NOT ${LONE("o", "?")}) RETURNING id),
     gone AS (DELETE FROM thank_you_drafts o WHERE o.org_id = ? AND o.gift_id = ? AND o.id <> ? AND ${LONE("o", "?")} AND EXISTS (SELECT 1 FROM j))
   SELECT id FROM j`,
  [body, also, open.id, orgId, open.also_gift_ids || [], open.body, orgId, giftId, open.id, finished, orgId, giftId, open.id, finished])).length > 0;

// Two gifts of one day saved at the same moment each find no draft and write one each. Whoever wrote last sees the other's here and
// joins it (`again` queues the gift once more, and finds it). If the other was sent or moved meanwhile, this one stays. Under the
// person's lock, and looked at again there: of two who see each other, the second finds one left and keeps it. One statement when
// nobody else wrote, which is nearly always (capture1-zero-day's budget).
async function oneForTheDay(query, orgId, { id, donorId, finished }, again) {
  const beside = async () => (await query(
    `SELECT o.id FROM thank_you_drafts t
       JOIN thank_you_drafts o ON o.org_id = t.org_id AND o.donor_id = t.donor_id AND o.id <> t.id AND o.sent_at IS NULL AND o.skipped_at IS NULL AND o.body NOT LIKE ?
      WHERE t.id = ? AND t.org_id = ? AND ${LONE("t", "?")} AND ${SAME_DAY("t.org_id", "t.gift_id", "o.gift_id")} LIMIT 1`, [finished, id, orgId, finished])).length > 0;
  if (!(await beside())) return null;
  return require("../shared/personLock").withPersonLock("thank-you-draft", orgId, donorId, async () => (await beside()) ? again() : null);
}

module.exports = { join, oneForTheDay, sharedDraftOf, letterWaits, giftIdsOf, settle, COVERS, COVERS_ANY, HAS_OWN, finishedLetters };
