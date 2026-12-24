// tests/connect2/fix64.js · FIX-64 items 1, 3, 4 and 6, with the fleet's clicks in a browser.
// A part of connect2-sources (the connections suite). Made-up org, nothing real contacted: Xero's accounts, Constant
// Contact's lists and Square's sign-in are answered in the browser.
//
//   §1  Reports: LYBUNT, Retention and the board report each show their own name the moment they are chosen, and
//       "Meetings by staff member" stands under none of them. Settings: one tab underlined at every instant.
//   §3  Square's Connect opens Steward's own first screen; Square is opened only by Continue.
//   §4  Xero: one card, the funds to map said once; a fund's account changed and changed back leaves Save the mapping off.
//   §6  Constant Contact, adding off: no "Connected" on the card, and its settings open on the saved list.
//
// Seen red on main: the meetings table was under every report, two tabs stood underlined, Connect posted to Square at
// once, Xero drew three blocks and Save stayed on, the list box read "Choose one".
"use strict";
const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");
const { browserLegOrSkip } = require("../helpers");
const { DIST } = require("../lib/dist");

const ORG = "org_c2fix64", ADMIN = "admin@c2fix64-fixture.org", PASSWORD = "loadtest1234";
const TABLES = ["connection_checks", "interactions", "gifts", "email_marketing_connections", "bookkeeping_connections", "donors", "fin_funds", "users"];
const ACCOUNTS = { income: [{ id: "a200", code: "200", name: "Donations" }, { id: "a210", code: "210", name: "Capital gifts" }], bank: [{ id: "abank", code: null, name: "Checking" }], expense: [{ id: "a404", code: "404", name: "Bank fees" }] };

async function reset(q) {
  for (let i = 0; i < 6; i++) {
    for (const t of TABLES) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).then(() => true).catch(() => false)) break;
    await new Promise(r => setTimeout(r, 300));
  }
}

async function run({ ok, api, q }) {
  await reset(q);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,'Sixty Four Rowing','sixty-four-rowing',1,'active','team','America/New_York')`, [ORG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_c2f64',$1,$2,$3,'Cleo Admin','admin')`, [ORG, ADMIN, bcrypt.hashSync(PASSWORD, 4)]);
  await q(`INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ('fnd_f64_a',$1,'General',false),('fnd_f64_b',$1,'Boathouse',true)`, [ORG]);
  await q(`INSERT INTO donors (id,org_id,name,created_by,created_by_name) VALUES ('d_f64_ona',$1,'Ona Larkspur','system:test','test')`, [ORG]);
  // a meeting in the last year: main drew its table under every report
  await q(`INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by,logged_by_name) VALUES ('ix_f64',$1,'d_f64_ona','meeting','Coffee',to_char(NOW() - INTERVAL '3 days','YYYY-MM-DD'),'u_c2f64','Cleo Admin')`, [ORG]);
  await q(`INSERT INTO bookkeeping_connections (id,org_id,vendor,status,realm_id,mapping,created_by,created_by_name)
           VALUES ('bkc_f64',$1,'xero','active','tenant-f64',$2::jsonb,'system:test','fix64')`, [ORG, JSON.stringify({ xero: { tenantId: "tenant-f64", tenantName: "Rowing Books", funds: { fnd_f64_a: { id: "a200", code: "200", name: "Donations" } } } })]);
  await q(`INSERT INTO email_marketing_connections (id,org_id,provider,status,audience_id,audience_name,mapping,last_synced_at,created_by,created_by_name)
           VALUES ('emc_f64',$1,'constantcontact','active','L2','My Contacts',$2::jsonb,NOW(),'system:test','fix64')`, [ORG, JSON.stringify({ audienceId: "L2", audienceName: "My Contacts", push: false, groups: {} })]);

  let chromium = null;
  try { ({ chromium } = require(path.join(process.env.PLAYWRIGHT_DIR || (process.env.HOME + "/steward-qa"), "node_modules", "playwright"))); } catch { /* said below */ }
  const why = !chromium ? "Playwright not found" : !fs.existsSync(path.join(DIST, "index.html")) ? "client/dist not built" : "";
  if (browserLegOrSkip(why, "fix64")) return;
  const APP = process.env.APP_URL || "http://localhost:4173";
  const auth = (await api("POST", "/auth/login", null, { email: ADMIN, password: PASSWORD })).body;
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
    await ctx.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); }, [auth.token, JSON.stringify(auth.user), JSON.stringify(auth.org)]);
    const page = await ctx.newPage();
    const json = body => r => r.fulfill({ status: 200, contentType: "application/json", headers: { "Access-Control-Allow-Origin": APP, "Access-Control-Allow-Credentials": "true" }, body: JSON.stringify(body) });
    const onPost = h => r => (r.request().method() === "OPTIONS" ? r.continue() : h(r));
    let opened = 0;
    await page.route("**/oauth/square/start", onPost(r => { opened++; return json({ url: APP + "/app/settings?section=connections&square=opened" })(r); }));
    await page.route("**/oauth/status", onPost(async r => { const x = await r.fetch(), b = await x.json(); b.providers = { ...b.providers, square: { ...(b.providers || {}).square, ready: true } }; return r.fulfill({ response: x, json: b }); }));
    // this server holds no Square app, so the card reads "Not available yet"; the page is given the answer a server with one gives
    await page.route("**/connections", onPost(async r => { const x = await r.fetch(), b = await x.json();
      for (const c of b.cards || []) if (c.provider === "square") { c.flow = { ...(c.flow || {}), state: "not_connected" }; c.badge = { ...(c.badge || {}), state: "not_connected" }; delete c.unavailableWhy; }
      return r.fulfill({ response: x, json: b }); }));
    await page.route("**/xero/preview", onPost(json({ ok: true, organisation: { name: "Rowing Books" }, ...ACCOUNTS, sentence: "Steward can read Rowing Books." })));
    await page.route("**/email-marketing/constantcontact/audiences", onPost(json({ audiences: [{ id: "L1", name: "Volunteers", members: 4 }, { id: "L2", name: "My Contacts", members: 30 }], noun: "list" })));

    // ── §1 ──
    await page.goto(APP + "/app/reports", { waitUntil: "networkidle", timeout: 25000 }).catch(() => {});
    // REPORTS-7: the rail became tabs; each report is opened from its tab, and ‹ Reports goes back between them.
    await require("../lib/reportsTabs").showTab(page, "dashboards");
    const ids = await page.evaluate(() => [...document.querySelectorAll('[data-testid="reports-list"] [data-report-id]')].map(e => e.dataset.reportId));
    const seen = [];
    for (const [id, tab] of [["lybunt", "start"], ["retention", "big-picture"], ...ids.filter(x => /^dash:/.test(x)).slice(0, 3).map(x => [x, "dashboards"])]) {
      await require("../lib/reportsTabs").showTab(page, tab);
      // read in the same frame as the click, then once the data is in
      seen.push(await page.evaluate(async id => {
        const item = document.querySelector(`[data-testid="reports-list"] [data-report-id="${id}"]`);
        if (!item) return { id, missing: true };
        const name = item.innerText.split("\n")[0].trim();   // REPORTS-7: read before the click, which takes the list away
        item.click();
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const main = document.querySelector("[data-report-active]");
        const body = main ? main.innerText : "";
        return { id, name, active: main && main.dataset.reportActive, head: body.slice(0, 160), table: document.querySelectorAll('[data-testid="meetings-by-staff"]').length };
      }, id));
    }
    ok("§1 each report shows its own name two frames after the click", seen.length === 5 && seen.every(s => !s.missing && s.active === s.id && s.head.toLowerCase().includes(s.name.toLowerCase())), seen);
    await page.waitForTimeout(1500);
    ok("§1 no report has the meetings table under it", seen.every(s => s.table === 0) && (await page.locator('[data-testid="meetings-by-staff"]').count()) === 0, seen);
    await page.goto(APP + "/app/settings?section=connections", { waitUntil: "networkidle", timeout: 25000 }).catch(() => {});
    const tabs = await page.evaluate(async () => {
      const bar = document.querySelector(".settings-tabbar"), btns = bar ? [...bar.querySelectorAll("a[data-settings-id]")] : [];
      const lined = () => btns.filter(b => { const m = /rgba?\(([^)]+)\)/.exec(getComputedStyle(b).boxShadow); return m && Number(m[1].split(",")[3] ?? 1) > 0; }).length;
      const out = [];
      for (const b of btns.slice(0, 3)) { b.click(); for (let i = 0; i < 6; i++) { await new Promise(requestAnimationFrame); out.push(lined()); } }
      return { n: btns.length, out };
    });
    ok("§1 Settings underlines one tab at every instant", tabs.n > 3 && tabs.out.every(n => n === 1), tabs);

    // ── §3 ──
    await page.goto(APP + "/app/settings?section=connections", { waitUntil: "networkidle", timeout: 25000 }).catch(() => {});
    const card = k => page.locator(`[data-testid="conn-card"][data-key="${k}"]`);
    await card("square").locator('[data-testid="conn-button"]').click({ timeout: 10000 }).catch(() => {});
    const first = page.locator('[data-testid="square-first"]');
    await first.waitFor({ timeout: 4000 }).catch(() => {});
    const words = (await first.count()) ? (await first.innerText()) : "";
    ok("§3 Connect on Square opens Steward's own first screen, and asks Square nothing", !!words && opened === 0, { opened, words: words.slice(0, 120), card: await card("square").innerText().catch(() => "no card"), off: await card("square").locator('[data-testid="conn-button"]').isDisabled().catch(() => null) });
    ok("§3 …it says what is read, from when, the locations, that no money moves, and how she'll know", /only reads/.test(words) && /from the first one Square has/.test(words) && /which Square locations take donations/.test(words) && /never takes a payment, refunds one or moves money/.test(words) && /You'll know it worked/.test(words), words);
    if (await first.count()) await page.locator('[data-testid="square-first-continue"]').click();
    await page.waitForURL(/square=opened/, { timeout: 8000 }).catch(() => {});
    ok("§3 Square opens on Continue, once", opened === 1 && /square=opened/.test(page.url()), { opened, url: page.url() });

    // ── §4 ──
    await page.goto(APP + "/app/settings?section=connections", { waitUntil: "networkidle", timeout: 25000 }).catch(() => {});
    await card("xero").locator('[data-testid="conn-button"]').click({ timeout: 10000 }).catch(() => {});
    const save = page.locator('[data-testid="xero-map-save"]');
    await save.waitFor({ timeout: 8000 }).catch(() => {});
    const blocks = await page.evaluate(() => ({ outside: document.querySelectorAll('[data-testid="conn-detail"][data-key="xero"]').length, inside: !!document.querySelector('[data-testid="conn-card"][data-key="xero"] [data-testid="xero-sync"]'),
      gaps: (document.body.innerText.match(/funds? not mapped|Choose a Xero account for|need a Xero account|no Xero account/g) || []).length, card: (document.querySelector('[data-testid="conn-card"][data-key="xero"]') || {}).innerText }));
    ok("§4 one Xero card: the accounts open inside it, under no second one", blocks.outside === 0 && blocks.inside, blocks);
    ok("§4 the funds still to map are said once, by the card", blocks.gaps === 1, blocks);
    await page.locator('[data-testid="xero-read"]').click();
    const pick = page.locator('[data-testid="xero-map-row"] select').first();
    await page.waitForFunction(() => document.querySelector('[data-testid="xero-map-row"] select').options.length > 2, null, { timeout: 6000 }).catch(() => {});
    const off0 = await save.isDisabled(), was = await pick.inputValue();
    await pick.selectOption(was === "210" ? "200" : "210");
    const on = await save.isEnabled();
    await pick.selectOption(was);
    ok("§4 Save the mapping: off, on when a fund's account changes, off again when it is changed back", off0 && on && (await save.isDisabled()), { off0, on, back: await save.isDisabled() });

    // ── §6 ──
    const cc = card("constantcontact");
    const body = await cc.innerText().catch(() => "");
    ok("§6 Constant Contact with adding off never says Connected, and says why nothing moves", !!body && !/Connected/.test(body) && /Set up\. Nothing is moving: adding people is off/.test(body), body);
    await cc.locator('[data-testid="conn-button"]').click();
    await page.locator('[data-testid="email-choose"]').click({ timeout: 8000 }).catch(() => {});
    const box = page.locator('[data-testid="email-audience"]');
    await box.waitFor({ timeout: 8000 }).catch(() => {});
    const shown = await box.evaluate(s => s.options[s.selectedIndex].text).catch(() => null);
    ok("§6 the list box shows the saved list", /^My Contacts/.test(shown || ""), shown);
    await page.unrouteAll({ behavior: "ignoreErrors" });   // FIX-89: the cards re-read when something changes, so one may be in flight
    await ctx.close();
  } finally { await browser.close(); }
  await reset(q);
}

module.exports = { run };
