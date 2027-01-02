// server/connections/stripeSameGift.js · CONNECT-5 item 3. A DONATION THROUGH STEWARD'S OWN PAGES THAT IS ALREADY HERE.
//
// The donation webhook (server/webhooks/stripe/) wrote a gift for every payment, so a gift somebody had already typed,
// or that came in from PayPal or a file, was counted twice. Before it writes one it now asks the one rule every other
// door asks (server/connections/sameGift.js). A match becomes a "Same gift?" question and no gift, and Stripe still
// gets its 200.
//
//   ask      payment_intent.succeeded, before a person or a gift is written. True: it is a question now (or already was,
//            so a redelivery adds nothing). A ticket, a membership or an auction win is never asked about: the payment
//            is what gives the person their seat, so it can't wait for an answer.
//   hold     a refund or a dispute on a payment whose question is still open. It is kept on the question, in order, and
//            runs when the question is answered.
//   attach   "Same gift": the payment goes onto the gift that is here. What the person typed stays; a blank is filled.
//   same/two the two answers (server/connections/sameGiftAnswers.js, door 'stripe'). Both run the webhook's own handler
//            on the kept event, dated the day the money came, so a tribute, a form's answers, the fee and the receipt
//            arrive as they would have.
"use strict";
const { findSameGifts, sameGiftSentence } = require("./sameGift");
const { newId } = require("../shared/newId");

const SYS = { id: "system:stripe-webhook", name: "Stripe (online)" };
const keyOf = pi => `stripe:${pi}`;
const parse = v => (typeof v === "string" ? JSON.parse(v) : v) || {};
// Only what the handler reads: no card, no address.
const keep = pi => ({ id: pi.id, object: "payment_intent", receipt_email: pi.receipt_email || null, amount_received: pi.amount_received, metadata: pi.metadata || {},
  invoice: pi.invoice || null, customer: pi.customer || null, latest_charge: pi.latest_charge || (pi.charges && pi.charges.data && pi.charges.data[0] && pi.charges.data[0].id) || null });

// FIX-157: the organization's day the payment went through, by Stripe's own time for it. Told again days later (31 December's
// on 2 January), it keeps its day and its tax year. With no time on the message, or one that isn't here yet, it is today.
const paidOn = (event, tz) => ctx.orgToday(tz, new Date(Math.min(Date.now(), Number(event.created) > 0 ? event.created * 1000 : Infinity)));

let ctx = null, handlers = null;
// server/webhooks/stripe/index.js hands over its event handlers once they are mounted.
function mount(c, h) { ctx = c; handlers = h; }

async function ask(event, { orgId, donorId = null, email, donorName }) {
  const pi = event.data.object, md = pi.metadata || {};
  if (event.answered || !pi.id || md.event_level_id || md.membership_level_id || md.auction_item_id) return false;
  const { query, run, orgTz } = ctx;
  try {
    const [had] = await query(`SELECT (SELECT status FROM gift_duplicate_questions WHERE org_id=? AND external_key=?) AS asked,
                                      EXISTS (SELECT 1 FROM gifts WHERE org_id=? AND stripe_payment_id=?) AS gift`,
      [orgId, keyOf(pi.id), orgId, pi.id]);
    if (had.asked) return true;
    if (had.gift || await ctx.paysForMembership(query, orgId, pi.customer)) return false;
    const day = paidOn(event, await orgTz(orgId));   // ORG_TZ_SEAM_OK: the gift's own date, as the handler has it
    const row = { donorId, donorEmail: email, donorName, amountCents: pi.amount_received, occurredAt: day };
    const gift = (await findSameGifts(query, orgId, [row], { arrived: "notStripe" })).get(0);
    if (!gift) return false;
    const [org] = await query("SELECT receipts_enabled FROM orgs WHERE id=?", [orgId]);
    const sentence = sameGiftSentence(row.amountCents, gift, day) + (org && org.receipts_enabled ? " The donor's receipt goes out when you answer." : "");
    await run(`INSERT INTO gift_duplicate_questions (id, org_id, source_id, door, external_key, donor_id, amount_cents, occurred_at, existing_gift_id, existing_source_id,
                                                     sentence, candidate, created_by, created_by_name)
               VALUES (?,?,NULL,'stripe',?,?,?,?,?,?,?,?::jsonb,?,?) ON CONFLICT (org_id, external_key) DO NOTHING`,
      [newId("gdq"), orgId, keyOf(pi.id), gift.donor_id, row.amountCents, day, gift.id, gift.src_id || null, sentence,
        JSON.stringify({ donorName: donorName || null, donorEmail: email || null, forDonor: donorId, event: { type: event.type, account: event.account, data: { object: keep(pi) } } }), SYS.id, SYS.name]);
    console.log(`[stripe] ${pi.id} looks like gift ${gift.id}: asked, no gift written`);
    return true;
  } catch (e) {
    // A question that can't be asked never costs the donation: the gift is written as it always was.
    console.error(`[stripe] same-gift check on ${pi.id}:`, e.message);
    return false;
  }
}

const HELD = /^charge\.(refunded|dispute\.)/;
async function hold(event) {
  const o = (event.data && event.data.object) || {};
  if (!HELD.test(event.type) || !o.payment_intent || !event.account) return false;
  const [q] = await ctx.query(`SELECT q.id, q.org_id FROM gift_duplicate_questions q JOIN orgs o ON o.id = q.org_id
                                WHERE o.stripe_account_id=? AND q.external_key=? AND q.door='stripe' AND q.status='open'`, [event.account, keyOf(o.payment_intent)]);
  if (!q) return false;
  // Under the answer's own lock: either this is on the question before it is answered, or the gift is here to take it.
  return ctx.withAdvisoryLock(`same-gift:${q.org_id}:${q.id}`, async () => {
    const [row] = await ctx.query("SELECT candidate, sentence FROM gift_duplicate_questions WHERE id=? AND org_id=? AND status='open'", [q.id, q.org_id]);
    if (!row) return false;
    const c = parse(row.candidate), later = c.later || [];
    if (later.some(x => x.id === event.id)) return true;
    const { evidence, billing_details, payment_method_details, shipping, ...object } = o;   // eslint-disable-line no-unused-vars
    const note = event.type === "charge.refunded" ? (o.amount_refunded >= o.amount ? " It has since been given back in full." : " Part of it has since been given back.")
      : event.type === "charge.dispute.created" ? " The donor's bank has since disputed it, and Stripe has a deadline to respond." : "";
    await ctx.run("UPDATE gift_duplicate_questions SET candidate=?::jsonb, sentence=? WHERE id=? AND org_id=?",
      [JSON.stringify({ ...c, later: [...later, { id: event.id, type: event.type, account: event.account, data: { object } }] }),
        note && !row.sentence.includes(note) ? row.sentence + note : row.sentence, q.id, q.org_id]);
    return true;
  });
}

// What recordGift hands back, for a gift that was already here. One gift is one payment: one that has a payment is refused.
async function attach({ orgId, giftId, paymentId, campaignId, givingPageId, peerFundraiserId, subscriptionId, fee, feeSource }) {
  const [gift] = await ctx.query(
    `UPDATE gifts SET stripe_payment_id=?, campaign_id=COALESCE(campaign_id, ?), giving_page_id=COALESCE(giving_page_id, ?), peer_fundraiser_id=COALESCE(peer_fundraiser_id, ?),
                      recurring_subscription_id=COALESCE(recurring_subscription_id, ?),
                      processor_fee_amount=CASE WHEN processor_fee_source IS NULL AND ?::text IS NOT NULL THEN ? ELSE processor_fee_amount END,
                      processor_fee_source=COALESCE(processor_fee_source, ?)
      WHERE id=? AND org_id=? AND stripe_payment_id IS NULL AND refund_of IS NULL AND NOT EXISTS (SELECT 1 FROM gifts x WHERE x.org_id=? AND x.stripe_payment_id=?) RETURNING *`,
    [paymentId, await require("../core/keptFund").keptCampaign(ctx.query, orgId, campaignId || null), givingPageId || null, peerFundraiserId || null, subscriptionId || null, feeSource, fee, feeSource, giftId, orgId, orgId, paymentId]);
  return gift ? { gift } : { duplicate: true };
}

const gone = { status: 409, body: { error: "cannot_be_the_same", message: "That gift was deleted, or it is already matched to another payment. Choose Two gifts to bring this one in." } };
const quiet = { json: () => true };
const allBack = later => later.some(e => e.type === "charge.refunded" && e.data.object.amount_refunded >= e.data.object.amount);

async function answer({ orgId, q, row }, same) {
  const later = row.later || [], pi = row.event.data.object.id;
  const held = () => ctx.query("SELECT id, donor_id FROM gifts WHERE org_id=? AND stripe_payment_id=?", [orgId, pi]);
  const before = (await held())[0];
  if (same && before && before.id !== q.existing_gift_id) return gone;
  if (!before) {
    if (!same && allBack(later)) return { giftId: null };   // all of it went back while it waited: there is no second gift
    const [typed] = same ? await ctx.query("SELECT g.donor_id FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id AND d.deleted_at IS NULL AND d.erased_at IS NULL WHERE g.id=? AND g.org_id=?", [q.existing_gift_id, orgId])   /* FIX-93: a live person's gift */ : [null];
    if (same && !typed) return gone;
    await handlers.giftEvents({ ...row.event, answered: { date: q.occurred_at, receipt: !allBack(later), email: row.donorEmail, name: row.donorName, forDonor: row.forDonor, ...(same ? { giftId: q.existing_gift_id, donorId: typed.donor_id } : q.erased ? { erasedId: q.donor_id } : {}) } }, quiet);
  }
  const [g] = await held();
  if (!g) { if (same) return gone; throw new Error(`the payment ${pi} did not become a gift`); }
  for (const e of later) { await handlers.refundEvents(e, quiet); await handlers.disputeEvents(e, quiet); }
  return { giftId: g.id, duplicate: !same && !!before };
}
const same = (_, a) => answer(a, true);
const two = (_, a) => answer(a, false);

// Is this payment waiting for an answer? The hourly check that every Stripe charge has a gift asks (server/boot/helpers-6.js).
const waiting = async (query, orgId, paymentId) =>
  (await query("SELECT 1 AS x FROM gift_duplicate_questions WHERE org_id=? AND external_key=? AND door='stripe' AND status='open'", [orgId, keyOf(paymentId)])).length > 0;

// The donor's own page after they give (server/give/confirmation.js): this payment came, whatever the office answers.
// FIX-271: by the payment itself. By address, page and amount only when Stripe can't say which payment it was.
const arrived = async (query, { orgId, paymentId }) => (paymentId ? await query(
  "SELECT amount_cents FROM gift_duplicate_questions WHERE org_id = ? AND door = 'stripe' AND external_key = ?", [orgId, keyOf(paymentId)]) : [])[0] || null;
const arrivedLike = async (query, { orgId, email, givingPageId, since, amountCents }) => (await query(
  `SELECT amount_cents FROM gift_duplicate_questions WHERE org_id = ? AND door = 'stripe' AND LOWER(candidate->>'donorEmail') = LOWER(?)
      AND candidate->'event'->'data'->'object'->'metadata'->>'donor_email' IS NOT NULL
      AND NULLIF(candidate->'event'->'data'->'object'->'metadata'->>'giving_page_id', '') IS NOT DISTINCT FROM ? AND created_at >= ?::timestamptz - INTERVAL '1 minute' AND amount_cents = ?
    ORDER BY created_at LIMIT 1`, [orgId, email, givingPageId || null, since, amountCents]))[0] || null;

module.exports = { mount, paidOn, ask, hold, attach, same, two, waiting, arrived, arrivedLike };
