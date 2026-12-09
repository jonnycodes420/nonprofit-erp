// server/shared/oauthFlow.js · the OAuth pieces two flows share: the org
// connections (routes/finance.js) and the sales mailbox (server/admin/sales/,
// SALES-1). Moved verbatim from routes/finance.js; nothing here knows an org.
"use strict";
const crypto = require("crypto");

// The state is signed with the server's own secret. The signature is what
// makes a state we did not issue useless; the row in oauth_states is what
// makes one we DID issue single-use.
function signState(raw) {
  return crypto.createHmac("sha256", process.env.JWT_SECRET || "").update(String(raw)).digest("base64url");
}
function stateMatches(raw, sig) {
  const a = Buffer.from(signState(raw)), b = Buffer.from(String(sig || ""));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function oauthEnv(provider, ENV) {
  const names = ENV[provider] || {};
  const out = {};
  for (const [k, name] of Object.entries(names)) out[k] = process.env[name] || null;
  return { values: out, names };
}
// Asked of the provider, never taken from the browser. A connection whose
// address Steward cannot establish is refused rather than stored under a guess:
// the address is how every later message is judged inbound or outbound, and a
// wrong one silently mislabels every line on every record.
async function mailboxAddress(providerKey, accessToken) {
  try {
    const url = providerKey === "google"
      ? `${process.env.GMAIL_API_BASE || "https://gmail.googleapis.com"}/gmail/v1/users/me/profile`
      : `${process.env.GRAPH_API_BASE || "https://graph.microsoft.com"}/v1.0/me`;
    const r = await fetch(url, { headers: { Authorization: "Bearer " + accessToken, Accept: "application/json" } });
    if (!r.ok) { console.error(`[mailbox] ${providerKey} profile answered ${r.status}`); return null; }
    const b = await r.json();
    const addr = providerKey === "google" ? b.emailAddress : (b.mail || b.userPrincipalName);
    return addr ? String(addr).trim().toLowerCase() : null;
  } catch (e) { console.error(`[mailbox] ${providerKey} profile failed:`, e.message); return null; }
}

// CONNECT-3 — A LOCAL-TEST SEAM for the token swap, the GMAIL_API_BASE
// pattern: when OAUTH_TOKEN_BASE is set, the provider's token URL keeps its
// path and takes this origin, so a suite can stand in for Square's token
// endpoint and drive a whole Connect without a network. Railway never sets it,
// and it is honoured only under TEST_MODE and never on a Railway deployment
// (RAILWAY_ENVIRONMENT_NAME is always injected there), so a stray variable on
// staging or prod cannot send a real authorization code somewhere else. A
// local NODE_ENV=production build can still use it, which is how the fleet's
// clicks are reproduced against a production client.
function tokenEndpoint(url) {
  const base = process.env.OAUTH_TOKEN_BASE;
  if (!base || process.env.TEST_MODE !== "1" || process.env.RAILWAY_ENVIRONMENT_NAME || process.env.RAILWAY_ENVIRONMENT) return url;
  const u = new URL(url);
  return String(base).replace(/\/+$/, "") + u.pathname + u.search;
}

module.exports = { signState, stateMatches, oauthEnv, mailboxAddress, tokenEndpoint };
