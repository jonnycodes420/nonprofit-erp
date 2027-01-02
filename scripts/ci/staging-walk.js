#!/usr/bin/env node
// STAGE-1 · THE STAGING WALK: six steps a customer takes, on staging, after every merge.
//
//   1. sign in         POST /auth/login as the walk account, then the app opens signed in
//   2. Home            /dashboard draws, with no console error and no API 4xx/5xx
//   3. a profile       a person from the list opens at /donors/:id the same way
//   4. record a gift   POST /donors/:id/gifts (the gift form's call), then the gift is on the person
//   5. an import       a one-person file through /donors/import-combined, its run
//                      recorded, then Undo (/imports/:id/reverse), and the person is gone
//   6. a report        /app/reports draws, and GET /reports/giving-summary answers
//   7. a messy import  GATE-1: the fleet's tests/fleet/fixtures/messy/14-amounts-as-text.csv ("$1,000.00",
//                      "1k", "$ 75") through the one reader (/sheet-import), its receipt $3,575.50 in five
//                      gifts (the file's key), then its Undo, and its people are gone
//   8. as staff, and   FIX-171: the walk makes both people itself, through the app's own invitation, with the Walk
//      as a volunteer  Account's password (scripts/ops/stagingWalkPeople.js), so there is nothing to set and nothing to
//      coordinator     skip: a person who can't be made or can't sign in fails the walk.
//                      Staff, without Major Gifts: refused the pipeline (major_gifts_only) and the invoices
//                      (admin_only), no Giving strength on the people list, the practice campaign opens for them,
//                      Home draws clean. With "An admin approves campaign emails first" on they can't delete it and one
//                      they ask to schedule stays a draft; off, they can schedule one, and the walk takes it away (FIX-322).
//                      The coordinator: refused people, gifts and campaigns (coordinator_scope), the volunteer list
//                      opens, and a volunteer who gives is shown with no giving
//   9. an order        (ORDER-5: the one-page form's boxes; 9b screenshots each customer screen to walk-shots/)
//                      ORDER-3: a yearly quote and Send to sign (POST /staging/walk-order/start), she signs
//                      on the order page with real clicks (a made-up person), the card step opens Stripe's
//                      Checkout, and Stripe holds: interval year at the quote's exact cents, $0 due today, the
//                      first charge on the start day (its own page says so), and Billing says the same.
//                      (Typing card 4242 on Stripe's page is not automated: it challenges a robot browser.)
//                      Always cleaned up after (the Checkout expired, any subscription canceled, the test
//                      customer deleted, the walk org's billing columns back to the snapshot), pass or fail
//  10. a membership     MEMBERS-3: the staging-only host page (API /embed-demo.html, another origin) pastes
//      on another site  the one embed line for the walk org; its levels draw inside the frame at 1440 and
//                       390, and Join (a made-up supporter) opens Stripe's Checkout in the TOP window, never
//                       inside the frame. Nothing is paid. A level the walk made for this is removed after.
//
// It writes only to the walk org (made-up people, seeded by scripts/ops/staging-seed.js),
// never to the demo org Muse walks. It REFUSES to walk anything whose /health
// does not say env "staging": this script writes, and prod is never written.
//
// usage:  STAGING_API_URL=… STAGING_APP_URL=… STAGING_WALK_EMAIL=… STAGING_WALK_PASSWORD=… \
//         node scripts/ci/staging-walk.js [--out walk.json]
// exit 0 when every step passed, 1 when any failed (the summary line says which and why).
// PLAYWRIGHT_DIR names the folder holding the playwright package (CI: .playwright).
"use strict";
const fs = require("fs");
const path = require("path");

const API = (process.env.STAGING_API_URL || "").replace(/\/+$/, "");
const APP = (process.env.STAGING_APP_URL || "").replace(/\/+$/, "");
const EMAIL = process.env.STAGING_WALK_EMAIL || "walker@walk.staging.invalid";
const PASSWORD = process.env.STAGING_WALK_PASSWORD || "";
const PEOPLE = require("../ops/stagingWalkPeople");   // FIX-171: the staff person and the volunteer coordinator
const MESSY = path.join(__dirname, "..", "..", "tests", "fleet", "fixtures", "messy", "14-amounts-as-text.csv");
const MESSY_KEY = { gifts: 5, cents: 357550, people: ["Alma Arnold", "Theo Bennett", "Priya Castillo", "Jonah Dawson", "Omar Ellison"] };
const SHA = (process.env.WALK_SHA || process.env.GITHUB_SHA || "local").slice(0, 7);
const outArg = process.argv.indexOf("--out");
const OUT = outArg > 0 ? process.argv[outArg + 1] : null;

const steps = [];
const step = (name, ok, why = "") => { steps.push({ name, ok: !!ok, why: ok ? "" : String(why).slice(0, 200) }); console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` · ${why}`}`); return !!ok; };
// A step that can't run yet (a variable not set) is said, never counted as a pass or a fail.
const skips = [];
const skip = (name, why) => { skips.push({ name, why }); console.log(`SKIP ${name} · ${why}`); };

// A CSV, read to the grid the app's own reader sends (quotes and doubled quotes; no other dialect).
function csvGrid(text) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim()));
}

async function call(method, p, token, body) {
  const res = await fetch(API + p, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000) });
  let json = null; try { json = await res.json(); } catch { /* not JSON */ }
  return { status: res.status, body: json };
}

function loadPlaywright() {
  const dirs = [process.env.PLAYWRIGHT_DIR, path.join(process.env.HOME || "", "steward-qa")].filter(Boolean);
  for (const d of dirs) { try { return require(path.join(d, "node_modules", "playwright")); } catch { /* next */ } }
  try { return require("playwright"); } catch { return null; }
}

// One screen in the browser: it draws, with no page error, console error or API 4xx/5xx.
async function screen(page, trouble, url) {
  trouble.length = 0;
  await page.goto(APP + url, { waitUntil: "networkidle", timeout: 60000 }).catch(e => trouble.push("goto: " + e.message.slice(0, 80)));
  await page.waitForTimeout(800);
  const text = await page.evaluate(() => document.body ? document.body.innerText : "").catch(() => "");
  if (/Something went wrong|This part of Steward hit a problem/i.test(text)) trouble.push("an error boundary showed");
  if (text.trim().length < 40) trouble.push("the screen is blank");
  return trouble.slice();
}

async function main() {
  if (!API || !APP) { step("the walk knows where staging is", false, "STAGING_API_URL and STAGING_APP_URL are required"); return; }
  // Identity first: never walk (and write to) anything but staging.
  let health = null;
  try { health = await (await fetch(API + "/health", { signal: AbortSignal.timeout(15000) })).json(); } catch (e) { health = { error: e.message }; }
  if (!step("staging answers and says it is staging", health && health.env === "staging",
    health && health.error ? `no answer from ${API}/health` : `/health says env ${JSON.stringify(health && health.env)}; the walk writes, so it walks staging only`)) return;

  // 1. sign in
  // FIX-68: after a Ship an old tab asks for a file that is gone. It must hear 404, never a page kept for a year.
  const gone = await fetch(`${APP}/assets/not-a-file-${Date.now()}.js`).catch(() => null);
  step("a script that is gone answers 404, not a page", !!gone && gone.status === 404, `it answered ${gone ? `${gone.status} ${gone.headers.get("content-type")}` : "nothing"}`);
  const login = await call("POST", "/auth/login", null, { email: EMAIL, password: PASSWORD });
  const token = login.body && login.body.token;
  if (!step("1 sign in", login.status === 200 && token, `the walk account could not sign in (${login.status})`)) return;
  const { user, org } = login.body;

  const pw = loadPlaywright();
  let browser = null, page = null; const trouble = [];
  if (pw) {
    try {
      browser = await pw.chromium.launch();
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
      await ctx.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
        [token, JSON.stringify(user || {}), JSON.stringify(org || {})]);
      page = await ctx.newPage();
      page.on("pageerror", e => trouble.push("threw: " + e.message.slice(0, 140)));
      page.on("console", m => { if (m.type() === "error" && !/React DevTools|\[SW\]/.test(m.text()) && !/\/ai\/stream|fonts\.googleapis|\/favicon/.test((m.location() || {}).url || "")) trouble.push("console: " + m.text().slice(0, 140)); });
      // /ai/stream answers 503 when the AI switch is off, as smoke-walk allows (EXPECTED_5XX there).
      page.on("response", r => { if (r.status() >= 400 && r.url().startsWith(API) && !/\/ai\/stream/.test(r.url())) trouble.push(`${r.status()} ${r.url().replace(API, "").slice(0, 90)}`); });
    } catch (e) { browser = null; page = null; step("the browser starts", false, e.message.slice(0, 120)); }
  } else step("the browser starts", false, "playwright is not installed (PLAYWRIGHT_DIR)");

  try {
    // 2. Home
    if (page) { const t = await screen(page, trouble, "/dashboard");
      // FIX-108: Home always says how many of the last 30 days' gifts are finished, an organization with no gifts included.
      const card = await page.locator('[data-testid="finished-head"]').innerText({ timeout: 10000 }).catch(() => "");
      if (!/gifts? (is|are) finished$|gifts? to finish$|^No gifts /.test(card.trim())) t.push(`the finished gifts card says "${card.slice(0, 60)}"`);
      step("2 Home", t.length === 0, t.slice(0, 3).join("; ")); }
    else { const h = await call("GET", "/dashboard/home", token); step("2 Home", false, `no browser; the API answered ${h.status}`); }

    // 3. a profile
    const list = await call("GET", "/donors?limit=5", token);
    const rows = Array.isArray(list.body) ? list.body : (list.body && (list.body.donors || list.body.rows)) || [];
    const person = rows.find(d => d && d.id);
    if (step("3 a profile: the list has a person", list.status === 200 && person, `GET /donors answered ${list.status} with ${rows.length} people`) && page) {
      const t = await screen(page, trouble, `/donors/${encodeURIComponent(person.id)}`);
      step("3 a profile opens", t.length === 0, t.slice(0, 3).join("; "));
    }

    // 4. record a gift
    if (person) {
      const today = new Date().toISOString().slice(0, 10);
      const g = await call("POST", `/donors/${encodeURIComponent(person.id)}/gifts`, token, { amount: 25, date: today, type: "one-time", payment_method: "check", notes: `staging walk ${SHA}` });
      const gid = g.body && (g.body.id || (g.body.gift && g.body.gift.id));
      if (step("4 record a gift", (g.status === 200 || g.status === 201) && gid, `POST /donors/:id/gifts answered ${g.status} ${JSON.stringify(g.body).slice(0, 120)}`)) {
        const back = await call("GET", `/donors/${encodeURIComponent(person.id)}`, token);
        const giftRows = (back.body && back.body.gifts) || [];
        step("4 the gift is on the person", giftRows.some(x => x.id === gid), `GET /donors/:id answered ${back.status}; the new gift is not on it`);
        // HONEST-7 item 6 (fleet: "Import undo left $25 gifts on a person"): those were this step's own gifts, one a
        // night, never taken back. The walk takes back what it wrote: a receipt the gift drew is voided first (voiding
        // sends nothing), then the gift is deleted, the way the profile's delete does it.
        let del = await call("DELETE", `/gifts/${encodeURIComponent(gid)}`, token);
        if (del.status === 409 && del.body && del.body.error === "receipt_active") {
          for (const rid of del.body.receiptIds || []) await call("POST", `/receipts/${encodeURIComponent(rid)}/void`, token, { reason: `staging walk ${SHA}: the walk's own gift` });
          del = await call("DELETE", `/gifts/${encodeURIComponent(gid)}`, token);
        }
        step("4 the walk takes its gift back", del.status === 200 || del.status === 204, `DELETE /gifts/:id answered ${del.status} ${JSON.stringify(del.body).slice(0, 120)}`);
      }
    }

    // 5. an import, then its undo
    const runId = `imp_walk_${SHA}_${Date.now().toString(36)}`.slice(0, 44);
    const who = require("../lib/walkNames").personName(Math.floor(Date.now() / 1000));   // FIX-68: the run's code is in the email and the import id, never the name
    const email = `walk.${Date.now().toString(36)}@walk.staging.invalid`;
    const imp = await call("POST", "/donors/import-combined", token, { donors: [{ name: who, email }],
      gifts: [{ donorIndex: 0, amount: 40, date: "2026-01-15", type: "cash", paymentMethod: "check", externalId: runId }], importId: runId });
    if (step("5 an import goes in", imp.status === 200, `import-combined answered ${imp.status} ${JSON.stringify(imp.body).slice(0, 120)}`)) {
      const rec = await call("POST", "/imports", token, { id: runId, name: "january-gifts.csv", sourceFilename: "january-gifts.csv", shape: "gift_file_with_donors", rowsIn: 1, donorsCreated: 1, giftsCreated: 1, dollars: 40 });
      step("5 the import's run is recorded", rec.status === 200 || rec.status === 201, `POST /imports answered ${rec.status}`);
      const undo = await call("POST", `/imports/${runId}/reverse`, token);
      step("5 Undo takes it back out", undo.status === 200 || undo.status === 202, `reverse answered ${undo.status} ${JSON.stringify(undo.body).slice(0, 120)}`);
      let gone = false;
      for (let i = 0; i < 20 && !gone; i++) {
        const s = await call("GET", `/donors?search=${encodeURIComponent(email)}`, token);
        const r = Array.isArray(s.body) ? s.body : (s.body && (s.body.donors || s.body.rows)) || [];
        gone = s.status === 200 && !r.some(d => d.email === email);
        if (!gone) await new Promise(r2 => setTimeout(r2, 1500));
      }
      step("5 and the imported person is gone", gone, "the person the import made is still on the list 30 s after Undo");
    }

    // 6. a report
    const rep = await call("GET", "/reports/giving-summary", token);
    step("6 the giving report answers", rep.status === 200, `GET /reports/giving-summary answered ${rep.status}`);
    if (page) { const t = await screen(page, trouble, "/app/reports"); step("6 Reports draws", t.length === 0, t.slice(0, 3).join("; ")); }

    // 7. GATE-1: one of the fleet's messy files, through the one reader, then its Undo
    await messyImport(token);

    // 9. ORDER-3: an order, the whole way, in Stripe test mode
    await orderLeg(token, page);
    await orderLegNewOrg(token, page);   // ORDER-4: the same, for an organization that never used Steward
    await membershipEmbedLeg(token, pw);   // MEMBERS-3: the membership levels framed on another site
  } finally { if (browser) await browser.close().catch(() => {}); }

  // 8. FIX-171: the role checks, as staff (GATE-1) and as a volunteer coordinator
  await roleChecks({ token, pw });
}

// 10. MEMBERS-3 · THE MEMBERSHIP PAGE ON ANOTHER SITE. An anonymous supporter, in a browser of their own.
async function membershipEmbedLeg(token, pw) {
  if (!pw) { step("10 a membership page on another site: the browser is there", false, "no browser"); return; }
  const lv = await call("GET", "/membership-levels", token);
  const forSale = ((lv.body && lv.body.levels) || []).filter(l => l.active && !l.hidden);
  let made = null;
  if (!forSale.length) {
    const c = await call("POST", "/membership-levels", token, { name: "Trail Friend", price: 25, fmv: 0, term: "12_months", scope: "individual", benefits: ["A guided walk each spring"] });
    if (!step("10 the walk org has a level for sale", c.status === 201 && c.body && c.body.id, `POST /membership-levels answered ${c.status}`)) return;
    made = c.body.id;
  }
  let browser = null;
  try {
    browser = await pw.chromium.launch();
    for (const width of [1440, 390]) {
      const ctx = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, serviceWorkers: "block" });
      const page = await ctx.newPage(); const trouble = [];
      page.on("pageerror", e => trouble.push("threw: " + e.message.slice(0, 140)));
      await page.goto(API + "/embed-demo.html", { waitUntil: "load", timeout: 60000 });
      const frame = page.frameLocator('iframe[data-steward-form^="memberships:"]');
      const cards = frame.locator('[data-testid="membership-card"]');
      await cards.first().waitFor({ timeout: 30000 }).catch(() => {});
      const n = await cards.count();
      const h = await page.locator('iframe[data-steward-form^="memberships:"]').first().evaluate(el => parseInt(el.style.height, 10) || 0).catch(() => 0);
      step(`10 the levels draw inside a frame on another site at ${width}`, n > 0 && h >= 120 && !trouble.length,
        `${n} level cards, the frame ${h}px tall${trouble.length ? "; " + trouble[0] : ""}`);
      if (width === 1440 && n > 0) {
        const card = cards.first();
        await card.locator('[data-testid="membership-join"]').click();
        await card.locator('input[aria-label="First name"]').fill("Juniper");
        await card.locator('input[aria-label="Last name"]').fill("Alderman");
        await card.locator('input[aria-label="Email"]').fill(`walk.member+${(SHA || "local").slice(0, 7)}@walk.staging.invalid`);
        const nav = page.waitForRequest(r => /checkout\.stripe\.com/.test(r.url()) && r.isNavigationRequest(), { timeout: 30000 }).catch(() => null);
        await card.locator('button[type="submit"]').click();
        const r = await nav;
        step("10 Join opens Stripe's Checkout in the top window, not inside the frame", !!r && r.frame() === page.mainFrame(),
          !r ? "no navigation to Stripe after Pay" : "Stripe was opened inside the frame, where it cannot draw");
      }
      await ctx.close();
    }
    // The welcome's way back comes from the address bar: a hand-crafted javascript: address never becomes a link.
    const em = await call("GET", "/memberships/embed", token);
    const slug = em.body && em.body.orgSlug;
    if (slug) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
      const page = await ctx.newPage();
      const bad = encodeURIComponent("javascript://example.org/%0Aalert(document.domain)");
      await page.goto(`${APP}/give/${slug}?joined=1&back=${bad}`, { waitUntil: "load", timeout: 60000 });
      await page.getByText("Welcome").first().waitFor({ timeout: 30000 }).catch(() => {});
      const hrefs = await page.locator('[data-testid="joined-back"]').evaluateAll(els => els.map(e => e.getAttribute("href")));
      step("10 the welcome never turns a hand-crafted javascript: address into its Back link", !hrefs.some(h => /^\s*javascript:/i.test(h || "")),
        `Back link href: ${JSON.stringify(hrefs)}`);
      await page.goto(`${APP}/give/${slug}?joined=1&back=${encodeURIComponent("https://example.org/join?x=1#top")}`, { waitUntil: "load", timeout: 60000 });
      const good = await page.locator('[data-testid="joined-back"]').first().getAttribute("href", { timeout: 30000 }).catch(() => null);
      step("10 …and a real page elsewhere is offered, without its fragment", good === "https://example.org/join?x=1", `Back link href: ${good}`);
      await ctx.close();
    }
  } catch (e) { step("10 the membership leg ran to the end", false, e.message.slice(0, 160)); }
  finally {
    if (browser) await browser.close().catch(() => {});
    if (made) { const d = await call("DELETE", `/membership-levels/${made}`, token); step("10 cleanup: the walk's level is removed", d.status === 200, `DELETE answered ${d.status}`); }
  }
}

async function messyImport(token) {
  const sheets = [{ name: "14-amounts-as-text", grid: csvGrid(fs.readFileSync(MESSY, "utf8")) }];
  const body = { fileName: "14-amounts-as-text.csv", sheets };
  const u = await call("POST", "/sheet-import/understand", token, body);
  if (!step("7 a messy file reads without a question", u.status === 200 && u.body && u.body.ready === true,
    `understand answered ${u.status} ${JSON.stringify((u.body && (u.body.questions || u.body.message)) || u.body).slice(0, 140)}`)) return;
  const start = await call("POST", "/sheet-import/commit", token, { ...body, background: true });
  const importId = start.body && start.body.importId;
  if (!step("7 the messy import starts", start.status === 202 && importId, `commit answered ${start.status} ${JSON.stringify(start.body).slice(0, 120)}`)) return;
  let end = null;
  for (let t = 0; t < 120 && !end; t++) {
    const j = await call("GET", `/sheet-import/jobs/${encodeURIComponent(importId)}`, token);
    if (j.status === 200 && j.body && j.body.status !== "running") end = j.body; else await new Promise(r => setTimeout(r, 1000));
  }
  const rec = end && (end.receipt || end.result || end);
  const giftsIn = rec && (rec.gifts != null ? rec.gifts : rec.giftsCreated);
  const cents = rec && (rec.giftCents != null ? rec.giftCents : rec.dollars != null ? Math.round(Number(rec.dollars) * 100) : null);
  step("7 its receipt is the file's key: 5 gifts, $3,575.50 (\"1k\" is $1,000)", end && end.status !== "failed" && Number(giftsIn) === MESSY_KEY.gifts && Number(cents) === MESSY_KEY.cents,
    `the job ended ${end ? end.status : "never"} with ${JSON.stringify(rec).slice(0, 160)}`);
  const undo = await call("POST", `/imports/${encodeURIComponent(importId)}/reverse`, token);
  step("7 Undo takes the messy import back out", undo.status === 200 || undo.status === 202, `reverse answered ${undo.status} ${JSON.stringify(undo.body).slice(0, 120)}`);
  let left = MESSY_KEY.people;
  for (let i = 0; i < 20 && left.length; i++) {
    const still = [];
    for (const name of left) {
      const s = await call("GET", `/donors?search=${encodeURIComponent(name)}`, token);
      const r = Array.isArray(s.body) ? s.body : (s.body && (s.body.donors || s.body.rows)) || [];
      if (r.some(d => d.name === name)) still.push(name);
    }
    left = still;
    if (left.length) await new Promise(r => setTimeout(r, 1500));
  }
  step("7 and its five people are gone", !left.length, `still on the list 30 s after Undo: ${left.join(", ")}`);
}

// ORDER-3 item 6 · the order leg. Stripe's hosted Checkout challenges an automated browser (hCaptcha), and the walk
// does not get around that: it reads what Stripe holds for the card step instead (its page's own words and the
// Checkout Session through the server), which is where 30 Nov's failure was.
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const stripeDay = d => `${MONTHS[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}, ${d.slice(0, 4)}`;   // "December 11, 2026", as Checkout writes it
const usdCents = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ORDER-5: the one-page order form: her phone and address, then the three boxes, each required.
async function fillOrderForm(page, o) {
  await page.locator("[data-order-input=name]").fill(o.signer.name);
  await page.locator("[data-order-input=title]").fill(o.signer.title);
  await page.locator("[data-order-input=address]").fill("1 Walk Lane, Wilmore, KY 40390");
  await page.locator("[data-order-input=phone]").fill("(859) 555-0199");
  for (const k of ["agreement", "renewal", "charge"]) await page.locator(`[data-order-box=${k}]`).check();
}
// ORDER-5 item 6: step 9b screenshots each customer screen of the order flow, as an artifact of the run
// (walk-shots/, uploaded by ci.yml). Made-up people only; nothing secret is on these screens.
const SHOTS = process.env.WALK_SHOTS_DIR || "walk-shots";
async function shot(page, name) {
  try { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true }); }
  catch (e) { console.log(`(screenshot ${name} not taken: ${e.message.slice(0, 80)})`); }
}

async function orderLeg(token, page) {
  if (!page) { step("9 an order: the browser is there to sign", false, "no browser"); return; }
  const start = await call("POST", "/staging/walk-order/start", token);
  const o = start.body || {};
  // Send to sign refuses with one sentence when billing can't take a card (ORDER-3 item 1): that sentence is the failure.
  if (!step("9 an order: a yearly quote, and Send to sign makes its order", start.status === 201 && o.path,
    `start answered ${start.status}: ${(o.message || JSON.stringify(o)).slice(0, 170)}`)) {
    if (o.id) await call("POST", `/staging/walk-order/${encodeURIComponent(o.id)}/cleanup`, token).catch(() => {});
    return;
  }
  try {
    await page.goto(APP + o.path, { waitUntil: "networkidle", timeout: 60000 });
    await fillOrderForm(page, o);
    await page.locator("[data-order-submit]").click();
    const left = await page.waitForURL(/checkout\.stripe\.com/, { timeout: 45000 }).then(() => true).catch(() => false);
    const said = left ? "" : await page.locator("[data-order-error], [data-order-card-error]").first().innerText({ timeout: 2000 }).catch(() => "");
    if (!step("9 she signs, and the card step opens Stripe's Checkout", left, said || `the page stayed at ${page.url().replace(APP, "")}`)) return;
    await page.waitForTimeout(4000);
    const stripeText = (await page.evaluate(() => document.body.innerText).catch(() => "")).replace(/\s+/g, " ");
    const want = `Then ${usdCents(o.quoteCents)} per year starting ${stripeDay(o.startOn)}`;
    step(`9 Stripe's Checkout says "${want}"`, stripeText.includes(want), `Stripe's page says: ${(stripeText.match(/Then [^.]*?\d{4}/) || [stripeText.slice(0, 120)])[0]}`);
    const f = (await call("GET", `/staging/walk-order/${encodeURIComponent(o.id)}`, token)).body || {};
    const cs = f.session;
    if (!step("9 Stripe holds the card step's Checkout Session", cs && cs.mode === "subscription", `session: ${JSON.stringify(cs || f).slice(0, 150)}`)) return;
    step(`9 the subscription it makes is interval year at the quote's exact cents (${o.quoteCents})`, cs.interval === "year" && cs.unitAmount === o.quoteCents && cs.quantity === 1 && cs.currency === "usd",
      `interval ${cs.interval}, ${cs.unitAmount} ${cs.currency} × ${cs.quantity}`);
    step("9 $0 is due today", cs.dueToday === 0, `due today: ${cs.dueToday} cents`);
    step(`9 the first charge is the start day (${o.startOn})`, f.order && f.order.firstChargeDay === o.startOn, `the order's first charge: ${f.order && f.order.firstChargeDay}`);
    const b = (await call("GET", "/billing/status", token)).body || {};
    const billCents = b.priceUsd != null ? Math.round(Number(b.priceUsd) * 100) : null;
    step("9 Billing says the same: the order's plan, once a year, the same cents, no band move",
      b.priceSource === "order" && b.interval === "yearly" && billCents === o.quoteCents && b.planLine && b.planLine.name === o.planName && !b.nextBand,
      `Billing: ${b.planLine && b.planLine.name}, ${b.priceSource}, ${b.interval}, ${billCents} cents${b.nextBand ? `, and a band move: ${b.nextBand.sentence}` : ""}`);
  } catch (e) {
    step("9 the order leg ran to the end", false, e.message.slice(0, 160));
  } finally {
    const c = await call("POST", `/staging/walk-order/${encodeURIComponent(o.id)}/cleanup`, token).catch(e => ({ status: 0, body: { message: e.message } }));
    step("9 cleanup: the Checkout expired, the test customer deleted, the order retired, the walk org's billing back to the snapshot",
      c.status === 200 && c.body && c.body.ok, `cleanup answered ${c.status} ${JSON.stringify(c.body).slice(0, 150)}`);
  }
}

// ORDER-4 item 4 · the order leg for an organization that never used Steward (the pantry's path): a deal with no
// Steward org, "Make their Steward org", Send to sign, she signs with real clicks, the card step opens Stripe's
// Checkout (and lands her signed in afterwards), card 4242 goes in on that session's customer, and then: yearly
// at the quote's exact cents, the first charge on the start day, $0 today, and the signer is the org's admin
// whose key the sign-in takes. Stripe's own page is not typed into (hCaptcha, ORDER-3), so the last 200 of the
// trade, which needs Stripe to call the session complete, stays a person's check (docs/fleet/ORDER-4.md).
async function orderLegNewOrg(token, page) {
  if (!page) { step("9b a new customer's order: the browser is there to sign", false, "no browser"); return; }
  const start = await call("POST", "/staging/walk-order/start", token, { fresh: true });
  const o = start.body || {};
  if (!step("9b a deal with no Steward org: Make their Steward org, then Send to sign makes its order", start.status === 201 && o.path && o.madeOrgId,
    `start answered ${start.status} at ${o.step || "?"}: ${(o.message || JSON.stringify(o)).slice(0, 170)}`)) {
    if (o.id) await call("POST", `/staging/walk-order/${encodeURIComponent(o.id)}/cleanup`, token).catch(() => {});
    return;
  }
  try {
    await page.goto(APP + o.path, { waitUntil: "networkidle", timeout: 60000 });
    await fillOrderForm(page, o);
    await shot(page, "9b-1-order-form");
    await page.locator("[data-order-submit]").click();
    const left = await page.waitForURL(/checkout\.stripe\.com/, { timeout: 45000 }).then(() => true).catch(() => false);
    const said = left ? "" : await page.locator("[data-order-error], [data-order-card-error]").first().innerText({ timeout: 2000 }).catch(() => "");
    if (!step("9b she signs for the new org, and the card step opens Stripe's Checkout", left, said || `the page stayed at ${page.url().replace(APP, "")}`)) return;
    const f0 = (await call("GET", `/staging/walk-order/${encodeURIComponent(o.id)}`, token)).body || {};
    const cs = f0.session || {};
    step(`9b the Checkout is yearly at the quote's exact cents (${o.quoteCents}) and $0 is due today`, cs.mode === "subscription" && cs.interval === "year" && cs.unitAmount === o.quoteCents && cs.dueToday === 0,
      `session: ${JSON.stringify(cs).slice(0, 150)}`);
    step("9b it lands her signed in: Checkout's success page carries a one-time key", f0.made && f0.made.signin && f0.made.signin.landsSignedIn, JSON.stringify(f0.made || {}).slice(0, 150));
    step("9b no account exists before her card is in", f0.made && f0.made.admins.length === 0, `admins: ${JSON.stringify(f0.made && f0.made.admins)}`);
    const c = await call("POST", `/staging/walk-order/${encodeURIComponent(o.id)}/card`, token);
    if (!step("9b test card 4242 goes in on the session's customer", c.status === 200 && c.body && c.body.ok, `card answered ${c.status}: ${JSON.stringify(c.body).slice(0, 150)}`)) return;
    const f = (await call("GET", `/staging/walk-order/${encodeURIComponent(o.id)}`, token)).body || {};
    const s = f.subscription || {};
    step(`9b the subscription is yearly at ${o.quoteCents} cents, its first charge on the start day (${o.startOn}), $0 paid today`,
      s.interval === "year" && s.unitAmount === o.quoteCents && s.trialEndDay === o.startOn && s.paidToday === 0 && s.paidCharges === 0 && f.order && f.order.firstChargeDay === o.startOn,
      `subscription: ${JSON.stringify(s).slice(0, 170)}`);
    const a = (f.made && f.made.admins) || [];
    step("9b the signer is the new org's one admin: not a super-admin, no two-step", a.length === 1 && a[0].isSigner && a[0].role === "admin" && !a[0].superAdmin && !a[0].twoStep, JSON.stringify(a));
    // ORDER-5 item 1: she is asked to choose a password on her first screen; item 5: ONE signed copy, now the card is in.
    step("9b ORDER-5: her account waits for a password she chooses (the welcome screen asks first)", a.length === 1 && a[0].passwordDue === true, JSON.stringify(a));
    const copies = (f.made && f.made.copies) || [];
    // The walk's made org is internal_test, and Steward sends an internal test org no billing mail (mailPolicy
    // NOT_BILLED_KINDS): its signed copy is refused there by design, at signing and after the card. The ONE copy a
    // customer's org gets is proven by tests/order1.test.js §5 and §8 in CI.
    step("9b ORDER-5: no signed copy to the walk's internal test org (billing mail is never sent to it), none at signing either", copies.length === 0,
      `copies captured: ${JSON.stringify(copies.map(c => c.subject + " → " + c.to)).slice(0, 160)}`);
    await page.goto(APP + o.path, { waitUntil: "networkidle", timeout: 60000 }).catch(() => {});
    await shot(page, "9b-2-signed-card-step");
    await page.goto(APP + "/agreement", { waitUntil: "networkidle", timeout: 60000 }).catch(() => {});
    await shot(page, "9b-3-agreement");
    // No email screenshot: the walk org is sent no billing mail (above); the email is tests/order1.test.js §5's.
    const k = (f.made && f.made.signin) || {};
    const wrong = await call("POST", "/public/order-signin", null, { sessionId: k.sessionId, key: "x".repeat(32) });
    const real = await call("POST", "/public/order-signin", null, { sessionId: k.sessionId, key: k.key });
    step("9b her sign-in key is taken (it waits on Stripe's own completion) and a wrong key is refused",
      wrong.status === 410 && (real.status === 202 || real.status === 200), `wrong key ${wrong.status}, her key ${real.status} ${JSON.stringify(real.body).slice(0, 100)}`);
    // The welcome screen is hers only once Stripe calls the session complete (a person's check, docs/fleet/ORDER-5.md).
    if (real.status === 200 && real.body && real.body.token) {
      await page.goto(APP + "/login", { waitUntil: "domcontentloaded" }).catch(() => {});
      await page.evaluate(b => { localStorage.setItem("npe_token", b.token); localStorage.setItem("npe_user", JSON.stringify(b.user)); localStorage.setItem("npe_org", JSON.stringify(b.org)); }, real.body).catch(() => {});
      await page.goto(APP + "/setup", { waitUntil: "networkidle", timeout: 60000 }).catch(() => {});
      await shot(page, "9b-5-welcome-password");
    } else skip("9b-5 the welcome screen's screenshot", "her key waits on Stripe's own completion of the session (Checkout is not typed into); a person's check");
  } catch (e) {
    step("9b the new customer's order leg ran to the end", false, e.message.slice(0, 160));
  } finally {
    const c = await call("POST", `/staging/walk-order/${encodeURIComponent(o.id)}/cleanup`, token).catch(e => ({ status: 0, body: { message: e.message } }));
    const m = (c.body && c.body.cleanup && c.body.cleanup.made) || {};
    // FIX-84 item 12: and the org this run made is gone (removed on staging only, by the server; it never touches another)
    step("9b cleanup: the test subscription cancelled, the customer deleted, the admin off, the made org removed, the walk org untouched",
      c.status === 200 && c.body && c.body.ok && m.archived && m.removed && m.removed.removed === true && !/^failed/.test(String(m.subscriptionCanceled)) && !/^failed/.test(String(m.customerDeleted)),
      `cleanup answered ${c.status} ${JSON.stringify(c.body).slice(0, 170)}`);
  }
}

// 8. FIX-171. `token` is the walk's admin. The people, the practice campaign and the volunteer are put back first, so a
// tester's change from the day before never reads as a fault. Nothing here prints an answer: only a status and an error's name.
async function roleChecks({ token, pw, staff = PEOPLE.STAFF, coordinator = PEOPLE.COORDINATOR, second, walker }) {
  const api = call, said = PEOPLE.said, admin = { api, token };
  const practice = await require("../ops/stagingWalkNeeds").practiceCampaign(admin);
  step("8 the practice campaign is scheduled for 2099", practice.ok, practice.why);
  const s = await PEOPLE.ensurePerson({ ...admin, password: PASSWORD, who: staff });
  if (step(`8 ${s.ok ? "the staff person signs in" : "there is no staff person on staging"}`, s.ok, s.why)) await staffChecks({ s, token, practice, pw });
  const c = await PEOPLE.ensurePerson({ ...admin, password: PASSWORD, who: coordinator });
  if (step(`8 ${c.ok ? "the volunteer coordinator signs in" : "there is no volunteer coordinator on staging"}`, c.ok, c.why)) await coordinatorChecks({ c, token });
  for (const x of [s, c]) if (x.ok) console.log(`(${x.sentence})`);   // which address is in use
  // For the fleet only, so trouble here is said and never turns the walk red.
  const idle = await PEOPLE.longIdle(admin);
  if (!idle.ok) skip("8 the 8 hour idle sign-out", idle.why);
  const seats = await PEOPLE.secondSeats({ api, password: PASSWORD, coordinator: c.ok ? c : null, ...(second ? { second } : {}), ...(walker ? { walker } : {}) });
  for (const l of seats.lines) console.log(`(${l})`);
  for (const t of seats.trouble) skip(`8 ${t.name.replace(/^the /, "")}`, t.why);

  async function coordinatorChecks({ c: { token: tok, user } }) {
    step("8 they are a volunteer coordinator", user && user.role === "volunteer_coordinator", `signed in as ${user && user.role}`);
    for (const [p, what] of [["/donors", "the donors"], ["/people", "the people list"], ["/pipeline", "the pipeline"], ["/campaigns", "the campaigns"], ["/billing/invoices", "the invoices"]]) {
      const r = await call("GET", p, tok);
      step(`8 the server refuses the coordinator ${what}`, r.status === 403 && r.body && r.body.error === "coordinator_scope", `it answered ${said(r)}`);
    }
    const v = await PEOPLE.practiceVolunteer(admin);
    if (!step("8 there is a volunteer who also gives", v.ok, v.why)) return;
    const list = await call("GET", "/volunteer-hub/roster", tok);
    step("8 the volunteer list opens for the coordinator, with that volunteer in it", list.status === 200 && ((list.body && list.body.people) || []).some(p => p.id === v.id), `it answered ${said(list)}`);
    const url = `/volunteer-hub/person/${encodeURIComponent(v.id)}`, mine = await call("GET", url, tok), theirs = await call("GET", url, token);
    // The admin's answer is the control: without an amount there, "no amount" would prove nothing.
    step("8 an admin sees that volunteer's giving", theirs.status === 200 && theirs.body && theirs.body.giving && Number(theirs.body.giving.total) > 0, `it answered ${said(theirs)}`);
    step("8 the coordinator sees that volunteer and none of the giving", mine.status === 200 && mine.body && mine.body.id === v.id && !mine.body.giving && !/total_?giving|lifetime_?giving|last_?gift/i.test(JSON.stringify(mine.body)),
      `it answered ${said(mine)}${mine.body && mine.body.giving ? ", giving included" : ""}`);
  }
}

async function staffChecks({ s: { token: tok, user: me, org }, token, practice, pw }) {
  const said = PEOPLE.said;
  step("8 they are staff", me && me.role === "staff", `signed in as ${me && me.role}`);
  const pipe = await call("GET", "/pipeline", tok);
  step("8 the server refuses staff the pipeline", pipe.status === 403 && pipe.body && pipe.body.error === "major_gifts_only", `GET /pipeline answered ${said(pipe)}`);
  const inv = await call("GET", "/billing/invoices", tok);
  step("8 and the invoices", inv.status === 403 && inv.body && inv.body.error === "admin_only", `GET /billing/invoices answered ${said(inv)}`);
  const list = await call("GET", "/donors?limit=5", tok);
  const rows = Array.isArray(list.body) ? list.body : (list.body && (list.body.donors || list.body.rows)) || [];
  step("8 the people list carries no Giving strength for staff", list.status === 200 && rows.length > 0 && !/generosity/i.test(JSON.stringify(rows)),
    `GET /donors answered ${list.status} with ${rows.length} people${/generosity/i.test(JSON.stringify(rows)) ? ", Giving strength included" : ""}`);
  // Whose yes a campaign needs is the organization's choice (FIX-322), so the admin is asked which rule is in force and staff
  // are held to that one. Approval first (FIX-135): staff can't schedule, or delete one past its draft. Off: staff may do both,
  // so the practice campaign is left alone.
  const rule = await call("GET", "/mail-types", token), first = rule.body && rule.body.campaignApprovalFirst;
  if (!step("8 whether an admin approves campaigns first can be read", rule.status === 200 && typeof first === "boolean", `GET /mail-types answered ${said(rule)}`)) return;
  const theirs = await call("GET", "/mail-types", tok);
  step("8 staff are told the same rule", theirs.status === 200 && theirs.body && theirs.body.campaignApprovalFirst === first && theirs.body.mayYesCampaigns === !first,
    `it answered ${said(theirs)}, approval first ${theirs.body && theirs.body.campaignApprovalFirst}, may send ${theirs.body && theirs.body.mayYesCampaigns}`);
  if (practice.ok) {
    const url = `/campaigns/${encodeURIComponent(practice.id)}`, open = await call("GET", url, tok);
    step("8 staff can open the practice campaign, and it says scheduled", open.status === 200 && open.body && open.body.status === "scheduled", `it answered ${said(open)}, ${open.body && open.body.status}`);
    if (first) { const del = await call("DELETE", url, tok); step("8 staff can't delete it", del.status === 403, `it answered ${said(del)}`); }
  }
  let made = null;
  try {
    made = await call("POST", "/campaigns", tok, { name: "News from the boardwalk", type: "newsletter", subject: "News from the boardwalk", body: "<p>The boardwalk is open.</p>",
      segment: { mode: "all" }, scheduledAt: "2099-01-07T10:00", status: "scheduled" });
    step(first ? "8 a campaign staff ask to schedule stays a draft" : "8 staff can schedule a campaign, as nobody approves first here",
      made.status === 201 && made.body && made.body.status === (first ? "draft" : "scheduled"), `it answered ${said(made)}, ${made.body && made.body.status}`);
  } finally {   // the admin takes it away, so one that was wrongly scheduled goes too
    if (made && made.body && made.body.id) { const gone = await call("DELETE", `/campaigns/${encodeURIComponent(made.body.id)}`, token); step("8 and the walk takes that one away", gone.status === 200, `it answered ${said(gone)}`); }
  }
  if (!pw) return;
  let browser = null;
  try {
    browser = await pw.chromium.launch();
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
    await ctx.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
      [tok, JSON.stringify(me), JSON.stringify(org || {})]);
    const page = await ctx.newPage(); const trouble = [];
    page.on("pageerror", e => trouble.push("threw: " + e.message.slice(0, 140)));
    page.on("console", m => { if (m.type() === "error" && !/React DevTools|\[SW\]/.test(m.text()) && !/\/ai\/stream|fonts\.googleapis|\/favicon/.test((m.location() || {}).url || "")) trouble.push("console: " + m.text().slice(0, 140)); });
    page.on("response", r => { if (r.status() >= 500 && r.url().startsWith(API)) trouble.push(`${r.status()} ${r.url().replace(API, "").slice(0, 90)}`); });
    const t = await screen(page, trouble, "/dashboard");
    step("8 Home draws for staff, with no error and no 5xx", t.length === 0, t.slice(0, 3).join("; "));
  } catch (e) { step("8 Home draws for staff", false, e.message.slice(0, 120)); }
  finally { if (browser) await browser.close().catch(() => {}); }
}

// The one line a commit status carries (GitHub keeps 140 characters). FIX-171: who it checked as comes first, then anything
// skipped, step 8's before the rest. The list of what passed used to come first, and it pushed a skip past the cut for weeks.
function summaryLine(list, skipped = skips) {
  const failed = list.filter(s => !s.ok);
  if (!list.length) return "The walk did not run.";
  if (!failed.length) {
    const as = list.some(x => /^8 .*staff/.test(x.name)) ? ", as an admin and as staff" + (list.some(x => /^8 .*coordinator/.test(x.name)) ? ", and as a coordinator" : "") : "";
    const left = [...skipped].sort((a, b) => /^8 /.test(b.name) - /^8 /.test(a.name)).map(x => x.name.replace(/^\d\S* /, ""));
    return `All ${list.length} checks passed${as}.${left.length ? ` Skipped: ${left.join(", ")}.` : ""} Sign in, Home, a profile, a gift, imports and undo, a report, an order, memberships.`.slice(0, 140);
  }
  return `${failed.length} of ${list.length} failed. First: ${failed[0].name}: ${failed[0].why}`.slice(0, 140);
}

if (require.main === module) {
  main().catch(e => step("the walk ran to the end", false, e.message))
    .finally(() => {
      const line = summaryLine(steps);
      const ok = steps.length > 0 && steps.every(s => s.ok);
      console.log(`\n${ok ? "STAGING WALK PASSED" : "STAGING WALK FAILED"}: ${line}`);
      if (OUT) fs.writeFileSync(OUT, JSON.stringify({ ok, sha: SHA, line, steps, skips }, null, 2));
      if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Staging walk: ${ok ? "passed" : "FAILED"}\n\n${steps.map(s => `- ${s.ok ? "✅" : "❌"} ${s.name}${s.ok ? "" : ` · ${s.why}`}`).concat(skips.map(s => `- ⏭️ ${s.name} · ${s.why}`)).join("\n")}\n`);
      process.exit(ok ? 0 : 1);
    });
}
module.exports = { summaryLine, csvGrid, membershipEmbedLeg, roleChecks, steps, skips };
