// server/admin/sales/routesI.js · ORDER-4 item 1. "MAKE THEIR STEWARD ORG" ON THE DEAL.
//
// Behind the /ops door (super-admins only; anyone else gets a 404):
//   POST /ops/sales/deals/:id/steward-org        make the org from the deal's primary organization and link it
//   POST /ops/sales/deals/:id/steward-org/undo   undo it, while nothing has been signed
// The one audit write names each (req.audit.label); the org's own row (sales_made_orgs) stamps who pressed it.
"use strict";
const MAKE = require("./makeOrg");

function mount(app, { query, run, wrap, door, salesLimiter, whoOf, send }) {
  const ctx = { query, run };
  app.post("/ops/sales/deals/:id/steward-org", salesLimiter, door, wrap(async (req, res) => {
    const r = await MAKE.make(ctx, req.params.id, whoOf(req));
    if (r.ok && req.audit) req.audit.label(`sales deal: made the Steward org "${r.orgName}" (${r.orgId}) and linked it`);
    send(res, r, 201);
  }));
  app.post("/ops/sales/deals/:id/steward-org/undo", salesLimiter, door, wrap(async (req, res) => {
    const r = await MAKE.undo(ctx, req.params.id, whoOf(req));
    if (r.ok && req.audit) req.audit.label(`sales deal: undid the Steward org ${r.orgId} made from it`);
    send(res, r);
  }));
}

module.exports = { mount };
