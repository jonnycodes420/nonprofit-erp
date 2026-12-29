// server/effects/returnedGifts.js · FIX-261. THE STORED RHYTHMS A RETURNED GIFT SET ARE PUT RIGHT ONCE, AS HISTORY.
//
// A gift given back in full used to count in the rhythm kept for each person (donor_rhythm), and the word for how close they are
// (On track, Cooling, Lapsing), the groups by rule and the "joins a group" journeys all read it. The rule changed; what was
// stored did not. Left alone, each person would be put right by their next gift or call, and that would look like news: a
// journey would start for somebody who cooled months ago. So the people with a gift given back in full go through the
// after-change step one time, as history: who moved into a group is noted, and no journey starts. Two more read the stored day
// themselves, the "They are lapsing" journey and the at-risk sequence, so whoever it moves into lapsing is written down as known
// to both (server/outreach/lapsingKnown.js).
//
// Once per organization, and before anything else could notice. Three things ask first (`putRight`): the job, any other change to
// anybody in the organization (afterChange.js), and the hourly look for who joined a group (groups.js dynamicJoins).
//
// What is left to do is kept as marks in ops_alert_marks: one that the list was made, and one per organization still waiting.
// The list is made once, of the organizations that had such a gift at that moment. An organization whose first one comes later
// was never stored wrong, and is not on it. A mark goes only when the work is done, so a restart partway begins it again, which
// is safe: the step works everything out afresh.
"use strict";
const { query, withPinnedLock, inAmbientTransaction } = require("../db/query");
const { orgToday } = require("../../shared/numbers/orgTime");
const KNOWN = require("./lapsingKnown");

const LISTED = "returned_gifts:listed";
const waitingKey = orgId => `returned_gifts:org:${orgId}`;
const BATCH = 200;

let listed = false;   // once the list is made it is never made again, so one look a process is enough (not one that may be rolled back)
async function makeList() {
  if (listed) return;
  await query(
    `WITH first AS (INSERT INTO ops_alert_marks (hour_key) VALUES (?) ON CONFLICT (hour_key) DO NOTHING RETURNING hour_key)
     INSERT INTO ops_alert_marks (hour_key)
     SELECT 'returned_gifts:org:' || g.org_id FROM (SELECT DISTINCT org_id FROM gifts WHERE refunded_in_full IS TRUE AND org_id IS NOT NULL) g
      WHERE EXISTS (SELECT 1 FROM first)
     ON CONFLICT (hour_key) DO NOTHING`, [LISTED]);
  listed = !inAmbientTransaction();
}
const waits = async orgId => (await query(`SELECT 1 FROM ops_alert_marks WHERE hour_key=?`, [waitingKey(orgId)])).length > 0;

// Throws when it could not be finished; the mark stays, and the next one to ask tries again.
async function putRight(orgId) {
  await makeList();
  if (!orgId || !(await waits(orgId))) return { people: 0 };
  return withPinnedLock(`returned-gifts:${orgId}`, async () => {
    if (!(await waits(orgId))) return { people: 0 };
    const { afterChangeNow } = require("./afterChange");
    const ids = (await query(
      `SELECT DISTINCT g.donor_id FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
        WHERE g.org_id=? AND g.refunded_in_full IS TRUE AND d.erased_at IS NULL ORDER BY g.donor_id`, [orgId])).map(r => r.donor_id);
    const [org] = await query(`SELECT id, timezone FROM orgs WHERE id=?`, [orgId]);
    for (let i = 0; i < ids.length; i += BATCH) {
      const some = ids.slice(i, i + BATCH), today = orgToday(org);   // ORG_TZ_SEAM_OK
      await KNOWN.expect(orgId, some, today);
      const r = await afterChangeNow(orgId, some, { door: "returned_gifts", history: true, recalc: false });
      if (r.error) throw new Error(`returned gifts, ${orgId}: ${r.error}`);
      // Somebody whose gifts moved meanwhile is put right by that change's own step, so their spell stays written down.
      const later = new Set(r.rhythmSkipped || []);
      await KNOWN.settle(orgId, some.filter(id => !later.has(id)), today);
    }
    await query(`DELETE FROM ops_alert_marks WHERE hour_key=?`, [waitingKey(orgId)]);
    return { people: ids.length };
  });
}

// The job: every live organization still waiting, one at a time.
async function putAllRight() {
  await makeList();
  const live = await require("../orgs/liveOrgs").liveOrgIds(query);
  const waiting = new Set((await query(`SELECT hour_key FROM ops_alert_marks WHERE hour_key = ANY(?)`, [live.map(waitingKey)])).map(r => r.hour_key));
  let orgs = 0, people = 0;
  for (const orgId of live) {
    if (!waiting.has(waitingKey(orgId))) continue;
    try { people += (await putRight(orgId)).people; orgs++; } catch (e) { console.error("[returned-gifts]", e.message); }
  }
  if (orgs) console.log(`[returned-gifts] the stored rhythm of ${people} people in ${orgs} organizations was put right`);
  return { orgs, people };
}

module.exports = { putRight, putAllRight, waitingKey, LISTED };
