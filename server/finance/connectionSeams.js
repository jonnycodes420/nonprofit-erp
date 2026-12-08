// server/finance/connectionSeams.js — what the connection and bookkeeping routes share: the two lazy
// modules (shared/bookkeeping.js, shared/oauth.js), the signed state, the sealer,
// QuickBooks's engine and Intuit's revoke.
//
// SPLIT-4: moved VERBATIM from routes/finance.js. Nothing in it changed.
//
// It registers no route: routes/finance.js mounts it first, and hands back what
// the route families read (it holds what two of them share).
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") and splitText("routes/finance.js") (scripts/lib/readSource.js).

function mount(ctx) {
const {
  query,
} = ctx;

// ── FIN-1 · THE BOOKKEEPER'S EXPORT, IN THE SHAPE THEIR TOOL WANTS ───────
// ═══════════════════════════════════════════════════════════════════════════
//  INT-2 · SENDING TO THE ACCOUNTING SYSTEM
// ═══════════════════════════════════════════════════════════════════════════
//
// Steward knows every gift; QuickBooks needs DEPOSITS. shared/bookkeeping.js
// turns the first into the second and refuses any deposit whose lines do not
// foot to what arrived in the bank, in cents. These routes are the connection,
// the mapping, the send and the monthly agreement.
//
// THE SEND IS IDEMPOTENT BY PAYOUT, and the guarantee is Steward's own ledger
// rather than the vendor's good manners: one row per (org, vendor, payout),
// claimed BEFORE the call and kept afterwards whatever happened. Two deposits
// for one payout doubles a nonprofit's recorded revenue in its own books,
// which is worse than sending nothing at all.
//
// THE EXPORT STAYS. FIN-1's QuickBooks-ready and Xero-ready CSV is the
// fallback and is untouched below, and disconnecting deletes nothing in the
// accounting system: what was sent was sent, and Steward has no business
// reaching back into somebody's books to tidy up after itself.
const bookkeepingMod = () => import("../../shared/bookkeeping.js");

// ═══════════════════════════════════════════════════════════════════════════
//  INT-OAUTH · THE CONNECT BUTTONS ACTUALLY CONNECT
// ═══════════════════════════════════════════════════════════════════════════
//
// One flow for every provider, from shared/oauth.js: start, callback, refresh,
// disconnect. Owner or admin only, because connecting an accounting system is
// handing somebody write access to the books.
//
// WHAT NEVER HAPPENS HERE. A secret is never logged, never returned to the
// browser and never stored unsealed: shared/secretBox.js has no plaintext path
// and throws without a key, which becomes a typed 503 and writes nothing. The
// authorize URL is built from the registry's scopes, so a request cannot widen
// what is asked for. And the callback verifies the signed state against the
// SIGNED-IN admin before it stores anything.
const oauthMod = () => import("../../shared/oauth.js");

// The signed state, the env lookup and the mailbox address are shared with the
// sales mailbox (SALES-1): server/shared/oauthFlow.js.
const { signState, stateMatches, oauthEnv, mailboxAddress } = require("../shared/oauthFlow");

// The sealer, with its no-plaintext rule intact: a missing key is a refusal,
// never a fallback. The org is the AAD, which is what makes a blob copied
// between tenants fail to open.
async function sealTokens(orgId, tokens) {
  const { sealBag } = await import("../../shared/secretBox.js");
  return sealBag({ accessToken: tokens.accessToken, refreshToken: tokens.refreshToken,
                   scope: tokens.scope || null }, { aad: orgId });
}

// ═══════════════════════════════════════════════════════════════════════════
//  PARITY-2 Part 5 · QUICKBOOKS ONLINE SYNC
// ═══════════════════════════════════════════════════════════════════════════
//
// The connection is INT-OAUTH's (Intuit, accounting scope only); these routes
// are what it is for: the mapping, chosen from the company's own chart of
// accounts; the Pending list; and Sync, Sync all, Skip and Retry. The engine
// is qboSync.js. NOTHING IS SENT UNTIL A PERSON PRESSES SYNC, unless the
// organisation's admin turned on auto-sync, which runs the same engine on the
// hourly tick as `system:qbo/auto-sync`.
//
// Every route answers only for the caller's org and takes no row id in its
// path: there is one live QuickBooks connection per org, and gift ids in a
// body are filtered by org inside the engine's own query.
const qboSyncMod = () => require("../qbo/qboSync");

// Disconnecting stops the sending and DELETES NOTHING, in Steward or in the
// accounting system. What was sent was sent.
// PARITY-2 Part 5: DISCONNECTING QUICKBOOKS ALSO TELLS INTUIT. The refresh
// token is revoked at Intuit's revoke endpoint before Steward forgets it, so a
// copy of it anywhere is worthless. Best effort: a revoke Intuit does not
// answer still disconnects, because keeping a token somebody asked to drop is
// the worse failure. Nothing is logged but the outcome.
async function revokeIntuit(orgId) {
  try {
    const [c] = await query(`SELECT credentials_sealed FROM bookkeeping_connections
                              WHERE org_id=? AND vendor='quickbooks' AND status <> 'disconnected'`, [orgId]);
    if (!c || !c.credentials_sealed) return;
    const { openBag } = await import("../../shared/secretBox.js");
    const bag = openBag(c.credentials_sealed, { aad: orgId });
    const O = await oauthMod();
    const { values } = oauthEnv("intuit", O.ENV_VARS);
    const token = bag.refreshToken || bag.accessToken;
    if (!token || !values.clientId || !values.clientSecret) return;
    const r = await fetch(process.env.INTUIT_REVOKE_URL || "https://developer.api.intuit.com/v2/oauth2/tokens/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json",
                 Authorization: "Basic " + Buffer.from(`${values.clientId}:${values.clientSecret}`).toString("base64") },
      body: JSON.stringify({ token }), signal: AbortSignal.timeout(15000) });
    if (!r.ok) console.error(`[oauth] intuit revoke answered ${r.status}`);
  } catch (e) { console.error("[oauth] intuit revoke failed:", e.message); }
}
return { bookkeepingMod, mailboxAddress, oauthEnv, oauthMod, qboSyncMod, revokeIntuit, sealTokens, signState, stateMatches };
}

module.exports = {
  mount,
};
