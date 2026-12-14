// tests/lib/busyNoticeLeg.js · POOL-2 item 4, run by tests/smoke-walk.test.js (SMOKE_LEG=busyNeverBlank).
//
// POOL-2 item 4 · A BLANK PAGE NEVER STANDS FOR "BUSY". The fleet, 14 Dec: "Donors
// empty state while 99 donors exist". The Donors list read answers 503 busy (and
// busy again on its one retry, as a full pool does): the page must say Steward is
// busy and offer Try again, never draw its empty state; Try again, once the pool
// has room, draws the list. Red on main 9d9e8f3: "0 donors", "No one here yet: Bring in
// a spreadsheet" and "The list didn't load" under an "All 9,755" tab, and no notice.
"use strict";

async function busyNeverBlank(page, { APP, ok }) {
  const listRead = /\/donors\?[^/]*$/;
  let refused = 0;
  await page.route(u => u.pathname === "/donors" && listRead.test(u.pathname + u.search), async r => {
    if (r.request().method() !== "GET") return r.continue();   // the CORS preflight goes through
    refused++;
    await r.fulfill({ status: 503, contentType: "application/json", headers: { "Retry-After": "1", "Access-Control-Allow-Origin": new URL(APP).origin, "Access-Control-Allow-Credentials": "true", "Vary": "Origin" },
      body: JSON.stringify({ error: "Steward is busy, try again.", code: "busy", sentence: "Steward is busy, try again." }) });
  });
  await page.goto(`${APP}/donors`, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});   // a failed navigation shows as no notice below
  const notice = page.locator('[data-testid="busy-notice"]');
  const said = await notice.waitFor({ timeout: 12000 }).then(() => true).catch(() => false);
  const seen = await page.evaluate(() => {
    const main = document.querySelector(".app-content") || document.body;
    return { text: (main.innerText || "").slice(0, 400), empty: /No one here yet|No donors yet|Add your first donor|didn't load|\b0 donors\b/i.test(main.innerText || "") };
  });
  ok("§busy the Donors list still busy after its retry: the page says Steward is busy and offers Try again", said && refused >= 2 && /Steward is busy/.test(seen.text), { refused, said, text: seen.text.slice(0, 200) });
  ok("§busy …and draws no empty state that reads like no donors", !seen.empty, seen.text.slice(0, 200));
  await page.unrouteAll({ behavior: "ignoreErrors" }).catch(() => {});
  if (said) await page.locator('[data-testid="busy-try-again"]').click();
  const back = await page.waitForFunction(() => document.querySelectorAll(".app-content a[href^='/donors/']").length > 0, null, { timeout: 15000 }).then(() => true).catch(() => false);
  ok("§busy Try again, once there is room, draws the list", back && !(await notice.count()));
}

// The leg as smoke-walk's LEGS take it: its own browser context, signed in as the demo.
function legs({ api, ok, APP, DEMO }) {
  return { busyNeverBlank: async browser => {
    const auth = (await api("POST", "/auth/login", null, DEMO)).body;
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
    await ctx.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
      [auth.token, JSON.stringify(auth.user), JSON.stringify(auth.org)]);
    try { await busyNeverBlank(await ctx.newPage(), { APP, ok }); } finally { await ctx.close(); }
  } };
}

module.exports = { busyNeverBlank, legs };
