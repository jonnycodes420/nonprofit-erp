// server/outreach/lapsingKnown.js · FIX-261. SOMEBODY A CORRECTION MOVED INTO LAPSING IS NOT NEWS.
//
// "They are lapsing" starts a journey, and the at-risk sequence takes people in, when somebody's last gift was 9 to 12 months ago
// and the day stored as their usual time to give has passed. When Steward puts that stored day right (server/effects/
// returnedGifts.js), somebody it held as on time can read as lapsing at once, months late, and neither may start for it.
//
// So the spell is written down as known, under the journey's own key for it (`lapsing:<person>:<the day of their last gift>`), in
// journey_start_skips with no journey named: it holds for every journey and sequence, one switched on later too. A new gift has
// another day, so the next spell is news again. A person who presses "apply to everyone who qualifies" still chooses for themselves.
//
//   expect   BEFORE the correction: everybody it could move, in one statement
//   settle   after it: who did not move is taken off again, so the day they really start lapsing is news
// A stop in between leaves too many written down, never too few, and the same correction run again settles them.
"use strict";
const { query } = require("../db/query");
const LAPSE = require("../../shared/numbers/lapse");
const { bounds } = require("../../shared/numbers/lapseRule");

const EVERY = "*", REASON = "put_right";
const LAST = "LEFT(d.last_gift_date, 10)";
const KEY = `'lapsing:' || d.id || ':' || ${LAST}`;
const DATED = `d.last_gift_date ~ '^\\d{4}-\\d{2}-\\d{2}'`;

async function expect(orgId, ids, today) {
  // Wide on purpose: a gift or a pledge of somebody linked to them counts too, and `settle` keeps only who is lapsing.
  const from = bounds(today).lapsingOnOrBefore, now = LAPSE.sql("lapsing", LAST, today, "d.id");
  await query(
    `INSERT INTO journey_start_skips (id, org_id, template_id, donor_id, event_key, reason, on_day, created_by, created_by_name)
     SELECT 'jss_' || replace(gen_random_uuid()::text, '-', ''), d.org_id, ?, d.id, ${KEY}, ?, ?, 'system:returned_gifts', 'Steward (returned gifts)'
       FROM donors d WHERE d.org_id=? AND d.id = ANY(?) AND CASE WHEN ${DATED} THEN ${LAST} <= ? AND NOT ${now.sql} ELSE false END
     ON CONFLICT (org_id, template_id, donor_id, event_key) DO NOTHING`,
    [EVERY, REASON, today, orgId, ids, from, ...now.args]);
}
async function settle(orgId, ids, today) {
  const now = LAPSE.sql("lapsing", LAST, today, "d.id");
  await query(
    `DELETE FROM journey_start_skips s USING donors d
      WHERE s.org_id=? AND s.template_id=? AND s.reason=? AND s.donor_id = ANY(?) AND d.id = s.donor_id AND d.org_id = s.org_id
        AND NOT CASE WHEN ${DATED} THEN ${now.sql} ELSE false END`, [orgId, EVERY, REASON, ids, ...now.args]);
}

// Which of these are news: `keyOf(row)` is the spell's key.
async function news(orgId, rows, keyOf) {
  if (!rows.length) return rows;
  const known = new Set((await query(`SELECT event_key FROM journey_start_skips WHERE org_id=? AND template_id=? AND reason=?`, [orgId, EVERY, REASON])).map(r => r.event_key));
  return known.size ? rows.filter(r => !known.has(keyOf(r))) : rows;
}
const newsStarts = (orgId, rows) => news(orgId, rows, r => r.event_key);
const newsPeople = (orgId, donors) => news(orgId, donors, d => `lapsing:${d.id}:${String(d.last_gift_date).slice(0, 10)}`);

require("../effects/lapsingKnown").register({ expect, settle, newsPeople });
module.exports = { newsStarts };
