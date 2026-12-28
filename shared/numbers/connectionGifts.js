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

// FIX-128: HOW FAR BACK EACH CONNECTED SOURCE'S GIFTS REACH, for Setup's "Start from Stripe": provider -> { count, first, read }. `count` and
// `first` (the oldest day, null when none has one) are the card's own gifts; `read` is every gift it brought in, counting or not. A
// gift the org's own giving pages took has no giving source, so it is never here: Steward took it, it didn't read it.
// `sources` is every giving source the org has had ({ id, provider }): a disconnected one's gifts are still gifts it read.
async function historyReach(query, orgId, sources) {
  const out = new Map();
  if (!sources.length) return out;
  const provider = new Map(sources.map(s => [s.id, s.provider]));
  const rows = await query(
    `SELECT g.giving_source_id AS id, COUNT(*) FILTER (WHERE ${KEPT("g")})::int AS count, MIN(g.date) FILTER (WHERE ${KEPT("g")}) AS first, COUNT(*)::int AS read
       FROM gifts g WHERE g.org_id = ? AND g.giving_source_id = ANY(?) AND COALESCE(g.is_sample, false) = false GROUP BY 1`, [orgId, [...provider.keys()]]);
  for (const r of rows) {
    const p = provider.get(r.id), was = out.get(p) || { count: 0, first: null, read: 0 };
    out.set(p, { count: was.count + r.count, read: was.read + r.read, first: !was.first || (r.first && r.first < was.first) ? r.first : was.first });
  }
  return out;
}

// FIX-93 item 4: THE GIFTS THE CARD LEAVES OUT, because their person was deleted. SQL (alias g); server/connections/proof.js
// counts the card's line by it and removedGiftRows lists the same rows, so the line and its list are one number.
const PERSON_DELETED = (g = "g") => `(${g}.refund_of IS NULL AND EXISTS (SELECT 1 FROM donors dz WHERE dz.id = ${g}.donor_id AND dz.org_id = ${g}.org_id AND dz.deleted_at IS NOT NULL))`;
const REMOVED_DEFINITION = "Gifts that came through this connection for people deleted since. They aren't in any total on this card. A gift that arrived after its person was already in the Trash needs you; one that was deleted with its person doesn't.";

// WHICH CONNECTIONS ONE CARD'S LINE IS FOR, asked by the line and by its list, so they can't differ: the connection itself and,
// for Stripe's one card, every Stripe history it ever read, disconnected since or not. Those gifts still came through Stripe,
// and leaving out a disconnected half would hide them again. `sources`: the org's giving sources, whatever their status.
const cardSources = (sources, id) => id === OWN ? [OWN, ...sources.filter(s => s.provider === "stripe").map(s => s.id)] : sources.filter(s => s.id === id).map(s => s.id);

// `ids`: cardSources' answer. `late`: it arrived when its person was already in the Trash.
async function removedGiftRows(query, orgId, ids) {
  const P = require("./giftPerson"), { IN_TRASH } = require("./trash");
  const rows = await query(
    `SELECT g.id, g.date::text AS date, g.amount, (g.recurring_subscription_id IS NOT NULL) AS monthly, ${P.PERSON_ID("d", "d.id")} AS donor_id, ${P.PERSON_NAME("d")} AS donor_name,
            ${IN_TRASH("d")} AS in_trash, (d.erased_at IS NULL AND COALESCE(q.created_at, g.created_at) > d.deleted_at) AS late
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
       LEFT JOIN gift_duplicate_questions q ON q.org_id = g.org_id AND q.existing_gift_id = g.id AND q.status = 'same_gift' AND q.source_id = g.giving_source_id
      WHERE g.org_id = ? AND ${CONNECTION_OF("g")} = ANY(?::text[]) AND ${PERSON_DELETED("g")} AND COALESCE(g.is_sample, false) = false
      ORDER BY late DESC, g.date DESC NULLS LAST, g.id DESC`, [orgId, ids]);
  const out = rows.map(r => ({ id: r.id, date: r.date, amountCents: centsOf(r), monthly: r.monthly === true, donorId: r.donor_id, donorName: r.donor_name, inTrash: r.in_trash === true, late: r.late === true }));
  const late = out.filter(r => r.late), n = late.length, one = new Set(late.map(r => r.donorId)).size === 1;
  return { rows: out, count: out.length, totalCents: out.reduce((t, r) => t + r.amountCents, 0), late: n, lateCents: late.reduce((t, r) => t + r.amountCents, 0), definition: REMOVED_DEFINITION,
    sentence: !n ? "None of these needs you: each one was deleted with its person."
      : `${n.toLocaleString("en-US")} ${n === 1 ? "gift" : "gifts"} arrived after ${n === 1 ? "its person was" : one ? "their person was" : "their people were"} already in the Trash. Bring ${one ? "that person" : "each person"} back to count ${n === 1 ? "it" : "them"}.` };
}

module.exports = { cardSources, PERSON_DELETED, removedGiftRows, OWN, DEFINITION, KEPT, CONNECTION_OF, cardGiftRows, connectionGiftRows, historyReach };
