// server/billing/hubspotRoutes.js · CLOSE-1. THE HUBSPOT DOOR ON /ops.
//
// mount() is called once from routes/billing.js: it hands closeMint.js the
// bindings the close path reads (the one path both doors use) and adds the
// super-admin "Sync now" route. listFields() is what GET /admin/close-links
// adds to each row so /ops lists HubSpot-minted links beside the others.
"use strict";

function mount(app, ctx) {
  const { query, run, billingStripe, billingCustomerColumn, validateOrgClose, validateCloseLink,
          planAmountUsd, planInterval, handleBillingConfigError, mintSigninKey, checkoutSessionParams,
          publicAppUrl, signinSuccessUrl, computeTrialEnd, requireAuth, requireSuperAdmin, wrap } = ctx;
  require("./closeMint").configure({
    query, run, billingStripe, billingCustomerColumn, validateOrgClose, validateCloseLink,
    planAmountUsd, planInterval, handleBillingConfigError, mintSigninKey, checkoutSessionParams,
    publicAppUrl, signinSuccessUrl, computeTrialEnd,
  });

  // POST /admin/hubspot-close/run — read the "Send close link" stage now.
  // The worker does this every three minutes; this is the button on /ops.
  app.post("/admin/hubspot-close/run", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
    const HC = require("./hubspotClose");
    try { res.json(await HC.sync({ fresh: true })); }
    catch (e) { res.status(502).json({ error: "hubspot_unreachable", message: e.message, status: HC.status() }); }
  }));
}

function listFields(r) {
  const status = r.status === "completed" || r.checkout_completed_at ? "completed" : r.expired_at ? "expired" : r.status;
  return {
    status,
    expiredAt: r.expired_at || null,
    hubspot: r.hubspot_deal_id ? {
      dealId: r.hubspot_deal_id, dealName: r.hubspot_deal_name || null, ownerName: r.hubspot_owner_name || null,
      outcome: r.hubspot_outcome || null, toldAt: r.hubspot_told_at || null,
      paidUsd: r.checkout_paid_usd == null ? null : require("../money/money").storedCentsOr0(r.checkout_paid_usd) / 100,
    } : null,
  };
}

module.exports = { mount, listFields };
