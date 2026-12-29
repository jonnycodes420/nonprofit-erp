// server/give/confirmation.js · HONEST-9 item 1. THE CONFIRMATION SAYS WHAT WAS GIVEN.
//
// Fleet (staging, Dec 6, the first gift through Stripe Checkout end to end): "The confirmation page shows no amount and
// no reference number." Stripe sends the donor back with the Checkout session id (`s`, routes/give.js success_url). The
// started gift (`gift_starts`, PARITY-4) carries that id, and the gift is the one this checkout's own payment became
// (FIX-271: it was the first one from the same email, so $20 then $50 said "$20.00" twice). The donor reads the amount, the
// org's name and a reference they can quote: the receipt number once the receipt is issued, else the gift's own reference.
//
// HONEST-12 item 2: and whether STRIPE will email its own receipt (`stripeReceipt`), asked of Stripe about this
// session (server/give/stripeReceipt.js); the thank-you names Stripe's receipt only when this says so.
//
// It is a GET and writes nothing. Before the webhook lands it answers `landed: false` with the amount the donor chose,
// and the page asks again for a few seconds. The session id is the donor's own secret; nothing about the person is sent
// back (no name, no email).
//
//   GET /give/:orgSlug/confirmation?s=<checkout session id>
"use strict";

const { storedCents, toDollars, formatCents } = require("../money/cents");
const { stripeSendsReceipt } = require("./stripeReceipt");
const { sessionOf, paymentOf, giftOfSession, onlyGiftThatFits } = require("../core/checkoutGift");
const usd = cents => formatCents(cents || 0);
// The gift's own reference, for when no receipt is issued yet (or the org does not email receipts).
const giftRef = id => "G-" + String(id || "").replace(/^g_/, "").slice(0, 8).toUpperCase();

// One gift's facts for a thank-you: its amount, receipt number, fund and (one that repeats) the next charge. Read here for a
// giving page's gift and, FIX-90 item 3, for the page that thanks somebody for a membership (server/core/paidFacts.js).
const FACTS_SQL = `SELECT g.id, g.amount, g.recurring_subscription_id,
            (SELECT r.receipt_number FROM receipts r WHERE r.gift_id = g.id AND r.org_id = g.org_id AND r.voided_at IS NULL
              ORDER BY r.created_at LIMIT 1) AS receipt_number,
            g.fund_id,
            (SELECT TO_CHAR(COALESCE((rs.current_period_end AT TIME ZONE ?)::date,
                                     (g.date::date + CASE WHEN rs.interval = 'year' THEN INTERVAL '1 year' ELSE INTERVAL '1 month' END)::date), 'YYYY-MM-DD')
               FROM recurring_subscriptions rs WHERE rs.id = COALESCE(?::text, g.recurring_subscription_id) AND rs.org_id = g.org_id) AS next_charge
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id`;
async function factsOfGift(query, { orgId, tz, giftId, subscriptionId = null }) {
  const [g] = await query(`${FACTS_SQL} WHERE g.id = ? AND g.org_id = ?`, [tz, subscriptionId, giftId, orgId]);
  return g ? { amountWords: usd(storedCents(g.amount)), reference: g.receipt_number ? String(g.receipt_number) : giftRef(g.id),
    referenceKind: g.receipt_number ? "receipt" : "gift", nextCharge: g.next_charge || null } : null;
}
require("../core/paidFacts").register(factsOfGift);

// Stripe can't be asked. Then a gift is this checkout's only when the address started no other within a day (FIX-271), and never
// for one that repeats: its charge comes with nothing on it that says which plan it began, so the page says it is going through.
async function onlyCheckout(query, orgId, st) {
  if (["monthly", "annual"].includes(st.frequency)) return false;
  const [other] = await query(
    `SELECT 1 AS x FROM gift_starts o WHERE o.org_id = ? AND LOWER(o.email) = LOWER(?) AND o.id <> ? AND o.checkout_session_id IS NOT NULL
        AND o.started_at BETWEEN ?::timestamptz - INTERVAL '1 day' AND ?::timestamptz + INTERVAL '1 day' LIMIT 1`, [orgId, st.email, st.id, st.started_at, st.started_at]);
  return !other;
}

async function confirmationOf(query, orgSlug, sessionId, stripe = null) {
  const sid = String(sessionId || "").slice(0, 200);
  if (!sid) return null;
  const [o] = await query(`SELECT id, name, stripe_account_id, COALESCE(timezone, 'America/New_York') AS tz FROM orgs WHERE org_slug = ?`, [String(orgSlug || "")]);
  if (!o) return null;
  const [st] = await query(`SELECT id, giving_page_id, amount, email, started_at, frequency FROM gift_starts WHERE org_id = ? AND checkout_session_id = ? LIMIT 1`, [o.id, sid]);
  if (!st) return null;
  const session = await sessionOf(stripe, sid, o.stripe_account_id);
  const alone = !session && await onlyCheckout(query, o.id, st);
  const giftId = session ? await giftOfSession(query, o.id, session) : alone ? await onlyGiftThatFits(query, o.id, st) : null;
  const [g] = giftId ? await query(`${FACTS_SQL} WHERE g.id = ? AND g.org_id = ?`, [o.tz, null, giftId, o.id]) : [];
  // The fund the gift went to, or until the gift lands the fund the page gives to (server/shared/publicFacts.js).
  const fundId = (g && g.fund_id) || (st.giving_page_id ? ((await query(`SELECT fund_id FROM giving_pages WHERE id = ? AND org_id = ?`, [st.giving_page_id, o.id]))[0] || {}).fund_id : null);
  const fund = await require("../shared/publicFacts").fundPublicName(o.id, fundId);
  // CONNECT-5: the payment came, and the office is being asked whether it is a gift they already have (or has answered
  // that it is). The donor's side of it is done either way.
  const came = require("../connections/stripeSameGift");
  const asked = g ? null : session ? await came.arrived(query, { orgId: o.id, paymentId: paymentOf(session) })
    : alone ? await came.arrivedLike(query, { orgId: o.id, email: st.email, givingPageId: st.giving_page_id, since: st.started_at, amountCents: storedCents(st.amount) }) : null;
  const cents = g || !asked ? storedCents(g ? g.amount : st.amount) : asked.amount_cents;
  const amount = toDollars(cents);
  const kind = st.frequency === "monthly" ? "monthly " : st.frequency === "annual" ? "yearly " : "";   // FIX-74 item 6
  return {
    landed: !!(g || asked), orgName: o.name, amount, amountWords: usd(cents),
    per: st.frequency === "monthly" || st.frequency === "annual" ? st.frequency : "once",   // FIX-86 item 2
    often: st.frequency === "monthly" ? "Monthly" : st.frequency === "annual" ? "Yearly" : "Once",
    reference: g ? (g.receipt_number ? String(g.receipt_number) : giftRef(g.id)) : null,
    referenceKind: g ? (g.receipt_number ? "receipt" : "gift") : null,
    stripeReceipt: stripeSendsReceipt(session),
    // FIX-74 item 6: the fund and, for a monthly or yearly gift, the next charge (Stripe's own date once it has said it,
    // else a month or a year from this charge). The thank-you draws these with the amount and the receipt number.
    fund: fund || null,
    monthly: g ? !!g.recurring_subscription_id : ["monthly", "annual"].includes(st.frequency),
    nextCharge: g && g.next_charge ? g.next_charge : null,
    sentence: g || asked
      ? `Your ${kind}gift of ${usd(cents)} to ${o.name} has been received.`
      : `Your ${kind}gift of ${usd(cents)} to ${o.name} is going through. This page finds it in a few seconds.`,
  };
}

function mount(app, { query, wrap, donateLimiter, stripe = null }) {
  app.get("/give/:orgSlug/confirmation", donateLimiter, wrap(async (req, res) => {
    res.set("Cache-Control", "no-store");
    const c = await confirmationOf(query, req.params.orgSlug, req.query.s, stripe);
    if (!c) return res.status(404).json({ error: "not_found", sentence: "This page could not find that gift. The charge on your card or bank statement is your proof of it." });   // MONEY-3 item 4: no receipt promised
    res.json(c);
  }));
}

module.exports = { mount, confirmationOf, giftRef };
