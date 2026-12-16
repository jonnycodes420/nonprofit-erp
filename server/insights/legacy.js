// server/insights/legacy.js · HONEST-15 item 3. A LEGACY CONVERSATION IS EARNED.
//
// Someone whose first gift was a month old, with a gift not yet thanked, got "a conversation about legacy" because one
// signal fired. A signal says they could; these say it is not too soon. All of them, besides the signal:
//   · they have given for a while: the first gift more than 12 months ago, or gifts in 3 or more calendar years;
//   · every gift is thanked (shared/numbers/mayAsk.js);
//   · somebody here has talked with them: one call, one held meeting, or a note marked as a conversation. A thank-you
//     that went out, a newsletter or an event is not a conversation about anything.
"use strict";
const MIN_DAYS = 365, MIN_YEARS = 3;
const SENTENCE = "Steward suggests it only for someone who has given for more than 12 months (or in 3 or more years), has every gift thanked, and has at least one logged conversation.";

const days = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5);
// f: { firstGift, years: how many calendar years they gave in, talked }
const known = (f, asOf) => ((f.firstGift && days(f.firstGift, asOf) > MIN_DAYS) || Number(f.years) >= MIN_YEARS) && f.talked === true;

// SQL: the people in the org somebody has talked with (meetings.js says what a held meeting is).
async function talkedWith(query, orgId) {
  const M = require("../donors/meetings");
  const m = M.meetingsSql(orgId, { held: true, eachPerson: true });
  const rows = await query(
    `SELECT DISTINCT i.donor_id AS id FROM interactions i
      WHERE i.org_id = ? AND i.is_sample IS NOT TRUE AND (i.type = 'call' OR (i.type = 'note' AND COALESCE(i.metadata->>'conversation', '') = 'true'))
     UNION SELECT DISTINCT x.donor_id FROM (${m.sql}) x`, [orgId, ...m.args]);
  return new Set(rows.map(r => r.id).filter(Boolean));
}

module.exports = { MIN_DAYS, MIN_YEARS, SENTENCE, known, talkedWith };
