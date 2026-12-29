// server/billing/closePage.js · BILL-1 item 2. THE PAGE A CLOSE LINK OPENS.
//
//   GET  /public/close/:token            what was agreed (price, how often, first charge), or that it can't be used.
//                                        Changes nothing: not here, not in Stripe.
//   POST /public/close/:token/checkout   she pressed the button: Stripe's card page, at exactly those terms.
//
// The link used to BE the Stripe Checkout URL, which Stripe closes after 24 hours. Now Checkout is opened when she
// presses, and one link never has two live Checkouts (two completed ones would be two subscriptions).
"use strict";
const crypto = require("crypto");
const F = require("../../shared/numbers/orderFigures");
const CT = require("./closeTerms");
const ORG = require("../orgs/billingOrg");
const ONE = require("./oneCheckout");
const { closePlan, checkoutSessionParams, formatChargeDate } = require("./closeLink");
const { rateLimit } = require("../auth/rateLimitStore");

const newToken = () => crypto.randomBytes(24).toString("base64url");
const TOKEN = /^[A-Za-z0-9_-]{20,64}$/;
const sameDay = (a, b, tz) => formatChargeDate(a, tz) === formatChargeDate(b, tz);

async function rowByToken(query, token) {
  if (!TOKEN.test(String(token || ""))) return null;
  let [row] = await query(`SELECT * FROM close_links WHERE page_token = ?`, [token]);
  // An old link opens the one that replaced it, so the link already in her inbox works again.
  for (let i = 0; row && row.replaced_by && i < 10; i++) { const [next] = await query(`SELECT * FROM close_links WHERE id = ?`, [row.replaced_by]); if (!next) break; row = next; }
  if (!row) return null;
  const org = await ORG.orgById(query, row.target_org_id);
  return { ...row, timezone: org && org.timezone, target_org_name: org && org.name };
}

const GONE = {
  expired: "This link has expired, so it can't be used. Nothing was charged and nothing was set up. Ask your Steward contact for a fresh one at the same price.",
  too_late: "This link can't be used any more: the first charge date it names is here or has passed. Nothing was charged and nothing was set up. Ask your Steward contact for a fresh one.",
  replaced: "This link was replaced by a newer one. Nothing was charged and nothing was set up here.",
};
function pageBody(row, state, now = Date.now()) {
  const orgName = row.target_org_name || row.org_name;
  if (GONE[state]) return { status: 410, body: { error: state, orgName, message: GONE[state] } };
  if (state === "completed") return { status: 200, body: { state, orgName, message: "This link has been used: your card is saved. You'll find the plan, the price and the first charge date in Settings, Billing." } };
  const t = CT.termsFromRow(row, now), every = t.every === "year" ? "year" : "month";
  return { status: 200, body: { state, orgName, planName: t.planName, every,
    price: `${F.usd(t.priceCents)} a ${every}`, billed: every === "year" ? "Once a year" : "Every month",
    today: F.usdCents(t.setupCents), setup: t.setupCents ? F.usd(t.setupCents) : null,
    firstCharge: formatChargeDate(t.firstChargeAt, t.tz), firstChargeAmount: F.usdCents(t.priceCents),
    rule: t.fixedDay ? null : "That's thirty days after you save your card today.", linkEnds: formatChargeDate(CT.endsAt(row), t.tz) } };
}

// Checkout for one link at its own terms. Throws when Stripe's price no longer says what the link says.
async function openCheckout(d, row, t, now = Date.now()) {
  const { billingStripe, query, billingCustomerColumn, publicAppUrl, mintSigninKey, signinSuccessUrl } = d;
  const plan = { ...(closePlan(row.plan) || { id: row.plan, name: "Steward" }), amountUsd: t.priceCents / 100, interval: t.every, setupUsd: t.setupCents / 100 };
  const price = await billingStripe.prices.retrieve(t.priceId);
  if (price.unit_amount !== t.priceCents || !price.recurring || price.recurring.interval !== t.every) throw Object.assign(new Error(`price ${t.priceId} is not the ${t.priceCents} cents a ${t.every} this link agreed`), { code: "terms_mismatch" });
  // An archived price can't be sold again, and the agreement still stands: the same amount, on the same product.
  const lineItem = price.active === false ? { quantity: 1, price_data: { currency: price.currency, product: price.product, unit_amount: t.priceCents, recurring: { interval: t.every } } } : null;
  let customerId = null;
  if (row.target_org_id) customerId = ((await ORG.orgById(query, row.target_org_id)) || {})[billingCustomerColumn()] || null;
  const signin = row.target_org_id ? null : mintSigninKey();
  const params = checkoutSessionParams({ plan, orgName: row.org_name, contactEmail: row.contact_email, closeLinkId: row.id, priceId: t.priceId, lineItem, customerId,
    targetOrgId: row.target_org_id || null, setupPriceId: t.setupCents ? t.setupPriceId : null, now, tz: t.tz, firstChargeAt: t.fixedDay ? t.firstChargeAt : null,
    successUrl: signin ? signinSuccessUrl(signin.key) : publicAppUrl() + "/login?welcome=1", cancelUrl: `${publicAppUrl()}/close/${row.page_token}` });
  // Stripe's page never outlives the link (Stripe allows 30 minutes to 24 hours).
  const end = Math.min(CT.endsAt(row), now + CT.SESSION_MS - 60000);
  params.expires_at = Math.floor(Math.max(end, now + 31 * 60000) / 1000);
  return { session: await billingStripe.checkout.sessions.create(params), signinHash: signin ? signin.hash : null };
}

function mount(app, d) {
  const { query, wrap, billingStripe } = d;
  const limiter = rateLimit("closePageLimiter", { windowMs: 3600000, limit: 20, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => "close:" + crypto.createHash("sha256").update(String(req.params.token || "")).digest("hex"),
    skip: req => (process.env.TEST_MODE === "1" || process.env.DISABLE_RATE_LIMIT === "1") && !req.headers["x-test-enforce-limits"],
    handler: (req, res) => res.status(429).json({ error: "rate_limited", message: "This link has had a lot of tries in the last hour. Try again in a while; nothing has been charged." }) });

  app.get("/public/close/:token", wrap(async (req, res) => {
    const row = await rowByToken(query, req.params.token);
    if (!row) return res.status(404).json({ error: "not_found", message: "This link doesn't exist. Nothing was charged. Ask your Steward contact for a new one." });
    const r = pageBody(row, CT.closeState(row));
    res.status(r.status).json(r.body);
  }));

  app.post("/public/close/:token/checkout", limiter, wrap(async (req, res) => {
    const first = await rowByToken(query, req.params.token);
    if (!first) return res.status(404).json({ error: "not_found", message: "This link doesn't exist. Nothing was charged." });
    // FIX-214: an organization that exists takes its one turn, so two doors never open a page each. The link is read again
    // inside it: a second tab can have opened its page while this one waited.
    const failed = why => { console.error(`[close-page] ${first.id}: ${why}`); return res.status(503).json({ error: "checkout_unavailable", message: "The card page couldn't be opened just now. Nothing was charged. Try again in a minute, or tell your Steward contact." }); };
    if (!first.target_org_id) return press(first, { res, failed });
    const r = await ONE.turn(first.target_org_id, async () => press((await rowByToken(query, req.params.token)) || first, { res, failed })).catch(e => failed(e.message));
    if (r && r.busy === true) return failed("somebody else's signup for this organization didn't end in time");
  }));

  async function press(row, { res, failed }) {
    const now = Date.now(), state = CT.closeState(row, now);
    if (state !== "open") { const r = pageBody(row, state, now); return res.status(state === "completed" ? 409 : r.status).json({ error: state, ...r.body }); }
    const t = CT.termsFromRow(row, now);
    if (!billingStripe || !t.fromRow) return failed(billingStripe ? "the link has no price of its own" : "no billing key");
    try {
      const has = () => res.status(409).json({ error: "already_subscribed", message: `${row.org_name} already has a Steward plan, so this link isn't needed. Nothing was charged.` });
      if (row.target_org_id) {
        const org = await ORG.orgById(query, row.target_org_id), customer = org && org[d.billingCustomerColumn()];
        if (!(await ONE.clearWay({ query, stripe: billingStripe }, row.target_org_id, customer, { linkId: row.id, own: row.stripe_session_id }))) return has();
        const held = await ORG.runningFor(billingStripe, org, customer);   // FIX-175, asked last
        if (held.state === "unread") return failed("Stripe couldn't say whether the organization's subscription is running");
        if (held.state === "running") return has();
      }
      if (row.stripe_session_id) {
        const prev = await billingStripe.checkout.sessions.retrieve(row.stripe_session_id);
        if (prev.status === "complete") { const r = pageBody(row, "completed", now); return res.status(409).json({ error: "completed", ...r.body }); }
        if (prev.status === "open") {
          // Same day: the date on it is still the date on this page. Otherwise it is closed before another opens.
          if (prev.url && prev.expires_at * 1000 > now + 1800000 && (t.fixedDay || sameDay(row.session_at || row.created_at, now, t.tz))) return res.json({ checkoutUrl: prev.url });
          await billingStripe.checkout.sessions.expire(prev.id);
        }
      }
      const { session, signinHash } = await openCheckout(d, row, t, now);
      const kept = await query(`UPDATE close_links SET stripe_session_id = ?, checkout_url = ?, signin_key_hash = ?, signin_used_at = NULL, session_at = NOW()
                                 WHERE id = ? AND stripe_session_id IS NOT DISTINCT FROM ? AND status = 'open' AND replaced_by IS NULL RETURNING id`, [session.id, session.url, signinHash, row.id, row.stripe_session_id]);
      if (kept.length) return res.json({ checkoutUrl: session.url });
      // A second tab got there first: its Checkout is the one, and this one is closed unused.
      await billingStripe.checkout.sessions.expire(session.id).catch(() => {});
      const [won] = await query(`SELECT checkout_url FROM close_links WHERE id = ?`, [row.id]);
      return res.json({ checkoutUrl: won.checkout_url });
    } catch (e) { return failed(e.message); }
  }
}

module.exports = { mount, newToken, rowByToken, pageBody, GONE };
