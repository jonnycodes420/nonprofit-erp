// server/reports/movesSource.js · AGENT-6 item 4. The figure source that opens each group of "why giving changed". The
// rule and the rows are shared/numbers/givingMoves.js.
"use strict";
const { MOVES, givingMovesSql } = require("../../shared/numbers/givingMoves");

module.exports = function movesSource({ FigureParamError }) {
  return {
    "giving-moves": {
      label: "What changed in giving",
      measure: p => p.measure || "sum",
      params: { from: "date:required", to: "date:required", prevFrom: "date:required", prevTo: "date:required", kind: "word:required", measure: "measure" },
      sentence: (p, dd) => `Each person who ${(MOVES[p.kind] || MOVES.stopped).says}: ${dd(p.from)} to ${dd(p.to)}, against ${dd(p.prevFrom)} to ${dd(p.prevTo)}. The amount is what they gave in this stretch less what they gave in the earlier one.`,
      sql: (orgId, p) => {
        if (!Object.prototype.hasOwnProperty.call(MOVES, p.kind)) throw new FigureParamError(`kind is ${Object.keys(MOVES).join(", ")}.`);
        return givingMovesSql(orgId, p);
      },
    },
  };
};
