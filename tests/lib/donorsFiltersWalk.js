// tests/lib/donorsFiltersWalk.js · HONEST-9 item 5, in smoke-walk's dead-control pass (deadControlWalk.js).
// EVERY CONTROL ON DONORS EITHER WORKS OR SAYS WHY IT CAN'T.
//
// The fleet (staging, Dec 6):
//   · "The 'Last gift' filter opens with all 5 options disabled and no explanation." It waited for /donors/list-pins,
//     which also counts every tab; on a big org it opened disabled.
//   · "No meeting in 90 days" and "Warm but not asked this year" opened a panel whose count read "…people" and
//     never resolved, while the list behind stayed unfiltered.
//   · "Import & tools" (Import since FIX-102) did not close on Esc, and its backdrop covered its own toggle.
//   · Search put unrelated households above an exact name match ("Show households together" ranked by giving).
// HOW IT GOES RED (each run on main's code): Last gift disabled at open with no title; the quick filter leaves the
// directory drawn under its panel; Esc leaves the menu open; the point under the toggle is the backdrop.
//
// FIX-102 · ONE ROW OF CONTROLS, THEN HER DONORS, AND EVERYTHING THAT WAS THERE IS STILL THERE (calmerDonors, below).
// On main at 1440 by 900 the first donor was 649 px down, on a phone 1,294 px, and Owner could be chosen in two places.
// HOW IT GOES RED: draw the old owner menu above the list again ("two places"); add a second row of controls (the row is
// taller than 40 px, the first donor drops off the phone's screen); drop an item, or its handler, from a menu.
"use strict";

const M = require("./donorsMenus");
const BASE = process.env.BASE || "http://localhost:5601";

async function donorsFiltersAnswer(page, { APP, ok }) {
  await page.goto(APP + "/donors", { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
  await M.openMenu(page, "filters", '[data-testid="chip-last-gift"]').catch(() => {});
  const lg = page.locator('[data-testid="chip-last-gift"]').first();
  const at = await lg.evaluate(el => ({ disabled: el.disabled, title: el.title || "", off: [...el.options].filter(o => o.value && o.disabled).length })).catch(() => null);
  ok("Donors · Last gift opens usable, or says why it can't", !!at && (!at.disabled || at.title.length > 0) && at.off === 0, at);

  for (const [tid, panel] of [["filter-no-meeting", "no-recent-meeting"], ["filter-warm-not-asked", "warm-not-asked"]]) {
    await page.goto(APP + "/donors", { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
    await M.openList(page, tid === "filter-no-meeting" ? "nomeeting" : "warm").catch(() => {});
    // the count resolves (a number, or the sentence saying it could not), never "…" for good
    await page.waitForFunction(p => { const el = document.querySelector(`[data-testid="${p}"]`); return !!el && !/…\s*people/.test(el.innerText); }, panel, { timeout: 25000 }).catch(() => {});
    const r = await page.evaluate(p => { const el = document.querySelector(`[data-testid="${p}"]`);
      return { shown: !!el, text: el ? el.innerText.replace(/\s+/g, " ").slice(0, 160) : "", note: !!document.querySelector('[data-testid="quick-filter-list-note"]') }; }, panel);
    ok(`Donors · ${tid}: the count resolves and the list behind is the panel's`, r.shown && !/…\s*people/.test(r.text) && r.note, r);
  }

  await page.goto(APP + "/donors", { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
  const tools = page.locator('[data-testid="donors-tools-toggle"]').first();
  await tools.waitFor({ timeout: 15000 }).catch(() => {});
  await tools.click().catch(() => {}); await page.waitForTimeout(400);
  const opened = await tools.getAttribute("aria-expanded").catch(() => null);
  const box = await tools.boundingBox().catch(() => null);
  const onTop = box ? await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return !!e && !!e.closest('[data-testid="donors-tools-toggle"]'); }, [box.x + box.width / 2, box.y + box.height / 2]) : false;
  await page.keyboard.press("Escape"); await page.waitForTimeout(400);
  const after = await tools.getAttribute("aria-expanded").catch(() => null);
  ok("Donors · Import: its toggle stays on top while open, and Esc closes it", opened === "true" && onTop && after === "false", { opened, onTop, after });

  // An exact name comes first: the list's own first name, searched for in full, is the first row.
  await page.goto(APP + "/donors", { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
  await page.waitForTimeout(2500);
  const names = await page.evaluate(() => { const seen = new Set(), out = [];
    for (const a of document.querySelectorAll('.app-content a[href^="/donors/d_"]')) { const t = a.innerText.trim(); if (t && !seen.has(t)) { seen.add(t); out.push(t); } }
    return out; });
  const want = names.find(n => n.split(/\s+/).length >= 2) || names[0];
  if (want) {
    const sb = page.locator(".donors-search").first();
    await sb.fill(want).catch(() => {});
    await page.waitForFunction(w => new URL(location.href).searchParams.get("q") === w, want, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(2500);
    const first = await page.evaluate(() => { for (const a of document.querySelectorAll('.app-content a[href^="/donors/d_"]')) { const t = a.innerText.trim(); if (t) return t; } return null; });
    ok("Donors · search: the exact name is the first row", first === want, { want, first });
  } else ok("Donors · search: the list has a name to search for", false);

  await calmerDonors(page, { APP, ok });
}

// ── FIX-102 ──────────────────────────────────────────────────────────────────
async function calmerDonors(page, { APP, ok }) {
  const was = page.viewportSize() || { width: 1440, height: 1000 };
  const list = async (path = "/donors") => {
    await page.goto(APP + path, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
    await page.locator(".dir-donor-row:visible, .dir-m-name:visible").first().waitFor({ timeout: 25000 }).catch(() => {});
    await page.waitForTimeout(500);
  };
  const num = t => { const m = /\d[\d,]*/.exec(String(t || "")); return m ? Number(m[0].replace(/,/g, "")) : null; };
  const foot = async () => {
    await page.waitForFunction(() => { const e = document.querySelector('[data-testid="dir-count"]'); return !!e && /\d/.test(e.innerText); }, null, { timeout: 15000 }).catch(() => {});
    return num(await page.locator('[data-testid="dir-count"]').first().innerText({ timeout: 2000 }).catch(() => ""));
  };
  const openList = () => page.locator('[data-testid="more-lists-toggle"]').first().getAttribute("data-open-list", { timeout: 3000 }).catch(() => null);

  // The first donor is on the first screen, whole, and the controls above the list are one row.
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await list();
    const at = await page.evaluate(() => {
      const seen = q => [...document.querySelectorAll(q)].find(r => r.offsetParent !== null), row = seen(".dir-donor-row") || (seen(".dir-m-name") && seen(".dir-m-name").closest('[role=link],[role=button],a,li') ) || seen(".dir-m-name"), bar = document.querySelector('[data-testid="donors-list-row"]');
      const nav = [...document.querySelectorAll("nav,[class*=bottom-nav]")].filter(n => getComputedStyle(n).position === "fixed" && n.getBoundingClientRect().top > innerHeight / 2 && n.offsetHeight > 0).map(n => n.getBoundingClientRect().top);
      return { bottom: row ? Math.round(row.getBoundingClientRect().bottom) : null, ends: Math.round(Math.min(innerHeight, ...nav)), bar: bar ? Math.round(bar.getBoundingClientRect().height) : null, wide: document.documentElement.scrollWidth - innerWidth };
    });
    // on a computer, in its top two fifths: main's was on the first screen too, 649 px down
    ok(`Donors at ${width} by ${height}: the first donor is on the first screen, whole${width > 1000 ? ", in the top 360 px" : ""}`, at.bottom !== null && at.bottom <= (width > 1000 ? 360 : at.ends), at);
    ok(`Donors at ${width} by ${height}: ${width > 1000 ? "one row of controls, 40 px tall" : "search and one row of three buttons"}, nothing off to the side`, at.bar !== null && at.bar <= (width > 1000 ? 41 : 98) && at.wide <= 0, at);
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  // Owner can be chosen in one place, whichever menu is open.
  const ownerMenus = () => page.evaluate(() => [...document.querySelectorAll("select")].filter(s => s.offsetParent !== null && /^(No owner|All owners|Owner: anyone)$/m.test([...s.options].map(o => o.text.trim()).join("\n"))).length);
  await list();
  const rest = await ownerMenus(), places = {};
  for (const id of ["filters", "options", "lists", "import"]) { await M.openMenu(page, id).catch(() => {}); places[id] = await ownerMenus(); await M.closeMenu(page).catch(() => {}); }
  ok("Donors · Owner can be chosen in exactly one place, in Filters", rest === 0 && places.filters === 1 && places.options + places.lists + places.import === 0, { rest, ...places });

  // Set it: one chip, the 1 on Filters, the count the list's own. Off again: the list and the count are back.
  const before = await foot();
  const mine = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem("npe_user") || "{}").id; } catch { return null; } });
  await M.setFilter(page, "chip-owner", mine).catch(() => {});
  await page.waitForFunction(() => /[?&]owner=/.test(location.search), null, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(1500);
  const on = { foot: await foot(), line: num(await page.locator('[data-testid="filter-count"]').innerText({ timeout: 3000 }).catch(() => "")), chips: await page.locator('[data-testid="filter-chip"]').allInnerTexts(),
    badge: await page.locator('[data-testid="donors-filters-count"]').innerText({ timeout: 3000 }).catch(() => "") };
  ok("Donors · an owner chosen shows one chip, a 1 on Filters, and the count of the list", on.chips.length === 1 && /owner/i.test(on.chips[0]) && on.badge === "1" && on.line === on.foot && on.foot > 0 && on.foot < before, { before, ...on });
  await page.locator('[data-testid="filter-chip-remove"]').first().click({ timeout: 3000 }).catch(() => {});
  await page.waitForFunction(() => !/[?&]owner=/.test(location.search), null, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(1500);
  const off = { foot: await foot(), line: await page.locator('[data-testid="filter-line"]').count(), badge: await page.locator('[data-testid="donors-filters-count"]').count() };
  ok("Donors · the chip taken off: the whole list and its count are back, and the line is gone", off.foot === before && off.line === 0 && off.badge === 0, { before, ...off });

  // Esc closes each menu and the focus is back on its button; opening one closes another.
  const stuck = [];
  for (const [id, toggle] of Object.entries(M.TOGGLE)) {
    await M.openMenu(page, id).catch(() => stuck.push(`${id} did not open`));
    await page.keyboard.press("Escape"); await page.waitForTimeout(250);
    if (await M.isOpen(page, id)) stuck.push(`${id} stays open on Esc`);
    if ((await page.evaluate(() => (document.activeElement && document.activeElement.dataset.testid) || "")) !== toggle) stuck.push(`${id}: the focus is not back on its button`);
  }
  await M.openMenu(page, "lists").catch(() => {}); await M.openMenu(page, "options").catch(() => {});
  if (await M.isOpen(page, "lists")) stuck.push("two menus open at once");
  await M.closeMenu(page).catch(() => {});
  ok("Donors · Esc closes each of the four menus and gives the focus back, and one is open at a time", stuck.length === 0, stuck);

  // More lists: each item opens, and the row then says which list is open.
  const items = panel => panel.locator("button").evaluateAll(bs => bs.map((b, i) => ({ i, id: b.dataset.testid || "", key: b.dataset.view || b.dataset.tab || "", label: (b.querySelector("span span") || b).innerText.trim().split("\n")[0] })));
  const dead = [];
  await list();
  const all = await items(await M.openMenu(page, "lists", '[data-testid="view-health"]'));
  for (const need of ["call-list-open", "view-reengage", "filter-no-meeting", "filter-warm-not-asked", "view-team", "view-health", "dir-people-donors", "dir-people-contacts", "dir-people-everyone", "donor-tabs-edit"]) if (!all.some(x => x.id === need)) dead.push(`${need} is missing`);
  for (const it of all) {
    if (/^(dir-people-donors|donor-tab-(?!view))/.test(it.id)) continue;   // the list she is on, and a built-in tab that did not fit: both open a tab, not a name under More lists
    await list();
    const panel = await M.openMenu(page, "lists", '[data-testid="view-health"]').catch(() => null);
    if (!panel) { dead.push(`${it.label}: More lists did not open`); continue; }
    await panel.locator("button").nth(it.i).click({ timeout: 5000 }).catch(e => dead.push(`${it.label}: ${e.message.split("\n")[0]}`));
    if (it.id === "donor-tabs-edit") { if (!(await page.locator('[data-testid="donor-tabs-arrange"]').count())) dead.push("Arrange the tabs opened nothing"); continue; }
    if (it.id === "dir-people-contacts" || it.id === "dir-people-everyone") it.label = it.id === "dir-people-contacts" ? "Contacts" : "Everyone";
    if (it.id === "everyone-breakdown-open") { if (!(await page.locator('[data-testid="everyone-breakdown"]').waitFor({ timeout: 5000 }).then(() => true).catch(() => false))) dead.push(`${it.label}: opened nothing`); continue; }
    await page.waitForTimeout(700);
    const said = await openList();
    if (said !== it.label && it.id !== "donor-tab-view") dead.push(`${it.label}: the row says ${said}`);
    if (!/^dir-people/.test(it.id) && await M.isOpen(page, "lists")) dead.push(`${it.label}: More lists stayed open over it`);
  }
  ok(`Donors · every item in More lists opens, and the row names it (${all.length} items)`, all.length >= 10 && dead.length === 0, dead);

  // Import: each item opens its own window.
  const shut = [];
  await list();
  const imports = await items(await M.openMenu(page, "import"));
  for (const it of imports) {
    await list();
    const panel = await M.openMenu(page, "import").catch(() => null);
    if (!panel) { shut.push(`${it.label}: Import did not open`); continue; }
    await panel.locator("button").nth(it.i).click({ timeout: 5000 }).catch(() => {});
    const opened = await page.waitForFunction(() => !document.querySelector('[data-testid="donors-menu-import"]') && [...document.querySelectorAll('[role=dialog],[aria-modal=true]')].some(d => d.getClientRects().length > 0 && d.innerText.trim().length > 20), null, { timeout: 10000 }).then(() => true).catch(() => false);
    if (!opened) shut.push(`${it.label}: opened nothing`);
  }
  ok(`Donors · every item in Import opens (${imports.map(x => x.label).join(", ")})`, imports.length >= 5 && shut.length === 0, shut);

  // List options: each one changes the list, or opens.
  const same = [];
  await list();
  const options = () => M.openMenu(page, "options", '[data-testid="dir-sort"]');
  const url = () => new URL(page.url()).search;
  await (await options()).locator('[data-testid="dir-sort"]').selectOption("name"); await page.waitForTimeout(900);
  if (!/sort=name/.test(url())) same.push("Sort by");
  const size = (await options()).locator('[data-testid="dir-page-size"]'), sizeWas = await size.inputValue();
  await size.selectOption("25"); await page.waitForTimeout(1500);
  const rows = await page.locator(".dir-donor-row:visible").count();
  if (rows > 25 || rows < 1) same.push(`Rows on a page: 25 shows ${rows}`);
  await size.selectOption(sizeWas); await page.waitForTimeout(900);
  const tall = () => page.locator(".dir-donor-row:visible").first().evaluate(r => r.getBoundingClientRect().height);
  await (await options()).locator('[data-testid="dir-density-compact"]').click(); await page.waitForTimeout(400); const tight = await tall();
  await (await options()).locator('[data-testid="dir-density-comfortable"]').click(); await page.waitForTimeout(400); const roomy = await tall();
  if (!(tight < roomy)) same.push(`Row spacing: tight ${tight}, roomy ${roomy}`);
  const together = (await options()).locator('[data-testid="dir-households-together"] input'), held = await together.isChecked();
  await together.click(); await page.waitForTimeout(900);
  if ((await together.isChecked()) === held) same.push("Show households together");
  await together.click(); await page.waitForTimeout(600);
  await (await options()).locator('[data-testid="dir-view-start"]').click();
  if (!(await page.locator('[data-testid="dir-view-name"]').count())) same.push("Save this view");
  await page.keyboard.press("Escape"); await M.closeMenu(page).catch(() => {});
  const file = page.waitForEvent("download", { timeout: 30000 }).catch(() => null);
  await (await options()).locator('[data-testid="dir-export-csv"]').click().catch(() => {});
  if (!(await file)) same.push("Export CSV");
  await list();
  await (await options()).locator('[data-testid="dir-edit-columns"]').click();
  if (!(await page.locator("[role=dialog]", { hasText: "Choose columns" }).first().waitFor({ timeout: 5000 }).then(() => true).catch(() => false))) same.push("Choose columns");
  ok("Donors · every choice in List options changes the list or opens", same.length === 0, same);

  // Team: the card, GET /portfolio/officers and the rows behind the figure are one count and one sum, to the cent.
  await page.goto(APP + "/donors?view=team", { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
  await page.locator('[data-testid="team-totals"]').first().waitFor({ timeout: 20000 }).catch(() => {});
  const token = await page.evaluate(() => localStorage.getItem("npe_token"));
  const read = async path => (await fetch(BASE + path, { headers: { Authorization: "Bearer " + token } })).json();
  const cards = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-testid="team-card"]')].map(c => [c.dataset.owner, (c.querySelector('[data-testid="team-totals"]') || {}).innerText || ""])));
  const officers = ((await read("/portfolio/officers")).officers || []).filter(o => cards[o.id] !== undefined), differ = [];
  for (const o of officers) {
    let cents = 0, people = 0, got = 0, total = 1;
    for (let p = 1; got < total && p < 60; p++) {
      const r = await read(`/figures/officer-portfolio/rows?officer=${o.id}&page=${p}&pageSize=200`), some = r.rows || [];
      total = Number(r.totalRows) || 0; got += some.length; people += some.length; cents += some.reduce((t, x) => t + Math.round(Number(x.amount) * 100), 0);
      if (!some.length) break;
    }
    const [n, dollars] = cards[o.id].split("·");
    const shown = Number(String(dollars).replace(/[^\d.]/g, "")), exact = cents / 100;
    if (num(n) !== people || Number(o.portfolio_count) !== people || Math.round(Number(o.portfolio_giving) * 100) !== cents || (shown !== exact && shown !== Math.round(exact))) differ.push({ card: cards[o.id], route: [o.portfolio_count, o.portfolio_giving], rows: [people, exact] });
  }
  ok(`Donors · Team: each card, the owners' route and the rows behind the figure agree to the cent (${officers.length} people)`, officers.length > 0 && officers.some(o => Number(o.portfolio_count) > 0) && differ.length === 0, differ);
  await page.setViewportSize(was);
}

module.exports = { donorsFiltersAnswer, calmerDonors };
