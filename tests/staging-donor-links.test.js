// tests/staging-donor-links.test.js · FIX-274. THE COMMAND THAT MAKES TEST LINKS FOR MADE-UP DONORS REFUSES ANYTHING BUT STAGING.
// touches INV-12, INV-13, INV-14, INV-15 and INV-19; changes no sentence in docs/INVARIANTS.md
//
// Two servers of its own, each on a database of its own: one says staging, one says production. Both databases hold
// org_stagewalk and the same made-up donors, so nothing but the command's own refusals can stop it. Stripe and the email
// service are stand-ins. It can't prove how Stripe itself bills the late gift: docs/history/FIX-274.md.
//   §1 every refusal: it says which one, no link and no note is written in either database, and Stripe is asked nothing
//   §2 the app never loads the command or its helper
//   §3 on staging: who gets links and who is skipped, nothing printed, no mail, a system name on every row
//   §4 the links: once each, for seven days, the donor's own card button and the donor's own page; nothing on production
//   §5 a second run ends the first run's unused links; one note each; a person who lost their gift
//   §6 the late gift: written only from Stripe's message, once, an orphan canceled first, and said plainly when it doesn't come
//
// HOW IT GOES RED: take any refusal out of the command and its case in §1 does. docs/history/FIX-274.md has the list that was tried.
"use strict";
const http = require("http"), net = require("net"), path = require("path"), fs = require("fs"), crypto = require("crypto");
const { spawn, execFileSync } = require("child_process");
const { Client, Pool } = require("pg");
const bcrypt = require("bcryptjs");
const lib = require("stripe")("sk_test_dummy");
const { ok, summary, untilReady, closeDb } = require("./helpers");
const { testNow } = require("./clock");

const ROOT = path.join(__dirname, ".."), T = crypto.randomBytes(3).toString("hex");
const ADMIN = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
const urlOf = db => ADMIN.replace(/\/[^/?]+(\?|$)/, `/${db}$1`);
const STAGE = `steward_f274s_${T}`, PROD = `steward_f274p_${T}`;
const ssl = /localhost|127\.0\.0\.1/.test(ADMIN) ? false : { rejectUnauthorized: false };
const W = "org_stagewalk", SLUG = "org-stagewalk", ACCT = "acct_walk274", BY = "system:staging-donor-links", PW = "f274-walk-password-9Qz", SECRET = "whsec_f274";
const secs = () => Math.floor(testNow() / 1000);
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, () => { const { port } = s.address(); s.close(() => r(port)); }); });
const admin = async sql => { const c = new Client({ connectionString: ADMIN, ssl }); await c.connect(); try { await c.query(sql); } finally { await c.end(); } };

// ── the stand-in Stripe: its own customers and plans, and it tells Steward what happened to them ──
const asked = [], customers = new Map(), subs = new Map(), canceled = [], mail = [];
let tell = null, silent = false, n = 0;
async function told(type, object) {
  if (!tell || silent) return;
  const payload = JSON.stringify({ id: `evt_${T}_${++n}`, object: "event", account: ACCT, type, created: secs(), data: { object } });
  await fetch(tell + "/stripe/webhook", { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": lib.webhooks.generateTestHeaderString({ payload, secret: SECRET }) }, body: payload }).catch(() => {});
}
const invoice = (s, x) => ({ id: `in_${T}_${++n}`, object: "invoice", customer: s.customer, customer_email: customers.get(s.customer)?.email, created: secs(),
  parent: { subscription_details: { subscription: s.id, metadata: s.metadata } }, lines: { data: [{ pricing: null, price: { recurring: { interval: "month" } } }] }, ...x });
function stripeSays(method, p, b, acct) {
  const gone = [404, { error: { type: "invalid_request_error", code: "resource_missing", message: "No such object" } }];
  if (p === "/v1/account") return [200, { id: "acct_steward_itself", object: "account" }];
  if (p === "/v1/customers" && method === "POST") { const c = { id: `cus_${T}_${++n}`, object: "customer", livemode: false, email: b.get("email"), card: b.get("invoice_settings[default_payment_method]"), acct }; customers.set(c.id, c); return [200, c]; }
  if (p === "/v1/products") return [200, { id: "prod_1", object: "product" }];
  if (p === "/v1/subscriptions" && method === "GET") return [200, { object: "list", has_more: false, data: [...subs.values()].filter(s => s.status !== "canceled") }];
  if (p === "/v1/subscriptions") {
    const s = { id: `sub_${T}_${++n}`, object: "subscription", status: "trialing", customer: b.get("customer"), pause_collection: null, metadata: Object.fromEntries([...b].filter(([k]) => k.startsWith("metadata[")).map(([k, v]) => [k.slice(9, -1), v])),
      items: { data: [{ id: "si_1", price: { currency: "usd", unit_amount: Number(b.get("items[0][price_data][unit_amount]")), recurring: { interval: "month", interval_count: 1 } } }] }, acct };
    subs.set(s.id, s);
    told("invoice.payment_succeeded", invoice(s, { billing_reason: "subscription_create", amount_due: 0, amount_paid: 0 }));   // the trial's own $0 invoice
    return [200, s];
  }
  let m = /^\/v1\/subscriptions\/([^/]+)$/.exec(p);
  if (m) {
    const s = subs.get(m[1]); if (!s) return gone;
    if (method === "DELETE") { s.status = "canceled"; canceled.push(s.id); told("customer.subscription.deleted", s); }
    if (method === "POST" && b.get("trial_end") === "now") {
      const fails = /chargeCustomerFail/.test(customers.get(s.customer).card); s.status = fails ? "past_due" : "active";
      if (fails) setTimeout(() => told("invoice.payment_failed", invoice(s, { billing_reason: "subscription_cycle", amount_due: s.items.data[0].price.unit_amount })), 400);
    }
    return [200, s];
  }
  m = /^\/v1\/payment_methods\/([^/]+)\/attach$/.exec(p); if (m) return [200, { id: m[1] + "_attached", object: "payment_method" }];
  m = /^\/v1\/customers\/([^/]+)$/.exec(p);
  if (m) { const c = customers.get(m[1]) || { id: m[1], object: "customer" }; if (b.has("invoice_settings[default_payment_method]")) c.card = b.get("invoice_settings[default_payment_method]"); return [200, c]; }
  return [200, { id: "x_1", object: "list", url: "https://checkout.stripe.test/x", data: [] }];
}
const listen = fn => new Promise(r => { const s = http.createServer((rq, rs) => { let raw = ""; rq.on("data", c => { raw += c; }); rq.on("end", () => { const [st, o] = fn(rq, raw); rs.writeHead(st, { "Content-Type": "application/json" }); rs.end(JSON.stringify(o)); }); }).listen(0, () => r(s)); });

(async () => {
  console.log("staging-donor-links (FIX-274)");
  const stripe = await listen((rq, raw) => { const u = new URL(rq.url, "http://x"); asked.push(`${rq.method} ${u.pathname} ${rq.headers["stripe-account"] || "-"}`); return stripeSays(rq.method, u.pathname, new URLSearchParams(raw), rq.headers["stripe-account"]); });
  const sink = await listen((rq, raw) => { mail.push(raw); return [200, { id: "re_1" }]; });
  const MOCK = `http://localhost:${stripe.address().port}`, kids = [], pools = [];
  const { DISABLE_RATE_LIMIT: _a, TEST_MODE: _b, STEWARD_ENV: _c, FRONTEND_URL: _d, DATABASE_PUBLIC_URL: _e, BASE: _f, RAILWAY_PUBLIC_DOMAIN: _g, STRIPE_BILLING_SECRET_KEY: _h, ...clean } = process.env;
  const env = { ...clean, DB_SSL: ssl ? "" : "disable", DISABLE_BACKGROUND_TICKS: "1", SENTRY_DSN: "", JWT_SECRET: "local-test-secret", RESEND_API_KEY: "re_dummy_local", RESEND_BASE_URL: `http://localhost:${sink.address().port}`,
    STRIPE_SECRET_KEY: "sk_test_dummy", STRIPE_WEBHOOK_SECRET: SECRET, STRIPE_API_BASE: MOCK, STEWARD_CREDENTIAL_KEY: "local-scratch-credential-key-0123456789", CORS_ORIGIN: "http://localhost:4173", DONOR_ACCOUNTS_ENABLED: "1", STAGING_WALK_PASSWORD: PW };
  const boot = async (db, extra) => {
    await admin(`CREATE DATABASE ${db}`);
    const port = await freePort(), base = `http://localhost:${port}`; let log = "";
    const c = spawn(process.execPath, ["server.js"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], env: { ...env, DATABASE_URL: urlOf(db), PORT: String(port), ...extra } });
    for (const s of [c.stdout, c.stderr]) s.on("data", d => { log = (log + d).slice(-3000); });
    kids.push(c);
    await Promise.race([untilReady({ base }), new Promise((_, no) => c.once("exit", x => no(new Error(`a server stopped (${x}): ${log}`))))]);
    const pool = new Pool({ connectionString: urlOf(db), ssl, max: 3 }); pool.on("error", () => {}); pools.push(pool);
    return { base, db, q: (sql, p) => pool.query(sql, p).then(r => r.rows) };
  };

  try {
    const [stag, prod] = await Promise.all([boot(STAGE, { STEWARD_ENV: "staging" }), boot(PROD, {})]);
    const good = { ...env, STEWARD_ENV: "staging", BASE: stag.base, DATABASE_URL: urlOf(STAGE) };
    const run = (flags, x = {}) => new Promise(done => { const c = spawn(process.execPath, ["scripts/ops/staging-donor-links.js", ...flags], { cwd: ROOT, env: { ...good, ...x } });
      let out = ""; for (const s of [c.stdout, c.stderr]) s.on("data", d => { out += d; }); c.on("close", code => done({ code, out: out.trim() })); });
    const rows = async ({ q }) => JSON.stringify([await q("SELECT * FROM portal_magic_links ORDER BY id"), await q("SELECT * FROM supporter_links ORDER BY id"), await q("SELECT id, note, donor_id FROM interactions ORDER BY id"),
      await q("SELECT id, status FROM recurring_subscriptions ORDER BY id"), await q("SELECT id FROM donors ORDER BY id")]);
    async function refused(name, wall, flags, x) {
      const before = [await rows(stag), await rows(prod), asked.length], r = await run(flags, x), after = [await rows(stag), await rows(prod), asked.length];
      ok(`§1 ${name}`, r.code === 1 && /REFUSED/.test(r.out) && wall.test(r.out) && JSON.stringify(before) === JSON.stringify(after), { code: r.code, said: r.out.slice(-300), changed: before.map((b, i) => b !== after[i]) });
    }
    await refused("a database without the walk organization", /org_stagewalk isn't in this database/, ["--staging", "--late-plan"]);

    // ── the same walk organization in both databases ──
    const plan = async ({ q }, k, status, email = `${k}@walk.staging.invalid`, x = "") => {
      await q(`INSERT INTO donors (id,org_id,name,email,stage,status,created_by,created_by_name) VALUES ($1,$2,$3,$4,'steward','active','system:test','test')`, ["dw_" + k, W, "Practice " + k, email]);
      if (status) await q(`INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,stripe_customer_id,amount,interval,status) VALUES ($1,$2,$3,$4,$5,25,'month',$6)`, ["rw_" + k, W, "dw_" + k, "subw_" + k, "cusw_" + k, status]);
      if (x) await q(x);
    };
    for (const s of [stag, prod]) {
      await s.q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,emails_enabled,stripe_account_id,stripe_connected,org_kind) VALUES ($1,'Walk',$2,1,'active','team','America/New_York',NOW(),false,$3,true,'fixture')`, [W, SLUG, ACCT]);
      await s.q(`INSERT INTO portal_settings (org_id,enabled) VALUES ($1,true)`, [W]);
      await s.q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_ciwalk',$1,'ci-walker@walk.staging.invalid',$2,'CI Walk Account','admin')`, [W, bcrypt.hashSync(PW, 4)]);
      await plan(s, "running", "active"); await plan(s, "paused", "paused"); await plan(s, "canceled", "canceled"); await plan(s, "giver", null);
      await plan(s, "real", "active", "real.person@example.org"); await plan(s, "nearly", "active", "x@walk.staging.invalid.example.org");
      await plan(s, "trash", "active", undefined, "UPDATE donors SET deleted_at = NOW() WHERE id = 'dw_trash'");
      await plan(s, "account", "active", undefined, "INSERT INTO donor_accounts (id, email, email_verified_at) VALUES ('da_1', 'account@walk.staging.invalid', NOW())");
      await plan(s, "alias", "active", undefined, "INSERT INTO donor_account_aliases (id, account_id, email) VALUES ('dal_1', 'da_1', 'alias@walk.staging.invalid')");
    }
    for (const k of ["running", "paused", "canceled", "late"]) subs.set("subw_" + k, { id: "subw_" + k, object: "subscription", status: "active", customer: "cusw_" + k, metadata: {}, pause_collection: null, items: { data: [] } });

    // ═══ §1 ═══ Every case holds everything staging needs but the one thing it names.
    const onProd = { BASE: prod.base, DATABASE_URL: urlOf(PROD) }, both = ["--staging", "--late-plan"];
    await refused("a server that says production, holding the same organization and donors", /says it is "production", not staging/, both, onProd);
    await refused("production, with the production flag", /--i-know-this-is-prod is never taken here/, [...both, "--i-know-this-is-prod"], onProd);
    await refused("production, without --staging", /pass --staging/, ["--late-plan"], onProd);
    await refused("the production flag, even against staging", /--i-know-this-is-prod is never taken here/, [...both, "--i-know-this-is-prod"]);
    await refused("no --staging, even against staging", /pass --staging/, []);
    await refused("a flag it doesn't know", /"--aply" isn't a flag/, ["--staging", "--aply"]);
    await refused("staging's server with production's database", /not to the database/, both, { DATABASE_URL: urlOf(PROD) });
    await refused("the public address of production's database beside staging's own", /not to the database/, both, { DATABASE_PUBLIC_URL: urlOf(PROD) });
    // a local server that says staging, vouching for a database somewhere else: said by its host, and hidden two ways
    const away = [["", "db.example.invalid", ""], ["localhost in its password", "db.example.invalid", "localhost"], ["localhost in front and another host behind", "localhost", "", "?host=db.example.invalid"]];
    for (const [how, host, pw, tail = ""] of away) await refused(`a server on this machine with a database that isn't${how && ", " + how}`, /the server is on this machine and the database isn't/, both, { DATABASE_URL: `postgresql://u:${pw}@${host}:5432/x${tail}` });
    await refused("a server elsewhere with a database on this machine", /the database is on this machine and the server isn't/, both, { BASE: "https://staging.example.invalid" });
    await refused("a server elsewhere over plain http", /isn't https/, both, { BASE: "http://staging.example.invalid", DATABASE_URL: "postgresql://u@db.example.invalid:5432/x" });
    await refused("settings that don't say staging", /aren't staging's/, both, { STEWARD_ENV: "" });
    await refused("a live Stripe key", /holds a live Stripe key/, both, { STRIPE_SECRET_KEY: "sk_live_" + "x".repeat(12) });
    await refused("a live Stripe key for Steward's own billing", /STRIPE_BILLING_SECRET_KEY holds a live Stripe key/, both, { STRIPE_BILLING_SECRET_KEY: "rk_live_" + "x".repeat(12) });
    await refused("no Stripe key", /isn't a Stripe test key/, both, { STRIPE_SECRET_KEY: "" });
    await refused("links that would point at the customers' address", /would point at https:\/\/www\.stewardgives\.com/, both, { CORS_ORIGIN: "" });
    await refused("links that would point anywhere else", /would point at https:\/\/staging\.stewardapp\.dev\.example\.org/, both, { FRONTEND_URL: "https://staging.stewardapp.dev.example.org" });
    await stag.q("UPDATE orgs SET org_kind = NULL WHERE id = $1", [W]);
    await refused("a walk organization that isn't marked as a test one", /isn't marked as a test organization/, both);
    await stag.q("UPDATE orgs SET org_kind = 'fixture' WHERE id = $1", [W]);
    for (const [k, why] of [["real", /without a made-up address/], ["trash", /in the Trash/], ["account", /with a donor account/], ["alias", /with a donor account/], ["nobody", /nobody in org_stagewalk/]])
      await refused(`--person for one who is ${k}`, why, ["--staging", "--late-plan", "--person", "dw_" + k]);
    const { madeUp } = require("../scripts/ops/staging-donor-links");
    const not = ["a@invalid", "a@b.invalid.org", "a@notinvalid", "a@b.invalid,c@example.org", "a@example.org b@c.invalid", "a@example.org@b.invalid", "", null].filter(madeUp);
    ok("§1 only an address ending in .invalid is made up", not.length === 0 && madeUp("Ann.Lee@walk.staging.INVALID"), not);

    // ═══ §2 ═══
    const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "server.js", "db.js", "worker.js", "routes", "server", "shared", "middleware", "client"], { cwd: ROOT, maxBuffer: 64 << 20 }).toString().split("\0").filter(f => /\.(m?js|jsx|cjs|json|html)$/.test(f) && fs.existsSync(path.join(ROOT, f)));
    const loads = files.filter(f => /staging-donor-links|stagingLatePlan/.test(fs.readFileSync(path.join(ROOT, f), "utf8")));
    ok("§2 no file the app runs names the command or its helper", files.length > 500 && loads.length === 0, { read: files.length, loads });

    const { askOnce } = require("../scripts/ci/atlas-consistency"), code = crypto.randomBytes(32).toString("base64url");
    const heard = await Promise.all([["ask", { sentence: `$1,250 from 3 people. ${stag.base}/you/x/enter#t=${code} and ${code}` }], ["atlas", { request: { lines: [{ kind: "answer", line: `$1,250 from 3 people. HTTPS://x.example.invalid/#t=${code}` }] } }], ["help", { text: `$1,250 from 3 people. x/enter#t=${code}` }]].map(([door, body]) => askOnce(async () => ({ status: 200, body }), door, "?")));
    ok("§2 the Atlas check keeps an answer's figures and none of its links", heard.every(a => a.text.startsWith("$1,250 from 3 people.") && !a.text.includes(code)), heard.map(a => a.text.length));

    // ═══ §3 ═══
    const roomToSignIn = () => stag.q("DELETE FROM rate_limit_hits");   // the server is asked to try a sign-in on every run, and an address has 20
    await roomToSignIn(); await plan(stag, "late", "past_due");
    const noteOf = async k => (await stag.q("SELECT note, created_by, logged_by_name, donor_id FROM interactions WHERE id = $1", ["i_testlinks_dw_" + k]))[0];
    const linksIn = note => ({ portal: [...String(note).matchAll(/#token=(\S+)/g)].map(m => m[1]), page: [...String(note).matchAll(/#t=(\S+)/g)].map(m => m[1]) });
    const everyToken = async () => (await stag.q("SELECT note FROM interactions WHERE created_by = $1", [BY])).flatMap(r => Object.values(linksIn(r.note)).flat());
    const silentOut = async r => !/token=|#t=|\/verify|\/enter|postgres|sk_test/.test(r.out) && !(await everyToken()).some(t => r.out.includes(t));
    const settings = async () => JSON.stringify([await stag.q("SELECT * FROM orgs ORDER BY id"), await stag.q("SELECT * FROM portal_settings ORDER BY org_id")]);
    const set0 = await settings(), first = await run(["--staging"]);
    ok("§3 a run says how many people and links, and who was skipped", first.code === 0 && /3 made-up donors have 30 test links in all, good for 7 days/.test(first.out) && /5 skipped/.test(first.out) && /1 in the Trash/.test(first.out) && /2 without a made-up address/.test(first.out) && /2 with a donor account/.test(first.out), first);
    const got = (await stag.q("SELECT donor_id FROM interactions WHERE created_by = $1 ORDER BY donor_id", [BY])).map(r => r.donor_id);
    ok("§3 the running, late and paused donors have a note, and nobody else", got.join() === "dw_late,dw_paused,dw_running", got);
    const nl = await noteOf("late"), L = linksIn(nl.note);
    ok("§3 the note holds five links of each kind and says what it is", nl.note.startsWith("Test links for this made-up donor\n") && L.portal.length === 5 && L.page.length === 5 && new Set([...L.portal, ...L.page]).size === 10);
    ok("§3 it prints no link, no key and no database", await silentOut(first), "the output held one");
    const who = await stag.q(`SELECT DISTINCT created_by AS id, created_by_name AS name FROM supporter_links UNION SELECT requested_ip, NULL FROM portal_magic_links UNION SELECT created_by, logged_by_name FROM interactions WHERE id LIKE 'i_testlinks%'`);
    ok("§3 every row carries the command's own name", who.every(w => w.id === BY), who);
    const life = await stag.q(`SELECT DISTINCT ROUND(EXTRACT(EPOCH FROM expires_at - created_at) / 86400)::int AS days FROM (SELECT expires_at, created_at FROM portal_magic_links UNION ALL SELECT expires_at, created_at FROM supporter_links) x`);
    ok("§3 every link lasts seven days", life.length === 1 && life[0].days === 7, life);
    ok("§3 no link is kept as itself outside the note", !JSON.stringify([await stag.q("SELECT * FROM portal_magic_links"), await stag.q("SELECT * FROM supporter_links")]).match(new RegExp([...L.portal, ...L.page].join("|"))));
    ok("§3 no setting changed, and production's database has nothing", (await settings()) === set0 && !(await prod.q("SELECT 1 FROM portal_magic_links UNION ALL SELECT 1 FROM supporter_links")).length);

    // ═══ §4 ═══
    const post = (base, p, body, cookie, form) => fetch(base + p, { method: "POST", redirect: "manual", headers: { "Content-Type": form ? "application/x-www-form-urlencoded" : "application/json", ...(cookie ? { Cookie: cookie } : {}) }, body: form ? body : JSON.stringify(body) });
    const cookie = r => (r.headers.get("set-cookie") || "").split(";")[0];
    const signIn = (t, base = stag.base) => post(base, `/portal/${SLUG}/verify`, { token: t });
    const enter = (t, base = stag.base) => post(base, `/you/${SLUG}/enter`, "t=" + encodeURIComponent(t), null, true);
    const elsewhere = [await signIn(L.portal[0], prod.base), await enter(L.page[0], prod.base)];
    ok("§4 a link made for staging opens nothing on production", elsewhere.every(r => r.status === 400 && !cookie(r)), elsewhere.map(r => [r.status, !!cookie(r)]));
    for (const [k, words] of [["running", /You give \$25 a month/], ["late", /did not go through/], ["paused", /is paused\. Nothing is being charged/]]) {
      const t = linksIn((await noteOf(k)).note);
      const a = await signIn(t.portal[0]), again = await signIn(t.portal[0]), c = cookie(a);
      const me = await (await fetch(`${stag.base}/portal/${SLUG}/session`, { headers: { Cookie: c } })).json();
      ok(`§4 ${k}: a portal link signs in as that donor, once`, a.status === 200 && me.email === `${k}@walk.staging.invalid` && again.status === 400 && !cookie(again), [a.status, me, again.status]);
      const card = await post(stag.base, `/portal/${SLUG}/recurring/rw_${k}/update-card`, {}, c), u = new URL((await card.json()).url || "http://none");
      const open = await fetch(stag.base + u.pathname + u.search, { redirect: "manual" });
      ok(`§4 ${k}: the donor's own card button leads to Stripe`, card.status === 200 && open.status === 303 && /^https:\/\/checkout\.stripe\.test\//.test(open.headers.get("location") || ""), [card.status, open.status]);
      const y = await enter(t.page[0]), y2 = await enter(t.page[0]), page = (await (await fetch(`${stag.base}/you/${SLUG}`, { headers: { Cookie: cookie(y) } })).text()).replace(/&#39;|&#x27;/g, "'").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
      ok(`§4 ${k}: a Your page link opens their page once, and it says what is true of the gift`, y.status === 303 && y2.status === 400 && /Hello, Practice/.test(page) && words.test(page), [y.status, y2.status, page.slice(0, 500)]);
    }
    await stag.q("UPDATE portal_magic_links SET expires_at = NOW() - INTERVAL '1 second' WHERE token_hash = $1", [crypto.createHash("sha256").update(L.portal[4]).digest("hex")]);
    ok("§4 one whose seven days are over is refused", (await signIn(L.portal[4])).status === 400);

    // ═══ §5 ═══
    const old = linksIn((await noteOf("running")).note), gone = linksIn((await noteOf("paused")).note);
    await stag.q("UPDATE recurring_subscriptions SET status = 'canceled' WHERE id = 'rw_paused'");
    for (let i = 0; i < 12; i++) await plan(stag, "more" + i, "active");
    const second = await run(["--staging", "--person", "dw_giver"]), fresh = linksIn((await noteOf("late")).note);
    ok("§5 ten people at most, and the one asked for", second.code === 0 && /11 made-up donors have 110 test links/.test(second.out) && linksIn((await noteOf("giver")).note).portal.length === 5 && linksIn((await noteOf("late")).note).portal.length === 5 && await silentOut(second), second);
    ok("§5 the first run's unused links are over", (await signIn(old.portal[1])).status === 400 && (await enter(old.page[1])).status === 400);
    ok("§5 and so are those of a person who has no gift now, and their note says so", (await signIn(gone.portal[1])).status === 400 && (await enter(gone.page[1])).status === 400 && (await noteOf("paused")).note === "The test links that were here have ended.", await noteOf("paused"));
    ok("§5 the new ones work, and there is one note", (await signIn(fresh.portal[0])).status === 200 && (await enter(fresh.page[0])).status === 303 && (await stag.q("SELECT 1 FROM interactions WHERE donor_id = 'dw_late' AND created_by = $1", [BY])).length === 1);

    // ═══ §6 ═══
    tell = stag.base; await roomToSignIn();
    const LATE = require("../scripts/ops/stagingLatePlan"), lates = () => stag.q(`SELECT r.stripe_subscription_id AS sub, r.status, r.amount::float AS amount, r.interval, d.email FROM recurring_subscriptions r JOIN donors d ON d.id = r.donor_id WHERE r.org_id = $1 AND r.status IN ('past_due','recovering')`, [W]);
    const made = () => [...subs.values()].filter(s => s.metadata.made_by === LATE.MARK);
    const calls = asked.length, a1 = await run(["--staging", "--late-plan"]);
    ok("§6 with a late gift already there, none is made and Stripe is asked nothing", a1.code === 0 && /There is a late test gift already/.test(a1.out) && asked.length === calls, a1);
    await stag.q("UPDATE recurring_subscriptions SET status = 'recovered' WHERE id = 'rw_late'");
    const a2 = await run(["--staging", "--late-plan"]), l2 = await lates();
    ok("§6 with none, one is made on the made-up donor, and Steward wrote it from Stripe's message", a2.code === 0 && /A late \$10 monthly test gift is on Rosalind Thackeray/.test(a2.out) && l2.length === 1 && l2[0].email === LATE.DONOR.email && l2[0].amount === 10 && l2[0].interval === "month" && made().length === 1, { a2, l2 });
    ok("§6 that donor has links too, and none was printed", linksIn((await stag.q("SELECT i.note FROM interactions i JOIN donors d ON d.id = i.donor_id WHERE d.email = $1 AND i.created_by = $2", [LATE.DONOR.email, BY]))[0]?.note).portal.length === 5 && await silentOut(a2));
    const wrote = asked.slice(calls).filter(x => !x.startsWith("GET /v1/account "));
    ok("§6 every request but \"who am I\" was for the walk organization's own account", wrote.length > 5 && wrote.every(x => x.endsWith(" " + ACCT)), wrote);
    ok("§6 the trial's $0 invoice is no gift", !(await stag.q("SELECT 1 FROM gifts WHERE org_id = $1", [W])).length);
    const a3 = await run(["--staging", "--late-plan"]);
    ok("§6 a second run makes no second one", a3.code === 0 && made().length === 1 && (await stag.q("SELECT COUNT(*)::int AS n FROM donors WHERE email = $1", [LATE.DONOR.email]))[0].n === 1, a3);

    const orphan = l2[0].sub;
    await stag.q("DELETE FROM recurring_subscriptions WHERE stripe_subscription_id = $1", [orphan]);
    const a4 = await run(["--staging", "--late-plan"]), l4 = await lates();
    ok("§6 one Steward has no row of is canceled in Stripe first, and nothing brings it back", a4.code === 0 && /1 from before a rebuild was canceled/.test(a4.out) && canceled.join() === orphan && l4.length === 1 && l4[0].sub !== orphan && !(await stag.q("SELECT 1 FROM recurring_subscriptions WHERE stripe_subscription_id = $1", [orphan])).length, { a4, canceled, l4 });

    // in this process, so the wait can be short
    const args = { q: stag.q, base: stag.base, env: { ...good }, waitMs: 1500 }, org = async () => (await stag.q("SELECT * FROM orgs WHERE id = $1", [W]))[0];
    await stag.q("UPDATE recurring_subscriptions SET status = 'recovered' WHERE stripe_subscription_id = $1", [l4[0].sub]);
    silent = true;
    const a5 = await LATE.run({ ...args, org: await org() }); silent = false;
    ok("§6 when Stripe's message never comes it says so, and writes no row itself", a5.ok === false && /Steward hadn't written it after 2 seconds/.test(a5.sentence) && !(await lates()).length, a5);
    // the database hangs up while the command waits for Stripe's message
    silent = true; await roomToSignIn();
    const had = new Set(subs.keys()), cut = run(["--staging", "--late-plan"]), late6 = () => [...subs.values()].find(s => !had.has(s.id) && s.status === "past_due");
    for (let i = 0; i < 200 && !late6(); i++) await new Promise(r => setTimeout(r, 100));
    await new Promise(r => setTimeout(r, 300));
    const mine = late6()?.id, cutOff = await stag.q("SELECT pg_terminate_backend(pid) AS cut FROM pg_locks WHERE locktype = 'advisory' AND granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database()) AND ((classid::bigint << 32) | objid::bigint) = hashtext($1)::bigint", [BY]);
    const a6 = await cut; silent = false;
    ok("§6 a database that hangs up is said plainly, and the plan it left in Stripe is canceled", !!mine && cutOff.length === 1 && a6.code === 1 && /stopped partway: the database connection dropped\. Run it again\.$/.test(a6.out) && !/\n\s+at /.test(a6.out) && !/Stripe didn't/.test(a6.out) && canceled.includes(mine) && await silentOut(a6), { mine, cutOff, a6 });
    await stag.q("UPDATE orgs SET stripe_account_id = 'acct_steward_itself' WHERE id = $1", [W]);
    const before = subs.size, own = await LATE.run({ ...args, org: await org() });
    await stag.q("UPDATE orgs SET stripe_account_id = $2 WHERE id = $1", [W, ACCT]);
    const none = await LATE.run({ ...args, org: { ...(await org()), stripe_connected: false } });
    ok("§6 never on Steward's own Stripe account, or with none connected", own.ok === false && /Steward's own/.test(own.sentence) && none.ok === false && /no Stripe test account/.test(none.sentence) && subs.size === before, { own, none });
    await stag.q("INSERT INTO orgs (id,name,stripe_account_id) VALUES ('org_other274','Other',$1)", [ACCT]);
    const shared = await LATE.run({ ...args, org: await org() });
    ok("§6 never when another organization shares the account", shared.ok === false && /another organization shares/.test(shared.sentence) && subs.size === before, shared);

    const kept = await stag.q("SELECT to_regclass('staging_mail_capture') AS t");
    const captured = kept[0].t ? await stag.q("SELECT to_addresses, subject FROM staging_mail_capture") : [];
    ok("§3 no email was asked for, by anything in this suite", mail.length === 0 && captured.length === 0, { mail: mail.length, captured });
  } catch (e) { ok(`it ran to the end: ${e.message}`, false, String(e.stack).split("\n").slice(1, 4)); }
  finally {
    for (const c of kids) if (c.exitCode === null) { const bye = new Promise(r => c.once("exit", r)); c.kill("SIGKILL"); await bye; }
    for (const p of pools) await p.end().catch(() => {});
    stripe.close(); sink.close();
    for (const db of [STAGE, PROD]) await admin(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`).catch(() => {});
    await closeDb();
  }
  summary();
})();
