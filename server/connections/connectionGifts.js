// server/connections/connectionGifts.js · MONEY-5 item 1. THE GIFTS THROUGH ONE CONNECTION, ONE RULE.
//
// A connection's card says "15 gifts, $260.00 in the last 30 days", and pressing that figure opens the
// rows behind it (GET /connections/:id/gifts). Both read the rule here, so the rows foot to the card:
//   · a gift of more than $0,
//   · whose person is not deleted (FIX-52, the same question the Donors list asks),
//   · through this connection: a giving source's id, or for the org's own Stripe ("own_stripe") a gift
//     with a Stripe payment id and no giving source.
// The window (the last 30 days in the org's day) is the caller's: the card counts it from the same rows
// it reads its rhythm from.
//
// The panel 500'd on every open (fleet, 11 to 13 Dec): its SELECT asked for `g.fee_amount`, a column
// gifts never had (the processor's fee is `processor_fee_amount`). Each row now carries the Stripe
// payment id, so staff reconciling a payout can tie a row to its charge without leaving the record.
"use strict";
const { NOT_DELETED } = require("../money/campaignMatch");

const OWN = "own_stripe";
const DEFINITION = "Every gift Steward recorded through this connection in the last thirty days, newest first. It adds up to the figure on the card, to the cent.";

// The WHERE every reader of a connection's gifts shares (alias g). Not the connection itself: the card
// buckets one read by connection, the panel asks for one.
const KEPT = (g = "g") => `${g}.amount > 0 AND ${NOT_DELETED(g)}`;
// Which connection a gift came through: the bucket key the card counts under.
const CONNECTION_OF = (g = "g") => `COALESCE(${g}.giving_source_id, CASE WHEN ${g}.stripe_payment_id IS NOT NULL THEN '${OWN}' END)`;

// The rows behind one card's figure, newest first, with the payment id each was charged under.
async function connectionGiftRows(query, orgId, connectionId, since) {
  const own = connectionId === OWN;
  const rows = await query(
    `SELECT g.id, g.date::text AS date, g.amount, g.processor_fee_amount, g.stripe_payment_id, d.id AS donor_id, d.name AS donor_name
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND g.date >= ? AND ${KEPT("g")}
        AND ${own ? "g.giving_source_id IS NULL AND g.stripe_payment_id IS NOT NULL" : "g.giving_source_id = ?"}
      ORDER BY g.date DESC NULLS LAST, g.created_at DESC NULLS LAST, g.id DESC`,
    own ? [orgId, since] : [orgId, since, connectionId]);
  const out = rows.map(r => ({ id: r.id, date: r.date, amountCents: Math.round(Number(r.amount) * 100),
    feeCents: Math.round(Number(r.processor_fee_amount || 0) * 100), stripePaymentId: r.stripe_payment_id || null,
    donorId: r.donor_id, donorName: r.donor_name }));
  return { rows: out, count: out.length, totalCents: out.reduce((t, r) => t + r.amountCents, 0), definition: DEFINITION };
}

module.exports = { OWN, DEFINITION, KEPT, CONNECTION_OF, connectionGiftRows };
