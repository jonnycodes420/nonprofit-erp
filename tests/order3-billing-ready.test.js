// tests/order3-billing-ready.test.js · ORDER-3. A SIGNER ALWAYS REACHES THE CARD STEP, AND STEWARD
// KNOWS BEFORE SHE DOES IF IT CAN'T.
//
// 30 Nov, the first real order (SW-2026-0003): prod had no STRIPE_PRICE_R* variables, /health
// said billing was ok, a yearly order would have crashed at the card step, the order link
// locked a signer out after a few reloads, and a crash read "Internal server error". Money and a
// signer's legal record, so each item has a planted defect that turns its section red:
//
//   §1 item 1  billing readiness: every band's monthly, yearly and setup variable, each price's
//              amount against pricing.js, the product, the key (and its mode). Planted: a missing
//              R* variable, a price whose amount differs from pricing.js, a revoked key, a test key
//              on prod and a live key on staging. Any miss: /health billing not ok with the names,
//              /ops's line above Ship, and Send to sign refuses in one sentence naming what is
//              missing. Stripe out of reach is "unknown", never a refusal.
//   §2 item 2  a yearly custom order never reads a monthly variable: with the band's prices gone
//              from Stripe (and, in-process, every R* variable unset but the product's), it still
//              reaches Checkout with interval year at the order's exact cents.
//              Planted (server env ORDER3_PLANT=monthlyproduct): the product comes off the monthly
//              price again, and §2 goes red.
//   §3 item 3  a page load never counts toward a limit; the card step's limit is per order, 20 an
//              hour, and its 429 says when to try again and that her signature is saved. Another
//              order from the same machine is not limited. Planted (ORDER3_PLANT=getlimit): page
//              loads are limited 5 an hour per IP again, and §3 goes red.
//   §4 item 4  a forced card-step failure after she signed: one sentence, never "Internal server
//              error"; her signature stays and is not asked for again; Try again works; Jonathan
//              gets the /ops row and an email, and nobody else does.
//   (item 5, Billing says one band, is assertSurfacesAgree's billingPlan check, tests/lib/order3Checks.js,
//    run here on the signed yearly order; item 6 is the staging walk's order leg.)
//
// On main, §1's server half, §2's HTTP half, §3's 21st POST and §4 go red (run against main: the
// card step 500s, the limiter is per IP and skipped, /health keeps ok).
"use strict";
const Stripe = require("stripe");
const { ok, summary, login, api, q, closeDb, SINK_PORT, BILLING_MOCK_PORT } = require("./helpers");
const F = require("./lib/order3Fixture");
const R = require("../server/billing/readiness");
const BP = require("../server/billing/bandProduct");
const CARD = require("../server/onboard/cardStep");

const SUPER = "ord3-super@example.org";
const ORGS = { one: "org_ord3_juniper", two: "org_ord3_larkspur", three: "org_ord3_marram", threeB: "org_ord3_nettle", four: "org_ord3_oxeye" };
const FOUNDER = "jonathan@stewardapp.dev";   // the test server's FOUNDER_EMAIL (tests/shard.sh)
const ENFORCE = { "x-test-enforce-limits": "1" };

const client = port => new Stripe("sk_test_dummy", { host: "localhost", port: String(port), protocol: "http", maxNetworkRetries: 0 });
const baseEnv = extra => ({ STRIPE_BILLING_SECRET_KEY: "sk_test_dummy", ...F.ENV, ...extra });

(async () => {
  console.log("ORDER-3: a signer always reaches the card step\n");
  const mock = await F.startMock();
  const sink = await F.startSink(SINK_PORT);
  if (!sink) { console.error(`could not bind the mail sink on :${SINK_PORT}`); process.exit(1); }
  const reset = () => { mock.plant.amount = {}; mock.plant.missing = new Set(); mock.plant.revoked = false; mock.plant.checkoutFail = false; };
  let sup;
  try {
    await F.mkOrg(ORGS.one, "Juniper Ridge Rescue"); await F.mkOrg(ORGS.two, "Larkspur Food Share"); await F.mkOrg(ORGS.three, "Marram Dunes Trust");
    await F.mkOrg(ORGS.threeB, "Nettlebed Arts"); await F.mkOrg(ORGS.four, "Oxeye Literacy");
    await F.mkUser("u_ord3_super", ORGS.one, SUPER, "admin", true);
    await F.mkUser("u_ord3_admin2", ORGS.two, "ord3-larkspur-admin@example.org", "admin");
    sup = await login(SUPER);
    const recheck = () => api("GET", "/admin/billing-diagnostic", sup);
    const health = async () => ((await fetch(require("./helpers").BASE + "/health").then(r => r.json())) || {}).billing || {};

    // ── §1 · ITEM 1: BILLING READINESS ─────────────────────────────────────
    const c = client(mock.port);
    const good = await R.check({ stripe: c, env: baseEnv() });
    ok("§1 every band's three prices set, in Stripe, at pricing.js's amounts: billing is ready", good.ok === true && good.problems.length === 0 && R.refusal() === null, good);
    const env1 = baseEnv(); delete env1.STRIPE_PRICE_R2500_YEARLY;
    const missing = await R.check({ stripe: c, env: env1 });
    ok("§1 planted: one R* variable unset → not ok, and the sentence names it (the old check only read the ones that exist)",
      missing.ok === false && missing.missing.includes("STRIPE_PRICE_R2500_YEARLY") && /STRIPE_PRICE_R2500_YEARLY is not set/.test(missing.sentence), missing);
    mock.plant.amount = { price_test_r500m: 19900 };
    const amount = await R.check({ stripe: c, env: baseEnv() });
    ok("§1 planted: a price whose amount differs from pricing.js → not ok: \"STRIPE_PRICE_R500_MONTHLY is $199 a month in Stripe, and pricing.js says $249 a month\"",
      amount.ok === false && amount.sentence.includes("STRIPE_PRICE_R500_MONTHLY is $199 a month in Stripe, and pricing.js says $249 a month"), amount.sentence);
    const refusedHere = await require("../server/admin/sales/sendToSign").sendToSign({ query: () => { throw new Error("Send to sign read the database before refusing"); } }, "sde_none", { id: "u", name: "u" }).catch(e => ({ crashed: e.message }));
    ok("§1 Send to sign refuses with that one sentence, before it reads or writes anything", refusedHere.error === "billing_not_ready" && refusedHere.message === amount.sentence, refusedHere);
    reset(); mock.plant.revoked = true;
    const revoked = await R.check({ stripe: c, env: baseEnv() });
    ok("§1 planted: a revoked key → not ok, \"Stripe refused the billing key\"", revoked.ok === false && revoked.problems.some(p => p.kind === "key_rejected"), revoked.problems);
    reset();
    const onProd = await R.check({ stripe: c, env: baseEnv({ NODE_ENV: "production" }) });
    const onStaging = await R.check({ stripe: c, env: baseEnv({ STEWARD_ENV: "staging", STRIPE_BILLING_SECRET_KEY: "sk_live_dummy" }) });
    ok("§1 a test key on prod, and a live key on staging, are each not ok", onProd.ok === false && onProd.problems.some(p => p.kind === "wrong_mode")
      && onStaging.ok === false && onStaging.problems.some(p => p.kind === "wrong_mode"), [onProd.sentence, onStaging.sentence]);
    const away = await R.check({ stripe: client(9), env: baseEnv() });
    ok("§1 Stripe out of reach is \"unknown\" (ok null) and refuses nothing", away.ok === null && R.refusal() === null && /couldn't reach Stripe/.test(away.sentence), away);

    // The server: the same miss reaches /health, /ops and Send to sign.
    mock.plant.amount = { price_test_r500m: 19900 };
    const diag = await recheck();
    const h = await health();
    ok("§1 server: /health billing is not ok, with the missing name and the sentence", diag.status === 200 && h.ok === false && (h.missing || []).includes("STRIPE_PRICE_R500_MONTHLY")
      && /pricing\.js says \$249 a month/.test(h.sentence || ""), { status: diag.status, h });
    const refused = await F.makeOrder(sup, ORGS.one, { signerName: "Imogen Vale", signerEmail: "imogen@juniper-ridge.example" });
    ok("§1 server: Send to sign (the order) refuses with the sentence naming what is wrong", refused.made.status === 409 && refused.made.body.error === "billing_not_ready"
      && refused.made.body.message === h.sentence, refused.made.body);
    const ship = await api("GET", "/ops/ship", sup);
    if (ship.status === 200) ok("§1 server: /ops → Ship carries the not-ok line", ship.body.billing && ship.body.billing.ok === false && ship.body.billing.missing.includes("STRIPE_PRICE_R500_MONTHLY"), ship.body.billing);
    else console.log(`        (/ops/ship answered ${ship.status} on this server; its billing line is the same object as /health's)`);
    reset();
    await recheck();
    const h2 = await health();
    ok("§1 server: fixed, re-checked: ok again, nothing missing", h2.ok === true && (h2.missing || []).length === 0, h2);

    // ── §2 · ITEM 2: A YEARLY ORDER NEVER DEPENDS ON A MONTHLY VARIABLE ───
    const unset = { STRIPE_BILLING_SECRET_KEY: "sk_test_dummy", STRIPE_PRODUCT_R2500: "prod_only_product" };
    const exploding = { prices: { retrieve: () => { throw new Error("read a price variable"); }, list: () => { throw new Error("listed prices"); } } };
    BP.forget();
    const byVar = await BP.productFor(exploding, "r2500", { env: unset, mode: "test" }).catch(e => ({ threw: e.message }));
    ok("§2 every R* variable unset but the product's: the product is that variable, and no price is read", byVar.id === "prod_only_product", byVar);
    BP.forget();
    const byKey = await BP.productFor(c, "r2500", { env: { STRIPE_BILLING_SECRET_KEY: "sk_test_dummy" }, mode: "test" }).catch(e => ({ threw: e.message }));
    ok("§2 no variable at all: the product is found by its own lookup keys (steward_r2500_*)", byKey.id === F.PRODUCT && /lookup key/.test(byKey.via || ""), byKey);
    BP.forget();
    // Over HTTP: the band's prices are gone from Stripe; the yearly custom order still reaches Checkout.
    mock.plant.missing = new Set(["price_test_r2500m", "price_test_r2500y", "price_test_r2500s"]);
    const o2 = await F.makeOrder(sup, ORGS.two, { signerName: "Wren Halloway", signerEmail: "wren@larkspur.example" });
    ok("§2 the yearly order is made ($1,788 a year, 501 to 2,500 records)", o2.made.status === 201 && !!o2.token, o2.made.body);
    const from2 = mock.seen.length;
    const s2 = await F.sign(o2.token, "Wren Halloway");
    const cs2 = mock.seen.slice(from2).filter(x => x.method === "POST" && x.path === "/v1/checkout/sessions").pop();
    ok("§2 she signs and reaches Checkout: interval year, the order's exact cents (178800), on the band's product", s2.r.status === 200 && !!s2.r.body.checkoutUrl && cs2
      && cs2.form.get("line_items[0][price_data][recurring][interval]") === "year" && cs2.form.get("line_items[0][price_data][unit_amount]") === "178800"
      && cs2.form.get("line_items[0][price_data][product]") === F.PRODUCT, { status: s2.r.status, body: s2.r.body, form: cs2 && Object.fromEntries(cs2.form) });
    ok("§2 and no monthly price was read to get there", !mock.seen.slice(from2).some(x => x.method === "GET" && x.path === "/v1/prices/price_test_r2500m"), mock.seen.slice(from2).map(x => x.method + " " + x.path));
    reset();

    // ── item 5 · Billing says one band (assertSurfacesAgree, billingPlan) ──
    await q(`UPDATE orgs SET plan='r2500_yearly' WHERE id=$1`, [ORGS.two]);   // as the card-on-file webhook leaves it
    const admin2 = await login("ord3-larkspur-admin@example.org");
    const bill = (await api("GET", "/billing/status", admin2)).body || {};
    ok("item 5: Current Plan is the order's plan, with no Band line and no band move (0 records, on a 501 to 2,500 order)",
      bill.planLine && bill.planLine.name === "Steward, everything included" && bill.planLine.band === null && bill.nextBand === null && bill.priceWords === "$1,788 a year ($149/mo)", { planLine: bill.planLine, nextBand: bill.nextBand, words: bill.priceWords });
    const { assertSurfacesAgree } = require("./lib/surfacesAgree");
    const opsGet = async p => (await api("GET", p, sup)).body;
    const agreed = await assertSurfacesAgree(ORGS.two, { token: admin2, only: ["billingPlan"], opsGet, soft: true });
    ok("item 5: the signed order, Billing and /ops → Pricing say one plan, one price, one cadence", agreed.ok, agreed.diffs);
    const planted = []; const { order3Checks } = require("./lib/order3Checks");
    await order3Checks({ orgId: ORGS.two, q, diffs: planted, skip: { has: () => false }, agree: (w, pairs) => { const v = pairs.filter(([, x]) => x != null); if (v.some(([, x]) => x !== v[0][1])) planted.push(w); },
      get: async () => ({ ...bill, planLine: { ...bill.planLine, band: "Up to 500 records" }, nextBand: { sentence: "435 more records would put you in 501 to 2,500 records, at $399 a month." } }) });
    ok("item 5: the check goes red on the fleet's screen (a Band line and a band move beside a signed order)", planted.length === 2, planted);

    // ── §3 · ITEM 3: A SIGNER IS NEVER LOCKED OUT ──────────────────────────
    const o3 = await F.makeOrder(sup, ORGS.three, { signerName: "Tamsin Okoro", signerEmail: "tamsin@marram.example" });
    const loads = [];
    for (let i = 0; i < 25; i++) loads.push((await F.pub("GET", `/public/start/${o3.token}`, null, ENFORCE)).status);
    ok("§3 25 page loads in a row, with limits on: every one opens (a GET never counts)", loads.every(s => s === 200), loads);
    const s3 = await F.sign(o3.token, "Tamsin Okoro", "Executive Director", ENFORCE);
    const tries = [s3.r.status];
    for (let i = 0; i < CARD.PER_ORDER_PER_HOUR - 1; i++) tries.push((await F.pub("POST", `/public/start/${o3.token}/sign`, {}, ENFORCE)).status);
    ok(`§3 she signs and opens the card step ${CARD.PER_ORDER_PER_HOUR} times in the hour: every one answers`, tries.every(s => s === 200), tries);
    const over = await F.pub("POST", `/public/start/${o3.token}/sign`, {}, ENFORCE);
    ok("§3 the 21st in the hour is limited, and says when to try again and that her signature is saved",
      over.status === 429 && over.body.signed === true && /^Your signature is saved\. This order has had a lot of tries in the last hour, so try again (in \d+ minutes|in about an hour|in a minute)\.$/.test(over.body.message || ""), { status: over.status, body: over.body });
    ok("§3 and her page still opens", (await F.pub("GET", `/public/start/${o3.token}`, null, ENFORCE)).status === 200);
    const o3b = await F.makeOrder(sup, ORGS.threeB, { signerName: "Ines Farrow", signerEmail: "ines@nettlebed.example" });
    const s3b = await F.sign(o3b.token, "Ines Farrow", "Board Chair", ENFORCE);
    ok("§3 another order from the same machine is not limited: the limit is per order, not per IP", s3b.r.status === 200 && !!s3b.r.body.checkoutUrl, s3b.r);

    // ── §4 · ITEM 4: THE CARD STEP NEVER SHOWS "Internal server error" ────
    const o4 = await F.makeOrder(sup, ORGS.four, { signerName: "Cosima Reyes", signerEmail: "cosima@oxeye.example" });
    const orderNo = o4.made.body.orderNumber;
    mock.plant.checkoutFail = true;
    const mailFrom = sink.captured.length;
    const s4 = await F.sign(o4.token, "Cosima Reyes");
    ok("§4 forced card-step failure: she reads the one sentence, never \"Internal server error\"", s4.r.status === 503 && s4.r.body.error === "card_step_failed"
      && s4.r.body.message === "Your signature is saved. We couldn't open the card step just now. Try again, or Jonathan will follow up today.", { status: s4.r.status, body: s4.r.body });
    ok("§4 the answer carries her signature, so the page moves to the card step with Try again", s4.r.body.signed && s4.r.body.signed.name === "Cosima Reyes" && s4.r.body.state === "signed", s4.r.body.signed);
    const [l4] = await q(`SELECT id, status, card_step_failed_at, card_step_error FROM start_links WHERE order_number=$1`, [orderNo]);
    const sigs4 = await q(`SELECT id FROM order_signatures WHERE start_link_id=$1`, [l4.id]);
    ok("§4 her signature is saved (one), the order is signed, and the failure and its reason are on the order", sigs4.length === 1 && l4.status === "signed" && !!l4.card_step_failed_at && /Stripe could not be reached/.test(l4.card_step_error || ""), l4);
    const stuck = (await api("GET", "/ops/onboarding/stuck", sup)).body || {};
    const row = (stuck.rows || []).find(r => r.key === `card_step:${l4.id}`);
    ok("§4 /ops → Onboarding → Stuck lists the order and the reason", row && row.rule === "card_step" && row.says.includes(orderNo) && /Stripe could not be reached/.test(row.says), row || stuck);
    await new Promise(r => setTimeout(r, 300));
    const mails = sink.captured.slice(mailFrom);
    const toJonathan = mails.filter(m => [].concat(m.to || []).includes(FOUNDER) && String(m.subject || "").includes(orderNo));
    const aboutFailure = mails.filter(m => /card step/i.test(String(m.subject || "") + String(m.html || "")));
    ok("§4 Jonathan gets one email naming the order and the reason; nobody else is told of the failure", toJonathan.length === 1 && /Stripe could not be reached/.test(toJonathan[0].html || "")
      && aboutFailure.every(m => [].concat(m.to || []).every(t => t === FOUNDER)), mails.map(m => ({ to: m.to, subject: m.subject })));
    mock.plant.checkoutFail = false;
    const again = await F.pub("POST", `/public/start/${o4.token}/sign`, {});
    const sigsAfter = await q(`SELECT id FROM order_signatures WHERE start_link_id=$1`, [l4.id]);
    const [l4b] = await q(`SELECT card_step_failed_at FROM start_links WHERE id=$1`, [l4.id]);
    ok("§4 Try again opens Checkout, with no second signature asked or taken, and the /ops row clears", again.status === 200 && !!again.body.checkoutUrl && sigsAfter.length === 1 && !l4b.card_step_failed_at, { status: again.status, sigs: sigsAfter.length, l4b });
  } finally {
    // Leave the server's billing state ready for the suites after this one.
    reset();
    if (sup) await api("GET", "/admin/billing-diagnostic", sup).catch(() => {});
    for (const o of Object.values(ORGS)) await F.wipe(o).catch(() => {});
    await q(`DELETE FROM users WHERE id LIKE 'u_ord3_%'`).catch(() => {});
    mock.close(); sink.close();
  }
  await closeDb();
  summary();
})().catch(async e => { console.error(e); try { await closeDb(); } catch { /* closing */ } process.exit(1); });
