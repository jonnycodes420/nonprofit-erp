// server/reports/topDonors.js · FIX-211. TOP DONORS FOR A SPAN OF DAYS, CLOSED TO THE PERIOD'S TOTAL.
//
// The rows are the `givers` source's own (server/figures/gifts.js), so the list, its heading and the people behind it are
// one read: a refund comes off its person's total, a gift split across funds counts only its part in the fund picked, and
// somebody who kept no gift in the dates is not listed. Because of that last rule the list alone is not always the
// period's total, so `closing` is what makes it so: the list's own sum, everyone who gave past the end of the list, the
// people it leaves out (shared/numbers/notGivers.js), and the total the Giving summary says. Each line is a figure that
// opens the people behind it. With nothing to add there is no `closing`, and the table reads as it always has.
//
// The screen, the CSV, the spreadsheet and the PDF all draw `closing`; none of them works out a line of its own.
"use strict";
const { SOURCES } = require("../figures/registry");
const { storedCentsOr0 } = require("../money/cents");

const num = n => Number(n).toLocaleString("en-US");
const count = (n, one, many = one + "s") => `${num(n)} ${n === 1 ? one : many}`;
// "2 people", "1 household and 3 people": how many, and of what.
function who({ people, homes }, more = "") {
  const words = [homes ? count(homes, `${more}household`) : null, people ? count(people, `${more}person`, `${more}people`) : null].filter(Boolean);
  return words.join(" and ");
}
const onlyHomes = n => n.homes > 0 && !n.people;

// "Earlier" and "later" are said only when every gift on the line bears them out. A split gift's refund is kept whole on one
// fund, so with a fund picked a gift and its refund can be in the same days and on different lines (`dated`, below).
function linesFor({ F, more, refunds, returned, figures }) {
  const where = F.fund === "none" ? " with no fund named" : F.fund ? " to this fund" : F.campaign ? " to this campaign" : "";
  const many = n => n.people + n.homes > 1;
  const lines = [];
  if (more.n) lines.push({ key: "more", label: `${who(more, "more ")} ${onlyHomes(more) ? "that" : "who"} gave`, figure: figures.more });
  if (refunds.n) lines.push({ key: "refunds", label: `Not listed: ${who(refunds)} ${onlyHomes(refunds) ? "that" : "who"} ${refunds.dated ? `gave nothing${where} in these dates and had ${refunds.gifts > 1 ? "earlier gifts" : "an earlier gift"} refunded` : `had more refunded than they gave${where} in these dates`}`, figure: figures.refunds });
  if (returned.n) lines.push({ key: "returned", label: `Not listed: ${who(returned)} whose ${returned.gifts > 1 ? "gifts" : "gift"}${where} in these dates ${returned.gifts > 1 ? "were" : "was"} refunded in full${returned.dated ? " later" : ""}`, figure: figures.returned });
  if (!lines.length) return null;
  return [{ key: "listed", label: "Listed", figure: figures.topTotal }, ...lines,
    { key: "total", label: `All giving${where} in these dates`, figure: figures.periodTotal, strong: true, note: "The same as the Giving summary" }];
}

async function periodTopDonors(orgId, p, { query, reportFigures, formatCivil }) {
  const home = p.view === "household", by = home ? { by: "household" } : {};
  const F = { from: p.from, to: p.to, ...(p.fundId ? { fund: p.fundId } : {}), ...(p.campaignId ? { campaign: p.campaignId } : {}) };
  const src = {
    topTotal: { key: "givers", params: { ...F, ...by, top: p.limit, measure: "sum" } },
    more: { key: "givers", params: { ...F, ...by, after: p.limit, measure: "sum" } },
    refunds: { key: "not-givers", params: { ...F, ...by, kind: "refunds" } },
    returned: { key: "not-givers", params: { ...F, ...by, kind: "returned" } },
  };
  const read = k => SOURCES[src[k].key].sql(orgId, src[k].params);
  // How many people and households a line is about, and how many gifts it names.
  const tally = async k => {
    const s = read(k);
    const [r] = await query(`SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE x.is_household)::int AS homes, ${k === "more" ? "0 AS gifts, '' AS first, '' AS last" : "COALESCE(SUM(x.gifts_n), 0)::int AS gifts, MIN(x.other_day) AS first, MAX(x.other_day) AS last"} FROM (${s.sql}) x`, s.args);
    return { n: r.n, homes: r.homes, people: r.n - r.homes, gifts: r.gifts, dated: k === "refunds" ? String(r.last) < p.from : String(r.first || "") > p.to };
  };
  const top = read("topTotal");
  const [rows, more, refunds, returned] = await Promise.all([query(top.sql, top.args), tally("more"), tally("refunds"), tally("returned")]);
  const closes = !!(more.n || refunds.n || returned.n);
  const figures = await reportFigures(orgId, { topTotal: src.topTotal, more: more.n && src.more, refunds: refunds.n && src.refunds, returned: returned.n && src.returned,
    periodTotal: closes && { key: "gifts", params: F } });
  const closing = linesFor({ F, more, refunds, returned, figures });
  const span = `Given ${formatCivil(p.from)} to ${formatCivil(p.to)} only`;
  return { figures: { topTotal: figures.topTotal }, scope: "period", view: home ? "household" : "individual", from: p.from, to: p.to,
    // TRUTH-3: a period's Top donors says its period, and that it is not lifetime.
    periodWords: home ? `${span}, by household. Lifetime giving is the Lifetime view.` : `${span}. Lifetime giving (the Directory's figure) is the Lifetime view.`,
    ...(closing ? { closing } : {}),
    rows: rows.map((r, i) => ({ rank: i + 1, id: r.id, name: r.name, ...(home ? { isHousehold: !!r.is_household, memberCount: r.member_count } : {}),
      total: storedCentsOr0(r.amount) / 100, giftCount: r.gift_count, lastGiftDate: r.date })) };
}

// The same lines as a file's rows (Rank, Name, Total, Gifts, Last gift date): words and an amount, no rank.
const closingCells = data => (data.closing || []).map(l => ["", l.label, l.figure.value, "", ""]);

module.exports = { periodTopDonors, closingCells };
