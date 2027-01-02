// battery: solo — it measures time: Home, the lists and the import preview against millisecond budgets.
// battery: last — a load-heavy browser leg; in a serial run it goes after the rest so it measures a quiet server.
// tests/perf-app.test.js: HARDEN-2 item 2. The app's own speed budgets, on an
// org the size of a real customer's: 2,000 people and 10,000 gifts (SCALE-1's
// seeder, scripts/load/seed-many.js, for one org), on a desktop and on a phone.
//
//   · Home, the first look after sign-in, its right rail included (HOME-4):
//     usable under 1 s on a desktop, under PHONE_MS on a phone (PERF-2: 4.5 s
//     at SWEEP-6, 3.5 s at PERF-3; the 3 s the bar asks is docs/defects.md's);
//     no read the rail needs starts after Home's first paint; Home's first look
//     downloads no more than JS_FIRST_KB of JavaScript (PERF-2's after + 5%);
//     no bundle of Home's reads is asked for twice (app.html's preloader asks
//     for them and the app takes its answers, PERF-2); and the preloader is
//     allowed by vercel.json's CSP (a wrong hash is not an error anyone sees:
//     the browser skips the preloader and Home is a second slower)
//   · PERF-3: Home on a phone a second time (the cache primed, most of her
//     mornings) under WARM_MS; Home's first look downloads no more than
//     FIRST_KB in all (scripts, fonts, styles and its reads); and nothing on
//     it moves as it loads or as a font swaps (CLS under 0.02, cold and warm)
//   · SHIFT-1: the browser's clock is the test's, never the runner's. Every
//     screen opens on Wednesday, September 30 at a pinned UTC hour, and Home on a phone
//     opens at 08:00, 14:00 and 20:00: the greeting's words change with the
//     hour, and CI's morning once wrapped the greeting line and moved everything
//     under it 27 px (CLS 0.139). The worst hour counts. The fixture org's name
//     is the length that wrapped it. SHIFT-2: and once more at 08:00 with the
//     reads that fill Home's header landing after it has painted (lateHeader),
//     which is how CI's slower runner moved Your moves 68 px. The day is the longest real date, which
//     takes two lines on a phone in the serif and in its fallback alike: on a
//     shorter date the two can wrap differently, and a cold phone moves when
//     the serif arrives (docs/history/SHIFT-1.md, left for the next brief).
//   · the Donors list, 100 rows: under 1 s on the server, drawn under 2 s
//   · a donor's profile: drawn under 2 s
//   · the import preview (FIX-55 item 1b), each real-shaped file, in an org of
//     2,000 people with 500 deleted: the first preview under 4 s and each
//     re-read after an answer under 2 s, at prod's database round trip
//     (tests/lib/previewPerfOrg.js). No browser, so it runs before the skip.
//   · PERF-4: the seven main pages (Home, Donors, a big profile, Fundraising,
//     the giving report, Journeys, Settings) each ready under 2 s after a
//     fresh sign-in by the app's page-ready mark, on a walk-sized org (1,000
//     people), strict on CI too (tests/lib/pageReadyLeg.js)
//   · SPEED-2: the merge of a typical pair, and the side-by-side screen before
//     it, each under 2 s at prod's round trip, in at most 60 statements
//     (tests/lib/mergeSpeedLeg.js); and a 1,000-row gift file previews under
//     3 s, first read and re-read (tests/lib/previewThousandLeg.js). No browser.
//   · NUMBERS-4: the 25,000-person workbook (messy-25k) imports whole in under
//     2 minutes (tests/lib/workbookImportLeg.js; PERF-2: over 15). No browser.
//
// THE MACHINES. A phone is tests/lib/phone.js's (Moto G Power: DevTools slow
// 4G, a CPU slowdown calibrated to this machine). A desktop is Lighthouse's desktop: 1350×940, CPU
// 1x, 40 ms round trip, 10 Mbps. Fresh browser and no cache for every run; each
// number is the median of PERF_RUNS (default 3).
//
// USABLE. The thing that means "this screen" is on the page (rows, the
// profile's rail, Home's own blocks), and the later of: its last long task,
// its Largest Contentful Paint, and the network going quiet as Lighthouse's
// Time to Interactive defines it (no more than two requests in flight).
//
// The fixture org is this file's own (org_perfapp); it never names the demo.
// Run by tests/perf-app.test.js. A browser leg.
"use strict";
const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");
const { ok, summary, q, closeDb, api, login, BASE, browserLegOrSkip, importWorkSettled } = require("./helpers");
const { workbookImportLeg } = require("./lib/workbookImportLeg");
const PREVIEW = require("./lib/previewPerfOrg");
const timed = require("./lib/budget").withinBudget(ok);

const ROOT = path.join(__dirname, "..");
const { DIST } = require("./lib/dist");   // CI-2: this shard's dist
const APP = process.env.APP_URL || "http://localhost:4173";
const PW = path.join(process.env.PLAYWRIGHT_DIR || (process.env.HOME + "/steward-qa"), "node_modules", "playwright");
// PERF-2: Home on a phone, and the JavaScript its first look downloads (bytes,
// so strict everywhere; the milliseconds warn in CI, tests/lib/budget.js).
const PHONE_MS = 3580;   // PERF-3 measured 3,480 ms + 0.1 s, so it cannot regress (PERF-2 3,537; main 3,840 at PERF-3's start); the bar is 3 s, docs/defects.md
const JS_FIRST_KB = 260;   // SPLIT-6: +5 KB. Home (components/Dashboard.jsx) is its own chunk now, so a first load on any other page (a /donors link: 776 -> 510 KB) downloads none of it; Home's first look carries the price: the glue between App's chunk and Home's (App 96.6 -> 48.8 + Dashboard 51.4) and two more files. Measured on one machine against origin/main 187dbfa: main 255, SPLIT-6 260. To confirm with Jonathan.
// Before SPLIT-6: const JS_FIRST_KB = 255;   // NAV-2: +1 KB on top of SAFE-EDIT-1 (both measured against 7c28403). About 320 bytes gzipped: Major Gifts' place on the rail decides where its links open, the effect that moves an open /app/majorgifts into Fundraising, and the menu read again when a tab comes back into view (App 88,138 -> 88,350), this build's What's new entry (changelog 65,360 -> 65,466), main 18,012 -> 18,014; the entries' sentences went to a lazy file (lib/navPurpose.js). The runner measured 254 on PR #559 twice, with main on 253's edge. To confirm with Jonathan.
// Before NAV-2: const JS_FIRST_KB = 254;   // SAFE-EDIT-1: +1 KB. Against origin/main's own build (7c28403, on 253's edge), Home's first look gains about 440 bytes gzipped after trimming: App's navigateTo asks before an unsaved edit is left (App +322) and this build's What's new entry (changelog +122). The confirm dialog loads only when something is unsaved (lib/dirtyGuard.js) and the profile forms' hooks moved to lib/formDirty.js; the first cut read 256 on the runner (PR #562). Measured locally on the same machine: main 253, branch 254; FIRST_KB still fits 325. To confirm with Jonathan.
// Before SAFE-EDIT-1: const JS_FIRST_KB = 253;   // ANALYTICS-1: +1 KB. PostHog itself (125 KB gzipped) never loads on the first look: lib/analyticsDoor.js, a queue, fetches it 3 s after load and only on www/apex. What does ride the first look, against origin/main's own build (82f99bd): the door and main.jsx's three calls (main 17,732 -> 17,985), the event calls in App (+103), the gift dialog (+87), the thank-you card (+51) and this build's What's new entry (changelog 64,665 -> 64,761), about 600 bytes gzipped after moving the filters, config and route watching into the lazy chunk (the first cut read 255). Measured locally on the same machine: main 251, branch 253. To confirm with Jonathan.
// Before ANALYTICS-1: const JS_FIRST_KB = 252;   // NUMBERS-9: +1 KB on top of FRESH-3: Home's thank-you card's backlog line, the donor list's refund words and this build's What's new entry (shortened); the runner measured 251 on PR #552 before FRESH-3 merged. To confirm with Jonathan.
// Before NUMBERS-9: const JS_FIRST_KB = 251;   // FRESH-3: +1 KB. Against origin/main's own build (c2e96c9), Home's first look gains 416 bytes gzipped after trimming: a tab keeps its org and offers "Reload to follow, or stay here", and a 401 on a token another tab replaced asks again instead of signing both tabs out (lib/orgBinding.js and api.js in stagingStrip 68,245 -> 68,496; main 17,638 -> 17,693), and this build's What's new entry (changelog 64,044 -> 64,154). The runner measured 251 on PR #550 with main on 250's edge. To confirm with Jonathan.
// Before FRESH-3: const JS_FIRST_KB = 250;   // CAMPAIGN-2: +1 KB. Against origin/main's own build (011c53a), Home's first look gains 86 bytes gzipped after trimming (this build's What's new entry: changelog 61,197 -> 61,284; the phone takeover under the staging strip: shared 24,725 -> 24,740; App 87,539 -> 87,525, main 17,400 -> 17,398), with main on 249's edge after main-fix #523; the runner measured 250 on PR #530 at +166 bytes, before trimming. To confirm with Jonathan.
// Before CAMPAIGN-2: const JS_FIRST_KB = 249;   // main-fix after SENDS-3 (#517): +1 KB. Against its parent's own build (ebd9f87), Home's first look gains 103 bytes gzipped (main 16,830 -> 16,854, App 87,326 -> 87,354, stagingStrip 68,015 -> 68,066), with main on 248's edge after PERF-5; the runner then measured 249 on main's code for three unrelated PRs (#516, #518, #520). To confirm with Jonathan.
// Before this main-fix: const JS_FIRST_KB = 248;   // PERF-5: -1 KB, back under ATLAS-9's raise. What's new's panel left the shell with its entries (components/WhatsNewPanel.jsx, loaded on click) and the dot reads a build-time id: App -335 bytes gzipped against bd4d2e8's own build (87,574 -> 87,239), about twice ATLAS-9's +161.
// Before PERF-5: const JS_FIRST_KB = 249;   // ATLAS-9: +1 KB. Against origin/main's own build (2987f7e, THANKS-1 on 248's edge), Home's first look gains 161 bytes gzipped: this build's What's new entry (changelog chunk 58,347 -> 58,472) and the Home Thread's reading-off line (App 87,526 -> 87,562; the words come from GET /ask/guided, not the bundle). The runner measured 249 twice on PR #503 (after trimming from +370). Confirmed by Jonathan, 24 Nov.
// Before ATLAS-9: const JS_FIRST_KB = 248;   // FLOWS-16: +1 KB. apiFetch shows the route's sentence and never a bare code (lib/errorCodes.js, item 6): +118 bytes gzipped on the entry against origin/main's own build (84,326 -> 84,444), with main on 247's edge; the runner measured 248 on PR #465 (at +659 bytes, before trimming). To confirm with Jonathan.
// Before FLOWS-16: const JS_FIRST_KB = 247;   // PROFILE-SPEED-1: +1 KB. Every page's first reads leave in one request as you click (lib/pageReads.js lists for Events, Communications and Finance; App.jsx navigateTo sends them): +215 bytes gzipped against origin/main's own build (main 16,575 -> 16,734, App 86,360 -> 86,416, Insights 13,947 -> 13,950), with main at 246's edge; the runner measured 247 on PR #446. To confirm with Jonathan.
// Before PROFILE-SPEED-1: const JS_FIRST_KB = 246;   // FLOWS-5: +1 KB. Home's deck resets its snooze form on the next card (Insights.jsx advance) and an empty Thread keeps Plan a follow-up: +44 bytes gzipped against origin/main's own build (App 87,092 -> 87,110, Insights 13,492 -> 13,518), with main already at 245's edge; the runner measured 246 twice on PR #424. To confirm with Jonathan (the NAV-1 raise below was his).
// Before FLOWS-5: const JS_FIRST_KB = 245;   // NAV-1 (menu): +1 KB, the org's menu layer under the person's (lib/navGroups.js personNavLayout), read at boot; the CI runner measured 245 on PR #415 with main at 244's edge (ASKS-1 below). The editor is its own lazy chunk. Approved by Jonathan, 10 Nov.
// Before NAV-1 (menu): const JS_FIRST_KB = 244;   // ASKS-1: +1 KB, the Major Gifts rail entry, its routing (lib/majorGiftsTab.js) and its access check (lib/majorGiftsAccess.js, split out of lib/majorGifts.js so that module stays off the shell): App-*.js 90,229 -> 91,013 bytes gzipped against origin/main's own build; the runner read 244 with main at 243's edge.
// Before ASKS-1: const JS_FIRST_KB = 243;   // TOP100-1: +1 KB, Home's Thread marking a due Top 100 touch with her rank ("#3") and leading with it, and Atlas's line opening a plan-of-care proposal (lib/atlas.js followLink). The Top 100 phrase reader moved server-side to keep it off the shell; the branch measured 243 locally.
// Before TOP100-1:   // LAG-1: +1 KB, the deck's "Updating…" state and the write rules that announce calendar and deck changes (the worker follow itself loads on the first write, lib/catchUp.js); the branch measured 247,083 bytes (241.3 KB) locally and rounded to 242 on the runner.
// ONBOARD-1 (merged after TOP100-1): +74 bytes gzipped on the entry (measured against origin/main's own build: main-*.js 16,342 -> 16,416), the one lazy loader for /start/:token and /imports/:id/verify and their framing guard; main sat on the 242 rounding edge and the branch read 243 on the runner and locally.
// ONBOARD-2 (merged after SCALE-3): +125 bytes gzipped on Home's chunk (App-*.js 89,855 -> 89,983 against origin/main's own build); Getting set up is its own lazy chunk, loaded only for an org in onboarding. Measured 243 locally: within the budget, unchanged.
// Before LAG-1:   // POLISH-6: +2 KB, the one shared date box's loader (LazyDateInput) on the shell; main measured 239 on the same runner, the branch 241.
// Before POLISH-6:   // PERF-3 measured 227 KB + 5%: the moves deck's code (15 KB) is on the first look now, preloaded (PERF-2: 214)
const WARM_MS = 1446;   // PERF-3: Home on a phone a second time, measured 1,314 ms + 10% (main: 1,528)
const FIRST_KB = 335;   // FIX-82: +1 KB. Against origin/main's own build (42875cac9, FIX-80 merged, on 334's edge), Home's first look gains about 255 bytes gzipped after trimming: an off emerald button is drawn as the neutral by one GlobalStyles rule (shared +47), Mark sent / Skip / Undo move the row at the click (Dashboard +121), this build's What's new entry, cut to two sentences (changelog +87). The runner measured 335 on PR #899 before the trim. JS_FIRST_KB unchanged.
// Before FIX-82: const FIRST_KB = 334;   // FIX-77: +1 KB. Against origin/main's own build (ea060ce60, TYPE-1 fonts, on 333's edge), Home's first look gains 245 bytes gzipped after trimming: the bell rings on a gift or import and its money notices open their row on the person (App +122), this build's What's new entry, shortened (changelog +109), main +14. The runner measured 334 on PR #879. JS_FIRST_KB unchanged (258 of 260). To confirm with Jonathan.
// Before FIX-77: const FIRST_KB = 333;   // SPLIT-6: +5 KB, the same 5 KB as JS_FIRST_KB (Home its own chunk). Home's first frame waits for Home's code (main.jsx: App .homeFirst), so the serif face is not fetched ahead of Home on a slow line, as before; without that wait this read 352. Measured on one machine against origin/main 187dbfa: main 328, SPLIT-6 333. To confirm with Jonathan.
// Before SPLIT-6: const FIRST_KB = 328;   // main-fix (7 Dec): +1 KB. No client change: two unrelated PRs on b338c03 (ATLAS-19 #660, HONEST-9 #661) measured 328 from 7 Dec 00:00 UTC while main measured within 327 at 20:34 UTC on 6 Dec; their gzipped JS is byte-identical to main's build (App 96,962, AskPanel 5,398, every chunk the same size), so the extra bytes are a first-look response that grew with the date, on 327's edge since SAFE-3. To confirm with Jonathan.
// Before this main-fix: const FIRST_KB = 327;   // SAFE-3: +1 KB. Against origin/main's own build (a353a9b), Home's first look gained about 440 bytes gzipped after trimming: signing out in one tab signs out every tab (api.js's 401 door + lib/signedOutTab.js's listener, shared chunk +164), this build's What's new entry (changelog +136, cut from 795 to 420 bytes), Mark all's one Undo toast and the preload map naming the lazy anonymousWords chunk (App +119), main's install line (+20). The runner measured 327 on PR #647, with main on 326's edge. To confirm with Jonathan.
// Before SAFE-3: const FIRST_KB = 326;   // POLISH-15: +1 KB. Against origin/main's own build (0e706e9), Home's first look gained about 375 bytes gzipped before trimming: the shared dialog's click-outside and Escape leave an open time or date picker's list to close first (shared +173, lib/pickerFocus.js), the top bar lists every whole-word name match (App +118) and this build's What's new entry (changelog +84); the picker check and the entry were then cut down. JS_FIRST_KB holds (254 of 255). The runner measured 326 on PR #566 twice, with main on 325's edge. To confirm with Jonathan.
// Before POLISH-15: const FIRST_KB = 325;   // POLISH-14: +1 KB. Against origin/main's own build (d97cec0), Home's first look gains about 315 bytes gzipped after trimming: Home's retention tile says "so far this fiscal year" with last fiscal year's whole year beside it, and the Thread, calls and heading read the org's day (App 88,154 -> 88,358), this build's What's new entry (changelog 65,487 -> 65,592), main 18,046 -> 18,052; the role table left shared/viewOnly.js for shared/roleCan.js (-612). JS_FIRST_KB holds. The runner measured 325 on PR #561 twice, with main on 324's edge. To confirm with Jonathan.
// Before POLISH-14: const FIRST_KB = 324;   // ANALYTICS-1: +1 KB, the same bytes as JS_FIRST_KB above; measured locally main 322, branch 324. To confirm with Jonathan.
// Before ANALYTICS-1: const FIRST_KB = 323;   // NUMBERS-9: +1 KB, the same additions (322 measured on PR #552 before FRESH-3). To confirm with Jonathan.
// Before NUMBERS-9: const FIRST_KB = 322;   // FRESH-3: +1 KB, the same 416 bytes gzipped as JS_FIRST_KB above; the runner measured 322 in all on PR #550. To confirm with Jonathan.
// Before FRESH-3: const FIRST_KB = 321;   // BUILDER-3: +1 KB. Against origin/main's own build (99ccbfd), Home's first look gains about 330 bytes gzipped after trimming: the bell's line for a comment that mentions you (App 87,666 -> 87,809), the review page's route (main 17,534 -> 17,595, its page a lazy chunk), this build's What's new entry (changelog), and the silent tables (changeTopics); the runner measured 321 on PR #537. JS_FIRST_KB still fits 250. To confirm with Jonathan.
// Before BUILDER-3: const FIRST_KB = 320;   // FRESH-1: +1 KB. A chunk gone with a deploy reopens the page once (lib/chunkReload.js, on the entry because it must run when a chunk cannot load), and the error boundaries hand it the error: main-*.js 16,871 -> 17,431, shared 24,613 -> 24,698, App 87,339 -> 87,345, this build's What's new entry 60,251 -> 60,356 bytes gzipped, against origin/main's own build (739d48c). JS_FIRST_KB still fits 249 after main-fix #523; the runner measured 320 in all on PR #520. To confirm with Jonathan.
// Before FRESH-1: const FIRST_KB = 319;   // SCALE-6: +1 KB, every write announces what it changed (lib/changes.js: rules for drift and plan-step done, journey apply, a restored record, Home owner assignment, relationships, gift attribution, Fundraising campaigns, W-1112-Volunteers-01X): the stagingStrip chunk that carries changes.js +217 bytes gzipped, and this build's What's new entry +98, against origin/main's own build (6c28ce3). The busy retry (lib/busyRetry.js) loads only on a busy answer and the entry shrank 14 bytes. The runner measured 319.
// Before SCALE-6: const FIRST_KB = 318;   // FLOWS-15: +1 KB, the gift dialog Home preloads now shows the one Restricted badge (W-1116-Finance-28): FundName chunk +393 bytes gzipped, giftWords +61, RecordGiftDialog +109, this build's changelog entry +51, against origin/main's own build; the runner measured 318.
// Before FLOWS-15: const FIRST_KB = 317;   // SALES-3: +1 KB, the lazy loader for /quote/:token on the entry: +55 bytes gzipped (main-*.js 16,552 -> 16,607) and +2 on Home's chunk (App-*.js 86,600 -> 86,602), against origin/main's own build. Main sat at 316 on the rounding edge; the runner measured 317 twice.
// Before SALES-3: const FIRST_KB = 316;   // FLOWS-5: +1 KB, the same bytes as JS_FIRST_KB's line above; the runner measured 316.
// Before FLOWS-5: const FIRST_KB = 315;   // NAV-1 (menu): +1 KB, the same bytes as JS_FIRST_KB's line above (the org's layer rides on /me/nav-layout: no new request). The runner measured 315.
// Before NAV-1 (menu): const FIRST_KB = 314;   // ASKS-1: +1 KB, the same bytes as JS_FIRST_KB's line above (an admin's first look asks nothing new: the access check skips GET /me for an admin).
// Before ASKS-1: const FIRST_KB = 313;   // FLOWS-4: +1 KB on POLISH-8's 312, the top bar's same-name type chip and its Settings → Trash entry (the search ships with the shell); the runner measured 312 for FLOWS-4 alone. JS_FIRST_KB unchanged.
// Before FLOWS-4:   // POLISH-6: +2 KB with JS_FIRST_KB above. POLISH-8: +1 KB. Main measured 311 KB (on the bar); the brief's Home items (the greeting in the org's hour, each goal tile's period, Keep dropping at once) add about 0.6 KB gzipped, measured 312. JS_FIRST_KB is unchanged.
// Before POLISH-6:   // PERF-3: every byte of Home's first look, measured 294 KB + 5% (main: 314)
const CLS_DESKTOP_MAX = 0.05;   // PERF-4: Home on a desktop, worst of the runs (main: 0)
const CLS_MAX = 0.02;   // PERF-3: main moved 0.49 of the phone's screen (the deck after its stand-in); now 0
// SHIFT-1: a made-up name that, with "Good morning, Load", fits Home's greeting
// line on a 412 px phone at first paint (312 of 326 px) but not once the Edit
// button narrows the column (292 px): on main that wrapped the line, 27 px.
const ORG = { id: "org_perfapp", slug: "perfapp", name: "Riverbend Food Collective", tier: "medium", n: 1, donors: 2000, gifts: 10000, interactions: 4000, tasks: 60, subs: 20, users: 2 };
const RUNS = Number(process.env.PERF_RUNS || 3);
// SHIFT-1: the clock every screen opens at (UTC), and the hours Home's phone
// leg is held to: morning, afternoon, evening, each its own greeting.
const DAY = "2026-09-30", HOURS = [8, 14, 20];
const at = h => new Date(`${DAY}T${String(h).padStart(2, "0")}:00:00Z`);
const BUDGET = { homeDesktop: 1000, homePhone: PHONE_MS, listServer: 1000, listDraw: 2000, profile: 2000 };
const DESKTOP = {
  ctx: { viewport: { width: 1350, height: 940 }, deviceScaleFactor: 1 },
  net: { offline: false, latency: 40, downloadThroughput: (10240 * 1024) / 8, uploadThroughput: (10240 * 1024) / 8 }, cpu: 1,
};
const { watch: openPage } = require("./lib/openPage");
const { slow, again: visitAgain } = require("./lib/slowedNetwork");
const { PHONE: PHONE_CTX, SLOW_4G, cpuRate } = require("./lib/phone");
const PHONE = { ctx: PHONE_CTX, net: SLOW_4G, cpu: 4 };   // cpu set from cpuRate() before the first screen
const median = xs => xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)];

async function seed() {
  // Drop this file's own org and rebuild it from the fixed seed.
  const tabs = (await q(`SELECT table_name FROM information_schema.columns
     WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.table_name);
  await q("SET session_replication_role = replica");
  for (const t of tabs) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG.id]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id=$1`, [ORG.id]);
  await q("SET session_replication_role = origin");
  const seedMany = require("../scripts/load/seed-many.js");
  await seedMany.seedOrg(ORG, bcrypt.hashSync("loadtest1234", 8));
  for (const t of ["donors", "gifts", "interactions", "tasks"]) await seedMany.pool.query(`ANALYZE ${t}`);   // FIX-70: one at a time; together they hold one table while waiting for the next, and deadlock with the boot's index builds
  await seedMany.pool.end();
}

// One screen in one fresh browser. `ready` is the element that means this
// screen is on the page; `rows` (optional) how many of it must be there.
const measure = (...a) => visitAgain(() => measureOnce(...a), `${a[3]}, ${a[1] === PHONE ? "phone" : "desktop"}`);
async function measureOnce(browser, machine, auth, url, ready, rows = 1, { warm = false, hour = 14, late = false, lateDeck = false, deckMoves = null } = {}) {
  // lateDeck: true holds the deck's read 1.3 s (desktop); a number holds it that long.
  const ctx = await browser.newContext({ ...machine.ctx, serviceWorkers: "block", timezoneId: "UTC" });
  // SHIFT-1: the page's clock starts at the pinned hour and keeps ticking. Not
  // Playwright's clock.setFixedTime: a Date that never moves slowed the warm
  // visit by 0.8 s and hid the network going quiet. Only Date moves; timers
  // and performance.now() are the browser's own.
  await ctx.addInitScript(t => {
    const R = Date, off = t - R.now(), now = () => R.now() + off;
    window.Date = new Proxy(R, { construct: (c, a, nt) => Reflect.construct(c, a.length ? a : [now()], nt),
      apply: () => new R(now()).toString(), get: (c, k) => (k === "now" ? now : Reflect.get(c, k)) });
  }, at(hour).getTime());
  await ctx.addInitScript(([t, u, o, sel, n]) => {
    localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o);
    window.__perf = { lcp: 0, longEnd: 0, readyAt: 0, cls: 0, shifts: [] };
    const look = () => { if (!window.__perf.readyAt && document.querySelectorAll(sel).length >= n) window.__perf.readyAt = performance.now(); };
    new MutationObserver(look).observe(document, { childList: true, subtree: true });
    try {
      new PerformanceObserver(l => { for (const e of l.getEntries()) window.__perf.lcp = e.renderTime || e.loadTime || e.startTime; })
        .observe({ type: "largest-contentful-paint", buffered: true });
      new PerformanceObserver(l => { for (const e of l.getEntries()) window.__perf.longEnd = Math.max(window.__perf.longEnd, e.startTime + e.duration); })
        .observe({ type: "longtask", buffered: true });
      // NUMBERS-5, SHIFT-1: each shift that counts keeps what moved and by how
      // much, so a red CLS names the element instead of just a number.
      const what = el => !el ? "?" : el.getAttribute("data-testid") || el.getAttribute("aria-label")
        || `${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? "." + el.className.split(" ")[0] : ""} "${(el.innerText || el.textContent || "").trim().slice(0, 40)}"`;
      new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) {
        window.__perf.cls += e.value;
        if (e.value >= 0.005) window.__perf.shifts.push(`${Math.round(e.startTime)} ms, ${e.value.toFixed(3)}: ` + (e.sources || []).slice(0, 3).map(x => {
          const el = x.node && (x.node.nodeType === 1 ? x.node : x.node.parentElement), p = x.previousRect, c = x.currentRect;
          return `${what(el)} y ${Math.round(p.y)}→${Math.round(c.y)}, h ${Math.round(p.height)}→${Math.round(c.height)}`;
        }).join("; "));
      } })
        .observe({ type: "layout-shift", buffered: true });
    } catch { /* nothing to observe */ }
  }, [auth.token, JSON.stringify(auth.user), JSON.stringify(auth.org), ready, rows]);
  const page = await ctx.newPage();
  const go = openPage(page, { app: APP, base: BASE });
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Network.enable");
  // PERF-3: warm is the second visit: the first, unthrottled, fills the cache.
  if (warm) {
    await go(url, { waitUntil: "load", timeout: 60000 }, "filling the cache");
    await page.waitForFunction(([sel, n]) => document.querySelectorAll(sel).length >= n, [ready, rows], { timeout: 45000 }).catch(() => {});
    await page.waitForLoadState("networkidle", { timeout: 45000 }).catch(() => {});
    await page.goto("about:blank");
  } else await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  const stop = await slow(cdp, machine.net);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: machine.cpu });
  let js = 0, bytes = 0, requests = 0;
  const done = [];   // PERF-2: [type, bytes, ms after navigation] for each response
  // FIX-72b: the serif face (18 KB) is asked for when Home draws, and lands within some 20 ms of the moment the screen is
  // ready, so it was in the count or out of it by luck (329 or 348 KB, the same build). The bar guards against a face
  // fetched AHEAD of Home (SPLIT-6: 352), so a font asked for once Home's own code is in is Home's drawing, not counted.
  const asked = new Map(); let homeCodeIn = Infinity;
  const types = new Map(), apiUrls = [], fail5xx = [], sent = [], scripts = [];   // PERF-5: every script URL the visit loaded
  // HOME-4: when each request to the API left, against the page's own clock.
  let navAt = null;
  cdp.on("Network.requestWillBeSent", e => {
    if (navAt == null && e.type === "Document") navAt = e.timestamp;
    asked.set(e.requestId, { url: e.request.url, at: e.timestamp });
    if (e.request.url.startsWith(BASE) && navAt != null) sent.push({ url: e.request.url, method: e.request.method, at: Math.round((e.timestamp - navAt) * 1000) });
  });
  cdp.on("Network.responseReceived", e => {
    types.set(e.requestId, e.type);
    if (e.type === "Script") scripts.push(e.response.url);
    // The AI stream answers 5xx on a server with no model key (the scratch
    // stack); that is the AI switch's business, not this file's.
    if (e.response.status >= 500 && !/\/ai\/stream/.test(e.response.url)) fail5xx.push(e.response.url);
    if (e.response.url.startsWith(BASE)) apiUrls.push(e.response.url);
  });
  cdp.on("Network.loadingFinished", e => {
    requests++; bytes += e.encodedDataLength; if (types.get(e.requestId) === "Script") js += e.encodedDataLength;
    const q = asked.get(e.requestId) || {};
    if (/\/assets\/Dashboard-[^/]*\.js/.test(q.url || "")) homeCodeIn = Math.min(homeCodeIn, e.timestamp);
    if (navAt != null) done.push([types.get(e.requestId), e.encodedDataLength, (e.timestamp - navAt) * 1000, types.get(e.requestId) === "Font" && q.at > homeCodeIn, q.url || ""]);
  });
  const errors = [];
  page.on("pageerror", e => errors.push(String(e.message || e)));
  if (late) await lateHeader(page);
  const hold = lateDeck === true ? 1300 : lateDeck || 0;
  if (deckMoves != null) await deckOf(page, deckMoves, hold);   // MOPUP-3: the deck cut to n moves, held as lateDeck says
  else if (lateDeck) await lateMovesDeck(page, hold);
  await go(url, { waitUntil: "load", timeout: 60000 }, `${machine === PHONE ? "phone" : "desktop"}${warm ? ", second visit" : ""}`);
  await page.waitForFunction(([sel, n]) => document.querySelectorAll(sel).length >= n, [ready, rows], { timeout: 45000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 45000 }).catch(() => {});
  await page.waitForTimeout(300);
  // MOPUP-3: a read held in a route handler does not keep "networkidle" open,
  // so these legs wait for the held answer to be drawn, then a moment more. HOME-7: what it draws on Home is this week's
  // five, or the deck itself for nobody to call (CI-SPEED-2: this waited thirty seconds a visit for a deck Home no longer has).
  if (deckMoves != null) {
    await page.waitForFunction(() => { const five = document.querySelector('[data-testid="home-five"]'); return document.querySelector(".moves-deck") || (five && !/Reading your donors/.test(five.innerText)); }, null, { timeout: 30000 });
    await page.waitForTimeout(800);
  }
  // When the network went quiet, as Lighthouse's Time to Interactive defines
  // it: from then on no more than two requests are in flight (one trailing
  // beacon, such as "these cards were seen", is not a page still loading).
  const r = await page.evaluate(() => {
    const rs = performance.getEntriesByType("resource").map(e => [e.startTime, e.responseEnd]);
    let quiet = 0;
    for (const [, end] of rs) if (rs.filter(([s, e]) => s < end && e >= end).length >= 3) quiet = Math.max(quiet, end);
    const fcp = (performance.getEntriesByName("first-contentful-paint")[0] || {}).startTime || 0;
    // FIX-78: Home's photo, which now comes with the greeting (at low priority), is counted on its own line, not in firstKB.
    // FIX-93: the photo, not the blurred copy drawn before it (PHOTO-1). The first <img> is the copy while it is still up, so on a
    // slow runner the photo was counted in firstKB after all: 318 KB, or 363 when it landed just before the screen was ready.
    const wall = document.querySelector('[data-testid="home-wallpaper"] img:not(.home-wall-blur)');
    return { ...window.__perf, netQuiet: quiet, fcp, wallSrc: wall ? wall.src : "" };
  });
  const out = {
    ready: !!r.readyAt, readyAt: Math.round(r.readyAt), lcp: Math.round(r.lcp), longEnd: Math.round(r.longEnd), net: Math.round(r.netQuiet || 0),
    jsKB: Math.round(js / 1024), totalKB: Math.round(bytes / 1024), requests, errors, fail5xx, apiUrls, scripts,
    fcp: Math.round(r.fcp || 0), sent, cls: Math.round((r.cls || 0) * 1000) / 1000, shifts: r.shifts || [],
    // PERF-2: the JavaScript in by the time the screen was there, and any bundle asked for twice
    jsFirstKB: Math.round(done.filter(([t, , at]) => t === "Script" && r.readyAt && at <= r.readyAt + 50).reduce((n, [, b]) => n + b, 0) / 1024),
    // PERF-3: every byte in by then: the document, scripts, styles, fonts and reads
    // FIX-78: but not Home's photo. The bar is the code, fonts and reads Home's first look waits for; the photo is asked for at
    // low priority beside them so it is on screen with the greeting (about 47 KB at a phone's width, 334 -> 381 on PR #886).
    firstKB: Math.round(done.filter(([, , at, homeDrew, url]) => !homeDrew && !(r.wallSrc && url === r.wallSrc) && r.readyAt && at <= r.readyAt + 50).reduce((n, [, b]) => n + b, 0) / 1024),
    photoKB: Math.round(done.filter(([, , , , url]) => r.wallSrc && url === r.wallSrc).reduce((n, [, b]) => n + b, 0) / 1024),
    // PIPE-2: asked for at all, however late it lands. A link switched off with `disabled` alone was still fetched by Chrome, after
    // this file's cut-off, and read as 11 KB saved.
    siteCss: [...asked.values()].map(x => x.url).filter(u => SITE_CSS && u.endsWith(SITE_CSS)),
    // PIPE-2: what firstKB is made of, biggest first (PERF_LIST=1 prints it): where a build looks for bytes to trim
    first: done.filter(([, , at, homeDrew, url]) => !homeDrew && !(r.wallSrc && url === r.wallSrc) && r.readyAt && at <= r.readyAt + 50).map(([type, b, , , url]) => ({ type, kb: Math.round(b / 102.4) / 10, url })).sort((a, b) => b.kb - a.kb),
    twice: sent.filter(x => x.method === "GET" && /\/home\/bundle\?/.test(x.url)).flatMap(x => new URL(x.url).searchParams.getAll("p")).filter((p, i, a) => a.indexOf(p) !== i),
  };
  out.stood = await stop();
  out.usable = r.readyAt ? Math.max(out.readyAt, out.longEnd, out.lcp, Math.round(r.netQuiet || 0)) : 0;
  // MOPUP-2: a held read can still be in flight here; closing under it threw
  // route.fetch ECONNRESET and crashed the run. Let the handlers finish first.
  await page.unrouteAll({ behavior: "wait" }).catch(() => {});
  await ctx.close();
  return out;
}

// SHIFT-2: CI's slower runner, on this page's terms. The reads that fill Home's
// header land after Home has painted: its lead (Ask's suggestions) misses the
// first bundle and comes alone LATE_MS later, and the agent's line, which is
// always set after the first paint, has words (this org has no drafts, so on
// its own it says nothing). On main the suggestions then arrived as a 68 px
// row on a phone and pushed Your moves down (CLS 0.045, CI's own number).
// The rail's checklist is a new org's, so the setup card is tested too.
const LATE_MS = 1500;
// FEEL-1: the moves deck's own read (/insights?view=deck) answering late, as a
// cold server or CI's runner makes it. On main the deck landed 1,200 px tall
// above the Thread and pushed it out of view (desktop CLS 0.201 at ~1.5 s).
const DESKTOP_LATE_RUNS = 10;
const PHONE_LATE_DECK_MS = 3000;   // MOPUP-2
// MOPUP-3: held 6 s, so what sits under the deck is drawn before it lands
// (at 3 s a throttled phone has not drawn it yet, and nothing can move).
const DECK_SIZES = [0, 1, 8], DECK_SIZE_RUNS = 3, DECK_SIZE_HOLD_MS = 6000;
// MOPUP-2: a held route whose page is closing gives up quietly; any other
// failure lets the request through unchanged, so the leg measures, never crashes.
const settled = h => async r => { try { await h(r); } catch { await r.fallback().catch(() => {}); } };
async function lateMovesDeck(page, ms = 1300) {
  // HOME-7: Home's first read is this week's five (/home/five); the deck is its See all
  await page.route(u => u.href.startsWith(BASE) && /insights\?view=deck|\/home\/five/.test(decodeURIComponent(u.href)), settled(async r => {
    await new Promise(x => setTimeout(x, ms));
    await r.continue();
  }));
}
// MOPUP-3: the deck holding `n` moves (0, 1 or 8: a new org's, a short one,
// a full one), and GET /org (alone or in the boot bundle) saying so, as the
// server's own deck_moves does. The fixture org's own deck is cut to n, so the
// card drawn is a real one. On main the phone's 1,200 px stand-in was taller
// than a short deck, and what sat under it jumped up once when the deck landed.
async function deckOf(page, n, holdMs = 0) {
  const cut = b => {
    if (b && Array.isArray(b.open)) { b.open = b.open.slice(0, n); b.done = []; b.allDone = false; }   // HOME-7: this week's five
    const d = b && b.deck;
    if (!d || !Array.isArray(d.tabs)) return b;
    let left = n;
    d.tabs = d.tabs.map(t => {
      const k = Math.min(left, t.count || 0, (t.moves || []).length || 0);
      left -= k;
      return { ...t, count: k, carried: k, moves: (t.moves || []).slice(0, k) };
    });
    if (d.seen) d.seen = d.seen.slice(0, n);
    // HOME-7: the five hold at most n people too (a new org's five is none)
    if (b && Array.isArray(b.open)) { b.open = b.open.slice(0, n); b.done = []; b.allDone = false; }
    // a new org's deck: nobody drifting yet, so the deck is as short as it gets
    if (d.drift) d.drift = { ...d.drift, count: 0, people: [] };
    return b;
  };
  await page.route(u => u.href.startsWith(BASE) && /insights\?view=deck|\/home\/five/.test(decodeURIComponent(u.href)), settled(async r => {
    // held here, not by lateMovesDeck: its continue() would skip this rewrite
    const [res] = await Promise.all([r.fetch(), new Promise(x => setTimeout(x, holdMs))]);
    const j = await res.json();
    // alone, or inside the boot bundle (GET /home/bundle?p=/insights?view=deck)
    for (const k of Object.keys(j)) if (/^\/insights\?view=deck|^\/home\/five/.test(k) && j[k] && j[k].body) cut(j[k].body);
    await r.fulfill({ response: res, body: JSON.stringify(cut(j)) });
  }));
  await page.route(u => u.href.startsWith(BASE + "/org") && new URL(u.href).pathname === "/org", settled(async r => {
    const res = await r.fetch();
    await r.fulfill({ response: res, body: JSON.stringify({ ...(await res.json()), deckMoves: n }) });
  }));
  await page.route(u => u.href.startsWith(BASE + "/home/bundle") && u.searchParams.getAll("p").includes("/org"), settled(async r => {
    const res = await r.fetch();
    const b = await res.json();
    if (b["/org"] && b["/org"].body) b["/org"].body.deckMoves = n;
    await r.fulfill({ response: res, body: JSON.stringify(b) });
  }));
}
const LATE_LINE = "Steward did 3 things for you yesterday, and 2 drafts are waiting for you.";
async function lateHeader(page) {
  await page.route(u => u.href.startsWith(BASE + "/home/bundle") && u.searchParams.getAll("p").includes("/home/lead"), settled(async r => {
    const res = await r.fetch();
    const b = await res.json();
    b["/home/lead"] = { status: 503 };
    if (b["/agent/daily-line"] && b["/agent/daily-line"].body) b["/agent/daily-line"].body.line = LATE_LINE;
    await r.fulfill({ response: res, body: JSON.stringify(b) });
  }));
  await page.route(u => u.href.startsWith(BASE + "/home/lead"), settled(async r => { await new Promise(z => setTimeout(z, LATE_MS)); await r.continue(); }));
  // And the rail's checklist is a new org's (fewer than three steps done):
  // on main its card, read after the first paint, came in above Your moves.
  await page.route(u => u.href.startsWith(BASE + "/home/bundle") && u.searchParams.getAll("p").includes("/org/setup-status"), settled(async r => {
    const res = await r.fetch();
    const b = await res.json();
    const st = b["/org/setup-status"] && b["/org/setup-status"].body;
    if (st && Array.isArray(st.items)) {
      for (const it of st.items) if (it.key !== "donors") it.done = false;
      Object.assign(st, { complete: false, cardState: null, doneCount: st.items.filter(i => i.done).length });
    }
    await r.fulfill({ response: res, body: JSON.stringify(b) });
  }));
}

// LOAD-1 · A PROFILE OPENS IN TWO REQUESTS. Donors drawn and quiet, then one
// click on the first person: every API request from the click on, and how
// many left before the profile's first answers came back (its status, or the
// above-the-fold bundle). On main it was 46, all before.
const PROFILE_OPEN_WAIT_MS = 4000;
async function profileOpen(browser, auth) {
  const ctx = await browser.newContext({ ...DESKTOP.ctx, serviceWorkers: "block", timezoneId: "UTC" });
  await ctx.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
    [auth.token, JSON.stringify(auth.user), JSON.stringify(auth.org)]);
  const page = await ctx.newPage();
  await openPage(page, { app: APP, base: BASE })("/donors", { waitUntil: "networkidle", timeout: 60000 }, "before opening a profile");
  await page.locator('[data-testid="dir-table"] [data-testid="person-mark"]').first().waitFor({ timeout: 30000 });
  const seen = [];
  let painted = null;
  page.on("request", r => { if (r.url().startsWith(BASE)) seen.push({ at: performance.now(), path: r.method() + " " + r.url().slice(BASE.length) }); });
  // PROFILE-SPEED-1: the first screen now lands in one answer, /donors/:id/profile.
  page.on("response", r => { if (!painted && /\/donors\/[^/?]+\/(status|bundle|profile)(\?|$)/.test(r.url())) painted = performance.now(); });
  await page.locator('[data-testid="dir-table"] [data-testid="person-mark"]').first().click();
  await page.waitForTimeout(PROFILE_OPEN_WAIT_MS);
  await ctx.close();
  const first = seen.filter(x => painted && x.at <= painted).map(x => x.path.split("?")[0]);
  return { painted: !!painted, firstPaint: first.length, first, all: seen.map(x => x.path.split("?")[0]) };
}

async function measureN(browser, machine, auth, url, ready, rows, opts) {
  const runs = [];
  for (let i = 0; i < RUNS; i++) runs.push(await measure(browser, machine, auth, url, ready, rows, opts));
  const m = { ...runs[0], ready: runs.every(r => r.ready), errors: runs.flatMap(r => r.errors), fail5xx: runs.flatMap(r => r.fail5xx),
    lateRail: runs.flatMap(r => lateRailReads(r)), twice: runs.flatMap(r => r.twice), scripts: runs.flatMap(r => r.scripts), siteCss: runs.flatMap(r => r.siteCss) };
  for (const k of ["usable", "readyAt", "lcp", "longEnd", "net", "jsKB", "jsFirstKB", "firstKB", "photoKB", "totalKB", "requests"]) m[k] = median(runs.map(r => r[k]));
  m.cls = Math.max(...runs.map(r => r.cls));   // PERF-3: the worst run, not the median
  m.shifts = runs.reduce((w, r) => (r.cls > w.cls ? r : w), runs[0]).shifts;   // what moved in that run
  return m;
}

// HOME-4: the rail's reads (client/src/lib/homeReads.js RAIL_READS), read
// from the file so the list is the one the client asks for. A read the rail
// needs that leaves after Home's first paint, alone or inside a bundle, is late.
const RAIL_READS = (() => {
  const src = fs.readFileSync(path.join(ROOT, "client", "src", "lib", "homeReads.js"), "utf8");
  const m = /export const RAIL_READS=\[([^\]]*)\]/.exec(src);
  return m ? [...m[1].matchAll(/"([^"]+)"/g)].map(x => x[1].split("?")[0]) : [];
})();
function lateRailReads(r) {
  const pathsOf = u => {
    const url = new URL(u);
    return url.pathname === "/home/bundle" ? url.searchParams.getAll("p").map(p => p.split("?")[0]) : [url.pathname];
  };
  return r.sent.filter(x => x.at > r.fcp && pathsOf(x.url).some(p => RAIL_READS.includes(p))).map(x => `${x.at}ms > paint ${r.fcp}ms: ${x.url.replace(BASE, "").slice(0, 90)}`);
}

// The import preview's budgets: their own org (org_perfpreview), API only.
async function previewLeg() {
  const XLSX = require(path.join(ROOT, "client", "node_modules", "xlsx"));
  const { token } = await PREVIEW.freshPerfOrg(q, login, "org_perfpreview", "Perf Preview Trust");
  const seeded = await PREVIEW.seedPreviewOrg(q, "org_perfpreview", XLSX);
  ok(`the preview org has 2,000 people, 500 of them deleted`, seeded.people === 2000 && seeded.deleted === 500, seeded);
  await PREVIEW.previewBudgets({ ok, base: BASE, token, XLSX });
  await require("./lib/previewThousandLeg").previewThousandLeg({ ok, q, base: BASE, token, orgId: "org_perfpreview" });   // SPEED-2
}

// PERF-2: app.html's inline preloader is allowed by its hash in vercel.json's
// script CSP. Its text changes with what it does (scripts/prerender.mjs), and
// a hash left behind is no error anyone sees: the browser skips the script.
function preloaderAllowed() {
  const html = fs.readFileSync(path.join(DIST, "app.html"), "utf8");
  const m = /<script data-need="[^"]*"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  const vj = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"));
  const csp = (vj.headers || []).flatMap(h => h.headers || []).filter(h => h.key === "Content-Security-Policy").map(h => h.value).join(" ");
  const hash = m ? "sha256-" + require("crypto").createHash("sha256").update(m[1]).digest("base64") : null;
  ok(`app.html's preloader is allowed by vercel.json's script CSP (${hash || "no preloader"})`, !!hash && csp.includes(`'${hash}'`), hash);
}

// PIPE-2 · THE FIRST LOOK ALONE. `npm run affected` runs this file as PERF_LEG=first-look when client/ changed: Home on
// the phone, three times, held to the same two byte bars the whole file holds it to. No timings are judged, so it is
// about a minute and a laptop's answer is CI's. (#900 and #901 each lost a 40-minute run to 1 KB.)
const FIRST_LOOK = process.env.PERF_LEG === "first-look";
// PIPE-2 item 3 · the last ROOM_KB under either bar is said out loud, for the PR (scripts/ci/room-left.js reads the line).
// The public site's stylesheet, which index.html links and app.html must not download (client/scripts/prerender.mjs).
const SITE_CSS = (() => { try { return (/<link rel="stylesheet"[^>]*href="(\/assets\/[^"]+\.css)"/.exec(fs.readFileSync(path.join(DIST, "index.html"), "utf8")) || [])[1]; } catch { return ""; } })();
// FIX-93: firstKB leaves Home's photo out, so the photo has to have been found; nothing left out by mistake, or counted by mistake.
const photoFound = r => ok(`Home's photo is found and counted on its own line (${r.photoKB} KB)`, r.photoKB > 0, r.photoKB);
const noSiteCss = runs => ok("Home never asks for the public site's stylesheet", !!SITE_CSS && runs.every(r => !r.siteCss.length), { file: SITE_CSS, asked: runs.map(r => r.siteCss.length) });
const ROOM_KB = 3;
const room = homeP => {
  const left = [{ what: "in all", kb: homeP.firstKB, bar: FIRST_KB }, { what: "of JavaScript", kb: homeP.jsFirstKB, bar: JS_FIRST_KB }];
  console.log(`  ROOM ${JSON.stringify({ within: ROOM_KB, left })}`);
  for (const x of left) if (x.kb <= x.bar && x.bar - x.kb < ROOM_KB) console.log(`  WARN  Home's first look is ${x.kb} KB ${x.what} of ${x.bar}: ${x.bar - x.kb} KB left. Load something later before the next build fails here`);
};

(async () => {
  if (!FIRST_LOOK) {
  await previewLeg();
  await require("./lib/mergeSpeedLeg").mergeSpeedLeg({ ok, q, base: BASE, login: require("./helpers").login, freshPerfOrg: PREVIEW.freshPerfOrg });   // SPEED-2
  await workbookImportLeg({ ok, timed, q, login: require("./helpers").login, base: BASE, importWorkSettled });   // the helper (a `login` below shadows it)
  // SCORES-1: an import's one full score pass runs on the queue a moment after
  // its last chunk; the 25k org's pass is done before Home is timed.
  await require("./helpers").drainQueue({ scores: true, timeout: 300000 });
  }
  if (fs.existsSync(path.join(DIST, "app.html"))) preloaderAllowed();
  const why = (() => {
    if (!fs.existsSync(path.join(DIST, "index.html"))) return "client/dist not built (bash scripts/ops/build-local-dist.sh)";
    try { require(PW); } catch { return "Playwright not found (set PLAYWRIGHT_DIR)"; }
    return null;
  })();
  if (browserLegOrSkip(why, "(perf-app)")) { summary(); await closeDb(); return; }
  const t0 = performance.now();
  await seed();
  const [{ d, g }] = await q(`SELECT (SELECT COUNT(*) FROM donors WHERE org_id=$1)::int d, (SELECT COUNT(*) FROM gifts WHERE org_id=$1)::int g`, [ORG.id]);
  ok(`the fixture org has 2,000 people and 10,000 gifts (seeded in ${Math.round((performance.now() - t0) / 1000)} s)`, d === 2000 && g === 10000, { d, g });
  const login = await api("POST", "/auth/login", null, { email: `admin@${ORG.slug}.load`, password: "loadtest1234" });
  ok("the fixture admin signs in", login.status === 200 && !!login.body.token, login.status);
  const auth = { token: login.body.token, user: login.body.user, org: login.body.org };
  const [top] = await q(`SELECT id FROM donors WHERE org_id=$1 ORDER BY gift_count DESC, id LIMIT 1`, [ORG.id]);

  const { chromium } = require(PW);
  const browser = await chromium.launch();
  const cal = await cpuRate(browser);
  PHONE.cpu = cal.rate;
  console.log(`  phone CPU slowdown ${PHONE.cpu}x (this machine's benchmark ${cal.score == null ? "not run: PERF_CPU" : cal.score})`);
  // Home's own blocks, whatever INSIGHTS-1 or a later build draws there.
  // HOME-4: Home is usable when the rail is drawn whole, not before.
  const HOME_READY = process.env.PERF_HOME_READY || '[data-testid="home-rail"][data-ready="1"]';
  if (FIRST_LOOK) {
    let m = await measureN(browser, PHONE, auth, "/dashboard", HOME_READY, 1, { hour: HOURS[0] });
    if (m.firstKB > FIRST_KB || m.jsFirstKB > JS_FIRST_KB) m = await measureN(browser, PHONE, auth, "/dashboard", HOME_READY, 1, { hour: HOURS[0] });   // FLAKE-1: over it twice is over it
    if (process.env.PERF_LIST) for (const x of m.first) console.log(`   ${String(x.kb).padStart(6)} KB  ${x.type.padEnd(10)} ${x.url.replace(APP, "").replace(BASE, "").slice(0, 150)}`);
    await browser.close();
    ok("Home on a phone draws with no error and no 5xx", m.ready && !m.errors.length && !m.fail5xx.length, { errors: m.errors.slice(0, 3), fail5xx: m.fail5xx.slice(0, 3) });
    ok(`Home's first look downloads at most ${JS_FIRST_KB} KB of JavaScript on a phone (${m.jsFirstKB} KB)`, m.jsFirstKB > 0 && m.jsFirstKB <= JS_FIRST_KB, m.jsFirstKB);
    ok(`Home's first look downloads at most ${FIRST_KB} KB in all on a phone (${m.firstKB} KB)`, m.firstKB > 0 && m.firstKB <= FIRST_KB, m.firstKB);
    photoFound(m);
    noSiteCss([m]);
    ok("Home asks for none of its bundled reads twice", !m.twice.length, m.twice.slice(0, 3));
    room(m);
    summary();
    await closeDb();
    return;
  }
  const homeD = await measureN(browser, DESKTOP, auth, "/dashboard", HOME_READY);
  const homeDL = [];
  for (let i = 0; i < DESKTOP_LATE_RUNS; i++) homeDL.push(await measure(browser, DESKTOP, auth, "/dashboard", HOME_READY, 1, { lateDeck: true }));
  // MOPUP-2: a late deck on a phone, 10 runs. A phone's Home is ready at about
  // 3.5 s, so 1.3 s lands before anything under the deck is drawn; held
  // PHONE_LATE_DECK_MS, main moved the block under it out of view (CLS 0.408).
  const homePL = [];
  for (let i = 0; i < DESKTOP_LATE_RUNS; i++) homePL.push(await measure(browser, PHONE, auth, "/dashboard", HOME_READY, 1, { hour: HOURS[0], lateDeck: PHONE_LATE_DECK_MS }));
  // MOPUP-3: a phone's first visit (nothing remembered) to a deck of 0, 1 and
  // 8 moves, held DECK_SIZE_HOLD_MS so the stand-in is what she sees first.
  // Main, the deck held 6 s: 0 moves 0.225 (the Thread jumped up from out of
  // view to y 621 when a 228 px deck replaced the 1,200 px stand-in); 1 and 8: 0.
  const homeN = {};
  for (const n of DECK_SIZES) {
    homeN[n] = [];
    for (let i = 0; i < DECK_SIZE_RUNS; i++) homeN[n].push(await measure(browser, PHONE, auth, "/dashboard", HOME_READY, 1, { hour: HOURS[0], lateDeck: DECK_SIZE_HOLD_MS, deckMoves: n }));
  }
  // SHIFT-1: the phone at each pinned hour; its times are the morning's, its CLS the worst hour's.
  const byHour = [];
  for (const hour of HOURS) byHour.push({ hour, ...(await measureN(browser, PHONE, auth, "/dashboard", HOME_READY, 1, { hour: hour })) });
  const worst = byHour.reduce((w, r) => (r.cls > w.cls ? r : w));
  const homeP = { ...byHour[0], cls: worst.cls, shifts: worst.shifts, clsHour: worst.hour,
    errors: byHour.flatMap(r => r.errors), fail5xx: byHour.flatMap(r => r.fail5xx), ready: byHour.every(r => r.ready) };
  console.log(`  Home, phone, CLS by hour: ${byHour.map(r => `${String(r.hour).padStart(2, "0")}:00 ${r.cls}`).join(", ")}`);
  // FLAKE-1: "every byte of the first look" is every response finished by
  // the moment the screen is ready, so a runner that is slow to draw counts
  // the reads that land in the extra time too (CI, 5 Nov: 313 and 314 KB
  // against 309, on changes that sent no new byte). The bar stays FIRST_KB (311 since POLISH-6). A
  // reading over it is measured once more, saying why, and that reading is
  // the one held to the bar: a first look that really grew is over it twice.
  if (!(homeP.firstKB > 0 && homeP.firstKB <= FIRST_KB)) {
    console.log(`  Home's first look on a phone: ${homeP.firstKB} KB (bar ${FIRST_KB} KB), the screen ready at ${homeP.readyAt} ms. The bytes in by then grow with a slow runner; measuring once more`);
    const again = await measureN(browser, PHONE, auth, "/dashboard", HOME_READY, 1, { hour: HOURS[0] });
    console.log(`  …once more: ${again.firstKB} KB, the screen ready at ${again.readyAt} ms`);
    homeP.firstKB = again.firstKB;
  }
  const homeW = await measureN(browser, PHONE, auth, "/dashboard", HOME_READY, 1, { warm: true, hour: HOURS[0] });   // PERF-3
  const homeL = await measureN(browser, PHONE, auth, "/dashboard", HOME_READY, 1, { hour: HOURS[0], late: true });   // SHIFT-2
  console.log(`  Home, phone, its header's reads late: CLS ${homeL.cls}`);
  const list = await measureN(browser, DESKTOP, auth, "/donors", '[data-testid="dir-table"] [data-testid="person-mark"]', 100);
  const prof = await measureN(browser, DESKTOP, auth, `/donors/${top.id}`, '[data-testid="dp-right-rail"]');
  const open = await profileOpen(browser, auth);   // LOAD-1
  // PERF-4: the seven main pages, each ready under 2 s after a fresh sign-in (tests/lib/pageReadyLeg.js).
  await require("./lib/pageReadyLeg").checkSevenPages({ ok, browser, q, api, app: APP, base: BASE });
  await require("./lib/homePhotoSharpLeg").homePhotoSharp({ ok, browser, api, q, app: APP, base: BASE, auth, orgId: ORG.id });   // PHOTO-1
  await browser.close();

  // The list's own request, replayed from here: the server's time alone.
  const listUrl = list.apiUrls.find(u => /\/donors\?/.test(u));
  const serverMs = [];
  if (listUrl) for (let i = 0; i < 5; i++) {
    const s = performance.now();
    const r = await fetch(listUrl, { headers: { Authorization: "Bearer " + auth.token } });
    await r.arrayBuffer();
    serverMs.push(r.ok ? performance.now() - s : Infinity);
  }
  const listServer = serverMs.length ? median(serverMs) : Infinity;

  {
    console.log("\n  screen            usable ms  ready ms  LCP ms  long ms  net ms  JS KB  JS first  total KB  requests");
    for (const [name, r] of [["Home, desktop", homeD], ["Home, phone", homeP], ["Home, phone warm", homeW], ["Donors, desktop", list], ["Profile, desktop", prof]])
      console.log(`  ${name.padEnd(17)} ${String(r.usable).padStart(9)} ${String(r.readyAt).padStart(9)} ${String(r.lcp).padStart(7)} ${String(r.longEnd).padStart(8)} ${String(r.net).padStart(7)} ${String(r.jsKB).padStart(6)} ${String(r.jsFirstKB).padStart(9)} ${String(r.totalKB).padStart(9)} ${String(r.requests).padStart(9)}  first ${r.firstKB} KB${r.photoKB ? ` (+ photo ${r.photoKB} KB)` : ""}, CLS ${r.cls}`);
    console.log(`  Donors list, 100 rows, server: ${listServer} ms (median of 5)\n`);
  }
  for (const [name, r] of [["Home (desktop)", homeD], ["Home (phone)", homeP], ["Home (phone, warm)", homeW], ["Home (phone, header late)", homeL], ["Donors list", list], ["donor profile", prof]])
    ok(`${name}: draws with no error and no 5xx`, r.ready && !r.errors.length && !r.fail5xx.length, { ready: r.ready, errors: r.errors.slice(0, 3), fail5xx: r.fail5xx.slice(0, 3) });
  timed(`Home, its rail included, usable under 1 s on a desktop (${homeD.usable} ms)`, { ms: homeD.usable, budget: BUDGET.homeDesktop });
  timed(`Home, its rail included, usable under ${BUDGET.homePhone / 1000} s on a phone (${homeP.usable} ms)`, { ms: homeP.usable, budget: BUDGET.homePhone });
  ok(`Home's first look downloads at most ${JS_FIRST_KB} KB of JavaScript on a phone (${homeP.jsFirstKB} KB)`, homeP.jsFirstKB > 0 && homeP.jsFirstKB <= JS_FIRST_KB, homeP.jsFirstKB);
  // HONEST-16: Home shows one line of the mail switches and none of Recent changes until it is opened, yet downloaded both
  // whole (264 KB against 260). Neither's code may ride on Home's first look again.
  {
    const files = [...new Set(homeP.scripts.map(u => new URL(u).pathname).filter(f => f.startsWith("/assets/")))];
    const has = (re, what) => files.filter(f => re.test(fs.readFileSync(path.join(DIST, f), "utf8"))).map(f => `${f} has ${what}`);
    const rides = [...has(/recent-change-undo/, "Recent changes"), ...has(/mail-type-state-/, "the mail switches")];
    ok("Home's first look carries neither the mail switches' page nor the Recent changes panel", files.length > 3 && !rides.length, rides);
  }
  // PERF-5: none of What's new rides on Home: no script Home loaded is the
  // changelog chunk or carries the newest entry (tests/lib/changelogOffHome.js).
  {
    const cl = require("./lib/changelogOffHome").changelogOnHome([...homeP.scripts, ...homeD.scripts], DIST);
    ok(`What's new is not in Home's download: no script Home loaded is the changelog or carries the newest entry (${cl.newest})`, cl.probe && !cl.found.length, cl.found);
  }
  // PERF-3: the second visit, every byte of the first look, and nothing moving.
  timed(`Home, a second time, usable under ${WARM_MS / 1000} s on a phone (${homeW.usable} ms)`, { ms: homeW.usable, budget: WARM_MS });
  ok(`Home's first look downloads at most ${FIRST_KB} KB in all on a phone (${homeP.firstKB} KB)`, homeP.firstKB > 0 && homeP.firstKB <= FIRST_KB, homeP.firstKB);
  room(homeP);
  photoFound(homeP);
  noSiteCss([homeP, homeW, homeD]);
  // SHIFT-2: strict everywhere again, CI included (step 1 let it warn there
  // while the shift was found), and held to a fourth load: the header's reads late.
  ok(`nothing on Home moves as it loads on a phone, at ${HOURS.map(h => `${h}:00`).join(", ")} UTC, and when its header's reads land late (CLS ${homeP.cls} cold at ${homeP.clsHour}:00, ${homeW.cls} warm, ${homeL.cls} late; under ${CLS_MAX}; worst of ${RUNS} each)`,
     homeP.cls < CLS_MAX && homeW.cls < CLS_MAX && homeL.cls < CLS_MAX,
     { cold: homeP.cls, coldHour: homeP.clsHour, warm: homeW.cls, late: homeL.cls, coldMoved: homeP.shifts, warmMoved: homeW.shifts, lateMoved: homeL.shifts });
  // PERF-4: and on a desktop (CI read 0.201 once with main at 0; never measured until now).
  ok(`nothing on Home moves as it loads on a desktop (CLS ${homeD.cls}; under ${CLS_DESKTOP_MAX}; worst of ${RUNS})`,
     homeD.cls < CLS_DESKTOP_MAX, { cls: homeD.cls, moved: homeD.shifts });
  const lateBad = homeDL.filter(r => r.cls >= CLS_DESKTOP_MAX);
  ok(`nothing on Home moves on a desktop when the moves deck answers late, ${DESKTOP_LATE_RUNS} runs out of ${DESKTOP_LATE_RUNS} (worst CLS ${Math.max(...homeDL.map(r => r.cls))}; under ${CLS_DESKTOP_MAX})`,
     lateBad.length === 0, lateBad.map(r => ({ cls: r.cls, moved: r.shifts })));
  const latePhoneBad = homePL.filter(r => r.cls >= CLS_DESKTOP_MAX);
  ok(`nothing on Home moves on a phone when the moves deck answers late, ${DESKTOP_LATE_RUNS} runs out of ${DESKTOP_LATE_RUNS} (worst CLS ${Math.max(...homePL.map(r => r.cls))}; under ${CLS_DESKTOP_MAX})`,
     latePhoneBad.length === 0, latePhoneBad.map(r => ({ cls: r.cls, moved: r.shifts })));
  for (const n of DECK_SIZES) {
    const worst = homeN[n].reduce((w, r) => (r.cls > w.cls ? r : w));
    ok(`nothing on Home moves on a phone's first visit when the deck holds ${n} move${n === 1 ? "" : "s"} and answers late (worst CLS ${worst.cls} of ${DECK_SIZE_RUNS}; under ${CLS_DESKTOP_MAX})`,
       worst.cls < CLS_DESKTOP_MAX, { cls: worst.cls, moved: worst.shifts });
  }
  {
    // FIX-128: the table is made with the count's column. Added a statement later, an app open in between asked for a column that wasn't there.
    const made = /CREATE TABLE IF NOT EXISTS stored_insights \(([\s\S]*?)`\)/.exec(require("fs").readFileSync(require("path").join(__dirname, "../server/insights/store.js"), "utf8"));
    ok("the stored deck's table is made with deck_moves in it", !!made && /\bdeck_moves INTEGER\b/.test(made[1]));
    // MOPUP-3: what GET /org says is the stored deck's own count.
    const o = await api("GET", "/org", auth.token);
    const [s] = await q(`SELECT deck_moves FROM stored_insights WHERE org_id=$1 ORDER BY as_of DESC LIMIT 1`, [ORG.id]).catch(() => [null]);
    ok(`GET /org carries the stored deck's move count (${o.body && o.body.deckMoves})`, !!s && o.status === 200 && o.body.deckMoves === s.deck_moves && s.deck_moves > 0, { org: o.body && o.body.deckMoves, stored: s });
  }
  ok("Home asks for none of its bundled reads twice (desktop and phone)", !homeD.twice.length && !homeP.twice.length && !homeW.twice.length, [...homeD.twice, ...homeP.twice, ...homeW.twice].slice(0, 3));
  ok(`Home: no read the rail needs starts after the first paint (${RAIL_READS.length} reads, desktop and phone)`,
     RAIL_READS.length > 5 && !homeD.lateRail.length && !homeP.lateRail.length, [...homeD.lateRail, ...homeP.lateRail].slice(0, 6));
  timed(`the Donors list's 100 rows in under 1 s on the server (${listServer} ms)`, { ms: listServer, budget: BUDGET.listServer, extra: { listServer, listUrl } });
  timed(`the Donors list draws 100 rows in under 2 s (${list.readyAt} ms)`, { drew: list.ready, ms: list.readyAt, budget: BUDGET.listDraw });
  timed(`a donor profile draws in under 2 s (${prof.usable} ms)`, { ms: prof.usable, budget: BUDGET.profile });
  // LOAD-1: on main a profile opened from the list fired 46 reads at once.
  console.log(`  profile opened from the list: ${open.firstPaint} request(s) before its first answers, ${open.all.length} in ${PROFILE_OPEN_WAIT_MS / 1000} s`);
  ok(`opening a profile from the list asks for at most 3 things before it paints (${open.firstPaint}: ${open.first.join(", ").slice(0, 300)})`,
     open.painted && open.firstPaint <= 3, open.all.slice(0, 12));
  ok(`and at most 8 in all (${open.all.length})`, open.all.length <= 8, open.all);
  ok("and never asks for the Donors list or its counts again", !open.all.some(p => /^GET \/donors(\?|\/counts|$)/.test(p)), open.all.filter(p => /^GET \/donors(\?|\/counts|$)/.test(p)));
  summary();
  await closeDb();
})().catch(async e => { console.error(e); ok("perf-app ran", false, String(e && e.stack || e)); summary(); await closeDb().catch(() => {}); });
