// server/atlas/orgTotal.js · ATLAS-13 item 4. "HOW MUCH DID WE RAISE IN 2026?" GETS AN ANSWER, AI ON OR OFF.
//
// The walk (27 Nov) asked on staging and got nothing. Reproduced on staging
// (ebe3f14, the walker): the campaign reader took "2026" as a name and
// answered with the Annual Fund 2026 goal card ($250 of $20,000), not the
// organization's 2026. Since-a-date ("since September 1") had no reader at all.
//
// Read in code before any model (rowsSteps.read, so a part of a compound
// question reads it too): the org as the subject (we, the organization) and a
// raise verb, then a period and nothing else:
//   a calendar year     "in 2026", "this calendar year", "in calendar year 2025"
//   a fiscal year       "this fiscal year", "last fiscal year", "in FY 2026"
//   since a date        "since September 1", "since 9/1/2026"
//   a range, a month, a quarter   as shared/atlasDates.js periodOf reads them
// "This year" and "last year" alone stay with Ask, which counts them as fiscal
// years (ATLAS-12): one reading of those words, not two.
//
// The figure is the `gifts` figure source for those days (figureSources.js:
// every gift dated in the span, hard credit only, never past the org's today),
// the source Reports and the Board read, so the number and the rows its link
// opens are one computation. The answer says the period in words.
"use strict";

const PW = require("./periodWords");

const HEAD = /^(?:(?:and|so|ok|okay)[, ]+)?(?:how much (?:money )?(?:did|have|has|had) (?:we|the org|the organization|our org|our organization|our nonprofit|the nonprofit) (?:raise|raised|bring in|brought in|receive|received|take in|taken in|took in|collect|collected|get|got|gotten)|how much (?:money )?(?:was|has been|have we) (?:raised|given|donated|received|brought in)|how much (?:money )?(?:came|has come) in|what (?:did|have) we (?:raise|raised|bring in|brought in|take in|taken in)|what (?:was|is|were) (?:our |the )?(?:total )?(?:raised|giving|gifts|donations|revenue|fundraising total)|(?:our |the )?total (?:raised|giving|gifts|donations|given))\b/;
// The period words this reader answers; anything else stays with the other readers.
const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const PERIODS = [
  { kind: "calendar", re: /^(?:in|during|for|over) (?:(?:the )?calendar year )?(\d{4})$/ },
  { kind: "calendar", re: /^(?:in |during |for |over )?(this|last) calendar year(?: so far)?$/ },
  { kind: "calendar", re: /^(?:in |during |for |over )?(?:the )?calendar year (\d{4})$/ },
  { kind: "calendar", re: /^(?:in |during |for |over )?(?:the )?calendar (\d{4})$/ },   // ATLAS-22 item 2: "in calendar 2026"
  { kind: "after", re: /^after (?!refunds?\b)(?:the end of )?(.{3,30})$/ },   // ATLAS-22 item 2: "raised after November 1": the days after it, to today
  { kind: "fiscal", re: /^(?:in |during |for |over )?(?:so far )?(this|last|the last|previous|prior|the previous|the prior) (?:fiscal year|fy)(?: so far)?$/ },
  { kind: "fiscal", re: /^(?:in |during |for |over )?(?:the )?(?:fy|fiscal year) ?'?(\d{4}|\d{2})$/ },
  { kind: "since", re: /^since (?:the start of |the beginning of )?(.{3,30})$/ },
  // ATLAS-21 item 2: "the past month" is the 30 days to today (Jarvis's "past month": Nov 9 to Dec 8), never last month.
  { kind: "rolling", re: /^(?:in |over |during |for |within )?(?:the )?(?:past (month|week|year|\d+ days)|last (\d+ days))$/ },
  // ATLAS-18 item 2: a day or a week ("today", "yesterday", "on December 5", "this week") is the answer's period.
  { kind: "dates", re: /^(?:(?:so far )?today|yesterday|(?:so far )?this week|last week|(?:on|for) .{3,25})$/ },
  { kind: "dates", re: new RegExp(`^(?:between|from) .{3,30} (?:and|to|through|thru|until|till|-) .{3,30}$|^(?:in|during|for|this|last) ${MONTH}(?:,? \\d{4})?$|^(?:in |during )?(?:this|last) (?:month|quarter)$|^(?:in |during )?(?:q[1-4]|(?:the )?(?:first|second|third|fourth) quarter)(?: (?:of )?\\d{4})?$|^(?:year to date|ytd)$`) },
];
const COUNT_TOO = /\s*(?:,\s*|;\s*|\s)(?:and\s+|plus\s+|also\s+|with\s+)?(?:how many (?:gifts|donations)(?: (?:have|has|did|were|was) (?:we |they |there |it )?(?:received|receive|get|got|gotten|been made|made|come in|came in|been given|given|had|have))?(?: (?:in|across|over) (?:that|those|it|them))?|(?:the )?(?:number|count) of (?:gifts|donations)|in how many gifts)$/;
const TIMEY = /\b(?:on|in|during|since|this|last|past|today|tonight|yesterday|week|weekend|month|day|morning|night)\b/;
const TAIL = /(?:^|\s+)(?:in total|total|so far|altogether|all together|overall|in all|in gifts|in donations|from donors)$/;
// ATLAS-22 item 2 (Jarvis: "org-level 'in total' ... refused as unreadable dates"): with nothing left but these words,
// the question is the lifetime total (lifetimeTotal.js, Finance's All gifts on file). "So far" alone stays Ask's fiscal year.
const ALL_TIME = /(?:^|\s)(?:in total|total|altogether|all together|overall|in all|ever|of all time|all time|to date|all told)$/;
const norm = t => String(t || "").toLowerCase().replace(/[’‘`]/g, "'").replace(/[?!.]+\s*$/, "").replace(/\s+/g, " ").trim();

// ATLAS-22 item 5 (Jarvis: "'How many gifts did we get this week?' said 6 against a live truth of 5"): a count of gifts in
// a period is the same `gifts` figure source as the total (Reports' gifts), its counted rows, said with its days in
// words so the rows it opens are the ones counted. Not reproduced on staging's current rows (the count matched the
// figure), so the answer now names its span and opens its gifts instead of going through Ask's own plan.
const COUNT_HEAD = /^(?:(?:and|so|ok|okay)[, ]+)?(?:how many (?:gifts|donations)(?: (?:did|have|has|had) (?:we|the org|the organization) (?:get|got|gotten|receive|received|take in|taken in|had|have)| (?:have|has) (?:we )?(?:come|came) in| (?:came|come) in| (?:were|have been) (?:made|given|received))?|(?:the )?(?:number|count) of (?:gifts|donations)(?: (?:we )?(?:got|received))?)\b/;

// { kind: "period_total", period: { kind, said }, words } or null.
function read(text) {
  let t = norm(text);
  if (!t || t.length > 120) return null;
  const c = t.match(COUNT_HEAD);
  if (c) {
    const r = t.slice(c[0].length).trim();
    const p = r ? periodOfWords(r) : null;
    return p ? { kind: "period_total", period: p, counted: true, countOnly: true, words: String(text || "").trim() } : null;
  }
  const h = t.match(HEAD);
  if (!h) return null;
  let rest = t.slice(h[0].length).trim();
  // ATLAS-19 item 4: "…, and how many gifts have we received?" is the second facet of the same span: the count
  // the same figure source gives (its rows), said beside the total. "So far" before the period reads as after it.
  const counted = COUNT_TOO.test(rest);
  rest = rest.replace(COUNT_TOO, "").trim().replace(/^so far\s+/, "");
  rest = rest.replace(/^(?:in total|altogether|all together|overall|in all|all told)\s+(?=\S)/, "");   // "in total in 2026" is 2026
  const allTime = ALL_TIME.test(rest) || /^(?:ever|all time|of all time|to date|all told)$/.test(rest);
  for (let i = 0; i < 2; i++) rest = rest.replace(TAIL, "").trim();
  if (/^(?:ever|of all time|all time|to date|all told)$/.test(rest)) rest = "";
  if (!rest && allTime && !counted) return { kind: "lifetime_total", words: String(text || "").trim() };
  if (!rest) return null;   // no period said: Ask's "how much have we raised" (fiscal year so far)
  for (const p of PERIODS) {
    const m = rest.match(p.re);
    if (m) return { kind: "period_total", period: { kind: p.kind, said: rest, arg: m[1] || m[2] || null }, ...(counted ? { counted: true } : {}), words: String(text || "").trim() };
  }
  // ATLAS-18 item 2: a time she named that none of these reads is said back as unread, never answered with a bigger
  // period in silence. "This year" and "last year" alone stay with Ask (fiscal years, said so).
  if (TIMEY.test(rest) && !/^(?:in |for |during )?(?:this|last) year(?: so far)?$/.test(rest)) return { kind: "period_total", period: { kind: "dates", said: rest }, ...(counted ? { counted: true } : {}), words: String(text || "").trim() };
  return null;
}

// ATLAS-21 item 3: the period her words name, read the way a total's is (biggestDonor.js reads it too), or null.
function periodOfWords(rest) {
  const r = norm(rest);
  for (const p of PERIODS) { const m = r.match(p.re); if (m) return { kind: p.kind, said: r, arg: m[1] || m[2] || null }; }
  return null;
}

// The span, from her words and the org's settings: { from, to, words } or { cant }.
async function spanOf(period, { org, today }) {
  const D = await import("../../shared/atlasDates.js");
  const FY = require("../../shared/numbers/fiscalYear");
  const sm = FY.startMonth(org || {});
  const sofar = to => (to > today ? " so far" : "");
  const cap = to => (to > today ? today : to);
  if (period.kind === "calendar") {
    const y = /^\d{4}$/.test(String(period.arg)) ? Number(period.arg) : Number(today.slice(0, 4)) - (period.arg === "last" ? 1 : 0);
    const from = `${y}-01-01`, to = `${y}-12-31`;
    if (from > today) return { cant: `Calendar year ${y} hasn't started yet, so nothing has been raised in it.` };
    return { from, to: cap(to), words: `in calendar year ${y}${sofar(to)} (${PW.spanWords(from, cap(to))})` };
  }
  if (period.kind === "fiscal") {
    let fy;
    if (/^\d{2,4}$/.test(String(period.arg))) {
      const endYear = period.arg.length === 2 ? 2000 + Number(period.arg) : Number(period.arg);   // FY 2026 is the year that ends in 2026 (atlasDates.periodOf)
      fy = FY.yearStarting(sm === 1 ? endYear : endYear - 1, sm);
    } else fy = FY.yearStarting(FY.startYearOf(today, sm) - (/this/.test(period.arg) ? 0 : 1), sm);
    if (fy.start > today) return { cant: `Fiscal year ${PW.fiscalName({ from: fy.start }).replace(/^fiscal year /, "")} hasn't started yet, so nothing has been raised in it.` };
    return { from: fy.start, to: cap(fy.end), words: `in ${PW.fiscalName({ from: fy.start })}${sofar(fy.end)}, ${PW.spanWords(fy.start, cap(fy.end))}` };
  }
  if (period.kind === "span") {   // ATLAS-19 item 1: two days a plan named (closestFigure.js), said back as days
    const from = String(period.from || "0001-01-01"), to = String(period.to || today);
    if (from > today) return { cant: "That period hasn't started yet, so nothing has been raised in it." };
    return { from, to: cap(to), words: `${PW.spanWords(from, cap(to))}${sofar(to)}` };
  }
  if (period.kind === "rolling") {   // ATLAS-21: the days to today
    const a = String(period.arg || "month"), days = a === "week" ? 7 : a === "year" ? 365 : a === "month" ? 30 : Number(a.replace(/\D/g, "")) || 30;
    const D2 = new Date(`${today}T12:00:00Z`); D2.setUTCDate(D2.getUTCDate() - (days - 1));
    const from = D2.toISOString().slice(0, 10);
    return { from, to: today, words: `in the past ${a === "month" ? "month" : a === "week" ? "week" : a === "year" ? "year" : `${days} days`} (${PW.spanWords(from, today)})` };
  }
  if (period.kind === "after") {
    const p = D.periodOf(`from ${period.arg} to ${today}`, today);
    if (!p || !p.from) return { cant: `I couldn't read "${period.arg}" as a date. Try "after November 1, 2026".` };
    const d = new Date(`${p.from}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1);
    const from = d.toISOString().slice(0, 10);
    if (from > today) return { cant: `${PW.dayWords(p.from)} is today or later, so nothing has been raised after it yet.` };
    return { from, to: today, words: `after ${PW.dayWords(p.from)} (${PW.spanWords(from, today)})` };
  }
  if (period.kind === "since") {
    const p = D.periodOf(`from ${period.arg} to ${today}`, today);
    if (!p || !p.from) return { cant: `I couldn't read "${period.arg}" as a date. Try "since September 1, 2026".` };
    if (p.from > today) return { cant: `${PW.dayWords(p.from)} is after today, so nothing has been raised since then.` };
    return { from: p.from, to: today, words: `since ${PW.dayWords(p.from)} (${PW.spanWords(p.from, today)})` };
  }
  let p = D.periodOf(period.said, today);
  if (p && p.fiscal) {
    const sy = p.fiscal.endYear != null ? (sm === 1 ? p.fiscal.endYear : p.fiscal.endYear - 1) : FY.startYearOf(today, sm) + p.fiscal.offset;
    const fy = FY.yearStarting(sy, sm);
    p = { from: fy.start, to: fy.end, words: `in ${PW.fiscalName({ from: fy.start })}` };
  }
  if (!p || !p.from) return { cant: `I couldn't read "${period.said}" as dates, so I won't answer with a different period. Say it as a day, a month or a range, like "on December 5" or "in November".` };
  if (p.from > today) return { cant: "That period hasn't started yet, so nothing has been raised in it." };
  if (p.from === p.to || /^(?:this|last) week /.test(p.words)) return { from: p.from, to: cap(p.to), words: p.words };   // ATLAS-18: a day or a week already says its dates
  return { from: p.from, to: cap(p.to), words: `${p.words}${/ so far$/.test(p.words) ? "" : sofar(p.to)} (${PW.spanWords(p.from, cap(p.to))})` };   // ATLAS-17: never "so far so far"
}

// { line, answer, link } for the step.
async function run(st, { query, orgId }) {
  const [o] = await query("SELECT * FROM orgs WHERE id=?", [orgId]);
  const today = require("../../shared/numbers/orgTime").orgToday(o || {});   // ORG_TZ_SEAM_OK: the org's today, never UTC's
  const s = await spanOf(st.period, { org: o, today });
  if (s.cant) return { line: s.cant };
  const source = { key: "gifts", params: { from: s.from, to: s.to } };
  const f = await require("../figures").figureValue(orgId, source, {});
  const cents = f.cents != null ? Number(f.cents) : Math.round(Number(f.value || 0) * 100);
  const n = Number(f.totalRows) || 0;
  const usd = c => require("../money/money").formatCentsPlain(Math.round(c));
  // ATLAS-21 item 2: the basis said, and the refunds in the same days (shared/numbers/refunds.js), on every answer.
  const RF = require("../../shared/numbers/refunds");
  const b = RF.withBasis(cents, await RF.refundsIn(query, orgId, s.from, s.to));
  const counted = RF.basisLine(b, st.basis, usd);
  if (st.basis === "gross" && (cents || n)) {
    const label = `Given ${s.words.replace(/\s*\([^)]*\)$/, "").replace(/, [A-Z][a-z]{2} \d.*$/, "")}, before refunds`;
    return { line: `Before refunds (gross), ${usd(b.gross)} was given ${s.words}. ${counted}`, link: { tab: "reports" },
      answer: { type: "figure", topic: "total", basis: "gross", parts: [{ label, cents: b.gross }, { label: "Refunds", cents: b.returned }, { label: "After refunds (net)", cents: b.net, source }],
        sources: { raised: source }, period: { from: s.from, to: s.to, words: s.words } } };
  }
  const gifts = st.counted ? ` in ${n.toLocaleString("en-US")} ${n === 1 ? "gift" : "gifts"}` : "";   // ATLAS-19 item 4: the same rows, counted
  if (st.countOnly) {
    // The figure's rows, counted by the one rule (giftCount.js): a refund row or a gift refunded in full is listed, not counted.
    const rows = await require("../figures").allRows(orgId, source, {}).catch(() => null);
    const n = rows ? rows.filter(r => r.counted === true || r.counted === "t").length : Number(f.totalRows) || 0;
    const line = n
      ? `You received ${n.toLocaleString("en-US")} ${n === 1 ? "gift" : "gifts"} ${s.words}, ${usd(cents)} after refunds. Counted: each gift dated in those days, the rows Reports' gifts lists (a refund is not a gift, and a gift refunded in full is not counted); soft and matching credits are left out. The count opens its gifts.`
      : `No gift is dated ${s.words}.`;
    return { line, link: { tab: "reports" }, answer: { type: "figure", topic: "gift_count", parts: [{ label: `Gifts ${s.words.replace(/\s*\([^)]*\)$/, "")}`, count: n, source }, { label: "After refunds", cents, source }], sources: { raised: source }, period: { from: s.from, to: s.to, words: s.words } } };
  }
  const line = cents || n
    ? `You raised ${usd(cents)} ${s.words}${gifts}. Every gift dated in those days counts, leaving out soft and matching credits (recognition, never money); the figure opens the gifts behind it. ${counted}`
    : `Nothing was raised ${s.words}: no gift is dated in those days.`;
  return { line, link: { tab: "reports" },
    answer: { type: "figure", topic: "total", parts: [{ label: `Raised ${s.words.replace(/\s*\([^)]*\)$/, "").replace(/, [A-Z][a-z]{2} \d.*$/, "")}`, cents, source }], sources: { raised: source }, period: { from: s.from, to: s.to, words: s.words } } };
}

module.exports = { read, run, spanOf, periodOfWords };
