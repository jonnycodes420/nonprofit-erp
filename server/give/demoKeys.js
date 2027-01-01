// server/give/demoKeys.js · FIX-254. THE GIVING COMPANIES A DEMO MAY NOT START, AND THE ONE IT ALREADY READS.
// The rule itself is server/orgs/mayConnect.js. This file reads the connections the rule leaves alone.
"use strict";
const { isDemo } = require("../orgs/mayConnect");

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

module.exports = { sameConnection, demoSentences };
