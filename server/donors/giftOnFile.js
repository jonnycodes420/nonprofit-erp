// server/donors/giftOnFile.js · SAFE-5 item 2. THE GIFT FORM ASKS BEFORE IT RECORDS A GIFT ALREADY ON FILE.
//
// Fleet (5 to 6 Dec): "The identical $25 gift submitted three times in separate forms landed three times."
// The deposit sheet's rule from SAFE-4 (server/imports/depositKnown.js, shared/depositSheet.js), on one gift:
// the same person, the same amount to the cent and the same date as a gift of theirs already on file (a gift,
// not a refund) is "Already on file: $25 from Ana Ruiz, Dec 5. Record it anyway?". It asks; she can still record
// it (confirmOnFile). SAFE-6: asked by server/donors/giftAsks.js, the one step every door a person types a gift
// into calls; a replay of the same press is never asked.
// CONNECT-5 item 5: a gift of theirs that came in from a giving source, Stripe or a file, for the same amount and within
// two days, asks too: "This looks like the $3,000 that came in from PayPal on Dec 10." Whether it looks like it is the
// rule every source and import uses (server/connections/sameGift.js), so the form never misses one they would ask about.
"use strict";
const SAME = require("../connections/sameGift");

const toCents = v => Math.round(Number(v || 0) * 100);

// The gift already on file for this person, cents and date, or null.
async function giftOnFile(query, { orgId, donorId, cents, date }) {
  if (!donorId || !(cents > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(String(date || ""))) return null;
  const rows = await query(
    `SELECT g.id, g.amount::text AS amount, g.date::text AS date, d.name FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id=? AND g.donor_id=? AND LEFT(g.date::text, 10)=? AND g.amount > 0 AND g.refund_of IS NULL
      ORDER BY g.created_at DESC NULLS LAST, g.id LIMIT 5`, [orgId, donorId, String(date).slice(0, 10)]);
  return rows.find(r => toCents(r.amount) === cents) || null;
}

// The form's question, or null: { code, sentence, giftId } for a 409.
async function askOnFile(query, { orgId, donorId, cents, date }) {
  const [p] = donorId ? await query("SELECT name, email FROM donors WHERE id=? AND org_id=?", [donorId, orgId]) : [];
  const came = p ? (await SAME.findSameGifts(query, orgId, [{ donorId, donorEmail: p.email, donorName: p.name, amountCents: cents, occurredAt: String(date).slice(0, 10) }], { arrived: "through" })).get(0) : null;
  if (came) return { error: "already_on_file", code: "already_on_file", cameIn: true, giftId: came.id, donorId: came.donor_id, sentence: `${SAME.cameInSentence(cents, came, date)}.` };
  const g = await giftOnFile(query, { orgId, donorId, cents, date });
  if (!g) return null;
  const { onFileWords } = await import("../../shared/depositSheet.js");
  return { error: "already_on_file", code: "already_on_file", giftId: g.id,
           sentence: `${onFileWords(cents, g.name, g.date)}. Record it anyway?` };
}

module.exports = { giftOnFile, askOnFile };
