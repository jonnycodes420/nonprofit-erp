// server/billing/oneCheckout.js · FIX-175, FIX-214. ONE ORGANIZATION, ONE CHECKOUT SHE CAN FINISH.
//
// Settings, a close link, an order and a quote each sell her a subscription, and two finished are two subscriptions. So
// every door that sells does the same three things, in this order:
//   turn(orgId, work)   one door at a time for an organization, across every server (an advisory lock, never her row)
//   clearWay(...)       every other page she could still finish is closed. A closed one costs her nothing: her link opens
//                       a fresh one when she presses again
//   …then Stripe is asked what runs, last, because a page finished a second ago is a subscription, and a card declined on
//                       an open page can leave one there that closing the page ends
// A close link written for a new organization names none, only the person it goes to. It is found by that address: its page
// is closed with the others of the organization that person signs in to, and pressing it takes `contactTurn` first.
// A page that only saves a card (mode `setup`) sells nothing and is never closed.
"use strict";
const ORG = require("../orgs/billingOrg");
const { WAIT_MS, turn, closed, closePages } = require("../orgs/oneTurn");

const allClosed = async (stripe, rows) => { for (const r of rows) if (!(await closed(stripe, r.session))) return false; return true; };
// An order replaced after she signed is `revoked`, and its Checkout can still be open. False when another of hers was
// finished and its subscription runs: Stripe can know before Steward is told.
async function closeOthers({ query, stripe }, orgId, linkId) {
  const rows = await query(`SELECT id, stripe_session_id AS session FROM close_links WHERE status = 'open' AND stripe_session_id IS NOT NULL AND id <> ?
                              AND (target_org_id = ? OR (target_org_id IS NULL AND (lower(btrim(contact_email)) = ANY(?) OR lower(btrim(contact_email)) IN (SELECT lower(btrim(s.contact_email)) FROM start_links s WHERE s.org_id = ? AND s.status IN ('open', 'signed')))))
                            UNION ALL SELECT id, stripe_session_id FROM start_links WHERE org_id = ? AND status IN ('signed', 'revoked') AND stripe_session_id IS NOT NULL AND id <> ?`,
  [linkId, orgId, await ORG.contactsOf(query, orgId), orgId, orgId, linkId]);
  return allClosed(stripe, rows);
}
// The same for somebody with no organization yet: every other link for a new one that was written to her.
async function closeForContact({ query, stripe }, email, linkId) {
  return allClosed(stripe, await query(`SELECT id, stripe_session_id AS session FROM close_links
     WHERE status = 'open' AND target_org_id IS NULL AND stripe_session_id IS NOT NULL AND id <> ? AND lower(btrim(contact_email)) = lower(btrim(?))`, [linkId, email]));
}
// One door at a time for a person who has no organization. Always taken before an organization's turn, never inside one.
const contactTurn = (email, work) => turn(`contact:${String(email || "").trim().toLowerCase()}`, work);
// The organization an order was written for, when its signer has no account yet (ORDER-4 makes it once she has paid).
async function orderedFor(query, email) {
  const [r] = await query(`SELECT org_id FROM start_links WHERE lower(btrim(contact_email)) = lower(btrim(?)) AND status IN ('open', 'signed') ORDER BY created_at DESC LIMIT 1`, [email]);
  return r ? r.org_id : null;
}
// THE SAME PERSON, ALREADY SIGNED UP THE OTHER WAY. Somebody can sign the order of an organization they don't sign in to
// (a board president) and hold a close link written for a new one: two organizations, so neither's own subscriptions say
// anything about the other. Whichever was finished first counts while Stripe says it still runs. One written after that
// day is a sale somebody meant to make. Asked last, after the open pages are closed, so one finished meanwhile is seen.
// { id, name } of the organization that has the plan, or null. Throws when Stripe can't say.
async function stillRuns({ query, stripe }, rows) {
  for (const r of rows) {
    const org = r.org_id && await ORG.orgById(query, r.org_id);
    const held = await ORG.runningFor(stripe, org ? { ...org, also: await linkedSubs(query, org.id) } : { stripe_subscription_id: r.sub }, org ? [org.stripe_customer_id, org.stripe_customer_id_test] : null);
    if (held.state === "unread") throw new Error("Stripe couldn't say whether the plan this person set up another way is running.");
    if (held.state === "running") return { id: r.org_id, name: (org && org.name) || r.org_name };
  }
  return null;
}
const boughtByOrder = async (d, closeLinkId) => stillRuns(d, await d.query(`SELECT DISTINCT s.org_id FROM start_links s JOIN close_links c ON c.id = ?
  WHERE s.completed_at >= c.created_at AND lower(btrim(s.contact_email)) = lower(btrim(c.contact_email))`, [closeLinkId]));
const boughtByLink = async (d, startLinkId) => stillRuns(d, await d.query(`SELECT COALESCE(c.target_org_id, c.org_id) AS org_id, c.org_name, c.stripe_subscription_id AS sub FROM close_links c JOIN start_links s ON s.id = ?
  WHERE c.status = 'completed' AND c.completed_at >= s.created_at AND lower(btrim(c.contact_email)) = lower(btrim(s.contact_email)) AND COALESCE(c.target_org_id, c.org_id) IS DISTINCT FROM s.org_id`, [startLinkId]));
// Both of them, for a door in its turn. Throws when Stripe can't be read: the door then sells nothing.
async function clearWay(d, orgId, customer, { linkId = "", own = null } = {}) {
  return (await closeOthers(d, orgId, linkId)) && (await closePages(d.stripe, customer, { own })).ok;
}
// Subscriptions a close link brought to an organization. One finished from a link for a new organization names nobody in
// Stripe and sits on a customer of its own, so the link's row is the only thing that says whose it is.
const linkedSubs = async (query, orgId) => (await query(`SELECT stripe_subscription_id AS sub FROM close_links WHERE COALESCE(target_org_id, org_id) = ? AND stripe_subscription_id IS NOT NULL`, [orgId])).map(r => r.sub);
// Whose each of these is, by the same rows. Map(subscription → org id)
const linkOwners = async (query, subs) => new Map(subs.length ? (await query(`SELECT stripe_subscription_id AS sub, COALESCE(target_org_id, org_id) AS org FROM close_links WHERE stripe_subscription_id = ANY(?) AND COALESCE(target_org_id, org_id) IS NOT NULL`, [subs])).map(r => [r.sub, r.org]) : []);
const everPaid = async (query, orgId) => (await query(`SELECT 1 AS x FROM platform_payments WHERE org_id = ? AND amount_paid_cents > 0 LIMIT 1`, [orgId])).length > 0;
module.exports = { WAIT_MS, turn, contactTurn, closed, closeOthers, closeForContact, orderedFor, boughtByOrder, boughtByLink, closePages, clearWay, linkedSubs, linkOwners, everPaid };
