// server/insights/fiveStake.js · HONEST-6 item 5, FIX-91 item 1. WHAT IS AT STAKE FOR EVERYBODY ON THE DECK, READ ONCE, BEFORE ANYBODY IS PICKED.
//
// HONEST-6: each stake on This week's five is a figure source's value, so the number on the row opens its rows
// (shared/numbers/atStake.js stakeSource names the source).
//
// FIX-91 (fleet, 24 Dec): a lapsed donor with $450 at stake was first on the Call List and not in Home's five, whose top was
// $375. Home picked its five by a guess (Insights' 12 months to the last gift in the file) and only then read what was
// at stake for the five it had picked; the Call List read it for 25. Now shared/numbers/stakes.js reads it for every move, in
// one statement, and the pick is made by it (weekFive.js rankMoves). This puts each stake on its row. It reads nothing.
"use strict";
const AT = require("../../shared/numbers/atStake");
const { stakeKey } = require("../../shared/numbers/stakes");
const { formatCentsPlain: usd } = require("../money/cents");

// Puts each row's stake on it, from the stakes already read; the sentence is the figure's own. Reads nothing.
async function putStakes(rows, stakes) {
  const FS = require("../figures");
  await Promise.all(rows.map(async r => {
    const s = stakes.get(stakeKey(r));
    if (!s) return;
    Object.assign(r, { figure: s.figure, stakeSource: s.source, stakeCents: s.cents, stakeWords: usd(s.cents), figureWords: AT.WORDS[s.figure],
      stakeDefinition: (await FS.figureSentence(s.source).catch(() => null)) || "" });
  }));
  return rows;
}

module.exports = { putStakes };
