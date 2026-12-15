// shared/numbers/connectionGifts.js · MONEY-5 item 1. THE GIFTS THROUGH ONE CONNECTION, ONE RULE.
//
// A connection's card says "15 gifts, $260.00 in the last 30 days", and pressing that figure opens the
// rows behind it (GET /connections/:id/gifts). Both read this file, so the rows foot to the card:
//   · a gift by the one rule (money.js GIFT: hard credit, above $0, not refunded in full, not future-dated),
//   · whose person is not deleted (FIX-52, the question the Donors list asks),
//   · through this connection: a giving source's id or, for the org's own Stripe ("own_stripe"), a gift
//     with a Stripe payment id and no giving source.
// The window (since a day, in the org's calendar) is the caller's.
//
// The panel 500'd on every open (fleet, 11 to 13 Dec): its SELECT asked for `g.fee_amount`, a column
// gifts never had (the processor's fee is `processor_fee_amount`). Each row now carries the Stripe
// payment id, so staff reconciling a payout can tie a row to its charge without leaving the record.
"use strict";
const { GIFT, centsOf, sumCents } = require("./money");

const OWN = "own_stripe";
const DEFINITION = "Every gift Steward recorded through this connection in the last thirty days, newest first. It adds up to the figure on the card, to the cent.";

// SQL (alias g): a gift that counts toward a connection's card and opens on its panel.
const KEPT = (g = "g") => `${GIFT(g)}
  AND NOT EXISTS (SELECT 1 FROM donors dx WHERE dx.id = ${g}.donor_id AND dx.org_id = ${g}.org_id AND dx.deleted_at IS NOT NULL)`;
// SQL (alias g): which connection a gift came through, the key the card buckets under.
const CONNECTION_OF = (g = "g") => `COALESCE(${g}.giving_source_id, CASE WHEN ${g}.stripe_payment_id IS NOT NULL THEN '${OWN}' END)`;

// Every kept gift since a day, for the cards: which connection, its day, its cents.
async function cardGiftRows(query, orgId, since) {
  const rows = await query(
    `SELECT g.giving_source_id, g.stripe_payment_id, g.date::text AS d, g.amount
       FROM gifts g WHERE g.org_id = ? AND g.date >= ? AND ${KEPT("g")}`, [orgId, since]);
  return rows.map(r => ({ giving_source_id: r.giving_source_id, stripe_payment_id: r.stripe_payment_id, d: r.d, cents: centsOf(r) }));
}

// The rows behind one card's figure, newest first, with the payment id each was charged under.
async function connectionGiftRows(query, orgId, connectionId, since) {
  const own = connectionId === OWN;
  const rows = await query(
    `SELECT g.id, g.date::text AS date, g.amount, g.processor_fee_amount, g.stripe_payment_id, ${require("./giftPerson").PERSON_ID("d", "d.id")} AS donor_id, ${require("./giftPerson").PERSON_NAME("d")} AS donor_name
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND g.date >= ? AND ${KEPT("g")}
        AND ${own ? "g.giving_source_id IS NULL AND g.stripe_payment_id IS NOT NULL" : "g.giving_source_id = ?"}
      ORDER BY g.date DESC NULLS LAST, g.created_at DESC NULLS LAST, g.id DESC`,
    own ? [orgId, since] : [orgId, since, connectionId]);
  const out = rows.map(r => ({ id: r.id, date: r.date, amountCents: centsOf(r), feeCents: centsOf({ amount: r.processor_fee_amount || 0 }),
    stripePaymentId: r.stripe_payment_id || null, donorId: r.donor_id, donorName: r.donor_name }));
  return { rows: out, count: out.length, totalCents: sumCents(rows), definition: DEFINITION };
}

module.exports = { OWN, DEFINITION, KEPT, CONNECTION_OF, cardGiftRows, connectionGiftRows };
