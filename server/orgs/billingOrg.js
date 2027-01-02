// server/orgs/billingOrg.js · BILL-1. WHAT STEWARD'S OWN BILLING READS AND WRITES OF AN ORG (Core).
//
// Billing (a Money module) needs an org's plan, zone, card and subscription, its people's emails and the console's
// settings. It reads them here and never names Core's tables itself (PRODUCTS-1). Every function takes the caller's
// query/run, so a transaction's or a read-only script's session is the one used.
"use strict";
const D = require("../billing/stripeDates");
const ENDED = ["canceled", "cancelled"];
const ended = o => !!o && ENDED.includes(o.subscription_status || "");

// FIX-175 · IS THE SUBSCRIPTION ON FILE RUNNING? Stripe's answer, asked now. Steward's own two columns can both be wrong,
// so whatever decides if she is charged, or can be sold to again, asks here and not `subscribed`.
//   none      no subscription on file          ended     Stripe ended it, or has never heard of it
//   running   anything Stripe could still charge (past due and unpaid included)
//   unread    Stripe couldn't be asked: the caller says UNREAD and changes nothing
const OVER = ["canceled", "incomplete_expired"];
const UNREAD = "Stripe couldn't be read, so nothing was changed. Try again in a minute.";
async function subscriptionNow(stripe, org) {
  const id = org && org.stripe_subscription_id;
  if (!id) return { state: "none", sub: null };
  if (!stripe) return { state: "unread", sub: null };
  try {
    const sub = await stripe.subscriptions.retrieve(id, {}, { timeout: 10000, maxNetworkRetries: 1 });
    if (!sub || !sub.status) return { state: "unread", sub: null };
    return { state: OVER.includes(sub.status) ? "ended" : "running", sub };
  } catch (e) {
    // A test key can't see a live subscription. Stripe says so in words, and that is not an ended one.
    if (e && e.code === "resource_missing" && !/exists in live mode/i.test(e.message || "")) return { state: "ended", sub: null };
    console.error(`[billing] subscription ${id} couldn't be read:`, e && e.message);
    return { state: "unread", sub: null };
  }
}


// FIX-214 · EVERY SUBSCRIPTION OF HERS THAT ISN'T OVER, whichever Stripe customer it is on: on hers, naming her in its
// metadata, the one on file, or one of `org.also` (oneCheckout's linkedSubs). Two staff who signed up at the same moment used to get a customer each, and a question
// about one customer never saw the other. All of Steward's are read (a list, never Stripe's search, which is a minute
// behind), so a subscription made a second ago is in the answer.
//   { state: "read", subs }     { state: "unread", subs: [] }
const ASK = { timeout: 10000, maxNetworkRetries: 1 };
const PAGES = 50;
async function runsFor(stripe, org, customer) {
  const unread = { state: "unread", subs: [] }, id = (org && org.id) || null, on = (org && org.stripe_subscription_id) || null;
  if (!stripe) return unread;
  const customers = [].concat(customer).filter(Boolean), also = (org && org.also) || [];
  const hers = s => s.id === on || also.includes(s.id) || customers.includes(D.idOf(s.customer)) || (!!id && (s.metadata || {}).orgId === id);
  const subs = [];
  try {
    for (let page = 0, after = null; ; page++) {
      if (page === PAGES) throw new Error(`more than ${PAGES * 100} subscriptions`);
      const r = await stripe.subscriptions.list({ limit: 100, ...(after ? { starting_after: after } : {}) }, ASK);
      subs.push(...r.data.filter(s => !OVER.includes(s.status) && hers(s)));
      if (!r.has_more || !r.data.length) break;
      after = r.data[r.data.length - 1].id;
    }
  } catch (e) { console.error(`[billing] the subscriptions of ${id || customer} couldn't be read:`, e && e.message); return unread; }
  if (on && !subs.some(s => s.id === on)) {   // a test key can't see a live one: that is not an ended one
    const held = await subscriptionNow(stripe, org);
    if (held.state === "unread") return unread;
    if (held.state === "running") subs.push(held.sub);
  }
  return { state: "read", subs };
}
// Set to stop, with nothing left to charge before it does.
function stopping(sub) {
  if (!["active", "trialing"].includes(sub.status)) return false;
  const last = D.cancelDayOf(sub), next = sub.status === "trialing" ? D.iso(sub.trial_end) : D.periodEndOf(sub);
  return !!last && (!!sub.cancel_at_period_end || !next || new Date(last) <= new Date(next));
}
// The ones that can still charge her on their own. An `incomplete` one hasn't started: its first payment never went in.
const charging = subs => subs.filter(s => s.status !== "incomplete" && !stopping(s));

// CAN SHE BE SOLD A SUBSCRIPTION? The one on file, then every other one of hers: she can have ended the one Steward
// holds while another goes on charging. `other` is that one, which Steward isn't holding (`count` of them).
async function runningFor(stripe, org, customer) {
  const held = await subscriptionNow(stripe, org);
  if (held.state === "running" || held.state === "unread" || !stripe || !org) return held;
  const all = await runsFor(stripe, org, customer);
  if (all.state === "unread") return { state: "unread", sub: null };
  return all.subs.length ? { state: "running", sub: charging(all.subs)[0] || all.subs[0], other: true, count: all.subs.length } : held;
}
// Stripe's running subscription, put on her row with everything the row says about one: the plan, the customer it is on,
// the card, the days, and what a failed payment left there. Only while `was` is still the one on file. Fixed SQL, and one
// statement, so nothing is held while Stripe is asked.
async function putOnFile(run, customerColumn, orgId, was, sub, plan) {
  const owes = standing(sub) === "past_due", card = D.cardOf(sub) || {}, monthly = require("./orgKind").monthlyCentsFromSubscription(sub), cents = Number.isInteger(monthly) ? monthly : null;
  const r = await run(`UPDATE orgs SET stripe_subscription_id = ?, subscription_status = ?, plan = COALESCE(?, plan), ${customerColumn} = COALESCE(?, ${customerColumn}),
      billing_cancel_at = ?, current_period_end = COALESCE(?, current_period_end), trial_ends_at = COALESCE(?, trial_ends_at),
      billing_card_brand = COALESCE(?, billing_card_brand), billing_card_last4 = COALESCE(?, billing_card_last4),
      billing_mrr_cents = COALESCE(?, billing_mrr_cents), billing_mrr_at = CASE WHEN ?::int IS NULL THEN billing_mrr_at ELSE NOW() END,
      grace_until = CASE WHEN ? THEN COALESCE(grace_until, NOW() + INTERVAL '7 days') END,
      billing_failed_cents = CASE WHEN ? THEN billing_failed_cents END, billing_failed_at = CASE WHEN ? THEN billing_failed_at END,
      billing_next_attempt_at = CASE WHEN ? THEN billing_next_attempt_at END
    WHERE id = ? AND stripe_subscription_id IS NOT DISTINCT FROM ?`,
  [sub.id, standing(sub), plan || null, D.idOf(sub.customer), D.cancelDayOf(sub), D.periodEndOf(sub), D.iso(sub.trial_end), card.brand || null, card.last4 || null, cents, cents,
    owes, owes, owes, owes, orgId, was || null]);
  return !!r.changes;
}
// Whose is a subscription Steward isn't holding? The organization its metadata names, else the one on its customer.
//   subs: [{ id, orgId, customer }]   →   Map(id → org row)
async function ownersOf(query, subs) {
  const ids = subs.map(s => s.orgId).filter(Boolean), customers = subs.map(s => s.customer).filter(Boolean);
  if (!ids.length && !customers.length) return new Map();
  const rows = await query(`SELECT * FROM orgs WHERE id = ANY(?) OR stripe_customer_id = ANY(?) OR stripe_customer_id_test = ANY(?) ORDER BY id`, [ids, customers, customers]);
  return new Map(subs.map(s => [s.id, rows.find(o => o.id === s.orgId) || rows.find(o => s.customer && [o.stripe_customer_id, o.stripe_customer_id_test].includes(s.customer))]).filter(([, o]) => o));
}
// What a door on /admin says when the one that runs isn't the one Steward holds.
const notHeld = name => `Stripe has a running subscription for ${name} that Steward isn't holding, so nothing was made. Pick its plan again in Organizations, and Steward will hold that one.`;
// How a running subscription stands, in the words Steward keeps.
const standing = sub => (["active", "trialing"].includes(sub.status) ? sub.status : "past_due");
// Her row, held until the transaction ends, so two people can't both find that she has no open link.
const hold = async (tx, id) => { await tx(`SELECT id FROM orgs WHERE id = ? FOR UPDATE`, [id]); };

async function orgsById(query, ids) {
  const want = [...new Set((ids || []).filter(Boolean))];
  if (!want.length) return new Map();
  return new Map((await query(`SELECT * FROM orgs WHERE id = ANY(?)`, [want])).map(o => [o.id, o]));
}
const orgById = async (query, id) => (id ? (await orgsById(query, [id])).get(id) || null : null);
// Every org that holds a Stripe subscription id, ended or not.
const withSubscription = query => query(`SELECT id, stripe_subscription_id, subscription_status FROM orgs WHERE stripe_subscription_id IS NOT NULL ORDER BY id`, []);
// The org somebody already signs in to, by email.
async function orgByContact(query, email) {
  const [o] = await query(`SELECT o.* FROM users u JOIN orgs o ON o.id = u.org_id WHERE lower(u.email) = lower(btrim(?)) AND u.deactivated_at IS NULL LIMIT 1`, [String(email || "")]);
  return o || null;
}
// The addresses the people of an org sign in with, and whether an address belongs to somebody who was removed.
const contactsOf = async (query, orgId) => (await query(`SELECT lower(btrim(email)) AS email FROM users WHERE org_id = ?`, [orgId])).map(u => u.email);
async function removedContact(query, email) {
  const [o] = await query(`SELECT o.id, o.name FROM users u JOIN orgs o ON o.id = u.org_id WHERE lower(u.email) = lower(btrim(?)) AND u.deactivated_at IS NOT NULL LIMIT 1`, [String(email || "")]);
  return o || null;
}
async function personName(query, userId) {
  const [u] = await query(`SELECT name, email FROM users WHERE id = ?`, [userId]);
  return (u && (u.name || u.email)) || "Steward";
}
// A close link was signed for this org: which link, when, and Stripe's customer (the column is the key's mode's own).
const markSignedBy = (run, customerColumn, orgId, closeLinkId, customer) =>
  run(`UPDATE orgs SET signed_at = COALESCE(signed_at, NOW()), close_link_id = ?, ${customerColumn} = COALESCE(?, ${customerColumn}) WHERE id = ?`, [closeLinkId, customer, orgId]);

async function setting(query, key) {
  const [r] = await query(`SELECT value FROM admin_settings WHERE key = ?`, [key]);
  return r ? r.value : null;
}
const saveSetting = (run, key, value, who) =>
  run(`INSERT INTO admin_settings (key, value, updated_at, updated_by) VALUES (?, ?::jsonb, NOW(), ?)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW(), updated_by = EXCLUDED.updated_by`, [key, JSON.stringify(value), who]);

module.exports = { ended, OVER, UNREAD, ASK, subscriptionNow, runsFor, stopping, charging, runningFor, putOnFile, ownersOf, notHeld, standing, hold, orgsById, orgById, withSubscription, orgByContact, contactsOf, removedContact, personName, markSignedBy, setting, saveSetting };
