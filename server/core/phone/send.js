// server/core/phone/send.js · FIX-119. ONE ALERT TO ONE DEVICE.
//
// web-push seals the message for that device and signs it with Steward's key; Steward makes the call itself, through
// safeFetch, so the address is checked again, no redirect is followed and it waits five seconds at most.
//   sendTo(device, alert, { ttl }) → "sent" | "busy" (this device: try it again next time) | "down" (the service gave
//     no answer, or a 5xx: the only answers that say anything about the service) | "gone" (delete the device)
// Nothing about the device or the alert is ever logged.
"use strict";
const { addressProblem, testOrigin } = require("./address");
const { safeFetch } = require("../../shared/safeFetch");
const { vapid } = require("./devices");

async function sendTo(device, alert, { ttl = 7200 } = {}) {
  const key = vapid();
  if (!key) return "busy";
  if (addressProblem(device.endpoint)) return "gone";
  let req;
  try {
    req = (await import("web-push")).generateRequestDetails(device, JSON.stringify(alert), { vapidDetails: { subject: key.subject, publicKey: key.publicKey, privateKey: key.privateKey }, TTL: Math.max(60, Math.round(ttl)), urgency: "high", contentEncoding: "aes128gcm" });
  } catch { return "busy"; }
  const local = !!testOrigin(process.env);
  const r = await safeFetch(req.endpoint, { method: "POST", headers: req.headers, body: req.body, maxRedirects: 0, timeoutMs: 5000, maxBytes: 4096, overflow: "truncate", schemes: local ? ["https:", "http:"] : ["https:"], allowLocal: local });
  if (r.ok) return "sent";
  return r.status === 404 || r.status === 410 ? "gone" : r.status >= 300 && r.status < 500 ? "busy" : "down";
}
module.exports = { sendTo };
