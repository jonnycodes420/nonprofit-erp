// server/onboard/januaryRoutes.js · ONBOARD-6. /ops → the January 1 card (super-admins only).
//
//   GET  /ops/january           the newest run of the six checks, as it was kept, and when it ran. Reads only.
//   POST /ops/january/recheck   runs every check now and keeps the run (Recheck). Sends nothing, charges nothing.
//
// Behind GET /ops's door (opsOnly: 404 to anyone who is not a live super-admin).
"use strict";
const JAN = require("./january");

function mount(app, { query, wrap, opsOnly, opsLimiter, billing, january }) {
  app.get("/ops/january", opsLimiter, opsOnly, wrap(async (req, res) => {
    const last = await JAN.latest(query);
    res.json({ ok: true, run: last,
      sentence: "Every org with a charge or a statement run due in January, and whether its first day of the year will go right. Each check reads the function the real run uses. Runs at 6 AM New York time, and when you press Recheck." });
  }));
  app.post("/ops/january/recheck", opsLimiter, opsOnly, wrap(async (req, res) => {
    const now = Date.now();
    const result = await JAN.run({ query, stripe: billing ? billing().billingStripe : null, deps: january(), now });
    const who = { id: req.user.userId, name: String(req.user.name || req.user.email || "super-admin").slice(0, 120) };
    const kept = await JAN.keep(query, "recheck", JAN.nyDay(now), result, who);
    if (req.audit) req.audit.summary = `January 1 checks run again: ${result.orgs.length} org${result.orgs.length === 1 ? "" : "s"}`;
    res.json({ ok: true, run: { id: kept && kept.id, kind: "recheck", ranAt: kept ? kept.ran_at : result.at, by: who.name, ...result } });
  }));
}

module.exports = { mount };
