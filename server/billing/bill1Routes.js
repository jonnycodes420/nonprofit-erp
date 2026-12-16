// server/billing/bill1Routes.js · BILL-1's routes, mounted once from orders.js.
//   GET  /admin/next-charges                  item 1: every org's next charge, Steward beside Stripe
//   POST /admin/next-charges/receipts {on}    the receipt email, off until Jonathan turns it on
//   POST /admin/close-links/:id/fresh         item 2: the same price and day, a link that works
//   POST /admin/orders/:id/fresh              the same, for an order
//   GET  /public/close/:token, POST …/checkout   the page a close link opens (closePage.js)
"use strict";

function mount(app, ctx) {
  const { query, run, wrap, requireAuth, requireSuperAdmin, billingStripe } = ctx;
  const { withTransaction, runTx } = require("../db/query");
  const d = { ...ctx, withTransaction, runTx };
  const R = require("./receipt"), FL = require("./freshLink");
  const who = async req => {
    return { id: req.user.userId, name: await require("../orgs/billingOrg").personName(query, req.user.userId) };
  };

  app.get("/admin/next-charges", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
    const out = await require("./nextCharges").nextCharges({ query, stripe: billingStripe });
    res.json({ ...out, receiptsOn: await R.isOn(query) });
  }));
  app.post("/admin/next-charges/receipts", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
    const on = (req.body || {}).on === true;
    await R.setOn(run, on, req.user.userId);
    if (req.audit) req.audit.summary = `Steward's own receipt email turned ${on ? "on" : "off"}`;
    res.json({ ok: true, receiptsOn: on });
  }));
  const fresh = fn => wrap(async (req, res) => {
    const r = await fn(d, req.params.id, await who(req));
    if (req.audit && r.status < 300) req.audit.summary = `Fresh link made: ${r.body.sentence}`;
    res.status(r.status).json(r.body);
  });
  app.post("/admin/close-links/:id/fresh", requireAuth, requireSuperAdmin, fresh(FL.freshClose));
  app.post("/admin/orders/:id/fresh", requireAuth, requireSuperAdmin, fresh(FL.freshOrder));
  require("./closePage").mount(app, d);
}
// What GET /admin/close-links adds: each link's state as its own page shows it, orders beside them, and HubSpot.
async function adminLinks({ query, billingStripe, publicAppUrl }, rows) {
  const LS = require("./linkStates"), HR = require("./hubspotRoutes");
  const [hubspot, orderLinks, states] = await Promise.all([require("./hubspotFollow").status(query), LS.orderLinks(query), LS.closeStates(billingStripe, rows)]);
  return { orderLinks, hubspot: { ...require("./hubspotClose").status(), mapping: hubspot.mapping },
    of: r => ({ ...HR.listFields(r), url: require("./closeTerms").linkUrl(r, publicAppUrl()), ...states.get(r.id), follow: hubspot.follow[r.id] || null }) };
}
module.exports = { mount, adminLinks };
