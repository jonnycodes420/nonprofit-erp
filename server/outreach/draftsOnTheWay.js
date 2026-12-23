// server/outreach/draftsOnTheWay.js · FIX-80 item 5. A DELAY SAYS IT'S A DELAY.
//
// A gift's thank-you draft is written by its job on the queue (handlers/thankYouDraft.js), usually within
// seconds. On staging on 22 Dec the morning's gifts waited hours behind an import and nothing said so: the
// gift just had no draft. Now:
//   onTheWay(orgId)  each gift whose draft is being written and has none yet: "Draft on its way." from the moment
//                    the gift is saved (FIX-85 item 3: Sending said nothing was waiting for those seconds while the
//                    profile said a gift was), and past ON_THE_WAY_MS (two minutes) "…, queued 12 minutes ago." Sending and the profile's
//                    thank-yous (ThankYouDrafts.jsx, from GET /thank-yous) show it under the drafts.
//   slow()           for the public /status page, across every org and naming none: the oldest person-made
//                    draft job (PRIORITY below BULK) still waiting or running past SLOW_MS (ten minutes).
//                    Read live from the queue at every look, so it clears itself when that job has run.
// Both read only. A GET never changes state.
"use strict";

const ON_THE_WAY_MS = () => Math.max(1000, Number(process.env.DRAFT_ON_THE_WAY_MS) || 2 * 60 * 1000);
const SLOW_MS = () => Math.max(1000, Number(process.env.DRAFTS_SLOW_MS) || 10 * 60 * 1000);
const JOB = "handler:thankYouDraft";   // its job on the queue (server/outreach/handlers/thankYouDraft.js)

const minutesWords = ms => {
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 90) return `${m} ${m === 1 ? "minute" : "minutes"} ago`;
  const h = Math.round(m / 60);
  return `${h} ${h === 1 ? "hour" : "hours"} ago`;
};
const sentenceOf = ms => (ms < ON_THE_WAY_MS() ? "Draft on its way." : `Draft on its way, queued ${minutesWords(ms)}.`);

async function onTheWay(query, orgId) {
  const rows = await require("../shared/outbox").waitingFor(orgId, "thankYouDraft", 0);
  if (!rows.length) return [];
  const ids = rows.map(r => r.gift_id);
  const drafted = new Set((await query(
    `SELECT t.gift_id AS id FROM thank_you_drafts t WHERE t.org_id = ? AND t.gift_id = ANY(?::text[])
     UNION SELECT a AS id FROM thank_you_drafts t, unnest(t.also_gift_ids) a WHERE t.org_id = ? AND a = ANY(?::text[])`,
    [orgId, ids, orgId, ids])).map(r => r.id));
  return rows.filter(r => !drafted.has(r.gift_id))
    .map(r => ({ giftId: r.gift_id, donorId: r.donor_id, donorName: r.donor_name, amount: r.amount, giftDate: r.gift_date, queuedAt: r.created_at, sentence: sentenceOf(Number(r.waited_ms)) }))
    .sort((a, b) => new Date(a.queuedAt) - new Date(b.queuedAt));
}

// { slow: true, h, note, oldestMs } or { slow: false }
async function slow() {
  const ms = await require("../jobs/jobQueue").oldestWaitingMs(JOB);
  if (ms < SLOW_MS()) return { slow: false };
  return { slow: true, oldestMs: ms, h: "Thank-you drafts are <b>slow.</b>",
    note: `Thank-you drafts are slow: the oldest draft waiting for a gift that isn't part of an import was queued ${minutesWords(ms)}. Gifts are saved, and their drafts follow.` };
}

module.exports = { onTheWay, slow, sentenceOf, ON_THE_WAY_MS, SLOW_MS };
