// server/outreach/giftLetter.js · FIX-232. THE LETTER THAT WAITS FOR ONE GIFT, FOR WHOEVER MAY SEE ITS PERSON.
//
// A thank-you card sends the gift's own letter (routes/voice.js). It read it from the thank-you list, which is a whole
// organization's. Here it is read by the gift, by the list's own rule and in the list's own words, and the caller has asked
// whose the person is. A letter that waits and can't be read is said, so nothing else is ever sent in its place.
"use strict";
const { query } = require("../db/query");
const { COVERS } = require("./draftGifts");
const CANT_READ = "The thank-you letter for this gift couldn't be read, so nothing was sent. You can write to them from their page.";
let read = null;
const reads = fn => { read = fn; };   // server/outreach/thanks.js, whose list it is

// → null when no letter waits for the gift, { error } when one does and can't be read, else { body, others }: the day's other gifts it thanks for.
async function letterFor(orgId, giftId) {
  const waits = await query(`SELECT t.id FROM thank_you_drafts t WHERE t.org_id = ? AND t.sent_at IS NULL AND t.skipped_at IS NULL AND ${COVERS("t")} ORDER BY t.created_at, t.id`, [orgId, giftId, giftId]);
  for (const t of waits) {
    const [d] = (await read(orgId, t.id)).drafts, ids = d ? [d.giftId, ...d.alsoGifts.map(g => g.id)] : [];
    if (d && d.body && ids.includes(giftId)) return { body: d.body, others: ids.filter(id => id !== giftId) };
  }
  return waits.length ? { error: CANT_READ } : null;
}

module.exports = { reads, letterFor };
