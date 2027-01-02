// tests/lib/disputeStand.js · FIX-207. STRIPE'S ANSWER WHEN STEWARD READS A DISPUTE BACK.
//
// A message about a dispute only says that it changed; Steward asks Stripe what it is now. A suite that sends dispute messages
// needs somebody to ask: `put(dispute)` what Stripe would say, before the message goes.
//   stand()          { put, charge, answer, disputes, down }: `answer(req, res)` is true when it answered, for a suite's own stand-in
//   start(port)      the same, listening, for a suite that has none; `stop()`
"use strict";
const http = require("http");
function stand() {
  const disputes = new Map(), charges = new Map(), s = { down: false, asked: 0, disputes };
  s.put = d => { disputes.set(d.id, { object: "dispute", currency: "usd", ...d }); return d; };
  s.charge = (pi, amount, refunded = 0) => charges.set(pi, { amount, amount_refunded: refunded });
  s.answer = (req, res) => {
    const m = String(req.url).match(/^\/v1\/disputes\/([^/?]+)/);
    if (!m) return false;
    s.asked++;
    if (s.down) { res.destroy(); return true; }
    const d = disputes.get(m[1]), c = d && charges.get(d.payment_intent);
    res.writeHead(d ? 200 : 404, { "Content-Type": "application/json" });
    res.end(JSON.stringify(d ? { ...d, charge: c ? { id: `ch_${d.payment_intent}`, object: "charge", currency: "usd", ...c } : d.charge } : { error: { type: "invalid_request_error", code: "resource_missing", message: "No such dispute" } }));
    return true;
  };
  return s;
}
function start(port = process.env.STRIPE_MOCK_PORT || 5603) {
  const s = stand(), server = http.createServer((req, res) => { req.resume(); req.on("end", () => { if (!s.answer(req, res)) { res.writeHead(404, { "Content-Type": "application/json" }); res.end('{"error":{"type":"invalid_request_error","message":"not in this stand-in"}}'); } }); });
  s.stop = () => new Promise(r => { server.closeAllConnections(); server.close(r); });
  return new Promise((yes, no) => { server.on("error", no); server.listen(Number(port), () => yes(s)); });
}
module.exports = { stand, start };
