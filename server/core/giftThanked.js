// server/core/giftThanked.js · WHO ALREADY THANKED THE DONOR FOR A GIFT, AND WHEN, FOR EVERY PRODUCT.
//
// The rule is shared/numbers/thanks.js. Null while the gift still waits. `who` and `at` are null on an old mark that kept neither.
"use strict";
const { query } = require("../db/query");
const { THANKED } = require("../../shared/numbers/thanks");

async function thankedBy(orgId, giftId) {
  const [g] = await query(`SELECT g.thanked_at AS at, g.acknowledged_by_name AS who FROM gifts g WHERE g.id=? AND g.org_id=? AND ${THANKED("g")}`, [giftId, orgId]);
  return g || null;
}
// The name a colleague knows somebody by; null when nobody is found.
async function colleague(orgId, userId) {
  const [u] = userId ? await query("SELECT name FROM users WHERE id=? AND org_id=?", [userId, orgId]) : [];
  return (u && u.name) || null;
}

module.exports = { thankedBy, colleague };
