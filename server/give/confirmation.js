// server/give/confirmation.js · HONEST-9 item 1. THE CONFIRMATION SAYS WHAT WAS GIVEN.
//
// Fleet (staging, Dec 6, the first gift through Stripe Checkout end to end): "The confirmation page shows no amount and
// no reference number." Stripe sends the donor back with the Checkout session id (`s`, routes/give.js success_url). The
// started gift (`gift_starts`, PARITY-4) carries that id, the page and the email, and the webhook's gift is found from it:
// same org, same page, same email, written on or after the start. The donor reads the amount, the org's name and a
// reference they can quote: the receipt number once the receipt is issued, else the gift's own reference.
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
const { stripeReceiptFor } = require("./stripeReceipt");
const usd = cents => formatCents(cents || 0);
// The gift's own reference, for when no receipt is issued yet (or the org does not email receipts).
const giftRef = id => "G-" + String(id || "").replace(/^g_/, "").slice(0, 8).toUpperCase();

async function confirmationOf(query, orgSlug, sessionId, stripe = null) {
  const sid = String(sessionId || "").slice(0, 200);
  if (!sid) return null;
  const [o] = await query(`SELECT id, name, stripe_account_id FROM orgs WHERE org_slug = ?`, [String(orgSlug || "")]);
  if (!o) return null;
  const [st] = await query(`SELECT id, giving_page_id, amount, email, started_at FROM gift_starts WHERE org_id = ? AND checkout_session_id = ? LIMIT 1`, [o.id, sid]);
  if (!st) return null;
  const [g] = await query(
    `SELECT g.id, g.amount, (SELECT r.receipt_number FROM receipts r WHERE r.gift_id = g.id AND r.org_id = g.org_id AND r.voided_at IS NULL
                              ORDER BY r.created_at LIMIT 1) AS receipt_number
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND LOWER(d.email) = LOWER(?) AND g.giving_page_id IS NOT DISTINCT FROM ?
        AND g.stripe_payment_id IS NOT NULL AND g.created_at >= ?::timestamptz - INTERVAL '1 minute'
      ORDER BY g.created_at ASC LIMIT 1`, [o.id, st.email, st.giving_page_id || null, st.started_at]);
  // CONNECT-5: the payment came, and the office is being asked whether it is a gift they already have (or has answered
  // that it is). The donor's side of it is done either way.
  const asked = g ? null : await require("../connections/stripeSameGift").arrived(query, { orgId: o.id, email: st.email, givingPageId: st.giving_page_id, since: st.started_at });
  const cents = g || !asked ? storedCents(g ? g.amount : st.amount) : asked.amount_cents;
  const amount = toDollars(cents);
  return {
    landed: !!(g || asked), orgName: o.name, amount, amountWords: usd(cents),
    reference: g ? (g.receipt_number ? String(g.receipt_number) : giftRef(g.id)) : null,
    referenceKind: g ? (g.receipt_number ? "receipt" : "gift") : null,
    stripeReceipt: await stripeReceiptFor(stripe, sid, o.stripe_account_id),
    sentence: g || asked
      ? `Your gift of ${usd(cents)} to ${o.name} has been received.`
      : `Your gift of ${usd(cents)} to ${o.name} is going through. This page finds it in a few seconds.`,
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
