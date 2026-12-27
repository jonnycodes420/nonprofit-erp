// shared/numbers/retention.js · FIX-67 item 2. RETENTION THIS FISCAL YEAR, COMPUTED ONCE.
//
// The Dashboard and the Board each worked retention out for themselves: the
// Board through computeRetentionRate (the `retention` figure source), the
// Fundraising dashboard through `retention-window` over a fiscal window it
// built itself, the board pack through retained.retention, each rounded and
// worded its own way. Now:
//   · the window is `fiscalSoFar` (last fiscal year, whole, against this fiscal
//     year from its first day to today, in the org's own day);
//   · the people are `count`'s (retained.js GAVE_IN: a gift above zero, from a
//     person who counts, countsInTotals.js);
//   · the rate is retentionWords.js retentionPercent (a whole percent), and the
//     sentence is retentionWords.js RETENTION_WORDS.
// computeRetentionRate, the `retention` source and its two halves, the board
// pack and the Fundraising dashboard's fiscal choice read these. A surface
// that shows retention this fiscal year shows the `retention` figure.
"use strict";
const { RETENTION_WORDS, retentionPercent, RETENTION_FLOOR, retentionCounts, retentionFloorWhy } = require("../retentionWords.js");
const FY = require("./fiscalYear");

// The window: { from1, to1 } last fiscal year, { from0, to0 } this one to today, with their names.
function fiscalSoFar(today, sm, year = null) {
  const y = year == null ? FY.startYearOf(today, sm) : year;
  const cur = FY.yearStarting(y, sm), prev = FY.yearStarting(y - 1, sm);
  return { from1: prev.start, to1: prev.end, from0: cur.start, to0: cur.end < today ? cur.end : today,
    label: cur.chartLabel, prevLabel: prev.chartLabel, year: y, prevYear: y - 1, next: FY.yearStarting(y + 1, sm).start, fiscalStartMonth: sm };
}

// The people counted, for a window ({from1,to1,from0,to0}): { kept, prior, rate }.
async function count(query, orgId, w) {
  const { GAVE_IN } = require("./retained");
  const { LIVE } = require("./money");
  const [r] = await query(
    `SELECT COUNT(*) FILTER (WHERE ${GAVE_IN("d")})::int AS kept, COUNT(*)::int AS prior
       FROM donors d WHERE d.org_id = ? AND ${LIVE("d")} AND ${GAVE_IN("d")}`,
    [w.from0, w.to0, orgId, w.from1, w.to1]);
  return { kept: r.kept, prior: r.prior, rate: retentionPercent(r.kept, r.prior) };
}

// FIX-92 item 5: RETENTION AS HOME SAYS IT, from a computeRetentionRate result: the rate, or the counts and why there is
// none. Home's card is this (server/reports/homeCards.js), and Atlas reads the card.
const said = r => ({ rate: r.thinData ? null : r.retentionRate, retained: r.retained, prior: r.prevYearCount, label: r.period.label, prevLabel: r.period.prevLabel, thin: !!r.thinData,
  sentence: retentionCounts({ kept: r.retained, prior: r.prevYearCount, label: r.period.label, prevLabel: r.period.prevLabel }),
  floorWhy: r.thinData ? retentionFloorWhy(r.prevYearCount, (r.floor && r.floor.minPriorYearDonors) || undefined) : null });

module.exports = { RETENTION_WORDS, retentionPercent, RETENTION_FLOOR, retentionCounts, retentionFloorWhy, fiscalSoFar, count, said };
