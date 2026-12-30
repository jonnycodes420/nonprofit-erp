// server/outreach/lapsingKnown.js · FIX-261. THE LAPSING SPELLS NO JOURNEY AND NO SEQUENCE STARTS FOR, AS KEPT.
//
// Why, and who is written down: server/effects/lapsingKnown.js. They are kept in journey_start_skips with no journey named, so
// one row holds for every journey and sequence, one switched on later too. A person who presses "apply to everyone who qualifies"
// still chooses for themselves: only the hourly look and the at-risk sequence ask here.
"use strict";
const { query } = require("../db/query");

const EVERY = "*", REASON = "put_right";

const write = (orgId, rows, today) => rows.length ? query(
  `INSERT INTO journey_start_skips (id, org_id, template_id, donor_id, event_key, reason, on_day, created_by, created_by_name)
   SELECT 'jss_' || replace(gen_random_uuid()::text, '-', ''), ?, ?, x.donor_id, x.key, ?, ?, 'system:returned_gifts', 'Steward (returned gifts)'
     FROM unnest(?::text[], ?::text[]) AS x(donor_id, key)
   ON CONFLICT (org_id, template_id, donor_id, event_key) DO NOTHING`,
  [orgId, EVERY, REASON, today, rows.map(r => r.donorId), rows.map(r => r.key)]) : null;
const drop = (orgId, ids) => ids.length ? query(
  `DELETE FROM journey_start_skips WHERE org_id=? AND template_id=? AND reason=? AND donor_id = ANY(?)`, [orgId, EVERY, REASON, ids]) : null;
const keys = async orgId => new Set((await query(
  `SELECT event_key FROM journey_start_skips WHERE org_id=? AND template_id=? AND reason=?`, [orgId, EVERY, REASON])).map(r => r.event_key));

require("../effects/lapsingKnown").register({ write, drop, keys });

// Of the starts the hourly look found, those that are news.
async function newsStarts(orgId, rows) {
  const known = rows.length ? await keys(orgId) : new Set();
  return rows.filter(r => !known.has(r.event_key));
}
module.exports = { newsStarts };
