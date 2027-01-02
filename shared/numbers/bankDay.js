// shared/numbers/bankDay.js · FIX-314. THE DAY THE DEPOSITS FILE PUTS A GIFT ON (server/reports/bankDays.js).
"use strict";
const { BANK_DAY, total } = require("./booksGifts");
const { DEPOSITED } = require("./deposited");
const { PERSON_ID, PERSON_NAME } = require("./giftPerson");

// SQL: the day a caller names for it (its Stripe payout's), else the day its money reached the bank, else, on no deposit or no
// money at all, the gift's own. Args: the named days as JSON ({ gift id: day }), and the kinds of gift that are no money.
const FILE_DAY = g => `COALESCE((?::jsonb)->>${g}.id, CASE WHEN NOT (LOWER(TRIM(COALESCE(${g}.type, ''))) = ANY(?::text[])) AND ${DEPOSITED(g)} THEN ${BANK_DAY(g)} END, LEFT(${g}.date, 10))`;
// The gifts `where` picks whose file day is outside two days, with that day. Args: FILE_DAY's, `where`'s, from, to.
const GIVEN_HERE = where => `SELECT * FROM (SELECT g.id, ${PERSON_ID("d")} AS donor_id, ${PERSON_NAME("d")} AS name, LEFT(g.date, 10) AS date, ROUND(g.amount * 100)::bigint AS cents, g.payment_method AS method, f.name AS fund, ${FILE_DAY("g")} AS bank_day
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id LEFT JOIN fin_funds f ON f.id = g.fund_id AND f.org_id = g.org_id WHERE ${where}) x
      WHERE x.bank_day < ? OR x.bank_day > ? ORDER BY x.date, x.id`;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function periodWords(from, to) {
  const [y, m, d] = from.split("-").map(Number), last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (d === 1 && to === `${from.slice(0, 7)}-${String(last).padStart(2, "0")}`) return { before: MONTHS[m - 1], after: MONTHS[m - 1], during: `in ${MONTHS[m - 1]}` };
  const say = iso => { const [a, b, c] = iso.split("-").map(Number); return `${MONTHS[b - 1]} ${c}, ${a}`; };
  return { before: say(from), after: say(to), during: "in these dates" };
}
// Each part: { key, cents, text, gifts }. The sentence is "$200.00 of these gifts is dated before November, and $75.00 given in
// November reached the bank later."
function parts({ inside, away, from, to }) {
  const w = periodWords(from, to);
  const all = [
    ["dated_before", inside.filter(g => g.date < from), `of these gifts is dated before ${w.before}`],
    ["dated_after", inside.filter(g => g.date > to), `of these gifts is dated after ${w.after}`],
    ["banked_later", away.filter(g => g.bankDay > to), `given ${w.during} reached the bank later`],
    ["banked_earlier", away.filter(g => g.bankDay < from), `given ${w.during} reached the bank earlier`],
  ];
  return all.filter(([, gifts]) => gifts.length).map(([key, gifts, text]) => ({ key, cents: total(gifts), text, gifts }));
}

module.exports = { FILE_DAY, GIVEN_HERE, parts };
