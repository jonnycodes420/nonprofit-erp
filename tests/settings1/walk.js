// tests/settings1/walk.js · SETTINGS-1, for tests/smoke-walk.test.js (SMOKE_LEG=everySetting) and settings1-sections.
//
// everySetting opens every setting and every tab of one, read from the product's own list (settingsTabs.js), and reads
// each in light and in dark (looks.js): it is drawn, says something, throws nothing, and has no faint word, no mint and
// no box left white in the dark. A setting added to the list is walked the day it is added.
"use strict";
const path = require("path");
const TABS = path.join(__dirname, "..", "..", "client", "src", "components", "settings", "settingsTabs.js");

// settingsTabs.js reads the design tokens from shared.jsx for one color table; Node reads the list without them.
async function list() {
  const src = require("fs").readFileSync(TABS, "utf8");
  const bare = src.replace(/^import \{ T \} from "\.\.\/shared";$/m, 'const T = new Proxy({}, { get: () => "" });');
  if (bare === src) throw new Error("settingsTabs.js no longer imports T on a line of its own: update tests/settings1/walk.js");
  return import("data:text/javascript;base64," + Buffer.from(bare).toString("base64"));
}

async function context(browser, a, opts = {}) {
  const c = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block", ...opts });
  await c.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
    [a.token, JSON.stringify(a.user), JSON.stringify(a.org)]);
  return c;
}

// Opens one address and says what page it drew: { setting, tab, title, chars, refused, trouble }.
async function openSetting(page, url) {
  const trouble = [];
  const threw = e => trouble.push("threw: " + e.message.slice(0, 140));
  const bad = r => { if (r.status() >= 500) trouble.push(r.status() + " " + new URL(r.url()).pathname); };
  page.on("pageerror", threw); page.on("response", bad);
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
  const drawn = '[data-testid="settings-title"]';
  await page.locator(drawn).waitFor({ timeout: 20000 }).catch(() => trouble.push("no page title in 20 seconds"));
  // Drawn means words or a box under the title, or the sentence that refuses it. A panel may read first.
  await page.waitForFunction(() => {
    if (document.querySelector('[data-testid="settings-refused"]')) return true;
    const el = document.querySelector("[data-setting]");
    return !!el && (el.innerText || "").trim().length > 20 && !/^\s*Loading/i.test(el.innerText);
  }, null, { timeout: 15000 }).catch(() => trouble.push("blank under its title"));
  const got = await page.evaluate(() => {
    const el = document.querySelector("[data-setting]"), t = document.querySelector('[data-testid="settings-title"]');
    return { setting: el && el.getAttribute("data-setting"), tab: el && el.getAttribute("data-setting-tab"), title: t ? t.innerText.trim() : "",
      chars: el ? (el.innerText || "").trim().length : 0,
      refused: !!document.querySelector('[data-testid="settings-refused"], [data-testid="settings-billing-admins"], [data-testid="settings-audit-admins"]'),
      crashed: /Something went wrong/i.test(document.body.innerText || "") };
  });
  page.off("pageerror", threw); page.off("response", bad);
  if (got.crashed) trouble.push("the error page");
  return { ...got, trouble };
}

// Runs `work(page, item)` over the items on a few pages at once.
async function onPages(ctx, items, work, n = 3) {
  const left = [...items];
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    const page = await ctx.newPage();
    for (let it; (it = left.shift()) !== undefined;) await work(page, it);
    await page.close();
  }));
}

function legs({ api, ok, APP, DEMO }) {
  const { readBothWays } = require("../lib/looks");
  return {
    async everySetting(browser) {
      const M = await list();
      const a = (await api("POST", "/auth/login", null, DEMO)).body;
      const who = { isAdmin: a.user.role === "admin", viewer: false, portalTier: (a.org || {}).plan === "portal" };
      const all = M.groupsFor(who).flatMap(g => g.items).flatMap(t => (t.tabs || [null]).map(x => ({ t, x })));
      ok("§settings the list has its settings and tabs", all.length > 25, all.length);
      const ctx = await context(browser, a);
      await onPages(ctx, all, async (page, { t, x }) => {
        const what = `§settings ${t.label}${x ? " › " + x.label : ""}`;
        const got = await openSetting(page, `${APP}/app/settings?section=${t.id}${x ? "&subtab=" + x.id : ""}`);
        ok(`${what} opens under its own name`, got.setting === t.id && got.tab === (x ? x.id : null) && got.title.startsWith(t.label) && !got.refused && !got.trouble.length, got);
        await page.waitForTimeout(600);
        await readBothWays(page, ok, what);
      });
      await ctx.close();
    },
  };
}

module.exports = { list, context, openSetting, onPages, legs };
