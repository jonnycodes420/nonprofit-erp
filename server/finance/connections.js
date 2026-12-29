// server/finance/connections.js — the Connect buttons (OAuth start, callback, complete, refresh,
// disconnect, the Xero tenant) and the staff mailbox (its health, pause, never-log,
// forget and sync).
//
// SPLIT-4: moved VERBATIM from routes/finance.js. Nothing in it changed.
//
// routes/finance.js mounts it: its router sits inside finance.js's r0 at the place
// its routes held in the one file, so Express tries them in the same order.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") and splitText("routes/finance.js") (scripts/lib/readSource.js).
const express = require("express");
const { newId } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex
const { tokenEndpoint } = require("../shared/oauthFlow");   // CONNECT-3: the token swap's local-test seam
const DOORS = require("../core/mailboxDoors");   // FIX-186, FIX-195: who may keep a mailbox connected, and when it sleeps

const routers = {
  r0: express.Router(),
};

// CONNECT-2: the one token seam, published so the giving-source runner
// (server.js syncSource) renews an OAuth Square token the same way.
let sharedAccessTokenFor = null;

function mount(ctx) {
const {
  actor, checkWriteAccess, crypto, mailboxAccessToken, mailboxAddress, oauthEnv, oauthMod, orgToday, orgTz,
  qboSyncMod, query, requireAdmin, requireAuth, revokeIntuit, run, sealTokens, signState, stateMatches,
  syncCalendar, syncMailbox, wrap, writeAuditLog,
} = ctx;
let app = routers.r0;
const emailMarketingMod = () => import("../../shared/emailMarketing.js");
const mailboxMod = () => import("../../shared/mailboxLog.js");
// INT-BUILD-1 — the calendar's decision, the note reader, and the one place
// every figure is computed (so the profile's year and the Reports grid cannot
// disagree with the drawer behind them).
const calendarMod = () => import("../../shared/calendarLog.js");
const meetingNoteMod = () => import("../../shared/meetingNote.js");
const figureSources = require("../figures");

// WHAT IS CONFIGURED, WITHOUT PRINTING ANY OF IT. The Connections screen asks
// this so a Connect button can say "waiting on Intuit's review" instead of
// opening a page nobody can complete. It answers with booleans and variable
// NAMES, never a value, never a prefix of one.
require("../connections/publicList").mount(app, { wrap });   // HONEST-2 item 2: the site's list, in Settings' three groups
app.get("/oauth/status", requireAuth, wrap(async (req, res) => {
  const O = await oauthMod();
  const out = {};
  for (const key of O.PROVIDER_KEYS) {
    const { values, names } = oauthEnv(key, O.ENV_VARS);
    const missing = Object.entries(names)
      .filter(([k]) => k === "clientId" || k === "clientSecret" || k === "redirectUri")
      .filter(([k]) => !values[k]).map(([, name]) => name);
    // FIX-22: a provider held back (Xero, until its scopes are right) is not
    // ready whatever is configured, and says only that.
    if (O.PROVIDERS[key].held) {
      out[key] = { label: O.PROVIDERS[key].label, kind: O.PROVIDERS[key].kind, ready: false, held: true, missing: [],
        scopes: O.PROVIDERS[key].scopes, note: null, sentence: O.PROVIDERS[key].held };
      continue;
    }
    out[key] = {
      label: O.PROVIDERS[key].label, kind: O.PROVIDERS[key].kind,
      ready: missing.length === 0, missing,
      scopes: O.PROVIDERS[key].scopes,
      // INT-PROD-1: Intuit approved the app, so its "Sandbox until Intuit's
      // review is finished" note is only true while INTUIT_API_BASE points at
      // the sandbox.
      note: key === "intuit" && qboSyncMod().environment() === "production" ? null : (O.PROVIDERS[key].sandboxNote || null),
      // FIX-10 D — `missing` still carries the variable NAMES, because the
      // admin check and the ops report are what that list is for. The
      // SENTENCE is what a customer reads on Connections, and it names
      // nothing she cannot act on.
      sentence: missing.length
        ? O.providerUnavailableSentence(O.PROVIDERS[key].label)
        // INT-3 — A PROVIDER WITH NO SCOPES NEEDS ITS OWN SENTENCE. Mailchimp
        // grants a whole account and offers nothing narrower, so "Steward will
        // ask Mailchimp for 0 scopes and nothing else" told an organisation the
        // opposite of the truth about what it was about to approve.
        : O.PROVIDERS[key].scopeSentence
          ? `Ready. ${O.PROVIDERS[key].scopeSentence}`
          : `Ready. Steward will ask ${O.PROVIDERS[key].label} for ${O.PROVIDERS[key].scopes.length} ${O.PROVIDERS[key].scopes.length === 1 ? "permission" : "permissions"} and nothing else.`,
    };
  }
  // PayPal is not an OAuth provider here, and the card says why rather than
  // offering a button that opens a page nobody can complete.
  out.paypal = { label: "PayPal", kind: "source", ready: false, missing: [],
    // FIX-10 D — the action leads, and `why` is what the card's disclosure
    // reveals. One sentence used to carry both and led with the reason.
    waiting: true, sentence: O.PAYPAL_ACTION, why: O.PAYPAL_WHY,
    // INT-OAUTH item 5 — whether the webhook id is set, WITHOUT printing it.
    webhookConfigured: !!process.env.PAYPAL_WEBHOOK_ID };
  res.json({ providers: out,
    definition: "Which connections Steward can open a consent screen for right now. Steward never shows a secret; this says only whether one is set." });
}));

// START. Mints the state, keeps the PKCE verifier, and hands back the URL for
// the browser to visit. A GET that WRITES one short-lived row is the exception
// the rule allows for: nothing about the organisation changes, and the row is
// the anti-forgery token itself.
// ── INT-4 · WHO MAY START AND FINISH A HANDSHAKE ───────────────────────────
// An org connection (Xero, Square, Mailchimp) is the organisation's, so it
// takes an owner or admin. A MAILBOX is not: it is one person's own inbox, her
// own consent and her own switch to turn off, and requiring an admin to connect
// it would be both wrong and useless, because the admin cannot pass Google's
// consent screen as her anyway. So the wall moves rather than disappearing: for
// a mailbox provider the caller must be a signed-in user, and every row written
// is keyed to that user id.
function requireAdminUnlessMailbox(req, res, next) {
  let kind = null;
  try { kind = PROVIDER_KIND[String(req.params.provider || "")] || null; } catch { kind = null; }
  if (kind === "mailbox") return next();
  return requireAdmin(req, res, next);
}
// Filled at mount from the registry, so a new provider is one entry there.
const PROVIDER_KIND = {};
import("../../shared/oauth.js").then(O => {
  for (const k of O.PROVIDER_KEYS) PROVIDER_KIND[k] = O.PROVIDERS[k].kind;
}).catch(() => {});

app.post("/oauth/:provider/start", requireAuth, requireAdminUnlessMailbox, checkWriteAccess, wrap(async (req, res) => {
  const O = await oauthMod();
  const key = O.providerKeyOf(String(req.params.provider || ""));
  if (!O.isProvider(key)) return res.status(404).json({ error: "unknown_provider" });
  if (O.PROVIDERS[key].held) return res.status(503).json({ error: "not_available", sentence: O.PROVIDERS[key].held });
  // PARITY-2 Part 5: QuickBooks opens only where the founder turned it on.
  // Intuit approved the app on 7 Oct 2026 (INT-PROD-1); the switch stays per
  // organization until QuickBooks is offered to everyone.
  if (key === "intuit") {
    const [o] = await query("SELECT qbo_sync_enabled FROM orgs WHERE id=?", [req.user.orgId]);
    if (!o || o.qbo_sync_enabled !== true)
      return res.status(403).json({ error: "qbo_not_enabled",
        sentence: "QuickBooks sync is not turned on for this organization yet. The bookkeeper file on this page works without it." });
  }
  const { values, names } = oauthEnv(key, O.ENV_VARS);
  if (!values.clientId || !values.clientSecret || !values.redirectUri) {
    return res.status(503).json({ error: "not_configured",
      missing: Object.entries(names).filter(([k]) => ["clientId", "clientSecret", "redirectUri"].includes(k))
        .filter(([k]) => !values[k]).map(([, n]) => n),
      sentence: O.providerUnavailableSentence(O.PROVIDERS[key].label) });
  }
  // INT-BUILD-1 Part 0 — a demo org shows the buttons and connects nothing.
  // HONEST-2 item 1: nothing at all, so a demo card's "connecting is off in the demo" is true of every provider.
  {
    const ML = await mailboxMod();
    const [org] = await query("SELECT id, org_kind FROM orgs WHERE id=?", [req.user.orgId]);
    if (ML.isDemoMailboxOrg(org))
      return res.status(409).json({ error: "demo_org", sentence: O.PROVIDERS[key].kind === "mailbox" ? ML.DEMO_CONNECT_SENTENCE
        : `In the demo, connecting is turned off. In your own account this connects ${O.PROVIDERS[key].label}.` });
  }
  if (O.PROVIDERS[key].kind === "mailbox" && await DOORS.refuseAsleep({ query }, req, res, "connect")) return;
  const nonce = crypto.randomBytes(16).toString("base64url");
  const raw = O.encodeState({ orgId: req.user.orgId, userId: req.user.userId, nonce });
  const state = `${raw}.${signState(raw)}`;
  const verifier = O.PROVIDERS[key].pkce ? crypto.randomBytes(48).toString("base64url") : null;
  const challenge = verifier ? crypto.createHash("sha256").update(verifier).digest("base64url") : null;
  await run(
    `INSERT INTO oauth_states (state,org_id,user_id,provider,code_verifier,redirect_uri,expires_at)
     VALUES (?,?,?,?,?,?, NOW() + INTERVAL '15 minutes')`,
    [state, req.user.orgId, req.user.userId, key, verifier, values.redirectUri]);
  res.json({ url: O.authorizeUrl(key, { clientId: values.clientId, redirectUri: values.redirectUri,
    state, codeChallenge: challenge, apiBase: values.apiBase }), provider: key,
    sentence: `You will be asked to approve ${O.PROVIDERS[key].scopes.length} ${O.PROVIDERS[key].scopes.length === 1 ? "permission" : "permissions"} and nothing else.` });
}));

// THE LANDING, AND WHY IT IS NOT WHERE THE TOKEN IS STORED.
//
// A provider's redirect is a top-level browser navigation. It carries no
// Authorization header, so it cannot be an authenticated route, and it is a
// GET, so by the standing rule it may not write. Both problems have the same
// answer: the provider lands the person on the APP, the app shows them what is
// happening, and the app finishes the job with an authenticated POST carrying
// the code. That also makes the signed-in-admin wall below mean something,
// because by then there is a signed-in admin to check against.
//
// This route exists only for a redirect URI registered against the API host by
// mistake or by a provider that insists on it. It reads nothing and writes
// nothing; it forwards the query to the app and stops.
app.get("/oauth/:provider/callback", wrap(async (req, res) => {
  const O = await oauthMod();
  const key = O.providerKeyOf(String(req.params.provider || ""));
  if (!O.isProvider(key)) return res.status(404).json({ error: "unknown_provider" });
  res.redirect(302, require("../shared/publicUrl").oauthLandingUrl(key, req.query));
}));

// COMPLETE. The app sends the code and the state back here, signed in.
// Nothing is stored until the state verifies AGAINST THE SIGNED-IN ADMIN: a
// forged, copied or stale callback writes no token.
app.post("/oauth/:provider/complete", requireAuth, requireAdminUnlessMailbox, checkWriteAccess, wrap(async (req, res) => {
  const O = await oauthMod();
  const key = O.providerKeyOf(String(req.params.provider || ""));
  if (!O.isProvider(key)) return res.status(404).json({ error: "unknown_provider" });

  const state = String(req.body?.state || "");
  const [raw, sig] = state.split(".");
  const refuse = (reason, sentence) => res.status(400).json({ error: reason, sentence });
  if (!raw || !sig || !stateMatches(raw, sig))
    return refuse("bad_state", "That sign-in did not come from Steward. Nothing was connected.");
  const claim = O.decodeState(raw);
  if (!claim) return refuse("bad_state", "That sign-in did not come from Steward. Nothing was connected.");
  // THE WALL: the state names an org and an admin, and the person standing
  // here must be that admin of that org.
  if (claim.orgId !== req.user.orgId || claim.userId !== req.user.userId)
    return refuse("state_mismatch", "That sign-in was started by somebody else, or for a different organization. Nothing was connected.");

  // FIX-195: archived while Google's or Microsoft's page was open. Nothing is asked of them, and nothing is connected.
  if (O.PROVIDERS[key].kind === "mailbox" && await DOORS.refuseAsleep({ query }, req, res, "connect")) return;

  // Single use, and only if we issued it. The UPDATE is the claim: a second
  // callback with the same state changes no rows and is refused.
  const claimed = await query(
    `UPDATE oauth_states SET used_at=NOW() WHERE state=? AND org_id=? AND provider=?
       AND used_at IS NULL AND expires_at > NOW() RETURNING code_verifier, redirect_uri`,
    [state, req.user.orgId, key]);
  if (!claimed.length)
    return refuse("state_spent", "That sign-in has already been used or has expired. Start again and it will take a moment.");

  const code = String(req.body?.code || "");
  if (!code) return refuse("no_code", "The provider did not send a code back. Nothing was connected.");

  const { values } = oauthEnv(key, O.ENV_VARS);
  const reqSpec = O.tokenRequest(key, { code, redirectUri: claimed[0].redirect_uri || values.redirectUri,
    clientId: values.clientId, clientSecret: values.clientSecret, codeVerifier: claimed[0].code_verifier, apiBase: values.apiBase });
  let tokens = null;
  try {
    const r = await fetch(tokenEndpoint(reqSpec.url), { method: "POST",
      headers: { ...reqSpec.headers,
        ...(reqSpec.basic ? { Authorization: "Basic " + Buffer.from(reqSpec.basic).toString("base64") } : {}) },
      body: reqSpec.body });
    const body = await r.json().catch(() => ({}));
    // FIX-10 D — the STATUS CODE goes to the console; the customer reads the
    // provider's own words or a plain phrase. "Square refused to finish the
    // connection: the provider answered 502" put an HTTP code on her screen.
    if (!r.ok) {
      console.error(`[oauth] ${key} token endpoint answered ${r.status}`);
      throw new Error(O.providerErrorText(body, { secrets: [values.clientSecret, values.clientId] }));
    }
    tokens = O.readTokens(body);
    if (!tokens) throw new Error("the provider sent no access token");
  } catch (e) {
    // The message may quote the provider; it never quotes a secret, because
    // the only secrets in this request are in headers we built and did not log.
    console.error(`[oauth] ${key} token exchange failed:`, e.message);
    return res.status(502).json({ error: "exchange_failed",
      sentence: `${O.PROVIDERS[key].label} refused to finish the connection: ${e.message}. Nothing was connected.` });
  }

  // FIX-195: archived during that exchange. What came back is dropped, and nothing is stored.
  if (O.PROVIDERS[key].kind === "mailbox" && await DOORS.refuseAsleep({ query }, req, res, "connect")) return;

  const sealed = await sealTokens(req.user.orgId, tokens);
  const expiresAt = tokens.expiresInSeconds
    ? new Date(Date.now() + tokens.expiresInSeconds * 1000).toISOString() : null;
  const who = actor(req);
  const account = key === "intuit" ? String(req.body?.realmId || "") || null : (tokens.merchantId || null);

  const vendorKey = O.vendorKeyOf(key);
  // ── INT-3 — THE EMAIL TOOL'S OWN ROW ────────────────────────────────────
  // A third kind, and its own table, because a mailing list is not a giving
  // source and must not become one more thing the money figures exclude.
  //
  // MAILCHIMP'S DATA CENTRE IS LEARNED HERE, ONCE. Every later call goes to
  // `https://<prefix>.api.mailchimp.com`, and the prefix is a property of the
  // ACCOUNT, not of Steward. Asking for it after the exchange is the only way
  // to know it; hardcoding one works for the first customer and fails for the
  // second.
  // ── INT-4 · A MAILBOX ROW IS KEYED TO THE PERSON ─────────────────────────
  // The signed state already proved this is the same signed-in user who
  // started the flow; that user id is what the row is written against, so one
  // person's consent can never land on another person's record even inside one
  // organisation. The address comes from the provider, never from the browser.
  if (O.PROVIDERS[key].kind === "mailbox") {
    const who_ = actor(req);
    const address = await mailboxAddress(key, tokens.accessToken);
    if (!address) {
      return res.status(502).json({ error: "address_unknown",
        sentence: `${O.PROVIDERS[key].label} approved the connection but would not say which mailbox it is, so Steward cannot tell whose it is. Try connecting again.` });
    }
    // INT-BUILD-1 — did this consent include the calendar? Read from what the
    // provider says it granted, never assumed from what was asked: a person
    // can untick the calendar on Google's screen and still connect mail.
    const CL = await import("../../shared/calendarLog.js");
    const calendarOk = CL.calendarGranted(key, tokens.scope);
    if (await DOORS.refuseAsleep({ query }, req, res, "connect")) return;   // FIX-195: or while the address was asked for
    await run(
      `INSERT INTO mailbox_connections
         (id,org_id,user_id,provider,address,status,credentials_sealed,token_expires_at,calendar_granted,created_by,created_by_name)
       VALUES (?,?,?,?,?, 'active', ?,?,?,?,?)
       ON CONFLICT (user_id, provider) WHERE status <> 'disconnected'
       DO UPDATE SET address=EXCLUDED.address, credentials_sealed=EXCLUDED.credentials_sealed,
                     token_expires_at=EXCLUDED.token_expires_at, calendar_granted=EXCLUDED.calendar_granted,
                     status='active', last_error=NULL, last_error_at=NULL, updated_at=NOW()`,
      [newId("mbx"), req.user.orgId, req.user.userId, key, address, sealed, expiresAt,
       calendarOk, who_.id, who_.name]);
    await writeAuditLog(req.user.orgId, who_.id, who_.name, "mailbox_connected", "mailbox", key, {}).catch(() => {});
    const ML = await mailboxMod();
    // FIX-34: each API this connection needs is asked one cheap question now,
    // so a switched-off API is named on the card instead of a silent nothing.
    const [made] = await query(`SELECT * FROM mailbox_connections WHERE user_id=? AND org_id=? AND provider=? AND status='active'`,
      [req.user.userId, req.user.orgId, key]);
    const apis = made ? await runApiCheck(made).catch(() => null) : null;
    const apiRefused = (apis || []).filter(a => a.ok === false).map(a => a.sentence);
    // SCALE-2 · THE FIRST READ IS A BACKGROUND JOB (routes/jobs.js
    // mailboxFirstRead), so the answer never waits on a big mailbox. The card
    // shows how far it has got until it finishes.
    let reading = false;
    if (made) {
      await run(`UPDATE mailbox_connections SET read_progress=0 WHERE id=?`, [made.id]);
      reading = !!(await require("../jobs/jobQueue").enqueue({ name: "mailboxFirstRead", orgId: req.user.orgId,
        key: "mailboxFirstRead:" + made.id, payload: { connectionId: made.id }, priority: 2 }).catch(e => {
          console.error("[mailbox] first read not queued:", e.message); return null; }));
      if (!reading) await run(`UPDATE mailbox_connections SET read_progress=NULL WHERE id=? AND NOT EXISTS
        (SELECT 1 FROM job_queue WHERE key=? AND status IN ('waiting','running'))`, [made.id, "mailboxFirstRead:" + made.id]);
    }
    return res.json({ ok: true, provider: key, account: address, needsTenantChoice: false, tenants: null,
      calendarGranted: calendarOk, firstSync: false, reading, apis, moment: await connectedMoment(key, req.user.orgId, who_),
      sentence: `${address} is connected, and Steward holds the permission encrypted. ${ML.FIELDS_SENTENCE}`
        + (apiRefused.length ? " " + apiRefused.join(" ") : "")
        + (calendarOk ? "" : " The calendar was not included, so meetings will not appear until you add it.") });
  }
  if (O.PROVIDERS[key].kind === "email") {
    let prefix = null, accountName = null;
    if (O.PROVIDERS[key].metadataUrl) {
      const meta = await mailchimpMetadata(O.PROVIDERS[key].metadataUrl, tokens.accessToken);
      if (!meta) {
        return res.status(502).json({ error: "metadata_failed",
          sentence: `${O.PROVIDERS[key].label} approved the connection but would not say which data center the account is in, so Steward cannot call it yet. Try connecting again.` });
      }
      prefix = meta.dc; accountName = meta.accountName;
    }
    // The webhook secret lives IN the URL because that is the only
    // verification Mailchimp offers. It is per org, per connection, and it is
    // never returned to the browser: the screen is told the webhook is set, not
    // what it is.
    const webhookSecret = crypto.randomBytes(24).toString("base64url");
    await run(
      `INSERT INTO email_marketing_connections
         (id,org_id,provider,status,credentials_sealed,server_prefix,account_name,
          webhook_secret,token_expires_at,created_by,created_by_name)
       VALUES (?,?,?, 'active', ?,?,?,?,?,?,?)
       ON CONFLICT (org_id, provider) WHERE status <> 'disconnected'
       DO UPDATE SET status='active', credentials_sealed=EXCLUDED.credentials_sealed,
                     server_prefix=EXCLUDED.server_prefix, account_name=EXCLUDED.account_name,
                     token_expires_at=EXCLUDED.token_expires_at,
                     last_error=NULL, last_error_at=NULL, updated_at=NOW()`,
      [newId("emc"), req.user.orgId, vendorKey, sealed, prefix, accountName,
       webhookSecret, expiresAt, who.id, who.name]);
    await writeAuditLog(req.user.orgId, who.id, who.name, "oauth_connected", "connection", key, {}).catch(() => {});
    const EM = await emailMarketingMod();
    return res.json({ ok: true, provider: key, account: accountName, needsTenantChoice: false, tenants: null,
      needsMapping: true, moment: await connectedMoment(key, req.user.orgId, who),
      sentence: `${O.PROVIDERS[key].label} is connected and Steward holds the token encrypted. Nothing is sent to it until you choose which ${EM.audienceNoun(vendorKey)} to keep in step.` });
  }
  if (O.PROVIDERS[key].kind === "bookkeeping") {
    // FIX-20: a reconnect that lands on a DIFFERENT company keeps the mapping
    // but marks which company it was chosen in (when it does not say), so
    // qboSync.readMapping refuses to post this company's gifts to the other
    // company's account numbers.
    await run(`UPDATE bookkeeping_connections
                  SET mapping = jsonb_set(mapping, '{qbo,realmId}', to_jsonb(realm_id::text))
                WHERE org_id=? AND vendor=? AND status <> 'disconnected' AND realm_id IS NOT NULL
                  AND realm_id IS DISTINCT FROM ? AND mapping->'qbo' IS NOT NULL AND mapping->'qbo'->'realmId' IS NULL`,
      [req.user.orgId, vendorKey, account]);
    // FIX-34 Q: AUTO-SYNC STARTS OFF ON EVERY NEW CONNECTION. A connect is
    // not consent to send; turning auto-sync on is a separate, later choice,
    // and it cannot be made until every fund is mapped.
    if (vendorKey === "quickbooks") await run("UPDATE orgs SET qbo_auto_sync=false WHERE id=?", [req.user.orgId]);
    // BOOKS-1 item 5: the same company connected again keeps its accounts and the day Pending starts from, so it picks
    // up where it left off. Another company finds no row here and starts with nothing.
    const before = vendorKey === "quickbooks" ? await qboSyncMod().lastMapping(query, req.user.orgId, account) : {};
    await run(
      `INSERT INTO bookkeeping_connections (id,org_id,vendor,status,realm_id,credentials_sealed,token_expires_at,
                                            mapping,connected_by,connected_by_name,created_by,created_by_name,signed_in_at)
       VALUES (?,?,?, 'active', ?, ?, ?, ?::jsonb, ?,?,?,?, NOW())
       ON CONFLICT (org_id, vendor) WHERE status <> 'disconnected'
       DO UPDATE SET status='active', company_name=CASE WHEN bookkeeping_connections.realm_id IS NOT DISTINCT FROM EXCLUDED.realm_id THEN bookkeeping_connections.company_name END,
                     realm_id=EXCLUDED.realm_id, credentials_sealed=EXCLUDED.credentials_sealed,
                     token_expires_at=EXCLUDED.token_expires_at, last_error=NULL, updated_at=NOW(), signed_in_at=NOW()`,
      [newId("bkc"), req.user.orgId, vendorKey, account, sealed, expiresAt, JSON.stringify(before),
       who.id, who.name, who.id, who.name]);
    if (vendorKey === "quickbooks") await require("../core/accountNames").learn(req.user.orgId);   // FIX-86 item 3
  } else {
    await run(
      `INSERT INTO giving_sources (id,org_id,provider,display_name,status,credentials_sealed,token_expires_at,
                                   provider_account_id,created_by,created_by_name)
       VALUES (?,?,?,?, 'active', ?, ?, ?, ?, ?)
       ON CONFLICT (org_id, provider) WHERE status <> 'disconnected'
       DO UPDATE SET status='active', credentials_sealed=EXCLUDED.credentials_sealed,
                     token_expires_at=EXCLUDED.token_expires_at,
                     provider_account_id=EXCLUDED.provider_account_id, last_error=NULL, updated_at=NOW()`,
      [newId("gsrc"), req.user.orgId, vendorKey, O.PROVIDERS[key].label, sealed, expiresAt,
       account, who.id, who.name]);
  }
  await writeAuditLog(req.user.orgId, who.id, who.name, "oauth_connected", "connection", key, {}).catch(() => {});

  // ── XERO'S SECOND QUESTION ────────────────────────────────────────────
  // A Xero login can hold several organisations, and consent does not say
  // which one. One is chosen for you; more than one is a question, never a
  // guess. Posting a deposit to the wrong Xero organisation is not a setting
  // somebody notices later, it is somebody else's books.
  let tenants = null;
  if (key === "xero") {
    tenants = await xeroTenants(tokens.accessToken);
    if (tenants && tenants.length === 1) {
      await run(`UPDATE bookkeeping_connections SET realm_id=?, updated_at=NOW() WHERE org_id=? AND vendor='xero' AND status <> 'disconnected'`,
        [tenants[0].id, req.user.orgId]);
    }
  }
  const needsTenantChoice = key === "xero" && (!tenants || tenants.length !== 1);
  res.json({ ok: true, provider: key, account, needsTenantChoice, tenants, moment: await connectedMoment(key, req.user.orgId, who),
    sentence: needsTenantChoice
      ? `${O.PROVIDERS[key].label} is connected. It holds ${tenants ? tenants.length : "several"} organizations, so choose which one Steward should post to before anything is sent.`
      : `${O.PROVIDERS[key].label} is connected. Steward asked for ${O.PROVIDERS[key].scopes.length} ${O.PROVIDERS[key].scopes.length === 1 ? "permission" : "permissions"} and holds the tokens encrypted.` });
}));

// The OAuth provider a stored vendor key came from: the reverse of
// `vendorKeyOf`, so the send path can ask for a token by the name it has.
function oauthKeyFor(vendor) {
  return String(vendor) === "quickbooks" ? "intuit" : String(vendor);
}

// FIX-74 item 5: a connection that just finished is marked as the org's first of that tool, or found to be
// a reconnect. The landing shows the moment at once, so it is stored as shown and never claimed again.
async function connectedMoment(providerKey, orgId, who) {
  const FC = require("../connections/firstConnection");
  const { toolOf } = await import("../../shared/firstConnection.js");
  const tool = toolOf(providerKey);
  if (!tool) return null;
  const first = await FC.markFirst(query, orgId, tool, who, { shown: true });
  return FC.momentFor(tool, first);
}


// ── INT-4 · WHOSE MAILBOX IS THIS ──────────────────────────────────────────

// ── INT-3 — WHICH DATA CENTRE THIS MAILCHIMP ACCOUNT LIVES IN ──────────────
// Returns null if Mailchimp could not be asked, which is a refusal rather than
// a guess: a wrong prefix is not a setting somebody fixes later, it is every
// subsequent call going to a host that knows nothing about this account.
async function mailchimpMetadata(url, accessToken) {
  try {
    const r = await fetch(url, {
      // Mailchimp's metadata endpoint wants this exact scheme word, not Bearer.
      headers: { Authorization: "OAuth " + accessToken, Accept: "application/json" } });
    if (!r.ok) { console.error(`[oauth] mailchimp metadata answered ${r.status}`); return null; }
    const body = await r.json();
    const dc = body && (body.dc || null);
    if (!dc) return null;
    return { dc: String(dc), accountName: body.accountname || body.login?.login_name || null };
  } catch (e) { console.error("[oauth] mailchimp metadata failed:", e.message); return null; }
}

// Which Xero organisations this consent covers. Returns null if Xero could not
// be asked, which is a reason to ASK the person rather than to pick for them.
async function xeroTenants(accessToken) {
  try {
    const r = await fetch("https://api.xero.com/connections",
      { headers: { Authorization: "Bearer " + accessToken, Accept: "application/json" } });
    if (!r.ok) return null;
    const body = await r.json();
    if (!Array.isArray(body)) return null;
    return body.map(t => ({ id: t.tenantId, name: t.tenantName || t.tenantId, type: t.tenantType || null }));
  } catch { return null; }
}

// THE ANSWER TO THAT QUESTION. The id is checked against Xero's own live list
// rather than taken from the browser: a tenant id typed into a request is not
// evidence that this consent covers it.
app.post("/oauth/xero/tenant", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [c] = await query(`SELECT * FROM bookkeeping_connections WHERE org_id=? AND vendor='xero' AND status <> 'disconnected'`, [orgId]);
  if (!c) return res.status(404).json({ error: "not_connected" });
  const token = await accessTokenFor(orgId, c, "xero");
  if (!token.ok) return res.status(token.status).json(token.body);
  const tenants = await xeroTenants(token.accessToken);
  if (!tenants) return res.status(502).json({ error: "xero_unreachable",
    sentence: "Xero did not answer when Steward asked which organizations this connection covers. Nothing was changed." });
  const wanted = String(req.body?.tenantId || "");
  const match = tenants.find(t => t.id === wanted);
  if (!match) return res.status(400).json({ error: "unknown_tenant", tenants,
    sentence: "That is not one of the organizations this Xero connection covers, so Steward did not choose it." });
  await run(`UPDATE bookkeeping_connections SET realm_id=?, updated_at=NOW() WHERE id=? AND org_id=?`, [match.id, c.id, orgId]);
  await writeAuditLog(orgId, actor(req).id, actor(req).name, "oauth_tenant_chosen", "connection", "xero",
    { tenantId: match.id, tenantName: match.name }).catch(() => {});
  res.json({ ok: true, tenantId: match.id, tenantName: match.name,
    sentence: `Steward will post to ${match.name}, and to no other Xero organization.` });
}));

// ── A LIVE ACCESS TOKEN, REFRESHED BEFORE IT EXPIRES ──────────────────────
// Every path that talks to a provider asks for the token here rather than
// reading the sealed blob itself. It refreshes with five minutes to spare,
// because a token that expires halfway through a send turns one deposit into a
// retry, and INT-2's whole safety model is about not retrying into a second
// deposit. A 401 from the provider is the other trigger, once: the caller
// passes `force` and gets a fresh token or a typed refusal.
//
// Nothing here is logged. The refusal a caller may show says the connection
// needs signing in again; it never says what was in the blob.
async function accessTokenFor(orgId, row, providerKey, { force = false } = {}) {
  const O = await oauthMod();
  const refuse = (status, error, sentence) => ({ ok: false, status, body: { error, sentence } });
  if (!row?.credentials_sealed)
    return refuse(409, "not_connected", `${O.PROVIDERS[providerKey].label} is not connected, so Steward has nothing to send with.`);
  let bag;
  try {
    const { openBag } = await import("../../shared/secretBox.js");
    bag = openBag(row.credentials_sealed, { aad: orgId });
  } catch {
    // A blob that will not open for THIS org is either a missing key or a row
    // that does not belong here. Either way it is a refusal, never a retry.
    return refuse(503, "credentials_unreadable",
      `Steward could not open the stored ${O.PROVIDERS[providerKey].label} credentials. Disconnect and connect again, and nothing already imported is affected.`);
  }
  const stale = force || O.needsRefresh(row.token_expires_at ? new Date(row.token_expires_at).toISOString() : null,
                                        new Date().toISOString());
  if (!stale) return { ok: true, accessToken: bag.accessToken };
  if (!bag.refreshToken)
    return refuse(409, "reauth_needed", `${O.PROVIDERS[providerKey].label} needs signing in again: this connection has no refresh token.`);

  const { values } = oauthEnv(providerKey, O.ENV_VARS);
  const spec = O.tokenRequest(providerKey, { refreshToken: bag.refreshToken,
    clientId: values.clientId, clientSecret: values.clientSecret, apiBase: values.apiBase });
  let fresh;
  try {
    const r = await fetch(tokenEndpoint(spec.url), { method: "POST",
      headers: { ...spec.headers,
        ...(spec.basic ? { Authorization: "Basic " + Buffer.from(spec.basic).toString("base64") } : {}) },
      body: spec.body });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) {
      console.error(`[oauth] ${providerKey} refresh endpoint answered ${r.status}`);
      throw new Error(O.providerErrorText(body, { secrets: [values.clientSecret, values.clientId] }));
    }
    fresh = O.readTokens(body);
    if (!fresh) throw new Error("the provider sent no access token");
  } catch (e) {
    console.error(`[oauth] ${providerKey} refresh failed:`, e.message);
    return refuse(409, "reauth_needed",
      `${O.PROVIDERS[providerKey].label} would not renew Steward's access: ${e.message}. Connect it again when you have a moment.`);
  }
  // A refresh usually ROTATES the refresh token, and losing the new one locks
  // the connection out at the next renewal, so the whole bag is re-sealed.
  const sealed = await sealTokens(orgId, { accessToken: fresh.accessToken,
    refreshToken: fresh.refreshToken || bag.refreshToken, scope: fresh.scope || bag.scope || null });
  const expiresAt = fresh.expiresInSeconds ? new Date(Date.now() + fresh.expiresInSeconds * 1000).toISOString() : null;
  // INT-3 — THREE KINDS, THREE TABLES. A refresh that writes the rotated token
  // to the wrong table changes no rows and fails silently: the next renewal
  // then presents a refresh token the provider has already retired, and the
  // connection locks itself out. The kind picks the table, once.
  const kind = O.PROVIDERS[providerKey].kind;
  // INT-4 — a mailbox row is keyed by USER, so its update is too. A rotated
  // Google refresh token written against the org would change no rows and the
  // connection would lock itself out at the next renewal.
  if (kind === "mailbox") {
    await run(
      `UPDATE mailbox_connections SET credentials_sealed=?, token_expires_at=?, updated_at=NOW()
        WHERE org_id=? AND provider=? AND status <> 'disconnected' AND user_id=?`,
      [sealed, expiresAt, orgId, providerKey, row.user_id]);
    return { ok: true, accessToken: fresh.accessToken, refreshed: true };
  }
  const sql = kind === "bookkeeping"
    ? `UPDATE bookkeeping_connections SET credentials_sealed=?, token_expires_at=?, updated_at=NOW() WHERE org_id=? AND vendor=? AND status <> 'disconnected'`
    : kind === "email"
    ? `UPDATE email_marketing_connections SET credentials_sealed=?, token_expires_at=?, updated_at=NOW() WHERE org_id=? AND provider=? AND status <> 'disconnected'`
    : `UPDATE giving_sources SET credentials_sealed=?, token_expires_at=?, updated_at=NOW() WHERE org_id=? AND provider=? AND status <> 'disconnected'`;
  await run(sql, [sealed, expiresAt, orgId, O.vendorKeyOf(providerKey)]);
  return { ok: true, accessToken: fresh.accessToken, refreshed: true };
}

sharedAccessTokenFor = accessTokenFor;

// DISCONNECT. Revokes where the provider supports it, deletes the tokens, and
// keeps every record already imported: what came in is the organisation's own
// history and Steward has no business deleting it to tidy up after itself.
app.post("/oauth/:provider/disconnect", requireAuth, requireAdminUnlessMailbox, checkWriteAccess, wrap(async (req, res) => {
  const O = await oauthMod();
  const key = O.providerKeyOf(String(req.params.provider || ""));
  if (!O.isProvider(key)) return res.status(404).json({ error: "unknown_provider" });
  // THREE KINDS, THREE TABLES, ONE PROMISE. Whichever it is, disconnecting
  // drops the tokens and keeps every record already brought in: the campaigns
  // on a donor's timeline and the opt-outs they produced do not vanish because
  // somebody unplugged the tool that reported them.
  const kind = O.PROVIDERS[key].kind;
  // ── INT-4 · DISCONNECTING A MAILBOX, AND THE SECOND CHOICE ──────────────
  // The default keeps what was already logged: those conversations are the
  // organisation's record of its own relationships, and they do not belong to
  // whoever happened to be holding the mailbox. But she may also say "and
  // remove everything I logged", because she is entitled to undo what her own
  // consent put there. It is HER rows only, matched by the actor that wrote
  // them, never another colleague's.
  if (kind === "mailbox") {
    const purge = req.body && req.body.removeLogged === true;
    const closed = await DOORS.closeOwn({ query }, { orgId: req.user.orgId, userId: req.user.userId, provider: key });
    if (!closed.length) return res.status(404).json({ error: "not_connected" });
    let removed = 0;
    if (purge) {
      const d = await run(
        `DELETE FROM interactions
          WHERE org_id=? AND type='email' AND created_by=?`,
        [req.user.orgId, `system:mailbox/${key}/${req.user.userId}`]);
      removed = (d && d.changes) || 0;
    }
    await writeAuditLog(req.user.orgId, actor(req).id, actor(req).name,
      purge ? "mailbox_disconnected_purged" : "mailbox_disconnected", "mailbox", key, { removed }).catch(() => {});
    return res.json({ ok: true, removed,
      sentence: purge
        ? `Disconnected, and the ${removed} conversation${removed === 1 ? "" : "s"} you logged from that mailbox ${removed === 1 ? "has" : "have"} been removed.`
        : "Disconnected. Steward will not read anything else from that mailbox, and the conversations already logged are still on the records." });
  }
  if (key === "intuit") await revokeIntuit(req.user.orgId);
  const table = kind === "bookkeeping" ? "bookkeeping_connections"
              : kind === "email" ? "email_marketing_connections" : "giving_sources";
  const col = kind === "bookkeeping" ? "vendor" : "provider";
  const r = await run(
    `UPDATE ${table} SET status='disconnected', credentials_sealed=NULL, token_expires_at=NULL, updated_at=NOW()
      WHERE org_id=? AND ${col}=? AND status <> 'disconnected'`, [req.user.orgId, O.vendorKeyOf(key)]);
  if (r && r.changes === 0) return res.status(404).json({ error: "not_connected" });
  await writeAuditLog(req.user.orgId, actor(req).id, actor(req).name, "oauth_disconnected", "connection", key, {}).catch(() => {});
  res.json({ ok: true,
    sentence: `Disconnected. Steward will not read or send anything else through ${O.PROVIDERS[key].label}, and every record it already brought in is still here.` });
}));

// ═══ INT-4 · HER OWN INBOX ═════════════════════════════════════════════════
//
// Every route here is scoped to `req.user.userId` and not to the org. An admin
// cannot read, pause, purge or disconnect a colleague's mailbox from any of
// them: the connection is hers, and the only thing the organisation gets is the
// conversations she chose to log.
//
// WHAT IS NEVER HERE: a send. There is no route below that writes a message,
// and the scopes in shared/oauth.js could not authorise one if there were.

// FIX-34 · ASK EACH API ONE CHEAP QUESTION (apiCheck.js) and keep the answer
// on the connection, so the card names the one that is off.
async function runApiCheck(conn) {
  const APIC = require("../org/apiCheck");
  if (!(await DOORS.stillOpen({ query }, conn.id))) return null;   // FIX-195: archived while it was being read
  const token = await mailboxAccessToken(conn, conn.org_id, conn.provider);
  if (!token) return null;
  const apis = await APIC.checkApis(conn.provider, token, { calendarGranted: conn.calendar_granted === true });
  await run(`UPDATE mailbox_connections SET api_check=?, api_checked_at=NOW() WHERE id=?`, [JSON.stringify(apis), conn.id]);
  conn.api_check = apis;
  return apis;
}
const apiRefusals = conn => {
  const a = typeof conn.api_check === "string" ? JSON.parse(conn.api_check || "null") : conn.api_check;
  return Array.isArray(a) ? a.filter(x => x && x.ok === false) : [];
};

// FIX-33 · ONE CONNECTION'S HEALTH, from its own run rows. Every number here
// is one person's own mailbox; nothing about a colleague's is ever read.
const STALE_MS = 2 * 3600e3;
const clock = (ts, tz) => new Date(ts).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz || "America/New_York" });
async function mailboxHealth(conn) {
  const label = conn.provider === "google" ? "Gmail" : "Outlook";
  const tz = (await orgTz(conn.org_id)).timezone || "America/New_York";
  const one = async (sql, args) => (await query(sql, args))[0] || {};
  const mailOk = (await one(`SELECT MAX(finished_at) AS t FROM mailbox_sync_runs WHERE user_id=? AND provider=? AND kind='mail' AND ok`, [conn.user_id, conn.provider])).t || null;
  const calOk = (await one(`SELECT MAX(finished_at) AS t FROM mailbox_sync_runs WHERE user_id=? AND provider=? AND kind='calendar' AND ok`, [conn.user_id, conn.provider])).t || null;
  const lastFail = await one(`SELECT error, finished_at FROM mailbox_sync_runs WHERE user_id=? AND provider=? AND ok=false
                                 ORDER BY started_at DESC LIMIT 1`, [conn.user_id, conn.provider]);
  const actorId = `system:mailbox/${conn.provider}/${conn.user_id}`;
  const today = orgToday(await orgTz(conn.org_id));   // ORG_TZ_SEAM_OK
  const counts = await one(
    `SELECT COUNT(*) FILTER (WHERE LEFT(i.date,10) = ?)::int AS today,
            COUNT(*) FILTER (WHERE i.created_at >= NOW() - INTERVAL '7 days')::int AS week
       FROM interactions i WHERE i.org_id=? AND i.type='email' AND i.created_by=?`, [today, conn.org_id, actorId]);
  const meetings = await one(`SELECT COUNT(*)::int AS n FROM calendar_events WHERE org_id=? AND owner_user_id=? AND provider=?`,
    [conn.org_id, conn.user_id, conn.provider]);
  const pushed = await one(`SELECT COUNT(*)::int AS n FROM calendar_pushes WHERE org_id=? AND user_id=? AND provider=?`,
    [conn.org_id, conn.user_id, conn.provider]);
  const refused = conn.status === "error";
  // The newest failure counts only if nothing has succeeded since.
  // FIX-195: its organization was just restored and its first read isn't done, so an old read isn't late and an old failure
  // is from before. One the provider refused still needs connecting again.
  const waking = !refused && !conn.paused && await DOORS.waking(conn.id).catch(() => false);
  const failNewer = !waking && lastFail.finished_at && (!mailOk || new Date(lastFail.finished_at) > new Date(mailOk));
  const apisOff = apiRefusals(conn);
  const lastError = refused ? (conn.last_error || `${label} refused Steward's permission. Reconnect to keep it working.`)
    : apisOff.length ? apisOff.map(a => a.sentence).join(" ")
    : failNewer ? lastFail.error : (conn.calendar_granted && conn.calendar_error) || null;
  const since = new Date(conn.created_at || Date.now()).getTime();
  const stale = !conn.paused && !waking && (refused || (mailOk ? Date.now() - new Date(mailOk).getTime() > STALE_MS : Date.now() - since > STALE_MS));
  // PUSH-1 · INSTANT UPDATES, per connection: on (with when the last notice
  // came), or paused and why, with the cadence the tick is using. Absent when
  // the server has no instant updates set up, because then nothing changed.
  const MP = require("../mail/mailboxPush");
  const pushRows = await query(`SELECT * FROM mailbox_push WHERE connection_id=?`, [conn.id]).catch(() => []);
  const pMail = MP.pushState(conn, pushRows, "mail"), pCal = MP.pushState(conn, pushRows, "calendar");
  const parts = [pMail, pCal].filter(p => p.configured);
  const pAll = !parts.length ? null : {
    configured: true, on: parts.every(p => p.on),
    paused: (parts.find(p => p.paused) || {}).paused || null,
    lastNoticeAt: parts.map(p => p.lastNoticeAt).filter(Boolean).sort().pop() || null,
  };
  const instant = pAll ? { on: pAll.on, sentence: MP.instantSentence(pAll, conn.provider), lastNoticeAt: pAll.lastNoticeAt,
    pollEveryMinutes: pAll.on ? MP.SAFETY_POLL_MS / 60e3 : MP.FALLBACK_POLL_MS / 60e3 } : null;
  // SCALE-2 · the first read's progress, only while its job is still waiting
  // or running (a read whose process died never leaves a line stuck at 40%).
  const reading = conn.read_progress != null && await require("../jobs/jobQueue").keyBusy("mailboxFirstRead:" + conn.id).catch(() => false)
    ? { pct: Math.max(0, Math.min(99, Number(conn.read_progress) || 0)) } : null;
  const banner = !stale ? null : mailOk
    ? `Steward hasn't read your ${label} since ${clock(mailOk, tz)}. Reconnect`
    : `Steward hasn't been able to read your ${label} yet. Reconnect`;
  return {
    lastMailReadAt: mailOk, lastCalendarReadAt: conn.calendar_granted ? calOk : null,
    loggedToday: counts.today || 0, loggedWeek: counts.week || 0,
    meetingsFound: meetings.n || 0, eventsPushed: pushed.n || 0,
    lastError, lastErrorAt: refused ? conn.last_error_at : apisOff.length ? conn.api_checked_at : failNewer ? lastFail.finished_at : null,
    apis: apisOff.map(a => ({ api: a.api, label: a.label, reason: a.reason, sentence: a.sentence })),
    stale, banner, instant, reading, waking,
    definition: "From Steward's own record of every read. Messages logged counts emails with people on file that this connection added to their records; meetings found counts calendar events with someone on file. Instant updates means Google or Microsoft tells Steward the moment something changes; Steward still reads on its own every 30 minutes, or every 5 when they are paused.",
  };
}

// WHAT IS CONNECTED, FOR ME. Never another person's row.
app.get("/mailbox", requireAuth, wrap(async (req, res) => {
  const O = await oauthMod();
  const ML = await mailboxMod();
  const mine = await query(
    `SELECT * FROM mailbox_connections WHERE user_id=? AND org_id=? AND status <> 'disconnected'`,
    [req.user.userId, req.user.orgId]);
  const never = await query(
    `SELECT id, pattern, kind FROM mailbox_never_log WHERE user_id=? ORDER BY pattern`, [req.user.userId]);
  const [org] = await require("../orgs/orgFacts").rows(req.user.orgId, ["orgs"], "SELECT id, org_kind FROM orgs WHERE id=?", [req.user.orgId]);
  const demo = ML.isDemoMailboxOrg(org);
  const archived = !demo && await DOORS.asleep({ query }, req.user.orgId);   // FIX-195
  // A demo's "connected" Gmail is built here, never stored: no row, no token,
  // and the sync tick has nothing to find.
  const exampleSync = new Date(); exampleSync.setHours(7, 0, 0, 0);
  const example = demo ? { provider: "google", address: req.user.email || "you@example.org", paused: false,
    last_synced_at: exampleSync.toISOString(), last_logged_count: null, example: true } : null;
  const byProvider = Object.fromEntries(mine.map(r => [r.provider, r]));
  if (example && !byProvider.google) byProvider.google = example;
  // FIX-33 · THE HEALTH PANEL. "Connected" is never shown without when it
  // last read, from the run rows themselves (mailbox_sync_runs).
  const health = {};
  for (const r of mine) if (!demo) health[r.provider] = await mailboxHealth(r);
  // FIX-195: asleep, so an old read isn't late, and an old error or a stopped notice has nothing to be done about it.
  if (archived) for (const h of Object.values(health)) Object.assign(h, { stale: false, banner: null, lastError: null, lastErrorAt: null, apis: [], instant: null, reading: null, waking: false });
  const providers = O.PROVIDER_KEYS.filter(k => O.PROVIDERS[k].kind === "mailbox").map(k => {
    const p = O.PROVIDERS[k];
    const row0 = byProvider[k] || null;
    // On a demo org every connection is the example (Harborlight's seed
    // writes one with no token), so it gets no Pause and no Disconnect.
    const row = row0 && demo ? { ...row0, example: true } : row0;
    const { values, names } = oauthEnv(k, O.ENV_VARS);
    const missing = ["clientId", "clientSecret", "redirectUri"].filter(f => !values[f]).map(f => names[f]);
    return {
      key: k, label: p.label, scopes: p.scopes, configured: missing.length === 0, missing,
      connected: !!row, address: row?.address || null, paused: row?.paused === true,
      lastSyncedAt: row?.last_synced_at || null, lastLoggedCount: row?.last_logged_count ?? null,
      lastError: archived ? null : row?.last_error || null,
      health: health[k] || null,
      reviewNote: p.reviewNote || null, example: row?.example === true,
      // INT-BUILD-1 — mail can be connected without the calendar (every INT-4
      // connection, or somebody who unticked it). That is a prompt, not an error.
      calendarGranted: !!row && (row.example === true || row.calendar_granted === true),
      calendarSyncedAt: row?.calendar_synced_at || (row?.example ? row.last_synced_at : null),
      // Shown beside the Gmail button until GOOGLE_APP_VERIFIED is set.
      unverifiedNote: k === "google" && process.env.GOOGLE_APP_VERIFIED !== "true" ? ML.GOOGLE_UNVERIFIED_SENTENCE : null,
      sentence: row?.example
        ? `An example connection. ${ML.DEMO_CONNECT_SENTENCE}`
        : archived ? (row ? DOORS.ARCHIVED.read : DOORS.ARCHIVED.connect)
        : missing.length && !demo
        ? O.providerUnavailableSentence(p.label)
        : row
          ? (row.paused ? `Paused. Nothing new is being read from ${row.address}.`
                        : `Connected to ${row.address}. Only messages to or from someone on file are kept.`)
          : `Connect your own ${p.label} and your conversations with people on file will log themselves.`,
    };
  });
  for (const p of providers) p.badge = require("../connections/checks").mailboxBadge(p, { demo, archived, row: byProvider[p.key] });   // HONEST-3 item 1
  // YOUR TEAM: who has connected, which provider, and when it last read.
  // Names only. A colleague's address, list and switches stay hers.
  const teamRows = await query(
    `SELECT u.id, u.name, u.email, m.provider, m.status, m.paused, m.last_synced_at
       FROM users u LEFT JOIN mailbox_connections m
         ON m.user_id = u.id AND m.org_id = u.org_id AND m.status <> 'disconnected'
      WHERE u.org_id = ? ORDER BY u.name, m.provider`, [req.user.orgId]);
  const teamBy = new Map();
  for (const r of teamRows) {
    const t = teamBy.get(r.id) || { id: r.id, name: r.name || r.email, you: r.id === req.user.userId, connections: [] };
    if (r.provider) t.connections.push({ provider: r.provider, label: O.PROVIDERS[r.provider]?.label || r.provider,
      paused: r.paused === true, broken: r.status === "error" && !archived, lastSyncedAt: r.last_synced_at || null, example: demo });
    teamBy.set(r.id, t);
  }
  if (example) {
    const me = teamBy.get(req.user.userId);
    if (me && !me.connections.length)
      me.connections.push({ provider: "google", label: "Gmail", paused: false, broken: false,
        lastSyncedAt: example.last_synced_at, example: true });
  }
  res.json({
    providers, neverLog: never, demo, demoSentence: demo ? ML.DEMO_CONNECT_SENTENCE : null,
    archivedSentence: !archived ? null : mine.length ? DOORS.ARCHIVED.read : DOORS.ARCHIVED.connect,
    banner: Object.values(health).map(h => h && h.banner).find(Boolean) || null,
    connected: providers.some(p => p.connected),
    team: [...teamBy.values()],
    teamDefinition: "Everyone on your team, and whether their own inbox is connected. Each person connects their own; nobody can connect a colleague's.",
    fieldsLogged: ML.FIELDS_LOGGED, fieldsSentence: ML.FIELDS_SENTENCE,
    calendarSentence: (await import("../../shared/calendarLog.js")).CALENDAR_FIELDS_SENTENCE,
    touchSentence: ML.TOUCH_SENTENCE,
    definition: "Your own mailbox. Steward logs only the messages to or from a person already in Steward, and keeps nothing at all about any other message.",
  });
}));

// PAUSE. Hers, and a switch rather than a disconnect: the tokens stay so she
// can turn it back on without another consent screen.
app.post("/mailbox/:provider/pause", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const O = await oauthMod();
  const key = String(req.params.provider || "");
  if (!O.isProvider(key) || O.PROVIDERS[key].kind !== "mailbox")
    return res.status(404).json({ error: "unknown_provider" });
  const paused = req.body?.paused !== false;
  const r = await run(
    `UPDATE mailbox_connections SET paused=?, updated_at=NOW()
      WHERE user_id=? AND org_id=? AND provider=? AND status <> 'disconnected'`,
    [paused, req.user.userId, req.user.orgId, key]);
  if (r && r.changes === 0) return res.status(404).json({ error: "not_connected" });
  res.json({ ok: true, paused,
    sentence: paused
      ? "Paused. Steward will read nothing new from your mailbox until you turn it back on, and what is already logged stays."
      : await DOORS.asleep({ query }, req.user.orgId) ? DOORS.ARCHIVED.read
      : "On again. Steward will pick up from where it stopped." });
}));

// THE NEVER-LOG LIST. Hers alone: no admin route reads or writes this table.
app.post("/mailbox/never-log", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const ML = await mailboxMod();
  const v = ML.validateNeverLog(req.body?.pattern);
  if (!v.ok) return res.status(400).json({ error: v.error });
  await run(
    `INSERT INTO mailbox_never_log (id,user_id,org_id,pattern,kind) VALUES (?,?,?,?,?)
     ON CONFLICT (user_id, pattern) DO NOTHING`,
    [newId("nvr"), req.user.userId, req.user.orgId, v.value, v.kind]);
  res.status(201).json({ ok: true, pattern: v.value, kind: v.kind,
    sentence: v.kind === "domain"
      ? `Nothing from anyone at ${v.value} will be logged, and nothing already logged from them is kept.`
      : `Nothing to or from ${v.value} will be logged.` });
}));

app.delete("/mailbox/never-log/:id", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const r = await run(`DELETE FROM mailbox_never_log WHERE id=? AND user_id=?`,
    [req.params.id, req.user.userId]);
  if (!r.changes) return res.status(404).json({ error: "Not found" });
  res.json({ ok: true, sentence: "Removed from your never-log list. Steward does not go back for anything it skipped." });
}));

// "DO NOT LOG THIS ONE" — removes the interaction AND remembers, so the next
// sync does not put it straight back. Remembering is the whole point: without
// the exclusion row, deleting a logged email lasts until the next pass.
app.post("/mailbox/forget", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const interactionId = String(req.body?.interactionId || "");
  if (!interactionId) return res.status(400).json({ error: "interactionId is required" });
  const [row] = await query(
    `SELECT id, org_id, metadata FROM interactions WHERE id=? AND org_id=?`,
    [interactionId, req.user.orgId]);
  if (!row) return res.status(404).json({ error: "Not found" });
  const meta = typeof row.metadata === "string" ? JSON.parse(row.metadata || "{}") : (row.metadata || {});
  const provider = String(meta.provider || "google");
  const messageId = String(meta.message_id || meta.gmail_message_id || "");
  if (messageId) {
    await run(
      `INSERT INTO mailbox_exclusions (id,org_id,user_id,provider,message_id) VALUES (?,?,?,?,?)
       ON CONFLICT (org_id, provider, message_id) DO NOTHING`,
      [newId("mex"), req.user.orgId, req.user.userId, provider, messageId]);
  }
  await run(`DELETE FROM interactions WHERE id=? AND org_id=?`, [interactionId, req.user.orgId]);
  res.json({ ok: true,
    sentence: "Removed, and Steward will not log that message again." });
}));

// ═══ INT-BUILD-1 · MEETINGS ═════════════════════════════════════════════════
//
// The calendar is read by syncCalendar (server.js) under shared/calendarLog.js.
// What follows is what the screens read and the three things a person can do
// with a meeting: log how it went, move it, and book one. Every write here is
// a POST from a page she is looking at, and every one is audited by the trail
// mounted above every router; none of them sends anything to a donor.

// SYNC NOW, hers. `what` is mail, calendar or both.
app.post("/mailbox/:provider/sync", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const O = await oauthMod();
  const key = String(req.params.provider || "");
  if (!O.isProvider(key) || O.PROVIDERS[key].kind !== "mailbox") return res.status(404).json({ error: "unknown_provider" });
  if (await DOORS.refuseAsleep({ query }, req, res, "read")) return;
  const what = ["mail", "calendar"].includes(req.body?.what) ? req.body.what : "both";
  // FIX-33: "Read now" on the card. Same runs as the tick, recorded as hers.
  const mail = what !== "calendar" ? await syncMailbox(req.user.userId, req.user.orgId, key, { trigger: "read_now" }).catch(() => ({ logged: 0 })) : null;
  const calendar = what !== "mail" ? await syncCalendar(req.user.userId, req.user.orgId, key, { trigger: "read_now" }).catch(() => ({ kept: 0 })) : null;
  if (await DOORS.refuseAsleep({ query }, req, res, "read")) return;   // FIX-195: archived while it was reading, so it stopped there
  // FIX-34: Check again: each API is asked one cheap question after the reads
  // (so a refused token is still the read's own failure), and a switched-off
  // API is named. A 404 (ok: null) is "not checked", never a refusal.
  const [c0] = await query(`SELECT * FROM mailbox_connections WHERE user_id=? AND org_id=? AND provider=? AND status='active'`,
    [req.user.userId, req.user.orgId, key]);
  const apis = c0 && c0.credentials_sealed && !c0.paused ? await runApiCheck(c0).catch(() => null) : null;
  const apiOff = (apis || []).filter(a => a.ok === false).map(a => a.sentence);
  const running = (mail && mail.reason === "running") || (calendar && calendar.reason === "running");
  const error = apiOff.length ? apiOff.join(" ") : (mail && mail.error) || (calendar && calendar.error) || null;
  const [conn] = await query(`SELECT * FROM mailbox_connections WHERE user_id=? AND org_id=? AND provider=? AND status <> 'disconnected'`,
    [req.user.userId, req.user.orgId, key]);
  res.json({ ok: !error, error, mail: mail ? { logged: mail.logged || 0 } : null, calendar: calendar ? { kept: calendar.kept || 0 } : null,
    health: conn ? await mailboxHealth(conn) : null, apis, running: !!running,
    sentence: error || (running ? "Steward is reading it right now. The numbers update when that read finishes." : "") || `Read just now. ${mail ? `${mail.logged || 0} new ${mail.logged === 1 ? "message" : "messages"} logged` : ""}${mail && calendar ? ", " : ""}${calendar ? `${calendar.kept || 0} ${calendar.kept === 1 ? "meeting" : "meetings"} on your calendar with people on file` : ""}.` });
}));
return { accessTokenFor, apiRefusals, calendarMod, emailMarketingMod, figureSources, mailboxMod, meetingNoteMod, oauthKeyFor };
}

module.exports = {
  routers, mount,
  accessTokenFor: (...args) => {
    if (!sharedAccessTokenFor) throw new Error("accessTokenFor called before routes/finance mount()");
    return sharedAccessTokenFor(...args);
  },
};
