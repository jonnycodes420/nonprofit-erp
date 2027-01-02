// tests/push1-instant.test.js: PUSH-1. GMAIL AND OUTLOOK UPDATES ARRIVE IN
// SECONDS, AND ONLY FROM GOOGLE OR MICROSOFT.
//
// A notice from Google or Microsoft is a door into a person's mailbox read. If
// the door opens for anybody, anybody can make Steward read her mail on
// demand; if a channel quietly expires, the profile goes stale and nothing
// says so. This suite boots its own server (instant updates set up, the
// mailbox tick every 1.5 seconds, held to this org) against one stand-in for
// Gmail, Pub/Sub's signing keys, Google Calendar and Microsoft Graph.
//
//   §1 the tick makes every channel: the Gmail watch on the Pub/Sub topic, a
//      Calendar channel, and three Graph subscriptions whose URL Graph
//      validated; every secret is stored only as a hash
//   §2 a verified Gmail notice runs ONE incremental read that logs the email
//   §3 a verified Calendar notice logs the meeting; a "sync" notice reads nothing
//   §4 verified Graph notices log the Outlook email and the Outlook meeting
//   §5 an unverified notice is refused and logged and reads nothing: no token,
//      a token from another key, the wrong audience, the wrong service
//      account, a wrong channel token, a wrong clientState
//   §6 an expiring channel is renewed: Graph extended, the Calendar channel
//      replaced and the old one stopped (its notices refused), Gmail watched again
//   §7 with push on, the tick does not read every 5 minutes; when a change
//      arrives that no notice announced, instant updates pause, the panel says
//      so, and the tick reads every 5 minutes again
//   §8 FIX-195: while the organization is archived, no notice, waiting read or
//      press reaches Google or Microsoft, a read under way files nothing more,
//      and the connections stay as they were. A live organization reads on
//   §9 …what a person is told there: the exact sentences, and a card that never
//      says Connected or Reconnect
//   §10 …brought back, it catches up at once, once each, with instant updates on
//
// HOW IT WOULD GO RED (planted and seen red, see the PR):
//   skip the clientState check in routes/push.js            -> §5 red
//   skip the OIDC audience check in mailboxPush.js           -> §5 red
//   never renew (RENEW_AHEAD_MS of 0)                        -> §6 red
//   drop missedNotice from the tick                          -> §7 red
//   take the archive out of mayRead (mailboxAccess.js)       -> §8 red
//   take the archive out of stillOpen                        -> §8 red
//   judge the read after a fresh start as a missed notice    -> §10 red
//   queue no read when it is brought back                    -> §10 red
//   call an old read late while that first one is going on   -> §10 red
//   ask only before the token exchange, or only before Steward's dates go on -> §9 red

const http = require("http");
const path = require("path");
const crypto = require("crypto");
const { spawn } = require("child_process");
const bcrypt = require("bcryptjs");
// A database of its own, set before helpers reads it. The shard's server runs the jobs of whatever database it is on: on a
// shared one it now and then took "read this mailbox now" and asked the real Google or Microsoft, whose no marked it refused.
const SHARED = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
const OWN_DB = `steward_push1_${crypto.randomBytes(4).toString("hex")}`;
process.env.DATABASE_URL = SHARED.replace(/\/[^/?]+(\?|$)/, `/${OWN_DB}$1`);
const admin = async sql => { const c = new (require("pg").Client)({ connectionString: SHARED, ssl: false }); await c.connect(); try { await c.query(sql); } finally { await c.end(); } };
const { ok, summary, q, closeDb } = require("./helpers");
const { testNow, dayOffset } = require("./clock");

const ORG = "org_push1";
const PW = bcrypt.hashSync("loadtest1234", 10);
const ANN = "ann@push1.local", UID = "u_push1_ann", ROSA = "rosa@push1-donor.example", DONOR = "d_push1_rosa";
const LIVE = "org_push1_live", SAM = "sam@push1-live.example", BOSS = "boss@push1.local";
const TOPIC = "projects/steward-test/topics/gmail-push";
const SA = "gmail-push@steward-test.iam.gserviceaccount.com";
const CRED_KEY = process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789";
process.env.STEWARD_CREDENTIAL_KEY = CRED_KEY;
const freePort = () => new Promise(r => { const s = http.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ── the signing keys: Google's (served by the stand-in) and a forger's ──────
const google = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const forger = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const KID = "push1-test-key";
function jwt(claims, key = google.privateKey, kid = KID) {
  const h = Buffer.from(JSON.stringify({ alg: "RS256", kid, typ: "JWT" })).toString("base64url");
  const p = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const s = crypto.sign("RSA-SHA256", Buffer.from(h + "." + p), key).toString("base64url");
  return `${h}.${p}.${s}`;
}

// ── the stand-in ────────────────────────────────────────────────────────────
const S = {
  calls: [], historyId: 100, gmailPending: false, gmail: {},
  gcalPending: [], gcal: [], gcalChannels: [], stopped: [],
  graphSubs: {}, graphValidated: 0, graphPending: { inbox: [], sent: [], calendar: [] }, inbox: [], events: [],
  childBase: null, slow: 0, slowToken: 0, slowDates: 0,
};
const gm = (id, from, to, subject, text) => ({
  id, threadId: "t_" + id, internalDate: String(testNow()), labelIds: ["INBOX"], snippet: text,
  payload: { headers: [{ name: "From", value: from }, { name: "To", value: to }, { name: "Subject", value: subject }],
             mimeType: "text/plain", body: { data: Buffer.from(text).toString("base64") } },
});
const mock = http.createServer((req, res) => {
  let raw = "";
  req.on("data", c => { raw += c; });
  req.on("end", async () => {
    const u = new URL(req.url, "http://x");
    const p = decodeURIComponent(u.pathname);
    const body = raw ? (() => { try { return JSON.parse(raw); } catch { return raw; } })() : null;
    S.calls.push({ method: req.method, path: p, search: u.search, body, at: testNow() });
    const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(obj == null ? "" : JSON.stringify(obj)); };
    if (/\/token$/.test(p) && S.slowToken) await sleep(S.slowToken);
    if (p === "/calendar/v3/calendars/primary/events" && req.method === "POST") { if (S.slowDates) await sleep(S.slowDates); return send(200, { id: "date_" + S.calls.length }); }
    if (req.method === "DELETE" && p.startsWith("/calendar/v3/calendars/primary/events/")) return send(204, null);
    if (/\/token$/.test(p)) return send(200, { access_token: "tok_renewed", refresh_token: "ref_renewed", expires_in: 3600, scope: "https://www.googleapis.com/auth/calendar.events" });
    if (S.slow && req.method === "GET" && /\/messages(\/|$)|\/events$/.test(p)) await sleep(S.slow);
    if (p === "/certs") {
      const jwk = google.publicKey.export({ format: "jwk" });
      return send(200, { keys: [{ ...jwk, kid: KID, alg: "RS256", use: "sig" }] });
    }
    // Gmail
    if (p === "/gmail/v1/users/me/watch") return send(200, { historyId: String(S.historyId), expiration: String(testNow() + 7 * 864e5) });
    if (p === "/gmail/v1/users/me/stop") return send(204, null);
    if (p === "/gmail/v1/users/me/profile") return send(200, { emailAddress: ANN, historyId: String(S.historyId) });
    if (p === "/gmail/v1/users/me/history") return send(200, { historyId: String(S.historyId), ...(S.gmailPending ? { history: [{ id: String(S.historyId) }] } : {}) });
    if (p === "/gmail/v1/users/me/messages") { S.gmailPending = false; return send(200, { messages: Object.keys(S.gmail).map(id => ({ id })) }); }
    if (p.startsWith("/gmail/v1/users/me/messages/")) { const m = S.gmail[p.split("/").pop()]; return m ? send(200, m) : send(404, {}); }
    // Google Calendar
    if (p === "/calendar/v3/calendars/primary/events/watch") {
      const resourceId = "res_" + S.gcalChannels.length;
      S.gcalChannels.push({ ...body, resourceId });
      return send(200, { kind: "api#channel", id: body.id, resourceId, expiration: String(testNow() + 7 * 864e5) });
    }
    if (p === "/calendar/v3/channels/stop") { S.stopped.push(body); return send(204, null); }
    if (p === "/calendar/v3/calendars/primary/events" && req.method === "GET") {
      const sp = u.searchParams;
      if (sp.get("syncToken")) { const items = S.gcalPending.map(id => ({ id })); S.gcalPending = []; return send(200, { kind: "calendar#events", items, nextSyncToken: "st_" + testNow() }); }
      if (sp.get("updatedMin")) return send(200, { kind: "calendar#events", items: [] });
      if (sp.get("timeMin")) return send(200, { kind: "calendar#events", items: S.gcal });
      return send(200, { kind: "calendar#events", items: S.gcal.map(e => ({ id: e.id })), nextSyncToken: "st_first" });
    }
    // Microsoft Graph
    if (p === "/v1.0/subscriptions" && req.method === "POST") {
      // Graph proves the URL first, exactly as the real one does.
      const vt = "Validation: Testing client application reachability for subscription Request-Id: " + crypto.randomUUID();
      const echo = await fetch(body.notificationUrl + "?validationToken=" + encodeURIComponent(vt), { method: "POST", headers: { "Content-Type": "text/plain" } })
        .then(async r => ({ status: r.status, text: await r.text(), type: r.headers.get("content-type") || "" })).catch(() => null);
      if (!echo || echo.status !== 200 || echo.text !== vt || !/text\/plain/.test(echo.type)) return send(400, { error: { code: "ValidationError", message: "Subscription validation request failed." } });
      S.graphValidated++;
      const id = "sub_" + crypto.randomBytes(4).toString("hex");
      S.graphSubs[id] = { ...body, id };
      return send(201, { id, resource: body.resource, expirationDateTime: body.expirationDateTime });
    }
    const sm = p.match(/^\/v1\.0\/subscriptions\/(.+)$/);
    if (sm) {
      if (!S.graphSubs[sm[1]]) return send(404, { error: { code: "ResourceNotFound" } });
      if (req.method === "PATCH") { S.graphSubs[sm[1]].expirationDateTime = body.expirationDateTime; return send(200, { id: sm[1], expirationDateTime: body.expirationDateTime }); }
      if (req.method === "DELETE") { delete S.graphSubs[sm[1]]; return send(204, null); }
    }
    const fresh = p.match(/^\/v1\.0\/me\/mailFolders\('(Inbox|SentItems)'\)\/messages\/delta$/) || (p === "/v1.0/me/calendarView/delta" ? [0, "calendar"] : null);
    const dbase = `http://localhost:${mock.address().port}/v1.0/me/deltalink/`;
    if (fresh) { const k = fresh[1] === "Inbox" ? "inbox" : fresh[1] === "SentItems" ? "sent" : "calendar"; return send(200, { value: [], "@odata.deltaLink": dbase + k }); }
    const dl = p.match(/^\/v1\.0\/me\/deltalink\/(inbox|sent|calendar)$/);
    if (dl) { const v = S.graphPending[dl[1]]; S.graphPending[dl[1]] = []; return send(200, { value: v, "@odata.deltaLink": dbase + dl[1] }); }
    if (p === "/v1.0/me/messages") return send(200, { value: S.inbox });
    if (p === "/v1.0/me/mailFolders/sentitems/messages") return send(200, { value: [] });
    if (p === "/v1.0/me/calendarView") return send(200, { value: S.events });
    send(404, {});
  });
});

async function reset() {
  for (const t of ["job_queue", "oauth_states"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
  for (const t of ["mailbox_push", "mailbox_sync_runs", "meeting_effects", "calendar_pushes", "calendar_events", "mail_reply_steps",
                   "mailbox_connections", "tasks", "threads", "interactions", "donor_scores", "donors", "users"])
    await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).catch(() => {});
  for (const t of ["mailbox_push", "mailbox_sync_runs", "calendar_events", "mail_reply_steps", "mailbox_connections", "tasks", "threads", "interactions", "donor_scores", "donors", "users"])
    await q(`DELETE FROM ${t} WHERE org_id=$1`, [LIVE]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id=$1`, [LIVE]).catch(() => {});
}
async function setup() {
  await reset();
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone)
           VALUES ($1,'PUSH-1 Instant','push1-instant',1,'active','team','America/New_York')`, [ORG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Ann Lowe','admin')`, [UID, ORG, ANN, PW]);
  await q(`INSERT INTO donors (id,org_id,name,email,stage,total_giving,created_by,created_by_name)
           VALUES ($1,$2,'Rosa Diaz',$3,'active',300,'system:test','test')`, [DONOR, ORG, ROSA]);
  const { sealBag } = await import("../shared/secretBox.js");
  const sealed = sealBag({ accessToken: "tok_push1", refreshToken: "ref_push1", scope: null }, { aad: ORG });
  await q(`INSERT INTO mailbox_connections (id,org_id,user_id,provider,address,status,credentials_sealed,token_expires_at,calendar_granted,created_by,created_by_name) VALUES
           ('mbx_push1_g',$1,$2,'google',$3,'active',$4,NOW() + INTERVAL '1 day',true,'system:test','test'),
           ('mbx_push1_m',$1,$2,'microsoft',$3,'active',$4,NOW() + INTERVAL '1 day',true,'system:test','test')`, [ORG, UID, ANN, sealed]);
}

const waitFor = async (fn, ms = 15000, every = 250) => {
  const end = testNow() + ms;
  while (testNow() < end) { const v = await fn().catch(() => null); if (v) return v; await sleep(every); }
  return null;
};
const pushRows = () => q(`SELECT * FROM mailbox_push WHERE org_id=$1 ORDER BY kind`, [ORG]);
const runs = (provider, kind, trigger) => q(`SELECT COUNT(*)::int AS n FROM mailbox_sync_runs WHERE org_id=$1 AND provider=$2 AND kind=$3 AND trigger=$4`, [ORG, provider, kind, trigger]).then(r => r[0].n);
const logged = id => q(`SELECT COUNT(*)::int AS n FROM interactions WHERE org_id=$1 AND metadata->>'message_id'=$2`, [ORG, id]).then(r => r[0].n);

(async () => {
  console.log("push1-instant (PUSH-1)");
  await new Promise(r => mock.listen(0, r));
  const MOCK = `http://localhost:${mock.address().port}`;
  await admin(`CREATE DATABASE ${OWN_DB}`);
  const port = await freePort();
  const B = `http://localhost:${port}`;
  S.childBase = B;
  const child = spawn(process.execPath, ["-r", "./tests/lib/tokenStandIn.js", "server.js"], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, PORT: String(port), TEST_MODE: "1", DISABLE_BACKGROUND_TICKS: "1", SENTRY_DSN: "",
           JWT_SECRET: process.env.JWT_SECRET || "local-test-secret", RESEND_API_KEY: process.env.RESEND_API_KEY || "re_dummy_local",
           STEWARD_CREDENTIAL_KEY: CRED_KEY, MAILBOX_TICK_MS: "1500", MAILBOX_TICK_ORG: ORG, PUSH_RETRY_MS: "300",
           PUSH_BASE_URL: B, GMAIL_PUBSUB_TOPIC: TOPIC, PUBSUB_PUSH_SERVICE_ACCOUNT: SA, GOOGLE_OIDC_CERTS_URL: MOCK + "/certs",
           TOKEN_STAND_IN: MOCK, OAUTH_TOKEN_BASE: MOCK, SESSION_CACHE_TTL_MS: "0", DISABLE_RATE_LIMIT: "1",
           GOOGLE_CLIENT_ID: "x", GOOGLE_CLIENT_SECRET: "y", GOOGLE_REDIRECT_URI: "http://localhost:4173/oauth/google/callback",
           MICROSOFT_CLIENT_ID: "x", MICROSOFT_CLIENT_SECRET: "y", MICROSOFT_REDIRECT_URI: "http://localhost:4173/oauth/microsoft/callback",
           GMAIL_API_BASE: MOCK, GOOGLE_CALENDAR_API_BASE: MOCK, GRAPH_API_BASE: MOCK },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let errs = ""; child.stderr.on("data", d => { errs += d; });
  try {
    const up = await waitFor(() => fetch(B + "/ready").then(r => r.ok), 300000, 500);   // it builds its database first
    ok("the push server started", !!up, errs.slice(-400));
    if (!up) return;
    await setup();
    const login = await (await fetch(B + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: ANN, password: "loadtest1234" }) })).json();
    const H = { Authorization: "Bearer " + login.token };
    const mailbox = async () => (await (await fetch(B + "/mailbox", { headers: H })).json()).providers || [];
    const health = async key => ((await mailbox()).find(p => p.key === key) || {}).health || {};
    const post = (p, body, headers = {}) => fetch(B + p, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: body == null ? undefined : JSON.stringify(body) });
    const claims = (over = {}) => ({ iss: "https://accounts.google.com", aud: B + "/push/google/gmail", email: SA, email_verified: true,
      iat: Math.floor(testNow() / 1000), exp: Math.floor(testNow() / 1000) + 3600, sub: "1234", ...over });
    const gmailNotice = (token, address = ANN) => post("/push/google/gmail",
      { message: { data: Buffer.from(JSON.stringify({ emailAddress: address, historyId: S.historyId })).toString("base64"), messageId: "m" + testNow() }, subscription: "projects/steward-test/subscriptions/gmail" },
      token ? { Authorization: "Bearer " + token } : {});

    // §1
    console.log("\n· §1 · the tick makes every channel");
    const rows = await waitFor(async () => { const r = await pushRows(); return r.length === 5 && r.every(x => x.status === "on") ? r : null; }, 20000);
    ok("§1 five channels are on: Gmail watch, Calendar channel, Graph Inbox, Sent Items and events", !!rows, JSON.stringify((await pushRows()).map(r => [r.kind, r.status, r.last_error])));
    const watch = S.calls.find(c => c.path === "/gmail/v1/users/me/watch");
    ok("§1 the Gmail watch names the Pub/Sub topic and only INBOX and SENT", watch && watch.body.topicName === TOPIC && JSON.stringify(watch.body.labelIds) === '["INBOX","SENT"]', JSON.stringify(watch && watch.body));
    const ch0 = S.gcalChannels[0];
    ok("§1 the Calendar channel points at Steward's endpoint, with a token", ch0 && ch0.type === "web_hook" && ch0.address === B + "/push/google/calendar" && (ch0.token || "").length >= 32, JSON.stringify(ch0));
    const subs = Object.values(S.graphSubs);
    ok("§1 three Graph subscriptions, each validated by echoing Graph's token", subs.length === 3 && S.graphValidated === 3
      && subs.map(s => s.resource).sort().join("|") === "me/events|me/mailFolders('Inbox')/messages|me/mailFolders('SentItems')/messages", JSON.stringify(subs.map(s => s.resource)));
    const mins = subs.length ? (new Date(subs[0].expirationDateTime) - testNow()) / 60e3 : 0;
    ok("§1 Graph is asked for its documented maximum (just under 10,080 minutes)", mins > 10060 && mins <= 10080, String(mins));
    const all = JSON.stringify(await pushRows());
    const secrets = [ch0 && ch0.token, ...subs.map(s => s.clientState)].filter(Boolean);
    ok("§1 no secret is stored as itself, only its hash", secrets.length === 4 && secrets.every(s => !all.includes(s)), String(secrets.length));
    // the first reads ran on the tick (nothing read yet), then push takes over
    await waitFor(async () => (await runs("google", "mail", "tick")) >= 1 && (await runs("microsoft", "calendar", "tick")) >= 1, 15000);

    // §2
    console.log("\n· §2 · a verified Gmail notice: one incremental read, the email logged");
    S.gmail.gm_rosa1 = gm("gm_rosa1", `Rosa Diaz <${ROSA}>`, ANN, "Coffee next week?", "Would love to catch up about the spring program.");
    S.historyId = 200; S.gmailPending = true;
    const pushBefore = await runs("google", "mail", "push");
    const r2 = await gmailNotice(jwt(claims()));
    ok("§2 the verified notice is acknowledged (204)", r2.status === 204, String(r2.status));
    const got2 = await waitFor(async () => (await logged("gm_rosa1")) === 1, 10000);
    ok("§2 …and Rosa's email is on her record within seconds", !!got2, errs.slice(-300));
    await sleep(800);
    ok("§2 …through exactly one read, marked push", (await runs("google", "mail", "push")) - pushBefore === 1, String((await runs("google", "mail", "push")) - pushBefore));
    const gRow = (await pushRows()).find(r => r.kind === "gmail");
    ok("§2 the channel records when the notice came", gRow && gRow.last_notified_at && gRow.notices >= 1, JSON.stringify(gRow && [gRow.last_notified_at, gRow.notices]));

    // §3
    console.log("\n· §3 · a verified Calendar notice logs the meeting");
    const gc = (await pushRows()).find(r => r.kind === "gcal");
    const ch = S.gcalChannels.find(c => c.id === gc.channel_id);
    const calNotice = (state, over = {}) => post("/push/google/calendar", null, { "X-Goog-Channel-ID": gc.channel_id, "X-Goog-Channel-Token": ch.token,
      "X-Goog-Resource-ID": ch.resourceId, "X-Goog-Resource-State": state, "X-Goog-Message-Number": "2", ...over });
    const calPush0 = await runs("google", "calendar", "push");
    const rs = await calNotice("sync");
    await sleep(800);
    ok("§3 a 'sync' notice is acknowledged and reads nothing", rs.status === 200 && (await runs("google", "calendar", "push")) === calPush0, String(rs.status));
    const start = new Date(testNow() + 2 * 864e5);
    S.gcal.push({ id: "gev_rosa", status: "confirmed", summary: "Coffee with Rosa", start: { dateTime: start.toISOString() },
      end: { dateTime: new Date(start.getTime() + 3600e3).toISOString() }, attendees: [{ email: ROSA }, { email: ANN }] });
    S.gcalPending = ["gev_rosa"];
    const r3 = await calNotice("exists");
    ok("§3 the verified change notice is acknowledged", r3.status === 200, String(r3.status));
    const got3 = await waitFor(async () => (await q(`SELECT 1 FROM calendar_events WHERE org_id=$1 AND provider='google' AND provider_event_id='gev_rosa'`, [ORG])).length === 1, 10000);
    ok("§3 …and the meeting with Rosa is on her record", !!got3, errs.slice(-300));
    ok("§3 …read once, as push, through the sync token", (await runs("google", "calendar", "push")) === calPush0 + 1
      && S.calls.some(c => c.path === "/calendar/v3/calendars/primary/events" && /syncToken=/.test(c.search)), String(await runs("google", "calendar", "push")));

    // §4
    console.log("\n· §4 · verified Graph notices log the Outlook email and meeting");
    const subOf = res => Object.values(S.graphSubs).find(s => s.resource === res);
    const graphNotice = (sub, over = {}) => post("/push/microsoft", { value: [{ subscriptionId: sub.id, clientState: sub.clientState, changeType: "created",
      resource: sub.resource, tenantId: "t1", subscriptionExpirationDateTime: sub.expirationDateTime, ...over }] });
    const when = new Date(testNow()).toISOString();
    S.inbox.push({ id: "ms_rosa1", subject: "Thank you", from: { emailAddress: { address: ROSA } }, toRecipients: [{ emailAddress: { address: ANN } }],
      ccRecipients: [], receivedDateTime: when, sentDateTime: when, body: { contentType: "text", content: "Thanks for the tour yesterday." },
      hasAttachments: false, conversationId: "conv_ms_rosa1", internetMessageHeaders: [] });
    S.graphPending.inbox = [{ id: "ms_rosa1" }];
    const r4 = await graphNotice(subOf("me/mailFolders('Inbox')/messages"));
    ok("§4 the verified Outlook notice is accepted (202)", r4.status === 202, String(r4.status));
    ok("§4 …and Rosa's Outlook email is on her record", !!(await waitFor(async () => (await logged("ms_rosa1")) === 1, 10000)), errs.slice(-300));
    const s2 = new Date(testNow() + 3 * 864e5);
    S.events.push({ id: "msev_rosa", subject: "Site visit", isCancelled: false, location: null,
      start: { dateTime: s2.toISOString().replace(/Z$/, ""), timeZone: "UTC" }, end: { dateTime: new Date(s2.getTime() + 3600e3).toISOString().replace(/Z$/, ""), timeZone: "UTC" },
      attendees: [{ emailAddress: { address: ROSA } }] });
    S.graphPending.calendar = [{ id: "msev_rosa" }];
    const r4b = await graphNotice(subOf("me/events"));
    ok("§4 the Outlook calendar notice logs the meeting", r4b.status === 202 && !!(await waitFor(async () =>
      (await q(`SELECT 1 FROM calendar_events WHERE org_id=$1 AND provider='microsoft' AND provider_event_id='msev_rosa'`, [ORG])).length === 1, 10000)), String(r4b.status));

    // §5
    console.log("\n· §5 · an unverified notice is refused, logged, and reads nothing");
    const pushRunsNow = async () => (await q(`SELECT COUNT(*)::int AS n FROM mailbox_sync_runs WHERE org_id=$1 AND trigger='push'`, [ORG]))[0].n;
    const before5 = await pushRunsNow();
    S.gmail.gm_rosa2 = gm("gm_rosa2", `Rosa Diaz <${ROSA}>`, ANN, "Second note", "Forged notices should not fetch me.");
    S.historyId = 300; S.gmailPending = true;
    const cases = [
      ["no token at all", await gmailNotice(null)],
      ["a token signed by another key", await gmailNotice(jwt(claims(), forger.privateKey))],
      ["the wrong audience", await gmailNotice(jwt(claims({ aud: "https://elsewhere.example/push" })))],
      ["the wrong service account", await gmailNotice(jwt(claims({ email: "someone@evil.iam.gserviceaccount.com" })))],
      ["an expired token", await gmailNotice(jwt(claims({ exp: Math.floor(testNow() / 1000) - 3600 })))],
      ["a Calendar notice with the wrong channel token", await calNotice("exists", { "X-Goog-Channel-Token": "not-the-token" })],
      ["a Calendar notice for an unknown channel", await calNotice("exists", { "X-Goog-Channel-ID": "stw-unknown" })],
      ["a Graph notice with the wrong clientState", await graphNotice(subOf("me/mailFolders('Inbox')/messages"), { clientState: "guess" })],
      ["a Graph notice for an unknown subscription", await graphNotice({ id: "sub_nobody", clientState: "x", resource: "me/events" })],
    ];
    cases.push(["a validation token carrying markup is not echoed", await fetch(B + "/push/microsoft?validationToken=" + encodeURIComponent("<script>alert(1)</script>"), { method: "POST" })]);
    for (const [what, r] of cases) ok(`§5 refused: ${what} (401)`, r.status === 401, String(r.status));
    await sleep(1200);
    ok("§5 …and not one of them started a read", (await pushRunsNow()) === before5, `${before5} -> ${await pushRunsNow()}`);
    ok("§5 …and the forged Gmail notice fetched nothing", (await logged("gm_rosa2")) === 0);
    ok("§5 …and each refusal is logged", (errs.match(/\[push\] refused/g) || []).length >= cases.length, String((errs.match(/\[push\] refused/g) || []).length));
    S.gmailPending = false; delete S.gmail.gm_rosa2;

    // §6
    console.log("\n· §6 · an expiring channel is renewed");
    await q(`UPDATE mailbox_push SET expires_at = NOW() + INTERVAL '1 day' WHERE org_id=$1 AND kind IN ('graph_inbox','gcal')`, [ORG]);
    await q(`UPDATE mailbox_push SET expires_at = NOW() + INTERVAL '5 days' WHERE org_id=$1 AND kind='gmail'`, [ORG]);
    const oldCal = { ...gc, token: ch.token };
    const inboxSub = subOf("me/mailFolders('Inbox')/messages");
    const mark6 = S.calls.length;
    const renewed = await waitFor(async () => {
      const r = await pushRows();
      return r.filter(x => ["graph_inbox", "gcal", "gmail"].includes(x.kind)).every(x => new Date(x.expires_at) - testNow() > 6 * 864e5) ? r : null;
    }, 15000);
    ok("§6 the three channels near expiry now run a week ahead", !!renewed, JSON.stringify((await pushRows()).map(r => [r.kind, r.expires_at])));
    const c6 = S.calls.slice(mark6);
    ok("§6 Graph extended the same subscription (PATCH)", c6.some(c => c.method === "PATCH" && c.path === `/v1.0/subscriptions/${inboxSub.id}`), c6.map(c => c.method + " " + c.path).join(" "));
    const gc2 = (renewed || []).find(r => r.kind === "gcal");
    ok("§6 the Calendar channel was replaced, and the old one stopped", gc2 && gc2.channel_id !== oldCal.channel_id && S.stopped.some(s => s.id === oldCal.channel_id), JSON.stringify(S.stopped));
    ok("§6 Gmail was watched again", c6.some(c => c.path === "/gmail/v1/users/me/watch"));
    const stale = await post("/push/google/calendar", null, { "X-Goog-Channel-ID": oldCal.channel_id, "X-Goog-Channel-Token": oldCal.token,
      "X-Goog-Resource-ID": ch.resourceId, "X-Goog-Resource-State": "exists" });
    ok("§6 a notice on the old Calendar channel is refused", stale.status === 401, String(stale.status));

    // §7
    console.log("\n· §7 · push on: the tick waits 30 minutes; push stops: back to 5");
    const h1 = await health("google");
    ok("§7 the panel says instant updates are on, with the last notice", h1.instant && h1.instant.on === true && h1.instant.sentence === "Instant updates: on" && !!h1.instant.lastNoticeAt && h1.instant.pollEveryMinutes === 30, JSON.stringify(h1.instant));
    const tick0 = await runs("google", "mail", "tick");
    await sleep(4500);   // three ticks
    ok("§7 while push is on, the tick does not read Gmail every tick", (await runs("google", "mail", "tick")) === tick0, `${tick0} -> ${await runs("google", "mail", "tick")}`);
    // The last notice was 40 minutes ago, the last read 31: the 30-minute
    // safety read is due. A message arrived and no notice announced it.
    await q(`UPDATE mailbox_sync_runs SET finished_at = NOW() - INTERVAL '31 minutes' WHERE org_id=$1 AND provider='google' AND kind='mail'`, [ORG]);
    await q(`UPDATE mailbox_push SET last_notified_at = NOW() - INTERVAL '40 minutes' WHERE org_id=$1 AND kind='gmail'`, [ORG]);
    S.gmail.gm_rosa3 = gm("gm_rosa3", `Rosa Diaz <${ROSA}>`, ANN, "No notice for this one", "Google never told Steward about me.");
    S.historyId = 400; S.gmailPending = true;
    const paused = await waitFor(async () => { const r = (await pushRows()).find(x => x.kind === "gmail"); return r && r.status === "paused" ? r : null; }, 10000);
    ok("§7 the safety read found a change no notice announced: instant updates paused", paused && paused.paused_reason === "stopped", JSON.stringify(paused));
    ok("§7 …and the email was still logged, by the safety read", (await logged("gm_rosa3")) === 1);
    const h2 = await health("google");
    ok("§7 the panel says so, in the words of the brief", h2.instant && h2.instant.on === false
      && h2.instant.sentence === "Instant updates paused: Google stopped sending. Reading every 5 minutes." && h2.instant.pollEveryMinutes === 5, JSON.stringify(h2.instant));
    const tick1 = await runs("google", "mail", "tick");
    await sleep(4000);
    ok("§7 …and the tick reads every time again", (await runs("google", "mail", "tick")) >= tick1 + 2, `${tick1} -> ${await runs("google", "mail", "tick")}`);
    ok("§7 …and it waits an hour before making the channel again", ((await pushRows()).find(x => x.kind === "gmail") || {}).status === "paused");
    const m2 = await health("microsoft");
    ok("§7 Outlook, still healthy, stays on", m2.instant && m2.instant.on === true && m2.instant.pollEveryMinutes === 30, JSON.stringify(m2.instant));
    // ── FIX-195: AN ARCHIVED ORGANIZATION'S MAILBOXES SLEEP ────────────────
    // A second organization, live throughout, whose Gmail gets the same notices.
    const { sealBag } = await import("../shared/secretBox.js");
    const token = org => sealBag({ accessToken: "tok_push1", refreshToken: "ref_push1", scope: null }, { aad: org });
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone)
             VALUES ($1,'PUSH-1 Live','push1-live',1,'active','team','America/New_York')`, [LIVE]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role,is_super_admin) VALUES
             ('u_push1_sam',$1,$2,$4,'Sam Ito','admin',false), ('u_push1_boss',$1,$3,$4,'Boss','admin',true)`, [LIVE, SAM, BOSS, PW]);
    await q(`INSERT INTO donors (id,org_id,name,email,stage,created_by,created_by_name) VALUES ('d_push1_live',$1,'Rosa Diaz',$2,'active','system:test','test')`, [LIVE, ROSA]);
    await q(`INSERT INTO mailbox_connections (id,org_id,user_id,provider,address,status,credentials_sealed,token_expires_at,created_by,created_by_name)
             VALUES ('mbx_push1_live',$1,'u_push1_sam','google',$2,'active',$3,NOW() + INTERVAL '1 day','system:test','test')`, [LIVE, SAM, token(LIVE)]);
    await q(`INSERT INTO mailbox_push (id,org_id,connection_id,user_id,provider,kind,expires_at,status,created_by)
             VALUES ('mpush_push1_live',$1,'mbx_push1_live','u_push1_sam','google','gmail',NOW() + INTERVAL '6 days','on','system:test')`, [LIVE]);
    const call = async (method, p, tok, body) => {
      const r = await fetch(B + p, { method, headers: { "Content-Type": "application/json", ...(tok ? { Authorization: "Bearer " + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
      return { status: r.status, body: await r.json().catch(() => ({})) };
    };
    // Archive and Restore are the super admin's own buttons, and a super admin always signs in with a code.
    const boss = await (async () => {
      const first = (await call("POST", "/auth/login", null, { email: BOSS, password: "loadtest1234" })).body.token;
      const { secret } = (await call("POST", "/me/mfa/setup", first, {})).body;
      return (await call("POST", "/me/mfa/enable", first, { code: require("../server/auth/totp").hotp(secret, Math.floor(testNow() / 30000)) })).body.token;
    })();
    const archive = () => call("POST", `/admin/orgs/${ORG}/archive`, boss, {});
    const restore = () => call("POST", `/admin/orgs/${ORG}/unarchive`, boss, {});
    const ann = login.token;
    const boxes = () => q(`SELECT provider, status, paused, credentials_sealed, last_error, calendar_error, retry_after, push_dates FROM mailbox_connections WHERE org_id=$1 AND user_id=$2 ORDER BY provider`, [ORG, UID]);
    const kept = (a, b) => a.length === 2 && JSON.stringify(a) === JSON.stringify(b) && a.every(c => c.status === "active" && c.credentials_sealed);
    const reads = async () => (await q(`SELECT COUNT(*)::int AS n FROM mailbox_sync_runs WHERE org_id=$1`, [ORG]))[0].n;
    const newEmail = async (id, subject) => {   // the same message in both mailboxes
      S.gmail[id] = gm(id, `Rosa Diaz <${ROSA}>`, ANN, subject, "Hello from Rosa.");
      const at = new Date(testNow()).toISOString();
      S.inbox.push({ id: "ms_" + id, subject, from: { emailAddress: { address: ROSA } }, toRecipients: [{ emailAddress: { address: ANN } }], ccRecipients: [],
        receivedDateTime: at, sentDateTime: at, body: { contentType: "text", content: "Hello from Rosa." }, hasAttachments: false, conversationId: "c_" + id, internetMessageHeaders: [] });
      S.historyId += 100; S.gmailPending = true; S.graphPending.inbox = [{ id: "ms_" + id }];
    };
    const newMeeting = (id, title) => {
      const from = new Date(testNow() + 4 * 864e5), to = new Date(from.getTime() + 3600e3);
      S.gcal.push({ id: "g_" + id, status: "confirmed", summary: title, start: { dateTime: from.toISOString() }, end: { dateTime: to.toISOString() }, attendees: [{ email: ROSA }, { email: ANN }] });
      S.gcalPending = ["g_" + id];
      const z = d => ({ dateTime: d.toISOString().replace(/Z$/, ""), timeZone: "UTC" });
      S.events.push({ id: "m_" + id, subject: title, isCancelled: false, location: null, start: z(from), end: z(to), attendees: [{ emailAddress: { address: ROSA } }] });
      S.graphPending.calendar = [{ id: "m_" + id }];
    };
    const met = async id => (await q(`SELECT COUNT(*)::int AS n FROM calendar_events WHERE org_id=$1 AND provider_event_id = ANY($2)`, [ORG, ["g_" + id, "m_" + id]]))[0].n;
    // The five-minute job forgets a sleeping mailbox's notices, so this puts them back first: one that was already on its way.
    const subRows = async () => (await pushRows()).filter(r => r.status === "on");
    const lateNotices = async saved => {
      const cal = saved.find(r => r.kind === "gcal"), chan = S.gcalChannels.find(c => c.id === cal.channel_id);
      const sub = kind => S.graphSubs[saved.find(r => r.kind === kind).channel_id];
      const sends = [["Gmail", () => gmailNotice(jwt(claims())), 204],
        ["Google Calendar", () => post("/push/google/calendar", null, { "X-Goog-Channel-ID": chan.id, "X-Goog-Channel-Token": chan.token, "X-Goog-Resource-ID": chan.resourceId, "X-Goog-Resource-State": "exists" }), 200],
        ["Outlook", () => graphNotice(sub("graph_inbox")), 202], ["the Outlook calendar", () => graphNotice(sub("graph_events")), 202]];
      const got = [];
      for (const [what, send, want] of sends) {
        let status = null;
        for (let i = 0; i < 5 && status !== want; i++) {
          for (const r of saved) await q(`INSERT INTO mailbox_push (id,org_id,connection_id,user_id,provider,kind,channel_id,resource_id,secret_hash,expires_at,status,last_notified_at,created_by)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'on',$11,'system:test') ON CONFLICT DO NOTHING`,
            [r.id, r.org_id, r.connection_id, r.user_id, r.provider, r.kind, r.channel_id, r.resource_id, r.secret_hash, r.expires_at, r.last_notified_at]);
          status = (await send()).status;
        }
        got.push([what, status === want]);
      }
      return got;
    };
    const settle = async () => { for (let n = -1; n !== S.calls.length;) { n = S.calls.length; await sleep(900); } };
    const asked = from => S.calls.slice(from).filter(c => c.path !== "/certs").map(c => c.method + " " + c.path);
    let jobs = 0;
    const runJob = async (name, connectionId) => {
      const id = `job_push1_${testNow()}_${++jobs}`;
      await q(`INSERT INTO job_queue (id,name,org_id,key,payload,status,priority,run_after,created_by,created_by_name)
               VALUES ($1,$2,$3,$1,$4::jsonb,'waiting',1,NOW(),'system:test','test')`, [id, name, ORG, JSON.stringify({ connectionId, userId: UID, orgId: ORG, provider: /_g$/.test(connectionId) ? "google" : "microsoft" })]);
      return !!(await waitFor(async () => { const [j] = await q(`SELECT status, last_error FROM job_queue WHERE id=$1`, [id]); return !j || j.status === "done" || j.last_error; }, 30000));
    };

    // Everything on and reading again before the archive.
    await q(`UPDATE mailbox_push SET retry_at=NOW() WHERE org_id=$1 AND status='paused'`, [ORG]);
    const saved = await waitFor(async () => { const r = await subRows(); return r.length === 5 ? r : null; }, 15000) || [];
    ok("§8 before the archive, every instant update is on", saved.length === 5, JSON.stringify((await pushRows()).map(r => [r.kind, r.status])));
    const started = await call("POST", "/oauth/google/start", ann, {});
    await settle();

    console.log("\n· §8 · archived: nothing is read, and nothing is disconnected");
    const before = await boxes();
    ok("§8 the organization is archived", (await archive()).status === 200);
    const gone8 = await waitFor(async () => !(await pushRows()).length, 8000);
    ok("§8 the five-minute job forgets its notices", !!gone8, JSON.stringify((await pushRows()).map(r => r.kind)));
    await settle();
    await newEmail("gm_arch", "Sent after the archive"); newMeeting("arch", "Lunch with Rosa");
    let mark = S.calls.length, runs0 = await reads();
    const late = await lateNotices(saved);
    ok("§8 a notice already on its way is answered, for Gmail, Google Calendar, Outlook and its calendar", late.every(x => x[1]), JSON.stringify(late));
    await settle();
    ok("§8 …and nothing is asked of Google or Microsoft", asked(mark).length === 0, asked(mark).join(", "));
    ok("§8 …no read starts and nothing is filed", (await reads()) === runs0 && (await logged("gm_arch")) + (await logged("ms_gm_arch")) + (await met("arch")) === 0, `${runs0} -> ${await reads()}`);
    await q(`UPDATE mailbox_connections SET token_expires_at=NOW() - INTERVAL '1 hour' WHERE org_id=$1`, [ORG]);
    mark = S.calls.length;
    await lateNotices(saved); await settle();
    ok("§8 with the stored access run out, a notice doesn't renew it", asked(mark).length === 0, asked(mark).join(", "));
    for (const [what, name] of [["a read that was already waiting", "mailboxSync"], ["a first read that was already waiting", "mailboxFirstRead"], ["a read from being restored a moment before", "mailboxWake"]]) {
      const ran = await runJob(name, "mbx_push1_g") && await runJob(name, "mbx_push1_m");
      ok(`§8 ${what} asks nothing, renews nothing and starts nothing`, ran && asked(mark).length === 0 && (await reads()) === runs0, asked(mark).join(", "));
    }
    ok("§8 both mailboxes are still connected, with their stored access", kept(await boxes(), before), JSON.stringify((await boxes()).map(c => [c.provider, c.status, !!c.credentials_sealed, c.last_error])));
    const rLive = await gmailNotice(jwt(claims()), SAM);
    ok("§8 meanwhile the live organization's mailbox reads the same notice", rLive.status === 204 && !!(await waitFor(async () =>
      (await q(`SELECT 1 FROM interactions WHERE org_id=$1 AND metadata->>'message_id'='gm_arch'`, [LIVE])).length === 1, 10000)), String(rLive.status));
    // Archived isn't "left the team": somebody removed meanwhile is still closed.
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role,deactivated_at) VALUES ('u_push1_kim',$1,'kim@push1.local',$2,'Kim Roe','staff',NOW())`, [ORG, PW]);
    await q(`INSERT INTO mailbox_connections (id,org_id,user_id,provider,address,status,credentials_sealed,created_by) VALUES ('mbx_push1_kim',$1,'u_push1_kim','google','kim@push1.local','active',$2,'system:test')`, [ORG, token(ORG)]);
    ok("§8 somebody removed from the team while it is archived is still disconnected", !!(await waitFor(async () =>
      (await q(`SELECT 1 FROM mailbox_connections WHERE id='mbx_push1_kim' AND status='disconnected' AND credentials_sealed IS NULL`)).length === 1, 8000)));

    console.log("\n· §9 · what a person is told there");
    const READS = "This organization is archived, so Steward isn't reading your email or calendar here. If it's brought back, Steward picks up from where it stopped.";
    const CONNECTS = "This organization is archived, so an inbox can't be connected here until it's brought back.";
    const CALENDAR = "This organization is archived, so Steward can't change your calendar until it's brought back.";
    const at9 = new Date(testNow() + 3 * 864e5).toISOString(), end9 = new Date(testNow() + 3 * 864e5 + 36e5).toISOString();
    const [visit] = await q(`SELECT id, starts_at FROM calendar_events WHERE org_id=$1 AND provider_event_id='gev_rosa'`, [ORG]);
    const [visitM] = await q(`SELECT id FROM calendar_events WHERE org_id=$1 AND provider_event_id='msev_rosa'`, [ORG]);
    mark = S.calls.length;
    const state = new URL(started.body.url || "http://x").searchParams.get("state");
    for (const [what, method, p, body, sentence] of [
      ["Read now on Gmail", "POST", "/mailbox/google/sync", {}, READS],
      ["Read now on Outlook", "POST", "/mailbox/microsoft/sync", {}, READS],
      ["the older Gmail read", "POST", "/gmail/sync", {}, READS],
      ["connecting Gmail", "POST", "/oauth/google/start", {}, CONNECTS],
      ["connecting Outlook", "POST", "/oauth/microsoft/start", {}, CONNECTS],
      ["coming back from Google after the archive", "POST", "/oauth/google/complete", { state, code: "c1" }, CONNECTS],
      ["booking a visit on Google", "POST", `/donors/${DONOR}/book-visit`, { startsAt: at9, endsAt: end9, provider: "google" }, CALENDAR],
      ["booking a visit on Outlook", "POST", `/donors/${DONOR}/book-visit`, { startsAt: at9, endsAt: end9, provider: "microsoft" }, CALENDAR],
      ["moving a visit", "POST", `/calendar/events/${visit.id}/move`, { startsAt: at9, endsAt: end9 }, CALENDAR],
      ["cancelling a visit", "POST", `/calendar/events/${visitM.id}/cancel`, {}, CALENDAR],
      ["turning Steward's dates on", "PUT", "/calendar/push-dates", { enabled: true }, CALENDAR],
      ["turning Steward's dates off", "PUT", "/calendar/push-dates", { enabled: false }, CALENDAR],
    ]) {
      const r = await call(method, p, ann, body);
      ok(`§9 ${what} is refused, and says why`, r.status === 409 && r.body.error === "org_archived" && r.body.sentence === sentence, JSON.stringify([r.status, r.body.error, r.body.sentence]));
    }
    const dates = await call("POST", "/calendar/push-dates/run", ann, {});
    ok("§9 bringing Steward's dates up to date does nothing, quietly", dates.status === 200 && dates.body.pushed === 0, JSON.stringify(dates.body));
    ok("§9 …and not one of them asked Google or Microsoft for anything, or changed a visit", asked(mark).length === 0
      && (await q(`SELECT starts_at FROM calendar_events WHERE id = ANY($1)`, [[visit.id, visitM.id]])).some(r => +r.starts_at === +visit.starts_at) && kept(await boxes(), before), asked(mark).join(", "));
    await q(`UPDATE mailbox_connections SET last_error='Gmail refused Steward''s permission. Reconnect to keep it working.', last_error_at=NOW() WHERE id='mbx_push1_g'`);
    await q(`UPDATE mailbox_sync_runs SET started_at=started_at - INTERVAL '3 days', finished_at=finished_at - INTERVAL '3 days' WHERE org_id=$1`, [ORG]);
    const card = (await call("GET", "/mailbox", ann)).body, words = JSON.stringify({ ...card, team: null });
    ok("§9 the card gives the archived sentence, and each mailbox its badge", card.archivedSentence === READS && card.providers.every(p => p.sentence === READS
      && p.badge.words === "Set up, nothing moving now · organization archived"), JSON.stringify([card.archivedSentence, card.providers.map(p => p.badge)]));
    ok("§9 …with no banner, no old error, no instant updates line, and never Reconnect or Connected", card.banner === null
      && card.providers.every(p => !p.lastError && !p.health.lastError && !p.health.instant && !p.health.stale) && !/Reconnect|Connected/.test(words), (/.{60}(Reconnect|Connected).{40}/.exec(words) || [])[0]);
    const samCard = (await call("GET", "/mailbox", (await call("POST", "/auth/login", null, { email: SAM, password: "loadtest1234" })).body.token)).body;
    ok("§9 the live organization's card says nothing about an archive", samCard.archivedSentence === null && samCard.connected === true && !/is archived|organization archived/.test(JSON.stringify(samCard)));
    await q(`UPDATE mailbox_connections SET last_error=NULL, last_error_at=NULL WHERE id='mbx_push1_g'`);
    await q(`UPDATE mailbox_sync_runs SET started_at=started_at + INTERVAL '3 days', finished_at=finished_at + INTERVAL '3 days' WHERE org_id=$1`, [ORG]);

    console.log("\n· §10 · brought back, it catches up at once");
    // Asleep long enough for its notices to be forgotten, and read minutes before: the 30-minute read isn't due.
    await waitFor(async () => !(await pushRows()).length, 8000);
    S.gmailPending = true;   // the live organization's read answered it, and the stand-in is one mailbox for both
    // Its last reads were three days ago, and the first ones after it is brought back take a while: what the card says meanwhile.
    await q(`UPDATE mailbox_sync_runs SET started_at=started_at - INTERVAL '3 days', finished_at=finished_at - INTERVAL '3 days' WHERE org_id=$1`, [ORG]);
    await q(`UPDATE mailbox_connections SET last_synced_at=last_synced_at - INTERVAL '3 days' WHERE org_id=$1`, [ORG]);
    S.slow = 1500;
    ok("§10 it is brought back", (await restore()).status === 200);
    const waking = (await call("GET", "/mailbox", ann)).body;
    const unread = (await q(`SELECT COUNT(*)::int AS n FROM mailbox_sync_runs WHERE org_id=$1 AND ok AND finished_at > NOW() - INTERVAL '1 day'`, [ORG]))[0].n === 0;
    ok("§10 …and until the first read is done the card tells nobody to reconnect, and doesn't say nothing is moving", unread && waking.banner === null
      && waking.providers.every(p => !p.health.stale && !p.health.banner && p.badge.words === "Moving · catching up") && !/Reconnect|nothing moving|not checked/.test(JSON.stringify(waking)),
      JSON.stringify([unread, waking.banner, waking.providers.map(p => p.badge.words)]));
    await q(`UPDATE mailbox_connections SET status='error', last_error='Outlook refused Steward''s permission. Reconnect to keep it working.' WHERE id='mbx_push1_m'`);
    const refusedCard = (await call("GET", "/mailbox", ann)).body.providers.find(p => p.key === "microsoft");
    ok("§10 …but one Microsoft had refused still says Reconnect", /Reconnect$/.test(refusedCard.health.banner || "") && refusedCard.badge.state === "attention", JSON.stringify([refusedCard.health.banner, refusedCard.badge.words]));
    await q(`UPDATE mailbox_connections SET status='active', last_error=NULL WHERE id='mbx_push1_m'`);
    S.slow = 0;
    const caught = await waitFor(async () => (await logged("gm_arch")) === 1 && (await logged("ms_gm_arch")) === 1 && (await met("arch")) === 2, 12000);
    // A red here says which mailbox wasn't read and what the server said about it.
    const why = caught ? [] : [await q(`SELECT provider, status, last_error, retry_after FROM mailbox_connections WHERE org_id=$1 ORDER BY provider`, [ORG]),
      await q(`SELECT provider, kind, trigger, ok, error FROM mailbox_sync_runs WHERE org_id=$1 ORDER BY started_at DESC LIMIT 6`, [ORG]), errs.slice(-600)];
    ok("§10 what arrived meanwhile is filed, from Gmail, Outlook and both calendars", !!caught, JSON.stringify([await logged("gm_arch"), await logged("ms_gm_arch"), await met("arch"), ...why]));
    await settle();
    ok("§10 …once each", (await logged("gm_arch")) === 1 && (await logged("ms_gm_arch")) === 1 && (await met("arch")) === 2);
    ok("§10 …and instant updates are on, not blamed on Google or Microsoft", (await subRows()).length === 5, JSON.stringify((await pushRows()).map(r => [r.kind, r.status, r.paused_reason])));
    const back = (await call("GET", "/mailbox", ann)).body;
    ok("§10 …and the card says so", back.archivedSentence === null && back.banner === null && back.providers.every(p => p.badge.state === "connected" && p.health.instant.sentence === "Instant updates: on"), JSON.stringify(back.providers.map(p => [p.badge.words, p.health.instant])));
    await newEmail("gm_back", "After it was brought back");
    await gmailNotice(jwt(claims()));
    ok("§10 …and the next notice is read", !!(await waitFor(async () => (await logged("gm_back")) === 1, 8000)));

    // Archived for a moment: a notice comes, isn't read, and the five-minute job may not have come round.
    await waitFor(async () => (await logged("ms_gm_back")) === 1, 1000);
    S.graphPending.inbox = [];
    await settle();
    const now = await subRows();
    await archive();
    await newEmail("gm_blink", "Sent while archived for a moment"); await lateNotices(now);
    await restore();
    ok("§10 archived for a moment and brought back, what arrived is read at once, not at the next half hour", !!(await waitFor(async () =>
      (await logged("gm_blink")) === 1 && (await logged("ms_gm_blink")) === 1, 9000)), JSON.stringify([await logged("gm_blink"), await logged("ms_gm_blink")]));
    await settle();

    // Archived while Google is finishing a sign-in, and while Steward's dates are going on.
    console.log("\n· §9 · archived in the middle of what a person pressed");
    const again = await call("POST", "/oauth/google/start", ann, {});
    const [hadG] = await q(`SELECT credentials_sealed, updated_at FROM mailbox_connections WHERE id='mbx_push1_g'`);
    S.slowToken = 1500; mark = S.calls.length;
    const finishing = call("POST", "/oauth/google/complete", ann, { state: new URL(again.body.url).searchParams.get("state"), code: "c2" });
    await waitFor(async () => S.calls.slice(mark).some(c => c.path === "/token"), 5000, 20);
    await archive();
    const finished = await finishing; S.slowToken = 0;
    const [hasG] = await q(`SELECT credentials_sealed, updated_at FROM mailbox_connections WHERE id='mbx_push1_g'`);
    ok("§9 archived while Google finishes a sign-in: nothing is stored, and it isn't called connected", finished.status === 409 && finished.body.sentence === CONNECTS
      && hasG.credentials_sealed === hadG.credentials_sealed, JSON.stringify([finished.status, finished.body.sentence]));
    await restore(); await settle();
    const soon = dayOffset(5);
    for (let i = 0; i < 4; i++) await q(`INSERT INTO tasks (id,org_id,title,due,assigned_to,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'system:test','test')`, ["tk_push1_" + i, ORG, "Step " + i, soon, UID]);
    S.slowDates = 600; mark = S.calls.length;
    const adding = call("PUT", "/calendar/push-dates", ann, { enabled: true });
    const firstDate = await waitFor(async () => S.calls.slice(mark).some(c => c.method === "POST" && c.path === "/calendar/v3/calendars/primary/events"), 5000, 20);
    await archive();
    const added = await adding; S.slowDates = 0;
    const [sw] = await q(`SELECT push_dates FROM mailbox_connections WHERE id='mbx_push1_g'`);
    ok("§9 archived while Steward's dates go on: it stops, says so, and the switch is as it was", !!firstDate && added.status === 409 && added.body.sentence === CALENDAR && sw.push_dates !== true,
      JSON.stringify([!!firstDate, added.status, added.body.sentence, sw.push_dates]));
    await restore();
    await waitFor(async () => !(await q(`SELECT 1 FROM calendar_pushes WHERE org_id=$1`, [ORG])).length, 8000);
    await q(`DELETE FROM tasks WHERE id LIKE 'tk_push1_%'`); await settle();

    // Archived in the middle of three slow reads, one of each kind.
    console.log("\n· §8 · archived in the middle of a read");
    for (let i = 0; i < 6; i++) await newEmail("gm_mid" + i, "Midway " + i);
    newMeeting("mid", "Visit Rosa");
    S.slow = 700; mark = S.calls.length;
    const slow = [["Gmail", call("POST", "/mailbox/google/sync", ann, { what: "mail" })], ["Outlook", call("POST", "/mailbox/microsoft/sync", ann, { what: "mail" })], ["Google Calendar", call("POST", "/mailbox/google/sync", ann, { what: "calendar" })]];
    const under = await waitFor(async () => asked(mark).some(c => /gmail.*messages/.test(c)) && asked(mark).some(c => /me\/messages/.test(c)) && asked(mark).some(c => /primary\/events/.test(c)), 5000, 20);
    await archive();
    const midAt = S.calls.length;
    const answers = await Promise.all(slow.map(async ([what, r]) => [what, await r]));
    S.slow = 0; await settle();
    const midFiled = (await q(`SELECT COUNT(*)::int AS n FROM interactions WHERE org_id=$1 AND metadata->>'subject' LIKE 'Midway%'`, [ORG]))[0].n + await met("mid");
    ok("§8 a read under way when it is archived files nothing", !!under && midFiled === 0, `${midFiled} filed, ${asked(mark).length} asked, ${S.calls.length - midAt} after`);
    ok("§8 …and says why to the person who pressed Read now", answers.every(([, r]) => r.status === 409 && r.body.sentence === READS), JSON.stringify(answers.map(([w, r]) => [w, r.status, r.body.sentence])));
    const [bad] = await q(`SELECT COUNT(*)::int AS n FROM mailbox_sync_runs WHERE org_id=$1 AND (ok=false OR error IS NOT NULL OR finished_at IS NULL)`, [ORG]);
    ok("§8 …and leaves no error, no failed read, and both mailboxes connected", bad.n === 0 && (await boxes()).every(c => c.status === "active" && c.credentials_sealed && !c.last_error && !c.calendar_error && !c.retry_after), JSON.stringify([bad.n, (await boxes()).map(c => [c.status, c.last_error, c.calendar_error])]));
    const off = await call("POST", "/oauth/google/disconnect", ann, {}), off2 = await call("POST", "/oauth/microsoft/disconnect", ann, { removeLogged: true });
    ok("§9 Disconnect, and Disconnect and remove, still work while it is archived", off.status === 200 && off2.status === 200 && (await boxes()).every(c => c.status === "disconnected" && !c.credentials_sealed), JSON.stringify([off.body, off2.body]));
    const none = (await call("GET", "/mailbox", ann)).body;
    ok("§9 …and with nothing connected the card says an inbox can't be connected here", none.archivedSentence === CONNECTS && none.connected === false, none.archivedSentence);
  } finally {
    child.kill();
    mock.close();
    await closeDb();
    await admin(`DROP DATABASE IF EXISTS ${OWN_DB} WITH (FORCE)`).catch(e => console.error("drop", e.message));
  }
  summary();
})().catch(e => { console.error(e); process.exit(1); });
