// server/atlas/cards.js · FIX-198. A REQUEST'S CARDS, WRITTEN ONE AT A TIME.
//
// Every writer used to read the whole list, change one card and write the list back, so two gifts recorded at the same
// moment could lose one's gift id, and its Undo with it. Each write is one statement now, on the one card it is about.
"use strict";

// Adds `patch` to one card, only while it is in `whileState` when one is given.
const patchCard = (run, orgId, memoId, cardId, patch, whileState = null) =>
  run(`UPDATE voice_memos SET cards = (SELECT jsonb_agg(CASE WHEN c.v->>'id' = ? AND (?::text IS NULL OR c.v->>'state' = ?) THEN c.v || ?::jsonb ELSE c.v END ORDER BY c.n)
                                         FROM jsonb_array_elements(cards) WITH ORDINALITY AS c(v, n))
        WHERE id=? AND org_id=? AND jsonb_typeof(cards)='array' AND jsonb_array_length(cards) > 0`, [cardId, whileState, whileState, JSON.stringify(patch), memoId, orgId]);
const appendCards = (run, orgId, memoId, more) =>
  run("UPDATE voice_memos SET cards = COALESCE(cards, '[]'::jsonb) || ?::jsonb WHERE id=? AND org_id=?", [JSON.stringify(more), memoId, orgId]);

module.exports = { patchCard, appendCards };
