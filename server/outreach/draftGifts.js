// server/outreach/draftGifts.js · ONE-MOVE-1 item 3. THE GIFTS ONE THANK-YOU DRAFT THANKS FOR.
//
// One person's gifts on one day make one draft (the fleet saw six donors with two drafts each
// for one day's giving). The draft keeps its first gift in gift_id and the day's others in
// also_gift_ids; every door that marks a draft sent thanks them all, and Undo puts each back.
"use strict";
const { ANY_AWAITING } = require("../../shared/numbers/thanks");

// The draft's gifts, first one first.
const giftIdsOf = d => [d.gift_id, ...((d && d.also_gift_ids) || [])].filter(Boolean);

// SQL: thank-you draft `t` thanks gift id placeholder `?` (its own, or one folded into it).
const COVERS = (t = "t") => `(${t}.gift_id = ? OR ? = ANY(${t}.also_gift_ids))`;
// SQL: draft `t` thanks any of the gift ids in array placeholder `?`.
const COVERS_ANY = (t = "t") => `(${t}.gift_id = ANY(?) OR ${t}.also_gift_ids && ?::text[])`;
// SQL: gift `g` has a letter of its own, waiting, sent or set aside.
const HAS_OWN = (g = "g") => `EXISTS (SELECT 1 FROM thank_you_drafts o WHERE o.org_id = ${g}.org_id AND o.gift_id = ${g}.id)`;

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

module.exports = { letterWaits, giftIdsOf, settle, COVERS, COVERS_ANY, HAS_OWN, finishedLetters };
