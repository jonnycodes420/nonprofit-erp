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
//   §7 FIX-175: picking a plan in /admin never marks an ended subscription as running
//   §8 FIX-175: an organization whose subscription ended can be sold to again, and one that is running never twice
//   §9 FIX-175: news about an old subscription, or late news, doesn't change the one she has now
//   §10 FIX-175: a billing event Steward couldn't save is asked for again, and is saved once
//   §12 FIX-175: a Checkout told again, a failure told after the payment, two ways in finished, and one Steward doesn't hold
//   §13 FIX-214: signing up twice, by any door; owing a payment; two running anyway; Cancel; Stripe not answering
//   §11 FIX-175: a demo Stripe can't charge is off the list; one it can charge is on it, red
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
const ENDED = "org_bill1_ended", GONE = "org_bill1_gone", RUNS = "org_bill1_runs", LATE = "org_bill1_late", NEWS = "org_bill1_news", RETRY = "org_bill1_retry", TWICE = "org_bill1_twice", OTHER = "org_bill1_other", DEMO = "org_bill1_demo";   // FIX-175
const ORGS = [HQ, YEAR, FRESH, BAND, NOCARD, ENDED, GONE, RUNS, LATE, NEWS, RETRY, TWICE, OTHER, DEMO];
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
let down = false;   // FIX-175: Stripe answers no question about a subscription
// FIX-214: the unpaid invoices; what Stripe doesn't answer; how long it takes; the subscriptions it won't stop; and what she does in another tab as a page is closed.
const bills = [], refused = new Set();
let silent = null, slow = 0, expiring = null;
let stall = null; const lost = new Set();   // what Stripe does, and starts to answer, and never finishes; the subscriptions it stops without the answer arriving
function billing() {
  return http.createServer((req, res) => {
    let b = ""; req.on("data", c => b += c);
    req.on("end", () => {
      const u = new URL(req.url, "http://x"), p = u.pathname, f = nest(new URLSearchParams(b));
      asked.push({ method: req.method, path: p, form: f });
      res.setHeader("Content-Type", "application/json");
      const stalls = !!stall && stall(req.method, p, f);
      const send = (o, code = 200) => { res.statusCode = code; if (stalls) return void res.write(JSON.stringify(o).slice(0, 9)); res.end(JSON.stringify(o)); };
      if (silent && silent.test(`${req.method} ${p}`)) return send({ error: { type: "api_error", message: "Stripe is down" } }, 500);
      const page = l => send({ object: "list", has_more: false, data: l });
      const missing = () => send({ error: { type: "invalid_request_error", code: "resource_missing", message: "No such object" } }, 404);
      let m;
      if (req.method === "POST" && p === "/v1/checkout/sessions") {
        const id = `cs_test_bill1_${++n}`;
        const s = { id, object: "checkout.session", status: "open", url: `https://checkout.stripe.test/${id}`, expires_at: Number(f.expires_at) || unix(testNow() + DAY), mode: f.mode || null, metadata: f.metadata || {}, customer: f.customer || null, asked: f,
          line_items: { object: "list", data: list(f.line_items).map(l => ({ price: l.price ? prices.get(l.price) : { id: "price_inline", unit_amount: Number(l.price_data.unit_amount), recurring: l.price_data.recurring } })) } };
        sessions.set(id, s); return send(s);
      }
      if ((m = p.match(/^\/v1\/checkout\/sessions\/([^/]+)\/expire$/))) { const s = sessions.get(m[1]); if (!s) return missing(); if (expiring) { const f = expiring; expiring = null; f(); } if (s.status !== "open") return send({ error: { type: "invalid_request_error", message: "Only Checkout Sessions with a status in [\"open\"] can be expired." } }, 400); s.status = "expired"; s.url = null; return send(s); }
      if (p === "/v1/checkout/sessions") return page([...sessions.values()].filter(s => s.customer === u.searchParams.get("customer") && (!u.searchParams.get("status") || s.status === u.searchParams.get("status"))));
      if (p === "/v1/invoices") return page(bills.filter(i => i.subscription === u.searchParams.get("subscription") && i.status === u.searchParams.get("status")));
      if ((m = p.match(/^\/v1\/checkout\/sessions\/([^/]+)$/))) return sessions.has(m[1]) ? send(sessions.get(m[1])) : missing();
      if ((m = p.match(/^\/v1\/prices\/([^/]+)$/))) return prices.has(m[1]) ? send(prices.get(m[1])) : missing();
      if (down && /^\/v1\/subscriptions/.test(p)) return send({ error: { type: "api_error", message: "Stripe is down" } }, 500);
      if (p === "/v1/subscriptions" && req.method === "POST") { const it = list(f.items)[0].price_data; return send(makeSub(`sub_bill1_check${++n}`, { customer: f.customer, cents: Number(it.unit_amount), interval: it.recurring.interval, trialEnd: Number(f.trial_end) * 1000, card: null, metadata: f.metadata || {} })); }
      if (p === "/v1/subscriptions") return setTimeout(() => page([...subs.values()].filter(s => (u.searchParams.get("status") === "all" || s.status !== "canceled") && (!u.searchParams.get("customer") || (s.customer.id || s.customer) === u.searchParams.get("customer")))), slow);
      if (req.method !== "GET" && (m = p.match(/^\/v1\/subscriptions\/([^/]+)$/)) && subs.has(m[1])) {   // FIX-214: Cancel, now or at the end of what was paid for
        const s = subs.get(m[1]);
        if (refused.has(s.id)) return send({ error: { type: "api_error", message: "Stripe wouldn't" } }, 500);
        if (req.method === "DELETE") s.status = "canceled";
        else if (f.cancel_at_period_end === "true") Object.assign(s, { cancel_at_period_end: true, cancel_at: s.items.data[0].current_period_end });
        if (lost.has(s.id)) return send({ error: { type: "api_error", message: "the answer was lost" } }, 500);
        return send(s);
      }
      if ((m = p.match(/^\/v1\/subscriptions\/([^/]+)$/))) return subs.has(m[1]) ? send(subs.get(m[1])) : missing();
      if (p === "/v1/invoiceitems") { items.set(f.subscription, (items.get(f.subscription) || 0) + Number(f.amount || 0)); return send({ id: `ii_bill1_${++n}`, object: "invoiceitem" }); }
      if (p === "/v1/invoices/create_preview") { const s = subs.get(f.subscription); if (!s) return missing(); return send({ object: "invoice", amount_due: s.items.data[0].price.unit_amount + (items.get(s.id) || 0) }); }
      if ((m = p.match(/^\/v1\/customers\/([^/]+)$/))) return send({ id: m[1], object: "customer", deleted: false });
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
async function fire(id, type, object, at = testNow()) {
  const payload = JSON.stringify({ id, type, created: unix(at), data: { object } });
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
  const newcomers = (await q(`SELECT id FROM orgs WHERE name LIKE 'Bill One N%' OR id LIKE 'org_bill1_%'`)).map(r => r.id);   // the ones a close link made
  for (const org of [...ORGS, ...newcomers]) for (let pass = 0; pass < 4; pass++) {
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

  // ── FIX-175 ──────────────────────────────────────────────────────────────
  const stripeSaw = async fn => { const from = asked.length, r = await fn(); return { r, writes: asked.slice(from).filter(a => a.method !== "GET").map(a => `${a.method} ${a.path}`) }; };
  const orgRow = async id => (await q(`SELECT * FROM orgs WHERE id=$1`, [id]))[0];
  const has = (id, sub, status, extra = {}) => Promise.all(Object.entries({ stripe_subscription_id: sub, subscription_status: status, plan: "core", trial_ends_at: null, ...extra }).map(([k, v]) => q(`UPDATE orgs SET ${k}=$2 WHERE id=$1`, [id, v])));
  const subOf = (id, status, metadataOrg, extra = {}) => makeSub(id, { status, customer: "cus_" + metadataOrg, cents: 24900, interval: "month", periodEnd: new Date(testNow() + 20 * DAY), metadata: { orgId: metadataOrg }, ...extra });
  const pick = (id, plan = "core") => stripeSaw(() => api("POST", `/admin/orgs/${id}/change-plan`, sup, { plan }));
  const UNREAD = "Stripe couldn't be read, so nothing was changed. Try again in a minute.";
  for (const [o, name, key] of [[ENDED, "Fennel Street Choir", "ended"], [GONE, "Marram Land Trust", "gone"], [RUNS, "Osprey Literacy", "runs"], [LATE, "Teasel Garden", "late"], [NEWS, "Alder Crisis Line", "news"], [RETRY, "Juniper Shelter", "retry"], [TWICE, "Sorrel House", "twice"], [OTHER, "Wicket Players", "other"], [DEMO, "Harebell Demo", "demo"]]) {
    await mkOrg(o, name); await mkUser(`u_bill1_${key}`, o, `bill1-${key}@example.org`, "admin");
  }

  console.log("\n— §7 · FIX-175: picking a plan never marks an ended subscription as running —");
  const FAILED = { billing_cancel_at: new Date(testNow() - DAY).toISOString(), billing_failed_cents: 24900, billing_failed_at: new Date(testNow() - 5 * DAY).toISOString(), billing_next_attempt_at: new Date(testNow() + DAY).toISOString() };
  subOf("sub_bill1_ended", "canceled", ENDED);
  await has(ENDED, "sub_bill1_ended", "canceled", FAILED); await has(GONE, "sub_bill1_nowhere", "active", FAILED);
  for (const [id, was, how] of [[ENDED, "sub_bill1_ended", "ended in Stripe"], [GONE, "sub_bill1_nowhere", "unknown to Stripe"]]) {
    const { r, writes } = await pick(id); const o = await orgRow(id);
    ok(`${how}: the plan is a plain grant, with no subscription, no cancel day and no failed payment left on it`, r.status === 200 && o.plan === "core" && o.subscription_status === "active" && o.stripe_subscription_id === null
      && o.billing_cancel_at === null && o.billing_failed_cents === null && o.billing_failed_at === null && o.billing_next_attempt_at === null, { status: r.status, sub: o.stripe_subscription_id, s: o.subscription_status });
    let said = [];
    for (let i = 0; i < 40 && !said.length; i++) { said = await q(`SELECT summary FROM fin_audit_log WHERE summary LIKE $1`, [`%${was}%`]); if (!said.length) await new Promise(r => setTimeout(r, 50)); }   // written as the answer leaves
    ok("…Stripe was only read, and the audit log keeps the old id", writes.length === 0 && said.length === 1, { writes, said });
  }
  await q(`INSERT INTO close_links (id,org_name,contact_email,plan,status,created_at,created_by,created_by_name,target_org_id,org_id,stripe_subscription_id,completed_at) VALUES ('cl_bill1_ended','Fennel Street Choir','bill1-ended@example.org','r500_monthly','completed',NOW(),'u_bill1_super','Super',$1,$1,'sub_bill1_ended',NOW())`, [ENDED]);
  const back = await api("POST", `/admin/orgs/${ENDED}/reconcile-subscription`, sup, {});
  ok("Find subscription doesn't put the ended one back", back.status === 409 && (await orgRow(ENDED)).stripe_subscription_id === null, back.body);
  await q(`DELETE FROM close_links WHERE id='cl_bill1_ended'`);
  subOf("sub_bill1_runs", "active", RUNS);
  await has(RUNS, "sub_bill1_runs", "canceled");
  let p7 = await pick(RUNS, "team"), o7 = await orgRow(RUNS);
  ok("running in Stripe: the plan changes, the subscription stays, and the status is Stripe's", p7.r.status === 200 && o7.plan === "team" && o7.stripe_subscription_id === "sub_bill1_runs" && o7.subscription_status === "active" && p7.writes.length === 0, o7.subscription_status);
  subs.get("sub_bill1_runs").status = "past_due";
  await has(RUNS, "sub_bill1_runs", "past_due", { grace_until: new Date(testNow() + 2 * DAY).toISOString(), billing_failed_cents: 24900 });
  const g7 = String((await orgRow(RUNS)).grace_until);
  p7 = await pick(RUNS); o7 = await orgRow(RUNS);
  ok("past due stays past due, with what is owed and the same grace day", p7.r.status === 200 && o7.subscription_status === "past_due" && Number(o7.billing_failed_cents) === 24900 && String(o7.grace_until) === g7 && p7.writes.length === 0, o7.subscription_status);
  down = true; const was7 = JSON.stringify(await orgRow(RUNS));
  p7 = await pick(RUNS, "team"); down = false;
  ok("Stripe can't be read: 503, said plainly, and nothing written", p7.r.status === 503 && p7.r.body.message === UNREAD && JSON.stringify(await orgRow(RUNS)) === was7, p7.r.body);

  console.log("\n— §8 · FIX-175: sold to again once it ended, never twice while it runs —");
  const closeFor = id => api("POST", "/admin/close-links", sup, { orgId: id, plan: "r500_monthly" });
  const orderFor = (id, extra = {}) => api("POST", `/admin/orgs/${id}/start-links`, sup, { order: { ...ORDER, signerEmail: "bill1-again@example.org" }, ...extra });
  const signIt = async url => { const t = String(url || "").split("/start/")[1], pg8 = await pub("GET", `/public/start/${t}`); return pub("POST", `/public/start/${t}/sign`, { phone: "(859) 555-0142", name: "Odile Marchetti", title: "Director", boxes, sha256: ((pg8.body || {}).order || {}).sha256 }); };
  const lastOrder = async id => (await q(`SELECT id, status, order_json->>'subscribed' AS subscribed FROM start_links WHERE org_id=$1 ORDER BY created_at DESC LIMIT 1`, [id]))[0];
  subs.get("sub_bill1_runs").status = "active"; await has(RUNS, "sub_bill1_runs", "active");
  await has(ENDED, "sub_bill1_ended", "canceled");   // ended, and Steward says so
  await has(GONE, "sub_bill1_nowhere", "active");    // ended, and Steward still says it runs
  down = true;
  const dc = await closeFor(ENDED), dord = await orderFor(ENDED); down = false;
  ok("Stripe can't be read: no close link and no order is made", [dc, dord].every(r => r.status === 503 && r.body.message === UNREAD) && !(await lastOrder(ENDED)) && (await q(`SELECT id FROM close_links WHERE target_org_id=$1`, [ENDED])).length === 0, [dc.body, dord.body]);
  for (const id of [ENDED, GONE]) {
    const c = await closeFor(id), t8 = String(c.body.url || "").split("/close/")[1];
    const go8 = await pub("POST", `/public/close/${t8}/checkout`, {}), s8 = [...sessions.values()].find(x => x.url && x.url === go8.body.checkoutUrl);
    ok(`a close link after the subscription ended opens Checkout with a card asked for (${id === ENDED ? "Steward says ended" : "Steward says running"})`, c.status === 201 && go8.status === 200 && !!s8 && s8.asked.mode === "subscription" && s8.asked.payment_method_collection === "always", { c: c.body, go: go8.body });
    const o8 = await orderFor(id), l8 = await lastOrder(id), sg = await signIt(o8.body.url), s9 = [...sessions.values()].find(x => x.url && x.url === sg.body.checkoutUrl);
    ok("…and so does an order: it isn't made as already paying", o8.status === 201 && !l8.subscribed && sg.status === 200 && !!s9 && s9.asked.mode === "subscription" && s9.asked.payment_method_collection === "always", { o: o8.status, l8, sg: sg.body });
  }
  const rc = await closeFor(RUNS), ro = await orderFor(RUNS), rl = await lastOrder(RUNS);
  ok("while one runs, a close link is refused and an order is made as already paying", rc.status === 409 && rc.body.error === "already_subscribed" && ro.status === 201 && rl.subscribed === "true", { rc: rc.body, rl });
  await has(RUNS, "sub_bill1_runs", "canceled");
  const rc2 = await closeFor(RUNS);
  ok("…even when Steward missed the news and says it ended", rc2.status === 409 && rc2.body.error === "already_subscribed", rc2.body);
  subs.get("sub_bill1_runs").status = "canceled"; await has(RUNS, "sub_bill1_runs", "active");
  const rs = await signIt(ro.body.url);
  ok("an order made as already paying can't be signed once that subscription ended: nothing would charge", rs.status === 409 && rs.body.error === "plan_ended" && (await lastOrder(RUNS)).status === "open", { s: rs.status, b: rs.body });
  // The other doors that asked Steward's own columns.
  await q(`UPDATE start_links SET expires_at = to_timestamp($2) WHERE org_id=$1`, [RUNS, unix(testNow() - DAY)]);
  const fo8 = await api("POST", `/admin/orders/${rl.id}/fresh`, sup, {});
  ok("…and a fresh link never copies it as already paying", fo8.status === 409 && fo8.body.error === "plan_ended", fo8.body);
  await q(`INSERT INTO close_links (id,org_name,contact_email,plan,stripe_session_id,checkout_url,status,created_at,created_by,created_by_name,target_org_id) VALUES ('cl_bill1_again','Osprey Literacy','bill1-runs@example.org','r500_monthly',$1,'https://checkout.stripe.test/old','open',to_timestamp($2),'u_bill1_super','Super',$3)`, [oldS.id, unix(testNow() - 3 * DAY), RUNS]);
  subs.get("sub_bill1_runs").status = "active"; await has(RUNS, "sub_bill1_runs", "canceled");
  const fr1 = await api("POST", "/admin/close-links/cl_bill1_again/fresh", sup, {});
  subs.get("sub_bill1_runs").status = "canceled"; await has(RUNS, "sub_bill1_runs", "active");
  const fr2 = await api("POST", "/admin/close-links/cl_bill1_again/fresh", sup, {}), tk = String(fr2.body.url || "").split("/close/")[1];
  subs.get("sub_bill1_runs").status = "active";
  const cp1 = await pub("POST", `/public/close/${tk}/checkout`, {});
  subs.get("sub_bill1_runs").status = "canceled"; down = true;
  const cp2 = await pub("POST", `/public/close/${tk}/checkout`, {}); down = false;
  const cp3 = await pub("POST", `/public/close/${tk}/checkout`, {});
  ok("a fresh close link and its page ask Stripe too: refused while one runs or can't be read, open once it ended", fr1.status === 409 && fr1.body.error === "already_subscribed" && fr2.status === 201 && cp1.status === 409 && cp2.status === 503 && cp3.status === 200 && !!cp3.body.checkoutUrl, { fr1: fr1.body, fr2: fr2.body, cp: [cp1.status, cp2.status, cp3.status] });

  console.log("\n— §9 · FIX-175: old news and late news —");
  const invoice = (id, org, sub, extra = {}) => ({ id, object: "invoice", customer: "cus_" + org, billing_reason: "subscription_cycle", created: unix(testNow()), amount_due: 24900, amount_paid: 24900, amount_remaining: 0, status_transitions: { paid_at: unix(testNow()) },
    parent: { subscription_details: { subscription: sub } }, lines: { data: [{ period: { start: unix(testNow()), end: unix(testNow() + 300 * DAY) } }] }, ...extra });
  const KEPT = ["subscription_status", "plan", "current_period_end", "trial_ends_at", "grace_until", "billing_cancel_at", "billing_card_last4", "billing_mrr_cents", "stripe_subscription_id", "billing_failed_cents"];
  const kept = async id => { const o = await orgRow(id); return JSON.stringify(KEPT.map(k => o[k])); };
  const paidOf = async (org, inv) => (await q(`SELECT id FROM platform_payments WHERE org_id=$1 AND stripe_invoice_id=$2`, [org, inv])).length;
  subOf("sub_bill1_new", "active", NEWS); const oldSub = subOf("sub_bill1_old", "canceled", NEWS, { cents: 9900 });
  await has(NEWS, "sub_bill1_new", "active", { current_period_end: new Date(testNow() + 20 * DAY).toISOString(), billing_card_last4: "4242", billing_mrr_cents: 24900 });
  const start9 = await kept(NEWS), flat = x => ({ ...x, customer: "cus_" + NEWS });
  const seen9 = [];
  for (const [k, type, obj] of [["del", "customer.subscription.deleted", flat(oldSub)], ["upd", "customer.subscription.updated", flat({ ...oldSub, status: "active", cancel_at: unix(testNow() + DAY) })],
    ["fail", "invoice.payment_failed", invoice("in_bill1_oldfail", NEWS, "sub_bill1_old", { amount_paid: 0, amount_remaining: 9900 })], ["paid", "invoice.payment_succeeded", invoice("in_bill1_oldpaid", NEWS, "sub_bill1_old", { amount_paid: 9900 })],
    ["plain", "invoice.payment_succeeded", invoice("in_bill1_flat", NEWS, null, { parent: null, subscription: "sub_bill1_old", amount_paid: 9900 })],
    ["check", "invoice.paid", invoice("in_bill1_oldcheck", NEWS, "sub_bill1_old", { collection_method: "send_invoice", amount_paid: 9900 })]])
    seen9.push([k, await fire(`evt_bill1_9_${k}`, type, obj), (await kept(NEWS)) === start9]);
  ok("an old subscription ending, changing, failing or being paid leaves the one she has now exactly as it was", seen9.every(x => x[1] === 200 && x[2]), seen9);
  ok("…and the payments that were made are recorded", (await paidOf(NEWS, "in_bill1_oldpaid")) === 1 && (await paidOf(NEWS, "in_bill1_flat")) === 1 && (await paidOf(NEWS, "in_bill1_oldcheck")) === 1);
  subs.get("sub_bill1_new").status = "past_due";
  await fire("evt_bill1_9_newfail", "invoice.payment_failed", invoice("in_bill1_newfail", NEWS, "sub_bill1_new", { amount_paid: 0, amount_remaining: 24900 }));
  ok("news about the one she has still counts", (await orgRow(NEWS)).subscription_status === "past_due");
  // It ended, then a payment event arrives.
  const ls = subOf("sub_bill1_late", "canceled", LATE); await has(LATE, "sub_bill1_late", "active");
  await fire("evt_bill1_9_end", "customer.subscription.deleted", { ...ls, customer: "cus_" + LATE });
  const ended9 = await kept(LATE);
  await fire("evt_bill1_9_latepaid", "invoice.payment_succeeded", invoice("in_bill1_late", LATE, "sub_bill1_late"));
  await fire("evt_bill1_9_latefail", "invoice.payment_failed", invoice("in_bill1_late2", LATE, "sub_bill1_late"));
  await fire("evt_bill1_9_lateupd", "customer.subscription.updated", { ...ls, status: "active", customer: "cus_" + LATE });
  ok("a payment that arrives after it ended is recorded and doesn't start it again; nor does a late failure or update", JSON.parse(ended9)[0] === "canceled" && (await kept(LATE)) === ended9 && (await paidOf(LATE, "in_bill1_late")) === 1, { ended9, now: await kept(LATE) });
  ls.status = "active";
  await fire("evt_bill1_9_really", "invoice.payment_succeeded", invoice("in_bill1_late3", LATE, "sub_bill1_late"));
  ok("…unless Stripe, asked then, says it is running", (await orgRow(LATE)).subscription_status === "active");
  // An event told again hours later says what was true then, not now.
  await fire("evt_bill1_9_stale", "invoice.payment_failed", invoice("in_bill1_late4", LATE, "sub_bill1_late", { amount_paid: 0, amount_remaining: 24900 }), testNow() - 3 * 3600000);
  ok("a failed payment told again hours later doesn't undo the payment that followed it", (await orgRow(LATE)).subscription_status === "active", (await orgRow(LATE)).subscription_status);
  await has(LATE, null, "trialing");
  await fire("evt_bill1_9_first", "customer.subscription.updated", { ...ls, customer: "cus_" + LATE });
  ok("with no subscription on file, a first event that beats Checkout's still counts", (await orgRow(LATE)).subscription_status === "active");
  // Checkout's own news, told again after that subscription ended.
  subOf("sub_bill1_done", "canceled", LATE); await has(LATE, null, "trial_expired");
  await fire("evt_bill1_9_checkout", "checkout.session.completed", { id: "cs_test_bill1_late", object: "checkout.session", mode: "subscription", customer: "cus_" + LATE, subscription: "sub_bill1_done", metadata: { orgId: LATE, plan: "core" } }, testNow() - 3 * 3600000);
  ok("a Checkout told again after its subscription ended doesn't make it running", (await orgRow(LATE)).subscription_status === "trial_expired" && (await orgRow(LATE)).stripe_subscription_id === null, (await orgRow(LATE)).subscription_status);

  console.log("\n— §10 · FIX-175: what couldn't be saved is asked for again —");
  // The database refuses one org's writes, as a dropped connection or a full disk would.
  const refuse = async (table, on) => {
    await q(`CREATE OR REPLACE FUNCTION bill1_refuse() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'bill1: this write fails'; END $f$`);
    await q(`DROP TRIGGER IF EXISTS bill1_refuse ON ${table}`);
    if (on) await q(`CREATE TRIGGER bill1_refuse BEFORE INSERT OR UPDATE ON ${table} FOR EACH ROW WHEN (NEW.${on[0]} = '${on[1]}') EXECUTE FUNCTION bill1_refuse()`);
  };
  const rsub = subOf("sub_bill1_retry", "active", RETRY); await has(RETRY, "sub_bill1_retry", "past_due");
  const cancelNews = { ...rsub, status: "canceled", customer: "cus_" + RETRY }, rinv = invoice("in_bill1_retry", RETRY, "sub_bill1_retry");
  const mail10 = mail.length, receipts10 = () => mail.slice(mail10).filter(m => /^Receipt/.test(m.subject || "")).length;
  await refuse("platform_payments", ["org_id", RETRY]);
  const e1 = await fire("evt_bill1_10_paid", "invoice.payment_succeeded", rinv);
  const r1 = receipts10(); await refuse("platform_payments", null);
  const e2 = await fire("evt_bill1_10_paid", "invoice.payment_succeeded", rinv), e3 = await fire("evt_bill1_10_paid", "invoice.payment_succeeded", rinv);
  ok("a payment it couldn't save answers 500; sent again it is saved once, with one receipt", e1 === 500 && r1 === 0 && e2 === 200 && e3 === 200 && (await paidOf(RETRY, "in_bill1_retry")) === 1 && receipts10() === 1, { e: [e1, e2, e3], receipts: receipts10() });
  await refuse("orgs", ["id", RETRY]);
  const d1 = await fire("evt_bill1_10_end", "customer.subscription.deleted", cancelNews); await refuse("orgs", null);
  const mid = (await orgRow(RETRY)).subscription_status, d2 = await fire("evt_bill1_10_end", "customer.subscription.deleted", cancelNews);
  ok("a cancellation it couldn't save isn't lost", d1 === 500 && mid === "active" && d2 === 200 && (await orgRow(RETRY)).subscription_status === "canceled", { d1, mid, d2 });
  // A close link's new organization, half made: the second telling must not make a second one.
  const cl10 = await api("POST", "/admin/close-links", sup, { orgName: "Bill One Newcomer", contactEmail: "bill1-newcomer@example.org", plan: "r500_monthly" });
  const cs10 = [...sessions.values()].pop();
  await refuse("close_links", ["id", cl10.body.id]);
  const n1 = await complete(cs10.id, "sub_bill1_newcomer"); await refuse("close_links", null);
  const n2 = await complete(cs10.id, "sub_bill1_newcomer");
  const born = await q(`SELECT o.id, (SELECT COUNT(*)::int FROM users u WHERE u.org_id=o.id) AS people FROM orgs o WHERE o.close_link_id=$1`, [cl10.body.id]);
  ok("a new organization that failed half way is made once, whole, on the second telling", n1 === 500 && n2 === 200 && born.length === 1 && born[0].people === 1 && (await q(`SELECT status FROM close_links WHERE id=$1`, [cl10.body.id]))[0].status === "completed", { n1, n2, born });
  if (born.length) ORGS.push(...born.map(x => x.id));
  await q(`DROP FUNCTION IF EXISTS bill1_refuse() CASCADE`);

  {
  console.log("\n— §12 · FIX-175: she is never charged twice, and an ended Checkout never starts again —");
  const refuseOnce = async (table, col, id, f) => { await refuse(table, [col, id]); const r = await f(); await refuse(table, null); return r; };
  const sessionOf = url => [...sessions.values()].find(x => x.url && x.url === url);
  const runningNow = org => [...subs.values()].filter(s => (s.metadata.orgId === org || (s.customer.id || s.customer) === "cus_" + org) && s.status !== "canceled").length;
  const fresh12 = async (id, sub = null, status = "trialing") => { await q(`UPDATE close_links SET status='completed' WHERE target_org_id=$1`, [id]); await q(`UPDATE start_links SET status='revoked' WHERE org_id=$1`, [id]); await q(`UPDATE orgs SET stripe_customer_id=$2, stripe_customer_id_test=$2 WHERE id=$1`, [id, "cus_" + id]); await has(id, sub, status); };
  const press = c => pub("POST", `/public/close/${String(c.body.url).split("/close/")[1]}/checkout`, {});

  // The order's Checkout isn't saved, its subscription ends, and Stripe tells it again.
  await fresh12(TWICE);
  let o12 = await orderFor(TWICE), g12 = await signIt(o12.body.url), c12 = sessionOf(g12.body.checkoutUrl).id;
  const w1 = await refuseOnce("orgs", "id", TWICE, () => complete(c12, "sub_bill1_12a"));
  subs.get("sub_bill1_12a").status = "canceled";
  const tellAgain = sid => { const s = sessions.get(sid); return fire(`evt_bill1_done_${s.subscription}`, "checkout.session.completed", { ...s, asked: undefined }, testNow() - 2 * 3600000); };
  const w2 = await tellAgain(c12); let r12 = await orgRow(TWICE);
  ok("an order's Checkout told again after its subscription ended starts nothing, and she can add a card again", w1 === 500 && w2 === 200 && r12.stripe_subscription_id === null && (await lastOrder(TWICE)).status === "signed" && !!(await signIt(o12.body.url)).body.checkoutUrl, { w1, w2, sub: r12.stripe_subscription_id });
  subOf("sub_bill1_12new", "active", TWICE);
  for (const [k, st12] of [["ended", "canceled"], ["running", "active"]]) {
    subs.get("sub_bill1_12a").status = st12; await has(TWICE, "sub_bill1_12new", "active"); await q(`DELETE FROM billing_webhook_events WHERE event_id='evt_bill1_done_sub_bill1_12a'`);
    const before = await kept(TWICE); const w3 = await tellAgain(c12);
    ok(`…and never takes the place of a different one that runs (its own is ${k})`, w3 === 200 && (await kept(TWICE)) === before, await orgRow(TWICE).then(o => o.stripe_subscription_id));
  }
  // The same, for a new organization's close link, and for the close link of one that exists.
  const nc = await api("POST", "/admin/close-links", sup, { orgName: "Bill One Never", contactEmail: "bill1-never@example.org", plan: "r500_monthly" }), ns = [...sessions.values()].pop();
  const nw = await refuseOnce("close_links", "id", nc.body.id, () => complete(ns.id, "sub_bill1_12n")); subs.get("sub_bill1_12n").status = "canceled";
  const nw2 = await tellAgain(ns.id);
  ok("a new organization isn't made on a subscription that ended before it could be saved", nw === 500 && nw2 === 200 && (await q(`SELECT id FROM orgs WHERE close_link_id=$1`, [nc.body.id])).length === 0, { nw, nw2 });
  subs.delete("sub_bill1_12new"); subs.delete("sub_bill1_12a"); await fresh12(TWICE);
  const cd = await closeFor(TWICE), cs = sessionOf((await press(cd)).body.checkoutUrl).id;
  const cw = await refuseOnce("close_links", "id", cd.body.id, () => complete(cs, "sub_bill1_12c"));
  Object.assign(subs.get("sub_bill1_12c"), { status: "active", trial_end: null, cancel_at_period_end: true, cancel_at: unix(testNow() + 20 * DAY) });
  await fire("evt_bill1_12_cancel", "customer.subscription.updated", { ...subs.get("sub_bill1_12c"), customer: "cus_" + TWICE });
  const day12 = String((await orgRow(TWICE)).billing_cancel_at), cw2 = await tellAgain(cs);
  ok("a Checkout told again keeps the day she cancelled for", cw === 500 && cw2 === 200 && day12 !== "null" && String((await orgRow(TWICE)).billing_cancel_at) === day12, { cw, cw2, day12, now: (await orgRow(TWICE)).billing_cancel_at });

  // A failed payment told again minutes later, after she paid; and an update that finds it ended.
  Object.assign(subs.get("sub_bill1_12c"), { cancel_at_period_end: false, cancel_at: null });
  const f1 = await refuseOnce("orgs", "id", TWICE, async () => { subs.get("sub_bill1_12c").status = "past_due"; return fire("evt_bill1_12_fail", "invoice.payment_failed", invoice("in_bill1_12", TWICE, "sub_bill1_12c", { amount_paid: 0, amount_remaining: 24900 }), testNow() - 90000); });
  subs.get("sub_bill1_12c").status = "active"; await fire("evt_bill1_12_paid", "invoice.payment_succeeded", invoice("in_bill1_12", TWICE, "sub_bill1_12c"));
  const f2 = await fire("evt_bill1_12_fail", "invoice.payment_failed", invoice("in_bill1_12", TWICE, "sub_bill1_12c", { amount_paid: 0, amount_remaining: 24900 }), testNow() - 150000);
  r12 = await orgRow(TWICE);
  ok("a failed payment told again minutes later, after she paid, doesn't make her past due", f1 === 500 && f2 === 200 && r12.subscription_status === "active" && r12.billing_failed_cents === null, { f1, f2, s: r12.subscription_status });
  subs.get("sub_bill1_12c").status = "canceled";
  await fire("evt_bill1_12_late", "customer.subscription.updated", { ...subs.get("sub_bill1_12c"), status: "active", customer: "cus_" + TWICE }, testNow() - 2 * 3600000);
  ok("a late update that finds the subscription ended marks it ended", (await orgRow(TWICE)).subscription_status === "canceled", (await orgRow(TWICE)).subscription_status);

  // Two ways in, both raised while she had no plan. By card and by check, and with both card pages open.
  for (const way of ["card", "check"]) {
    subs.delete("sub_bill1_12c"); await fresh12(TWICE, "sub_bill1_12gone", "canceled");
    const c = await closeFor(TWICE), o = await orderFor(TWICE), sid = sessionOf((await press(c)).body.checkoutUrl).id;
    await complete(sid, `sub_bill1_12${way}`);
    const t = String(o.body.url).split("/start/")[1], pg = await pub("GET", `/public/start/${t}`);
    const s = await pub("POST", `/public/start/${t}/sign`, { phone: "(859) 555-0142", name: "Odile Marchetti", title: "Director", boxes: { ...boxes, check: true }, sha256: ((pg.body || {}).order || {}).sha256, ...(way === "check" ? { payBy: "check" } : {}) });
    ok(`a close link finished, then the order signed (${way}): refused, nothing signed, one subscription`, c.status === 201 && o.status === 201 && s.status === 409 && s.body.error === "already_subscribed" && (await lastOrder(TWICE)).status === "open" && runningNow(TWICE) === 1, { c: c.status, o: o.status, s: s.body, n: runningNow(TWICE) });
    subs.delete(`sub_bill1_12${way}`);
  }
  await fresh12(TWICE);
  const c2 = await closeFor(TWICE), o2 = await orderFor(TWICE), p1 = sessionOf((await press(c2)).body.checkoutUrl), so = await signIt(o2.body.url), p2 = sessionOf(so.body.checkoutUrl);
  const first = p1.status; await press(c2);
  ok("with both card pages open, opening one closes the other", !!p1 && !!p2 && first === "expired" && p2.status === "expired", { first, p2: p2 && p2.status });
  // She finished one and Steward hasn't been told yet.
  const p3 = sessionOf((await press(c2)).body.checkoutUrl); makeSub("sub_bill1_12q", { customer: "cus_elsewhere", cents: 24900, interval: "month" }); Object.assign(p3, { status: "complete", subscription: "sub_bill1_12q", url: null });
  const s3 = await signIt(o2.body.url);
  ok("…and one she finished a moment ago stops the other, before Steward is told", s3.status === 409 && s3.body.error === "already_subscribed", s3.body);
  subs.delete("sub_bill1_12q");
  await fresh12(TWICE);
  const six = await Promise.all(Array.from({ length: 6 }, () => closeFor(TWICE)));
  ok("six close links raised at once are one link, and the other Checkouts are closed", six.filter(r => r.status === 201).length === 1 && six.filter(r => r.body.error === "close_link_open").length === 5 && [...sessions.values()].slice(-6).filter(s => s.status === "open").length === 1, six.map(r => r.status));

  // The one on file ended, and another runs for the same customer.
  subOf("sub_bill1_12held", "canceled", OTHER); subOf("sub_bill1_12runs", "active", OTHER, { trialEnd: null, periodEnd: testNow() + 20 * DAY });
  await fresh12(OTHER, "sub_bill1_12held", "canceled");
  const oc = await closeFor(OTHER), oo = await orderFor(OTHER);
  ok("another one runs for her in Stripe: no close link and no order is made, and it says what to do", [oc, oo].every(r => r.status === 409 && /isn't holding/.test(r.body.message)), [oc.body, oo.body]);
  subOf("sub_bill1_12runs2", "active", OTHER);
  const two = await pick(OTHER); ok("two others run: Change plan changes nothing and says so", two.r.status === 409 && two.r.body.error === "several_running" && (await orgRow(OTHER)).stripe_subscription_id === "sub_bill1_12held", two.r.body);
  subs.delete("sub_bill1_12runs2");
  const adopt = await pick(OTHER), oa = await orgRow(OTHER);
  ok("one other runs: Change plan puts it on file, and only reads Stripe", adopt.r.status === 200 && oa.stripe_subscription_id === "sub_bill1_12runs" && oa.subscription_status === "active" && adopt.writes.length === 0, { sub: oa.stripe_subscription_id, s: oa.subscription_status, w: adopt.writes });

  // Read-only because her card failed, she subscribes again from the banner and pays. The old one never keeps its place then.
  const again = await login("bill1-twice@example.org");
  const door12 = async () => (await billingOf(again)).accessState;
  for (const old of ["past_due", "unpaid", "paused"]) {
    // FIX-214: Steward opens no page while she owes one, so the page is one she had open from before.
    await fresh12(TWICE); const co = await api("POST", "/billing/create-checkout", again, { plan: "r500_monthly" }); subOf("sub_bill1_12old", old, TWICE);
    await has(TWICE, "sub_bill1_12old", "past_due", { grace_until: new Date(testNow() - DAY), billing_failed_cents: 24900, billing_failed_at: new Date(testNow() - 9 * DAY) });
    const was = await door12(), id = `sub_bill1_12b_${old}`;
    await complete(sessionOf(co.body.url).id, id); Object.assign(subs.get(id), { status: "active", trial_end: null });
    await fire(`evt_bill1_12b_${old}`, "invoice.payment_succeeded", invoice(`in_bill1_12b_${old}`, TWICE, id));
    const o = await orgRow(TWICE);
    ok(`read-only with an old subscription that is ${old}, she subscribes again and pays: full access, on the new one`, was === "read_only" && await door12() === "full" && o.stripe_subscription_id === id && o.subscription_status === "active" && o.billing_failed_cents === null, { was, now: await door12(), s: o.subscription_status, sub: o.stripe_subscription_id });
    subs.delete(id); subs.delete("sub_bill1_12old");
  }
  // The same by a close link raised before the card failed.
  await fresh12(TWICE); const lb = await closeFor(TWICE), lbs = sessionOf((await press(lb)).body.checkoutUrl).id;
  subOf("sub_bill1_12old", "past_due", TWICE); await has(TWICE, "sub_bill1_12old", "past_due", { grace_until: new Date(testNow() - DAY), billing_failed_cents: 24900 });
  await complete(lbs, "sub_bill1_12lb"); const lbo = await orgRow(TWICE);
  ok("…and by a close link finished: full access, nothing left of the failed payment", await door12() === "full" && lbo.stripe_subscription_id === "sub_bill1_12lb" && lbo.grace_until === null && lbo.billing_failed_cents === null, { a: await door12(), sub: lbo.stripe_subscription_id, g: lbo.grace_until });
  subs.delete("sub_bill1_12old"); subs.delete("sub_bill1_12lb");

  // One order's card step, pressed again and pressed at once; and an order that was replaced after she signed.
  await fresh12(TWICE); const openOf = id => [...sessions.values()].filter(s => s.status === "open" && s.metadata.startLinkId === id).length;
  const po = await orderFor(TWICE); await signIt(po.body.url); await signIt(po.body.url); const pl = await lastOrder(TWICE);
  const inTurn = openOf(pl.id), at = await Promise.all([1, 2, 3].map(() => signIt(po.body.url)));
  ok("an order's card step pressed again, and three times at once: one Checkout is open, and every tab gets it or can try again", inTurn === 1 && openOf(pl.id) === 1 && at.some(r => (r.body.checkoutUrl && sessionOf(r.body.checkoutUrl) || {}).status === "open") && at.every(r => r.status === 200 || r.status === 503), { inTurn, now: openOf(pl.id), at: at.map(r => [r.status, r.body.error]) });
  const rep = await orderFor(TWICE, { replace: true }), rs = await signIt(rep.body.url);
  ok("a signed order that was replaced: its Checkout is closed when the new one opens", rep.status === 201 && !!rs.body.checkoutUrl && openOf(pl.id) === 0, { rep: rep.status, left: openOf(pl.id) });

  // An order by check whose first save failed, tried again after Stripe has forgotten the first request.
  await fresh12(TWICE); const ck = await orderFor(TWICE), byCheck = async () => { const t = String(ck.body.url).split("/start/")[1], pg = await pub("GET", `/public/start/${t}`); return pub("POST", `/public/start/${t}/sign`, { phone: "(859) 555-0142", name: "Odile Marchetti", title: "Director", boxes: { ...boxes, check: true }, sha256: ((pg.body || {}).order || {}).sha256, payBy: "check" }); };
  const k1 = await refuseOnce("orgs", "id", TWICE, byCheck), kn = runningNow(TWICE), k2 = await byCheck(), ko = await orgRow(TWICE);
  ok("an order by check whose first save failed uses the subscription it made", k1.status >= 500 && kn === 1 && k2.status === 200 && k2.body.completed === true && runningNow(TWICE) === 1 && !!ko.stripe_subscription_id && subs.has(ko.stripe_subscription_id), { k1: k1.status, kn, k2: k2.body.error || k2.status, n: runningNow(TWICE) });

  // ── FIX-214 ──────────────────────────────────────────────────────────────
  // Goes red on: Settings not asking Stripe; not closing the pages still open; not reading the organization in a
  // subscription's metadata; anything but Cancel changing a subscription in Stripe.
  console.log("\n— §13 · FIX-214: an organization can't sign up twice, and a second subscription is shown by name —");
  const STAMP = require("crypto").randomBytes(4).toString("hex");   // an alert goes once an hour for an organization, and this suite can run twice in one
  const HOURS = 3600000, from13 = asked.length, pressed13 = [];   // pressed13: what Cancel was allowed to change
  const shut = { subscription_status: "canceled", trial_ends_at: new Date(testNow() - 40 * DAY).toISOString(), grace_until: new Date(testNow() - 10 * DAY).toISOString() };
  const mk13 = async (key, name, extra = {}) => { const id = `org_bill1_${key}_${STAMP}`; ORGS.push(id); await mkOrg(id, name, extra); await mkUser("u_bill1_" + key, id, `bill1-${key}@example.org`, "admin"); return { id, tok: await login(`bill1-${key}@example.org`), cus: "cus_" + id }; };
  const signup = (o, plan = "r500_monthly", tok = o.tok) => api("POST", "/billing/create-checkout", tok, { plan });
  const pageOf = r => sessionOf((r.body || {}).url) || null, openPages = id => [...sessions.values()].filter(s => s.status === "open" && s.asked.mode === "subscription" && (s.metadata.orgId === id || s.customer === "cus_" + id)).length;
  let done13 = 0;
  // She finishes the page in her tab. Stripe refuses one that was closed.
  const finish = async page => { if (!page || page.status !== "open") return null; const sid = `sub_bill1_13_${++done13}`, end = page.asked.subscription_data && page.asked.subscription_data.trial_end; await complete(page.id, sid); if (!end) Object.assign(subs.get(sid), { status: "active", trial_end: null }); subs.get(sid).items.data[0].current_period_end = unix(testNow() + 20 * DAY); return sid; };
  const runs13 = id => [...subs.values()].filter(s => (s.metadata.orgId === id || s.customer.id === "cus_" + id) && !["canceled", "incomplete_expired"].includes(s.status));
  const mailTo = name => mail.filter(m => String(m.subject || "").includes(`Two Steward subscriptions for ${name}`));
  const within = async (f, ms = 3000) => { const t = performance.now(); while (performance.now() - t < ms) { if (f()) return true; await new Promise(r => setTimeout(r, 40)); } return !!f(); };
  const SAID = "Your Steward plan is already running, so nothing new was set up and nothing was charged.";
  const said = r => (r.body || {}).message;
  const invoice13 = (sub, cents, at, extra = {}) => { const i = { id: `in_bill1_13_${++n}`, object: "invoice", status: "open", subscription: sub, created: unix(at), amount_remaining: cents, hosted_invoice_url: `https://invoice.stripe.test/${sub}/${n}`, ...extra }; bills.push(i); return i; };

  // A · two tabs, one after the other.
  const A = await mk13("tabs", "Pennyroyal Clinic", shut), a1 = await signup(A), a2 = await signup(A);
  ok("two tabs on the same plan are handed the same Stripe page", a1.status === 200 && a2.status === 200 && a1.body.url === a2.body.url && openPages(A.id) === 1, { same: a1.body.url === a2.body.url, open: openPages(A.id) });
  const a3 = await signup(A, "r500_yearly");
  ok("…another plan opens its own page and the first can't be finished any more", a3.status === 200 && a3.body.url !== a1.body.url && openPages(A.id) === 1 && [...sessions.values()].filter(s => s.metadata.orgId === A.id && s.status === "expired").length === 1, openPages(A.id));
  ok("a page lives two hours, and a card-saving page is never closed", (() => { const p = pageOf(a3); return !!p && Math.abs(Number(p.asked.expires_at) - unix(testNow()) - 7200) < 120; })() && await (async () => {
    sessions.set("cs_test_bill1_setup", { id: "cs_test_bill1_setup", object: "checkout.session", status: "open", mode: "setup", customer: A.cus, metadata: {}, asked: { mode: "setup" }, url: "https://checkout.stripe.test/setup" });
    await signup(A, "r500_monthly"); return sessions.get("cs_test_bill1_setup").status === "open"; })());
  const aSub = await finish([...sessions.values()].find(s => s.metadata.orgId === A.id && s.status === "open" && s.asked.mode === "subscription"));
  const a4 = await signup(A);
  ok("she finished one: one subscription, and pressing again says it is running and opens nothing", !!aSub && runs13(A.id).length === 1 && a4.status === 409 && said(a4) === SAID && openPages(A.id) === 0, { n: runs13(A.id).length, a4: a4.body });
  // A page she finished a second ago, before Steward or the list of subscriptions knows.
  const B0 = await mk13("quick", "Quickthorn Trust", shut), q1 = pageOf(await signup(B0)); expiring = q1 && (() => { q1.status = "complete"; q1.url = null; q1.subscription = "sub_bill1_13q"; subOf("sub_bill1_13q", "active", "elsewhere", { metadata: {} }); });
  const q2 = await signup(B0, "r500_yearly"); expiring = null;
  ok("a page finished while the other is being closed: nothing new, and it says to reload", q2.status === 409 && said(q2) === "Your organization just finished signing up, so nothing new was set up. Reload the page in a minute." && openPages(B0.id) === 0, q2.body);
  subs.delete("sub_bill1_13q");

  // B · two staff at the same moment, with no Stripe customer yet.
  const B = await mk13("staff2", "Bramble Food Bank", { ...shut, stripe_customer_id: null, stripe_customer_id_test: null });
  await mkUser("u_bill1_staff2b", B.id, "bill1-staff2b@example.org", "admin"); const tokB2 = await login("bill1-staff2b@example.org"), cus0 = asked.filter(a => a.method === "POST" && a.path === "/v1/customers").length;
  const bb = await Promise.all([signup(B), signup(B, "r500_yearly", tokB2), signup(B), signup(B, "r500_yearly", tokB2)]);
  ok("two staff at the same moment: one Stripe customer, and one page that can be finished", asked.filter(a => a.method === "POST" && a.path === "/v1/customers").length - cus0 === 1 && openPages(B.id) === 1 && bb.every(r => r.status === 200), { st: bb.map(r => r.status), open: openPages(B.id) });
  for (const r of bb) await finish([...sessions.values()].find(s => (r.body || {}).url && s.asked && `https://checkout.stripe.test/${s.id}` === r.body.url));
  ok("…every tab finished as far as Stripe lets it: one subscription", runs13(B.id).length === 1, runs13(B.id).length);

  // C · Settings' page open, and another door sells.
  const soon = { subscription_status: "trialing", trial_ends_at: new Date(testNow() + 20 * DAY).toISOString() };
  const signBy = async (url, payBy) => { const t = String(url || "").split("/start/")[1], pg = await pub("GET", `/public/start/${t}`); return pub("POST", `/public/start/${t}/sign`, { phone: "(859) 555-0142", name: "Odile Marchetti", title: "Director", boxes: { ...boxes, check: true }, sha256: ((pg.body || {}).order || {}).sha256, ...(payBy ? { payBy } : {}) }); };
  for (const [key, name, how] of [["doorcard", "Cicely Library", "an order signed by card"], ["doorcheck", "Tansy Playhouse", "an order signed by check"], ["doorlink", "Yarrow Shelter", "a close link"]]) {
    const o = await mk13(key, name, soon), page = pageOf(await signup(o));
    let r;
    if (key === "doorlink") r = await press(await closeFor(o.id)); else r = await signBy((await orderFor(o.id)).body.url, key === "doorcheck" ? "check" : "card");
    const left = page && page.status; if (page && page.status === "open") await finish(page);
    const other = sessionOf((r.body || {}).checkoutUrl); if (other) await finish(other);
    ok(`Settings' page left open, then ${how}: that page is closed, and there is one subscription`, r.status === 200 && left === "expired" && runs13(o.id).length === 1, { r: r.body, left, n: runs13(o.id).length });
    if (key === "doorcard") { const again = await signup(o); ok("…and Settings then refuses", again.status === 409 && said(again) === SAID, again.body); }
  }
  const C4 = await mk13("doorback", "Sedge Theatre", soon), c4o = await signBy((await orderFor(C4.id)).body.url, "card"), c4s = pageOf(await signup(C4));
  ok("the other way round: signing up in Settings closes the order's page", c4o.status === 200 && !!c4s && [...sessions.values()].filter(s => s.status === "open" && (s.customer === C4.cus || s.metadata.orgId === C4.id)).length === 1, openPages(C4.id));
  // The order's page is finished in the same second Settings' is being closed.
  const C5 = await mk13("doorrace", "Alkanet Trust", soon), c5p = pageOf(await signup(C5)), c5o = await orderFor(C5.id);
  expiring = c5p && (() => { c5p.status = "complete"; c5p.url = null; c5p.subscription = "sub_bill1_13r"; subOf("sub_bill1_13r", "active", C5.id); });
  const c5r = await signBy(c5o.body.url, "check"); expiring = null;
  ok("…and one she finished at that moment stops the order, by check too", c5r.status === 409 && c5r.body.error === "already_subscribed" && runs13(C5.id).length === 1, { r: c5r.body, n: runs13(C5.id).length });

  // D · a subscription is running already, whatever Steward has on file.
  const D1 = await mk13("older", "Lovage Center", { ...shut, stripe_subscription_id: "sub_bill1_13gone" }); subOf("sub_bill1_13gone", "canceled", D1.id);
  subOf("sub_bill1_13older", "active", D1.id, { customer: "cus_bill1_somebodys", metadata: { orgId: D1.id, plan: "r500_monthly" } });   // on another Stripe customer
  const d1 = await stripeSaw(() => signup(D1)), d1o = await orgRow(D1.id);
  ok("the one on file ended and another runs, on another Stripe customer: that one is put on file and her account opens", d1.r.status === 409 && said(d1.r) === SAID + " Everything is open again." && d1o.stripe_subscription_id === "sub_bill1_13older" && d1o.stripe_customer_id_test === "cus_bill1_somebodys" && d1o.subscription_status === "active" && d1o.plan === "r500_monthly" && (await billingOf(D1.tok)).accessState === "full", { b: d1.r.body, sub: d1o.stripe_subscription_id });
  ok("…and nothing in Stripe was changed", !d1.writes.some(w => /subscriptions|refund/.test(w)) && !d1.writes.includes("POST /v1/checkout/sessions"), d1.writes);
  const D2 = await mk13("until", "Meadowsweet Fund", { ...shut, stripe_subscription_id: "sub_bill1_13until" }), dayEnd = new Date(testNow() + 19 * DAY);
  subOf("sub_bill1_13until", "active", D2.id, { periodEnd: dayEnd }); Object.assign(subs.get("sub_bill1_13until"), { cancel_at_period_end: true, cancel_at: unix(dayEnd) });
  const d2 = await signup(D2);
  ok("it runs until the day she canceled for: the day is named, and nothing is opened", d2.status === 409 && said(d2) === `Your plan stays open until ${long(dayEnd)}, and you can start again after that. Nothing new was set up and nothing was charged.` && openPages(D2.id) === 0, d2.body);
  const D3 = await mk13("half", "Comfrey House", shut); subOf("sub_bill1_13half", "incomplete", D3.id);
  ok("one whose first payment never went in, with nothing open to pay, doesn't stop her", (await signup(D3)).status === 200);

  // E · she owes a payment.
  const failed13 = { subscription_status: "past_due", grace_until: new Date(testNow() - DAY).toISOString(), billing_failed_cents: 24900, plan: "r500_monthly" };
  const E = await mk13("owes", "Sorrel Row", { ...failed13, stripe_subscription_id: "sub_bill1_13owes" }); subOf("sub_bill1_13owes", "past_due", E.id);
  const e0 = await signup(E), dec1 = F.noonIn(`${thisYear}-12-01`, ZONE);
  ok("a payment is waiting with no page to pay it: Manage billing is named", e0.status === 409 && !e0.body.payUrl && said(e0) === "Your Steward plan has a payment waiting, so nothing new was set up. Press Manage billing in Settings, or ask your Steward contact.", e0.body);
  const bill = invoice13("sub_bill1_13owes", 24900, dec1), e1 = await signup(E), eo = await api("GET", "/billing/owed", E.tok);
  ok("her card failed: she is sent to that payment, and no second plan is opened", e1.status === 409 && said(e1) === "You still have your plan. Pay the $249 that didn't go through, and everything opens again. A second plan isn't needed." && e1.body.payUrl === bill.hosted_invoice_url && e1.body.owed === "$249" && openPages(E.id) === 0, e1.body);
  ok("…and the bar's button reads the same page", eo.status === 200 && eo.body.state === "owes" && eo.body.payUrl === bill.hosted_invoice_url, eo.body);
  invoice13("sub_bill1_13owes", 24900, F.noonIn(`${thisYear + 1}-01-01`, ZONE)); const e2 = await signup(E);
  ok("two unpaid: the oldest first, and the other is counted", said(e2) === "Pay the $249 from December 1 first. One more payment is waiting after it." && e2.body.payUrl === bill.hosted_invoice_url, e2.body);
  const E2 = await mk13("owescheck", "Betony Hall", { ...failed13, stripe_subscription_id: "sub_bill1_13check" }); subOf("sub_bill1_13check", "past_due", E2.id, { card: null }).collection_method = "send_invoice"; invoice13("sub_bill1_13check", 149000, dec1);
  ok("somebody who pays by check reads about an invoice, not a card", /^You still have your plan\. Your \$1,490 invoice is past due\./.test(said(await signup(E2)) || ""), 0);
  ok("only an admin reads what is owed", (await api("GET", "/billing/owed", staff)).status === 403);

  // F · Keep Steward in the last two days.
  const free30 = new Date(testNow() + 30 * HOURS), F1 = await mk13("keep", "Valerian Arts", { subscription_status: "canceled", trial_ends_at: free30.toISOString(), grace_until: free30.toISOString(), plan: "r500_monthly", stripe_subscription_id: "sub_bill1_13keep" }); subOf("sub_bill1_13keep", "canceled", F1.id);
  const fr = await api("POST", "/billing/create-checkout", F1.tok, { keep: true, plan: "r500_monthly" }), fp = pageOf(fr), fEnd = fp && Number(fp.asked.subscription_data.trial_end);
  ok("30 hours of free time left: the first charge moves later by whole days, to 54 hours off", fr.status === 200 && fEnd === unix(free30) + 86400, { st: fr.status, h: fEnd && (fEnd - unix(testNow())) / 3600 });
  if (fp) await finish(fp); const fo = await orgRow(F1.id);
  ok("…and her row and Settings say that day", !!fo.trial_ends_at && unix(fo.trial_ends_at) === fEnd && ((await billingOf(F1.tok)).chargeLine || "").includes(long(new Date(fEnd * 1000))), { row: fo.trial_ends_at, line: (await billingOf(F1.tok)).chargeLine });

  // G · two running anyway, on two Stripe customers.
  const inTen13 = new Date(testNow() + 10 * DAY), G = await mk13("pair", "Hyssop Garden", { stripe_subscription_id: "sub_bill1_13p1", subscription_status: "trialing", plan: "r500_monthly", trial_ends_at: inTen13.toISOString(), billing_card_last4: "4242" });
  subOf("sub_bill1_13p1", "trialing", G.id, { trialEnd: inTen13, periodEnd: inTen13 }); subOf("sub_bill1_13p2", "trialing", G.id, { customer: "cus_bill1_second", trialEnd: inTen13, periodEnd: inTen13, metadata: { orgId: G.id, plan: "r500_monthly" } });
  subOf("sub_bill1_13p3", "incomplete", G.id);
  const two13 = await stripeSaw(charges), all13 = two13.r.body.rows, at13 = all13.findIndex(r => r.orgId === G.id), pair = all13.filter(r => r.orgId === G.id);
  ok("Next charges shows both by the organization's name, one under the other, both red", pair.length === 2 && all13[at13 + 1] === pair[1] && pair.every(r => r.orgName === "Hyssop Garden" && r.problems.length) && pair[0].problems.includes("Stripe has another subscription running for this organization, listed below.")
    && pair[1].problems[0] === "A second subscription, so this organization can be charged twice. Ask them which to keep, then cancel the other in Stripe. Steward cancels nothing here." && pair[1].stripeUrl === "https://dashboard.stripe.com/test/subscriptions/sub_bill1_13p2", pair);
  const T13 = NC.totalOn(pair, pair[0] && pair[0].on);
  ok("…the total counts the organization once and the money twice, and reading it changes nothing in Stripe", T13.orgs === 1 && T13.willChargeCents === 49800 && / \$498 to 1 organization\./.test(T13.sentence) && two13.writes.every(w => /create_preview$/.test(w)), { T13, w: two13.writes });
  await has(G.id, "sub_bill1_13p3", "canceled"); const g0 = await signup(G);
  ok("she is refused, and Jonathan is told by name before the sentence says so", g0.status === 409 && said(g0) === "More than one Steward plan is running for your organization, so nothing new was set up. Your Steward contact has been told." && mailTo("Hyssop Garden").length === 1 && /running 2 subscriptions/.test(mailTo("Hyssop Garden")[0].html), { b: g0.body, m: mailTo("Hyssop Garden").length });
  const none13 = (await charges()).body.rows.filter(r => r.orgId === G.id && r.subscriptionId);
  ok("Steward holds neither: each is called a second one, and none is lost", none13.length === 2, none13.map(r => r.problems));
  subs.delete("sub_bill1_13p3"); await has(G.id, "sub_bill1_13p1", "trialing", { plan: "r500_monthly", trial_ends_at: inTen13.toISOString() });
  // January's card reads both rows.
  const JAN = require("../server/onboard/january"), ask13 = (sql, args = []) => { let i = 0; return q(sql.replace(/\?/g, () => "$" + ++i), args); };
  const janRow = x => ({ orgId: G.id, orgName: "Hyssop Garden", on: "2027-01-01", state: "scheduled", tz: ZONE, amountCents: 24900, card: { onFile: true, last4: "4242" }, source: { kind: "none" }, problems: [], ...x });
  const janOf = async rows => { const r = await JAN.run({ query: ask13, stripe: null, now: new Date("2026-12-28T15:00:00Z").getTime(), deps: { thanksSince: async () => new Date("2026-01-01T15:00:00Z"), nextCharges: { ...NC, nextCharges: async () => ({ rows, stripeRead: true, stripeError: null }) } } }); const o = r.orgs.find(x => x.orgId === G.id); return o ? o.checks.charge : {}; };
  const j13 = await janOf([janRow(), janRow({ subscriptionId: "sub_bill1_13p2", problems: pair[1] ? pair[1].problems : [] })]);
  ok("January's card is red when what is wrong is on the second row", j13.state === "red" && /A second subscription/.test(j13.sentence || JSON.stringify(j13)), j13);

  // One runs and Steward holds none.
  const H = await mk13("loose", "Orpine School", { subscription_status: "canceled", grace_until: shut.grace_until }); subOf("sub_bill1_13loose", "active", H.id, { metadata: { orgId: H.id, plan: "r500_monthly" } });
  const loose = (await charges()).body.rows.filter(r => r.orgId === H.id);
  ok("one runs and Steward isn't holding it: one red row that says how to hold it", loose.length === 1 && loose[0].orgName === "Orpine School" && loose[0].problems[0] === "Stripe is running this subscription and Steward isn't holding it. Pick this organization's plan again in Organizations, and Steward will hold it.", loose);

  // The webhook meets a second one.
  const W = await mk13("hook", "Rampion Trust", { stripe_subscription_id: "sub_bill1_13w1", subscription_status: "active", plan: "r500_monthly" }); subOf("sub_bill1_13w1", "active", W.id); subOf("sub_bill1_13w2", "active", W.id, { metadata: { orgId: W.id, plan: "r500_monthly" } });
  const wh = await stripeSaw(async () => { const s = await fire("evt_bill1_13_w", "checkout.session.completed", { id: "cs_test_bill1_13w", object: "checkout.session", mode: "subscription", customer: W.cus, subscription: "sub_bill1_13w2", metadata: { orgId: W.id, plan: "r500_monthly" } }); await within(() => mailTo("Rampion Trust").length > 0); return s; });
  ok("a second one Stripe tells Steward about: the first keeps its place, Jonathan is told once, by name, and nothing in Stripe is canceled, refunded or changed", wh.r === 200 && (await orgRow(W.id)).stripe_subscription_id === "sub_bill1_13w1" && mailTo("Rampion Trust").length === 1 && /Next charges/.test(mailTo("Rampion Trust")[0].html) && !wh.writes.some(w => /subscriptions|refund/.test(w)), { m: mailTo("Rampion Trust").length, w: wh.writes });

  // An order's page finished after another door's subscription was put on file.
  const V = await mk13("hookorder", "Tormentil Guild", soon), vPage = sessionOf((await signBy((await orderFor(V.id)).body.url, "card")).body.checkoutUrl); subOf("sub_bill1_13v1", "active", V.id); await has(V.id, "sub_bill1_13v1", "active", { plan: "r500_monthly" });
  const vv = await stripeSaw(async () => { await finish(vPage); return within(() => mailTo("Tormentil Guild").length > 0); });
  ok("…and the same when it comes from an order", !!vPage && vv.r && (await orgRow(V.id)).stripe_subscription_id === "sub_bill1_13v1" && mailTo("Tormentil Guild").length === 1 && !vv.writes.some(w => /subscriptions|refund/.test(w)), vv.writes);

  // Cancel stops all of them.
  const cancel = async o => { const r = await stripeSaw(() => api("POST", "/billing/cancel", o.tok, {})); pressed13.push(...r.writes); return r.r; };
  const gc = await cancel(G), gr = await orgRow(G.id);
  ok("Cancel in the free time stops both, on both Stripe customers, and nothing is ever charged", gc.status === 200 && gc.body.when === "now" && runs13(G.id).length === 0 && gr.subscription_status === "canceled" && unix(gr.grace_until) === unix(inTen13), { b: gc.body, n: runs13(G.id).length });
  const lateDay = new Date(testNow() + 27 * DAY); subs.get("sub_bill1_13w2").items.data[0].current_period_end = unix(lateDay);
  const wc = await cancel(W), wr = await orgRow(W.id), line = (await billingOf(W.tok)).chargeLine || "";
  ok("Cancel after a charge stops every one at the end of what she paid for, and says the latest day", wc.status === 200 && wc.body.when === "period_end" && runs13(W.id).every(s => s.cancel_at_period_end) && wc.body.message === `Cancelled. You will not be charged again and you keep access until ${long(lateDay)}.` && line.includes(long(lateDay)), { b: wc.body, line });
  const wn = (await charges()).body.rows.filter(r => r.orgId === W.id);
  ok("…Next charges agrees: one row, nothing more to charge, nothing red", wn.length === 1 && wn[0].state === "canceling" && wn[0].problems.length === 0, wn.map(r => [r.state, r.problems]));
  subs.get("sub_bill1_13w1").status = "canceled"; await fire("evt_bill1_13_wend", "customer.subscription.deleted", { ...subs.get("sub_bill1_13w1"), customer: W.cus });
  ok("…and the shorter one ending doesn't close her account early", wr.stripe_subscription_id === "sub_bill1_13w2" && (await billingOf(W.tok)).accessState === "full", (await orgRow(W.id)).subscription_status);
  const X = await mk13("halfway", "Dittany Works", { stripe_subscription_id: "sub_bill1_13x1", subscription_status: "active", plan: "r500_monthly" }); subOf("sub_bill1_13x1", "active", X.id); subOf("sub_bill1_13x2", "active", X.id);
  refused.add("sub_bill1_13x2"); const xc = await cancel(X), xr = await orgRow(X.id);
  ok("Stripe refuses one: she is told she can still be charged, Steward doesn't call it canceled, and Jonathan is told", xc.status === 400 && said(xc) === "One Steward plan was canceled and another couldn't be. You can still be charged. Try again in a minute, or ask your Steward contact." && xr.subscription_status === "active" && xr.billing_cancel_at === null && mailTo("Dittany Works").length === 1, { b: xc.body, s: xr.subscription_status, at: xr.billing_cancel_at });
  refused.clear(); const xc2 = await cancel(X);
  ok("…and pressing it again stops the rest", xc2.status === 200 && runs13(X.id).every(s => s.cancel_at_period_end), xc2.body);
  // The link in the reminder email is the same function.
  const Y = await mk13("mailed", "Costmary Fund", { stripe_subscription_id: "sub_bill1_13y1", subscription_status: "trialing", trial_ends_at: inTen13.toISOString(), plan: "r500_monthly" });
  for (const s of ["sub_bill1_13y1", "sub_bill1_13y2"]) subOf(s, "trialing", Y.id, { trialEnd: inTen13, periodEnd: inTen13 });
  const cp13 = Buffer.from(JSON.stringify({ cancelOrgId: Y.id, exp: testNow() + DAY })).toString("base64url"), link = cp13 + "." + require("crypto").createHmac("sha256", process.env.RECOVERY_SECRET || process.env.JWT_SECRET || "local-test-secret").update("cancel:" + cp13).digest("base64url");
  const yg = await stripeSaw(() => fetch(`${BASE}/billing/cancel/${link}`)), yp = await stripeSaw(() => fetch(`${BASE}/billing/cancel/${link}`, { method: "POST" })); pressed13.push(...yp.writes);
  ok("the emailed Cancel changes nothing when opened and stops both when pressed", yg.r.status === 200 && yg.writes.length === 0 && yp.r.status === 200 && runs13(Y.id).length === 0, { g: yg.r.status, p: yp.r.status, n: runs13(Y.id).length });

  // Stripe doesn't answer, at each step it is asked.
  const Z = await mk13("quiet", "Bistort Club", { ...shut, stripe_subscription_id: "sub_bill1_13z" }); subOf("sub_bill1_13z", "past_due", Z.id); invoice13("sub_bill1_13z", 24900, dec1);
  const zWas = await orgRow(Z.id), quiet = [];
  for (const [what, re] of [["the open pages", /^GET \/v1\/checkout\/sessions$/], ["the subscriptions", /^GET \/v1\/subscriptions$/], ["the unpaid invoices", /^GET \/v1\/invoices$/]]) {
    silent = re; const s = await stripeSaw(() => signup(Z)); silent = null; quiet.push([what, s.r.status, said(s.r), s.writes.filter(w => !/customers/.test(w)).length]);
  }
  subs.get("sub_bill1_13z").status = "canceled"; silent = /^POST \/v1\/checkout\/sessions$/; const zs = await signup(Z); silent = null; quiet.push(["the new page", zs.status, said(zs), 0]);
  subs.get("sub_bill1_13z").status = "active"; await has(Z.id, "sub_bill1_13z", "active"); silent = /^GET \/v1\/subscriptions$/; const zc = await cancel(Z); silent = null; quiet.push(["what Cancel stops", zc.status, said(zc), 0]);
  ok("Stripe doesn't answer, at any step: no page, nothing changed, and it says so", quiet.every(x => x[1] === 503 && x[2] === UNREAD && x[3] === 0) && openPages(Z.id) === 0 && zWas.stripe_subscription_id === "sub_bill1_13z" && (await orgRow(Z.id)).subscription_status === "active" && subs.get("sub_bill1_13z").cancel_at_period_end === false, quiet);

  // THE MONEY REVIEW'S. A close link written for a new organization, whose contact has an account by the time she uses it.
  const newLink = (key, orgName) => api("POST", "/admin/close-links", sup, { orgName, contactEmail: `bill1-${key}@example.org`, plan: "r500_monthly" });
  const linkRow = async c => (await q("SELECT * FROM close_links WHERE id=$1", [c.body.id]))[0], liveOf = c => [...sessions.values()].filter(s => s.status === "open" && s.metadata.closeLinkId === c.body.id);
  const n1 = await newLink("late1", "Quill House"), n1b = liveOf(n1)[0], N1 = await mk13("late1", "Quillwort House", soon), n1o = await signBy((await orderFor(N1.id)).body.url, "card");
  ok("a new organization's link, then an order signed by the same person: the link's page is closed", n1.status === 201 && n1o.status === 200 && n1b.status === "expired", { m: n1.body, s: n1b && n1b.status });
  await finish(sessionOf((n1o.body || {}).checkoutUrl)); const n1p = await press(n1);
  ok("…and pressing the old link sells no second plan", n1p.status === 409 && n1p.body.error === "already_subscribed" && said(n1p) === "Quillwort House already has a Steward plan, so this link isn't needed. Nothing was charged." && liveOf(n1).length === 0 && runs13(N1.id).length === 1, n1p.body);
  const n2 = await newLink("late2", "Burnet Trust"), n2b = liveOf(n2)[0], N2 = await mk13("late2", "Burnet Trust", shut), n2s = pageOf(await signup(N2)), n2p = await press(n2), n2g = sessionOf((n2p.body || {}).checkoutUrl);
  ok("her organization has no plan: the link opens one page, and it names her organization and her customer", n2p.status === 200 && !!n2g && n2g.metadata.orgId === N2.id && n2g.customer === N2.cus && n2b.status === "expired" && !!n2s && n2s.status === "expired", { b: n2p.body, m: n2g && n2g.metadata });
  const n2sub = await finish(n2g), n2o = await orgRow(N2.id);
  ok("…and what she finishes lands on it, and nobody can sign in with that page's key", !!n2sub && n2o.stripe_subscription_id === n2sub && (await linkRow(n2)).status === "completed" && (await linkRow(n2)).target_org_id === N2.id && (await linkRow(n2)).signin_key_hash === null, { sub: n2o.stripe_subscription_id, n2sub });
  // Stripe's own address, kept from before, finished after an account with a plan exists.
  const n3 = await newLink("late3", "Speedwell"), n3page = liveOf(n3)[0], N3 = await mk13("late3", "Speedwell Commons", { stripe_subscription_id: "sub_bill1_13n3", subscription_status: "active", plan: "r500_monthly" }); subOf("sub_bill1_13n3", "active", N3.id);
  const n3sub = await finish(n3page); await within(() => mailTo("Speedwell Commons").length > 0);
  const n3rows = (await charges()).body.rows.filter(r => r.orgId === N3.id || r.subscriptionId === n3sub);
  ok("one finished anyway against an account with a plan: Jonathan is told by name, the first keeps its place, and Next charges lists both under it", (await orgRow(N3.id)).stripe_subscription_id === "sub_bill1_13n3" && mailTo("Speedwell Commons").length === 1 && n3rows.length === 2 && n3rows.every(r => r.orgName === "Speedwell Commons" && r.problems.length), { m: mailTo("Speedwell Commons").length, n3rows });
  const n3c = await cancel(N3);
  ok("…and her Cancel stops that one too", n3c.status === 200 && ["sub_bill1_13n3", n3sub].every(s => subs.get(s).cancel_at_period_end || subs.get(s).status === "canceled"), n3c.body);
  const n4 = await newLink("late4", "Teasel One"), n4a = sessionOf((await press(n4)).body.checkoutUrl), n5 = await newLink("late4", "Teasel Two"), n5p = await press(n5), n4p = await press(n4);
  ok("two links for a new organization to one person: one page she can finish at a time", !!n4a && n4a.status === "expired" && n5p.status === 200 && n4p.status === 200 && liveOf(n4).length + liveOf(n5).length === 1, { a: liveOf(n4).length, b: liveOf(n5).length });
  const n4sub = await finish(liveOf(n4)[0]), [n4u] = await q("SELECT org_id FROM users WHERE email='bill1-late4@example.org'"); if (n4u) ORGS.push(n4u.org_id); const n5q = await press(n5);
  ok("…finished once, she has one organization, and the other link is refused", !!n4sub && !!n4u && (await orgRow(n4u.org_id)).stripe_subscription_id === n4sub && n5q.status === 409 && n5q.body.error === "already_subscribed", n5q.body);

  // The order's signer doesn't sign in to the organization it is for, and holds a link written for a new one too.
  const signed13 = (id, key) => orderFor(id, { order: { ...ORDER, signerEmail: `bill1-${key}@example.org` } }), sold13 = async r => { const p = sessionOf((r.body || {}).checkoutUrl); return p ? finish(p) : null; };
  const live13 = (...ids) => ids.reduce((all, id) => all + (id ? runs13(id).length : 0), 0), bySub = async c => { const l = await linkRow(c); if (l.org_id && !ORGS.includes(l.org_id)) ORGS.push(l.org_id); return l; };
  for (const how of ["card", "check"]) {
    const ka = `pres${how}a`, a = await mk13("org" + ka, `Yarrow ${how} Hall`, soon), al = await newLink(ka, `Yarrow ${how} New`), ao = await signBy((await signed13(a.id, ka)).body.url, how);
    await sold13(ao); const ap = await press(al);
    ok(`an order signed (${how}) by somebody with no account there: their older link for a new organization is refused by name`, ao.status === 200 && runs13(a.id).length === 1 && ap.status === 409 && ap.body.error === "already_subscribed" && said(ap).startsWith(`Yarrow ${how} Hall already has a Steward plan, set up with this email address, so this link isn't needed. Nothing was charged.`) && liveOf(al).length === 0, { o: ao.body.error, p: ap.status, b: ap.body });
    const af = await newLink(ka, `Yarrow ${how} Later`), afp = await press(af);
    ok("…and a link written after that is a new sale, so it opens its page", af.status === 201 && afp.status === 200 && liveOf(af).length === 1, { m: af.body, p: afp.body });
    for (const x of liveOf(af)) x.status = "expired";
    if (how === "card") { const other = await mk13(ka, "Yarrow Other House", shut), ax = await press(al); ok("…refused as well when they have an account at some other organization by then", ax.status === 409 && said(ax) === said(ap) && (await linkRow(al)).target_org_id === null && openPages(other.id) === 0, ax.body); await q("DELETE FROM users WHERE id=$1", ["u_bill1_" + ka]); }
    for (const x of runs13(a.id)) x.status = "canceled";
    ok("…and so does the older one once Stripe says the order's plan has ended", (await press(al)).status === 200);
    for (const x of liveOf(al)) x.status = "expired";

    const kb = `pres${how}b`, b = await mk13("org" + kb, `Tansy ${how} Hall`, soon), bl = await newLink(kb, `Tansy ${how} New`), bo = await signed13(b.id, kb), bs = await sold13(await press(bl)), bRow = await bySub(bl), mails = mail.length;
    const b1 = await signBy(bo.body.url, how), bState = (await q("SELECT status, signed_at FROM start_links WHERE org_id=$1", [b.id]))[0];
    ok(`the link finished first: the waiting order (${how}) is refused by name, unsigned, and nothing is set up`, !!bs && bRow.stripe_subscription_id === bs && b1.status === 409 && b1.body.error === "already_subscribed" && said(b1).startsWith(`Tansy ${how} New already has a Steward plan, set up with this email address, so this order isn't needed. Nothing was signed and nothing was charged.`) && bState.status === "open" && !bState.signed_at && live13(b.id) === 0 && openPages(b.id) === 0 && mail.length === mails, { b: b1.body, bState });
    silent = /^GET \/v1\/subscriptions/; const b0 = await signBy(bo.body.url, how); silent = null;
    ok("…and while Stripe can't say, nothing is set up either", b0.status === 503 && live13(b.id) === 0 && openPages(b.id) === 0, { s: b0.status, b: b0.body });
    const b2 = await signBy(bo.body.url, how);
    ok("…signed by then, it is still refused, and says the signature is saved", b2.status === 409 && b2.body.error === "already_subscribed" && /Your signature is saved and nothing was charged\. If Tansy \w+ Hall needs a plan of its own/.test(said(b2)) && live13(b.id) === 0, b2.body);
    const c = await mk13("orgc" + kb, `Tansy ${how} Annex`, soon), c1 = await signBy((await signed13(c.id, kb)).body.url, how); await sold13(c1);
    ok("…and an order written after the link was finished is a new sale", c1.status === 200 && runs13(c.id).length === 1, c1.body);
  }

  // An answer that starts and never finishes, in a turn: the turn ends, Cancel works, and what Stripe made meanwhile is found.
  const P1 = await mk13("stall1", "Fumitory Club", { ...soon, stripe_subscription_id: "sub_bill1_13s1", subscription_status: "active" }), P2 = await mk13("stall2", "Gentian Trust", soon), P3 = await mk13("stall3", "Mallow Works", soon), p3o = await orderFor(P3.id);
  subOf("sub_bill1_13s1", "active", P1.id);
  stall = (m, p, f) => (m === "GET" && p === `/v1/customers/${P1.cus}`) || (m === "POST" && p === "/v1/checkout/sessions" && f.customer === P2.cus) || (m === "POST" && p === "/v1/subscriptions" && f.customer === P3.cus);
  const soonOr = (pr, ms) => { let t; return Promise.race([pr, new Promise(r => { t = setTimeout(() => r({ status: "no answer", body: {} }), ms); })]).finally(() => clearTimeout(t)); };
  const [st1, st2, st3] = await Promise.all([soonOr(signup(P1), 30000), soonOr(signup(P2), 30000), soonOr(signBy(p3o.body.url, "check"), 30000)]); stall = null;
  ok("Stripe's answer starts and never finishes: she is told, at the customer and at the page", [st1, st2].every(r => r.status === 503 && said(r) === UNREAD) && ![200, "no answer"].includes(st3.status), [st1, st2, st3].map(r => [r.status, said(r)]));
  const st1c = await cancel(P1);
  ok("…and her Cancel works at once afterwards", st1c.status === 200 && subs.get("sub_bill1_13s1").cancel_at_period_end === true, st1c.body);
  const st2b = await signup(P2), st3b = await signBy(p3o.body.url, "check");
  ok("…the page Stripe opened without its address arriving is the one she gets, and the order's subscription is used, not made again", st2b.status === 200 && openPages(P2.id) === 1 && st3b.status === 200 && runs13(P3.id).length === 1 && (await orgRow(P3.id)).stripe_subscription_id === runs13(P3.id)[0].id, { s2b: st2b.body, open: openPages(P2.id), s3b: said(st3b), n: runs13(P3.id).length });

  // She paid for months, it ended in Stripe, and Steward wasn't told.
  const K = await mk13("paidup", "Woodruff Hall", { stripe_subscription_id: "sub_bill1_13k", subscription_status: "active", plan: "r500_monthly" }); subOf("sub_bill1_13k", "canceled", K.id);
  await q("INSERT INTO platform_payments (id, org_id, stripe_invoice_id, amount_paid_cents, monthly_cents, paid_at, created_by, created_by_name) VALUES ($1,$2,$3,24900,24900,NOW() - INTERVAL '40 days','system:test','Test')", ["pp_bill1_" + STAMP, K.id, "in_bill1_" + STAMP]);
  const kc = await cancel(K); await has(K.id, "sub_bill1_13k", "active");
  const kp = Buffer.from(JSON.stringify({ cancelOrgId: K.id, exp: testNow() + DAY })).toString("base64url"), kh = await (await fetch(`${BASE}/billing/cancel/${kp}.${require("crypto").createHmac("sha256", process.env.RECOVERY_SECRET || process.env.JWT_SECRET || "local-test-secret").update("cancel:" + kp).digest("base64url")}`, { method: "POST" })).text();
  ok("\"never charged\" is not said to somebody who has paid, in Settings or on the emailed page", kc.status === 200 && kc.body.when === "now" && kc.body.neverCharged === false && !/never charged|nothing was billed/.test(kh) && /You will not be charged again/.test(kh) && gc.body.neverCharged === true, { b: kc.body, g: gc.body });
  // One in good standing and one past due, which runs longer.
  const Q1 = await mk13("mixed", "Samphire Fund", { stripe_subscription_id: "sub_bill1_13m1", subscription_status: "active", plan: "r500_monthly" }); subOf("sub_bill1_13m1", "active", Q1.id); subOf("sub_bill1_13m2", "past_due", Q1.id, { periodEnd: new Date(testNow() + 27 * DAY) });
  const q1c = await cancel(Q1), q1r = await orgRow(Q1.id);
  ok("Cancel with a good plan and a past due one keeps the good one on file", q1c.status === 200 && q1r.stripe_subscription_id === "sub_bill1_13m1" && q1r.subscription_status === "active", { sub: q1r.stripe_subscription_id, s: q1r.subscription_status });
  const Q2 = await mk13("lost", "Thrift Center", { stripe_subscription_id: "sub_bill1_13l", subscription_status: "past_due", plan: "r500_monthly", grace_until: new Date(testNow() + 3 * DAY).toISOString() }); subOf("sub_bill1_13l", "past_due", Q2.id);
  lost.add("sub_bill1_13l"); const q2c = await cancel(Q2); lost.clear();
  ok("a past due plan that was stopped, with the answer lost, is called canceled", q2c.status === 200 && q2c.body.when === "period_end" && !!(await orgRow(Q2.id)).billing_cancel_at, q2c.body);
  // One runs and names her, and Steward has no Stripe customer for her: what Next charges says to do.
  const Q3 = await mk13("nocus", "Vetch School", { ...shut, stripe_customer_id: null, stripe_customer_id_test: null }); subOf("sub_bill1_13c", "active", "elsewhere", { customer: "cus_bill1_vetch", metadata: { orgId: Q3.id, plan: "r500_monthly" } });
  const plan13 = () => api("POST", `/admin/orgs/${Q3.id}/change-plan`, sup, { plan: "r500_monthly" }), q3 = await plan13(), q3r = await orgRow(Q3.id);
  ok("picking the plan again holds the one that runs, with no Stripe customer on file", q3.status === 200 && q3r.stripe_subscription_id === "sub_bill1_13c" && q3r.stripe_customer_id_test === "cus_bill1_vetch" && q3r.subscription_status === "active", { b: q3.body.error, sub: q3r.stripe_subscription_id });
  await q("UPDATE orgs SET stripe_subscription_id=NULL, stripe_customer_id_test=NULL WHERE id=$1", [Q3.id]); silent = /^GET \/v1\/subscriptions$/; const q3q = await plan13(); silent = null;
  ok("…and with nothing on file a plan can still be granted while Stripe is away", q3q.status === 200, q3q.body);

  // A turn never given back, and Stripe taking its time, while the rest of Steward goes on.
  const { Client } = require("pg"), holder = new Client({ connectionString: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest", ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } }); await holder.connect();
  const S = await mk13("stuck", "Avens House", shut), L = await mk13("slow", "Melilot Fund", soon);
  await holder.query(`SELECT pg_advisory_lock(hashtext($1))`, [`steward-signup:${S.id}`]); slow = 9000;
  const waiting = Promise.all([signup(S), signup(L)]); await new Promise(r => setTimeout(r, 600));
  const t13 = performance.now(), donor = await api("POST", "/donors", L.tok, { name: "Ottoline Wren" }), gave = await api("POST", `/donors/${donor.body.id}/gifts`, L.tok, { amount: 40, date: orgToday({ timezone: ZONE }, new Date(testNow())), paymentMethod: "Check" }), took = Math.round(performance.now() - t13);
  const [stuck, slowly] = await waiting; slow = 0;
  ok("somebody else's turn never ends: she is told, and nothing was opened", stuck.status === 409 && said(stuck) === "Somebody at your organization is signing up right now. Nothing was charged. Try again in a minute." && openPages(S.id) === 0, stuck.body);
  ok("while Stripe takes its time, a gift at the same organization saves at once", donor.status < 300 && gave.status < 300 && took < 4000 && slowly.status === 200, { d: donor.status, g: gave.status, took, s: slowly.status });
  await holder.end(); ok("…and once it is given back she can sign up", (await signup(S)).status === 200);

  const meddled = asked.slice(from13).filter(a => a.method !== "GET" && (/^\/v1\/refunds/.test(a.path) || /^\/v1\/subscriptions\/./.test(a.path))).map(a => `${a.method} ${a.path}`), allowed = [...pressed13];
  const extra13 = meddled.filter(w => { const i = allowed.indexOf(w); if (i >= 0) allowed.splice(i, 1); return i < 0; });
  ok("in all of this, only Cancel ever changed a subscription in Stripe, and nothing was refunded", extra13.length === 0, extra13);
  }

  console.log("\n— §11 · FIX-175: a demo Stripe can't charge —");
  await has(DEMO, "sub_bill1_demo", "active", { org_kind: "demo" });
  const listed = async id => mine(await charges()).find(r => r.orgId === id);
  const gone11 = await listed(DEMO);
  await q(`UPDATE orgs SET org_kind='internal_test' WHERE id=$1`, [DEMO]); const internal = await listed(DEMO); await q(`UPDATE orgs SET org_kind='demo' WHERE id=$1`, [DEMO]);
  subOf("sub_bill1_demo", "active", DEMO); const runs11 = await listed(DEMO);
  ok("a demo whose id Stripe doesn't know is off the list; the same demo with one running is on it, red", !gone11 && !!runs11 && runs11.problems.length > 0, { gone11, runs11 });
  ok("an internal test organization stays, and the row says what is true", !!internal && internal.problems.includes("Steward shows a running subscription; Stripe has none running."), internal && internal.problems);
  ok("…while a named amount or day is still said", NC.compare({ state: "renews", amountCents: 24900, on: null, card: { onFile: false } }, { state: "none", card: { onFile: false } })[0] === "Steward says $249 on no date; Stripe will charge nothing.");
  down = true; const blind = await listed(DEMO); down = false;
  ok("a demo stays when Stripe can't be read", !!blind, blind);

  await wipe();
  await Promise.all(servers.map(x => new Promise(r => { x.closeAllConnections && x.closeAllConnections(); x.close(r); })));
  await closeDb();
  summary();
})().catch(e => { console.error(e); process.exit(1); });
