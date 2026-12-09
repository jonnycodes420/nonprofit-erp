## CONNECT-3 · Square's sign-in finishes, and every refused sign-in says the provider's own reason (2026-12-08)

- **The cause.** `shared/oauth.js` had `pkce: true` for Square, so authorize sent a `code_challenge` and the
  token swap sent the client secret AND the code verifier. Square's code flow takes the secret; its PKCE flow
  takes a verifier instead of one. The mix is a 400. Square is now the code flow end to end: no challenge, the
  secret, no verifier, and `tokenRequest` only sends a verifier when the registry says PKCE (an old
  `oauth_states` row holding one no longer leaks it into the swap). The code flow, not PKCE-without-secret,
  because PKCE refresh tokens are single use and last 90 days, and Steward refreshes with the secret and does
  not rotate.
- **The reason went nowhere.** Every swap and refresh read `error_description || error`, the OAuth spec's
  shape. Square answers `{"errors":[{"detail":…}]}`. `providerErrorText(body, { secrets })` in
  `shared/oauth.js` reads every shape (error_description, error, message, errors[].detail joined), cuts out
  any secret the caller names, and is one bounded line. All five sites use it: the org Connect swap and
  refresh (`server/finance/connections.js`), the sales mailbox swap (`server/admin/sales/routesB.js`) and the
  two mailbox refreshes (console only). The status code stays in the console.
- **A seam, not a hole.** `OAUTH_TOKEN_BASE` (`server/shared/oauthFlow.js` `tokenEndpoint`) points the token
  swap at a stand-in, the GMAIL_API_BASE pattern. It is honoured only under `TEST_MODE=1` and never on a
  Railway deployment, so a stray variable cannot send a real code elsewhere.
- **Proof.** `tests/oauth-state.test.js` §9–§12 (`tests/lib/connect3Square.js`): registry checks, every error
  shape, and a whole Connect against a stand-in that answers as Square does. Red with `pkce: true` (10
  failures, including the prod sentence) and red with the old error read (§12); green after. The same clicks
  were walked on a local `NODE_ENV=production` build.
- **Why not staging first.** Staging has no `SQUARE_APP_SECRET`, so its Square card says "isn't available
  yet" and never reaches the swap (`docs/needs-jonathan/CONNECT-3.md`).
