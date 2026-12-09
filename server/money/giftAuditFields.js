// server/money/giftAuditFields.js · MONEY-3 item 5. THE ONE SHAPE OF A GIFT'S AUDIT ROW WRITTEN BY A DOOR.
//
// Fleet (8 to 9 Dec): "The audit row exists (actor 'Stripe (online)') but cannot be found by donor name search, there
// is no donor-creation row, and no gift reference appears anywhere to search by." The row MONEY-2 wrote held its donor
// only as changes.donor_id, which neither the name search, "Only this person" nor the record link read. The donor now
// rides where every other row keeps it (changes.record.donor_id and after.donor_id: an id, never a name, FIX-12), so
// the log names them live ("Gift from …"), a name search finds the row and its link opens that donor, and the gift's
// reference (Stripe's payment id, or the source's own id) is in the sentence, so it can be searched by.
//
// Pure: no database. Read by server/money/giftAudit.js (a gift as it is written) and by
// scripts/ops/money3-audit-backfill.js (the online gifts written before), so both write the same row.
"use strict";
const { formatCentsPlain: usd, storedCentsOr0 } = require("./money");

function refWords(reference) {
  if (!reference) return "";
  const ref = String(reference);
  return /^(pi|ch|py|in)_/.test(ref) ? `, Stripe payment ${ref}` : `, reference ${ref}`;
}

// who: { id: "system:<door>", name } · reference: the gift's stripe_payment_id or external id, or null.
function giftAuditFields({ orgId, giftId, donorId, amount, date, door, reference, who }) {
  const cents = storedCentsOr0(amount);
  const refund = cents < 0;
  const ref = reference ? String(reference) : null;
  return {
    orgId, actorId: who.id, actorName: who.name, actorKind: "system",
    action: refund ? "refunded" : "created", entityType: "gift", entityId: giftId,
    entityLabel: refund ? `${usd(-cents)} refund` : `${usd(cents)} gift`,
    changes: { amount: cents / 100, date: date || null, door: door || null, donor_id: donorId || null, reference: ref,
      record: { donor_id: donorId || null, type: "gift" } },
    before: null,
    after: { donor_id: donorId || null, amount: cents / 100, date: date || null, reference: ref },
    summary: refund ? `Recorded a ${usd(-cents)} refund (${who.name}${refWords(ref)}).` : `Recorded a ${usd(cents)} gift (${who.name}${refWords(ref)}).`,
    recordCount: 1,
  };
}

// The person a door made for a gift (the webhook finds or creates them first) has a row of their own.
function donorCreatedFields({ orgId, donorId, who }) {
  return {
    orgId, actorId: who.id, actorName: who.name, actorKind: "system",
    action: "created", entityType: "donor", entityId: donorId, entityLabel: null,
    changes: { record: { donor_id: donorId } }, before: null, after: { donor_id: donorId },
    summary: `Added a person to Steward (${who.name}).`, recordCount: 1,
  };
}

module.exports = { giftAuditFields, donorCreatedFields, refWords };
