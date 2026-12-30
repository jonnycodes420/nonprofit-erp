// server/effects/lapsingKnown.js · FIX-261. SOMEBODY A CORRECTION MOVED INTO LAPSING IS NOT NEWS.
//
// "They are lapsing" starts a journey, and the at-risk sequence takes people in, when somebody's last gift was 9 to 12 months ago
// and the day stored as their usual time to give has passed. When Steward puts that stored day right (returnedGifts.js), somebody
// it held as on time can read as lapsing at once, months late, and neither may start for it. So the spell is written down as known,
// under the journey's own key for it (`lapsing:<person>:<the day of their last gift>`). A new gift has another day, so the next
// spell is news again. Outreach keeps what is written (server/outreach/lapsingKnown.js registers as the server starts); with
// nobody registered this refuses, so nothing is corrected that a journey could then take for news.
//
//   expect      BEFORE the correction: everybody it could move
//   settle      after it: who did not move is taken off again, so the day they really start lapsing is news
//   newsPeople  of these people, those whose lapsing is news
// A stop in between leaves too many written down, never too few, and the same correction run again settles them.
"use strict";
const { query } = require("../db/query");
const LAPSE = require("../../shared/numbers/lapse");
const { bounds } = require("../../shared/numbers/lapseRule");

let kept = null;
const register = h => { kept = h; };
const keeper = () => { if (!kept) throw new Error("lapsingKnown: Outreach has not registered yet"); return kept; };

const LAST = "LEFT(d.last_gift_date, 10)", DATED = `d.last_gift_date ~ '^\\d{4}-\\d{2}-\\d{2}'`;
const keyOf = d => `lapsing:${d.id}:${String(d.last_gift_date).slice(0, 10)}`;

async function expect(orgId, ids, today) {
  const keep = keeper(), now = LAPSE.sql("lapsing", LAST, today, "d.id");
  // Wide on purpose: a gift or a pledge of somebody linked to them counts too, and `settle` keeps only who is lapsing.
  const rows = await query(
    `SELECT d.id, d.last_gift_date FROM donors d WHERE d.org_id=? AND d.id = ANY(?) AND CASE WHEN ${DATED} THEN ${LAST} <= ? AND NOT ${now.sql} ELSE false END`,
    [orgId, ids, bounds(today).lapsingOnOrBefore, ...now.args]);
  await keep.write(orgId, rows.map(d => ({ donorId: d.id, key: keyOf(d) })), today);
}
async function settle(orgId, ids, today) {
  const now = LAPSE.sql("lapsing", LAST, today, "d.id");
  const not = await query(
    `SELECT d.id FROM donors d WHERE d.org_id=? AND d.id = ANY(?) AND NOT CASE WHEN ${DATED} THEN ${now.sql} ELSE false END`, [orgId, ids, ...now.args]);
  await keeper().drop(orgId, not.map(d => d.id));
}
async function newsPeople(orgId, donors) {
  const known = donors.length ? await keeper().keys(orgId) : new Set();
  return donors.filter(d => !known.has(keyOf(d)));
}
module.exports = { register, expect, settle, newsPeople };
