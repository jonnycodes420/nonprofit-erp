// shared/numbers/thankLine.js · FIX-94. THE THANK-YOU TIME, OVER EVERY GIFT THAT CAME IN.
//
// The line at the top of Acknowledgments averaged the gifts that HAD been thanked, dated by when they were thanked, so a
// gift nobody thanked was in it nowhere: 3 gifts thanked the next day and 100 forgotten read "1 day". It starts from the
// gifts now. Each gift dated in the last 30 days (today and the 29 days before, on the org's calendar, and never before
// the day the org started with Steward) is thanked or it is waiting, by thankBacklog.js's own rule, so
//   · total = thanked + waiting, always, and
//   · waiting + older = the backlog (thankBacklog.js), the number in the header under the line.
//
// THE TIME runs from the day the gift came in to the day its thank-you was sent or marked, in whole days on the org's
// calendar. It came in on its own date, or the day in `received_at` when that is later; never the day it was typed in or
// imported. A gift marked thanked in an old system is thanked, but nobody knows the day, so it is not in the average.
//
// The average never stands without the waiting count beside it: `parts` below is the one place the line is worded.
"use strict";
const TB = require("./thankBacklog");
const { THANKED } = require("./thanks");
const { dayWords } = require("./scheduled");
const orgTime = require("./orgTime");

const DAYS = 30;
const SENTENCE = `Every gift dated in the last ${DAYS} days, and whether it has been thanked. The time runs from the day the gift came in to the day you sent or marked its thank-you. A receipt is not a thank-you. Refunded gifts, sample gifts and gifts from before you started with Steward are left out.`;

// The line's days: { from, to, start, sinceStart }. `start` is the day the org started with Steward (reportHooks.thanksSince).
async function windowOf(query, orgId, start) {
  const [o] = await query("SELECT timezone FROM orgs WHERE id = ?", [orgId]);
  const to = orgTime.orgToday({ timezone: o && o.timezone }), first = orgTime.addDays(to, -(DAYS - 1));
  const sinceStart = String(start) > first;
  return { from: sinceStart ? String(start) : first, to, start: String(start), sinceStart };
}

const FROM_OWED = "FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id WHERE g.org_id = ? AND";
const THANKED_DAY = orgTime.orgDayTextSql("g.thanked_at", "g.org_id");
const CAME_IN = `GREATEST(LEFT(g.date, 10), ${orgTime.orgDayTextSql("g.received_at", "g.org_id")})`;   // GREATEST passes over a null
const usd = "'$' || TO_CHAR(g.amount, 'FM999,999,990.00')";
const day = d => `TO_CHAR((${d})::date, 'Mon FMDD')`;

// The rows behind the total and the thanked count: each gift at what is left of it after refunds, marked thanked or waiting.
const GIFT_ROWS = (orgId, { from, to, thanked = false }) => ({
  sql: `SELECT g.id, 'gift' AS type, g.donor_id, d.name, g.date, ROUND((${TB.AMOUNT("g")})::numeric, 2) AS amount,
               CASE WHEN g.thanked_at IS NOT NULL THEN 'Thanked ' || ${day(THANKED_DAY)} WHEN ${THANKED("g")} THEN 'Thanked, day not known' ELSE 'Waiting' END AS detail
          ${FROM_OWED} ${TB.OWED("g", "d")} AND g.date <= ?${thanked ? ` AND ${THANKED("g")}` : ""}`,
  args: [orgId, from, to],
});
// The rows behind the average, slowest first: each row's amount is its days, its date the day it was thanked.
const DAY_ROWS = (orgId, { from, to }) => ({
  sql: `SELECT g.id, 'gift' AS type, g.donor_id, d.name, ${THANKED_DAY} AS date,
               GREATEST((${THANKED_DAY})::date - (${CAME_IN})::date, 0)::numeric AS amount,
               ${usd} || ' gift, came in ' || ${day(CAME_IN)} || ', thanked ' || ${day(THANKED_DAY)} AS detail
          ${FROM_OWED} ${TB.OWED("g", "d")} AND g.date <= ? AND g.thanked_at IS NOT NULL`,
  args: [orgId, from, to],
  order: "amount DESC, id",
});

// The line's numbers, from one read of the gifts and one of the days: { total, thanked, waiting, older, timed, daySum, days, byDay }.
async function read(query, orgId, w) {
  const rows = DAY_ROWS(orgId, w);
  const [[n], byDay] = await Promise.all([
    query(`SELECT COUNT(*) FILTER (WHERE x.recent)::int AS total, COUNT(*) FILTER (WHERE x.recent AND x.thanked)::int AS thanked,
                  COUNT(*) FILTER (WHERE x.recent AND NOT x.thanked)::int AS waiting, COUNT(*) FILTER (WHERE NOT x.recent AND NOT x.thanked)::int AS older
             FROM (SELECT g.date >= ? AS recent, ${THANKED("g")} AS thanked ${FROM_OWED} ${TB.OWED("g", "d")}) x`, [w.from, orgId, w.start]),
    query(`SELECT date, COUNT(*)::int AS n, SUM(amount)::int AS days FROM (${rows.sql}) x GROUP BY date`, rows.args),
  ]);
  const timed = byDay.reduce((s, r) => s + Number(r.n), 0), daySum = byDay.reduce((s, r) => s + Number(r.days), 0);
  return { total: Number(n.total), thanked: Number(n.thanked), waiting: Number(n.waiting), older: Number(n.older), timed, daySum,
    days: timed ? Math.round(100 * daySum / timed) / 100 : null, byDay };
}

// The figure the older waiting gifts open: from the day the org started to the day before the line's first day.
const olderSource = w => ({ key: "unthanked", params: { since: w.start, to: orgTime.addDays(w.from, -1) } });

// The line as pieces, in order: { text }, or a number that opens its gifts, { name, value, unit, label, source }.
function parts(r, w) {
  const many = (n, one, more) => (n === 1 ? one : more);
  const when = dayWords(w.from);   // "Dec 20, 2026"
  const within = w.sinceStart ? `since ${when}` : `in the last ${DAYS} days`, over = w.sinceStart ? `since ${when}` : `over the last ${DAYS} days`, out = w.sinceStart ? `since ${when}` : `from the last ${DAYS} days`;
  const span = { from: w.from, to: w.to };
  const total = { name: "total", value: r.total, unit: many(r.total, "gift", "gifts"), label: "Gifts, thanked or waiting", source: { key: "gifts-to-thank", params: span } };
  const thanked = { name: "thanked", value: r.thanked, unit: "", label: "Gifts thanked", source: { key: "gifts-to-thank", params: { ...span, thanked: true } } };
  const waiting = { name: "waiting", value: r.waiting, unit: "", label: "Gifts waiting for a thank-you", source: { key: "unthanked", params: { since: w.from, to: w.to } } };
  const days = { name: "days", value: r.days, unit: many(r.days, "day", "days"), label: "Average time from gift to thank-you", source: { key: "gift-to-thanked", params: {} } };
  const line = [], say = (...xs) => line.push(...xs.map(x => (typeof x === "string" ? { text: x } : x)));
  const sameDay = r.timed > 0 && r.daySum === 0;
  if (!r.total) say(`No gifts came in ${over}.`);
  else if (!r.thanked) say(total, ` came in ${over}. ${many(r.total, "It is not", "None are")} thanked yet.`);
  else if (!r.waiting) {
    say(many(r.total, "The ", "All "), total, ` ${out} ${many(r.total, "is", "are")} thanked`);
    if (sameDay) say(many(r.total, ", on the day it came in.", ", each on the day it came in."));
    else if (r.timed) say(", in ", days, many(r.total, ".", " on average."));
    else say(".");
  } else {
    say("Of ", total, ` ${within}, `, thanked, ` ${many(r.thanked, "is", "are")} thanked and `, waiting, ` ${many(r.waiting, "is", "are")} waiting.`);
    if (sameDay) say(many(r.thanked, " The thanked one was thanked the day it came in.", " The thanked ones were each thanked the day they came in."));
    else if (r.timed) say(many(r.thanked, " The thanked one took ", " The thanked ones took "), days, many(r.thanked, ".", " on average."));
  }
  if (r.older) say(" ", { name: "older", value: r.older, unit: many(r.older, "older gift", "older gifts"), label: "Older gifts waiting for a thank-you",
    source: olderSource(w) }, ` ${many(r.older, "is", "are")} waiting too.`);
  return line;
}
const wordsOf = ps => ps.map(p => (p.source ? `${p.value.toLocaleString("en-US")}${p.unit ? " " + p.unit : ""}` : p.text)).join("");

module.exports = { DAYS, SENTENCE, FROM_OWED, THANKED_DAY, CAME_IN, windowOf, GIFT_ROWS, DAY_ROWS, olderSource, read, parts, wordsOf };
