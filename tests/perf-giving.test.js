// battery: solo — it measures time: the public giving page's load times against millisecond budgets.
// battery: last — a load-heavy browser leg; in a serial run it goes after the rest so it measures a quiet server.
// tests/perf-giving.test.js: HARDEN-2 item 1. A donor on a phone who waits
// four seconds for a giving page leaves. This holds every public page a donor
// opens to a budget, on the built app, on a phone over a slow network:
//
//   · Largest Contentful Paint under 2.5 s (FIX-74: a hard budget on CI too, not a warning)
//   · usable (the form is on the screen and the main thread has gone quiet)
//     under 2.5 s (SWEEP-6 lowered it from 3 s; every page measured 2.2 s)
//   · under 200 KB of JavaScript over the wire
//
// THE PHONE. Lighthouse's mobile profile (Moto G Power), as tests/lib/phone.js
// defines it: slow 4G as DevTools emulates it and a CPU slowdown calibrated to
// this machine. Fresh browser, no cache, no service worker.
//
// THE PAGES. /give/<org> in each layout (Story, simple, campaign), a
// peer-to-peer fundraiser's page, the membership page (/give/<org>?memberships)
// and an event page (/e/<slug>, which the API draws itself), and (FIX-74) a membership page and a volunteer
// sign-up page in a look. The fixture org is
// this file's own (org_perfgive); it never names or logs in to the demo.
//
// The file is run by tests/perf-giving.test.js (run-all.sh runs
// `<name>.test.js`). It is a browser leg.
//
// HOW IT GOES RED ON MAIN (watched, see the HARDEN-2 report): every /give page
// loaded the whole CRM's entry (the marketing site, Sentry and the app's
// shared code, about 300 KB of JavaScript compressed), so the JavaScript
// budget fails on all five, and Story and campaign miss LCP.
//
// Env:
//   APP_URL, BASE         the preview and the API (tests/shard.sh sets both)
//   PERF_CPU=<n>          fix the CPU slowdown instead of calibrating it
//   PERF_RUNS=3           fresh phones per page; each number is the median
//   PERF_REPORT=1         print a table of every number, budget or not
"use strict";
const fs = require("fs");
const path = require("path");
const { ok, summary, q, closeDb, BASE, browserLegOrSkip, civilPlusDays } = require("./helpers");

const ROOT = path.join(__dirname, "..");
const { DIST } = require("./lib/dist");   // CI-2: this shard's dist
const APP = process.env.APP_URL || "http://localhost:4173";
const PW = path.join(process.env.PLAYWRIGHT_DIR || (process.env.HOME + "/steward-qa"), "node_modules", "playwright");
const ORG = "org_perfgive", SLUG = "perf-give-harbor";
const BUDGET = { lcp: 2500, usable: 2500, jsBytes: 200 * 1024 };
const { PHONE, SLOW_4G: NET, cpuRate } = require("./lib/phone");
let CPU = 4;   // set from cpuRate() before the first page

// Every page, with the element that means "a donor can use this now".
const PAGES = [
  { name: "give: Story", url: `/give/${SLUG}`, ready: "#give-form button" },
  { name: "give: simple", url: `/give/${SLUG}/simple-page`, ready: "#give-form button" },
  { name: "give: campaign", url: `/give/${SLUG}/campaign-page`, ready: "#give-form button" },
  { name: "peer-to-peer", url: `/give/${SLUG}/p2p-page/cora-runs`, ready: "#give-form button" },
  { name: "membership", url: `/give/${SLUG}?memberships`, ready: '[data-testid="membership-join"]' },
  { name: "event", url: `/e/perf-lantern-night`, ready: "form button, form input[type=submit]" },
  // FIX-74 item 4: every public page type, so a page type outside this list can't drift past the budget unseen.
  { name: "membership page", url: `/membership-page/${SLUG}/perf-members`, ready: '[data-testid="membership-look-join"]' },
  { name: "volunteer page", url: `/volunteer-page/${SLUG}/perf-helpers`, ready: '[data-testid="volunteer-look-form"] button, [data-testid="volunteer-look-noshifts"]' },
];

async function reset() {
  for (const t of ["peer_fundraisers", "giving_page_versions", "giving_pages", "event_levels", "events", "membership_levels", "gifts", "donors", "campaigns", "portal_settings"])
    await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).catch(() => {});
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,stripe_account_id,stripe_connected,legal_name,receipt_address,ein)
           VALUES ($1,'Perf Harbor Rowing',$2,1,'active','growth','America/New_York','acct_perfgive',true,'Perf Harbor Rowing, Inc.','4 Pier Road, Salem, MA 01970','12-3456789')`, [ORG, SLUG]);
  await q(`INSERT INTO campaigns (id,org_id,name,goal_amount,start_date,end_date,created_by,created_by_name)
           VALUES ('camp_perfgive',$1,'The boathouse',25000,$2::date,$3::date,'system:test','Test')`, [ORG, civilPlusDays(-30), civilPlusDays(30)]);
  // Real-shaped: a few hundred people and gifts behind the campaign's bar.
  const dv = [], gv = [], args = [ORG];
  for (let i = 0; i < 300; i++) {
    dv.push(`('d_perfgive_${i}',$1,'Rower ${i}','rower${i}@perfgive.test','active')`);
    gv.push(`('g_perfgive_${i}',$1,'d_perfgive_${i}',${25 + (i % 9) * 10},'${civilPlusDays(-(i % 25))}','camp_perfgive','one-time','system:test','Test')`);
  }
  await q(`INSERT INTO donors (id,org_id,name,email,status) VALUES ${dv.join(",")}`, args);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,campaign_id,type,created_by,created_by_name) VALUES ${gv.join(",")}`, args);
  const page = (id, slug, title, story, extra = {}) => q(
    `INSERT INTO giving_pages (id,org_id,slug,title,story,status,campaign_id,p2p_enabled,created_by,created_by_name)
     VALUES ($1,$2,$3,$4,$5,'active',$6,$7,'system:test','Test')`, [id, ORG, slug, title, story, extra.campaign || null, !!extra.p2p]);
  const story = "Every morning before school, forty kids carry boats down to the water.\n\nThey learn to pull together.\n\nThis spring the old boathouse roof gave in, and the boats are sleeping under tarps.";
  await page("gp_perfsimple", "simple-page", "Give today", "");
  await page("gp_perfcamp", "campaign-page", "Build the boathouse", story, { campaign: "camp_perfgive" });
  await page("gp_perfp2p", "p2p-page", "Row for the boathouse", story, { campaign: "camp_perfgive", p2p: true });
  await q(`UPDATE giving_pages SET settings = COALESCE(settings,'{}'::jsonb) || $2::jsonb WHERE id=$1`, ["gp_perfcamp", JSON.stringify({ design: { layout: "campaign" } })]).catch(() => {});
  await q(`UPDATE giving_pages SET settings = COALESCE(settings,'{}'::jsonb) || $2::jsonb WHERE id=$1`, ["gp_perfsimple", JSON.stringify({ design: { layout: "simple" } })]).catch(() => {});
  await q(`INSERT INTO peer_fundraisers (id,org_id,giving_page_id,name,email,slug,status,personal_goal_amount)
           VALUES ('pf_perfgive',$1,'gp_perfp2p','Cora Vance','cora@perfgive.test','cora-runs','active',1500)`, [ORG]);
  // FIX-74 item 4: a membership page and a volunteer sign-up page, each published from its first starter, in Evening.
  const starter = m => Object.values(m.STARTERS)[0].widgets;
  for (const [id, slug, title, kind, widgets] of [
    ["gp_perfmembers", "perf-members", "Join the crew", "membership", starter(require("../server/memberships/membershipPage"))],
    ["gp_perfhelpers", "perf-helpers", "Help at the regatta", "volunteer", starter(require("../server/volunteers/volunteerPage"))],
  ]) await q(`INSERT INTO giving_pages (id,org_id,slug,title,status,page_kind,draft,published,design,created_by,created_by_name)
              VALUES ($1,$2,$3,$4,'active',$5,$6::jsonb,$6::jsonb,$7::jsonb,'system:test','Test')`, [id, ORG, slug, title, kind, JSON.stringify(widgets), JSON.stringify({ look: "evening" })]);
  await q(`INSERT INTO membership_levels (id,org_id,name,price,term) VALUES ('ml_perfgive_a',$1,'Friend',60,'12_months'),('ml_perfgive_b',$1,'Crew',250,'12_months')`, [ORG]);
  await q(`INSERT INTO events (id,org_id,name,event_type,date,location,public_slug,status) VALUES ('ev_perfgive',$1,'Lantern Night','gala',$2,'The boathouse','perf-lantern-night','active')`,
    [ORG, civilPlusDays(21)]);
  await q(`INSERT INTO event_levels (id,org_id,event_id,kind,name,price,fmv,capacity,position) VALUES ('el_perfgive',$1,'ev_perfgive','ticket','Dinner',75,40,120,0)`, [ORG]);
}

// FIX-74: give.html's inline script (the payload's early ask and the top photo's) is allowed by its hash in
// vercel.json's script CSP. A hash left behind is no error anyone sees: the browser skips the script, and the
// page quietly waits a round trip longer.
function giveScriptAllowed() {
  const html = fs.readFileSync(path.join(DIST, "give.html"), "utf8");
  const m = /<script data-api="[^"]*"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  const vj = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"));
  const csp = (vj.headers || []).flatMap(h => h.headers || []).filter(h => h.key === "Content-Security-Policy").map(h => h.value).join(" ");
  const hash = m ? "sha256-" + require("crypto").createHash("sha256").update(m[1]).digest("base64") : null;
  ok(`give.html's early ask is allowed by vercel.json's script CSP (${hash || "no script"})`, !!hash && csp.includes(`'${hash}'`), hash);
}

// One page on one fresh phone: the numbers Lighthouse reports.
const { slow, again: visitAgain } = require("./lib/slowedNetwork");
const measure = (browser, p) => visitAgain(() => measureOnce(browser, p), p.name);
async function measureOnce(browser, p) {
  const ctx = await browser.newContext({ ...PHONE, serviceWorkers: "block" });
  await ctx.addInitScript(sel => {
    window.__perf = { lcp: 0, longEnd: 0, readyAt: 0 };
    // When the element that means "usable" first appears, on the page's clock.
    const look = () => { if (!window.__perf.readyAt && document.querySelector(sel)) window.__perf.readyAt = performance.now(); };
    new MutationObserver(look).observe(document, { childList: true, subtree: true });
    try {
      new PerformanceObserver(l => { for (const e of l.getEntries()) window.__perf.lcp = e.renderTime || e.loadTime || e.startTime; })
        .observe({ type: "largest-contentful-paint", buffered: true });
      new PerformanceObserver(l => { for (const e of l.getEntries()) window.__perf.longEnd = Math.max(window.__perf.longEnd, e.startTime + e.duration); })
        .observe({ type: "longtask", buffered: true });
    } catch { /* a browser without these observers measures nothing */ }
  }, p.ready);
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Network.enable");
  // A fresh context is a first visit: nothing in its cache. FIX-74: the cache is not switched off on top of
  // that, because no first visit downloads the same photo or typeface twice within one page (a switched-off
  // cache did, and counted a photo the page had already asked for as a second, later download).
  const stop = await slow(cdp, NET);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU });
  const types = new Map(), bytes = { js: 0, all: 0, requests: 0 };
  cdp.on("Network.responseReceived", e => types.set(e.requestId, e.type));
  cdp.on("Network.loadingFinished", e => {
    bytes.requests++; bytes.all += e.encodedDataLength;
    if (types.get(e.requestId) === "Script") bytes.js += e.encodedDataLength;
  });
  const errors = [];
  page.on("pageerror", e => errors.push(String(e.message || e)));
  let readyAt = null;
  const t0 = performance.now();
  await page.goto(APP + p.url, { waitUntil: "load", timeout: 60000 });
  await page.waitForSelector(p.ready, { state: "visible", timeout: 30000 }).then(() => { readyAt = true; }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(600); // let a late LCP candidate or long task be recorded
  // Usable = the form is on the screen AND the main thread is quiet: the later
  // of the ready element's arrival and the end of the last long task.
  const r = await page.evaluate(sel => ({ ...window.__perf, ready: !!document.querySelector(sel),
    // FIX-74 item 4: give.html asks for the top photo the moment the payload lands, at the address the page
    // draws it from. A preload at any other address is a photo downloaded twice.
    preload: [...document.querySelectorAll("link[data-hero-preload]")].map(l => l.href),
    // FIX-82: the org's own page opens on its page-cover photo, preloaded the same way, so it is the hero there.
    hero: (document.querySelector('[data-testid="look-hero"] img, [data-testid="page-cover"] img, [data-testid="give-not-open-photo"] img') || {}).src || null }), p.ready);
  const out = {
    name: p.name, url: p.url, lcp: Math.round(r.lcp), usable: r.readyAt ? Math.round(Math.max(r.readyAt, r.longEnd)) : 0,
    jsKB: Math.round(bytes.js / 1024), totalKB: Math.round(bytes.all / 1024), requests: bytes.requests, ready: !!(readyAt && r.ready),
    wall: performance.now() - t0, errors, preload: r.preload, hero: r.hero, stood: await stop(),
  };
  await ctx.close();
  return out;
}

(async () => {
  const why = (() => {
    if (!fs.existsSync(path.join(DIST, "index.html"))) return "client/dist not built (bash scripts/ops/build-local-dist.sh)";
    try { require(PW); } catch { return "Playwright not found (set PLAYWRIGHT_DIR)"; }
    return null;
  })();
  if (browserLegOrSkip(why, "(perf-giving)")) { summary(); await closeDb(); return; }
  giveScriptAllowed();
  await reset();
  const { chromium } = require(PW);
  const browser = await chromium.launch();
  const cal = await cpuRate(browser);
  CPU = cal.rate;
  console.log(`  phone CPU slowdown ${CPU}x (this machine's benchmark ${cal.score == null ? "not run: PERF_CPU" : cal.score})`);
  // Three fresh phones per page and the median of each number, as Lighthouse
  // advises: one run is one sample of a noisy machine.
  const RUNS = Number(process.env.PERF_RUNS || 3);
  const median = xs => xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  const results = [];
  for (const p of PAGES) {
    const runs = [];
    for (let i = 0; i < RUNS; i++) runs.push(await measure(browser, p));
    const m = { ...runs[0], ready: runs.every(r => r.ready), errors: runs.flatMap(r => r.errors), preloadOk: runs.every(r => !r.preload.length || (r.preload.length === 1 && r.preload[0] === r.hero)) };
    for (const k of ["lcp", "usable", "jsKB", "totalKB", "requests"]) m[k] = median(runs.map(r => r[k]));
    results.push(m);
  }
  await browser.close();
  if (process.env.PERF_REPORT === "1" || results.some(r => r.lcp > BUDGET.lcp || r.usable > BUDGET.usable || r.jsKB * 1024 > BUDGET.jsBytes)) {
    console.log("\n  page               LCP ms  usable ms  JS KB  total KB  requests");
    for (const r of results) console.log(`  ${r.name.padEnd(18)} ${String(r.lcp).padStart(6)} ${String(r.usable).padStart(10)} ${String(r.jsKB).padStart(6)} ${String(r.totalKB).padStart(9)} ${String(r.requests).padStart(9)}`);
    console.log("");
  }
  for (const r of results) {
    ok(`${r.name}: the page draws and can be used (${r.url})`, r.ready && !r.errors.length, { ready: r.ready, errors: r.errors });
    // FIX-74 item 4: a hard budget, on CI as on a laptop (tests-and-ci.md). The phone's CPU is calibrated to the
    // machine (tests/lib/phone.js) and each number is a median, so a slower runner is a slower phone, not noise.
    ok(`${r.name}: Largest Contentful Paint under 2.5 s on a phone (${r.lcp} ms)`, r.lcp > 0 && r.lcp < BUDGET.lcp, r.lcp);
    ok(`${r.name}: usable under 2.5 s on a phone (${r.usable} ms)`, r.usable > 0 && r.usable < BUDGET.usable, r.usable);
    ok(`${r.name}: the top photo is asked for early at the address the page draws it from`, r.preloadOk, { preload: r.preload, hero: r.hero });
    ok(`${r.name}: under 200 KB of JavaScript (${r.jsKB} KB)`, r.jsKB * 1024 < BUDGET.jsBytes, r.jsKB);
  }
  summary();
  await closeDb();
})().catch(async e => { console.error(e); ok("perf-giving ran", false, String(e && e.stack || e)); summary(); await closeDb().catch(() => {}); });
