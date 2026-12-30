// server/shared/renewSignIn.js · FIX-296 item 1. ONE SIGN-IN, RENEWED ONCE, HOWEVER MANY ASK.
//
// A provider hands out an access key that lasts an hour or so and a second key that buys the next one. Intuit changes that
// second key once a day, and the old one stops working. So two renewals at once, or one made from a copy of the connection
// read earlier, can lock the connection out. Here:
//   · the connection is read from the database every time, never from the caller's copy;
//   · one renewal at a time. The row is claimed for a minute, the provider is asked with no transaction open, and whoever
//     waited reads the row again and uses what the other one got, on this server or the other;
//   · the new keys are saved only over the ones they were bought with. Somebody who connected again meanwhile keeps theirs;
//   · a key the provider no longer takes is not the same as a provider that isn't answering. Only the first means "connect it
//     again". An answer that is neither (Steward's own keys refused, a page nobody can read) says it couldn't be renewed.
//     `why` tells the caller which.
//
// The claim is a time on the row, as the sync's own lock is: a server that stops while holding it lets go by itself.
// Nothing here logs a key, or the provider's answer.
"use strict";
const { randomHex } = require("./newId");
const { tokenEndpoint, oauthEnv } = require("./oauthFlow");

const ASK_MS = 15000;                 // how long the provider gets
const CLAIM_SECONDS = 60;             // longer than the ask and its save, so nobody takes over a renewal that is still going
const WAIT_MS = 25000, LOOK_MS = 150;  // how long somebody waits for another's renewal, and how often they look
const TABLES = { bookkeeping: "bookkeeping_connections", email: "email_marketing_connections", mailbox: "mailbox_connections", giving: "giving_sources", sales: "sales_mailboxes" };
const pause = ms => new Promise(r => setTimeout(r, ms));

// The provider says a person has to sign in again. RFC 6749 calls it invalid_grant; Microsoft and OpenID add names of their
// own (a new two-step rule is interaction_required); Square answers with its own list of errors.
const AGAIN = new Set(["invalid_grant", "interaction_required", "consent_required", "login_required", "access_denied", "unauthorized_client"]);
const waitable = status => status >= 500 || status === 429 || status === 408;
function keyRefused(status, body) {
  if (waitable(status) || !body || typeof body !== "object") return false;
  if (AGAIN.has(String(body.error || "").toLowerCase())) return true;
  if (status === 401 && !body.error) return true;   // Square, in either of its shapes
  return Array.isArray(body.errors) && body.errors.some(e => /^(ACCESS_TOKEN_REVOKED|ACCESS_TOKEN_EXPIRED|UNAUTHORIZED|INVALID_GRANT)$/i.test(String((e && e.code) || "")));
}

// { ok, fresh } or { ok: false, why: "refused" | "unrenewed" | "outage", status, retryAfter }
async function askProvider(O, providerKey, refreshToken) {
  const { values } = oauthEnv(providerKey, O.ENV_VARS);
  const spec = O.tokenRequest(providerKey, { refreshToken, clientId: values.clientId, clientSecret: values.clientSecret, apiBase: values.apiBase });
  let r, body;
  try {
    r = await fetch(tokenEndpoint(spec.url), { method: "POST", body: spec.body, signal: AbortSignal.timeout(ASK_MS),
      headers: { ...spec.headers, ...(spec.basic ? { Authorization: "Basic " + Buffer.from(spec.basic).toString("base64") } : {}) } });
    body = await r.json().catch(e => { if (e && /abort|timeout/i.test(`${e.name} ${e.message}`)) throw e; return null; });
  } catch (e) {
    console.error(`[sign-in] ${providerKey} didn't answer a renewal (${(e && e.name) || "error"})`);
    return { ok: false, why: "outage", status: null };
  }
  const fresh = r.ok && body ? O.readTokens(body) : null;
  if (fresh) return { ok: true, fresh };
  console.error(`[sign-in] ${providerKey} answered a renewal with ${r.status}`);
  if (keyRefused(r.status, body)) return { ok: false, why: "refused", status: r.status };
  if (r.status >= 400 && !waitable(r.status)) return { ok: false, why: "unrenewed", status: r.status };
  return { ok: false, why: "outage", status: r.status, retryAfter: require("../org/apiCheck").retryAfterDate(r.headers.get("retry-after")) };
}

/**
 * A sign-in that works now: { ok: true, accessToken, refreshed }, or { ok: false, why }:
 *   "gone"        closed, or another company was connected in its place      "unreadable"  the stored keys don't open
 *   "no_key"      nothing to renew with        "refused"  the provider no longer takes the key: connect it again
 *   "unrenewed"   it answered, and not with a new key or a reason that is the person's: connecting again is what's left to try
 *   "outage"      the provider isn't answering: wait and try again (`retryAfter` when it said how long)
 * `force`: the access key the provider just refused, or true when the caller only has the copy it read (`seen`). A sign-in
 * somebody else renewed since is used as it is.
 */
// The sales desk's own mailbox (kind "sales", FIX-317) belongs to no organization: its row is found by id alone, and its keys are
// sealed with the word "sales".
async function signInNow({ query }, { kind, id, orgId, providerKey, force = false, seen = null, realmId = null }) {
  const table = TABLES[kind], O = await import("../../shared/oauth.js"), { openBag, sealBag } = await import("../../shared/secretBox.js");
  if (!table) throw new Error(`no table for a ${kind} sign-in`);
  const own = kind === "sales", thisRow = own ? "id=?" : "id=? AND org_id=?", me = own ? [id] : [id, orgId], aad = own ? "sales" : orgId;
  const giveUp = Date.now() + WAIT_MS;
  for (;;) {
    const [row] = await query(`SELECT credentials_sealed, token_expires_at${kind === "bookkeeping" ? ", realm_id" : ""} FROM ${table} WHERE ${thisRow} AND status <> 'disconnected'`, me);
    if (!row || !row.credentials_sealed) return { ok: false, why: "gone" };
    if (realmId && row.realm_id && String(row.realm_id) !== String(realmId)) return { ok: false, why: "gone" };
    let bag;
    try { bag = openBag(row.credentials_sealed, { aad }); } catch { return { ok: false, why: "unreadable" }; }
    const stale = O.needsRefresh(row.token_expires_at ? new Date(row.token_expires_at).toISOString() : null, new Date().toISOString());
    const refusedOne = typeof force === "string" ? bag.accessToken === force : force === true && (!seen || row.credentials_sealed === seen);
    if (!stale && !refusedOne) return { ok: true, accessToken: bag.accessToken, refreshed: false };
    if (!bag.refreshToken) return { ok: false, why: "no_key" };

    const claim = randomHex(20);
    const mine = await query(`UPDATE ${table} SET renew_claim=?, renew_claim_until=NOW() + INTERVAL '${CLAIM_SECONDS} seconds'
      WHERE ${thisRow} AND status <> 'disconnected' AND credentials_sealed=? AND (renew_claim_until IS NULL OR renew_claim_until < NOW()) RETURNING id`, [claim, ...me, row.credentials_sealed]);
    if (!mine.length) {
      if (Date.now() > giveUp) return { ok: false, why: "outage", status: null };
      await pause(LOOK_MS);
      continue;
    }
    const letGo = () => query(`UPDATE ${table} SET renew_claim=NULL, renew_claim_until=NULL WHERE id=? AND renew_claim=? RETURNING id`, [id, claim]).catch(() => []);
    const got = await askProvider(O, providerKey, bag.refreshToken).catch(async e => { await letGo(); throw e; });
    if (!got.ok) {
      await letGo();
      // Connected again, or renewed by a server that doesn't know this rule yet, while the old key was being refused.
      const [now] = await query(`SELECT credentials_sealed FROM ${table} WHERE ${thisRow} AND status <> 'disconnected'`, me);
      if (got.why !== "outage" && now && now.credentials_sealed && now.credentials_sealed !== row.credentials_sealed && Date.now() < giveUp) continue;
      return got;
    }
    // The provider may have retired the old key already, so the new one is saved whatever it takes, before anybody uses it.
    const fresh = got.fresh, sealed = sealBag({ accessToken: fresh.accessToken, refreshToken: fresh.refreshToken || bag.refreshToken, scope: fresh.scope || bag.scope || null }, { aad });
    const expiresAt = fresh.expiresInSeconds ? new Date(Date.now() + fresh.expiresInSeconds * 1000).toISOString() : null;
    let kept = null;
    for (let i = 0; kept === null; i++) {
      try {
        kept = await query(`UPDATE ${table} SET credentials_sealed=?, token_expires_at=?, renew_claim=NULL, renew_claim_until=NULL, updated_at=NOW()
          WHERE ${thisRow} AND status <> 'disconnected' AND credentials_sealed=? RETURNING id`, [sealed, expiresAt, ...me, row.credentials_sealed]);
      } catch (e) {
        if (i >= 5) { console.error(`[sign-in] a renewed ${providerKey} sign-in couldn't be saved:`, e.message); throw e; }
        await pause(200 * 2 ** i);
      }
    }
    if (kept.length) return { ok: true, accessToken: fresh.accessToken, refreshed: true };
    force = false;   // closed or connected again meanwhile: what is on the row now is the answer
  }
}

module.exports = { signInNow, keyRefused, TABLES, ASK_MS, CLAIM_SECONDS };
