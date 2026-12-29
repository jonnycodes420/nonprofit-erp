// shared/numbers/personWhen.js · REPORTS-7. THE WORDS PEOPLE REACH FOR, AS RULES ON A PERSON.
//
// "Gave last year", "not this year", "gave to a fund", "gives on a schedule": the report builder's sentence is made of these, and before REPORTS-7 they lived
// only inside the ready-made reports. Each is written here ONCE, from the rule that already decides it
// somewhere else, never a second copy:
//   gave         bunt.js gaveBetween: the half of LYBUNT ("gave last year" AND NOT "gave this year" IS
//                buntSql("lybunt"), the rule reportBuntList runs)
//   gaveOver     the Donors list's gaveOver (groups.js): more than the amount in all in the window, refunds taken off (LEFT)
//   gaveToFund   fundLines.js FUND_HIT: a gift's fund lines, or the gift itself when it has none
//   schedule     recurringPlans.js PLANS, running: the plans the Recurring headline counts
//   gaveBetweenAmounts   REPORTS-9: gaveOver's own sum, from a low end to a high end with BOTH ends in it
//                (someone at exactly $500 is in "$500 or more"); gaveOver stays "more than", as saved reports mean it
//   gaveBy       REPORTS-9: a gift paid one of these ways (gifts.payment_method, compared without case)
//   givesMonthly REPORTS-9: givesMonthly.js's people, worked out by the server each run and handed in as ids
//   mailable     REPORTS-9: a street, a city, a state and a ZIP, all filled in
//   GIVEN        REPORTS-9: the money (money.js MONEY) a person gave in a window, LYBUNT's "what they gave last year"
// "Has an open pledge" and "came to an event" are not here: pledges and event_attendees belong to other
// products (docs/architecture/products.json), and a person rule over them waits for a Core function or a signal.
// Every builder returns { sql, args } with `?` placeholders over person alias `a`, in order; the report
// builder binds them as $n. A window is { from, to } civil days, or null for ever.
"use strict";
const { GIFT, MONEY, MONEY_SUM } = require("./money");
const { gaveBetween } = require("./bunt");
const { FUND_HIT, GIFT_FUND_ROWS } = require("./fundLines");
const { PLANS } = require("./recurringPlans");

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const span = (alias, w) => (w ? { sql: ` AND ${alias}.date >= ? AND ${alias}.date <= ?`, args: [w.from, w.to] } : { sql: "", args: [] });

function gave(a, w) {
  if (!w) return { sql: `EXISTS (SELECT 1 FROM gifts bg WHERE bg.org_id = ${a}.org_id AND bg.donor_id = ${a}.id AND ${GIFT("bg")})`, args: [] };
  return { sql: gaveBetween(a), args: [w.from, w.to] };
}

// FIX-211: what person `a` gave less what went back, over the gift rows `go` that `scope` keeps: $300 given and $100 refunded
// is $200. It is the money in the dates, as every total is, and never more than the gifts in them that were kept: a gift
// refunded in full after the dates ended is not somebody's giving, so it can't bring them into a group either.
const LEFT = (a, scope = "") => `(SELECT LEAST(COALESCE(SUM(go.amount), 0), COALESCE(SUM(go.amount) FILTER (WHERE ${GIFT("go")}), 0)) FROM gifts go WHERE go.org_id = ${a}.org_id AND go.donor_id = ${a}.id AND ${MONEY("go")}${scope})`;

function gaveOver(a, w, dollars) {
  const s = span("go", w);
  return { sql: `${LEFT(a, s.sql)} > ?`,
    args: [...s.args, dollars] };
}

// low and high in dollars, either null (no end there). Someone who gave nothing did not give between anything.
function gaveBetweenAmounts(a, w, low, high) {
  const s = span("go", w);
  const sum = LEFT(a, s.sql);
  const from = low != null && low > 0 ? low : null;
  if (from != null && high != null) return { sql: `(${sum} BETWEEN ? AND ?)`, args: [...s.args, from, high] };
  if (from != null) return { sql: `(${sum} >= ?)`, args: [...s.args, from] };
  return high == null ? { sql: `(${sum} > 0)`, args: s.args } : { sql: `(${sum} > 0 AND ${sum} <= ?)`, args: [...s.args, ...s.args, high] };
}

// One fund id, or several (any of them).
function gaveToFund(a, w, fundIds) {
  const s = span("gf", w), ids = Array.isArray(fundIds) ? fundIds : [fundIds];
  return { sql: `EXISTS (SELECT 1 FROM gifts gf WHERE gf.org_id = ${a}.org_id AND gf.donor_id = ${a}.id AND ${GIFT("gf")}${s.sql} AND (${ids.map(() => FUND_HIT("gf")).join(" OR ")}))`,
    args: [...s.args, ...ids] };
}

function gaveBy(a, w, methods) {
  const s = span("gm", w);
  return { sql: `EXISTS (SELECT 1 FROM gifts gm WHERE gm.org_id = ${a}.org_id AND gm.donor_id = ${a}.id AND ${GIFT("gm")}${s.sql} AND LOWER(gm.payment_method) = ANY(?))`,
    args: [...s.args, methods.map(m => String(m).toLowerCase())] };
}

// REPORTS-9 · THE NUMBER BESIDE EACH FUND AND EACH WAY OF PAYING, for every window at once: how many people `gaveToFund`
// (or `gaveBy`) finds for that one choice. One pass over the org's counting gifts, never one count per fund. `people` is
// the report's own { from, where } over alias d (its org is $1); `windows` is { key: { from, to } | null }.
function peoplePerChoice(kind, people, windows) {
  const by = kind === "fund" ? "x.fund_id" : "LOWER(gc.payment_method)";
  const cols = Object.entries(windows).map(([k, w]) => {
    if (!/^[a-z0-9_]+$/.test(k) || (w && !(DAY.test(w.from) && DAY.test(w.to)))) throw new Error("a window is two days");
    return `COUNT(DISTINCT d.id)${w ? ` FILTER (WHERE gc.date >= '${w.from}' AND gc.date <= '${w.to}')` : ""}::int AS ${k}`;
  });
  return `SELECT ${by} AS k, ${kind === "fund" ? "NULL" : "MODE() WITHIN GROUP (ORDER BY gc.payment_method)"} AS v, ${cols.join(", ")}
    FROM ${people.from} JOIN gifts gc ON gc.org_id = d.org_id AND gc.donor_id = d.id AND ${GIFT("gc")}${kind === "fund" ? ` JOIN ${GIFT_FUND_ROWS("gc")} x ON TRUE` : ""}
   WHERE ${people.where} AND COALESCE(${by}, '') <> '' GROUP BY 1`;
}

const givesMonthly = (a, ids) => ({ sql: `${a}.id = ANY(?)`, args: [ids] });

const FILLED = c => `NULLIF(BTRIM(${c}), '') IS NOT NULL`;
const mailable = a => ({ sql: `(${["address", "city", "state", "zip"].map(c => FILLED(`${a}.${c}`)).join(" AND ")})`, args: [] });

// Money, as SQL with no placeholders (it is a column and a sort as well as a sum): the window's two days are the
// server's own civil days and are refused if they are anything else.
function GIVEN(a, w) {
  if (!w || !DAY.test(w.from) || !DAY.test(w.to)) throw new Error("GIVEN needs a window of two days");
  return `(SELECT ${MONEY_SUM("gv")} FROM gifts gv WHERE gv.org_id = ${a}.org_id AND gv.donor_id = ${a}.id AND gv.date >= '${w.from}' AND gv.date <= '${w.to}')`;
}

const givesOnSchedule = a => ({ sql: `EXISTS (SELECT 1 FROM ${PLANS()} sp WHERE sp.org_id = ${a}.org_id AND sp.donor_id = ${a}.id AND sp.running)`, args: [] });

module.exports = { LEFT, gave, gaveOver, gaveBetweenAmounts, gaveToFund, gaveBy, givesOnSchedule, givesMonthly, mailable, GIVEN, peoplePerChoice };
