// CLOSE-1 · A DEAL MOVED TO "SEND CLOSE LINK" IN HUBSPOT GETS ITS CLOSE LINK
// FROM STEWARD, AND A PAID CHECKOUT MARKS THE DEAL WON.
//
// The build's one new suite (it mints Stripe Checkout sessions). Nothing real is
// called: HubSpot is a local fake on HUBSPOT_MOCK_PORT (the server boots with
// HUBSPOT_API_BASE=http://localhost:<that port>/hubspot, tests/shard.sh), and
// platform Stripe is the billing mock on BILLING_MOCK_PORT, as in close-link.
//
// What it holds to (and the defect planted for each, seen red before green):
//   §2 a deal with a tampered `amount` still gets the pricing.js price
//        (planted: pick the band from the deal's amount)
//   §2 the same deal synced twice, at once, mints ONE link
//        (planted: drop close_links_one_per_hubspot_deal)
//   §2 a deal in any other stage is ignored
//        (planted: no stage filter in the search, no stage check per deal)
//   §2 a missing property writes a note and no link
//   §3 a completed Checkout moves the deal to won once; a redelivered webhook does nothing
//   §4 an expired link leaves the deal where it is, with a note
//   §5 /ops lists the HubSpot-minted link with its deal and owner; only a super admin syncs

const http = require("http");
const bcrypt = require("bcryptjs");
const stripe = require("stripe")(process.env.STRIPE_SECRET_KEY || "sk_test_dummy");
const { BASE, ok, summary, login, api, q, closeDb, BILLING_MOCK_PORT } = require("./helpers");
const { testNow } = require("./clock");

const HS_PORT = Number(process.env.HUBSPOT_MOCK_PORT || 5618);
const SECRET = process.env.STRIPE_BILLING_WEBHOOK_SECRET || process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest";
const ORG = "org_c1_home";
const SUPER = "c1super@example.org", STAFF = "c1staff@example.org";
const ED_A = "ed-c1a@example.org", ED_E = "ed-c1e@example.org";
const PRICING = require("../server/billing/pricing");
const B500 = PRICING.TIERS.find(t => t.id === "b500");

// ── the HubSpot fake ───────────────────────────────────────────────────────
// It answers the calls hubspotApi.js makes, the way HubSpot answers them: the
// search honours the request's dealstage filter, and nothing else.
const hs = { props: new Set(), createdProps: [], deals: new Map(), patches: [], notes: [], searches: 0, auth: new Set() };
const PIPELINES = [{ id: "default", label: "Sales pipeline", stages: [
  { id: "appointmentscheduled", label: "Appointment scheduled", displayOrder: 0, metadata: { isClosed: "false", probability: "0.2" } },
  { id: "c1sendcl", label: "Send close link", displayOrder: 1, metadata: { isClosed: "false", probability: "0.9" } },
  { id: "closedwon", label: "Closed won", displayOrder: 2, metadata: { isClosed: "true", probability: "1.0" } },
  { id: "closedlost", label: "Closed lost", displayOrder: 3, metadata: { isClosed: "true", probability: "0.0" } },
] }];
function deal(id, stage, props) { hs.deals.set(id, { id, properties: { dealstage: stage, pipeline: "default", hubspot_owner_id: "c1own", ...props } }); }
function hubspotFake() {
  return http.createServer((req, res) => {
    let b = ""; req.on("data", c => b += c);
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      hs.auth.add(req.headers.authorization || "");
      const send = (code, obj) => { res.statusCode = code; res.end(JSON.stringify(obj)); };
      const body = b ? JSON.parse(b) : {};
      const u = req.url.replace(/^\/hubspot/, "").split("?")[0];
      let m;
      if (req.method === "GET" && (m = u.match(/^\/crm\/v3\/properties\/deals\/([^/]+)$/))) {
        return hs.props.has(m[1]) ? send(200, { name: m[1] }) : send(404, { message: "property not found" });
      }
      if (req.method === "POST" && u === "/crm/v3/properties/deals") { hs.props.add(body.name); hs.createdProps.push(body); return send(201, body); }
      if (req.method === "GET" && u === "/crm/v3/pipelines/deals") return send(200, { results: PIPELINES });
      if (req.method === "POST" && u === "/crm/v3/objects/deals/search") {
        hs.searches++;
        const f = (((body.filterGroups || [])[0] || {}).filters || []).find(x => x.propertyName === "dealstage");
        const results = [...hs.deals.values()].filter(d => !f || (f.values || []).includes(d.properties.dealstage))
          .filter(d => String(d.id).startsWith("c1test_"));
        return send(200, { total: results.length, results: JSON.parse(JSON.stringify(results)) });
      }
      if (req.method === "PATCH" && (m = u.match(/^\/crm\/v3\/objects\/deals\/([^/]+)$/))) {
        const d = hs.deals.get(decodeURIComponent(m[1]));
        if (!d) return send(404, { message: "no deal" });
        hs.patches.push({ id: d.id, properties: body.properties });
        Object.assign(d.properties, body.properties);
        return send(200, d);
      }
      if (req.method === "POST" && u === "/crm/v3/objects/notes") {
        const dealId = body.associations && body.associations[0] && body.associations[0].to.id;
        hs.notes.push({ dealId, body: body.properties.hs_note_body, type: body.associations[0].types[0].associationTypeId });
        return send(201, { id: "note_" + hs.notes.length });
      }
      if (req.method === "GET" && (m = u.match(/^\/crm\/v3\/owners\/([^/]+)$/))) return send(200, { id: m[1], firstName: "Robin", lastName: "Fieldwell", email: "robin@example.org" });
      send(404, { message: "fake: " + req.method + " " + u });
    });
  });
}

// ── the platform-billing Stripe mock (close-link.test.js's, trimmed) ────────
const sessions = [];
let SUB = null;
const PRICES = Object.fromEntries(PRICING.TIERS.flatMap(t => [
  [`price_test_${t.id}m`, { unit_amount: t.monthlyUsd * 100, currency: "usd", recurring: { interval: "month", interval_count: 1 } }],
  [`price_test_${t.id}y`, { unit_amount: t.yearlyUsd * 100, currency: "usd", recurring: { interval: "year", interval_count: 1 } }],
  [`price_test_${t.id}s`, { unit_amount: t.setupUsd * 100, currency: "usd", recurring: null }],   // PRICING-3: a new link asks Stripe for the fee too
]));
function billingMock() {
  return http.createServer((req, res) => {
    let b = ""; req.on("data", c => b += c);
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      if (req.method === "POST" && req.url.startsWith("/v1/checkout/sessions")) {
        const id = "cs_test_c1_" + (sessions.length + 1);
        sessions.push({ id, form: new URLSearchParams(b), raw: b });
        return res.end(JSON.stringify({ id, object: "checkout.session", url: "https://checkout.stripe.test/" + id }));
      }
      if (req.method === "GET" && /^\/v1\/subscriptions\//.test(req.url)) return res.end(JSON.stringify(SUB));
      const price = req.url.match(/^\/v1\/prices\/([^/?]+)/);
      if (req.method === "GET" && price && PRICES[price[1]]) return res.end(JSON.stringify({ id: price[1], object: "price", ...PRICES[price[1]] }));
      res.statusCode = 404; res.end(JSON.stringify({ error: { message: "mock: " + req.method + " " + req.url } }));
    });
  });
}
async function fireBilling(id, type, object) {
  const payload = JSON.stringify({ id, type, data: { object } });
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
  const r = await fetch(BASE + "/billing/webhook", { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": header }, body: payload });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
const until = async (fn, tries = 60) => { for (let i = 0; i < tries; i++) { if (await fn()) return true; await new Promise(r => setTimeout(r, 100)); } return false; };

async function reset() {
  const made = await q(`SELECT org_id FROM close_links WHERE hubspot_deal_id LIKE 'c1test_%' OR contact_email LIKE 'ed-c1%@example.org'`).catch(() => []);
  for (const r of made) if (r.org_id) {
    for (const t of ["users", "accounts", "fin_funds", "workflows"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [r.org_id]).catch(() => {});
    await q(`DELETE FROM orgs WHERE id=$1`, [r.org_id]).catch(() => {});
  }
  await q(`DELETE FROM close_links WHERE hubspot_deal_id LIKE 'c1test_%' OR contact_email LIKE 'ed-c1%@example.org'`).catch(() => {});
  await q(`DELETE FROM hubspot_deal_notes WHERE deal_id LIKE 'c1test_%'`).catch(() => {});
  await q(`DELETE FROM billing_webhook_events WHERE event_id LIKE 'evt_c1_%'`).catch(() => {});
  await q(`DELETE FROM users WHERE org_id=$1`, [ORG]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).catch(() => {});
}

(async () => {
  const fake = hubspotFake(); await new Promise(r => fake.listen(HS_PORT, r));
  const bill = billingMock(); await new Promise(r => bill.listen(BILLING_MOCK_PORT, r));
  await reset();
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ($1,'Close One HQ','close-one-hq',1,'active','team')`, [ORG]);
  const hash = bcrypt.hashSync("loadtest1234", 10);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role,is_super_admin) VALUES ('u_c1_super',$1,$2,$3,'Super','admin',true)`, [ORG, SUPER, hash]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role,is_super_admin) VALUES ('u_c1_staff',$1,$2,$3,'Staffer','staff',false)`, [ORG, STAFF, hash]);
  const supr = await login(SUPER), staff = await login(STAFF);
  const sync = () => api("POST", "/admin/hubspot-close/run", supr, {});

  console.log("— §1 · only a super admin opens the door, and the build makes its deal properties —");
  let r = await api("POST", "/admin/hubspot-close/run", staff, {});
  ok("a staff user cannot run the HubSpot close sync", r.status === 403, r.status);
  r = await sync();
  ok("the sync runs against the stand-in (HUBSPOT_PRIVATE_APP_TOKEN set in the test boot)", r.status === 200 && r.body.configured === true && r.body.stageFound === true, r.body);
  const want = ["steward_plan", "steward_billing", "steward_contact_email", "steward_org_name", "steward_close_link", "steward_org_id", "steward_amount_paid"];
  ok("every deal property it reads or writes is made when missing", want.every(n => hs.props.has(n)), [...hs.props]);
  const planProp = hs.createdProps.find(p => p.name === "steward_plan");
  ok("…and steward_plan offers exactly the bands in shared/pricing.js",
     planProp && planProp.options.map(o => o.value).join(",") === PRICING.TIERS.map(t => t.id).join(","), planProp && planProp.options);
  ok("…with the private app token as the bearer", [...hs.auth].every(a => a === "Bearer hs_test_local"), [...hs.auth]);

  console.log("\n— §2 · the price is Steward's, the link is made once, other stages are left alone —");
  // The amount is another band's price: reading it would sell the wrong plan.
  const b2500 = PRICING.TIERS.find(t => t.id === "b2500");
  deal("c1test_1", "c1sendcl", { dealname: "Lantern Arts Fund", amount: String(b2500.monthlyUsd), steward_plan: "b500", steward_billing: "monthly",
    steward_contact_email: ED_A, steward_org_name: "Lantern Arts Fund" });
  deal("c1test_2", "appointmentscheduled", { dealname: "Not yet", steward_plan: "b500", steward_billing: "monthly",
    steward_contact_email: "ed-c1b@example.org", steward_org_name: "Not Yet Trust" });
  deal("c1test_3", "c1sendcl", { dealname: "Half filled", steward_plan: "b500", steward_contact_email: "ed-c1c@example.org", steward_org_name: "Half Filled Society" });
  deal("c1test_4", "c1sendcl", { dealname: "Already here", steward_plan: "b2500", steward_billing: "yearly",
    steward_contact_email: SUPER, steward_org_name: "Already Here Club" });
  const sessionsBefore = sessions.length;
  const [s1, s2] = await Promise.all([sync(), sync()]);
  ok("two syncs at once both finish", s1.status === 200 && s2.status === 200, [s1.body, s2.body]);
  const rows1 = await q(`SELECT * FROM close_links WHERE hubspot_deal_id='c1test_1'`);
  ok("the same deal synced twice, at once, has ONE close link", rows1.length === 1, rows1.map(x => x.id));
  const link = rows1[0] || {};
  ok("…on the plan the deal names (steward_plan + steward_billing)", link.plan === "b500_monthly", link.plan);
  const mySessions = sessions.slice(sessionsBefore).filter(s => s.form.get("metadata[closeLinkId]") === link.id);
  ok("…and the Checkout Stripe was asked for carries the pricing.js price for that plan, not the deal's amount",
     mySessions.length === 1 && mySessions[0].form.get("line_items[0][price]") === "price_test_b500m"
       && !/price_data|discounts|coupon/.test(mySessions[0].raw), mySessions.map(s => s.raw));
  ok("…stamped system:hubspot-close, with the deal's name and owner",
     link.created_by === "system:hubspot-close" && link.hubspot_deal_name === "Lantern Arts Fund" && link.hubspot_owner_name === "Robin Fieldwell", link);
  ok("…written back to the deal as steward_close_link", hs.deals.get("c1test_1").properties.steward_close_link.endsWith("/close/" + link.page_token), hs.deals.get("c1test_1").properties);
  const n1 = hs.notes.filter(n => n.dealId === "c1test_1");
  ok("…with one note on the deal saying when and at what plan, at the list price",
     n1.length === 1 && n1[0].type === 214 && n1[0].body.includes(`$${B500.monthlyUsd} a month`) && /Steward made a close link on /.test(n1[0].body), n1);
  ok("a deal in any other stage is ignored: no link, no note, no write",
     !(await q(`SELECT 1 FROM close_links WHERE hubspot_deal_id='c1test_2'`)).length
       && !hs.notes.some(n => n.dealId === "c1test_2") && !hs.patches.some(p => p.id === "c1test_2"));
  const n3 = hs.notes.filter(n => n.dealId === "c1test_3");
  ok("a deal missing a property gets a note saying exactly what is missing, and no link",
     n3.length === 1 && /steward_billing is empty/.test(n3[0].body) && !(await q(`SELECT 1 FROM close_links WHERE hubspot_deal_id='c1test_3'`)).length, n3);
  const n4 = hs.notes.filter(n => n.dealId === "c1test_4");
  ok("an email already in use is refused as /ops refuses it, as a note on the deal",
     n4.length === 1 && /already/.test(n4[0].body) && !(await q(`SELECT 1 FROM close_links WHERE hubspot_deal_id='c1test_4'`)).length, n4);
  const notesBefore = hs.notes.length, patchesBefore = hs.patches.length;
  r = await sync();
  ok("a third sync changes nothing: still one link, no new notes, no new writes",
     (await q(`SELECT 1 FROM close_links WHERE hubspot_deal_id='c1test_1'`)).length === 1 && hs.notes.length === notesBefore && hs.patches.length === patchesBefore,
     { notes: hs.notes.slice(notesBefore), patches: hs.patches.slice(patchesBefore) });

  console.log("\n— §3 · won when Stripe says so, and once —");
  const now = Math.floor(testNow() / 1000);
  SUB = { id: "sub_c1_1", object: "subscription", status: "trialing", customer: "cus_c1", trial_start: now, trial_end: now + 30 * 86400,
          items: { data: [{ price: { id: "price_test_b500m", unit_amount: B500.monthlyUsd * 100, recurring: { interval: "month", interval_count: 1 } }, quantity: 1 }] } };
  const done = { id: mySessions[0] ? mySessions[0].id : "cs_none", object: "checkout.session", mode: "subscription", status: "complete",
    payment_status: "paid", amount_total: B500.setupUsd * 100, customer: "cus_c1", subscription: "sub_c1_1", customer_email: ED_A,
    metadata: { closeLinkId: link.id, plan: "b500_monthly", orgName: "Lantern Arts Fund", contactEmail: ED_A, setupFeeUsd: String(B500.setupUsd) } };
  r = await fireBilling("evt_c1_done", "checkout.session.completed", done);
  ok("the billing webhook takes the completed Checkout", r.status === 200, r.body);
  const wonPatch = () => hs.patches.filter(p => p.id === "c1test_1" && p.properties.dealstage === "closedwon");
  ok("the deal moves to Closed won", await until(() => wonPatch().length === 1), hs.patches);
  const made = (await q(`SELECT org_id, hubspot_outcome FROM close_links WHERE id=$1`, [link.id]))[0] || {};
  ok("…with steward_org_id the org Steward made and the amount Stripe collected at signing",
     made.org_id && wonPatch()[0].properties.steward_org_id === made.org_id && Number(wonPatch()[0].properties.steward_amount_paid) === B500.setupUsd, [made, wonPatch()]);
  // The note is sent after the move, so it is waited for as the move is, not read the moment the move lands.
  ok("…and a note saying so", await until(() => hs.notes.some(n => n.dealId === "c1test_1" && /^Closed won/.test(n.body))) && hs.notes.filter(n => n.dealId === "c1test_1" && /^Closed won/.test(n.body)).length === 1, hs.notes.filter(n => n.dealId === "c1test_1"));
  r = await fireBilling("evt_c1_done", "checkout.session.completed", done);
  ok("a redelivered webhook is a duplicate", r.status === 200 && r.body.duplicate === true, r.body);
  await fireBilling("evt_c1_done_again", "checkout.session.completed", done);   // the same Checkout, under a new event id
  await sync();
  await new Promise(res => setTimeout(res, 500));
  ok("…and neither it nor the next sync moves the deal or notes it again",
     wonPatch().length === 1 && hs.notes.filter(n => n.dealId === "c1test_1" && /^Closed won/.test(n.body)).length === 1, { patches: wonPatch(), notes: hs.notes.filter(n => n.dealId === "c1test_1") });
  ok("…and one organization was made", (await q(`SELECT 1 FROM orgs WHERE close_link_id=$1`, [link.id])).length === 1);

  console.log("\n— §4 · an expired link leaves the deal where it is, with a note —");
  deal("c1test_5", "c1sendcl", { dealname: "Quiet Harbor", steward_plan: "b500", steward_billing: "yearly", steward_contact_email: ED_E, steward_org_name: "Quiet Harbor Fund" });
  await sync();
  const [l5] = await q(`SELECT * FROM close_links WHERE hubspot_deal_id='c1test_5'`);
  ok("a yearly deal is minted at the yearly list price", l5 && l5.plan === "b500_yearly"
     && sessions.some(s => s.form.get("metadata[closeLinkId]") === l5.id && s.form.get("line_items[0][price]") === "price_test_b500y"), l5);
  // BILL-1: the link is Steward's page now and outlives its 24-hour Checkout, so a Checkout expiring early changes nothing.
  await fireBilling("evt_c1_early", "checkout.session.expired", { id: l5 ? l5.stripe_session_id : "x", object: "checkout.session", status: "expired", metadata: { closeLinkId: l5 && l5.id } });
  ok("a Checkout that closes while the link still works doesn't expire the link", l5 && (await q(`SELECT expired_at FROM close_links WHERE id=$1`, [l5.id]))[0].expired_at === null);
  if (l5) await q(`UPDATE close_links SET expires_at = NOW() - INTERVAL '1 minute' WHERE id=$1`, [l5.id]);
  r = await fireBilling("evt_c1_expired", "checkout.session.expired", { id: l5 ? l5.stripe_session_id : "x", object: "checkout.session", status: "expired", metadata: { closeLinkId: l5 && l5.id } });
  ok("the billing webhook takes the expiry", r.status === 200, r.body);
  ok("the deal gets a note that the link expired", await until(() => hs.notes.some(n => n.dealId === "c1test_5" && /expired unpaid/.test(n.body))), hs.notes.filter(n => n.dealId === "c1test_5"));
  ok("…and stays in its stage", hs.deals.get("c1test_5").properties.dealstage === "c1sendcl" && !hs.patches.some(p => p.id === "c1test_5" && p.properties.dealstage), hs.patches.filter(p => p.id === "c1test_5"));

  console.log("\n— §5 · /ops lists every close in one place —");
  r = await api("GET", "/admin/close-links", supr);
  const listed = ((r.body && r.body.links) || []).filter(x => x.hubspot && String(x.hubspot.dealId).startsWith("c1test_"));
  const won = listed.find(x => x.id === link.id), exp = listed.find(x => l5 && x.id === l5.id);
  ok("the HubSpot-minted links list beside the others, with the deal, the owner and the status",
     won && won.hubspot.dealName === "Lantern Arts Fund" && won.hubspot.ownerName === "Robin Fieldwell" && won.status === "completed" && won.hubspot.outcome === "won"
       && exp && exp.status === "expired", listed);
  ok("…and the HubSpot sync's state rides the same answer", r.body.hubspot && r.body.hubspot.configured === true && r.body.hubspot.stageLabel === "Send close link", r.body.hubspot);

  await reset();
  fake.close(); bill.close();
  await closeDb();
  summary("close1-hubspot");
})().catch(async e => { console.error(e); await closeDb().catch(() => {}); process.exit(1); });
