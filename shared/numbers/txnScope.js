// shared/numbers/txnScope.js · SCOPE-1 item 1. FINANCE TRANSACTIONS SAYS WHAT IT COUNTS, AND FOOTS.
//
// The fleet (waves 88, 91, 95, 191, 280): "2026 headline '338 lines, $2,561,324.06 in' vs Giving summary calendar 2026
// '$2,796,917.74 / 1,572 gifts'... All-years '360 lines, $2,682,919.06 in' foots to neither lifetime nor Posted
// ($2,682,626.06 / 342; off $293.00 and 18 lines)." Nothing was wrong with the money: Transactions lists POSTED ledger
// lines (a gift's line, a refund's line, a split gift's line per fund, other income and money out), and the page never
// said so. Its Type filter could not separate the gifts from the other lines, so nobody could make it foot.
//
// One rule here, read by the screen and by the truth check (tests/lib/scope1Checks.js):
//   a GIFT line is a line that carries a gift (`gift_id`): the gift's own line, a part of a split gift, or its refund.
//   OTHER INCOME is an income line with no gift (a bake sale's cash typed in, a grant payment).
//   MONEY OUT is an expense line.
// and one footing: the gift lines, less their refunds, are Posted to the cent; Posted + Waiting to post + History only is
// every gift on file (lifetime). Each step is named in cents. The $27.50 on staging is the other income ($40, one bake
// sale) less the money out ($12.50): it is why Overview's fund balances sit $27.50 above Posted.
// Pure: no clock, no database, so the browser bundles it.
"use strict";
const PLANT = typeof process !== "undefined" && process.env && process.env.TEST_MODE === "1" ? String(process.env.SCOPE1_PLANT || "") : "";   // tests plant defects here

const centsOf = v => Math.round(Number(v || 0) * 100);
const usd = c => (c < 0 ? "−" : "") + "$" + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: Math.abs(c) % 100 ? 2 : 0, maximumFractionDigits: 2 });
const n = (k, one, many) => `${Number(k).toLocaleString("en-US")} ${k === 1 ? one : many}`;

// The three kinds a line is, for the Type filter and the footing.
function lineGroup(row) {
  if (!row) return "other";
  if (row.type === "expense") return "out";
  if (row.gift_id || PLANT === "nongift") return "gift";   // the planted defect: a line with no gift counted as a gift
  return "other";
}

// The Type filter's options, in order. "" is every line.
const TYPE_OPTIONS = [
  ["", "All types"],
  ["gifts", "Gifts"],
  ["other_income", "Other income"],
  ["income", "Money in (all)"],
  ["expense", "Money out"],
];
function typeMatches(row, type) {
  if (!type) return true;
  if (type === "gifts") return lineGroup(row) === "gift";
  if (type === "other_income") return lineGroup(row) === "other";
  return row.type === type;
}

// The headline's sentence: what the list counts, for the year chosen.
function scopeSentence(year) {
  const when = year === "all" || !year ? "in every year" : `dated in ${year} (calendar year, by the date each line was posted)`;
  return `Posted money lines ${when}: each gift's line (a gift split across funds is a line per fund), each refund, other income typed into the ledger, and money out. Gifts waiting to post and history-only gifts are not lines here; Overview counts them.`;
}

// The gift lines added up, by what they are. `rows` as GET /finance/transactions gives them.
function giftLines(rows) {
  const byGift = new Map();
  let lines = 0, inCents = 0, refundCents = 0, refundLines = 0, otherCents = 0, otherLines = 0, otherRefundCents = 0, outCents = 0, outLines = 0;
  for (const r of rows || []) {
    if (!r) continue;
    const c = centsOf(r.amount), g = lineGroup(r);
    if (g === "out") { outLines++; outCents += Math.abs(c); continue; }
    if (g === "other") { otherLines++; if (c >= 0) otherCents += c; else otherRefundCents += -c; continue; }
    lines++;
    if (c < 0) { refundLines++; refundCents += -c; } else inCents += c;
    const k = r.gift_id || `line:${r.id}`;
    byGift.set(k, (byGift.get(k) || 0) + c);
  }
  const gifts = byGift.size, netGifts = [...byGift.values()].filter(v => v > 0).length;
  const positiveLines = lines - refundLines;
  return { lines, gifts, netGifts, refundedToZero: gifts - netGifts, splitExtra: Math.max(0, positiveLines - gifts), inCents, refundCents, refundLines,
    netCents: inCents - refundCents, otherCents, otherRefundCents, otherLines, outCents, outLines };
}

// "How this compares": the step from the list's total to Posted and on to lifetime, every cent named. Only for All
// years (Posted and lifetime are every year); a single year says so. `ls` is /finance/summary's ledgerStatus.
function compare(rows, ls, year) {
  if (year !== "all") return { foots: null, sentence: "Choose All years to step this total to Posted and to lifetime giving: Posted is every year, so one calendar year's lines are only part of it." };
  if (!ls || !ls.posted) return { foots: null, sentence: "" };
  const g = giftLines(rows);
  const all = g.inCents + g.otherCents;
  const posted = Number(ls.posted.cents) || 0, waiting = Number((ls.waiting || {}).cents) || 0, history = Number((ls.history || {}).cents) || 0;
  const lifetime = Number((ls.all || {}).cents) || posted + waiting + history;
  const gap = g.netCents - posted;
  const steps = [`${usd(all)} in`];
  if (g.refundCents) steps.push(`less ${usd(g.refundCents)} refunded on ${n(g.refundLines, "gift line", "gift lines")}`);
  if (g.otherCents) steps.push(`less ${usd(g.otherCents)} of other income (${n(g.otherLines, "line", "lines")} that ${g.otherLines === 1 ? "is" : "are"} not a gift)`);
  const counted = [`${n(g.lines, "gift line", "gift lines")} ${g.lines === 1 ? "is" : "are"} ${n(g.netGifts, "gift", "gifts")}`];
  if (g.refundLines) counted.push(`${n(g.refundLines, "refund line", "refund lines")}`);
  if (g.splitExtra) counted.push(`${n(g.splitExtra, "more line", "more lines")} where a gift is split across funds`);
  if (g.refundedToZero) counted.push(`${n(g.refundedToZero, "gift", "gifts")} refunded in full, which Posted does not count`);
  let sentence = `How this compares: ${steps.join(", ")} is ${usd(g.netCents)}`
    + (gap === 0 ? `, Posted's ${usd(posted)} to the cent. ` : `, against Posted's ${usd(posted)}: ${usd(Math.abs(gap))} ${gap > 0 ? "more" : "less"} here that no rule above explains. `)
    + `The ${counted.join(", ")}. `
    + `Posted ${usd(posted)} + Waiting to post ${usd(waiting)} + History only ${usd(history)} = ${usd(posted + waiting + history)}, every gift on file (lifetime).`;
  const net = g.otherCents - g.otherRefundCents - g.outCents;
  if (g.otherCents || g.outCents) sentence += ` The other income less money out, ${usd(g.otherCents - g.otherRefundCents)} less ${usd(g.outCents)} = ${usd(net)}, is why the fund balances on Overview differ from Posted by ${usd(Math.abs(net))}.`;
  return { foots: gap === 0 && posted + waiting + history === lifetime, gapCents: gap, postedCents: posted, lifetimeCents: lifetime, otherNetCents: net, lines: g, sentence };
}

module.exports = { lineGroup, TYPE_OPTIONS, typeMatches, scopeSentence, giftLines, compare };
