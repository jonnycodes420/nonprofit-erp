// server/insights/reviewUnmerged.js · FIX-249. A ROW MARKED "NOT A GIFT" WHILE ITS PERSON WAS MERGED, ONCE THAT MERGE IS UNDONE.
//
// The review keeps the gift whole for its own Undo (insight_reviews.row_data, and `_with` for what went with it) and the person it
// was from. This part of a merge's Undo (server/donors/mergeParts.js) corrects both, by the merge's own lists
// (server/dataHealth/mergeGiftCopies.js `fix`), and answers the Finance lines the decisions made, which go back with them.
"use strict";
const { queryTx, runTx } = require("../db/query");

async function copiesBack(client, { orgId, keptId, mergedId, gifts, asideGifts, fix }) {
  const rows = await queryTx(client, `SELECT gift_id, donor_id, row_data, fin_id, fin_prev FROM insight_reviews WHERE org_id = ? AND (gift_id = ANY(?::text[]) OR strpos(row_data::text, ?) > 0)
      ORDER BY gift_id FOR UPDATE`, [orgId, [...gifts, ...asideGifts], keptId]);
  const moved = new Set(gifts), lines = [];
  for (const r of rows) {
    const w = r.row_data, mine = moved.has(r.gift_id);
    if (w) {
      const kept = w._with || {}, credits = kept.gift_soft_credits || [];
      const did = fix(w, [...(r.fin_prev ? [r.fin_prev] : []), ...Object.entries(kept).filter(([t]) => t !== "gift_soft_credits").flatMap(([, list]) => list || [])], credits);
      if (credits.length) w._with = { ...kept, gift_soft_credits: credits };
      if (did.resize) w._resize = true;
    }
    if (mine && r.fin_id) lines.push(r.fin_id);
    await runTx(client, "UPDATE insight_reviews SET donor_id = ?, row_data = ?::jsonb, fin_prev = ?::jsonb WHERE org_id = ? AND gift_id = ?",
      [mine && r.donor_id === keptId ? mergedId : r.donor_id, w ? JSON.stringify(w) : null, r.fin_prev ? JSON.stringify(r.fin_prev) : null, orgId, r.gift_id]);
  }
  return lines;
}

require("../donors/mergeParts").on("reviews", { copiesBack });
