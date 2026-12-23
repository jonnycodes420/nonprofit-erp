// shared/numbers/personWhen.js · REPORTS-7. THE WORDS PEOPLE REACH FOR, AS RULES ON A PERSON.
//
// "Gave last year", "not this year", "gave to a fund", "gives on a schedule": the report builder's sentence is made of these, and before REPORTS-7 they lived
// only inside the ready-made reports. Each is written here ONCE, from the rule that already decides it
// somewhere else, never a second copy:
//   gave         bunt.js gaveBetween: the half of LYBUNT ("gave last year" AND NOT "gave this year" IS
//                buntSql("lybunt"), the rule reportBuntList runs)
//   gaveOver     the Donors list's gaveOver (groups.js): more than the amount in all, counting gifts
//                (money.js GIFT) in the window
//   gaveToFund   fundLines.js FUND_HIT: a gift's fund lines, or the gift itself when it has none
//   schedule     recurringPlans.js PLANS, running: the plans the Recurring headline counts
// "Has an open pledge" and "came to an event" are not here: pledges and event_attendees belong to other
// products (docs/architecture/products.json), and a person rule over them waits for a Core function or a signal.
// Every builder returns { sql, args } with `?` placeholders over person alias `a`, in order; the report
// builder binds them as $n. A window is { from, to } civil days, or null for ever.
"use strict";
const { GIFT } = require("./money");
const { gaveBetween } = require("./bunt");
const { FUND_HIT } = require("./fundLines");
const { PLANS } = require("./recurringPlans");

const span = (alias, w) => (w ? { sql: ` AND ${alias}.date >= ? AND ${alias}.date <= ?`, args: [w.from, w.to] } : { sql: "", args: [] });

function gave(a, w) {
  if (!w) return { sql: `EXISTS (SELECT 1 FROM gifts bg WHERE bg.org_id = ${a}.org_id AND bg.donor_id = ${a}.id AND ${GIFT("bg")})`, args: [] };
  return { sql: gaveBetween(a), args: [w.from, w.to] };
}

function gaveOver(a, w, dollars) {
  const s = span("go", w);
  return { sql: `(SELECT COALESCE(SUM(go.amount), 0) FROM gifts go WHERE go.org_id = ${a}.org_id AND go.donor_id = ${a}.id AND ${GIFT("go")}${s.sql}) > ?`,
    args: [...s.args, dollars] };
}

function gaveToFund(a, w, fundId) {
  const s = span("gf", w);
  return { sql: `EXISTS (SELECT 1 FROM gifts gf WHERE gf.org_id = ${a}.org_id AND gf.donor_id = ${a}.id AND ${GIFT("gf")}${s.sql} AND ${FUND_HIT("gf")})`,
    args: [...s.args, fundId] };
}

const givesOnSchedule = a => ({ sql: `EXISTS (SELECT 1 FROM ${PLANS()} sp WHERE sp.org_id = ${a}.org_id AND sp.donor_id = ${a}.id AND sp.running)`, args: [] });



module.exports = { gave, gaveOver, gaveToFund, givesOnSchedule };
