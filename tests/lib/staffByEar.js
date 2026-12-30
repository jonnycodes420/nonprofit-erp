// tests/lib/staffByEar.js · FIX-298, staff. THE STAFF SCREENS WITH NO MOUSE AND NO PICTURE.
//
// Run by tests/smoke-walk.test.js: `heardOnScreen` on every screen the walk opens, `staffByKeyboard` once.
//
// 1. A NUMBER IS SAID AS IT IS DRAWN. Every figure's spoken name holds the number on it. Home's read "Raised this month.
//    How it is counted. Opens the rows behind it." and never the amount. A name that can drift from what is drawn is worse
//    than none, so the check compares the two on the page, on every screen, never the code's words.
// 2. ONE MAIN PART A SCREEN, and the browser tab names the screen.
// 3. Tab stays in the window it is in; Escape closes it and the cursor goes back to the button that opened it.
// 4. The Donors list sorts from its headings with Enter, a tick box names the person on its own row after a sort, and a
//    column moves with a button.
//
// HOW IT GOES RED: on main at f6e7b04 every part does. Planted since: a name without the number, a name with another
// number, a window with no guards, a tick box named from the row above, two mains.
"use strict";

/** What is wrong with the screen as it is heard. Reads only. */
const readScreen = () => {
  const seen = e => !!e.getClientRects().length;
  const squash = s => String(s || "").replace(/\s+/g, " ").trim();
  const figures = [...document.querySelectorAll("[data-shown]")].filter(seen);
  const mute = [];
  for (const e of figures) {
    const name = squash(e.getAttribute("aria-label") || e.textContent), shown = squash(e.getAttribute("data-shown"));
    // A link that opens a figure's rows ("See all 101") draws words and not the number, so its words are what is said.
    const inner = e.tagName === "circle" ? shown : squash(e.textContent), drawn = inner.includes(shown) ? shown : inner;
    // said right after the label and whole: "$1,250" is not said by "$1,250,000", nor a 2 by the 2 in "Jul 2026"
    const whole = new RegExp("(^|, )" + drawn.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![\\d%])(?![.,]\\d)");
    if (!drawn || !whole.test(name)) mute.push({ drawn, name: name.slice(0, 90) });
  }
  const mains = [...document.querySelectorAll("main,[role=main]")].filter(seen).length;
  return { figures: figures.length, mute, mains, title: document.title };
};

async function heardOnScreen(page, ok, what) {
  const r = await page.evaluate(readScreen).catch(e => ({ figures: 0, mute: [{ name: "could not read: " + e.message.slice(0, 80) }], mains: 0, title: "" }));
  ok(`${what}: every number drawn is in its spoken name (${r.figures} figures)`, r.mute.length === 0, r.mute.slice(0, 4));
  ok(`${what}: one main part on the page`, r.mains === 1, r.mains);
  ok(`${what}: the browser tab names the screen`, /^\S.* · Steward$/.test(r.title), r.title);
  return r;
}

/** Collects what a screen reader would be handed: words that arrive in a live part that was already there. */
const listen = page => page.evaluate(() => {
  if (window.__said) { window.__said.length = 0; return; }
  window.__said = [];
  const LIVE = "[role=status],[role=alert],[aria-live=polite],[aria-live=assertive]", known = new WeakSet(document.querySelectorAll(LIVE));
  new MutationObserver(list => {
    for (const m of list) {
      const at = (m.target.nodeType === 1 ? m.target : m.target.parentElement), live = at && at.closest(LIVE);
      if (live && known.has(live)) { const t = (live.textContent || "").trim(); if (t) window.__said.push(t); }
    }
    for (const e of document.querySelectorAll(LIVE)) known.add(e);
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
});
const said = (page, re, ms = 6000) => page.waitForFunction(s => (window.__said || []).some(t => new RegExp(s, "i").test(t)), re.source, { timeout: ms }).then(() => true, () => false);
const heard = page => page.evaluate(() => (window.__said || []).slice(-6));

const at = page => page.evaluate(() => {
  const e = document.activeElement;
  return { tid: e.getAttribute("data-testid"), text: (e.textContent || "").trim().slice(0, 40), label: e.getAttribute("aria-label"), inDialog: !!e.closest("[role=dialog]"), body: e === document.body };
});

async function staffByKeyboard(browser, auth, { ok, APP }) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
  await ctx.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
    [auth.token, JSON.stringify(auth.user), JSON.stringify(auth.org)]);
  const page = await ctx.newPage();
  const key = k => page.keyboard.press(k), wait = ms => page.waitForTimeout(ms);
  try {
    await page.goto(`${APP}/donors`, { waitUntil: "networkidle", timeout: 45000 });
    await page.waitForSelector(".dir-donor-row", { timeout: 20000 });

    // the first stop skips the menu
    await key("Tab");
    const first = await at(page);
    const skipSeen = await page.evaluate(() => { const r = document.activeElement.getBoundingClientRect(); return r.top >= 0 && r.left >= 0 && r.width > 20 && r.height > 10; });
    if (first.text === "Skip to the page") await key("Enter");   // on main the first stop is the wordmark, and Enter leaves
    await wait(100);
    const landed = await page.evaluate(() => document.activeElement.tagName);
    ok("§fix298 the first stop is \"Skip to the page\", seen, and it goes to the main part", first.text === "Skip to the page" && skipSeen && landed === "MAIN", { first, skipSeen, landed });
    ok("§fix298 the side menu is a menu called \"Main menu\"", await page.getByRole("navigation", { name: "Main menu" }).count() === 1);

    // the search box: Tab goes past it with nothing opening; the down arrow opens it
    const box = page.locator('[data-testid="global-search"]'), list = page.locator('[data-testid="search-dropdown"]');
    await page.evaluate(() => document.querySelector(".app-sidebar a, .app-sidebar button").focus());
    for (let i = 0; i < 12 && (await at(page)).tid !== "global-search"; i++) await key("Shift+Tab");
    await wait(1200);
    const onBox = (await at(page)).tid === "global-search", quiet = await list.count() === 0;
    await key("ArrowDown");
    const opened = await list.waitFor({ timeout: 8000 }).then(() => true, () => false);
    ok("§fix298 Tab to the search box opens nothing; the down arrow opens it", onBox && quiet && opened, { onBox, quiet, opened });
    await key("Escape");

    // Record a gift: forty Tabs, each way, never leave it
    const gift = page.locator('[data-testid="donors-record-gift"]');
    for (const press of ["Tab", "Shift+Tab"]) {
      await gift.focus(); await key("Enter");
      await page.waitForSelector("[role=dialog]", { timeout: 10000 }); await wait(500);
      const out = [], stops = new Set();
      for (let i = 0; i < 40; i++) { await key(press); const a = await at(page); stops.add(a.tid || a.label || a.text); if (!a.inDialog) out.push([i + 1, a.tid || a.text]); }
      ok(`§fix298 Record a gift: ${press} forty times never leaves it`, out.length === 0 && stops.size > 3, { out: out.slice(0, 5), stops: stops.size });
      await key("Escape"); await wait(400);
      const back = await at(page);
      ok(`§fix298 …and Escape closes it, back on its button (${press})`, await page.locator("[role=dialog]").count() === 0 && back.tid === "donors-record-gift", back);
    }

    // Donors: a heading sorts with Enter, and says how the list is sorted
    const names = () => page.$$eval(".dir-donor-row", rs => rs.map(r => { const a = r.querySelector("[data-donor-link]"), b = r.querySelector("input[type=checkbox]"); return { name: a.textContent.trim(), tick: b.getAttribute("aria-label") }; }));
    const settled = () => page.waitForFunction(() => { const t = document.querySelector('[data-testid="dir-table"]'); return t && !t.getAttribute("aria-busy"); }, null, { timeout: 15000 });
    const head = page.locator('[data-testid="dir-col-head-last_gift_date"]'), sorter = head.getByRole("button", { name: /last gift/i });
    const seen = [];
    if (await sorter.count()) for (let i = 0; i < 3; i++) {
      await sorter.focus();
      if (i) { await key(i === 1 ? "Enter" : "Space"); await wait(300); await settled(); await wait(300); }
      seen.push({ name: await sorter.getAttribute("aria-label"), aria: await head.getAttribute("aria-sort"), first: (await names()).slice(0, 3).map(n => n.name).join("|"), held: await sorter.evaluate(e => e === document.activeElement) });
    }
    const words = { descending: /^Last gift, sorted newest first$/, ascending: /^Last gift, sorted oldest first$/ };
    ok("§fix298 Last gift sorts from its heading with Enter and Space, says how, and keeps the cursor",
      seen.length === 3 && [1, 2].every(i => words[seen[i].aria] && words[seen[i].aria].test(seen[i].name) && seen[i].held) && seen[1].aria !== seen[2].aria && seen[1].first !== seen[2].first, seen);
    const rows = await names();
    ok("§fix298 after a sort every tick box still names the person on its own row", rows.length > 3 && rows.every(r => r.tick === `Select ${r.name}`), rows.filter(r => r.tick !== `Select ${r.name}`).slice(0, 3));
    await listen(page);
    const ticks = page.locator('.dir-donor-row input[type="checkbox"]');
    for (const i of [0, 1, 2]) { await ticks.nth(i).focus(); await key("Space"); await wait(150); }
    ok("§fix298 ticking three people says \"3 selected\"", await said(page, /^3 selected$/), await heard(page));
    ok("§fix298 the heading's tick box says what it does", await page.getByRole("checkbox", { name: "Select everybody on this page" }).count() === 1);

    // a table all the way down, or none of it
    const table = await page.evaluate(() => {
      const t = document.querySelector('[data-testid="dir-table"]'), bad = [];
      if (t.getAttribute("role") !== "table") bad.push("no table");
      const rows = [...t.children].filter(e => e.getClientRects().length);
      const n = rows[0].querySelectorAll(":scope > [role=columnheader]").length;
      for (const r of rows) {
        if (r.getAttribute("role") !== "row") bad.push("a line that is not a row");
        const loose = [...r.children].filter(c => !/^(cell|columnheader)$/.test(c.getAttribute("role") || "") && c.getAttribute("aria-hidden") !== "true").length;
        const span = [...r.children].reduce((s, c) => s + (/^(cell|columnheader)$/.test(c.getAttribute("role") || "") ? Number(c.getAttribute("aria-colspan") || 1) : 0), 0);
        if (loose || span !== n) bad.push({ loose, span, n });
      }
      return bad;
    });
    ok("§fix298 the Donors list is a table from its box down to each cell", table.length === 0, table.slice(0, 3));

    // Add a person: the cursor is in the name box
    await page.locator('[data-testid="donors-add-person"]').focus(); await key("Enter"); await wait(500);
    ok("§fix298 Add a person puts the cursor in the name box", (await at(page)).tid === "add-name", await at(page));

    // Communications: New opens onto its first choice, Escape goes back to New
    await page.goto(`${APP}/app/communications`, { waitUntil: "networkidle", timeout: 45000 });
    const neu = page.locator('[data-testid="comms-new"]'); await neu.waitFor({ timeout: 15000 });
    await neu.focus(); await key("Enter"); await wait(300);
    const inMenu = await page.evaluate(() => (document.activeElement.getAttribute("role") || ""));
    await key("Escape"); await wait(200);
    ok("§fix298 Communications: New opens onto its first choice, Escape goes back to New", inMenu === "menuitem" && (await at(page)).tid === "comms-new" && await page.locator('[role="menu"]').count() === 0, { inMenu, back: await at(page) });
  } catch (e) {
    ok("§fix298 the keyboard walk ran", false, e.message.slice(0, 300));
  } finally { await ctx.close(); }
}

// What is saved is said, and a column moves with a button. It writes, so it runs in the write leg's own organization
// (tests/lib/live2WriteLeg.js), on that leg's page, with no mouse.
async function staffIsTold(page, { ok, APP, person, personId }) {
  const key = k => page.keyboard.press(k), wait = ms => page.waitForTimeout(ms), tid = t => page.locator(`[data-testid="${t}"]`);
  const enter = async l => { await l.waitFor({ timeout: 15000 }); await l.focus(); await key("Enter"); };
  const tabTo = async (t, most = 30) => { for (let i = 0; i < most; i++) { if ((await at(page)).tid === t) return true; await key("Tab"); } return false; };

  await page.goto(`${APP}/donors?view=directory`, { waitUntil: "networkidle", timeout: 45000 });
  await listen(page);
  await enter(tid("donors-record-gift")); await tid("record-gift-who").waitFor({ timeout: 10000 });
  await tid("record-gift-who").focus(); await page.keyboard.type(person, { delay: 20 });
  await tid("record-gift-match").first().waitFor({ timeout: 10000 });
  const reached = await tabTo("record-gift-match", 6); await key("Enter");
  await tid("record-gift-amount").focus(); await page.keyboard.type("60");
  const atSave = await tabTo("record-gift-save"); await key("Enter");
  ok("§fix298 a gift is recorded with no mouse, the search's list reached by Tab, and it is said", reached && atSave && await said(page, new RegExp("\\$60.*" + person + "|" + person + ".*\\$60"), 10000), { reached, atSave, heard: await heard(page) });

  // a column moves left with its button, and the list keeps it
  const heads = () => page.$$eval('[data-testid="dir-table"] [data-col]', es => [...new Set(es.map(e => e.getAttribute("data-col")))]);
  await tid("dir-table").waitFor({ timeout: 15000 });
  const before = await heads(), k = before[3];
  await enter(tid("donors-options-toggle")); await enter(tid("dir-edit-columns")); await tid("col-editor").waitFor({ timeout: 10000 });
  await listen(page);
  await enter(tid(`col-editor-left-${k}`));
  const moved = await said(page, /is now 3 of/), held = (await at(page)).tid;
  await enter(tid("col-editor-save")); await wait(800);
  await page.reload({ waitUntil: "networkidle" }); await tid("dir-table").waitFor({ timeout: 15000 });
  const after = await heads();
  ok("§fix298 a column moves left with its button, says where it is, keeps the cursor, and the list keeps it", moved && held === `col-editor-left-${k}` && after[2] === k && after[3] === before[2], { before, after, moved, held });

  await page.goto(`${APP}/donors/${personId}`, { waitUntil: "networkidle", timeout: 45000 });
  ok("§fix298 a profile's tab names the person", await page.title() === `${person} · Steward`, await page.title());
  await listen(page);
  await enter(tid("dp-note")); await tid("conv-line").waitFor({ timeout: 10000 });
  await tid("conv-line").focus(); await page.keyboard.type("Asked about the spring concert.");
  await enter(tid("touch-save"));
  ok("§fix298 \"Note saved\" is said", await said(page, /^Note saved/, 10000), await heard(page));

  await page.goto(`${APP}/app/tasks`, { waitUntil: "networkidle", timeout: 45000 });
  await listen(page);
  await tid("quick-add").focus(); await page.keyboard.type("Post the thank-you cards tomorrow"); await key("Enter");
  await page.getByRole("button", { name: "Save task" }).waitFor({ timeout: 10000 }); await tid("quick-add").focus(); await key("Enter");
  ok("§fix298 \"Task saved\" is said", await said(page, /^Task saved/, 10000), await heard(page));
}

// SMOKE_LEG=staffByKeyboard runs it alone, signed in as the demo. It saves nothing.
const legs = ({ api, ok, APP, DEMO }) => ({ staffByKeyboard: async browser => staffByKeyboard(browser, (await api("POST", "/auth/login", null, DEMO)).body, { ok, APP }) });

module.exports = { heardOnScreen, staffByKeyboard, staffIsTold, legs };
