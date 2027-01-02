// tests/lib/order3Fixture.js · ORDER-3. THE BILLING STRIPE MOCK AND THE ORDER FIXTURE.
//
// The mock answers on BILLING_MOCK_PORT (the server's STRIPE_BILLING_API_BASE) the way live Stripe
// answers once Jonathan's prices exist: every band price at shared/pricing.js's own amount, the
// band products by their lookup keys, and Checkout. `plant` breaks it the ways 30 Nov broke:
//   amount        { priceId: cents }  a price whose amount differs from pricing.js
//   missing       Set of price ids    "No such price" (resource_missing), as an unset or deleted price
//   revoked       true                every call is refused, 401 (a revoked key)
//   checkoutFail  true                Checkout answers 500 (Stripe down at the card step)
// Made-up people and orgs only.
"use strict";
const http = require("http");
const bcrypt = require("bcryptjs");
const P = require("../../shared/pricing.js");
const { q, BILLING_MOCK_PORT, api, BASE } = require("../helpers");

const PRODUCT = "prod_test_steward";
// The ids the test server's env carries (tests/shard.sh, ci.yml): price_test_b500m, …y, …s.
const IDS = Object.fromEntries(P.BANDS.flatMap(b => [
  [`price_test_${b.id}m`, { cents: b.monthlyUsd * 100, interval: "month" }],
  [`price_test_${b.id}y`, { cents: P.annualUsd(b.monthlyUsd) * 100, interval: "year" }],
  [`price_test_${b.id}s`, { cents: b.setupUsd * 100, interval: null }],
]));
const ENV = Object.fromEntries(P.BANDS.flatMap(b => [[b.envMonthly, `price_test_${b.id}m`], [b.envYearly, `price_test_${b.id}y`], [b.envSetup, `price_test_${b.id}s`]]));

function startMock(port = BILLING_MOCK_PORT) {
  const seen = [];
  const plant = { amount: {}, missing: new Set(), revoked: false, checkoutFail: false };
  const srv = http.createServer((req, res) => {
    let b = ""; req.on("data", c => b += c);
    req.on("end", () => {
      const u = new URL(req.url, "http://x");
      seen.push({ method: req.method, path: u.pathname, search: u.searchParams, form: new URLSearchParams(b) });
      res.setHeader("Content-Type", "application/json");
      const send = (o, st = 200) => { res.statusCode = st; res.end(JSON.stringify(o)); };
      if (plant.revoked) return send({ error: { type: "invalid_request_error", code: "api_key_expired", message: "Expired API Key provided: sk_test_***" } }, 401);
      const priceOf = id => {
        if (plant.missing.has(id)) return null;
        const known = IDS[id] || { cents: 1000, interval: "month" };   // an earlier plan's price: its mode is all that is read
        const cents = plant.amount[id] != null ? plant.amount[id] : known.cents;
        return { id, object: "price", active: true, currency: "usd", product: PRODUCT, unit_amount: cents,
          recurring: known.interval ? { interval: known.interval, interval_count: 1 } : null };
      };
      if (req.method === "GET" && /^\/v1\/prices\/[^/]+$/.test(u.pathname)) {
        const p = priceOf(u.pathname.split("/")[3]);
        return p ? send(p) : send({ error: { type: "invalid_request_error", code: "resource_missing", param: "price", message: `No such price: '${u.pathname.split("/")[3]}'` } }, 404);
      }
      if (req.method === "GET" && u.pathname === "/v1/prices") {
        const keys = [...u.searchParams.entries()].filter(([k]) => /^lookup_keys/.test(k)).map(([, v]) => v);
        return send({ object: "list", data: keys.filter(k => /^steward_[br]\d+_(monthly|yearly|setup)$/.test(k)).map(k => ({ id: "price_lk_" + k, object: "price", lookup_key: k, product: PRODUCT })) });
      }
      if (req.method === "GET" && u.pathname === "/v1/products/search") return send({ object: "search_result", data: [{ id: PRODUCT, object: "product" }] });
      if (req.method === "POST" && u.pathname === "/v1/checkout/sessions") {
        if (plant.checkoutFail) return send({ error: { type: "api_error", message: "mock: Stripe could not be reached" } }, 500);
        return send({ id: "cs_test_ord3_" + seen.length, object: "checkout.session", url: "https://checkout.stripe.test/ord3/" + seen.length });
      }
      const made = u.pathname.match(/^\/v1\/checkout\/sessions\/(cs_test_ord3_(\d+))(\/expire)?$/);   // FIX-175: her last Checkout is read and closed before another opens
      if (made) return send({ id: made[1], object: "checkout.session", status: made[3] ? "expired" : "open", url: made[3] ? null : "https://checkout.stripe.test/ord3/" + made[2] });
      if (req.method === "GET" && u.pathname === "/v1/checkout/sessions") return send({ object: "list", has_more: false, data: [] });   // FIX-214: no page of another door is open
      if (req.method === "GET" && u.pathname === "/v1/subscriptions") return send({ object: "list", has_more: false, data: [] });   // FIX-175: asked before anything is sold
      if (req.method === "POST" && u.pathname === "/v1/customers") return send({ id: "cus_ord3_new", object: "customer" });
      return send({ error: { message: "mock: " + req.method + " " + req.url } }, 404);
    });
  });
  return new Promise((resolve, reject) => { srv.on("error", reject); srv.listen(port, () => resolve({ srv, seen, plant, port, close: () => srv.close() })); });
}

// The mail sink (helpers' SINK_PORT): every email the server sends, as Resend's JSON body.
function startSink(port) {
  const captured = [];
  const srv = http.createServer((req, res) => {
    let b = ""; req.on("data", c => b += c);
    req.on("end", () => { try { captured.push(JSON.parse(b)); } catch { captured.push({}); } res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ id: "sunk_" + captured.length })); });
  });
  return new Promise(resolve => { srv.on("error", () => resolve(null)); srv.listen(port, () => resolve({ srv, captured, close: () => srv.close() })); });
}

async function wipe(org) {
  const tables = (await q(`SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.table_name);
  for (let pass = 0; pass < 4; pass++) {
    for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [org]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [org]).then(() => true).catch(() => false)) return;
  }
}
async function mkOrg(id, name) {
  await wipe(id);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,$2,$3,1,'trialing','trial','America/New_York')`, [id, name, id.replace(/_/g, "-")]);
  await q(`UPDATE orgs SET stripe_customer_id_test=$2, stripe_customer_id=$2 WHERE id=$1`, [id, "cus_" + id]);
}
async function mkUser(id, org, email, role, superAdmin = false) {
  await q(`DELETE FROM users WHERE id=$1 OR lower(email)=lower($2)`, [id, email]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role,is_super_admin) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [id, org, email, bcrypt.hashSync("loadtest1234", 10), email.split("@")[0], role, superAdmin]);
}

// A yearly order, the shape of SW-2026-0003: $1,788 a year on the 501 to 2,500 band, no setup fee.
const YEARLY = { planName: "Steward, everything included", interval: "year", price: "1,788", setupFee: "Waived", freeDays: "30", band: "b2500",
  signerTitle: "Executive Director", note: "" };

const pub = (method, path, body, headers = {}) => fetch(BASE + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined })
  .then(async r => ({ status: r.status, body: await r.json().catch(() => ({})), headers: r.headers }));
const tokenOf = url => String(url).split("/start/")[1];

// Make an order (super-admin), read its page, and sign it. Returns { made, token, page, signed }.
async function makeOrder(sup, orgId, signer, extra = {}) {
  const made = await api("POST", `/admin/orgs/${orgId}/start-links`, sup, { order: { ...YEARLY, ...signer, ...extra } });
  return { made, token: made.body && made.body.url ? tokenOf(made.body.url) : null };
}
async function sign(token, name, title = "Executive Director", headers = {}) {
  const page = await pub("GET", `/public/start/${token}`);
  const r = await pub("POST", `/public/start/${token}/sign`, { phone: "(859) 555-0142", name, title, boxes: { agreement: true, renewal: true, charge: true }, sha256: page.body && page.body.order && page.body.order.sha256 }, headers);
  return { page, r };
}

module.exports = { startMock, startSink, wipe, mkOrg, mkUser, makeOrder, sign, pub, tokenOf, YEARLY, IDS, ENV, PRODUCT };
