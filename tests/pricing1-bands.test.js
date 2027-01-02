// PRICING-1 — RECORD-BANDED PRICING, THE SETUP FEE, AND A PRICE THAT NEVER
// MOVES ON ITS OWN.
//
// Replaces gtm1b-band-notice (the GTM-1b band rules it guarded are the ones
// this build changed). It guards money: what an org is charged at signup, when
// its monthly starts, and that growing past a band never changes a price
// without the owner's yes.
//
// PRICING-2 re-read it: the prices, the count and the band move are PRICING-2's (shared/pricing.js,
// shared/numbers/records.js; the edges and the 24-month window are tests/pricing2.test.js). What
// stays here is the close link's money and what may move a price.
//
// WHAT WOULD MAKE THIS FAIL (each planted and watched go red before the green
// was trusted):
//   · a prospect, volunteer or contact with no gift counted       → §1
//   · a close link selling a band at a price shared/pricing.js does not hold → §2
//   · the setup fee missing from Checkout, or on it twice          → §3
//   · the first invoice (it carries the setup fee) ending the trial → §3
//   · the daily job moving a price, or a move with no yes or on a signed order (FIX-293) → §4
//   · an org over its plan's size refused a new person, or a note that outlives a start (FIX-293) → §4
//   · a custom-price org measured or moved                         → §5
//
//   §1  the count is people with at least one gift
//   §2  every band edge picks the right price and setup fee
//   §3  the close link charges the setup fee once and the monthly starts on the first charge date
//       (ONBOARD-4: public signup is closed, so §2 and §3 go through Jonathan's close link, the
//       one way in, which builds the same Checkout from the same plans)
//   §4  FIX-293: records outside the band are counted; no price moves, up or down, without the owner's yes; a signed order's never
//   §5  a custom-price org is never moved
//
// Run on the scratch stack: BASE, DATABASE_URL, and the shard server env in
// tests/shard.sh (the twelve STRIPE_PRICE_R* test ids, the billing mock seam).

const http = require("http");
const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");
const bcrypt = require("bcryptjs");
const stripe = require("stripe")("sk_test_dummy");
const { BASE, ok, summary, login, api, q, closeDb, BILLING_MOCK_PORT } = require("./helpers");
const PRICING = require("../server/billing/pricing");
const { computeTrialEnd } = require("../server/billing/trialEnd");
const { testNow, dayOffset } = require("./clock");

const SECRET = process.env.STRIPE_BILLING_WEBHOOK_SECRET || process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest";
const ORG = "org_p1bands", CUSTOM = "org_p1custom";
const SUPER = "p1-super@t.local";
const ADMIN = "p1-admin@t.local", CUST_ADMIN = "p1-custom@t.local", PW = "loadtest1234";
const SIGNUP = n => `p1-signup-${n}@pricing1.test`;
const DAY = 86400000;
// PRICING-2: a record is a gift in the last 24 months, so the fixtures give a month ago.
const RECENT = dayOffset(-30);

// ── the platform-billing Stripe mock ───────────────────────────────────────
// Every test price id answers with its own amount from pricing.json; it
// records Checkout sessions and subscription updates (a price move).
const sessions = [], updates = [];
let SUB = null;
let missingPrice = null;   // PRICING-3: a price id Stripe has never heard of
function priceFor(id) {
  if (id === missingPrice) return null;
  const m = String(id).match(/^price_test_([br]\d+)([mys])$/);
  if (!m) return null;
  const t = PRICING.tierById(m[1]);
  const usd = m[2] === "m" ? t.monthlyUsd : m[2] === "y" ? t.yearlyUsd : t.setupUsd;
  return { id, object: "price", unit_amount: usd * 100, currency: "usd",
    recurring: m[2] === "s" ? null : { interval: m[2] === "y" ? "year" : "month", interval_count: 1 } };
}
function startMock() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      let b = ""; req.on("data", c => b += c);
      req.on("end", () => {
        res.setHeader("Content-Type", "application/json");
        if (req.method === "POST" && req.url.startsWith("/v1/checkout/sessions")) {
          const form = new URLSearchParams(b);
          const id = "cs_test_p1_" + (sessions.length + 1);
          sessions.push({ id, form });
          return res.end(JSON.stringify({ id, object: "checkout.session", url: "https://checkout.stripe.test/" + id }));
        }
        const cs = req.url.match(/^\/v1\/checkout\/sessions\/([^/?]+)/);
        if (req.method === "GET" && cs) return res.end(JSON.stringify({ id: cs[1], object: "checkout.session", status: "complete", subscription: SUB && SUB.id, customer: "cus_p1" }));
        const sub = req.url.match(/^\/v1\/subscriptions\/([^/?]+)/);
        if (sub && req.method === "POST") { updates.push({ id: sub[1], form: new URLSearchParams(b) }); return res.end(JSON.stringify({ ...SUB, id: sub[1] })); }
        if (sub && req.method === "GET") return res.end(JSON.stringify({ ...SUB, id: sub[1] }));
        const pr = req.url.match(/^\/v1\/prices\/([^/?]+)/);
        if (req.method === "GET" && pr) {
          const p = priceFor(pr[1]);
          if (!p) { res.statusCode = 404; return res.end(JSON.stringify({ error: { code: "resource_missing", message: "No such price", param: "price" } })); }
          return res.end(JSON.stringify(p));
        }
        if (req.method === "GET" && /^\/v1\/(payment_methods|customers)/.test(req.url))
          return res.end(JSON.stringify({ id: "pm_p1", object: "payment_method", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2030 } }));
        if (req.method === "POST" && /^\/v1\/customers/.test(req.url)) return res.end(JSON.stringify({ id: "cus_p1", object: "customer" }));
        res.statusCode = 404; res.end(JSON.stringify({ error: { message: "mock: " + req.method + " " + req.url } }));
      });
    });
    srv.listen(BILLING_MOCK_PORT, () => resolve(srv));
  });
}
async function fireBilling(id, type, object) {
  const payload = JSON.stringify({ id, type, data: { object } });
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
  const r = await fetch(BASE + "/billing/webhook", { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": header }, body: payload });
  return r.status;
}

// processRecordBands as routes/jobs.js registers it, run twice, in a server of its own on this database and this Stripe
// stand-in. It is a web process, so no queued job runs here. perBoot is what makes a start run it (jobQueue.js startLocal).
async function dailyJob() {
  const code = `(async () => { const Q = require("./server/jobs/jobQueue"), define = Q.define; let job; Q.define = (n, o) => { if (n === "processRecordBands") job = o; return define(n, o); };
    require("./server"); await require("./server/boot/share").ctx.DB_READY; const out = []; for (let i = 0; i < 2; i++) out.push(await job.run()); out.push(job.perBoot === true);
    process.stdout.write("\\nJOB:" + JSON.stringify(out) + "\\n", () => process.exit(0)); })().catch(e => { console.error(e); process.exit(1); })`;
  const env = { ...process.env, PORT: process.env.MATRIX_PORT || "5698", DISABLE_BACKGROUND_TICKS: "0", STEWARD_PROCESS: "web", TEST_MODE: "1", JWT_SECRET: "local-test-secret",
    RESEND_API_KEY: "re_dummy_local", RESEND_BASE_URL: "http://localhost:1", STRIPE_SECRET_KEY: "sk_test_dummy", STRIPE_BILLING_SECRET_KEY: "sk_test_dummy", STRIPE_BILLING_API_BASE: `http://localhost:${BILLING_MOCK_PORT}` };
  for (const b of PRICING.TIERS) for (const [k, v] of [[b.envMonthly, "m"], [b.envYearly, "y"], [b.envSetup, "s"]]) env[k] = `price_test_${b.id}${v}`;
  const { stdout } = await promisify(execFile)(process.execPath, ["-e", code], { cwd: path.join(__dirname, ".."), env, timeout: 120000, maxBuffer: 1 << 26 });
  return JSON.parse(stdout.split("\nJOB:")[1].split("\n")[0]);
}

async function wipeOrg(o) {
  for (const t of ["interactions", "gifts", "donors", "invites", "users", "org_record_months", "platform_payments", "start_links", "org_price_terms"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [o]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id=$1`, [o]).catch(() => {});
}
async function reset() {
  for (const o of [ORG, CUSTOM]) await wipeOrg(o);
  const made = await q(`SELECT org_id FROM close_links WHERE contact_email LIKE '%@pricing1.test'`).catch(() => []);
  for (const r of made) if (r.org_id) {
    for (const t of ["accounts", "fin_funds", "workflows"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [r.org_id]).catch(() => {});
    await wipeOrg(r.org_id);
  }
  await q(`DELETE FROM terms_acceptances WHERE email LIKE '%@pricing1.test'`).catch(() => {});
  await q(`DELETE FROM close_links WHERE contact_email LIKE '%@pricing1.test'`).catch(() => {});
  await q(`DELETE FROM billing_webhook_events WHERE event_id LIKE 'evt_p1_%'`).catch(() => {});
}

async function addPerson(org, id, { gifts = 0, deleted = false, types = null } = {}) {
  await q(`INSERT INTO donors (id,org_id,name,total_giving,deleted_at${types ? ",person_types" : ""}) VALUES ($1,$2,$3,0,$4${types ? ",$5" : ""})`,
    [id, org, "Person " + id, deleted ? new Date(testNow()).toISOString() : null, ...(types ? [JSON.stringify(types)] : [])]);
  for (let i = 0; i < gifts; i++) {
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,created_by,created_by_name) VALUES ($1,$2,$3,25,$4,'system:test','test')`,
      [`g_${id}_${i}`, org, id, RECENT]);
  }
}
// N people with one gift each, in one statement.
async function addGivers(org, prefix, n) {
  await q(`INSERT INTO donors (id,org_id,name,total_giving) SELECT $2 || g, $1, 'Giver ' || g, 25 FROM generate_series(1,$3::int) g`, [org, prefix, n]);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,created_by,created_by_name)
           SELECT 'g_' || $2 || g, $1, $2 || g, 25, $4, 'system:test', 'test' FROM generate_series(1,$3::int) g`, [org, prefix, n, RECENT]);
}
const orgRow = async id => (await q(`SELECT plan, subscription_status, trial_ends_at, tier_notice_band, tier_notice_effective_at,
    tier_notice_agreed_at, setup_fee_cents, setup_fee_paid_at, custom_price_cents FROM orgs WHERE id=$1`, [id]))[0];

(async () => {
  await reset();
  const mock = await startMock();
  const hash = bcrypt.hashSync(PW, 10);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,stripe_subscription_id,current_period_end)
           VALUES ($1,'Bands Test','p1-bands',1,'active','b500_monthly','sub_p1_bands',$2)`, [ORG, new Date(testNow() + 20 * DAY).toISOString()]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_p1_admin',$1,$2,$3,'Admin','admin')`, [ORG, ADMIN, hash]);
  const admin = await login(ADMIN);
  await q(`DELETE FROM users WHERE id='u_p1_super'`);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role,is_super_admin) VALUES ('u_p1_super',$1,$2,$3,'Super','admin',true)`, [ORG, SUPER, hash]);
  const sup = await login(SUPER);
  const close = (email, orgName, plan) => api("POST", "/admin/close-links", sup, { orgName, contactEmail: email, plan });

  console.log("— §1 · the count is people with at least one gift —");
  await addPerson(ORG, "d_gave", { gifts: 1 });
  await addPerson(ORG, "d_gave_many", { gifts: 4 });
  await addPerson(ORG, "d_prospect", { types: ["prospect"] });
  await addPerson(ORG, "d_volunteer", { types: ["volunteer"] });
  await addPerson(ORG, "d_contact", {});
  await addPerson(ORG, "d_deleted", { gifts: 1, deleted: true });
  let r = await api("GET", "/billing/donor-band?recount=1&at=2026-07-15T12:00:00Z", admin);
  ok("a giver counts once however many gifts; a prospect, a volunteer, a contact and a deleted giver never count",
    r.status === 200 && r.body.count === 2, `count=${r.body.count}`);
  ok("…and the sentence that defines it travels with it", r.body.sentence === PRICING.RECORD_SENTENCE, r.body.sentence);
  const st = await api("GET", "/billing/status", admin);
  ok("Billing shows the same count and how it is counted", st.body.records === 2 && st.body.recordSentence === PRICING.RECORD_SENTENCE
    && st.body.band && st.body.band.label === "Up to 500 records" && st.body.priceUsd === PRICING.tierById("b500").monthlyUsd, st.body);

  console.log("\n— §2 · every band edge picks the right price and setup fee —");
  // PRICING-2: the figures are shared/pricing.js's; the edges themselves are tests/pricing2.test.js.
  const EDGES = [500, 501, 1000, 1001, 2500, 2501, 10000].map(n => { const t = PRICING.tierForRecordCount(n); return [n, t.id, t.monthlyUsd, t.setupUsd]; });
  for (const [n, band, monthly, setup] of EDGES) {
    const before = sessions.length;
    const su = await close(SIGNUP(n), "Edge " + n, `${band}_monthly`);
    const s = sessions[before];
    ok(`${n.toLocaleString("en-US")} records: ${band}, $${monthly}/month, $${setup} setup, and the close link sells exactly that`,
      su.status === 201 && su.body.monthlyUsd === monthly
      && s && s.form.get("line_items[0][price]") === `price_test_${band}m` && s.form.get("line_items[1][price]") === `price_test_${band}s`,
      { status: su.status, body: su.body, items: s && [s.form.get("line_items[0][price]"), s.form.get("line_items[1][price]")] });
  }
  // PRICING-3: a price set on the server but not made in Stripe yet is a plain answer and no
  // Checkout, never a 500. Planted: closeMint's price check returning nothing again.
  missingPrice = "price_test_b1000m";
  const made = sessions.length, gone = await close(SIGNUP("gone"), "Edge gone", "b1000_monthly");
  missingPrice = null;
  ok("a price Stripe doesn't have: refused in words, and no Checkout is made", gone.status >= 400 && gone.status < 500
    && !!gone.body.message && sessions.length === made, { status: gone.status, body: gone.body });
  ok("10,001 records: a quote, no band and no price", PRICING.tierForRecordCount(10001) === null);
  const yb = sessions.length;
  const yr = await close(SIGNUP("y"), "Edge yearly", "b2500_yearly");
  ok("annual is ten times monthly with the same setup fee", yr.status === 201 && PRICING.tierById("b2500").yearlyUsd === PRICING.tierById("b2500").monthlyUsd * 10
    && sessions[yb] && sessions[yb].form.get("line_items[0][price]") === "price_test_b2500y" && sessions[yb].form.get("line_items[1][price]") === "price_test_b2500s", yr.body);

  console.log("\n— §3 · the close link charges the setup fee once and the monthly starts on the first charge date —");
  const signedAt = testNow();
  const before = sessions.length;
  const su = await close(SIGNUP("lantern"), "Lantern House", "b500_monthly");
  const sess = sessions[before];
  const items = [...sess.form.keys()].filter(k => /^line_items\[\d+\]\[price\]$/.test(k)).map(k => sess.form.get(k));
  ok("Checkout carries the monthly price and the setup fee, the setup fee exactly once",
    su.status === 201 && items.length === 2 && items.filter(p => p === "price_test_b500s").length === 1 && items.includes("price_test_b500m"), items);
  ok("the monthly waits thirty days: the subscription starts in a 30-day trial", sess.form.get("subscription_data[trial_period_days]") === "30",
    sess.form.get("subscription_data[trial_period_days]"));
  const firstCharge = computeTrialEnd(signedAt);
  const dateWords = firstCharge.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/New_York" });
  ok("the sentence above the button says today's setup fee and the first charge date",
    /setup fee of \$75/.test(sess.form.get("custom_text[submit][message]")) && sess.form.get("custom_text[submit][message]").includes(dateWords),
    sess.form.get("custom_text[submit][message]"));

  const trialEnd = Math.floor(firstCharge.getTime() / 1000);
  SUB = { id: "sub_p1_lantern", object: "subscription", status: "trialing", trial_start: Math.floor(signedAt / 1000), trial_end: trialEnd,
    current_period_end: trialEnd, customer: "cus_p1", items: { data: [{ id: "si_p1", price: { id: "price_test_b500m", recurring: { interval: "month" }, unit_amount: 19900 } }] },
    metadata: { closeLinkId: sess.form.get("metadata[closeLinkId]"), plan: "b500_monthly" } };
  const completed = { id: sess.id, object: "checkout.session", status: "complete", payment_status: "paid", amount_total: 7500,
    customer: "cus_p1", subscription: SUB.id, customer_details: { email: SIGNUP("lantern"), name: "Lena Lantern" },
    metadata: { closeLinkId: sess.form.get("metadata[closeLinkId]"), plan: "b500_monthly", setupFeeUsd: "75",
      orgName: "Lantern House", contactEmail: SIGNUP("lantern") } };
  ok("Checkout completes", (await fireBilling("evt_p1_done", "checkout.session.completed", completed)) === 200);
  const link = (await q(`SELECT org_id FROM close_links WHERE stripe_session_id=$1`, [sess.id]))[0];
  const born = link && link.org_id && await orgRow(link.org_id);
  ok("the org is born on its band, in its thirty days, with the setup fee recorded once",
    born && born.plan === "b500_monthly" && born.subscription_status === "trialing" && born.setup_fee_cents === 7500 && !!born.setup_fee_paid_at, born);
  ok("…and its first charge date is the trial end Stripe holds",
    born && Math.abs(new Date(born.trial_ends_at).getTime() - trialEnd * 1000) < 2000, born && born.trial_ends_at);
  // The first invoice carries the setup fee. It is not the first monthly charge.
  await fireBilling("evt_p1_inv1", "invoice.payment_succeeded", { id: "in_p1_setup", object: "invoice", customer: "cus_p1", subscription: SUB.id,
    billing_reason: "subscription_create", amount_paid: 7500, status_transitions: { paid_at: Math.floor(signedAt / 1000) },
    lines: { data: [{ amount: 7500, price: { id: "price_test_b500s" }, period: { start: Math.floor(signedAt / 1000), end: Math.floor(signedAt / 1000) } },
                    { amount: 0, price: { id: "price_test_b500m", recurring: { interval: "month" } }, period: { start: Math.floor(signedAt / 1000), end: trialEnd } }] },
    metadata: { orgId: link.org_id } });
  // Read BEFORE anything else touches the org: a later completion re-reads
  // the subscription and would put a wrongly flipped status back.
  const afterInv = await orgRow(link.org_id);
  ok("paying the setup fee does not start the monthly: still trialing, the same first charge date",
    afterInv.subscription_status === "trialing" && Math.abs(new Date(afterInv.trial_ends_at).getTime() - trialEnd * 1000) < 2000, afterInv);
  // A redelivered completion (a new event id, the same session) must not record it again.
  const paidAt = born && born.setup_fee_paid_at;
  await fireBilling("evt_p1_done_again", "checkout.session.completed", completed);
  const after = await orgRow(link.org_id);
  const orgs = await q(`SELECT COUNT(*)::int AS n FROM close_links WHERE stripe_session_id=$1 AND org_id IS NOT NULL`, [sess.id]);
  ok("a second completion is still one org and one setup fee, paid at the same moment",
    orgs[0].n === 1 && after.setup_fee_cents === 7500 && new Date(after.setup_fee_paid_at).getTime() === new Date(paidAt).getTime(), after);

  console.log("\n— §4 · FIX-293: records outside the band are counted, and no price moves, up or down, without the owner's yes —");
  await addGivers(ORG, "dp_", 499);    // 2 + 499 = 501, one over the first band
  const upd0 = updates.length, planWas = (await orgRow(ORG)).plan;
  const renewAt = new Date((await q(`SELECT current_period_end FROM orgs WHERE id=$1`, [ORG]))[0].current_period_end).getTime();
  const lastDay = { at: new Date(renewAt - 12 * 60 * 60 * 1000).toISOString() };
  SUB = { id: "sub_p1_bands", status: "active", items: { data: [{ id: "si_bands", price: { id: "price_test_b500m", recurring: { interval: "month" } } }] } };
  r = await api("GET", "/billing/donor-band?recount=1", admin);
  const month = await q(`SELECT record_count, over FROM org_record_months WHERE org_id=$1`, [ORG]);
  let row = await orgRow(ORG);
  ok("501 records: the month is counted as over the band", r.body.count === 501 && month.some(m => m.record_count === 501 && m.over === true), { body: r.body, month });
  ok("…and no notice says the price will change on its own", !row.tier_notice_band && !(await api("GET", "/billing/status", admin)).body.notice, row);
  r = await api("POST", "/billing/band/apply-now", admin, lastDay);
  ok("the day before the renewal, nothing moves", r.body.moved.length === 0 && (await orgRow(ORG)).plan === planWas && updates.length === upd0, r.body);
  const to = PRICING.tierForRecordCount(501).id;
  await q(`UPDATE orgs SET tier_notice_band=$2, tier_notice_at=NOW(), tier_notice_effective_at=$3 WHERE id=$1`, [ORG, to, new Date(renewAt).toISOString()]);
  r = await api("POST", "/billing/band/apply-now", admin, lastDay);
  ok("a notice left from the old rule, with no yes, moves nothing", r.body.moved.length === 0 && (await orgRow(ORG)).plan === planWas && updates.length === upd0, r.body);
  // The job a start runs, in a server of its own: the old rule's notice is due, and one org has a yes on file too.
  const job = async () => { const before = updates.length, out = await dailyJob(); return { out, sent: updates.length - before, row: await orgRow(ORG) }; };
  const [{ now: jobAt }] = await q(`SELECT clock_timestamp() AS now`), j1 = await job();
  ok("the daily job, twice, with that notice due: nothing is sent to Stripe, and the notice is taken down once", j1.sent === 0 && j1.row.plan === planWas
    && !j1.row.tier_notice_band && j1.out[0].orgs.includes(ORG) && !j1.out[1].orgs.includes(ORG), j1);
  const [trail] = await q(`SELECT COUNT(*)::int AS n, MIN(summary) AS words FROM fin_audit_log WHERE org_id=$1 AND entity_id='processRecordBands' AND created_at >= $2`, [ORG, jobAt]);   // audit rows outlive a reset
  ok("…and each start of the server runs it, so an old notice doesn't wait for the daily time kept from the build before", j1.out[2] === true, j1.out);
  ok("…with one line in the audit log that says the price has not changed", trail.n === 1 && /Your price has not changed/.test(trail.words), trail);
  await q(`UPDATE orgs SET tier_notice_band=$2, tier_notice_at=NOW(), tier_notice_effective_at=NOW(), tier_notice_agreed_at=NOW() WHERE id=$1`, [ORG, to]);
  await q(`UPDATE orgs SET org_kind='fixture' WHERE id=$1`, [ORG]);   // staging's walk organization is one
  const j2 = await job();
  ok("…nor with a yes on file: the job changes no price, and a test organization's notice comes down too", j2.sent === 0 && j2.row.plan === planWas && !j2.row.tier_notice_band && !j2.row.tier_notice_agreed_at, j2);
  await q(`UPDATE orgs SET org_kind=NULL WHERE id=$1`, [ORG]);
  // Over the plan's size (505 people on file, first charge paid), and the plan no longer moves up by itself: every door still opens.
  const doors = async n => [await api("POST", "/donors", admin, { name: `Door Person ${n}` }), await api("POST", "/donors/import", admin, { donors: [{ name: `Door Import ${n}` }] }),
    await api("POST", "/donors/import-combined", admin, { donors: [{ name: `Door Sheet ${n}` }], gifts: [] })].map(x => [x.status, x.body && x.body.error]);
  const d1 = await doors("one");
  ok("an organization over its plan's size, its first charge paid, still adds and imports people", d1.every(([s]) => s < 300), d1);
  await q(`UPDATE orgs SET plan='seed' WHERE id=$1`, [ORG]);
  const many = await api("POST", "/donors/import", admin, { donors: Array.from({ length: 600 }, (_, i) => ({ name: `Too Many ${i}` })) });
  ok("…while the old Seed plan keeps its limit of 1,000", many.status === 403 && many.body.error === "record_limit" && many.body.limit === 1000, many.body);
  // Seats keep their own number: the free portal plan has three (its two here and one more), and a fourth is refused.
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_p1_third',$1,'p1-third@t.local',$2,'Third','staff')`, [ORG, hash]);
  await q(`UPDATE orgs SET plan='portal' WHERE id=$1`, [ORG]);
  const seat = await api("POST", "/auth/invite", admin, { email: "p1-fourth@t.local", role: "staff" });
  ok("…and the portal plan's three seats still hold", seat.status === 403 && seat.body.error === "seat_limit" && seat.body.limit === 3, seat);
  await q(`UPDATE orgs SET plan=$2 WHERE id=$1`, [ORG, planWas]);
  await q(`UPDATE orgs SET tier_notice_band=$2, tier_notice_at=NOW(), tier_notice_effective_at=$3 WHERE id=$1`, [ORG, to, new Date(renewAt).toISOString()]);
  // The planted yes shows the rule is the yes and the order, not a mover that never runs.
  await q(`INSERT INTO start_links (id, org_id, token_hash, contact_name, contact_email, price_cents, price_basis, charge_mode, status, order_json, signed_at, expires_at, created_by, created_by_name)
           VALUES ('sl_p1_order',$1,'p1-order-hash','Ada Vale','ada@p1-bands.example',14900,'custom','delayed','completed','{"interval":"month"}',NOW(),NOW(),'system:test','test')`, [ORG]);
  await q(`UPDATE orgs SET tier_notice_agreed_at=NOW() WHERE id=$1`, [ORG]);
  r = await api("GET", "/billing/donor-band?recount=1", admin);
  const mv = await api("POST", "/billing/band/apply-now", admin, lastDay);
  ok("a signed order is never measured, and never moved, even with a yes on file", r.body.checked === false && r.body.reason === "order"
    && mv.body.moved.length === 0 && (await orgRow(ORG)).plan === planWas && updates.length === upd0, { counted: r.body, moved: mv.body });
  const d2 = await doors("two");
  ok("…and it still adds and imports people over the size it was sold", d2.every(([s]) => s < 300), d2);
  // A negotiated rate beside the order, set on /ops: the same doors, and an old notice still comes down.
  const rate = await api("POST", `/ops/pricing/${ORG}/terms`, sup, { kind: "rate", monthlyUsd: 149, reason: "The price on their order" });
  const d3 = await doors("three"), file = await api("POST", "/donors/import", admin, { donors: Array.from({ length: 120 }, (_, i) => ({ name: `Rate List ${i}` })) }), j3 = await job();
  ok("…with a negotiated rate too: people and a list of 120 come in, and the old notice comes down", rate.status === 201 && d3.every(([s]) => s < 300) && file.status < 300 && j3.sent === 0 && !j3.row.tier_notice_band, { rate: rate.status, d3, file: file.status, row: j3.row });
  await q(`DELETE FROM org_price_terms WHERE org_id=$1`, [ORG]);
  await q(`UPDATE orgs SET tier_notice_band=$2, tier_notice_at=NOW(), tier_notice_effective_at=$3, tier_notice_agreed_at=NOW() WHERE id=$1`, [ORG, to, new Date(renewAt).toISOString()]);
  await q(`DELETE FROM start_links WHERE id='sl_p1_order'`);
  r = await api("POST", "/billing/band/apply-now", admin, lastDay);
  const up = updates[updates.length - 1];
  ok("the same organization with a yes and no order does move, unprorated", r.body.moved.length === 1 && updates.length === upd0 + 1 && up.form.get("proration_behavior") === "none", r.body);

  console.log("\n— §5 · a custom-price org is never moved —");
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,stripe_subscription_id,custom_price_cents,custom_price_ends_on)
           VALUES ($1,'Custom Deal','p1-custom',1,'active','b500_monthly','sub_p1_custom',14900,'2027-06-30')`, [CUSTOM]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_p1_cust',$1,$2,$3,'Admin','admin')`, [CUSTOM, CUST_ADMIN, hash]);
  const custAdmin = await login(CUST_ADMIN);
  await addGivers(CUSTOM, "dc_", 900);
  const upd1 = updates.length;
  const c1 = await api("GET", "/billing/donor-band?recount=1&at=2026-08-15T12:00:00Z", custAdmin);
  const c2 = await api("GET", "/billing/donor-band?recount=1&at=2026-09-15T12:00:00Z", custAdmin);
  await q(`UPDATE orgs SET tier_notice_band='b2500', tier_notice_effective_at='2026-01-01', tier_notice_agreed_at=NOW() WHERE id=$1`, [CUSTOM]);
  const c3 = await api("POST", "/billing/band/apply-now", custAdmin, { at: "2026-12-01T12:00:00Z" });
  const crow = await orgRow(CUSTOM);
  ok("900 records on a $149 custom price: never measured against a band",
    c1.body.checked === false && c1.body.reason === "terms" && c2.body.reason === "terms", { c1: c1.body, c2: c2.body });
  ok("…and never moved, even with a notice on file", c3.body.moved.length === 0 && crow.plan === "b500_monthly"
    && crow.custom_price_cents === 14900 && updates.length === upd1, { body: c3.body, row: crow });
  const cst = await api("GET", "/billing/status", custAdmin);
  ok("Billing shows the agreed price and its end date", cst.body.customPrice && cst.body.customPrice.usd === 149
    && String(cst.body.customPrice.endsOn).startsWith("2027-06-30"), cst.body.customPrice);

  await reset();
  mock.close();
  await closeDb();
  summary();
})().catch(async e => { console.error(e); try { await closeDb(); } catch {} process.exit(1); });
