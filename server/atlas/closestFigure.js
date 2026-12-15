// server/atlas/closestFigure.js · ATLAS-19 item 1. THE MODEL NEVER SUMS: A FIGURE ATLAS STATES IS A SCREEN'S FUNCTION.
//
// Consulting A2 (6 Dec): "Each reader is a hand written regular expression grammar ... Any phrasing outside the
// grammar falls through to the model path, which is the path that produced the original wrong answers ... the fleet
// has now found this class four builds running." The model path is POST /ask with AI on: the model fills a query plan
// (server/ai/askQuery.js) and that plan's own SQL adds gift rows up its own way (ATLAS-18's lifetime total was one:
// gifts above zero, no refund taken off). No model ever sees a gift row (no tool result goes back to it); what this
// closes is the plan's own sum reaching her as if a screen had said it.
//
// So after planBridge (counts in a screen family), a plan that adds up gifts is never stated as the plan computed it:
//   gifts, sum or count, dates only        → that span's total and count, the `gifts` figure source (orgTotal.js,
//                                            the source Reports and the Board read)
//   gifts, sum or count, no condition      → the lifetime total, shared/numbers/allGifts.js (lifetimeTotal.js)
//   anything else that adds up gifts       → "Here's the closest figure I can stand behind: <figure>, <screen>.",
//   (a fund, a person's field, an average,    the span's total if the plan named days, else the lifetime total; in
//    a breakdown, people's lifetimes summed)  donorRank's failure-line style, never the plan's own figure
// A plan that lists records, counts people, or measures something that isn't gift money keeps its answer.
"use strict";

const GIFT_MONEY = new Set(["sum", "avg"]);
const DATE_OPS = new Set(["between", "gte", "gt", "lte", "lt", "eq", "last_days"]);
const isDay = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

// The plan's date conditions as one span { from, to }, or null (none, or one this can't read).
function spanOf(where, today) {
  let from = null, to = null;
  for (const c of where || []) {
    if (!c || c.field !== "date") continue;
    if (!DATE_OPS.has(c.op)) return { unread: true };
    const v = c.value;
    if (c.op === "between" && Array.isArray(v) && isDay(v[0]) && isDay(v[1])) { from = v[0]; to = v[1]; }
    else if (c.op === "gte" && isDay(v)) from = v;
    else if (c.op === "gt" && isDay(v)) from = addDays(v, 1);
    else if (c.op === "lte" && isDay(v)) to = v;
    else if (c.op === "lt" && isDay(v)) to = addDays(v, -1);
    else if (c.op === "eq" && isDay(v)) { from = v; to = v; }
    else if (c.op === "last_days" && Number.isInteger(Number(v)) && today) { from = addDays(today, -(Number(v) - 1)); to = today; }
    else return { unread: true };
  }
  return from || to ? { from, to: to || today || null } : null;
}

// Does POST /ask's answer state a gift figure its plan added up itself? `body`: /ask's answer. Returns the step(s)
// that answer it from a screen's function, or null when the answer may stand.
function guard(body, { words, today } = {}) {
  const qp = body && typeof body === "object" ? body.qplan : null;
  if (!qp || !qp.measure) return null;
  const fn = qp.measure.fn, field = qp.measure.field || null;
  const giftMoney = qp.entity === "gifts" && (GIFT_MONEY.has(fn) || (fn === "count" && !qp.list)) && (!field || field === "amount");
  const lifetimes = qp.entity === "people" && GIFT_MONEY.has(fn) && /^(?:lifetime_giving|last_gift_amount)$/.test(String(field || ""));
  if (!giftMoney && !lifetimes) return null;
  const where = qp.where || [], related = qp.related || [];
  const span = qp.entity === "gifts" ? spanOf(where, today) : null;
  const onlyDates = qp.entity === "gifts" && where.every(c => c && c.field === "date") && !related.length && !qp.groupBy && fn !== "avg" && !(span && span.unread);
  // ATLAS-25 item 2: what each campaign raised is the Campaigns page's cards (campaignCount.js), however it was asked.
  if (qp.entity === "gifts" && fn === "sum" && qp.groupBy && qp.groupBy.field === "campaign" && !where.length && !related.length) return [{ kind: "campaign_rank", top: Number(qp.limit) >= 1 ? Number(qp.limit) : 5, words, via: "plan" }];
  if (onlyDates && span) return [{ kind: "period_total", period: { kind: "span", from: span.from || "0001-01-01", to: span.to, said: "" }, counted: fn === "count", words, via: "plan" }];
  if (onlyDates) return [{ kind: "lifetime_total", words, via: "plan" }];
  return [{ kind: "closest_figure", span: span && !span.unread ? span : null, words, via: "plan" }];
}

const LEAD = "I can't add that up the way your screens do, so I won't guess. Here's the closest figure I can stand behind:";

// The closest figure: the span's total (Reports), else the lifetime total (Finance's All time), said as such.
async function run(st, { query, orgId }) {
  const inner = st.span
    ? await require("./orgTotal").run({ kind: "period_total", period: { kind: "span", from: st.span.from || "0001-01-01", to: st.span.to, said: "" }, counted: true }, { query, orgId })
    : await require("./lifetimeTotal").run({ kind: "lifetime_total" }, { query, orgId });
  if (!inner || !inner.answer) return { line: `I can't add that up the way your screens do, so I won't guess. ${st.span ? "Reports" : "Finance's All gifts on file"} has the figure I'd stand behind.`, link: { tab: st.span ? "reports" : "finance" } };
  const usd = c => require("../money/cents").formatCentsPlain(Math.round(c || 0));
  const part = inner.answer.parts && inner.answer.parts[0];
  const what = st.span
    ? `${usd(part.cents)} raised ${inner.answer.period.words}, Reports' gifts in those days`
    : `${usd(part.cents)} raised all time in ${Number(inner.answer.giftCount || 0).toLocaleString("en-US")} gifts, Finance's All gifts on file`;
  return { ...inner, line: `${LEAD} ${what}. The figure opens the gifts behind it.`, link: inner.link || { tab: st.span ? "reports" : "finance" } };
}

module.exports = { guard, run, spanOf, LEAD };
