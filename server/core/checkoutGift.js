// server/core/checkoutGift.js · FIX-271. WHICH GIFT DID THIS CHECKOUT PAY FOR.
//
// Both thank-you pages (server/give/confirmation.js, server/memberships/embed.js) looked for the oldest record from the same
// address, so $20 then $50 a moment later thanked the donor for $20 twice. They start from their own checkout's payment instead.
//
//   sessionOf(stripe, sessionId, account)  the session, from the organization's own account; null when Stripe can't be asked
//                                          or doesn't know it. The page asks up to 27 times: once the payment is known,
//                                          Stripe isn't asked again.
//   paymentOf(session)                     the payment's id. A one-time checkout names it; a repeating one has none of its own
//                                          and its first invoice does (docs.stripe.com/api/invoice-payment/object).
//   giftOfSession(query, orgId, session)   the id of the gift that payment became; when Stripe names no payment, of the first
//                                          gift of the plan the checkout started. Null while the gift isn't here yet.
//   onlyGiftThatFits(query, orgId, start)  for when Stripe can't be asked: the one gift since a one-time started gift, from its
//                                          address, at the amount and on the page the donor chose. Never a gift the address got by
//                                          paying for something else: a membership, a ticket, an auction item or a month of a plan.
//                                          Two that fit are none: a wrong gift is worse than a short wait.
"use strict";
const { planOf } = require("./onlinePerson");
const ASK = { expand: ["payment_intent", "invoice.payments"] };
const TEN_SECONDS = 10000, KEEP = 500;
const seen = new Map();   // `${account} ${session id}` -> session
const idOf = x => (x && typeof x === "object" ? x.id : x) || null;

function paymentOf(session) {
  if (!session) return null;
  if (session.payment_intent) return idOf(session.payment_intent);
  // A card declined first can leave a canceled payment beside the one that went through.
  const tries = (((session.invoice || {}).payments || {}).data || []).filter(p => p.status !== "canceled" && p.payment && p.payment.payment_intent);
  const p = tries.find(x => x.status === "paid") || tries.find(x => x.is_default) || tries[0];
  return p ? idOf(p.payment.payment_intent) : null;
}

async function sessionOf(stripe, sessionId, account) {
  const sid = String(sessionId || "");
  if (!stripe || !account || !/^cs_/.test(sid)) return null;
  const key = `${account} ${sid}`;
  if (seen.has(key)) return seen.get(key);
  let session;
  try { session = await stripe.checkout.sessions.retrieve(sid, ASK, { stripeAccount: account, timeout: TEN_SECONDS }); } catch { return null; }
  if (!session || session.id !== sid) return null;   // an answer that isn't this checkout is no answer
  if (paymentOf(session)) {
    if (seen.size >= KEEP) seen.delete(seen.keys().next().value);
    seen.set(key, session);
  }
  return session;
}

async function giftOfSession(query, orgId, session) {
  const paymentId = paymentOf(session), planId = idOf(session && session.subscription);
  if (paymentId) return idOf((await query("SELECT id FROM gifts WHERE org_id = ? AND stripe_payment_id = ? AND refund_of IS NULL LIMIT 1", [orgId, paymentId]))[0]);
  const plan = planId ? await planOf(orgId, planId) : null;
  return plan ? idOf((await query("SELECT id FROM gifts WHERE org_id = ? AND recurring_subscription_id = ? AND refund_of IS NULL ORDER BY created_at, id LIMIT 1", [orgId, plan.id]))[0]) : null;
}

// What server/webhooks/stripe/gifts.js writes on an online payment that is a gift and nothing else; a ticket's, a membership's
// and an auction item's say what they paid for. Reworded in one place only, a page waits instead of guessing (parity4-started §7).
const PLAIN_GIFT = "Online payment via Stripe";
async function onlyGiftThatFits(query, orgId, st) {
  const could = await query(
    `SELECT g.id FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND LOWER(d.email) = LOWER(?) AND g.amount = ? AND g.stripe_payment_id IS NOT NULL AND g.refund_of IS NULL
        AND g.recurring_subscription_id IS NULL AND g.notes = ? AND g.giving_page_id IS NOT DISTINCT FROM ?
        AND g.created_at >= ?::timestamptz - INTERVAL '1 minute' LIMIT 2`, [orgId, st.email, st.amount, PLAIN_GIFT, st.giving_page_id || null, st.started_at]);
  return could.length === 1 ? could[0].id : null;
}
module.exports = { sessionOf, paymentOf, giftOfSession, onlyGiftThatFits };
