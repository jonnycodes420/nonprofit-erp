// tests/lib/connect3Square.js — CONNECT-3, run by tests/oauth-state.test.js §9–§12.
//
//     A PERSON WHO CLICKS CONNECT FOR SQUARE AND APPROVES ON SQUARE'S SCREEN
//     ENDS UP CONNECTED, AND WHEN ANY PROVIDER REFUSES A TOKEN SWAP, THE
//     FAILURE PAGE STATES THAT PROVIDER'S OWN WORDS.
//
// On prod, 7 Dec, Connect for Square came back "Square refused to finish the
// connection: the provider did not accept the request." The registry had
// `pkce: true` for Square, so authorize sent a code_challenge and the token
// swap sent the client secret AND the code verifier. Square's two flows do not
// mix: the code flow sends the secret, the PKCE flow sends a verifier instead.
// Square answered 400, in its own `{"errors":[{"detail":…}]}` shape, which the
// route did not read, so the reason never reached the screen.
//
// WHAT IS ASSERTED:
//   §9  the registry: Square's authorize URL carries no code_challenge, and its
//       token swap carries client_secret and NO code_verifier, even when an old
//       oauth_states row still holds a verifier (red on 187dbfa)
//   §10 providerErrorText reads every shape (error_description, error,
//       message, Square's errors[].detail joined) and never returns a secret
//   §11 END TO END against a stand-in for Square's token endpoint that answers
//       the way Square does (400 to a secret + verifier mix): Start → the
//       consent URL has no challenge → Complete with a good code → Connected,
//       a giving_sources row with sealed tokens, and the stand-in saw the secret
//       and no verifier
//   §13 WHICH SQUARE (CONNECT-5): a server whose SQUARE_API_BASE is Square's sandbox signs in, swaps the code and refreshes
//       on connect.squareupsandbox.com; one with the live host, or nothing set (prod), on connect.squareup.com. Red when
//       the three read the registry's fixed URLs: staging's sandbox app was "Unable to find client by that client_id"
//   §12 an expired code: the stand-in answers 400 with errors[].detail, and the
//       sentence the failure page shows quotes that detail, not the status
//       code and not the secret
//
// HOW IT WOULD GO RED: put `pkce: true` back on Square (§9, §11), or read only
// `error_description || error` again (§10, §12). Verified both ways.
//
// NO REAL PROVIDER IS CONTACTED: a child server is booted with
// OAUTH_TOKEN_BASE pointed at a stand-in on a loopback port (the
// GMAIL_API_BASE pattern; refused when NODE_ENV=production).

const http = require("http");
const net = require("net");
const path = require("path");
const { spawn } = require("child_process");
const bcrypt = require("bcryptjs");

const freePort = () => new Promise(r => { const sv = net.createServer(); sv.listen(0, () => { const p = sv.address().port; sv.close(() => r(p)); }); });

const ORG = "org_connect3sq";
const EMAIL = "admin@connect3.local";
const FAKE_ID = "sq0idp-connect3-fake-app";
const FAKE_SECRET = "sq0csp-connect3-fake-secret-do-not-show";
const EXPIRED_DETAIL = "Authorization code is expired (stand-in)";

const childEnv = (port, self) => ({ ...process.env, PORT: String(port), BASE: self, DISABLE_BACKGROUND_TICKS: "1", TEST_MODE: "1", SENTRY_DSN: "",
  JWT_SECRET: process.env.JWT_SECRET || "local-test-secret",
  RESEND_API_KEY: process.env.RESEND_API_KEY || "re_dummy_local",
  STEWARD_CREDENTIAL_KEY: process.env.STEWARD_CREDENTIAL_KEY || "connect3-suite-credential-key-0123456789",
  SQUARE_APP_ID: FAKE_ID, SQUARE_APP_SECRET: FAKE_SECRET,
  SQUARE_REDIRECT_URI: "https://app.example/oauth/square/callback" });

async function squareSignIn({ ok, q }) {
  // ── THE STAND-IN FOR SQUARE'S TOKEN ENDPOINT ───────────────────────────
  const seen = [];
  const mockPort = await freePort();
  const mock = http.createServer((req, res) => {
    let raw = "";
    req.on("data", c => { raw += c; });
    req.on("end", () => {
      let b = {};
      try { b = JSON.parse(raw); } catch {}
      seen.push({ path: req.url, body: b, host: req.headers["x-square-host"] || null });
      const send = (status, obj) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };
      if (req.url !== "/oauth2/token") return send(404, { errors: [{ detail: "not found" }] });
      // Square's rule: the code flow sends the secret, PKCE sends a verifier
      // instead. Both at once is a 400.
      if (b.client_secret && b.code_verifier)
        return send(400, { errors: [{ category: "INVALID_REQUEST_ERROR", code: "BAD_REQUEST",
          detail: "Send client_secret or code_verifier, not both (stand-in)" }] });
      if (b.code === "expired-code")
        // It echoes the secret, as a worst case: it must not reach the screen.
        return send(400, { errors: [{ category: "INVALID_REQUEST_ERROR", code: "BAD_REQUEST",
          detail: `${EXPIRED_DETAIL} for client_secret ${b.client_secret}` }] });
      if (b.client_secret !== FAKE_SECRET) return send(401, { message: "Not Authorized", type: "service.not_authorized" });
      return send(200, { access_token: "EAAA-connect3-access", refresh_token: "EQAA-connect3-refresh",
        expires_in: 30 * 86400,
        merchant_id: "MLCONNECT3FAKE", token_type: "bearer" });
    });
  });
  await new Promise(r => mock.listen(mockPort, r));

  // ── A CHILD SERVER POINTED AT IT ───────────────────────────────────────
  const port = await freePort();
  let self = `http://localhost:${port}`;
  const O = await import("../../shared/oauth.js");
  // The suite's helpers talk to the battery's server; these talk to the child.
  const call = async (method, p, token, body) => {
    const r = await fetch(self + p, { method, headers: { "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); let parsed = text; try { parsed = JSON.parse(text); } catch {}
    return { status: r.status, body: parsed };
  };
  const api = call;
  const login = async email => {
    const j = (await call("POST", "/auth/login", null, { email, password: "loadtest1234" })).body;
    if (j && j.mfaSetupRequired && j.token) {
      const TOTP = require("../../server/auth/totp");
      const st = (await call("POST", "/me/mfa/setup", j.token, {})).body;
      const en = (await call("POST", "/me/mfa/enable", j.token, { code: TOTP.hotp(st.secret, Math.floor(require("../clock").testNow() / 30000)) })).body;
      return en.token;
    }
    if (!j || !j.token) throw new Error("login failed: " + JSON.stringify(j));
    return j.token;
  };

  // ── §9 · THE REGISTRY ──────────────────────────────────────────────────
  {
    ok("§9 Square is the code flow, not PKCE", O.PROVIDERS.square.pkce === false, O.PROVIDERS.square.pkce);
    const url = O.authorizeUrl("square", { clientId: FAKE_ID, redirectUri: "https://app.example/oauth/square/callback",
      state: "s", codeChallenge: "a-challenge-the-route-would-not-make" });
    ok("§9 Square's authorize URL sends no code_challenge", !/code_challenge/.test(url), url);
    const swap = O.tokenRequest("square", { code: "c", redirectUri: "https://app.example/oauth/square/callback",
      clientId: FAKE_ID, clientSecret: FAKE_SECRET, codeVerifier: "a-verifier-left-on-an-old-state-row" });
    const body = JSON.parse(swap.body);
    ok("§9 the Square token swap sends client_secret", body.client_secret === FAKE_SECRET);
    ok("§9 …and no code_verifier, even when a state row holds one", !("code_verifier" in body), Object.keys(body));
    const refresh = JSON.parse(O.tokenRequest("square", { refreshToken: "r", clientId: FAKE_ID, clientSecret: FAKE_SECRET }).body);
    ok("§9 the Square refresh sends the secret and no verifier",
      refresh.client_secret === FAKE_SECRET && !("code_verifier" in refresh) && refresh.grant_type === "refresh_token");
    // Xero still pairs PKCE with its secret; this build does not change it.
    const xero = O.tokenRequest("xero", { code: "c", redirectUri: "r", clientId: "x", clientSecret: "y", codeVerifier: "v" });
    ok("§9 Xero is unchanged: still PKCE alongside Basic auth", /code_verifier=v/.test(xero.body) && !!xero.basic);
  }

  // ── §10 · ONE READER FOR EVERY PROVIDER'S SHAPE ─────────────────────────
  {
    const T = O.providerErrorText;
    ok("§10 error_description wins", T({ error: "invalid_grant", error_description: "Code expired." }) === "Code expired");
    ok("§10 a bare OAuth error is read", T({ error: "invalid_client" }) === "invalid_client");
    ok("§10 a message is read", T({ message: "Not Authorized", type: "service.not_authorized" }) === "Not Authorized");
    ok("§10 Square's errors[].detail is read and joined",
      T({ errors: [{ detail: "First thing." }, { detail: "Second thing" }] }) === "First thing.; Second thing",
      T({ errors: [{ detail: "First thing." }, { detail: "Second thing" }] }));
    ok("§10 an empty or unreadable body says the plain phrase",
      T({}) === O.PROVIDER_REFUSED && T(null) === O.PROVIDER_REFUSED && T({ errors: [] }) === O.PROVIDER_REFUSED);
    const leaked = T({ errors: [{ detail: `bad secret ${FAKE_SECRET}` }] }, { secrets: [FAKE_SECRET] });
    ok("§10 a secret the provider echoes is cut out", !leaked.includes(FAKE_SECRET) && /\[hidden\]/.test(leaked), leaked);
    ok("§10 the text is one bounded line",
      T({ error_description: "a\nb\r\n" + "x".repeat(900) }).length <= 300 && !/\n/.test(T({ error_description: "a\nb" })));
  }

  // ── §11 / §12 · END TO END ───────────────────────────────────────────────
  const child = spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, "..", ".."),
    env: { ...childEnv(port, self), OAUTH_TOKEN_BASE: `http://localhost:${mockPort}` },
    stdio: ["ignore", "ignore", process.env.CONNECT3_DEBUG ? "inherit" : "ignore"],
  });
  try {
    let up = false;
    for (let i = 0; i < 120 && !up; i++) { await new Promise(r => setTimeout(r, 1000)); up = await fetch(self + "/health").then(r => r.ok).catch(() => false); }
    ok("§11 a server pointed at the Square stand-in started", up);

    const clean = async () => {
      for (const t of ["oauth_states", "giving_sources", "audit_log", "users"])
        await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
      for (const t of ["fin_transactions", "budgets", "accounts", "fin_funds"])
        await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
      await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).catch(() => {});
    };
    const seed = async () => {
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan)
             VALUES ($1,'Connect Three Test','connect3-test',1,'active','team')`, [ORG]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Admin','admin')`,
      [`u_${ORG}`, ORG, EMAIL, bcrypt.hashSync("loadtest1234", 10)]);
    };
    await clean(); await seed();
    const tok = await login(EMAIL);

    // The person's clicks: Connect → Square's screen → back with a code.
    const start = async () => {
      const s = await api("POST", "/oauth/square/start", tok, {});
      const u = new URL(s.body?.url || "http://x/");
      return { s, u, state: u.searchParams.get("state") };
    };
    const first = await start();
    ok("§11 Start answers with Square's consent URL", first.s.status === 200 && first.u.host === "connect.squareup.com", first.s.body);
    ok("§11 …which asks for no code_challenge", !first.u.searchParams.has("code_challenge"), first.u.search);
    const [row] = await q(`SELECT code_verifier FROM oauth_states WHERE state=$1`, [first.state]);
    ok("§11 …and keeps no verifier for the swap", row && row.code_verifier === null, row);

    const done = await api("POST", "/oauth/square/complete", tok, { state: first.state, code: "good-code" });
    ok("§11 approving on Square's screen ends up connected", done.status === 200 && done.body?.ok === true, done.body);
    ok("§11 …with the sentence the card reads", /^Square is connected\./.test(done.body?.sentence || ""), done.body?.sentence);
    const swap = seen.filter(x => x.body?.grant_type === "authorization_code").pop();
    ok("§11 the token swap Square saw carried the secret and no verifier",
      swap && swap.body.client_secret === FAKE_SECRET && !("code_verifier" in swap.body), swap && Object.keys(swap.body));
    const [gs] = await q(`SELECT status, credentials_sealed IS NOT NULL AS sealed, provider_account_id FROM giving_sources WHERE org_id=$1 AND provider='square'`, [ORG]);
    ok("§11 a Square giving source is active with sealed tokens",
      gs && gs.status === "active" && gs.sealed === true && gs.provider_account_id === "MLCONNECT3FAKE", gs);

    // ── §12 · A REFUSED SWAP SAYS SQUARE'S OWN WORDS ──────────────────────
    const second = await start();
    const bad = await api("POST", "/oauth/square/complete", tok, { state: second.state, code: "expired-code" });
    const sentence = String(bad.body?.sentence || "");
    ok("§12 an expired code is refused", bad.status === 502 && bad.body?.error === "exchange_failed", bad.body);
    ok("§12 …and the failure page says Square's own words", sentence.includes(EXPIRED_DETAIL), sentence);
    ok("§12 …not the plain phrase", !sentence.includes(O.PROVIDER_REFUSED), sentence);
    ok("§12 …with no status code and no secret in it", !/\b400\b/.test(sentence) && !sentence.includes(FAKE_SECRET), sentence);
    ok("§12 …and it still says nothing was connected", /Nothing was connected\.$/.test(sentence), sentence);

    await clean();

    // ── §13 · WHICH SQUARE ────────────────────────────────────────────────
    const LIVE = "connect.squareup.com", SANDBOX = "connect.squareupsandbox.com";
    for (const [label, base, want] of [["prod (nothing set)", null, LIVE], ["the live host named", `https://${LIVE}/v2`, LIVE], ["sandbox", `https://${SANDBOX}/v2`, SANDBOX]]) {
      const a = new URL(O.authorizeUrl("square", { clientId: "x", redirectUri: "r", state: "s", apiBase: base }));
      const swapUrl = O.tokenRequest("square", { code: "c", redirectUri: "r", clientId: "x", clientSecret: "y", apiBase: base }).url;
      const freshUrl = O.tokenRequest("square", { refreshToken: "r", clientId: "x", clientSecret: "y", apiBase: base }).url;
      ok(`§13 ${label}: the three addresses`, a.origin + a.pathname === `https://${want}/oauth2/authorize` && swapUrl === `https://${want}/oauth2/token` && freshUrl === swapUrl, { a: a.href, swapUrl, freshUrl });
    }
    ok("§13 a host that only looks like the sandbox is not it", new URL(O.authorizeUrl("square", { clientId: "x", apiBase: "https://connect.squareupsandbox.com.example/v2" })).hostname === LIVE);
    child.kill();
    for (const [label, base, want] of [["prod", null, LIVE], ["sandbox", `https://${SANDBOX}/v2`, SANDBOX]]) await whichSquare({ ok, q, O, seen, mockPort, label, base, want, clean, seed, call, login, at: p => { self = p; } });
  } finally {
    child.kill();
    mock.close();
  }
}

// One server per setting, driven as a person does: Connect, approve, and later a check after the token has run out.
async function whichSquare({ ok, q, seen, mockPort, label, base, want, clean, seed, call, login, at }) {
  const port = await freePort(), url = `http://localhost:${port}`; at(url);
  const env = { ...childEnv(port, url), SQUARE_STAND_IN: `http://localhost:${mockPort}` };
  delete env.OAUTH_TOKEN_BASE; delete env.SQUARE_API_BASE; if (base) env.SQUARE_API_BASE = base;
  const child = spawn(process.execPath, ["--require", path.join(__dirname, "squareHostStub.js"), "server.js"], { cwd: path.join(__dirname, "..", ".."), env, stdio: ["ignore", "ignore", process.env.CONNECT3_DEBUG ? "inherit" : "ignore"] });
  try {
    for (let i = 0; i < 120; i++) { await new Promise(r => setTimeout(r, 1000)); if (await fetch(url + "/health").then(r => r.ok).catch(() => false)) break; }
    await clean(); await seed();
    const tok = await login(EMAIL), from = seen.length;
    const hosts = grant => seen.slice(from).filter(x => x.body && x.body.grant_type === grant).map(x => x.host);
    const u = new URL((await call("POST", "/oauth/square/start", tok, {})).body.url);
    ok(`§13 ${label}: Connect opens ${want}`, u.hostname === want, u.hostname);
    const done = await call("POST", "/oauth/square/complete", tok, { state: u.searchParams.get("state"), code: "good-code" });
    ok(`§13 ${label}: the code is swapped there`, done.status === 200 && hosts("authorization_code").join() === want, { status: done.status, hosts: hosts("authorization_code") });
    const [gs] = await q("UPDATE giving_sources SET token_expires_at = NOW() - INTERVAL '1 hour' WHERE org_id=$1 AND provider='square' RETURNING id", [ORG]);
    await call("POST", `/giving-sources/${gs && gs.id}/sync`, tok, {});
    const r = hosts("refresh_token");
    ok(`§13 ${label}: and a token that ran out is refreshed there`, r.length > 0 && r.every(h => h === want), r);
    await clean();
  } finally { child.kill(); }
}

module.exports = { squareSignIn };
