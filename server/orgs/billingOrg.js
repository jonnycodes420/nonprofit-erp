// server/orgs/billingOrg.js · BILL-1. WHAT STEWARD'S OWN BILLING READS AND WRITES OF AN ORG (Core).
//
// Billing (a Money module) needs an org's plan, zone, card and subscription, its people's emails and the console's
// settings. It reads them here and never names Core's tables itself (PRODUCTS-1). Every function takes the caller's
// query/run, so a transaction's or a read-only script's session is the one used.
"use strict";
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

module.exports = { ended, OVER, UNREAD, subscriptionNow, orgsById, orgById, withSubscription, orgByContact, personName, markSignedBy, setting, saveSetting };
