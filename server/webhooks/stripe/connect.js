// server/webhooks/stripe/connect.js · connecting an org's Stripe account, its status, and the payment links
// made on it.
//
// SPLIT-7: moved VERBATIM from routes/webhooks.js. Nothing in it changed.
//
// routes/webhooks.js mounts it: its router sits inside routes/webhooks.js's r1, at the place
// its routes held in the one file, under the same middleware.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") and splitText("routes/webhooks.js") (scripts/lib/readSource.js).
const express = require("express");

const routers = {
  r1: express.Router(),
};

function mount(ctx) {
const {
  donorFacingOrgName, publicAppUrl, query, requireAdmin, requireAuth, run, stripe, toCents, wrap,
} = ctx;
let app = routers.r1;
const MC = require("../../orgs/mayConnect");   // FIX-254
// FIX-55 item 6: what a screen says when card payments are not set up on this
// server (no donation Stripe key), in place of the raw "Stripe not configured".
const STRIPE_NOT_SET_UP = "Not set up yet. Steward support can turn on card payments for this server, then an admin connects Stripe in Settings, Connections.";

// ── Stripe Connect ────────────────────────────────────────────────────────
app.post("/stripe/connect", requireAuth, requireAdmin, wrap(async (req, res) => {
  if (await MC.refuseDemo(query, req, res, "Stripe")) return;   // FIX-254: before Stripe is asked for anything
  if (!stripe) return res.status(503).json({ error: "Stripe not configured", message: STRIPE_NOT_SET_UP });

  const frontendUrl = publicAppUrl();
  console.log("[stripe/connect] frontendUrl resolved to:", frontendUrl);

  // FIX-12 (HELP-1 list): an org that STARTED onboarding already has an
  // account. "Finish setting up" continues that one; a second press must not
  // make a second Express account.
  const [existing] = await query("SELECT stripe_account_id FROM orgs WHERE id=$1", [req.user.orgId]);
  let account;
  if (existing && existing.stripe_account_id) account = { id: existing.stripe_account_id };
  else try {
    account = await stripe.accounts.create({
      type: "express",
      country: "US",
      capabilities: {
        card_payments: { requested: true },
        transfers: { requested: true },
      },
    }, { timeout: 30000 });   // FIX-247: a new account can take Stripe a while
    console.log("[stripe/connect] created account:", account.id);
  } catch (err) {
    console.error("[stripe/connect] accounts.create failed:", JSON.stringify({ message: err.message, type: err.type, code: err.code, param: err.param, raw: err.raw }));
    const statusCode = err.statusCode || err.raw?.statusCode || 500;
    return res.status(statusCode).json({ error: err.message || "Stripe error", type: err.type, code: err.code, param: err.param });
  }

  try {
    // FIX-247: on file the moment Stripe has made it, so a link that never comes leaves an account to go on with, not a second one.
    // Not connected yet: that is still said below, with the link. Another press may have got here first, and then its account stands.
    if (!(existing && existing.stripe_account_id)) {
      await run("UPDATE orgs SET stripe_account_id=$1 WHERE id=$2 AND stripe_account_id IS NULL", [account.id, req.user.orgId]);
      const [now] = await query("SELECT stripe_account_id FROM orgs WHERE id=$1", [req.user.orgId]);
      if (now && now.stripe_account_id) account = { id: now.stripe_account_id };
    }
    const accountLink = await stripe.accountLinks.create({
      account: account.id,
      refresh_url: `${frontendUrl}/dashboard`,
      return_url: `${frontendUrl}/dashboard?stripe_connected=true`,
      type: "account_onboarding",
    }, { timeout: 30000 });
    console.log("[stripe/connect] accountLink created:", accountLink.url);

    await run(
      `UPDATE orgs SET stripe_account_id=$1, stripe_connected=TRUE, stripe_connected_at=COALESCE(stripe_connected_at, NOW()) WHERE id=$2`,
      [account.id, req.user.orgId]
    );

    res.json({ url: accountLink.url });
  } catch (err) {
    console.error("[stripe/connect] accountLinks.create failed:", JSON.stringify({ message: err.message, type: err.type, code: err.code, param: err.param, raw: err.raw }));
    const statusCode = err.statusCode || err.raw?.statusCode || 500;
    res.status(statusCode).json({ error: err.message || "Stripe error", type: err.type, code: err.code, param: err.param });
  }
}));

app.post("/stripe/donation-page", requireAuth, wrap(async (req, res) => {
  if (await MC.isDemo(query, req.user.orgId)) return res.status(400).json({ error: MC.EXAMPLE, message: MC.EXAMPLE });   // FIX-254: a demo takes no card
  if (!stripe) return res.status(503).json({ error: "Stripe not configured", message: STRIPE_NOT_SET_UP });
  const { donorId, donorName, donorEmail, amount } = req.body;
  if (!donorName || !donorEmail) return res.status(400).json({ error: "A donor name and email are both needed." });
  if (donorId && !(await query("SELECT 1 AS y FROM donors WHERE id=$1 AND org_id=$2", [String(donorId), req.user.orgId])).length)
    return res.status(404).json({ error: "That person isn't on your list." });

  const orgRow = await query("SELECT stripe_account_id, stripe_connected, name FROM orgs WHERE id=$1", [req.user.orgId]);
  const org = orgRow[0];
  if (!org?.stripe_connected || !org.stripe_account_id) {
    return res.status(400).json({ error: "Stripe not connected" });
  }

  const amountCents = amount ? toCents(amount) : null;   // BUILD-73: the money seam
  const stripeOpts = { stripeAccount: org.stripe_account_id };

  const product = await stripe.products.create(
    { name: `Donation to ${await donorFacingOrgName(req.user.orgId, org.name)}`, metadata: { donor_email: donorEmail, donor_name: donorName } },
    stripeOpts
  );
  const price = await stripe.prices.create(
    amountCents
      ? { unit_amount: amountCents, currency: "usd", product: product.id }
      : { currency: "usd", product: product.id, custom_unit_amount: { enabled: true } },
    stripeOpts
  );
  const link = await stripe.paymentLinks.create(
    // FIX-323: the payment says whose link it was and who it was made for, never that person's email: whoever pays it is asked
    // for their own, and a link can be forwarded (linkPayer.js).
    { line_items: [{ price: price.id, quantity: 1 }], metadata: { donor_email: donorEmail },
      payment_intent_data: { metadata: { org_id: req.user.orgId, ...(donorId ? { link_donor_id: String(donorId) } : {}) } } },
    stripeOpts
  );

  res.json({ url: link.url });
}));

// FIX-12 (HELP-1 list): "Stripe Connected" showed the moment onboarding
// STARTED, because stripe_connected is set when the onboarding link is made
// (BUILD-58 W-1 found the same flag lying to the network gate). Connected is
// now Stripe's own answer, charges_enabled. If Stripe cannot be asked, the
// answer says so rather than guessing.
app.get("/stripe/status", requireAuth, wrap(async (req, res) => {
  const orgRow = await query("SELECT stripe_account_id, stripe_connected, stripe_connected_at FROM orgs WHERE id=$1", [req.user.orgId]);
  const org = orgRow[0];
  const accountId = org?.stripe_account_id || null;
  let chargesEnabled = null;
  if (accountId && stripe) {
    try { chargesEnabled = (await stripe.accounts.retrieve(accountId)).charges_enabled === true; }
    catch (e) { console.warn("[stripe/status] could not ask Stripe:", e.message); }
  }
  res.json({
    connected: !!org?.stripe_connected && chargesEnabled === true,
    onboardingStarted: !!accountId, turnedOff: !!accountId && !org?.stripe_connected,   // CONNECT-5: somebody disconnected it
    checked: chargesEnabled !== null,
    accountId,
    connectedAt: org?.stripe_connected_at || null,
  });
}));

// ── Campaign donation link ─────────────────────────────────────────────────
app.post("/stripe/campaign-link", requireAuth, wrap(async (req, res) => {
  if (await MC.isDemo(query, req.user.orgId)) return res.status(400).json({ error: MC.EXAMPLE, message: MC.EXAMPLE });   // FIX-254: a demo takes no card
  if (!stripe) return res.status(503).json({ error: "Stripe not configured", message: STRIPE_NOT_SET_UP });
  const { campaignId, campaignName } = req.body;

  const orgRow = await query(
    "SELECT stripe_account_id, stripe_connected, name FROM orgs WHERE id=$1",
    [req.user.orgId]
  );
  const org = orgRow[0];
  if (!org?.stripe_connected || !org.stripe_account_id) {
    return res.status(400).json({ error: "Connect Stripe in Settings before generating donation links." });
  }

  const stripeOpts = { stripeAccount: org.stripe_account_id };
  const product = await stripe.products.create(
    { name: `Donation to ${await donorFacingOrgName(req.user.orgId, org.name)}${campaignName ? ` ${campaignName}` : ""}` },
    stripeOpts
  );
  const price = await stripe.prices.create(
    { currency: "usd", product: product.id, custom_unit_amount: { enabled: true } },
    stripeOpts
  );
  const link = await stripe.paymentLinks.create(
    {
      line_items: [{ price: price.id, quantity: 1 }],
      payment_intent_data: { metadata: { campaign_id: campaignId || "", org_id: req.user.orgId } },
    },
    stripeOpts
  );
  res.json({ url: link.url });
}));
}

module.exports = {
  routers, mount,
};
