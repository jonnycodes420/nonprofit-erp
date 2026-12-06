// server/donors/giftOnFile.js · SAFE-5 item 2. THE GIFT FORM ASKS BEFORE IT RECORDS A GIFT ALREADY ON FILE.
//
// Fleet (5 to 6 Dec): "The identical $25 gift submitted three times in separate forms landed three times."
// The deposit sheet's rule from SAFE-4 (server/imports/depositKnown.js, shared/depositSheet.js), on one gift:
// the same person, the same amount to the cent and the same date as a gift of theirs already on file (a gift,
// not a refund) is "Already on file: $25 from Ana Ruiz, Dec 5. Record it anyway?". It asks; she can still record
// it (confirmOnFile). The forms a person types a gift into send askIfOnFile (Record a gift, the profile's Add
// gift); an API caller that sends neither is unchanged.
"use strict";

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
  const g = await giftOnFile(query, { orgId, donorId, cents, date });
  if (!g) return null;
  const { onFileWords } = await import("../../shared/depositSheet.js");
  return { error: "already_on_file", code: "already_on_file", giftId: g.id,
           sentence: `${onFileWords(cents, g.name, g.date)}. Record it anyway?` };
}

// The gift form's call: asks only when the form said askIfOnFile and she has not answered (confirmOnFile), and
// never on a replay of the same press (its idempotency key is already a gift: the route returns that one).
async function formAsk(query, req, { donorId, cents, date }) {
  const b = req.body || {};
  if (b.askIfOnFile !== true || b.confirmOnFile === true) return null;
  const key = typeof b.idempotencyKey === "string" ? b.idempotencyKey.trim().slice(0, 128) : "";
  if (key && (await query("SELECT 1 FROM gifts WHERE org_id=? AND idempotency_key=?", [req.user.orgId, key])).length) return null;
  return askOnFile(query, { orgId: req.user.orgId, donorId, cents, date });
}

module.exports = { giftOnFile, askOnFile, formAsk };
