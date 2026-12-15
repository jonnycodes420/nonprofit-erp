// server/insights/erasedMoves.js · ERASE-2. NO CARD OR MOVE NAMES SOMEONE ERASED.
//
// Home's deck and cards are stored, and drawn from the store while a new one is made. Someone erased since it was stored
// was still a name and a link on Home until then. So the read drops them: a move or an item about erased people only goes,
// and its tab counts what is left. (A deck made after the erasure has none: server/insights/insightsData.js.)
"use strict";

async function erasedIds(query, orgId) {
  return new Set((await query(`SELECT id FROM donors WHERE org_id = ? AND erased_at IS NOT NULL`, [orgId])).map(r => r.id));
}
// A move or a card's item: the people it is about (`ids`, `lead`, `key` for a person's own).
const about = (x, gone) => [x.lead, ...(x.ids || [])].filter(Boolean).some(id => gone.has(id));

function withoutErased(result, gone) {
  if (!result || !gone.size) return result;
  const deck = result.deck && result.deck.tabs ? { ...result.deck, tabs: result.deck.tabs.map(t => {
    const moves = (t.moves || []).filter(m => !about(m, gone));
    return moves.length === (t.moves || []).length ? t : { ...t, moves };
  }) } : result.deck;
  const cards = (result.cards || []).map(c => {
    const items = (c.items || []).filter(i => !about(i, gone));
    const ids = (c.ids || []).filter(id => !gone.has(id));
    return items.length === (c.items || []).length && ids.length === (c.ids || []).length ? c : { ...c, items, ids };
  }).filter((c, i) => c.items.length || !(result.cards[i].items || []).length);
  const ladder = (result.ladder || []).map(l => ((l.ids || []).some(id => gone.has(id)) ? { ...l, ids: l.ids.filter(id => !gone.has(id)) } : l));
  return { ...result, deck, ...(result.cards ? { cards } : {}), ...(result.ladder ? { ladder } : {}) };
}

module.exports = { erasedIds, withoutErased };
