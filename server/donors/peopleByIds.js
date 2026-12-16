// server/donors/peopleByIds.js · AGENT-6. THE NAMES BEHIND IDS, FOR A PRODUCT THAT ISN'T CORE (PRODUCTS-1).
// Each read is inside one organization, leaves out anyone removed or erased, and with a request keeps to the people that
// person may see (server/auth/portfolio.js).
"use strict";
const { visibleSql } = require("../auth/portfolio");
const HERE = "org_id=? AND deleted_at IS NULL AND erased_at IS NULL";

async function namesByIds(query, orgId, ids, req) {
  const v = visibleSql(req);
  return query(`SELECT id, name FROM donors WHERE ${HERE} AND id = ANY(?::text[])${v.sql}`, [orgId, ids, ...v.args]);
}
async function othersInHousehold(query, orgId, { householdId, donorId }, req) {
  const v = visibleSql(req);
  return query(`SELECT id, name FROM donors WHERE ${HERE} AND household_id=? AND id<>?${v.sql} ORDER BY name LIMIT 8`, [orgId, householdId, donorId, ...v.args]);
}
async function personAbout(query, orgId, donorId) {
  const [x] = await query(`SELECT id, name, about_them FROM donors WHERE ${HERE} AND id=?`, [orgId, donorId]);
  return x || null;
}
module.exports = { namesByIds, othersInHousehold, personAbout };
