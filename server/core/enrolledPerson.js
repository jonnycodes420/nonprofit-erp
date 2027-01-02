// server/core/enrolledPerson.js · FIX-167. WHAT A SEQUENCE ASKS ABOUT ONE PERSON BEFORE IT WORKS OUT THEIR PLACE.
//
//   givingOf      what chooses their track: { amount, recurring }. Null when the person isn't this organization's.
//   emailLines    the timeline lines of the emails they were sent that start with `head`
//   draftedSteps  the steps that became a draft while the organization's email was off. Another product owns the drafts and
//                 registers the read (server/majorGifts/draftedSteps.js).
// `q(sql, params)` is the caller's transaction, with ? for each value.
"use strict";
async function givingOf(q, orgId, donorId) {
  const [d] = await q("SELECT last_gift_amount::float8 AS amount, stripe_subscription_status AS plan FROM donors WHERE id = ? AND org_id = ?", [donorId, orgId]);
  return d ? { amount: d.amount || null, recurring: !!d.plan } : null;
}
const emailLines = (q, orgId, donorId, head) => q("SELECT note, created_at FROM interactions WHERE org_id = ? AND donor_id = ? AND type = 'email' AND left(note, length(?::text)) = ?::text ORDER BY created_at, id",
  [orgId, donorId, head, head]);

let drafts = null;
const register = f => { drafts = f; };
const draftedSteps = (q, orgId, enrollmentId) => { if (!drafts) require("../boot/signalReaders"); return drafts(q, orgId, enrollmentId); };

const onFile = async (q, orgId, donorId) => (await q("SELECT * FROM donors WHERE id = ? AND org_id = ? AND deleted_at IS NULL", [donorId, orgId]))[0];   // FIX-272
module.exports = { onFile, givingOf, emailLines, register, draftedSteps };
