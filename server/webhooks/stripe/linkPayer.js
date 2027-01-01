// server/webhooks/stripe/linkPayer.js · FIX-323. WHO PAID THROUGH A LINK STEWARD MADE.
//
// A payment on a link carries no email, no invoice and no customer: the payer's own words are on the Checkout Session, so
// Stripe is asked for it. Only a link Steward made is answered for (stewardLink.js). Anything else is null: left alone, and
// listed in Finance by the hourly check, as before. A question Stripe didn't answer is thrown, so the webhook answers 500
// and Stripe tells the payment again.
//
// STRIPE TELLS A PAYMENT TWICE, AND THE FIRST CAN COME TOO EARLY. payment_intent.succeeded can arrive while the checkout is
// still open, before Stripe has the payer's email on it. That is answered 500 (tellAgain), never "nobody". And the finished
// checkout (checkout.session.completed, about two seconds later) is a second door into the same path: asPayment() hands the
// webhook the payment it was for, with the checkout that names the payer. Whichever comes second finds the gift already here.
//
// WHOSE GIFT IT IS. The payer's email decides, as on a giving page: a link can be forwarded. One exception, and only when the
// name on the payment is the name of the person the link was made for: nobody here has that email, or it is that person's own
// address and somebody else shares it. Then it is that person's.
"use strict";
const OP = require("../../core/onlinePerson");
const UNREC = require("../../core/unrecordedCharges");
const { campaignNow } = require("../../shared/followMerges");
const { LIVE } = require("../../../shared/numbers/money");
const { isStewards } = require("./stewardLink");
const { saidNobody } = require("./reads");

const plain = s => String(s || "").trim().replace(/\s+/g, " ").toLowerCase();

// The live person the link was made for: by the id on a payment from a newer link, else by the address on the older link.
// Two people can share an address, so the name has to pick exactly one.
async function madeFor(query, orgId, pi, session, name) {
  const id = String(pi.metadata.link_donor_id || "").trim();
  if (id) return (await OP.planOwner(orgId, id)).live;
  const there = await query(`SELECT d.id, d.name, d.email FROM donors d WHERE d.org_id = ? AND ${LIVE("d")} AND LOWER(TRIM(d.email)) = ?`, [orgId, plain(session.metadata && session.metadata.donor_email)]);
  const named = there.filter(d => plain(d.name) === plain(name));
  return named.length === 1 ? named[0] : null;
}

const tooEarly = pi => Object.assign(new Error(`the checkout behind ${pi.id} isn't finished yet`), { tellAgain: true });

// A finished checkout on a link Steward made -> the payment it was for, as payment_intent.succeeded tells it (a kept "Same
// gift?" question is run again by that type). Null for every other message. Not being able to ask is thrown: told again.
async function asPayment({ query, stripe }, event) {
  const s = event.data.object;
  if (event.type !== "checkout.session.completed" || s.mode !== "payment" || s.payment_status !== "paid" || !s.payment_link || !s.payment_intent || !event.account) return null;
  const [org] = await query("SELECT id FROM orgs WHERE stripe_account_id = ?", [event.account]);
  if (!org) return null;
  let pi;
  try { pi = await stripe.paymentIntents.retrieve(String(s.payment_intent), {}, { stripeAccount: event.account }); }
  catch (e) { if (saidNobody(e)) return null; throw e; }
  return pi.status === "succeeded" && isStewards(s, pi.metadata, org.id) ? { ...event, type: "payment_intent.succeeded", checkout: s, data: { object: pi } } : null;
}

// -> { email, name, person, campaignId }, or null. `person`: only by the exception above.
async function payerOf({ query, stripe }, event) {
  const pi = { ...event.data.object, metadata: event.data.object.metadata || {} }, said = event.answered;
  const [org] = await query("SELECT id FROM orgs WHERE stripe_account_id = ?", [event.account]);
  if (!org || !pi.id) return null;
  const campaign = () => campaignNow(query, org.id, pi.metadata.campaign_id);
  // The answer to "Same gift?" runs this payment again: what Stripe said is on the question, and gone from it if they were erased since.
  if (said) return { email: said.email || undefined, name: said.name || "", person: said.forDonor ? (await OP.planOwner(org.id, said.forDonor)).live : null, campaignId: await campaign() };
  // A person said it isn't a gift, or removed the gift it became, while Stripe was still telling it. What they did stands.
  if (await UNREC.notAGift(query, org.id, pi.id) || await UNREC.removedByHand(query, org.id, pi.id)) return null;
  let session;
  try { [session] = event.checkout ? [event.checkout] : (await stripe.checkout.sessions.list({ payment_intent: pi.id, limit: 1 }, { stripeAccount: event.account })).data; }
  catch (e) { if (!saidNobody(e)) throw e; }
  // A payment that says it is this organization's came through a Steward link, so its checkout is only not there yet.
  if (!session && String(pi.metadata.org_id || "").trim() === org.id) throw tooEarly(pi);
  if (!isStewards(session, pi.metadata, org.id)) return null;
  if (session.status === "open") throw tooEarly(pi);
  const by = session.customer_details || {}, email = String(by.email || "").trim(), name = String(by.name || "").trim();
  if (!email) return null;
  let person = null;
  if (name) {
    const d = await madeFor(query, org.id, pi, session, name);
    if (d && plain(d.name) === plain(name) && (plain(d.email) === plain(email) || !(await OP.liveByEmail(org.id, email)))) person = d;
  }
  return { email, name, person, campaignId: await campaign() };
}

module.exports = { payerOf, asPayment };
