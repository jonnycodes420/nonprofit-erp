// server/core/phone/address.js · FIX-119. WHERE AN ALERT MAY BE SENT.
//
// The browser hands Steward the address to send to, so without a check anybody signed in could make the server call any
// address. Only the four phone services are taken, over https, on their own port. Asked when a device is added and again at
// every send. addressProblem(address, env) → null when it is fine, else why.
"use strict";
const EXACT = new Set(["fcm.googleapis.com", "updates.push.services.mozilla.com"]);
const UNDER = [".push.apple.com", ".notify.windows.com"];

// The tests' stand-in on this machine: only with the test setting on, and never on a deployed server.
function testOrigin(env) {
  if (env.TEST_MODE !== "1" || env.NODE_ENV === "production" || env.RAILWAY_ENVIRONMENT_NAME || env.RAILWAY_ENVIRONMENT) return null;
  return /^http:\/\/localhost:\d+$/.test(env.PHONE_ALERTS_TEST_ORIGIN || "") ? env.PHONE_ALERTS_TEST_ORIGIN : null;
}

function addressProblem(address, env = process.env) {
  if (typeof address !== "string" || !address || address.length > 2048) return "not an address";
  let u;
  try { u = new URL(address); } catch { return "not an address"; }
  const test = testOrigin(env);
  if (test && u.origin === test && !u.username && !u.password) return null;
  if (u.protocol !== "https:") return "not https";
  if (u.username || u.password) return "it carries a sign-in";
  if (u.port) return "not the service's own port";
  const host = u.hostname.toLowerCase();
  return EXACT.has(host) || UNDER.some(d => host.endsWith(d) && host.length > d.length) ? null : "not a phone service";
}
module.exports = { addressProblem, testOrigin };
