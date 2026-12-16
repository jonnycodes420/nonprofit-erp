// server/insights/askHolds.js · HONEST-15 item 1. A STORED DECK AND ITS CARDS, AS THEY MAY BE SHOWN NOW.
//
// Who is held from an ask right now is shared/numbers/mayAsk.js holdsFor and owedFor; this puts it on a stored answer.
"use strict";
const { holdsFor, owedFor } = require("../../shared/numbers/mayAsk");

// A deck as it may be shown now: nobody on it is asked while a gift of theirs waits for a thank-you.
async function heldDeck(query, orgId, deck, asOf) {
  const ids = [...new Set(((deck && deck.tabs) || []).flatMap(t => (t.moves || []).flatMap(m => [m.lead, ...(m.ids || [])])))].filter(Boolean);
  if (!ids.length) return deck;
  const owed = await owedFor(query, orgId, ids, asOf);
  const outs = await query(`SELECT DISTINCT ON (item_key) item_key, state, until::text AS until FROM insight_outcomes
                             WHERE org_id=? AND kind='thank' ORDER BY item_key, created_at DESC`, [orgId]);
  const off = outs.filter(o => o.state !== "snoozed" || (o.until && o.until > asOf)).map(o => o.item_key);
  return require("./thankFirst").applyHolds(deck, owed, { asOf, gone: giftId => off.some(k => k.endsWith(`:${giftId}`)) });
}
// The cards of an answer still being rebuilt (a fresh one was built from these same rows).
async function heldCards(query, orgId, cards, asOf) {
  return require("./thankFirst").cardsWithout(cards, await holdsFor(query, orgId, (cards || []).flatMap(c => (c.items || []).flatMap(it => it.ids || [])), asOf));
}

module.exports = { heldDeck, heldCards };
