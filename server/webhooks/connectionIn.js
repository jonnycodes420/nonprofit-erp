// server/webhooks/connectionIn.js · FIX-111. THE DOOR A COMPANY PEOPLE CONNECTED SENDS ITS GIFTS TO: POST /in/<address>.
//
// The address is a secret: whoever has it can send gifts to that one connection, and nothing else. So `hide` takes it out of
// the request first of all, above everything that could write a path down (logs, the audit trail, Sentry, the timings).
//
//   POST   kept, then 200, before anything reads it. A wrong address is a plain 404, whatever it carries, and a caller
//          with twenty of them waits. An address that is open is never made to wait for that.
//   GET    and HEAD say the same words for every address, look nothing up and change nothing.
//
// What a message may do is server/connections/custom/: it is data, and becomes a gift only by what a person chose.
const express = require("express");
const S = require("../connections/custom/store");
const { ipKeyGenerator } = require("../auth/rateLimitStore");

const routers = {
  r0: express.Router(),
};
const ADDRESS = Symbol("connection address");
const off = req => (process.env.TEST_MODE === "1" || process.env.DISABLE_RATE_LIMIT === "1") && !req.headers["x-test-enforce-limits"];

function hide(req, res, next) {
  const m = /^\/in\/([^/?#]*)\/?(?:\?.*)?$/.exec(String(req.url || ""));
  if (m) { req[ADDRESS] = m[1]; req.url = req.originalUrl = "/in/address"; }
  next();
}

function mount(ctx) {
let app = routers.r0;
const { query, wrap } = ctx;
const raw = express.raw({ type: () => true, limit: S.MAX_BYTES });
const said = (res, status, text) => res.status(status).type("text/plain").send(text);

app.get("/in/:address", (req, res) => said(res, 200, "This address takes gifts by message. Opening it saves nothing."));

app.post("/in/:address", wrap(async (req, res, next) => {
  let address, limited;
  try { ({ address, limited } = await S.lookUp(query, req[ADDRESS], off(req) ? null : ipKeyGenerator(req.ip))); }
  catch (e) { if (e.code !== "BUSY") throw e; res.set("Retry-After", "60"); return said(res, 503, "Try again in a minute."); }
  if (limited) { res.set("Retry-After", "900"); return said(res, 429, "Too many addresses that aren't there."); }
  if (!address) return said(res, 404, "Not found");
  if (address.stopped_at) return res.status(429).json({ error: "too_many" });
  const wrong = await new Promise(done => raw(req, res, done));
  if (wrong) return res.status(wrong.status === 413 ? 413 : 400).json({ error: wrong.status === 413 ? "too_large" : "not_readable" });
  let out;
  try { out = await S.receive({ query }, { address, headers: req.headers, raw: Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0) }); }
  catch (e) { if (e.code !== "BUSY") throw e; res.set("Retry-After", "60"); return res.status(503).json({ error: "busy" }); }
  req.auditOrgId = out.orgId;
  if (out.status === 200 && !out.isNew && req.audit) req.audit.skip("already kept");
  req.body = undefined;   // the audit row says a message came, never what it said
  // Its turn is in the line before the company hears yes. If that fails the sweep finds the message, which is already kept.
  if (out.isNew) await require("../connections/custom/drain").soon(out.orgId, out.sourceId).catch(e => console.error("[connection-in] not queued:", e.message));
  res.status(out.status).json(out.body);
}));

return {};
}

module.exports = { routers, mount, hide };
