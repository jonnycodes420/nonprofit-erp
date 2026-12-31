// server/webhooks/stripe/linkPayer.js · FIX-323. WHO PAID THROUGH A LINK STEWARD MADE.
//
// A payment on a link carries no email, no invoice and no customer: the payer's own words are on the Checkout Session, so
// Stripe is asked for it. Only a link Steward made is answered for (stewardLink.js). Anything else is null: left alone, and
// listed in Finance by the hourly check, as before. A question Stripe didn't answer is thrown, so the webhook answers 500
// and Stripe tells the payment again.
//
// WHOSE GIFT IT IS. The payer's email decides, as on a giving page: a link can be forwarded. One exception: nobody here has
// that email, and the name on the payment is the name of the person the link was made for. Then it is that person's.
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

// -> { email, name, person, campaignId }, or null. `person`: only by the exception above.
async function payerOf({ query, stripe }, event) {
  const pi = { ...event.data.object, metadata: event.data.object.metadata || {} }, said = event.answered;
  const [org] = await query("SELECT id FROM orgs WHERE stripe_account_id = ?", [event.account]);
  if (!org || !pi.id) return null;
  const campaign = () => campaignNow(query, org.id, pi.metadata.campaign_id);
  // The answer to "Same gift?" runs this payment again: what Stripe said is on the question, and gone from it if they were erased since.
  if (said) return { email: said.email || undefined, name: said.name || "", person: said.forDonor ? (await OP.planOwner(org.id, said.forDonor)).live : null, campaignId: await campaign() };
  if (await UNREC.notAGift(query, org.id, pi.id)) return null;   // a person said so in Finance while Stripe was still telling it
  let session;
  try { [session] = (await stripe.checkout.sessions.list({ payment_intent: pi.id, limit: 1 }, { stripeAccount: event.account })).data; }
  catch (e) { if (saidNobody(e)) return null; throw e; }
  if (!isStewards(session, pi.metadata, org.id)) return null;
  const by = session.customer_details || {}, email = String(by.email || "").trim(), name = String(by.name || "").trim();
  if (!email) return null;
  let person = null;
  if (name && !(await OP.liveByEmail(org.id, email))) {
    const d = await madeFor(query, org.id, pi, session, name);
    if (d && plain(d.name) === plain(name)) person = d;
  }
  return { email, name, person, campaignId: await campaign() };
}

module.exports = { payerOf };
