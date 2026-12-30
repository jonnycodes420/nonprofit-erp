// server/majorGifts/proposalMoves.js · FIX-66 item 4. A PROPOSAL SAYS THANK FIRST WHEN THE PERSON'S MOVE IS THANK.
//
// Jarvis, 18 Dec: Home said "thank first" for an unthanked $15,000 gift while Major Gifts showed "Asked $25,000" for
// the same person, an ask below her $40,000 of the last twelve months. A proposal is an ask a person entered: it
// keeps its amount, and each open one now carries the person's one next move (shared/numbers/nextMove.js), so the
// card says to thank first and says when its amount is below the last twelve months. Nothing here changes a number.
"use strict";
const NM = require("../../shared/numbers/nextMove");

// proposals: rows of proposalRow ({ donorId, askCents, stage }). openKeys: the open stages. Returns the same rows,
// each open one with `move`: { move, askHeld, line } (line null when there is nothing to say).
async function withMoves(query, orgId, proposals, openKeys, apart = null) {
  const open = (proposals || []).filter(p => openKeys.includes(p.stage) && p.donorId);
  if (!open.length) return proposals;
  const ids = open.map(p => p.donorId), reads = await NM.readsFor(query, orgId, ids, null, apart && await apart(ids));
  return proposals.map(p => {
    if (!openKeys.includes(p.stage) || !reads.has(p.donorId)) return p;
    const m = NM.nextMove({ ...reads.get(p.donorId), proposalCents: p.askCents });
    return { ...p, move: { move: m.move, askHeld: m.askHeld, mark: m.mark, line: m.proposalLine, last12Cents: m.last12Cents } };
  });
}

module.exports = { withMoves };
