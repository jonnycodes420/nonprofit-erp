// server/imports/giftExtrasWrite.js · IMPORT-12 item 4. THE GIFT'S OWN FACTS,
// WRITTEN WITH THE GIFT.
//
// The one reader (shared/giftExtras.js) says, for each gift row, what the old
// system knew: a refund against it, who else is credited, whom it honors,
// whether it is anonymous, which pledge it pays. The gifts themselves are
// written by recordGifts (the one gift path, in the import's transaction);
// this writes the rest onto them, set-wise, in the same transaction:
//   · a refund row (written by recordGifts as a negative gift) points at its
//     gift (gifts.refund_of), and a gift refunded in full says so
//     (refunded_in_full, money.js GIFT), exactly as "Record a refund" leaves it;
//   · a soft credit is a gift_soft_credits row: recognition, never money, so it
//     is in no lifetime (creditTypes.js). It cascades with its gift on Undo;
//   · a tribute is the gift's tribute_type and tribute_name, anonymous its flag;
//   · a pledge payment is set on its pledge and the pledge recalculated.
// A row already here (the same file again) is a duplicate: nothing of it is
// written twice, so importing the same file again changes nothing.
"use strict";
const { newId } = require("../shared/newId");

// The plan's refunds whose gift is still in the plan (a person set aside takes their refunds with them).
function refundsToWrite(u) {
  const rows = new Set(u.gifts.map(g => g.rowId));
  return (u.refunds || []).filter(r => r.refundOfGiftId || r.alreadyHere || rows.has(r.refundOf));   // IMPORT-13: or a gift the org already holds
}

async function writeGiftExtras({ query, run, recalcPledgePayment }, { orgId, who, u, giftIdByRow, pledgeIdByRow, personId }) {
  const out = { refunds: 0, refundCents: 0, refundedInFull: 0, softCredits: 0, tributes: 0, anonymous: 0, pledgePayments: 0 };
  const byRow = new Map(u.gifts.map(g => [g.rowId, g]));
  // refunds: point each at its gift
  const ref = [];
  for (const g of u.gifts) if (g.kind === "refund" && giftIdByRow.has(g.rowId) && (g.refundOfGiftId || giftIdByRow.has(g.refundOf))) ref.push([giftIdByRow.get(g.rowId), g.refundOfGiftId || giftIdByRow.get(g.refundOf), g]);
  if (ref.length) {
    await run(`UPDATE gifts g SET refund_of = v.orig, refund_reason = 'In the imported file' FROM unnest(?::text[], ?::text[]) AS v(id, orig)
                WHERE g.id = v.id AND g.org_id = ?`, [ref.map(r => r[0]), ref.map(r => r[1]), orgId]);
    const full = ref.filter(r => r[2].full).map(r => r[1]);
    if (full.length) {
      // FIX-272: a gift already here, now refunded in full, stops what it started, as "Record a refund" does. Held first, so nothing starts meanwhile.
      const held = [...new Set(ref.filter(r => r[2].full && r[2].refundOfGiftId).map(r => r[1]))];
      if (held.length) out.startsStopped = await require("../donors/refundedInFile").stop({ query, run }, orgId, held, who);
      await run(`UPDATE gifts SET refunded_in_full = TRUE WHERE org_id = ? AND id = ANY(?::text[])`, [orgId, full]);
      // a gift refunded in full is no longer a gift (money.js GIFT): its person's last gift and count are worked out again
      const ids = [...new Set(ref.filter(r => r[2].full).map(r => personId.get(r[2].personKey)).filter(Boolean))];
      await require("../../shared/numbers/donorTotals").recomputeStoredTotals(run, orgId, ids);   // NUMBERS-6: the one writer
    }
    out.refunds = ref.length; out.refundCents = ref.reduce((t, r) => t + r[2].cents, 0); out.refundedInFull = full.length;
  }
  // soft credits: recognition on the person thanked
  const sc = [], held = new Set(), byPair = new Map();
  for (const c of u.softCredits || []) {
    // HONOR-1: a soft-credit row whose gift was already in Steward credits that gift (server/imports/softCreditsHeld.js)
    const giftId = c.existingGiftId || giftIdByRow.get(c.giftRowId), donorId = personId.get(c.personKey);
    const pair = giftId && donorId ? `${giftId}|${donorId}` : null, had = pair && c.fromRow ? byPair.get(pair) : null;
    if (had) { had.row[3] = Math.min(had.row[3] * 100 + c.cents, had.top) / 100; continue; }   // FIX-268: never more than the gift
    if (giftId && donorId && c.cents > 0) { const id = newId("gsc"); sc.push([id, giftId, donorId, c.cents / 100, c.role || "other"]); if (c.existingGiftId) held.add(id);
      if (c.fromRow) byPair.set(pair, { row: sc[sc.length - 1], top: (c.existingGiftId ? c.giftCents : (byRow.get(c.giftRowId) || {}).cents) || Infinity }); }
  }
  out.heldSoftCreditIds = [];   // Undo takes these away: the gifts they stand on were not this file's
  for (let k = 0; k < sc.length; k += 1000) {
    const b = sc.slice(k, k + 1000);
    const wrote = await query(`INSERT INTO gift_soft_credits (id, org_id, gift_id, donor_id, amount, role, created_by, created_by_name)
        SELECT v.id, ?, v.gift, v.donor, v.amount, v.role, ?, ? FROM unnest(?::text[], ?::text[], ?::text[], ?::numeric[], ?::text[]) AS v(id, gift, donor, amount, role)
        ON CONFLICT (gift_id, donor_id) DO NOTHING RETURNING id`,
      [orgId, who.id, who.name, b.map(x => x[0]), b.map(x => x[1]), b.map(x => x[2]), b.map(x => x[3]), b.map(x => x[4])]);
    out.softCredits += wrote.length;
    for (const w of wrote) if (held.has(w.id)) out.heldSoftCreditIds.push(w.id);
  }
  // FIX-257: a credit's row said something about being anonymous, and its gift was already here: the words go on that gift's note,
  // once. Undo takes them off again (heldNotes; server/core/creditWords.js)
  out.heldNotes = await require("../core/creditWords").putOn(query, orgId, (u.softCredits || []).filter(c => c.existingGiftId && c.says && personId.get(c.personKey)));
  // tributes and anonymous
  const tr = [], an = [];
  for (const [rowId, giftId] of giftIdByRow) {
    const g = byRow.get(rowId);
    if (!g || !g.extras) continue;
    if (g.extras.tribute) tr.push([giftId, g.extras.tribute.type, g.extras.tribute.name.slice(0, 200)]);
    if (g.extras.anonymous) an.push(giftId);
  }
  if (tr.length) {
    await run(`UPDATE gifts g SET tribute_type = v.type, tribute_name = v.name FROM unnest(?::text[], ?::text[], ?::text[]) AS v(id, type, name)
                WHERE g.id = v.id AND g.org_id = ? AND g.tribute_type IS NULL`, [tr.map(x => x[0]), tr.map(x => x[1]), tr.map(x => x[2]), orgId]);
    out.tributes = tr.length;
  }
  if (an.length) { await run(`UPDATE gifts SET anonymous = TRUE WHERE org_id = ? AND id = ANY(?::text[])`, [orgId, an]); out.anonymous = an.length; }
  // pledge payments onto their pledge
  const pp = [];
  for (const g of u.gifts) if (g.pledgeOf && giftIdByRow.has(g.rowId) && pledgeIdByRow.has(g.pledgeOf)) pp.push([giftIdByRow.get(g.rowId), pledgeIdByRow.get(g.pledgeOf)]);
  if (pp.length) {
    await run(`UPDATE gifts g SET pledge_id = v.pledge, type = CASE WHEN g.type = 'cash' THEN 'pledge payment' ELSE g.type END FROM unnest(?::text[], ?::text[]) AS v(id, pledge) WHERE g.id = v.id AND g.org_id = ? AND g.pledge_id IS NULL`,
      [pp.map(x => x[0]), pp.map(x => x[1]), orgId]);
    for (const pid of new Set(pp.map(x => x[1]))) { await require("../core/pledgePaid").relay(orgId, pid); await recalcPledgePayment(pid, orgId); }
    out.pledgePayments = pp.length;
  }
  // FIX-269: money given back pays nothing. The refund goes on the pledge its gift paid, in this file or an earlier one, and the
  // pledge is worked out again.
  for (const pid of await require("../core/pledgePaid").refundsToo({ query }, orgId, ref.map(r => r[0]))) await recalcPledgePayment(pid, orgId);
  // FIX-112: the company's match arrived, and pays the match Steward was expecting from it (server/core/matchesPaid.js)
  out.matchesPaid = await require("../core/matchesPaid").matchesPaid({ query, run, recalcPledgePayment }, orgId,
    u.gifts.filter(g => g.match && giftIdByRow.has(g.rowId)).map(g => ({ giftId: giftIdByRow.get(g.rowId), companyId: personId.get(g.personKey), cents: g.cents })));
  return out;
}

module.exports = { writeGiftExtras, refundsToWrite };
