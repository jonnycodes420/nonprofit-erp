#!/usr/bin/env node
// LIST-3 · THE LAST LIST, SEARCH, SETTINGS AND DEMO GAPS FROM THE WALK.
//
// Guards donor data and what a donor reads: search must find the person she
// is typing, a saved view must come back as she saved it, an appeal must not
// tell someone who never gave that they gave before, the giving page must
// carry the logo she uploaded, and the demo must hold the recurring donors the
// recurring checks run on. Each section failed on main:
//
//   §1 Cmd+K on a slow connection (each search answered 0.9 s late): the
//      person shows in the dropdown while she is still typing, before Enter
//   §2 a saved view restores its sort (column and direction), not only its
//      columns and filters
//   §3 an appeal previewed for someone with no gift has no "given before"
//      line; for a donor it is unchanged
//   §4 a logo saved in Settings → Branding is the giving page's logo, even
//      where the giving page had an older one; a colour-only save keeps it
//   §5 the seeded demo org (scripts/ci/seed-demo.js, read only) has two or
//      more active monthly donors with 6+ monthly gifts and a next date, and
//      a canceled one
//   FIX-155 every word on the dark bar over the Donors list, and Audience's, reads at 4.5:1 or more in light and dark
//   §6 /app on a phone lands on Home with layout shift (CLS) under 0.05
//
// Against a booted server at $BASE and the client dist at $APP_URL. Made-up
// people only; nothing sends.
"use strict";
const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb, browserLegOrSkip, civilToday } = require("./helpers");
const { DIST } = require("./lib/dist");
const M = require("./lib/donorsMenus");   // FIX-102: the menus above the Donors list
const { PHONE, SLOW_4G } = require("./lib/phone");

const APP = process.env.APP_URL || "http://localhost:4173";
const PW = path.join(process.env.PLAYWRIGHT_DIR || (process.env.HOME + "/steward-qa"), "node_modules", "playwright");
const ORG = "org_list3", SLUG = "list3-test";
const A = { id: "u_list3a", email: "list3-admin@example.org", name: "Ada Gapwell" };
const sys = "'system:test','test'";
// Two 1×1 PNGs: the giving page's older logo and the one saved in Branding.
const OLD_LOGO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const NEW_LOGO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

async function reset(org) {
  const first = ["gifts", "donor_list_views", "donor_list_layouts", "portal_settings", "donors", "user_sessions", "users"];
  for (const t of first) await q(`DELETE FROM ${t} WHERE org_id=$1`, [org]).catch(() => {});
  const rest = await q(`SELECT table_name FROM information_schema.columns WHERE column_name='org_id' AND table_schema='public' AND table_name <> 'orgs'`).catch(() => []);
  for (let pass = 0; pass < 2; pass++) for (const r of rest) await q(`DELETE FROM ${r.table_name} WHERE org_id=$1`, [org]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id=$1`, [org]).catch(() => {});
}

(async () => {
  console.log("list3-gaps (LIST-3)");
  const today = civilToday();
  const plus = d => { const t = new Date(today + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };
  await reset(ORG);
  const pw = bcrypt.hashSync("loadtest1234", 4);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,onboarded_at,vocabulary_json,stripe_account_id,stripe_connected)
           VALUES ($1,'List Three Harbor',$2,1,'active','team','America/New_York',NOW(),NOW(),'{"fiscal_year_start_month":1}','acct_list3_test',true)`, [ORG, SLUG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,$5,'admin')`, [A.id, ORG, A.email, pw, A.name]);
  // The giving page was set up first, with an older logo.
  await q(`INSERT INTO portal_settings (org_id, enabled, display_name, logo_data) VALUES ($1, true, 'List Three Harbor', $2)`, [ORG, OLD_LOGO]);

  // ── §0 The fixture: 240 made-up people, three of them Marlowes ──
  // Person i gives one gift of 10 × (i + 1) dollars, dated i days back for the
  // even ones and 540 - i days back for the odd ones, so the last gift's order
  // and the lifetime's order differ.
  const people = [];
  for (let i = 0; i < 240; i++) {
    const name = i === 17 ? "Ines Marlowe" : i === 93 ? "Teodor Marlowe" : i === 181 ? "Philippa Marlowe-Hart" : `Fennick${i} Quayle${i}`;
    people.push({ id: `d_l3_${i}`, i, name, email: `l3.person${i}@example.org`, amount: 10 * (i + 1), date: plus(-(i % 2 ? 540 - i : i + 1)) });
  }
  await q(`INSERT INTO donors (id,org_id,name,email,person_types,created_by,created_by_name)
           SELECT u.id, $1, u.name, u.email, '["donor"]'::jsonb, 'system:test', 'test'
             FROM unnest($2::text[], $3::text[], $4::text[]) AS u(id, name, email)`,
  [ORG, people.map(p => p.id), people.map(p => p.name), people.map(p => p.email)]);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name)
           SELECT 'g_' || u.id, $1, u.id, u.amount, u.date, 'check', 'system:test', 'test'
             FROM unnest($2::text[], $3::numeric[], $4::text[]) AS u(id, amount, date)`,
  [ORG, people.map(p => p.id), people.map(p => p.amount), people.map(p => p.date)]);
  const { query: dbq } = require("../db");
  await require("../server/effects/afterChange").recalcDonorSummaryBatch(dbq, people.map(p => p.id), ORG);
  const tok = await login(A.email);
  ok("the admin signs in", !!tok);

  // ── §2 (API half) a saved view keeps its sort ──
  await api("PUT", "/donors/list-layout", tok, { columns: ["name", "lifetime", "last_gift_date"], pageSize: 50 });
  const sv = await api("POST", "/donors/list-views", tok, { name: "Oldest last gift first", columns: ["name", "lifetime", "last_gift_date"], pageSize: 50,
    filters: null, sort: "last_gift_date", sortDir: "asc" });
  const setup = await api("GET", "/donors/list-setup", tok);
  const back = ((setup.body && setup.body.views) || []).find(v => v.id === (sv.body.view || {}).id) || {};
  ok("§2 a saved view comes back with its sort column", back.sort === "last_gift_date", back);
  ok("§2 and its direction", back.sortDir === "asc", back);

  // ── §3 no-gift preview ──
  const ET = await import("../shared/emailTemplates.js");
  const appeal = ET.emailTemplates({ orgName: "List Three Harbor" }).find(t => t.key === "appeal");
  const noGift = ET.renderMergeFields(appeal.body, { first_name: "Ines", donor_name: "Ines Marlowe", gift_amount: "", total_giving: "", org_name: "List Three Harbor" });
  const donor = ET.renderMergeFields(appeal.body, { first_name: "Ines", donor_name: "Ines Marlowe", gift_amount: "$170", total_giving: "$170", org_name: "List Three Harbor" });
  ok("§3 the appeal for someone with no gift has no \"given before\" line", !/given before/i.test(noGift), noGift);
  ok("§3 it asks friends of the org to join instead", /we're asking friends of List Three Harbor to join us/.test(noGift), noGift);
  ok("§3 for a donor the line is unchanged", /asking the people who have given before to go first/.test(donor), donor);
  const GS = await import("../shared/giftSentence.js");
  ok("§3 the same rule as TRUST-1's giftSentence (the block renderer and the send read it)",
    !/given before/.test(GS.withoutMissingGift(appeal.body, { hasGift: false })) && /given before/.test(GS.withoutMissingGift(appeal.body, { hasGift: true })));

  // ── §4 the logo everywhere ──
  const pub0 = await api("GET", `/org/${SLUG}/public`, null);
  const logoOf = r => (r.body && ((r.body.theme && r.body.theme.logo) || (r.body.org && r.body.org.theme && r.body.org.theme.logo))) || null;
  ok("§4 the fixture's giving page opens with its older logo", logoOf(pub0) === OLD_LOGO, { status: pub0.status, logo: String(logoOf(pub0)).slice(0, 40) });
  const br = await api("PUT", "/orgs/branding", tok, { brandAccent: "", logoData: NEW_LOGO });
  ok("§4 Branding saves", br.status === 200, br.status);
  const pub1 = await api("GET", `/org/${SLUG}/public`, null);
  ok("§4 the giving page shows the logo saved in Branding", logoOf(pub1) === NEW_LOGO, String(logoOf(pub1)).slice(0, 60));
  // Receipts and emails (server.js resolveOrgBrandTheme) read the giving page's logo first, then Branding's.
  const [ps1] = await q(`SELECT logo_data, logo_url FROM portal_settings WHERE org_id=$1`, [ORG]);
  ok("§4 receipts and emails read the same logo (the giving page's logo is Branding's now)", ps1 && ps1.logo_data === NEW_LOGO && !ps1.logo_url, ps1 && String(ps1.logo_data).slice(0, 40));
  await api("PUT", "/orgs/branding", tok, { brandAccent: "#8a3a24" });
  ok("§4 a colour-only save keeps the logo", logoOf(await api("GET", `/org/${SLUG}/public`, null)) === NEW_LOGO);
  await q(`DELETE FROM portal_settings WHERE org_id=$1`, [ORG]);
  ok("§4 with no giving-page settings at all, the giving page still reads Branding's logo", logoOf(await api("GET", `/org/${SLUG}/public`, null)) === NEW_LOGO);

  // ── §5 the demo seed (read only: this suite never signs in to it) ──
  const DEMO = require("../scripts/ci/seed-demo.js").ORG;
  const subs = await q(`SELECT r.status, r.current_period_end IS NOT NULL AS has_next,
                               (SELECT COUNT(*)::int FROM gifts g WHERE g.org_id = r.org_id AND g.recurring_subscription_id = r.id AND g.amount > 0) AS gifts
                          FROM recurring_subscriptions r WHERE r.org_id = $1 AND r.interval = 'month'`, [DEMO]);
  const steady = subs.filter(s => s.status === "active" && s.has_next && s.gifts >= 6).length;
  ok("§5 the demo has at least two active monthly donors with 6+ gifts and a next date", steady >= 2, { steady, subs: subs.length });
  ok("§5 and a canceled one", subs.some(s => s.status === "canceled" && s.gifts >= 1), subs.filter(s => s.status !== "active"));

  const why = (() => {
    if (!fs.existsSync(path.join(DIST, "assets"))) return "client/dist not built";
    const apiHost = (process.env.BASE || "http://localhost:5601").replace(/^https?:\/\//, "");
    const js = fs.readdirSync(path.join(DIST, "assets")).filter(f => f.endsWith(".js"));
    if (!js.some(f => fs.readFileSync(path.join(DIST, "assets", f), "utf8").includes(apiHost))) return "client/dist not built against the local API";
    try { require(PW); } catch { return "Playwright not found (set PLAYWRIGHT_DIR)"; }
    return null;
  })();
  if (browserLegOrSkip(why, "(browser leg)")) { await reset(ORG); await closeDb(); summary(); return; }

  const lg = await api("POST", "/auth/login", null, { email: A.email, password: "loadtest1234" });
  const seedAuth = ([tk, u, o]) => { localStorage.setItem("npe_token", tk); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); };
  const authArgs = [lg.body.token, JSON.stringify(lg.body.user), JSON.stringify(lg.body.org)];
  const { chromium } = require(PW);
  const browser = await chromium.launch();
  // The service worker is off so the slow answers below are the page's own.
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
  await ctx.addInitScript(seedAuth, authArgs);
  const page = await ctx.newPage();
  const settle = async () => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(400); };

  // ── §1 Cmd+K on a slow connection ──
  await page.goto(`${APP}/dashboard`, { waitUntil: "networkidle", timeout: 60000 });
  await page.route(u => /\/search\?q=/.test(String(u)), async r => { await new Promise(res => setTimeout(res, 900)); await r.continue(); });
  await page.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
  let seenWhileTyping = false, typedWhenSeen = "";
  for (const ch of "Marlowe") {
    await page.keyboard.type(ch);
    await page.waitForTimeout(300);
    // Read without waiting: a locator's innerText waits for the dropdown to
    // appear, which would hold the typing until the answer landed.
    const drop = await page.evaluate(() => (document.querySelector('[data-testid="search-dropdown"]') || {}).innerText || "");
    if (!seenWhileTyping && drop.includes("Ines Marlowe")) { seenWhileTyping = true; typedWhenSeen = await page.locator('[data-testid="global-search"]').inputValue(); }
  }
  ok("§1 Cmd+K shows the person in the dropdown while she is still typing", seenWhileTyping && typedWhenSeen.length < "Marlowe".length, { seenWhileTyping, typedWhenSeen });
  await page.waitForTimeout(1500);
  const drop1 = await page.locator('[data-testid="search-dropdown"]').innerText().catch(() => "");
  ok("§1 the finished word's answer lists every Marlowe", ["Ines Marlowe", "Teodor Marlowe", "Philippa Marlowe-Hart"].every(n => drop1.includes(n)), drop1.slice(0, 200));
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/donors\/d_l3_/, { timeout: 8000 }).catch(() => {});
  ok("§1 the arrow keys move through the results and Enter opens the highlighted one", /\/donors\/d_l3_(17|93|181)$/.test(new URL(page.url()).pathname), page.url());
  await page.unroute(u => /\/search\?q=/.test(String(u))).catch(() => {});

  // ── FIX-101 · Enter, pages and settings by name, Escape ──
  // Red on main: "Philipa Marlowe" found nobody; "connections", "audit log" and "groups" said "No matches"; after a Tab, Escape
  // did nothing; the list stayed up on the next page; and a viewer was offered Settings → Trash.
  {
    const K = process.platform === "darwin" ? "Meta+k" : "Control+k";
    const drop = pg => pg.locator('[data-testid="search-dropdown"]');
    const type = async (pg, text) => {
      await pg.keyboard.press(K); await pg.keyboard.type(text);
      await pg.waitForResponse(r => new URL(r.url()).pathname.endsWith("/search") && new URL(r.url()).searchParams.get("q") === text, { timeout: 8000 }).catch(() => {});
      await pg.waitForTimeout(350);
    };
    const words = async pg => (await drop(pg).innerText().catch(() => "")).replace(/\s+/g, " ");
    await page.goto(`${APP}/dashboard`, { waitUntil: "networkidle" });
    await type(page, "Philipa Marlowe");
    const offered = await words(page);
    ok("FIX-101 a misspelled name shows the person, and says it is a close spelling", /Philippa Marlowe-Hart Matched a close spelling/.test(offered), offered);
    await page.keyboard.press("Enter"); await page.waitForTimeout(500);
    ok("FIX-101 Enter never opens a close spelling: the list stays open", new URL(page.url()).pathname === "/dashboard" && await drop(page).isVisible(), page.url());
    await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter");
    await page.waitForURL(/\/donors\/d_l3_181/, { timeout: 8000 }).catch(() => {});
    ok("FIX-101 one arrow down and Enter opens it", /\/donors\/d_l3_181$/.test(new URL(page.url()).pathname), page.url());
    // Enter while the answer is still on its way: the same.
    await page.goto(`${APP}/dashboard`, { waitUntil: "networkidle" });
    await page.keyboard.press(K); await page.keyboard.type("Philipa Marlowe"); await page.keyboard.press("Enter");
    await page.waitForTimeout(1500);
    ok("FIX-101 nor does an Enter pressed before the answer lands", new URL(page.url()).pathname === "/dashboard" && await drop(page).isVisible(), page.url());
    for (const [typed, want] of [["connections", /section=connections/], ["audit log", /section=audit/], ["dark mode", /section=preferences.*subtab=appearance/], ["groups", /\/groups/]]) {
      await page.goto(`${APP}/dashboard`, { waitUntil: "networkidle" });
      await page.keyboard.press(K); await page.keyboard.type(typed); await page.keyboard.press("Enter");
      await page.waitForURL(want, { timeout: 8000 }).catch(() => {});
      ok(`FIX-101 "${typed}" and Enter opens it`, want.test(page.url()), page.url());
    }
    await page.goto(`${APP}/dashboard`, { waitUntil: "networkidle" });
    await type(page, "Marlowe"); await page.keyboard.press("Tab");
    const onRow = await page.evaluate(() => !!document.activeElement.closest('[data-testid="search-dropdown"]'));
    const upAfterTab = await drop(page).isVisible();
    await page.keyboard.press("Escape"); await page.waitForTimeout(150);
    ok("FIX-101 Tab moves into the results, and Escape closes the list from there", onRow && upAfterTab && !(await drop(page).isVisible()), { onRow, upAfterTab });
    await type(page, "");
    ok("FIX-101 the list opens again", await drop(page).isVisible());
    await page.evaluate(() => { document.querySelector('.app-sidebar [data-nav-id="tasks"]').click(); });   // a move with no press on the page, as Back is
    await page.waitForURL(/tasks/, { timeout: 8000 }).catch(() => {}); await page.waitForTimeout(200);
    ok("FIX-101 and going to another page closes it", /tasks/.test(page.url()) && !(await drop(page).isVisible()), page.url());

    // A page or a setting she doesn't have is never offered: what each role's own menu and Settings list, and no more.
    for (const [role, never, has] of [["staff", { billing: /Billing/, "audit log": /Audit log/, trash: /Trash/, "major gifts": /Major/ }, { connections: /Connections/, reports: /Reports/ }],
      ["viewer", { billing: /Billing/, team: /^Team\n/, connections: /Connections/, trash: /Trash/ }, { reports: /Reports/, "tax receipts": /Tax Receipts/i }],
      ["volunteer_coordinator", { reports: /Reports/, finance: /Finance/, "tax receipts": /Receipts/, memberships: /Memberships/, connections: /Connections/ }, { volunteers: /Volunteers/, appearance: /Appearance/ }]]) {
      const email = `list3-${role}@example.org`;
      await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Role Gapwell',$5)`, ["u_l3_" + role, ORG, email, pw, role]);
      const me = (await api("POST", "/auth/login", null, { email, password: "loadtest1234" })).body;
      const rctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
      await rctx.addInitScript(seedAuth, [me.token, JSON.stringify(me.user), JSON.stringify(me.org)]);
      const rp = await rctx.newPage();
      await rp.goto(`${APP}/dashboard`, { waitUntil: "domcontentloaded" });
      await rp.locator('[data-testid="global-search"]').waitFor({ timeout: 30000 }); await rp.waitForTimeout(1500);
      const goTo = async text => { await rp.locator('[data-testid="global-search"]').fill(""); await type(rp, text); return rp.locator('[data-testid="search-result"]').allInnerTexts(); };
      const wrong = [], missing = [];
      for (const [t, re] of Object.entries(never)) { const rows = await goTo(t); if (rows.some(x => re.test(x))) wrong.push([t, rows]); }
      for (const [t, re] of Object.entries(has)) { const rows = await goTo(t); if (!rows.some(x => re.test(x))) missing.push([t, rows]); }
      ok(`FIX-101 a ${role.replace("_", " ")} is never offered a page or setting they don't have`, wrong.length === 0, wrong);
      ok(`FIX-101 and finds the ones they do`, missing.length === 0, missing);
      await rctx.close();
    }
  }

  // ── FIX-88 · what she types while the page opens stays in order ──
  // The bar's box is a stand-in until the search's code is in (TopBar.jsx SearchBox). The real box put the caret after what
  // was typed a moment after it was drawn, so a letter typed in that moment ended up behind the caret: "Marlowe" read
  // "Mrlowea" and found nobody. Here the code is held, the swap takes 30 ms as it does on a slow computer, and one letter is
  // typed right after it.
  {
    let letGo; const held = new Promise(r => { letGo = r; });
    const isSearch = u => /\/GlobalSearch[^/]*\.js/.test(String(u));
    await page.route(isSearch, async r => { await held; await r.continue().catch(() => {}); });
    await page.goto(`${APP}/dashboard`, { waitUntil: "domcontentloaded" });
    const box = page.locator('[data-testid="global-search"]');
    await box.click(); await page.keyboard.type("M");
    await page.evaluate(() => {
      const was = document.querySelector('[data-testid="global-search"]');
      document.addEventListener("focusin", () => { const t = performance.now(); while (performance.now() - t < 30); }, { capture: true, once: true });
      new MutationObserver((_, o) => {
        const now = document.querySelector('[data-testid="global-search"]');
        if (!now || now === was) return;
        o.disconnect(); window.__swapped = true; document.execCommand("insertText", false, "a");
      }).observe(document.body, { childList: true, subtree: true });
    });
    letGo();
    await page.waitForFunction(() => window.__swapped, null, { timeout: 20000 });
    await page.waitForTimeout(200);
    await page.keyboard.type("rlowe");
    const typed = await box.inputValue();
    ok("FIX-88 a name typed while the search box is still loading keeps its letters in order", typed === "Marlowe", typed);
    await page.unroute(isSearch).catch(() => {});
  }

  // ── FIX-61 · a page she has left asks for nothing more ──
  // Leaving a profile cut off its bundles, and the closing page asked for every read in them again, one by one; some went
  // out as Donors opened and never ended, so "/donors" waited on them. The bundles are held here, so each leaving happens
  // while they are out, at moments swept across the opening. Red on main: about 3 of the 10 hang, waiting on /privacy and /me.
  {
    const isBundle = u => /\/bundle(\?|$)/.test(String(u));
    await page.route(isBundle, async r => { await new Promise(go => setTimeout(go, 800)); await r.continue().catch(() => {}); });
    const out = new Set(), hung = []; let slowest = 0;
    const asks = r => out.add(r), ends = r => out.delete(r);
    page.on("request", asks); page.on("requestfinished", ends); page.on("requestfailed", ends);
    for (let i = 0; i < 10; i++) {
      await page.goto(`${APP}/dashboard`, { waitUntil: "load" });
      await page.locator('[data-testid="global-search"]').waitFor();
      await page.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
      await page.keyboard.type("Marlowe");
      await page.locator('[data-testid="search-dropdown"]').getByText("Ines Marlowe").first().waitFor();
      await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter");
      await page.waitForURL(/\/donors\/d_l3_/, { timeout: 8000 });
      await page.waitForTimeout(i * 40);
      out.clear(); const from = performance.now();
      await page.goto(`${APP}/donors`, { waitUntil: "networkidle", timeout: 12000 }).catch(() => { hung.push([...out].map(r => new URL(r.url()).pathname)); });
      await page.locator(".dir-donor-row").first().waitFor({ timeout: 20000 });
      slowest = Math.max(slowest, performance.now() - from);
    }
    page.off("request", asks); page.off("requestfinished", ends); page.off("requestfailed", ends); await page.unroute(isBundle);
    ok("§1 Donors opens and goes quiet after a profile left while it loads, 10 of 10", hung.length === 0, { neverEnded: hung, slowest: Math.round(slowest) });
  }

  // ── §2 (screen half) picking the view puts its sort back ──
  // PROFILE-SPEED-1: when the page never goes quiet, say what was still on its way.
  const inflight = new Map(), t0 = performance.now(), seen = r => inflight.delete(r);
  const asked = r => inflight.set(r, Math.round(performance.now() - t0));
  page.on("request", asked); page.on("requestfinished", seen); page.on("requestfailed", seen);
  await page.goto(`${APP}/donors`, { waitUntil: "networkidle" }).catch(e => {
    throw new Error(e.message.split("\n")[0] + " · still in flight: " + [...inflight].map(([r, at]) => `${r.method()} ${r.url().replace(/^https?:\/\/[^/]+/, "").slice(0, 120)} (from ${at} ms)`).join(" | "));
  });
  page.off("request", asked); page.off("requestfinished", seen); page.off("requestfailed", seen);
  await page.locator(".dir-donor-row").first().waitFor({ timeout: 30000 });
  await settle();
  const sortBefore = await M.valueIn(page, "options", "dir-sort").catch(() => null);
  await M.openView(page, back.id || (sv.body.view || {}).id || "");
  await settle();
  const sortAfter = await M.valueIn(page, "options", "dir-sort").catch(() => null);
  const u2 = new URL(page.url());
  ok("§2 the list opened on its own order", sortBefore === "", sortBefore);
  ok("§2 picking the saved view sorts by last gift, oldest first", sortAfter === "last_gift_date" && u2.searchParams.get("sort") === "last_gift_date" && u2.searchParams.get("dir") === "asc",
    { sortAfter, url: page.url() });
  const firstRow = await page.locator(".dir-donor-row").first().innerText().catch(() => "");
  const oldest = people.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))[0];
  ok("§2 and the first row is the person whose last gift is oldest", firstRow.includes(oldest.name), { want: oldest.name, got: firstRow.slice(0, 60) });
  // Save one from the screen, sorted by last gift newest first, and open it again.
  await page.goto(`${APP}/donors?sort=last_gift_date&dir=desc`, { waitUntil: "networkidle" });
  await settle();
  await M.saveView(page, "Newest last gift first");
  await settle();
  const [saved] = await q(`SELECT sort_by, sort_dir FROM donor_list_views WHERE org_id=$1 AND name='Newest last gift first'`, [ORG]).catch(() => [null]);
  ok("§2 a view saved from the screen stores the sort on screen", saved && saved.sort_by === "last_gift_date" && saved.sort_dir === "desc", saved);

  // ── FIX-155 · every word on the dark bar over the list can be read ──
  // Two people ticked and a group chosen: "Add 2" was ink on ink (1.0:1), and the sentence after it and Clear were a grey
  // made for a white page (2.4:1). The same control is on Audience in Communications. Each state is read in light and dark.
  {
    const { readBothWays } = require("./lib/looks");
    const made = await api("POST", "/groups", tok, { name: "Garden volunteers", kind: "static" });
    ok("FIX-155 the group is made", made.status < 300 && !!made.body.id, made.status);
    const isAdd = u => new URL(String(u)).pathname.endsWith(`/groups/${made.body.id}/members`);
    for (const [where, url, row, bar] of [["Donors", "/donors", ".dir-donor-row", "dir-bulk-bar"], ["Audience", "/app/communications?subtab=audience", '[data-testid="audience-row"]', "audience-selected"]]) {
      await page.goto(APP + url, { waitUntil: "domcontentloaded" });
      await page.locator(row).first().waitFor({ timeout: 30000 });
      await settle();
      for (const i of [0, 1]) await page.locator(row).nth(i).locator('input[type="checkbox"]').first().check();
      const at = page.locator(`[data-testid="${bar}"]`), ctl = at.locator('[data-testid="bulk-add-to-group"]');
      await ctl.locator("select").selectOption(made.body.id);
      await ctl.getByRole("button", { name: "Add 2", exact: true }).waitFor({ timeout: 10000 });
      ok(`FIX-155 ${where}: the bar has Clear and Add 2 on it`, await at.getByRole("button", { name: "Clear", exact: true }).isVisible());
      await readBothWays(page, ok, `FIX-155 ${where}, a group chosen`);
      // Refused first, then added: both sentences are read.
      await page.route(isAdd, r => r.fulfill({ status: 500, contentType: "application/json", headers: { "access-control-allow-origin": APP, "access-control-allow-credentials": "true" }, body: "{}" }));
      await ctl.getByRole("button", { name: "Add 2", exact: true }).click();
      const said = ctl.getByRole("status");
      await said.filter({ hasText: /\w/ }).waitFor({ timeout: 10000 }).catch(() => {});
      const refused = await said.innerText({ timeout: 1000 }).catch(() => "");
      ok(`FIX-155 ${where}: a refusal is said, and to a screen reader`, /\w/.test(refused) && !/added to/.test(refused), refused);
      await readBothWays(page, ok, `FIX-155 ${where}, refused`);
      await page.unroute(isAdd);
      await ctl.getByRole("button", { name: "Add 2", exact: true }).click();
      await ctl.getByText(/added to Garden volunteers|already in/).waitFor({ timeout: 10000 }).catch(() => {});
      const added = await said.innerText({ timeout: 1000 }).catch(() => "");
      ok(`FIX-155 ${where}: the sentence after Add is said too`, /Garden volunteers/.test(added), added);
      await readBothWays(page, ok, `FIX-155 ${where}, after Add`);
    }
  }
  await ctx.close();

  // ── §4 (screen half) the giving page draws the logo, not the initial badge ──
  const gctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
  const gp = await gctx.newPage();
  await gp.goto(`${APP}/give/${SLUG}`, { waitUntil: "networkidle", timeout: 60000 });
  await gp.waitForTimeout(500);
  const srcs = await gp.locator("img").evaluateAll(xs => xs.map(x => x.getAttribute("src") || ""));
  ok("§4 the public giving page draws the uploaded logo", srcs.includes(NEW_LOGO), srcs.map(s => s.slice(0, 40)));
  await gctx.close();

  // ── §6 /app on a phone: no jump ──
  // The phone the perf check uses (tests/lib/phone.js), slow 4G, the CPU slowed, cold.
  const pctx = await browser.newContext({ ...PHONE, serviceWorkers: "block" });
  await pctx.addInitScript(seedAuth, authArgs);
  await pctx.addInitScript(() => {
    window.__cls = 0; window.__shifts = [];
    try {
      new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) {
        window.__cls += e.value;
        window.__shifts.push(`${Math.round(e.startTime)} ms ${e.value.toFixed(3)} ` + (e.sources || []).map(s => s.node && (s.node.getAttribute && (s.node.getAttribute("data-testid") || s.node.className))).join("|"));
      } }).observe({ type: "layout-shift", buffered: true });
    } catch { /* nothing to observe */ }
  });
  const pp = await pctx.newPage();
  const cdp = await pctx.newCDPSession(pp);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  await cdp.send("Network.emulateNetworkConditions", SLOW_4G);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await pp.goto(`${APP}/app`, { waitUntil: "load", timeout: 90000 });
  await pp.waitForLoadState("networkidle", { timeout: 60000 }).catch(() => {});
  await pp.waitForTimeout(1000);
  const ph = await pp.evaluate(() => ({ cls: window.__cls, shifts: window.__shifts, at: location.pathname }));
  ok("§6 /app lands on Home", ph.at === "/dashboard", ph.at);
  ok("§6 with layout shift under 0.05 on a phone", ph.cls < 0.05, { cls: Math.round(ph.cls * 1000) / 1000, shifts: ph.shifts.slice(0, 4) });
  await pctx.close();

  await browser.close();
  if (process.env.LIST3_KEEP !== "1") await reset(ORG);
  await closeDb();
  summary();
})().catch(async e => { console.error(e); ok("the suite ran to the end", false, String(e && e.stack || e).slice(0, 300)); await closeDb().catch(() => {}); summary(); });
