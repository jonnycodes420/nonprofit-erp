// shared/numbers/largestGift.js · AGENT-6. A PERSON'S LARGEST GIFT, ONE RULE.
//
// The largest single gift (money.js GIFT: hard credit, above $0, not refunded in full, and due), the more recent one on
// a tie: the rows the profile's "Largest gift" figure opens (figure donor-largest-gift). The Donors list's column, its
// filter and sort, and Atlas read it here.
"use strict";
const { GIFT, centsOf } = require("./money");

// SQL: person `d`'s largest gift in dollars, or NULL.
const LARGEST_GIFT = (d = "d") => `(SELECT MAX(lg.amount) FROM gifts lg WHERE lg.org_id = ${d}.org_id AND lg.donor_id = ${d}.id AND ${GIFT("lg")})`;

// Map id -> { id, amount (dollars), cents, date } for the people who have one.
async function largestGifts(query, orgId, ids) {
  if (!ids || !ids.length) return new Map();
  const rows = await query(`SELECT DISTINCT ON (lg.donor_id) lg.donor_id, lg.id, lg.amount, LEFT(lg.date, 10) AS date FROM gifts lg
     WHERE lg.org_id = ? AND lg.donor_id = ANY(?::text[]) AND ${GIFT("lg")}
     ORDER BY lg.donor_id, lg.amount DESC, lg.date DESC NULLS LAST, lg.id DESC`, [orgId, ids]);
  return new Map(rows.map(r => [r.donor_id, { id: r.id, amount: centsOf(r) / 100, cents: centsOf(r), date: r.date || null }]));
}

module.exports = { LARGEST_GIFT, largestGifts };
