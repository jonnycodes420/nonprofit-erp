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

// FIX-73 item 1: for drafts that say "your first gift", how many counted gifts that person had on or before its day
// (shared/numbers/giftCount.js giftsUpTo, for many at once): Map gift id -> n. giftText.js restateFirst reads it.
async function beforeFirst(query, orgId, drafts) {
  const GT = require("../../shared/numbers/giftText"), { COUNTED } = require("../../shared/numbers/giftCount");
  const ids = drafts.filter(d => GT.saysFirst(d.body)).map(d => d.gift_id).filter(Boolean);
  if (!ids.length) return new Map();
  const rows = await query(`SELECT t.id, COUNT(o.id)::int AS n FROM gifts t JOIN gifts o ON o.org_id = t.org_id AND o.donor_id = t.donor_id AND o.id <> t.id
       AND o.date IS NOT NULL AND LEFT(o.date, 10) <= LEFT(t.date, 10) AND ${COUNTED("o")} WHERE t.org_id = ? AND t.id = ANY(?::text[]) GROUP BY t.id`, [orgId, ids]);
  return new Map(rows.map(r => [r.id, Number(r.n)]));
}

module.exports = { beforeFirst, giftIdsOf, settle, COVERS, COVERS_ANY };
