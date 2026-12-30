// server/orgs/mayConnect.js · FIX-254. MAY THIS ORGANIZATION CONNECT AN OUTSIDE COMPANY?
//
// A demonstration organization connects none, and its screens say so. This is the one place that is asked: each route
// that starts a connection calls refuseDemo before anything leaves Steward, so no account is made and no key is tried first.
//
// What a demo already has is left alone: it goes on reading, is still checked and can still be disconnected. A file is
// not a connection, so a place that only gives you a file is never refused.
"use strict";
const { isDemoOrg } = require("./orgKind");

const isDemo = async (query, orgId) => isDemoOrg((await query("SELECT org_kind FROM orgs WHERE id=?", [orgId]))[0] || null);

// Answers the request and returns true when this organization is a demo. `sentence` is for a mailbox, which has its own.
async function refuseDemo(query, req, res, label, { sentence = null } = {}) {
  if (!await isDemo(query, req.user.orgId)) return false;
  const words = sentence || (await import("../../shared/connectionWords.js")).demoConnectWords(label);
  res.status(409).json({ error: "demo_org", sentence: words, message: words });
  return true;
}

// A new key for a connection a demo has starts nothing new, so it is let in, but only where the key itself says which
// account it is for (PayPal's Client ID) and that is the account already connected. Where a key is only a secret nobody
// can tell whose it is, so it is a new connection. Returns the row, or null.
const saysWhose = spec => spec.credentialFields.filter(f => !f.secret).map(f => f.name);
const HELD = "SELECT id, provider, display_name, status, credentials_sealed FROM giving_sources WHERE org_id=? AND status <> 'disconnected' AND credentials_sealed IS NOT NULL";
async function sameConnection(query, orgId, spec, credentials) {
  const names = saysWhose(spec);
  if (!names.length) return null;
  const [row] = await query(HELD + " AND provider=?", [orgId, spec.key]);
  if (!row) return null;
  let held; try { held = (await import("../../shared/secretBox.js")).openBag(row.credentials_sealed, { aad: orgId }); } catch { return null; }
  return names.every(n => held[n] && String(held[n]) === String(credentials[n] || "")) ? row : null;
}

// The companies whose Connect says so before a key is asked for: { provider key: sentence }, empty outside a demo.
async function demoSentences(query, orgId, specs) {
  if (!await isDemo(query, orgId)) return {};
  const { demoConnectWords } = await import("../../shared/connectionWords.js"), held = new Set((await query(HELD, [orgId])).map(r => r.provider));
  return Object.fromEntries(specs.filter(p => p.mode === "api" && !(held.has(p.key) && saysWhose(p).length)).map(p => [p.key, demoConnectWords(p.label)]));
}

// Whether a card can be taken: Stripe connected, its account on file, and not a demo, whatever it was connected to before.
// Every row handed to orgLinked selects org_kind (tests/connect2/honest2.js reads each SELECT). accountLinked speaks of
// the connection alone. server/give/takesGifts.js adds what Stripe itself has said.
const accountLinked = org => !!(org && org.stripe_connected && org.stripe_account_id);
const orgLinked = org => accountLinked(org) && !isDemoOrg(org);

// What a demo's giving page says, and what every way to pay answers there (server/give/examplePage.js).
const EXAMPLE = "This is an example page in the Steward demo. It shows what donors see, and it takes no gifts.";

module.exports = { accountLinked, orgLinked, EXAMPLE, isDemo, refuseDemo, sameConnection, demoSentences };
