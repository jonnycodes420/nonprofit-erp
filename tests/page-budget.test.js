// battery: solo — it measures time: every page's reads answered within its budget of the click.
// page-budget — PROFILE-SPEED-1 item 7. EVERY MAIN PAGE OPENS IN A FEW REQUESTS,
// AND NO REQUEST HOLDS MORE THAN THREE CONNECTIONS.
//
// PROFILE-SPEED-1 measured every main page on a production build: Communications
// opened with 31 requests (every person's summary, 500 at a time), Settings 13,
// Reports 12, Donors and Events 11, and one Donors list read held all ten of
// the web's database connections. The fixes: each page's first reads leave in
// one request as you click (client/src/lib/pageReads.js, from App's navigateTo),
// the profile's first screen is one request (GET /donors/:id/profile), and a
// request's statements share five connections (server/shared/pools.js
// PER_REQUEST_MAX). This walk keeps it that way:
//
//   · It signs in to its own org, opens Home, then clicks each page in the
//     rail the way a person does (the profile from a name in the Donors list,
//     the event and the auction from their names), and counts the API requests
//     each click starts until the page settles (none in flight and none started
//     for 800 ms). The page-ready beacon (POST /perf/page-ready) is not a read
//     and is not counted.
//   · Each page has a budget: 5 by default, so a page added to the rail gets
//     one without anyone remembering to. The pages that still open with more
//     carry today's count in BUDGET below; PROFILE-SPEED-1 lists them for the
//     next brief.
//   · The profile's budget is 3 requests sent before it is DRAWN, and drawn
//     means the first screen's answer has landed: the GET /donors/:id/profile
//     response. What starts after that (the below-the-fold bundle, the panels
//     the drawn screen mounts) is not before the draw.
//   · Connections: the server's per-request peak is reset before the walk
//     (POST /perf/peaks/reset, TEST_MODE only) and read after it: no request
//     held more than PER_REQUEST_MAX (5).
//   · No 5xx, except the AI-off POST /ai/stream (smoke-walk's EXPECTED_5XX).
//   · FLOWS-16: each page's reads are all answered within 3 s of the click (a warning on CI).
//   · SPLIT-6: a first load (a fresh browser, no cache) of Home, Donors and the
//     public giving page downloads at most FIRST_LOAD_KB of JavaScript, gzipped,
//     over the wire. The ceilings only go down: lower one when a build makes a
//     page lighter, never raise one (main 11296ff: Home 262.9, Donors 776.0,
//     giving page 140.6; SPLIT-6: 268.4, 510.2, 129.0). And no first load
//     downloads help article text (shared/help/*.json, fetched when the panel
//     opens), Donors downloads neither Home's code nor the profile's, and the
//     giving page downloads none of the CRM (App, main, api.js).
//   · FIX-68 item 5: the entry chunk (main-*.js, on every page of the site) and the
//     page editor have ceilings too. They move only in a brief that says so. And no
//     picture in the editor is fetched far larger than it is drawn.
//
// HOW IT GOES RED (planted, seen red before green; PROFILE-SPEED-1 report):
//   * a page firing 12 calls on open: twelve apiFetch calls added to Settings'
//     mount → "Settings opens in at most 5 requests (16)" red; reverted → 40
//     passed, 0 failed.
//   * COMMS-SPEED-1: the whole-org read put back on choosing Manual
//     (allPages("/donors/summaries") in Communications) → "a hand-picked
//     audience reads no one's summary" red; Donors' whole-org read not aborted
//     on leaving (no ctl.abort() in its cleanup) → "1 s after leaving Re-engage
//     no /donors/summaries is in flight" red. Both in the COMMS-SPEED-1 report.
//   * SPLIT-6: Home imported statically again in App.jsx → Donors' first load
//     carries Dashboard-*.js and goes over its ceiling, red; help articles
//     imported by HelpPanel again → "no first load downloads help article
//     text" red; giveMain.jsx importing API from api.js again → "the giving
//     page downloads none of the CRM" red. Each reverted → green (SPLIT-6 report).
//   * FIX-68: 3 KB of noise added to main-*.js → "the main chunk is at most 32 KB" red. main 28fa45cac's own build
//     → "the first load of Page editor" red at 325.6 KB, with the volunteer and membership looks, the shifts pane
//     and the QR package in it. The width ladder put back to its exact list (w=240 not on it) → "a picture asked
//     for at a tile's width" red with 240 answered by the whole master.
//   * a first load is watched past its timed files (TIMED_FILES_MS): Home with the phone alerts file on a 4 s timer for everybody,
//     as main 36f9b79 had it → "the first load of Home" red at 279 KB every time. Before, it was 274.3 or 276.5 by chance.
//
// Browser suite conventions (BUILD-44 Part 6): SKIPs cleanly without
// Playwright or a localhost-API dist; REQUIRE_BROWSER=1 makes that a failure.
"use strict";
const path = require("path");
const fs = require("fs");
const bcrypt = require("bcryptjs");
const { ok, summary, api, q, closeDb, browserLegOrSkip } = require("./helpers");
const { civilDay, dayOffset } = require("./clock");
const { DIST } = require("./lib/dist");
const M = require("./lib/donorsMenus");   // FIX-102: the menus above the Donors list
const APP = process.env.APP_URL || "http://localhost:4173";
const BASE = process.env.BASE || "http://localhost:5601";

const skip = why => { browserLegOrSkip(why); console.log("\n0 passed, 0 failed (suite skipped)"); process.exit(0); };
if (!fs.existsSync(path.join(DIST, "index.html"))) skip("client/dist not built");
const API_ORIGIN = BASE.replace(/^https?:\/\//, "");
const assetDir = path.join(DIST, "assets");
const distJs = fs.existsSync(assetDir) ? fs.readdirSync(assetDir).filter(f => f.endsWith(".js")) : [];
if (!distJs.some(f => fs.readFileSync(path.join(assetDir, f), "utf8").includes(API_ORIGIN)))
  skip("client/dist not built against the local API");
let chromium;
try { ({ chromium } = require(path.join(process.env.PLAYWRIGHT_DIR || (process.env.HOME + "/steward-qa"), "node_modules", "playwright"))); }
catch { skip("Playwright not installed"); }

const ORG = "org_pbudget", EMAIL = "org_pbudget@test.local";
const EVENT_NAME = "Budget Lantern Supper", AUCTION_NAME = "Budget Lantern Auction", PERSON = "Pia Budgetry";
const DEFAULT_BUDGET = 5;
const FIRST_LOAD_MS = 3000;   // FLOWS-16 item 2: every page's first load, its reads answered
// Pages that open with more than DEFAULT_BUDGET today, at today's count.
const BUDGET = {
  "Events": 6,       // today's count; PROFILE-SPEED-1 lists it for the next brief (its four year figures are four reads)
  "One event": 8,    // today's count; PROFILE-SPEED-1 FIX-68: /events/:id is read once now, and the page's own card took its place
  "Volunteers": 6,   // today's count; PROFILE-SPEED-1 lists it for the next brief (five volunteer-hub reads)
};
const PROFILE_BEFORE_DRAWN = 3;
// SPLIT-6 item 4: first-load JavaScript, KB gzipped over the wire. Ceilings only go down.
// FIX-68: the page editor joins them (before DONOR-1 254, main 28fa45cac 326, FIX-68 296).
const FIRST_LOAD_KB = { "Home": 275, "Donors": 520, "Giving page": 135, "Page editor": 305 };
const TIMED_FILES_MS = 7000;   // how long a first load is watched, at least: past every file a page asks for on a timer
// FIX-68 item 5: the entry, gzipped, as built: main-*.js (31.2 before DONOR-1, 31.1 on main 28fa45cac, 31.7 with
// FIX-68's first-press fix) and everything app.html loads with it. Raised only by a brief that says so.
const MAIN_CHUNK_KB = 32, ENTRY_KB = 92;
const EXPECTED_5XX = /\/ai\/stream/;
// [page, rail label, then the name to click inside it]
const PAGES = [
  ["Donors", "Donors"], ["Profile", "Donors", PERSON], ["Groups", "Groups"], ["Fundraising", "Fundraising"],   // FLOWS-16: Groups, the slowest first load
  ["Events", "Events"], ["One event", "Events", EVENT_NAME], ["Auctions", "Auctions"], ["One auction", "Auctions", AUCTION_NAME],
  ["Major Gifts", "Major Gifts"], ["Journeys", "Journeys"], ["Tasks", "Tasks"], ["Calendar", "Calendar"],
  ["Communications", "Communications"], ["Finance", "Finance"], ["Reports", "Reports"], ["Volunteers", "Volunteers"], ["Settings", "Settings"],
  ["Home", "Home"],   // last, so it is clicked from another page like the rest
];

async function fixture() {
  const tables = (await q(`SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.table_name);
  for (let pass = 0; pass < 6; pass++) {
    for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [ORG]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).then(() => true).catch(() => false)) break;
  }
  // NAV-2: Auctions and Major Gifts start off a new org's rail; this walk clicks them, so the org has them on
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,nav_layout) VALUES ($1,'Page Budget Trust','page-budget-trust',1,'active','team','America/New_York',$2)`, [ORG, await require("../server/org/navTurnOn").allFourOn()]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Bea Budget','admin')`, ["u_" + ORG, ORG, EMAIL, bcrypt.hashSync("loadtest1234", 4)]);
  const names = [PERSON, "Odo Fenwick", "Lark Ambry", "Tobin Searle", "Wren Halloway", "Cass Mirrin", "Juno Pelt", "Rook Ashdown"];
  for (let i = 0; i < names.length; i++) {
    await q(`INSERT INTO donors (id,org_id,name,email,created_by,created_by_name) VALUES ($1,$2,$3,$4,'system:test','test')`,
      [`d_${ORG}_${i}`, ORG, names[i], `budget${i}@example.org`]);
    for (let g = 0; g < 3; g++)
      await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'system:test','test')`,
        [`g_${ORG}_${i}_${g}`, ORG, `d_${ORG}_${i}`, 50 + 25 * i + g, dayOffset(-40 - 90 * g)]);
  }
  const login = (await api("POST", "/auth/login", null, { email: EMAIL, password: "loadtest1234" })).body;
  const tok = login.token;
  const ev = await api("POST", "/events", tok, { name: EVENT_NAME, eventType: "gala", date: dayOffset(30), location: "Harbor Hall", capacity: 100 });
  const day = civilDay();
  const au = await api("POST", "/auctions", tok, { title: AUCTION_NAME, description: "Silent auction",
    opensLocal: `${dayOffset(5)}T18:00`, closesLocal: `${dayOffset(20)}T21:00` });
  const item = au.body && au.body.id ? await api("POST", `/auctions/${au.body.id}/items`, tok, { title: "Lantern basket", startingBid: 50, bidIncrement: 5, fmv: 100 }) : null;
  ok("the fixture's event, auction and item are made", ev.status < 300 && au.status < 300 && item && item.status < 300,
    { day, ev: ev.status, au: [au.status, au.body], item: item && item.status });
  return login;
}

(async () => {
  const a = await fixture();
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
  await ctx.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
    [a.token, JSON.stringify(a.user), JSON.stringify(a.org)]);
  const page = await ctx.newPage();
  let log = [];
  const fivexx = [];
  const live = new Map();
  const now = () => performance.now();
  page.on("request", r => {
    if (!r.url().startsWith(BASE)) return;
    const path = r.method() + " " + r.url().slice(BASE.length);
    if (/^POST \/perf\/page-ready/.test(path)) return;   // the beacon, not a read
    // FIX-68: a picture is not a read. Live, it is a cached file on the site's own address; only this local build asks the API for it.
    if (r.resourceType() === "image" && /^GET \/(portal-assets|stock-photos)\//.test(path)) return;
    const e = { path, start: now() }; live.set(r, e); log.push(e);
  });
  page.on("requestfinished", r => { const e = live.get(r); if (e) e.end = now(); });
  page.on("requestfailed", r => { const e = live.get(r); if (e) e.end = now(); });
  page.on("response", r => { if (r.status() >= 500 && r.url().startsWith(BASE) && !EXPECTED_5XX.test(r.url())) fivexx.push(`${r.status()} ${r.url().slice(BASE.length, BASE.length + 90)}`); });
  // Settled: nothing in flight and nothing started for 800 ms (at most 20 s).
  const settle = async (t0) => {
    for (;;) {
      await page.waitForTimeout(100);
      const busy = log.some(e => e.end == null);
      const last = Math.max(t0, ...log.map(e => Math.max(e.start, e.end || 0)));
      if (!busy && now() - last > 800) return true;
      if (now() - t0 > 20000) return false;
    }
  };
  // The rail: the item with this label in the left 240 px, the last match so a group heading is never the one clicked.
  const rail = async (label) => {
    for (let k = 0; k < 50; k++) {
      for (const el of (await page.getByText(new RegExp("^\\s*" + label + "\\s*\\d*\\s*$")).all()).reverse()) {
        const b = await el.boundingBox().catch(() => null);
        if (b && b.x < 240 && b.width > 0) return el.click({ timeout: 5000 });
      }
      await page.waitForTimeout(200);
    }
    throw new Error("no rail item " + label);
  };

  await page.goto(`${APP}/dashboard`, { waitUntil: "networkidle", timeout: 90000 });
  await settle(now());
  ok("the app opens on Home for the fixture org", /\/dashboard/.test(page.url()), page.url());
  const reset = await api("POST", "/perf/peaks/reset", a.token);
  ok("the server's peaks reset (TEST_MODE)", reset.status === 200, reset);

  const seen = {};
  for (const [name, label, inner] of PAGES) {
    try {
      if (inner) { await rail(label); await settle(now()); }
      log = [];
      const t0 = now();
      if (inner) await page.getByText(inner, { exact: true }).first().click({ timeout: 15000 });
      else await rail(label);
      const settled = await settle(t0);
      const n = log.length;
      seen[name] = n;
      if (name === "Profile") {
        const first = log.find(e => /^GET \/donors\/[^/?]+\/profile(\?|$)/.test(e.path));
        const before = first && first.end != null ? log.filter(e => e.start <= first.end).length : null;
        seen["Profile before drawn"] = before;
        ok(`Profile: its first screen is one request (GET /donors/:id/profile)`, !!first, log.map(e => e.path.slice(0, 80)));
        ok(`Profile sends at most ${PROFILE_BEFORE_DRAWN} requests before it is drawn (${before})`, before != null && before <= PROFILE_BEFORE_DRAWN,
          log.filter(e => first && e.start <= first.end).map(e => e.path.slice(0, 80)));
      } else {
        const budget = BUDGET[name] || DEFAULT_BUDGET;
        ok(`${name} opens in at most ${budget} requests (${n})`, n <= budget, log.map(e => e.path.slice(0, 80)));
      }
      ok(`${name} settles`, settled, log.filter(e => e.end == null).map(e => e.path.slice(0, 80)));
      // FLOWS-16 item 2 (W-1116-Volunteers-35): a first load is usable within 3 s, its last read answered.
      // A strict budget locally; on CI's shared runner a miss is a warning (ARCHITECTURE.md, CI).
      const answered = log.length ? Math.max(...log.map(e => (e.end == null ? Infinity : e.end))) - t0 : 0;
      const slowest = [...log].sort((x, y) => ((y.end || Infinity) - y.start) - ((x.end || Infinity) - x.start)).slice(0, 3).map(e => `${Math.round((e.end || Infinity) - e.start)} ms ${e.path.slice(0, 70)}`);
      if (answered > FIRST_LOAD_MS && process.env.CI) console.log(`  WARN  ${name} answered in ${Math.round(answered)} ms, over ${FIRST_LOAD_MS} ms (CI runner): ${slowest.join(" | ")}`);
      else ok(`${name} has every read answered within ${FIRST_LOAD_MS} ms of the click (${Math.round(answered)} ms)`, answered <= FIRST_LOAD_MS, slowest);
    } catch (e) { ok(`${name} opens`, false, e.message.split("\n")[0].slice(0, 160)); }
  }
  console.log("  counts: " + JSON.stringify(seen));

  // ── COMMS-SPEED-1: nothing reads every person unasked, nothing outlives its page ──
  // (a) A hand-picked audience searches on the server: choosing Manual in the
  // campaign editor sends no /donors/summaries (it used to page through
  // everyone, 21 pages on a 10,000-person org).
  // (b) A page that does read everyone (Donors → Re-engage) stops when it is
  // left: 1 s after clicking away, no /donors/summaries is in flight and none
  // has started. Each summaries answer is held 1.5 s here, so a read that is
  // not cancelled is still out when the check looks (on main it was).
  const SUMS = /^GET \/donors\/summaries/;
  try {
    await rail("Communications"); await settle(now());
    await page.locator('[data-comms-tab="sending"]').first().click({ timeout: 15000 }); await settle(now());   // COMMS-4: campaigns are on Sending
    log = [];
    await page.getByText("New campaign", { exact: true }).first().click({ timeout: 15000 });
    await page.locator('[data-testid^="template-"]').first().click({ timeout: 15000 });
    const manual = page.getByRole("button", { name: "Manual", exact: true });
    await page.waitForTimeout(500);
    if (!(await manual.isVisible().catch(() => false))) await page.locator('[data-testid="rail-audience"]').getByText("Audience", { exact: true }).first().click();
    await manual.click({ timeout: 15000 });
    await page.locator('[data-testid="manual-person"]').first().waitFor({ timeout: 15000 });
    await settle(now());
    const sums = log.filter(e => SUMS.test(e.path));
    ok("COMMS-SPEED-1 a hand-picked audience reads no one's summary; it searches (GET /donors/pick)",
      sums.length === 0 && log.some(e => /^GET \/donors\/pick\?.*withEmail=1/.test(e.path)), log.map(e => e.path.slice(0, 80)));
  } catch (e) { ok("COMMS-SPEED-1 the Manual audience opens", false, e.message.split("\n")[0].slice(0, 160)); }
  try {
    await page.route(u => u.href.startsWith(BASE + "/donors/summaries"), async route => {
      await new Promise(r => setTimeout(r, 1500));
      await route.continue().catch(() => {});   // the browser may have dropped it meanwhile: that is the point
    });
    await page.goto(`${APP}/dashboard`, { waitUntil: "networkidle", timeout: 90000 });   // out of the editor
    await rail("Donors"); await settle(now());
    log = [];
    await M.openList(page, "reengage");
    for (let k = 0; k < 100 && !log.some(e => SUMS.test(e.path)); k++) await page.waitForTimeout(100);
    const asked = log.some(e => SUMS.test(e.path));
    await page.waitForTimeout(200);
    const leftAt = now();
    await rail("Reports");
    await page.waitForTimeout(1000);
    const out = log.filter(e => SUMS.test(e.path) && e.end == null);
    const after = log.filter(e => SUMS.test(e.path) && e.start > leftAt + 50);
    ok("COMMS-SPEED-1 Re-engage reads everyone, a page at a time", asked, log.map(e => e.path.slice(0, 80)));
    ok("COMMS-SPEED-1 1 s after leaving Re-engage no /donors/summaries is in flight or started",
      asked && out.length === 0 && after.length === 0, { inFlight: out.map(e => e.path.slice(0, 80)), startedAfter: after.map(e => e.path.slice(0, 80)) });
    await page.unroute(u => u.href.startsWith(BASE + "/donors/summaries")).catch(() => {});
    await settle(now());
  } catch (e) { ok("COMMS-SPEED-1 the leave check ran", false, e.message.split("\n")[0].slice(0, 160)); }

  // ── SPLIT-6: what a first load downloads ──
  try {
    const helpText = [...require("../shared/help/articles.json"), ...require("../shared/help/docs.json")]
      .map(x => String(x.summary || "").slice(0, 48)).filter(t => t.length >= 30 && !/["\\]/.test(t));
    const zlib = require("zlib"), gz = f => zlib.gzipSync(fs.readFileSync(path.join(assetDir, f))).length / 1024;
    const entry = [...new Set([...fs.readFileSync(path.join(DIST, "app.html"), "utf8").matchAll(/(?:<script[^>]*type="module"[^>]*src|<link[^>]*rel="modulepreload"[^>]*href)="\/assets\/([^"]+\.js)"/g)].map(m => m[1]))];
    const main = entry.filter(f => /^main-/.test(f)), entryKb = entry.reduce((t, f) => t + gz(f), 0);
    ok(`FIX-68 the main chunk is at most ${MAIN_CHUNK_KB} KB gzipped (${main.map(f => gz(f).toFixed(1))})`, main.length === 1 && gz(main[0]) <= MAIN_CHUNK_KB, main);
    ok(`FIX-68 everything app.html loads at once is at most ${ENTRY_KB} KB gzipped (${entryKb.toFixed(1)})`, entryKb <= ENTRY_KB, entry.map(f => `${f} ${gz(f).toFixed(1)}`));
    // A giving page in a look, and one of Steward's photos in the library, for the editor below.
    const gp = await api("POST", "/giving-pages", a.token, { title: "Budget Lantern Fund", look: "evening" });
    const photo = await api("POST", "/stock-photos/kids-rope-swing/use", a.token, {});
    const photoUrl = String((photo.body && (photo.body.url || (photo.body.picture && photo.body.picture.url))) || "").split("?")[0];
    const widthOf = async w => { const r = await fetch(BASE + photoUrl + (w ? "?w=" + w : "")); return (await require("sharp")(Buffer.from(await r.arrayBuffer())).metadata()).width; };
    const widths = photoUrl ? { master: await widthOf(0), 240: await widthOf(240), 320: await widthOf(320), 900: await widthOf(900) } : {};
    ok("FIX-68 a picture asked for at a tile's width is sent at that size, not whole", widths.master > 1200 && widths[240] === 240 && widths[320] === 320 && widths[900] <= 1280 && widths[900] >= 900, { photo: photo.status, photoUrl, widths });
    const firstLoads = [["Home", "/dashboard", true], ["Donors", "/donors", true], ["Giving page", "/give/page-budget-trust", false], ["Page editor", `/portal-editor?page=${gp.body && gp.body.id}`, true]];
    const kb = {};
    for (const [name, url, signedIn] of firstLoads) {
      const c = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
      if (signedIn) await c.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
        [a.token, JSON.stringify(a.user), JSON.stringify(a.org)]);
      const pg = await c.newPage(), opened = now();
      const cdp = await c.newCDPSession(pg);
      await cdp.send("Network.enable"); await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
      const seenType = new Map(), seenUrl = new Map(), files = [];
      cdp.on("Network.responseReceived", e => { seenType.set(e.requestId, e.type); seenUrl.set(e.requestId, e.response.url); });
      cdp.on("Network.loadingFinished", e => { if (seenType.get(e.requestId) === "Script") files.push([seenUrl.get(e.requestId), e.encodedDataLength]); });
      await pg.goto(APP + url, { waitUntil: "load", timeout: 90000 });
      await pg.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
      await pg.waitForTimeout(3000);
      // A file on a timer is always counted, not only when the machine is slow: the last one is asked for 5 s in (chunkReload.js).
      await pg.waitForTimeout(Math.max(0, TIMED_FILES_MS - (now() - opened)));
      const total = files.reduce((t, [, b]) => t + b, 0) / 1024;
      kb[name] = +total.toFixed(1);
      const names = files.map(([u]) => u.replace(/^.*\/assets\//, ""));
      const local = names.map(f => path.join(assetDir, f)).filter(f => fs.existsSync(f));
      const withHelp = local.filter(f => { const src = fs.readFileSync(f, "utf8"); return helpText.some(t => src.includes(t)); });
      ok(`SPLIT-6 the first load of ${name} downloads at most ${FIRST_LOAD_KB[name]} KB of JavaScript (${kb[name]} KB, ${files.length} files)`,
        total <= FIRST_LOAD_KB[name], files.sort((x, y) => y[1] - x[1]).slice(0, 12).map(([u, b]) => `${u.replace(/^.*\/assets\//, "")} ${(b / 1024).toFixed(1)}`));
      ok(`SPLIT-6 the first load of ${name} downloads no help article text`, local.length > 0 && withHelp.length === 0, withHelp.map(f => path.basename(f)));
      if (name === "Donors") {
        // Marks that only Home's code (Dashboard.jsx) and the profile's (DonorProfile.jsx) carry, wherever a build puts them.
        const other = local.filter(f => /"(home-rail-meetings|dp-main-column)"/.test(fs.readFileSync(f, "utf8")));
        ok("SPLIT-6 the first load of Donors downloads neither Home's code nor the profile's", other.length === 0, other.map(f => path.basename(f)));
      }
      if (name === "Page editor") {
        const ready = await pg.evaluate(() => (window.__stewardReady || {}).page || null);
        ok("FIX-68 the page editor says when it can be used (its goal bar is no wait)", ready === "giving-page-editor", ready);
        ok("FIX-68 the giving page editor downloads no other kind of page's parts", !names.some(f => /^(VolunteerPage|VolunteerLook|MembershipLook|P2PLook|ShiftsPane|browser|DoorQr|PageHistoryPanel)-/.test(f)), names);
      }
      if (name === "Giving page") {
        // FIX-74: the giving page is one file of its own build (give-*.js), so the page's code is found by its form, not a Donate- name.
        const crm = local.filter(f => /^(App|main|Dashboard|Donors)-/.test(path.basename(f)) || fs.readFileSync(f, "utf8").includes("Your session expired, please log in again."));
        ok("SPLIT-6 the giving page downloads none of the CRM (App, main, api.js)", local.some(f => fs.readFileSync(f, "utf8").includes("give-form")) && crm.length === 0, { crm: crm.map(f => path.basename(f)), names });
      }
      await c.close();
    }
    console.log("  first-load KB: " + JSON.stringify(kb));
  } catch (e) { ok("SPLIT-6 the first loads were measured", false, e.message.split("\n")[0].slice(0, 160)); }

  const peaks = await api("GET", "/perf/peaks", a.token);
  const p = peaks.body || {};
  ok(`no request held more than ${p.perRequestMax} connections at once (${p.perRequestPeak})`,
    peaks.status === 200 && p.perRequestMax === 5 && p.perRequestPeak >= 1 && p.perRequestPeak <= p.perRequestMax, p);
  ok("no 5xx on any page (the AI-off draft aside)", fivexx.length === 0, fivexx.slice(0, 6));
  await browser.close();
  await closeDb();
  summary();
})().catch(async e => { console.error(e.stack); ok("the walk ran", false, e.message); await closeDb().catch(() => {}); summary(); });
