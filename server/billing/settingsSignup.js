// server/billing/settingsSignup.js · FIX-214. SETTINGS' SIGNUP: ASK STRIPE FIRST, AND ONE PAGE FOR AN ORGANIZATION.
//
//   open(d, o)     POST /billing/create-checkout. In one turn for the organization: its Stripe customer, the pages still
//                  open, what Stripe runs for it, and only then a page.
//   owed(d, orgId) GET /billing/owed: what her plan still owes and Stripe's own page to pay it. Reads only.
//
// She is refused, and told why, whenever a subscription is there already: somebody who owes a payment pays that one, and
// one that runs without Steward holding it is put on file, which opens her account again. Nothing is sold and repaired
// afterwards, because undoing a second subscription is a refund.
"use strict";
const ORG = require("../orgs/billingOrg");
const ONE = require("../orgs/oneTurn");
const SECOND = require("./secondPlan");
const { cancelDayOf, iso, periodEndOf } = require("./stripeDates");
const { usd } = require("../../shared/numbers/orderFigures");

const HOUR = 3600;
const PAGE_LIVES = 2 * HOUR, STILL_GOOD = HOUR / 2;   // how long a page can be finished, and what must be left to hand it back
const LEAD = 49 * HOUR;                               // Stripe holds a first charge only when it is 48 hours off
const nowSec = () => Math.floor(Date.now() / 1000);

const SAID = {
  running: "Your Steward plan is already running, so nothing new was set up and nothing was charged.",
  reopened: " Everything is open again.",
  several: "More than one Steward plan is running for your organization, so nothing new was set up.",
  told: " Your Steward contact has been told.",
  ask: " Ask your Steward contact which one to keep.",
  finished: "Your organization just finished signing up, so nothing new was set up. Reload the page in a minute.",
  busy: "Somebody at your organization is signing up right now. Nothing was charged. Try again in a minute.",
  waiting: "Your Steward plan has a payment waiting, so nothing new was set up. Press Manage billing in Settings, or ask your Steward contact.",
};
// `day` already in words, in her own time zone.
const until = day => `Your plan stays open until ${day}, and you can start again after that. Nothing new was set up and nothing was charged.`;
const no = (status, error, message, extra = {}) => ({ status, body: { error, message, ...extra } });
const UNREAD = no(503, "stripe_unreachable", ORG.UNREAD);

// A first charge at least 49 hours off, in whole days, so it is never sooner than she was told. Over already: Stripe
// charges when she finishes the page, as it always has.
function firstCharge(trialEndsAt, now = nowSec()) {
  let at = trialEndsAt ? Math.floor(new Date(trialEndsAt).getTime() / 1000) : 0;
  if (!(at > now + 60)) return null;
  while (at < now + LEAD) at += 24 * HOUR;
  return at;
}

// ── What a subscription still owes ──────────────────────────────────────────
// Its unpaid invoices, the oldest first, each with Stripe's own page.
async function unpaid(stripe, sub) {
  const r = await stripe.invoices.list({ subscription: sub.id, status: "open", limit: 100 }, ORG.ASK);
  return r.data.filter(i => i.amount_remaining > 0).sort((a, b) => a.created - b.created)
    .map(i => ({ cents: i.amount_remaining, at: iso(i.created), url: i.hosted_invoice_url || null }));
}
const WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
const dayOf = (at, tz) => { try { return new Date(at).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: tz }); } catch { return new Date(at).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "America/New_York" }); } };
function owedWords(bills, byCheck, tz) {
  const [first] = bills;
  if (!first || !first.url) return { message: SAID.waiting, payUrl: null, owed: null, count: bills.length };
  const amount = usd(first.cents), more = bills.length - 1, out = { payUrl: first.url, owed: amount, count: bills.length };
  if (more) return { ...out, message: `Pay the ${amount} from ${dayOf(first.at, tz)} first. ${WORDS[more] || more} more payment${more === 1 ? " is" : "s are"} waiting after it.` };
  return { ...out, message: byCheck ? `You still have your plan. Your ${amount} invoice is past due. When it's paid, everything opens again. A second plan isn't needed.`
    : `You still have your plan. Pay the ${amount} that didn't go through, and everything opens again. A second plan isn't needed.` };
}

// ── What runs for her, as one answer ────────────────────────────────────────
//   none                      nothing: she can sign up
//   good | owes | stops       one: in good standing, with a payment missing, or running out on a day she chose
//   several                   more than one that can charge her
//   unread                    Stripe couldn't say
async function whatRuns(stripe, org, customer) {
  const all = await ORG.runsFor(stripe, org, customer);
  if (all.state === "unread") return { state: "unread" };
  const can = ORG.charging(all.subs);
  if (can.length > 1) return { state: "several", count: can.length };
  if (can.length) return { state: ["active", "trialing"].includes(can[0].status) ? "good" : "owes", sub: can[0], bills: ["active", "trialing"].includes(can[0].status) ? [] : await unpaid(stripe, can[0]) };
  const ends = all.subs.filter(ORG.stopping).sort((a, b) => new Date(cancelDayOf(b)) - new Date(cancelDayOf(a)))[0];
  if (ends) return { state: "stops", sub: ends, day: cancelDayOf(ends) || periodEndOf(ends) };
  // Its first payment never went in. It charges only if that invoice is paid, so with nothing open to pay it is nothing.
  for (const sub of all.subs) { const bills = await unpaid(stripe, sub); if (bills.length) return { state: "owes", sub, bills }; }
  return { state: "none" };
}

// ── The refusals ────────────────────────────────────────────────────────────
async function refusal(d, org, runs) {
  const { query, run, billingStripe, billingCustomerColumn, opsAlert, getOrgAccessState, formatChargeDate, planFromSubscription, audit } = d;
  if (runs.state === "unread") return UNREAD;
  if (runs.state === "several") {
    const told = await SECOND.tell({ query, opsAlert }, org.id, SECOND.running(runs.count));
    return no(409, "several_running", SAID.several + (told ? SAID.told : SAID.ask));
  }
  if (runs.state === "stops") return no(409, "runs_until", until(formatChargeDate(runs.day, org.timezone)));
  // Steward holds the one that runs from here, its plan and its card with it: when it's paid, that is what opens her account.
  const wasShut = ORG.ended(org) || getOrgAccessState(org) !== "full", hold = async () => {
    const full = await billingStripe.subscriptions.retrieve(runs.sub.id, { expand: ["default_payment_method", "customer.invoice_settings.default_payment_method"] }, ORG.ASK);
    const kept = await ORG.putOnFile(run, billingCustomerColumn(), org.id, org.stripe_subscription_id, full, planFromSubscription(full));
    if (kept && audit) audit(`Stripe's running subscription, ${full.id}, is on file for ${org.name}. No signup was opened.`);
    return kept;
  };
  if (runs.state === "owes") {
    if (org.stripe_subscription_id !== runs.sub.id && (wasShut || runs.sub.status !== "incomplete")) await hold();
    const { message, ...pay } = owedWords(runs.bills, runs.sub.collection_method === "send_invoice", org.timezone);
    return no(409, "payment_owed", message, pay);
  }
  const right = org.stripe_subscription_id === runs.sub.id && org.subscription_status === runs.sub.status;
  const opened = !right && (await hold()) && wasShut;
  return no(409, "already_running", SAID.running + (opened ? SAID.reopened : ""), opened ? { reopened: true } : {});
}

// ── The signup ──────────────────────────────────────────────────────────────
// Settings' own page for exactly what would be opened now: the plan, the fee, the discount and the first charge.
const sameTerms = (page, wanted) => { const m = page.metadata || {}; return !m.closeLinkId && !m.startLinkId && Object.keys({ ...m, ...wanted }).every(k => String(m[k] || "") === String(wanted[k] || "")); };

//   o: { orgId, params(org) → Checkout's params, notReady(org) → a refusal or null (PRICING-3), customer() → her Stripe customer, made when she has none }
async function open(d, o) {
  const { query, billingStripe: stripe, closeOthers } = d;
  const answer = await ONE.turn(o.orgId, async () => {
    let customer, org, runs;
    try {
      customer = await o.customer();
      if (!customer) return no(404, "org_not_found", "That organization doesn't exist.");
      org = { ...(await ORG.orgById(query, o.orgId)), also: await d.linkedSubs(query, o.orgId) };
      const params = await o.params(org);
      const pages = await ONE.closePages(stripe, customer, { keep: s => !!s.url && s.expires_at > nowSec() + STILL_GOOD && sameTerms(s, params.metadata) });
      if (!pages.ok || !(await closeOthers({ query, stripe }, o.orgId, ""))) return no(409, "just_finished", SAID.finished);
      runs = await whatRuns(stripe, org, customer);
      if (runs.state !== "none") {
        // The page she could have gone back to can't be finished either: it would be the second one.
        if (pages.kept && runs.state !== "unread" && !(await ONE.closed(stripe, pages.kept.id))) return no(409, "just_finished", SAID.finished);
        return await refusal(d, org, runs);
      }
      const blocked = o.notReady && o.notReady(org);
      if (blocked) return blocked;
      if (pages.kept) return { status: 200, body: { url: pages.kept.url } };
      const page = await stripe.checkout.sessions.create({ ...params, customer, expires_at: nowSec() + PAGE_LIVES }, { timeout: 20000, maxNetworkRetries: 1 });
      return { status: 200, body: { url: page.url } };
    } catch (e) {
      // What Stripe says is wrong with the plan's price is the route's to say; anything else is Stripe not answering.
      if (!e || !/^Stripe/.test(e.type || "")) { if (/^Stripe couldn't be asked/.test((e && e.message) || "")) return UNREAD; throw e; }
      if (e.type === "StripeInvalidRequestError") throw e;
      console.error(`[billing] ${o.orgId}: no signup was opened:`, e.message);
      return UNREAD;
    }
  });
  return answer.busy ? no(409, "signup_busy", SAID.busy) : answer;
}

async function owed(d, orgId) {
  const { query, billingStripe: stripe, billingCustomerColumn } = d;
  if (!stripe) return UNREAD;
  const org = await ORG.orgById(query, orgId);
  if (!org) return no(404, "org_not_found", "That organization doesn't exist.");
  try {
    const runs = await whatRuns(stripe, org, org[billingCustomerColumn()]);
    if (runs.state === "unread") return UNREAD;
    if (runs.state !== "owes") return { status: 200, body: { state: runs.state, payUrl: null, owed: null, count: 0, message: null } };
    return { status: 200, body: { state: "owes", ...owedWords(runs.bills, runs.sub.collection_method === "send_invoice", org.timezone) } };
  } catch (e) { console.error(`[billing] what ${orgId} owes couldn't be read:`, e && e.message); return UNREAD; }
}

module.exports = { open, owed, firstCharge, owedWords, whatRuns, SAID, until };
