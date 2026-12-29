// tests/order5-first-password.test.js · ORDER-5 item 1. A NEW CUSTOMER CAN SIGN IN AGAIN TOMORROW.
//
// Security: the account an order makes must be one its owner can sign in to with a password she chose, in
// her own org. A fixture order for an org with nobody in it (made-up names) is signed, the card goes in (the
// billing webhook), the one-time key trades for a session; she is asked for a password, may skip once, sets
// one, and then POST /auth/login with that password succeeds as the made org's admin (not Harborlight, not any
// other org). Saving revokes nothing else: the session she is in still works.
//
// HOW IT GOES RED
//   on main                    GET/POST /onboard/first-password don't exist (404), and the password she would
//                              choose was never stored: the second sign-in fails.
//   ORDER5_PLANT=randomhash    the old random-hash path: saving clears the prompt but keeps the random hash,
//                              so POST /auth/login with her password is refused.
"use strict";
const http = require("http");
const crypto = require("crypto");
const { ok, summary, login, api, q, closeDb, BILLING_MOCK_PORT, BASE } = require("./helpers");
const F = require("./lib/order3Fixture");

const stripe = require("stripe")("sk_test_dummy");
const SECRET = "whsec_localtest";
const HOME = "org_order5_home", ORG = "org_order5_wren";
const SUPER = "order5-super@example.org", SIGNER = "order5-signer@wren-hollow.example";
const CHOSEN = "wren-hollow-chosen-7";

const sessions = new Map();
function startMock() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      let b = ""; req.on("data", c => b += c);
      req.on("end", () => {
        const u = req.url.split("?")[0], f = new URLSearchParams(b);
        res.setHeader("Content-Type", "application/json");
        const send = o => res.end(JSON.stringify(o));
        if (req.method === "POST" && u === "/v1/checkout/sessions") {
          const id = "cs_test_order5_" + (sessions.size + 1), metadata = {};
          for (const [k, v] of f) { const m = k.match(/^metadata\[(\w+)\]$/); if (m) metadata[m[1]] = v; }
          sessions.set(id, { id, object: "checkout.session", status: "open", metadata, success_url: f.get("success_url") });
          return send({ id, object: "checkout.session", url: "https://checkout.stripe.test/order5" });
        }
        if (req.method === "GET" && ["/v1/subscriptions", "/v1/checkout/sessions"].includes(u)) return send({ object: "list", has_more: false, data: [] });   // FIX-214: asked before a page opens
        if (req.method === "GET" && /^\/v1\/checkout\/sessions\//.test(u) && sessions.has(u.split("/")[4])) return send(sessions.get(u.split("/")[4]));
        if (req.method === "GET" && /^\/v1\/prices/.test(u)) return send({ object: "list", data: [], id: "price_x", product: F.PRODUCT, unit_amount: 100, currency: "usd", recurring: { interval: "month" } });
        if (req.method === "GET" && u === "/v1/products/search") return send({ object: "search_result", data: [{ id: F.PRODUCT, object: "product" }] });
        if (req.method === "GET" && /^\/v1\/subscriptions\//.test(u)) return send({ id: u.split("/")[3], object: "subscription", status: "trialing", trial_end: null, default_payment_method: { id: "pm_o5", card: { brand: "visa", last4: "4242" } } });
        if (req.method === "POST" && u === "/v1/customers") return send({ id: "cus_order5_new", object: "customer" });
        if (req.method === "POST" && u === "/v1/invoiceitems") return send({ id: "ii_order5", object: "invoiceitem" });
        res.statusCode = 404; send({ error: { message: "mock: " + req.method + " " + req.url } });
      });
    });
    srv.listen(BILLING_MOCK_PORT, () => resolve(srv));
  });
}
async function fireBilling(id, object) {
  const payload = JSON.stringify({ id, type: "checkout.session.completed", data: { object } });
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
  return (await fetch(BASE + "/billing/webhook", { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": header }, body: payload })).status;
}
const signIn = (email, password) => F.pub("POST", "/auth/login", { email, password });

(async () => {
  console.log("ORDER-5: a new customer can sign in again tomorrow\n");
  const mock = await startMock();
  await q(`DELETE FROM users WHERE lower(email) = ANY($1)`, [[SUPER, SIGNER]]);
  await F.wipe(ORG);
  await F.mkOrg(HOME, "Order Five Home (fixture)");
  // An org with nobody in it, the shape "Make their Steward org" leaves (no trial, no plan status yet).
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,trial_ends_at,timezone) VALUES ($1,'Wren Hollow Food Shelf',$2,0,NULL,NULL,'America/New_York')`, [ORG, "order5-wren"]);
  await F.mkUser("u_order5_super", HOME, SUPER, "admin", true);
  const sup = await login(SUPER);

  // She signs, and the card step's Checkout carries the one-time key.
  const { made, token } = await F.makeOrder(sup, ORG, { signerName: "Odalie Wrenfield", signerEmail: SIGNER });
  const { r: signed } = await F.sign(token, "Odalie Wrenfield");
  const s = [...sessions.values()].pop();
  const key = s ? decodeURIComponent((String(s.success_url).match(/[?&]k=([^&]+)/) || [])[1] || "") : "";
  ok("she signs the order and the card step lands her with a one-time key", made.status === 201 && signed.status === 200 && key.length >= 30, { made: made.status, signed: signed.body });

  // The card goes in; she is the org's first admin; the key trades for a session.
  await fireBilling("evt_order5_" + crypto.randomBytes(4).toString("hex"), { id: s.id, object: "checkout.session", mode: "subscription", customer: "cus_order5_new", subscription: "sub_order5", metadata: s.metadata });
  s.status = "complete";
  const traded = await F.pub("POST", "/public/order-signin", { sessionId: s.id, key });
  const tok = traded.body && traded.body.token;
  ok("the card goes in and her key trades for a session in the made org", traded.status === 200 && tok && traded.body.org && traded.body.org.id === ORG, { status: traded.status, body: traded.body });

  // The first screen asks for a password.
  const ask = await api("GET", "/onboard/first-password", tok);
  ok("the first thing she is asked: choose a password (with the welcome screen's facts)", ask.status === 200 && ask.body.due === true && ask.body.skipped === false
    && ask.body.welcome && ask.body.welcome.orgName === "Wren Hollow Food Shelf" && ask.body.welcome.order && ask.body.welcome.order.number === made.body.orderNumber, ask.body);
  const skip1 = await api("POST", "/onboard/first-password/skip", tok, {});
  const skip2 = await api("POST", "/onboard/first-password/skip", tok, {});
  const after = await api("GET", "/onboard/first-password", tok);
  ok("\"Skip for now\" is allowed once, and the ask stays (for /setup's brass line)", skip1.status === 200 && skip2.status === 409 && after.body.due === true && after.body.skipped === true, { skip1: skip1.status, skip2: skip2.body, after: after.body });
  const short = await api("POST", "/onboard/first-password", tok, { password: "short" });
  ok("the house rule holds: fewer than 8 characters is refused", short.status === 400 && short.body.error === "password_too_short", short.body);
  const set = await api("POST", "/onboard/first-password", tok, { password: CHOSEN });
  ok("she saves her password", set.status === 200 && set.body.ok === true, set.body);
  const still = await api("GET", "/billing/status", tok);
  ok("saving revokes nothing else: the session she is in still works", still.status === 200, still.status);

  // She signs out; tomorrow she signs in with the password she chose, in her own org.
  const out = await api("POST", "/auth/logout", tok, {});
  ok("she signs out", out.status === 200, out.status);
  const wrong = await signIn(SIGNER, "not-her-password-0");
  const back = await signIn(SIGNER, CHOSEN);
  const user = back.body && back.body.user, org = back.body && back.body.org;
  ok("POST /auth/login with the password she chose succeeds, as the made org's admin (no other org)", back.status === 200 && back.body.token && user && user.email === SIGNER
    && user.role === "admin" && !user.isSuperAdmin && org && org.id === ORG && org.id !== "org_b72demo" && wrong.status !== 200, { status: back.status, user, org: org && org.id, wrong: wrong.status });
  const done = await api("GET", "/onboard/first-password", back.body.token);
  ok("the ask is gone once she has a password", done.status === 200 && done.body.due === false, done.body);

  mock.close();
  await F.wipe(ORG); await F.wipe(HOME);
  await q(`DELETE FROM users WHERE lower(email) = ANY($1)`, [[SUPER, SIGNER]]);
  await closeDb();
  summary();
})().catch(async e => { console.error(e); try { await closeDb(); } catch (_) { /* closing */ } process.exit(1); });
