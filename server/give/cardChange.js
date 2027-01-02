// server/give/cardChange.js · FIX-235. WHAT IS TRUE OF A GIFT WHOSE DONOR HAS JUST CHANGED THE CARD.
//
// Stripe sends the donor back with the number of the visit (`s`, both success_urls in recurring.js), often before its own message
// reaches Steward. So this reads the visit on that organization's Stripe account, finds the gift it names, and says how the gift
// stands now, in one word:
//
//   running · late, with what is still owed · paused · stopped · saving
//
// "saving" is every "can't tell": a change still waiting, a gift about to end by itself, a Stripe that doesn't answer, a visit that
// isn't this organization's, a made-up one, none. They all get the same answer, so it tells nobody anything. Nothing about the person
// or the card is ever in it. It never says a late payment went through, because the donor may be here before it has.
//
// It is a GET and writes nothing, here or in Stripe. The words are the page's own (client/src/pages/CardChanged.jsx).
//
//   GET /give/:orgSlug/card-change?s=<checkout session id>
"use strict";

const { query } = require("../../db");
const { stripeAt } = require("../core/orgRow");
const { formatCentsPlain } = require("../money/cents");
const PLANS = require("./planChanges");

const ALL_MS = 8000;   // the donor is looking at the page: all of it together, whatever Stripe does
const CANT_TELL = { is: "saving" };
const SAVED = "card_updated=true&s={CHECKOUT_SESSION_ID}";   // how Stripe sends a donor back: it writes the visit's number in

// How a gift stands, from Steward's row and Stripe's plan together. The same reading newCard() charges by.
async function standing(stripe, row, acct) {
  if (row.status === "canceled") return { is: "stopped" };
  const s = await PLANS.read(row.stripe_subscription_id, acct, stripe);
  if (PLANS.ENDED.includes(s.status)) return { is: "stopped" };
  if (PLANS.asking(row)) return CANT_TELL;
  if (row.status === "paused" || PLANS.pausedThere(s)) return { is: "paused" };
  if (![...PLANS.RUNNING, ...PLANS.LATE].includes(row.status) || PLANS.endsSoon(s)) return CANT_TELL;
  if (s.latest_invoice) {
    const inv = await stripe.invoices.retrieve(s.latest_invoice, {}, { stripeAccount: acct, timeout: ALL_MS, maxNetworkRetries: 0 });
    // Open and never tried is this month's, a minute old. Nothing has failed.
    if (inv.status === "open" && inv.attempted !== false) return { is: "late", late: formatCentsPlain(inv.amount_remaining ?? inv.amount_due) };
  }
  return ["active", "trialing"].includes(s.status) ? { is: "running" } : CANT_TELL;
}

async function visited(stripe, orgSlug, sessionId) {
  const id = String(sessionId || "");
  if (!stripe || !/^cs_[A-Za-z0-9_]{1,200}$/.test(id)) return CANT_TELL;
  const org = await stripeAt(query, String(orgSlug || ""));
  if (!org || !org.stripe_account_id) return CANT_TELL;
  const visit = await stripe.checkout.sessions.retrieve(id, { expand: ["setup_intent"] }, { stripeAccount: org.stripe_account_id, timeout: ALL_MS, maxNetworkRetries: 0 });
  const about = (visit.setup_intent && visit.setup_intent.metadata) || {};
  if (visit.mode !== "setup" || visit.status !== "complete" || about.org_id !== org.id || !about.subscription_id) return CANT_TELL;
  const [row] = await query("SELECT * FROM recurring_subscriptions WHERE stripe_subscription_id = ? AND org_id = ?", [about.subscription_id, org.id]);
  return row ? standing(stripe, row, org.stripe_account_id) : CANT_TELL;
}

// The answer, always, and in ALL_MS. An answer from Stripe that starts and never finishes is given up on here.
async function cardChangeOf(stripe, orgSlug, sessionId) {
  let timer;
  const late = new Promise(z => { timer = setTimeout(() => z(CANT_TELL), ALL_MS); });
  const told = visited(stripe, orgSlug, sessionId).catch(e => { if (!e || e.code !== "resource_missing") console.error("[card-change] can't tell:", (e && (e.type || e.message)) || e); return CANT_TELL; });
  return Promise.race([told, late]).finally(() => clearTimeout(timer));
}

// Has this gift ended in Stripe, whatever Steward's row says? Asked before a card page is opened. No answer is no.
const endedThere = async (stripe, row, acct) => {
  let timer;
  const late = new Promise(z => { timer = setTimeout(() => z(false), ALL_MS); });
  return Promise.race([PLANS.read(row.stripe_subscription_id, acct, stripe).then(s => PLANS.ENDED.includes(s.status), () => false), late]).finally(() => clearTimeout(timer));
};

function mount(app, { wrap, donateLimiter, stripe = null }) {
  app.get("/give/:orgSlug/card-change", donateLimiter, wrap(async (req, res) => {
    res.set("Cache-Control", "no-store");
    res.json(await cardChangeOf(stripe, req.params.orgSlug, req.query.s));
  }));
}

module.exports = { mount, cardChangeOf, endedThere, SAVED };
