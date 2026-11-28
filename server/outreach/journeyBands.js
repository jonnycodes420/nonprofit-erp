// server/outreach/journeyBands.js · JOURNEYS-5. THE STEPS ONE PERSON GETS.
//
// "First gift thank-you by amount" holds three steps, one per size of gift (a
// call for $250 and up, a handwritten note for $100 to $249, an email for
// less). A person gets the one their gift is in. The gift is the one that
// started the journey (the trigger's amount, or its gift row); a person put in
// it by hand is matched on their first gift (shared/numbers/firstGift.js's
// order). An amount Steward cannot find keeps only the steps every gift gets.
//
// "Bring back a lapsed donor" asks for what they gave last: the step's label
// names their last gift (shared/numbers/lastGift.js, the one rule) so the
// Thread says "Ask for $250, what they gave last time".
"use strict";

async function giftCentsFor(query, orgId, donor, opts = {}) {
  const given = Number(opts.amountCents);
  if (Number.isFinite(given) && given > 0) return Math.round(given);
  if (opts.giftId) {
    const [g] = await query(`SELECT ROUND(amount * 100)::bigint AS cents FROM gifts WHERE id = ? AND org_id = ?`, [String(opts.giftId), orgId]);
    if (g && Number(g.cents) > 0) return Number(g.cents);
  }
  const { FIRST_GIFT_ORDER } = require("../../shared/numbers/firstGift");
  const { GIFT } = require("../../shared/numbers/money");
  const [f] = await query(
    `SELECT ROUND(g.amount * 100)::bigint AS cents FROM gifts g
      WHERE g.org_id = ? AND g.donor_id = ? AND g.date IS NOT NULL AND ${GIFT("g")}
      ORDER BY ${FIRST_GIFT_ORDER} LIMIT 1`, [orgId, donor.id]);
  return f && Number(f.cents) > 0 ? Number(f.cents) : null;
}

// The validated steps, narrowed to this person and with their words filled.
async function stepsForPerson(query, orgId, donor, steps = [], triggerKey, opts = {}) {
  const J = await import("../../shared/journeyShape.js");
  let kept = steps;
  if (steps.some(s => s.giftBand)) kept = J.stepsForGift(steps, await giftCentsFor(query, orgId, donor, opts));
  if (kept.some(s => s.askLastGift)) {
    const lg = (await require("../../shared/numbers/lastGift").lastGifts(query, orgId, [donor.id])).get(donor.id);
    kept = kept.map(s => (s.askLastGift ? { ...s, label: J.askLastGiftLabel(s.label, lg ? lg.cents : 0) } : s));
  }
  return kept;
}

module.exports = { stepsForPerson, giftCentsFor };
