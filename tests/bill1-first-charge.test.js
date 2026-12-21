// tests/bill1-first-charge.test.js · BILL-1. THE FIRST CHARGE: ONE AMOUNT, ONE DAY, ONE CARD, ON EVERY SCREEN.
//
// The invariant: /admin's Next charges says what Stripe will do; every link opens at its agreed price and day or says
// it can't be used; and before, on and after the day, Billing says the same. Stripe is a stand-in that keeps real
// state (subscriptions, sessions, prices, a previewed invoice); HubSpot is a stand-in with no "Send close link" stage.
//
//   §1 a yearly $1,490 order: signed, card saved, and Checkout, Next charges and Billing all say Jan 1 in her own zone
//   §2 links: an expired one says so and charges nothing; a fresh one keeps the price and day it was sent with, though
//      the price list has moved, for the org that exists; /admin's table says what the page says
//   §3 disagreements: no card, another amount, another day, a subscription nobody points at, each red with the difference
//   §4 the day itself: paid once, one receipt (only when receipts are on), then next year's charge; and a failed card
//   §5 HubSpot follows on the stages it has: signed → Closed Won; expired → stays, with a note; no match → said, not guessed
//   §6 the prod dry run: exits 0 when they agree and 1 when they don't, and prints no name
//
// THE PLANTED DEFECTS (server env BILL1_PLANT, TEST_MODE=1), each seen red:
//   utcday     → §1 (the trial ends at midnight UTC, the evening of Dec 31 in New York)
//   bandprice  → §2 (a fresh link takes today's price list)
//   cardlie    → §3 (an org with no card reads "card on file")
const http = require("http");
const path = require("path");
const { execFile } = require("child_process");
const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb, BILLING_MOCK_PORT, SINK_PORT, BASE } = require("./helpers");
const { testNow } = require("./clock");
const NC = require("../server/billing/nextCharges");
const F = require("../shared/numbers/orderFigures");
const { orgToday } = require("../shared/numbers/orgTime");
const stripeLib = require("stripe")("sk_test_dummy");

const SECRET = process.env.STRIPE_BILLING_WEBHOOK_SECRET || "whsec_localtest";
const HS_PORT = Number(process.env.HUBSPOT_MOCK_PORT || 5618);
const DAY = 86400000, ZONE = "America/New_York", PASS = "loadtest1234";
const HQ = "org_bill1_hq", YEAR = "org_bill1_year", FRESH = "org_bill1_fresh", BAND = "org_bill1_band", NOCARD = "org_bill1_nocard";
const ORGS = [HQ, YEAR, FRESH, BAND, NOCARD];
const SUPER = "bill1-super@example.org", STAFF = "bill1-staff@example.org", SIGNER = "bill1-signer@example.org";
const unix = v => Math.floor(new Date(v).getTime() / 1000);
const long = at => new Date(at).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: ZONE });
// The next January 1 that is far enough off to sell.
const thisYear = Number(orgToday({ timezone: ZONE }, new Date(testNow())).slice(0, 4));
const JAN1 = [1, 2].map(n => `${thisYear + n}-01-01`).find(d => F.noonIn(d, ZONE).getTime() - testNow() > 6 * DAY);
const NEXT_JAN1 = `${Number(JAN1.slice(0, 4)) + 1}-01-01`;

// ── Stripe, keeping state ──────────────────────────────────────────────────
const sessions = new Map(), subs = new Map(), prices = new Map(), items = new Map();
const price = (id, cents, interval, extra = {}) => prices.set(id, { id, object: "price", active: true, currency: "usd", product: "prod_test_steward", unit_amount: cents, recurring: interval ? { interval, interval_count: 1 } : null, ...extra });
const nest = form => { const o = {}; for (const [k, v] of form) { const ks = k.replace(/\]/g, "").split("["); let at = o; ks.forEach((x, i) => { if (i === ks.length - 1) at[x] = v; else at = at[x] = at[x] || {}; }); } return o; };
const list = o => Object.values(o || {});
let n = 0;
const asked = [];
function billing() {
  return http.createServer((req, res) => {
    let b = ""; req.on("data", c => b += c);
    req.on("end", () => {
      const u = new URL(req.url, "http://x"), p = u.pathname, f = nest(new URLSearchParams(b));
      asked.push({ method: req.method, path: p, form: f });
      res.setHeader("Content-Type", "application/json");
      const send = (o, code = 200) => { res.statusCode = code; res.end(JSON.stringify(o)); };
      const missing = () => send({ error: { type: "invalid_request_error", code: "resource_missing", message: "No such object" } }, 404);
      let m;
      if (req.method === "POST" && p === "/v1/checkout/sessions") {
        const id = `cs_test_bill1_${++n}`;
        const s = { id, object: "checkout.session", status: "open", url: `https://checkout.stripe.test/${id}`, expires_at: Number(f.expires_at) || unix(testNow() + DAY), metadata: f.metadata || {}, customer: f.customer || null, asked: f,
          line_items: { object: "list", data: list(f.line_items).map(l => ({ price: l.price ? prices.get(l.price) : { id: "price_inline", unit_amount: Number(l.price_data.unit_amount), recurring: l.price_data.recurring } })) } };
        sessions.set(id, s); return send(s);
      }
      if ((m = p.match(/^\/v1\/checkout\/sessions\/([^/]+)\/expire$/))) { const s = sessions.get(m[1]); if (!s) return missing(); s.status = "expired"; s.url = null; return send(s); }
      if ((m = p.match(/^\/v1\/checkout\/sessions\/([^/]+)$/))) return sessions.has(m[1]) ? send(sessions.get(m[1])) : missing();
      if ((m = p.match(/^\/v1\/prices\/([^/]+)$/))) return prices.has(m[1]) ? send(prices.get(m[1])) : missing();
      if (p === "/v1/subscriptions") return send({ object: "list", has_more: false, data: [...subs.values()].filter(s => s.status !== "canceled") });
      if ((m = p.match(/^\/v1\/subscriptions\/([^/]+)$/))) return subs.has(m[1]) ? send(subs.get(m[1])) : missing();
      if (p === "/v1/invoiceitems") { items.set(f.subscription, (items.get(f.subscription) || 0) + Number(f.amount || 0)); return send({ id: `ii_bill1_${++n}`, object: "invoiceitem" }); }
      if (p === "/v1/invoices/create_preview") { const s = subs.get(f.subscription); if (!s) return missing(); return send({ object: "invoice", amount_due: s.items.data[0].price.unit_amount + (items.get(s.id) || 0) }); }
      if (p === "/v1/customers") return send({ id: `cus_bill1_${++n}`, object: "customer" });
      missing();
    });
  });
}
const CARD = { id: "pm_bill1", type: "card", card: { brand: "visa", last4: "4242" } };
// The API Steward runs on keeps the period on the item, not on the subscription.
function makeSub(id, { status = "trialing", customer, cents, interval, trialEnd = null, periodEnd = trialEnd, card = CARD, metadata = {}, invoice = null }) {
  const s = { id, object: "subscription", status, customer: { id: customer, object: "customer", invoice_settings: { default_payment_method: null } }, trial_end: trialEnd ? unix(trialEnd) : null, cancel_at_period_end: false, cancel_at: null,
    metadata, default_payment_method: card, latest_invoice: invoice, items: { data: [{ id: "si_" + id, current_period_end: periodEnd ? unix(periodEnd) : null, price: { id: "price_" + id, unit_amount: cents, currency: "usd", recurring: { interval, interval_count: 1 } } }] } };
  subs.set(id, s); return s;
}
// What Stripe does when she finishes Checkout: the subscription the session described, then the event.
async function complete(sessionId, subId) {
  const s = sessions.get(sessionId), a = s.asked, li = s.line_items.data[0].price, sd = a.subscription_data || {};
  const end = sd.trial_end ? Number(sd.trial_end) * 1000 : testNow() + Number(sd.trial_period_days) * DAY;
  const customer = a.customer || "cus_bill1_" + subId;
  makeSub(subId, { customer, cents: li.unit_amount, interval: li.recurring.interval, trialEnd: end, metadata: sd.metadata || {} });
  Object.assign(s, { status: "complete", customer, subscription: subId, customer_details: { email: a.customer_email || SIGNER } });
  return fire(`evt_bill1_done_${subId}`, "checkout.session.completed", { ...s, asked: undefined });
}
async function fire(id, type, object) {
  const payload = JSON.stringify({ id, type, created: unix(testNow()), data: { object } });
  const r = await fetch(BASE + "/billing/webhook", { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": stripeLib.webhooks.generateTestHeaderString({ payload, secret: SECRET }) }, body: payload });
  return r.status;
}
const pub = (method, p, body) => fetch(BASE + p, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then(async r => ({ status: r.status, body: await r.json().catch(() => ({})) }));

// ── HubSpot, with no stage of ours and no room for one ─────────────────────
const hs = { deals: new Map(), patches: [], notes: [] };
function hubspot() {
  return http.createServer((req, res) => {
    let b = ""; req.on("data", c => b += c);
    req.on("end", () => {
      const send = (code, o) => { res.statusCode = code; res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(o)); };
      const u = req.url.replace(/^\/hubspot/, "").split("?")[0], body = b ? JSON.parse(b) : {};
      let m;
      if (/^\/crm\/v3\/properties\/deals/.test(u)) return send(200, { name: "ok" });
      if (req.method === "GET" && u === "/crm/v3/pipelines/deals") return send(200, { results: [{ id: "default", label: "Sales", stages: [
        { id: "qualified", label: "Qualified", displayOrder: 0, metadata: { isClosed: "false", probability: "0.4" } },
        { id: "closedwon", label: "Closed Won", displayOrder: 1, metadata: { isClosed: "true", probability: "1.0" } }] }] });
      if (/\/stages$/.test(u)) return send(400, { message: "Your plan allows no more deal stages" });
      if (u === "/crm/v3/objects/deals/search") {
        const fl = (((body.filterGroups || [])[0] || {}).filters || [])[0] || {};
        return send(200, { results: [...hs.deals.values()].filter(d => fl.operator === "EQ" && String(d.properties[fl.propertyName] || "").toLowerCase() === String(fl.value).toLowerCase()) });
      }
      if (req.method === "PATCH" && (m = u.match(/^\/crm\/v3\/objects\/deals\/(.+)$/))) { const d = hs.deals.get(m[1]); hs.patches.push({ id: m[1], ...body.properties }); Object.assign(d.properties, body.properties); return send(200, d); }
      if (u === "/crm/v3/objects/notes") { hs.notes.push({ deal: body.associations[0].to.id, body: body.properties.hs_note_body }); return send(201, { id: "n" + hs.notes.length }); }
      send(404, { message: "fake: " + u });
    });
  });
}
const deal = (id, name) => hs.deals.set(id, { id, properties: { dealname: name, dealstage: "qualified", pipeline: "default", hs_is_closed: "false" } });

const mail = [];
const sink = () => http.createServer((req, res) => { let b = ""; req.on("data", c => b += c); req.on("end", () => { try { mail.push(JSON.parse(b)); } catch { /* not ours */ } res.setHeader("Content-Type", "application/json"); res.end(`{"id":"sunk_${mail.length}"}`); }); });
const listen = (srv, port) => new Promise((r, x) => { srv.on("error", x); srv.listen(port, r); });

async function wipe() {
  const tables = (await q(`SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.table_name);
  await q(`DELETE FROM hubspot_follow WHERE link_id IN (SELECT id FROM close_links WHERE contact_email LIKE 'bill1-%') OR link_id IN (SELECT id FROM start_links WHERE org_id = ANY($1))`, [ORGS]);
  await q(`DELETE FROM close_links WHERE contact_email LIKE 'bill1-%'`);
  for (const org of ORGS) for (let pass = 0; pass < 4; pass++) {
    for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [org]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [org]).then(() => true).catch(() => false)) break;
  }
  await q(`DELETE FROM users WHERE email LIKE 'bill1-%'`).catch(() => {});
  await q(`DELETE FROM billing_webhook_events WHERE event_id LIKE 'evt_bill1_%'`);
  await q(`DELETE FROM admin_settings WHERE key IN ('billing_receipts', 'hubspot_close_mapping')`);
}
async function mkOrg(id, name, extra = {}) {
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,$2,$3,1,'trialing','trial',$4)`, [id, name, id.replace(/_/g, "-"), ZONE]);
  const set = { stripe_customer_id: "cus_" + id, stripe_customer_id_test: "cus_" + id, ...extra };
  for (const [k, v] of Object.entries(set)) await q(`UPDATE orgs SET ${k}=$2 WHERE id=$1`, [id, v]);
}
const mkUser = (id, org, email, role, sup = false) => q(`INSERT INTO users (id,org_id,email,password_hash,name,role,is_super_admin) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [id, org, email, bcrypt.hashSync(PASS, 10), email.split("@")[0], role, sup]);
const script = () => new Promise(r => execFile("node", ["scripts/ops/bill1-next-charges.js", "--only=" + ORGS.join(",")], { cwd: path.join(__dirname, ".."), env: { ...process.env, TEST_MODE: "1", STRIPE_BILLING_SECRET_KEY: "sk_test_dummy", STRIPE_BILLING_API_BASE: `http://localhost:${BILLING_MOCK_PORT}` } }, (e, out, err) => r({ code: e ? e.code : 0, out: out + err })));

(async () => {
  console.log("BILL-1: the first charge\n");
  price("price_test_r500m", 24900, "month"); price("price_test_r500y", 249000, "year"); price("price_test_r500s", 25000, null);
  const servers = [billing(), hubspot(), sink()];
  await listen(servers[0], BILLING_MOCK_PORT); await listen(servers[1], HS_PORT); await listen(servers[2], SINK_PORT);
  await wipe();
  // This suite's rows are the only live subscriptions its Stripe knows, so other fixtures' are left out by id.
  const mine = r => (r.body.rows || []).filter(x => ORGS.includes(x.orgId) || /bill1/.test(x.subscriptionId || ""));
  await mkOrg(HQ, "Bill One HQ");
  await mkOrg(YEAR, "Larkspur Reading Room"); await mkOrg(FRESH, "Tamarack Food Shelf"); await mkOrg(BAND, "Wrenfield Clinic"); await mkOrg(NOCARD, "Saltmarsh Players");
  await mkUser("u_bill1_super", HQ, SUPER, "admin", true); await mkUser("u_bill1_staff", HQ, STAFF, "staff");
  for (const [o, k] of [[YEAR, "year"], [FRESH, "fresh"], [BAND, "band"], [NOCARD, "nocard"]]) await mkUser(`u_bill1_${k}`, o, `bill1-${k}@example.org`, "admin");
  const sup = await login(SUPER), staff = await login(STAFF), yearAdmin = await login("bill1-year@example.org"), bandAdmin = await login("bill1-band@example.org");
  const charges = () => api("GET", "/admin/next-charges", sup);
  const rowOf = async id => mine(await charges()).find(r => r.orgId === id) || {};
  const billingOf = tok => api("GET", "/billing/status", tok).then(r => r.body || {});

  console.log("— §1 · a yearly order, its first charge on January 1 in her own zone —");
  ok("only a super admin reads Next charges", (await api("GET", "/admin/next-charges", staff)).status === 403);
  const ORDER = { signerName: "Odile Marchetti", signerTitle: "Director", signerEmail: SIGNER, planName: "Steward, everything included", interval: "year", price: "1490", setupFee: "Waived", startOn: JAN1, band: "r500" };
  const made = await api("POST", `/admin/orgs/${YEAR}/start-links`, sup, { order: ORDER });
  const token = String(made.body.url || made.body.startUrl || (made.body.link || {}).url || "").split("/start/")[1];
  let row = await rowOf(YEAR);
  ok("before she signs, the row is the order's: $1,490 on January 1, sent, no card", row.state === "sent" && row.amountCents === 149000 && row.on === JAN1 && row.card.onFile === false && row.source.kind === "order", row);
  const pageR = await pub("GET", `/public/start/${token}`);
  const boxes = { agreement: true, renewal: true, charge: true };
  const signed = await pub("POST", `/public/start/${token}/sign`, { phone: "(859) 555-0142", name: "Odile Marchetti", title: "Director", agree: true, agreed: boxes, boxes, sha256: ((pageR.body.order || {}).sha256) || pageR.body.sha256 });
  const cs = [...sessions.values()].pop();
  const trialEnd = cs && Number(((cs.asked.subscription_data || {}).trial_end));
  ok("Checkout holds the first charge on January 1 in New York, $1,490 once a year", signed.status === 200 && orgToday({ timezone: ZONE }, new Date(trialEnd * 1000)) === JAN1
    && cs.line_items.data[0].price.unit_amount === 149000 && cs.line_items.data[0].price.recurring.interval === "year", { status: signed.status, body: signed.body, trialEnd });
  await complete(cs.id, "sub_bill1_year");
  row = await rowOf(YEAR);
  ok("signed: Steward and Stripe agree on $1,490.00, January 1 and the card ending 4242, from the signed order", row.state === "scheduled" && row.problems.length === 0 && row.steward.amountCents === 149000 && row.stripe.amountCents === 149000
    && row.steward.on === JAN1 && row.stripe.on === JAN1 && row.card.last4 === "4242" && row.source.number, row);
  let b = await billingOf(yearAdmin);
  ok("Billing says the same before the day", b.chargeLine && b.chargeLine.includes(`Nothing charged yet. First charge ${long(F.noonIn(JAN1, ZONE))}: $1,490`) && b.nextChargeDay === long(F.noonIn(JAN1, ZONE)), b.chargeLine);
  await fire("evt_bill1_upd", "customer.subscription.updated", { ...subs.get("sub_bill1_year"), customer: "cus_" + YEAR });
  ok("a subscription update keeps the next charge date (Stripe keeps the period on the item)", (await q(`SELECT current_period_end FROM orgs WHERE id=$1`, [YEAR]))[0].current_period_end !== null);

  console.log("\n— §2 · links: what was agreed, or plainly expired —");
  // A close link sent at $199, before the list price became $249. It is an older kind: a raw Checkout, dead after a day.
  price("price_old_r500m", 19900, "month");
  const oldS = { id: "cs_test_bill1_old", object: "checkout.session", status: "expired", url: null, metadata: {}, line_items: { data: [{ price: prices.get("price_old_r500m") }] } };
  sessions.set(oldS.id, oldS);
  await q(`INSERT INTO close_links (id,org_name,contact_email,plan,stripe_session_id,checkout_url,status,created_at,created_by,created_by_name,target_org_id) VALUES ('cl_bill1_old','Tamarack Food Shelf','bill1-fresh@example.org','r500_monthly',$1,'https://checkout.stripe.test/old','open',to_timestamp($2),'u_bill1_super','Super',$3)`, [oldS.id, unix(testNow() - 3 * DAY), FRESH]);
  const links = async () => (await api("GET", "/admin/close-links", sup)).body;
  let l = (await links()).links.find(x => x.id === "cl_bill1_old");
  ok("a dead link reads Expired unpaid in /admin, not Waiting, and offers a fresh one", l && l.status === "expired" && l.canFresh === true, l);
  const orgsBefore = (await q(`SELECT COUNT(*)::int AS c FROM orgs`))[0].c;
  const fr = await api("POST", "/admin/close-links/cl_bill1_old/fresh", sup, {});
  const [nl] = await q(`SELECT *, first_charge_on::text AS day FROM close_links WHERE id=$1`, [fr.body.id || ""]);
  const agreed = orgToday({ timezone: ZONE }, new Date(testNow() + 27 * DAY));
  ok("the fresh link keeps $199 and the first charge day it was sent with, not today's $249", fr.status === 201 && nl && nl.price_cents === 19900 && nl.stripe_price_id === "price_old_r500m" && nl.day === agreed, { fr: fr.body, nl, agreed });
  ok("…for the organization that exists, never a second one", nl && nl.target_org_id === FRESH && (await q(`SELECT COUNT(*)::int AS c FROM orgs`))[0].c === orgsBefore);
  ok("a staff user can't make one, and a second press makes nothing", (await api("POST", "/admin/close-links/cl_bill1_old/fresh", staff, {})).status === 403 && (await api("POST", "/admin/close-links/cl_bill1_old/fresh", sup, {})).status === 409);
  const tok = String(fr.body.url || "").split("/close/")[1];
  const before = asked.length;
  let pg = await pub("GET", `/public/close/${tok}`);
  ok("her page shows the agreed price and day, and opening it asks Stripe for nothing", pg.status === 200 && /^\$199 a month$/.test(pg.body.price) && pg.body.firstCharge === long(F.noonIn(agreed, ZONE)) && asked.length === before, pg.body);
  const go = await pub("POST", `/public/close/${tok}/checkout`, {}), again = await pub("POST", `/public/close/${tok}/checkout`, {});
  const cs2 = [...sessions.values()].find(s => s.url && s.url === go.body.checkoutUrl);
  ok("pressing it opens Checkout at $199 with the first charge on that day; pressing twice is the same Checkout", !!cs2 && go.body.checkoutUrl === again.body.checkoutUrl && cs2.line_items.data[0].price.unit_amount === 19900
    && orgToday({ timezone: ZONE }, new Date(Number(cs2.asked.subscription_data.trial_end) * 1000)) === agreed, { go: go.body, again: again.body });
  await complete(cs2.id, "sub_bill1_fresh");
  l = (await links()).links.find(x => x.id === nl.id); row = await rowOf(FRESH);
  ok("signed: the link reads Signed in /admin and on its own page, and Next charges agrees at $199", l.status === "completed" && (await pub("GET", `/public/close/${tok}`)).body.state === "completed" && row.problems.length === 0 && row.amountCents === 19900 && row.card.last4 === "4242", { l: l.status, row });
  // An order's link past its fourteen days.
  const o2 = await api("POST", `/admin/orgs/${NOCARD}/start-links`, sup, { order: { ...ORDER, signerEmail: "bill1-nocard@example.org" } });
  const tok2 = String(o2.body.url || o2.body.startUrl || (o2.body.link || {}).url || "").split("/start/")[1];
  await q(`UPDATE start_links SET expires_at = to_timestamp($2) WHERE org_id=$1`, [NOCARD, unix(testNow() - DAY)]);
  const dead = await pub("GET", `/public/start/${tok2}`);
  let ol = (await links()).orderLinks.find(x => x.orgId === NOCARD);
  ok("an expired order says it can't be used and that nothing was charged; /admin says the same", dead.status === 410 && /expired/.test(dead.body.message) && /nothing was charged/i.test(dead.body.message) && ol.statusWords === "Expired unsigned" && ol.canFresh, { dead: dead.body, ol });
  const fo = await api("POST", `/admin/orders/${ol.id}/fresh`, sup, {});
  const revived = await pub("GET", `/public/start/${tok2}`);
  ok("its fresh link is $1,490 on the same January 1, and the link already in her inbox opens it", fo.status === 201 && fo.body.priceCents === 149000 && fo.body.firstChargeOn === JAN1 && revived.status === 200, { fo: fo.body, revived: revived.status });

  console.log("\n— §3 · where Stripe and Steward differ, the row says how —");
  const inTen = new Date(testNow() + 10 * DAY);
  makeSub("sub_bill1_band", { customer: "cus_" + BAND, cents: 24900, interval: "month", trialEnd: inTen, card: null });
  await q(`UPDATE orgs SET stripe_subscription_id='sub_bill1_band', plan='r500_monthly', trial_ends_at=$2 WHERE id=$1`, [BAND, inTen.toISOString()]);
  row = await rowOf(BAND);
  ok("an org with no card says None, on both sides", row.card && row.card.onFile === false && row.steward.card.onFile === false && row.problems.length === 0, row);
  const total = (await charges()).body.total.sentence;
  ok("the one-line total is for January 1 (or the next charge day after it)", /^On \w+ \d+, \d{4} Steward will charge|is already paid/.test(total), total);
  await q(`UPDATE orgs SET billing_card_last4='1881', billing_card_brand='visa' WHERE id=$1`, [BAND]);
  row = await rowOf(BAND);
  ok("a card Steward shows and Stripe doesn't hold is named", row.problems.length === 1 && /Stripe has none/.test(row.problems[0]), row.problems);
  await q(`UPDATE orgs SET billing_card_last4=NULL, billing_card_brand=NULL WHERE id=$1`, [BAND]);
  subs.get("sub_bill1_band").items.data[0].price.unit_amount = 39900; subs.get("sub_bill1_band").trial_end = unix(testNow() + 12 * DAY);
  row = await rowOf(BAND);
  ok("another amount and another day are both named, with both figures", row.problems.some(p => /\$249.*\$399/.test(p)) && row.problems.some(p => /^Date:/.test(p)), row.problems);
  subs.get("sub_bill1_band").items.data[0].price.unit_amount = 24900; subs.get("sub_bill1_band").trial_end = unix(inTen);
  makeSub("sub_bill1_orphan", { customer: "cus_gone", cents: 24900, interval: "month", trialEnd: inTen, metadata: { closeLinkId: "cl_gone" } });
  ok("a Steward subscription no organization points at is red", mine(await charges()).some(r => r.subscriptionId === "sub_bill1_orphan" && r.problems.length === 1));
  subs.delete("sub_bill1_orphan");

  console.log("\n— §4 · the day itself —");
  // The exact first charge day, in the pure functions: Dec 31 evening, Jan 1 noon, and Jan 2.
  const noon = F.noonIn("2027-01-01", ZONE), facts = { org: { timezone: ZONE, subscription_status: "trialing", stripe_subscription_id: "sub_x", trial_ends_at: noon.toISOString(), billing_card_last4: "4242", plan: "r500_yearly" },
    price: { source: "order", chargeUsd: 1490 }, order: { number: "SW-1", priceCents: 149000, setupCents: 0 } };
  const eve = NC.stewardSide(facts, noon.getTime() - 14 * 3600000);
  const paid = NC.stewardSide({ ...facts, org: { ...facts.org, subscription_status: "active", current_period_end: F.noonIn("2028-01-01", ZONE).toISOString() }, lastPaid: { cents: 149000, at: new Date(noon.getTime() + 3600000).toISOString() } }, noon.getTime() + DAY);
  ok("at 10 PM on Dec 31 the charge is still January 1; the day after, it is paid and the next is Jan 1, 2028", eve.on === "2027-01-01" && eve.state === "scheduled" && NC.chargeLine(paid) === "Paid $1,490 on January 1, 2027. Next charge January 1, 2028: $1,490.", { eve: eve.on, line: NC.chargeLine(paid) });
  // The same on the running org: Stripe bills it, and the events arrive (the paid one twice).
  const s = subs.get("sub_bill1_year"), start = testNow() - 3600000, end = F.noonIn(NEXT_JAN1, ZONE);
  const inv = { id: "in_bill1_1", object: "invoice", customer: "cus_" + YEAR, status: "open", currency: "usd", billing_reason: "subscription_cycle", created: unix(start), subtotal: 149000, total: 149000, amount_due: 149000, amount_paid: 0, amount_remaining: 149000, attempt_count: 1,
    next_payment_attempt: unix(testNow() + 3 * DAY), parent: { subscription_details: { subscription: s.id } }, lines: { data: [{ period: { start: unix(start), end: unix(start) } }, { period: { start: unix(start), end: unix(end) } }] } };
  Object.assign(s, { status: "past_due", latest_invoice: inv, trial_end: unix(start) }); s.items.data[0].current_period_end = unix(end);
  await q(`UPDATE orgs SET trial_ends_at=$2 WHERE id=$1`, [YEAR, new Date(start).toISOString()]);
  await fire("evt_bill1_fail", "invoice.payment_failed", inv);
  row = await rowOf(YEAR); b = await billingOf(yearAdmin);
  ok("a declined card: Next charges says Payment failed, $1,490, and the day Stripe tries again", row.state === "past_due" && row.problems.length === 0 && row.amountCents === 149000 && row.on === orgToday({ timezone: ZONE }, new Date(testNow() + 3 * DAY)), row);
  ok("…and Billing says what happens next: what is owed, the next try, and what to do", /\$1,490 is still owed/.test(b.chargeLine) && b.chargeLine.includes(`tries the card again on ${long(testNow() + 3 * DAY)}`) && /Update your card/.test(b.chargeLine), b.chargeLine);
  ok("receipts are off until Jonathan turns them on, and only a super admin can", (await charges()).body.receiptsOn === false && (await api("POST", "/admin/next-charges/receipts", staff, { on: true })).status === 403);
  await api("POST", "/admin/next-charges/receipts", sup, { on: true });
  Object.assign(inv, { status: "paid", amount_paid: 149000, amount_remaining: 0, next_payment_attempt: null, status_transitions: { paid_at: unix(testNow()) } }); s.status = "active";
  const mailBefore = mail.length;
  await fire("evt_bill1_paid", "invoice.payment_succeeded", inv); await fire("evt_bill1_paid", "invoice.payment_succeeded", inv); await fire("evt_bill1_paid2", "invoice.payment_succeeded", inv);
  await fire("evt_bill1_upd2", "customer.subscription.updated", { ...s, customer: "cus_" + YEAR });
  row = await rowOf(YEAR); b = await billingOf(yearAdmin);
  ok("paid: one payment of $1,490.00, and Next charges moves to next January 1", (await q(`SELECT amount_paid_cents FROM platform_payments WHERE org_id=$1`, [YEAR])).map(x => Number(x.amount_paid_cents)).join() === "149000" && row.state === "renews" && row.problems.length === 0 && row.on === NEXT_JAN1 && row.lastPaid.cents === 149000, row);
  ok("…Billing says paid, and when the next is", b.chargeLine === `Paid $1,490 on ${long(testNow())}. Next charge ${long(end)}: $1,490.`, b.chargeLine);
  const receipts = mail.slice(mailBefore).filter(m => /^Receipt/.test(m.subject || ""));
  ok("…and one receipt, to the signer, for $1,490.00 with the same next charge, though Stripe said it three times, with the check line (PAYCHECK-1)", receipts.length === 1 && [].concat(receipts[0].to).join() === SIGNER && /\$1,490\.00/.test(receipts[0].html) && receipts[0].html.includes(long(end)) && receipts[0].html.includes(require("../shared/billing/payByCheck").CHECK_LINE), receipts.map(r => [r.to, r.subject]));

  console.log("\n— §5 · HubSpot follows on the stages it has —");
  deal("d_bill1_won", "Tamarack Food Shelf"); deal("d_bill1_a", "Wrenfield Clinic"); deal("d_bill1_b", "Wrenfield Clinic"); deal("d_bill1_exp", "Saltmarsh Players");
  await q(`UPDATE start_links SET expires_at = to_timestamp($2) WHERE org_id=$1 AND status='open'`, [NOCARD, unix(testNow() - 3600000)]);
  await q(`INSERT INTO close_links (id,org_name,contact_email,plan,status,created_at,created_by,created_by_name,page_token,expires_at,price_cents,billing_every) VALUES ('cl_bill1_two','Wrenfield Clinic','bill1-two@example.org','r500_monthly','open',to_timestamp($1),'u_bill1_super','Super','bill1-two-page-token-000000',to_timestamp($2),24900,'month')`, [unix(testNow() - 2 * DAY), unix(testNow() - DAY)]);
  const run1 = await api("POST", "/admin/hubspot-close/run", sup, {});
  const patchesOf = id => hs.patches.filter(p => p.id === id && p.dealstage).map(p => p.dealstage).join();
  const L = await links();
  ok("the stage can't be made, and /admin says which mapping is in use and why", L.hubspot.mapping && L.hubspot.mapping.mode === "existing" && /Closed Won/.test(L.hubspot.mapping.words) && /no more deal stages/.test(L.hubspot.mapping.reason || ""), L.hubspot.mapping || run1.body);
  ok("signed: the deal moves to Closed Won", patchesOf("d_bill1_won") === "closedwon", hs.patches);
  ok("expired unpaid: the deal stays in Qualified, with a note", hs.deals.get("d_bill1_exp").properties.dealstage === "qualified" && hs.notes.filter(x => x.deal === "d_bill1_exp" && /Nothing was charged/.test(x.body)).length === 1, hs.notes);
  ok("two deals with one name: neither is moved, and the link's row says so", !patchesOf("d_bill1_a") && !patchesOf("d_bill1_b") && /2 open HubSpot deals match/.test(((L.links.find(x => x.id === "cl_bill1_two") || {}).follow || {}).sentence || ""), (L.links.find(x => x.id === "cl_bill1_two") || {}).follow);
  const told = [hs.patches.length, hs.notes.length].join();
  await api("POST", "/admin/hubspot-close/run", sup, {});
  ok("a second sync tells HubSpot nothing twice", [hs.patches.length, hs.notes.length].join() === told);

  console.log("\n— §6 · the dry run Jonathan reads on prod —");
  const good = await script();
  subs.get("sub_bill1_band").items.data[0].price.unit_amount = 39900;
  const bad = await script();
  ok("it exits 0 when every row agrees and 1 when one doesn't", good.code === 0 && bad.code === 1, { good: good.out.slice(-600), code: [good.code, bad.code] });
  ok("it prints org ids, amounts and days, and no name and no card number", good.out.includes(YEAR) && good.out.includes("$1,490") && !/Larkspur|Tamarack|Wrenfield|4242/.test(good.out + bad.out), good.out);

  await wipe();
  await Promise.all(servers.map(x => new Promise(r => { x.closeAllConnections && x.closeAllConnections(); x.close(r); })));
  await closeDb();
  summary();
})().catch(e => { console.error(e); process.exit(1); });
