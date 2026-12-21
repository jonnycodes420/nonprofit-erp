// server/donors/giftOnFile.js · SAFE-5 item 2. THE GIFT FORM ASKS BEFORE IT RECORDS A GIFT ALREADY ON FILE.
//
// Fleet (5 to 6 Dec): "The identical $25 gift submitted three times in separate forms landed three times."
// The deposit sheet's rule from SAFE-4 (server/imports/depositKnown.js, shared/depositSheet.js), on one gift:
// the same person, the same amount to the cent and the same date as a gift of theirs already on file (a gift,
// not a refund) is "Already on file: $25 from Ana Ruiz, Dec 5. Record it anyway?". It asks; she can still record
// it (confirmOnFile). SAFE-6: asked by server/donors/giftAsks.js, the one step every door a person types a gift
// into calls; a replay of the same press is never asked.
// CONNECT-5 item 5: a gift of theirs that came in from a giving source, Stripe or a file asks too. Whether it looks like
// it is the rule every source and import uses (server/connections/sameGift.js).
// FIX-73 item 4 (fleet W68, W198): any gift of theirs of that amount within 7 days asks, however it came in, and the
// question names where it came from: "A $20 gift from Stripe on Dec 18 already exists. Same gift?"
"use strict";
const SAME = require("../connections/sameGift");

// The form's question, or null: { code, sentence, giftId } for a 409. Both questions are one statement (findSameGifts
// "form"): every gift a person types waits on it.
async function askOnFile(query, { orgId, donorId, cents, date }) {
  if (!donorId || !(cents > 0)) return null;
  const g = (await SAME.findSameGifts(query, orgId, [{ donorId, amountCents: cents, occurredAt: String(date || "").slice(0, 10) }], { arrived: "form", days: SAME.FORM_DAY_WINDOW })).get(0);
  if (!g) return null;
  return { error: "already_on_file", code: "already_on_file", giftId: g.id, donorId: g.donor_id, ...(g.on_file ? {} : { cameIn: true }),
    sentence: SAME.formSentence(cents, g, date, donorId) };
}

// FIX-75 item 2 (fleet: the same $100 check for F8 Duplicate Person on Dec 17 was typed onto three records, and saved
// three times). The exact copy: this person, or a record of theirs under the same name, already holds a gift of the
// same amount, day and method (not a refund). Asked by every hand door, whatever the form asked for, and the server
// writes the copy only when she says it is a second gift (giftAsks.js). "Same gift? You recorded $100 by check on Dec 17."
const METHOD_WORDS = { check: "by check", cheque: "by check", cash: "in cash", card: "by card", credit_card: "by card", ach: "by bank transfer",
  bank_transfer: "by bank transfer", wire: "by wire", paypal: "through PayPal", venmo: "through Venmo", stock: "in stock", in_kind: "in kind", other: "" };
const methodWords = m => { const k = String(m || "").trim().toLowerCase().replace(/[\s-]+/g, "_"); return k ? (k in METHOD_WORDS ? METHOD_WORDS[k] : `by ${String(m).trim().toLowerCase()}`) : ""; };
const MON3 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function copySentence(g, { userId = null, donorId = null } = {}) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(g.date || ""));
  const day = m ? `${MON3[+m[2] - 1]} ${+m[3]}` : String(g.date || "");
  const dollars = SAME.formSentence(g.cents, { date: g.date, src_id: "x", src_name: "" }, g.date).match(/\$[\d,]+(\.\d\d)?/)[0];
  const who = userId && g.created_by === userId ? "You" : g.created_by_name && !/^system:/.test(String(g.created_by || "")) ? g.created_by_name : "You";
  const how = methodWords(g.payment_method);
  const whose = donorId && g.donor_id !== donorId ? ` for ${g.donor_name}` : "";
  return `Same gift? ${who} recorded ${dollars}${how ? ` ${how}` : ""}${whose} on ${day}.`;
}
async function askExactCopy(query, { orgId, donorId, cents, date, method = null, userId = null }) {
  if (!donorId || !(cents > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(String(date || ""))) return null;
  const [g] = await query(
    `SELECT g.id, g.donor_id, LEFT(g.date, 10) AS date, ROUND(g.amount * 100)::bigint AS cents, g.payment_method, g.created_by, g.created_by_name, d.name AS donor_name
       FROM donors p
       JOIN donors d ON d.org_id = p.org_id AND d.deleted_at IS NULL AND d.erased_at IS NULL
        AND (d.id = p.id OR (TRIM(COALESCE(p.name, '')) <> '' AND LOWER(TRIM(d.name)) = LOWER(TRIM(p.name)) AND COALESCE(d.kind, 'person') <> 'anonymous'))
       JOIN gifts g ON g.org_id = p.org_id AND g.donor_id = d.id AND g.refund_of IS NULL AND ROUND(g.amount * 100) = ? AND LEFT(g.date, 10) = ?
        AND LOWER(COALESCE(NULLIF(TRIM(g.payment_method), ''), '')) = LOWER(COALESCE(NULLIF(TRIM(?::text), ''), ''))
      WHERE p.org_id = ? AND p.id = ?
      ORDER BY (g.donor_id = p.id) DESC, g.created_at DESC LIMIT 1`, [cents, date, method || "", orgId, donorId]);
  if (!g) return null;
  return { error: "already_on_file", code: "already_on_file", same: "exact", giftId: g.id, donorId: g.donor_id,
    sentence: copySentence({ ...g, cents: Number(g.cents) }, { userId, donorId }), answers: SECOND_GIFT_ANSWERS };
}
const SECOND_GIFT_ANSWERS = { yes: "It's a second gift", no: "Don't add it" };

module.exports = { askOnFile, askExactCopy, copySentence, methodWords, SECOND_GIFT_ANSWERS };
