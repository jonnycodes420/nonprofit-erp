// tests/lib/homePhotoLeg.js · FIX-78, run by tests/smoke-walk.test.js inside homeSaysNothingWrong (SWEEP-1's Home walk).
//
// HOME OPENS ON ITS PHOTO, NEVER ON GREY, AND THE RIGHT COLUMN CAN'T HOLD IT BACK. Jonathan, 21 Dec, prod: Home
// opened on the plain grey ground with the right column in its skeleton, and the photo and cards came about a second
// later. The wallpaper waited for every rail read (Dashboard.jsx `wait={!railReady}`), so it was as slow as the
// slowest of them, and a rail read whose answer was empty left the rail in its skeleton for good.
//
//   §photo  with GET /recurring/health (a rail read, in the rail's bundle) held 3 s, the wallpaper's <img> is in the
//           page, under the greeting, before that read answers.
//   §rail   with the same read held 6 s, the rail draws what it has by then (no skeleton), a card still waiting
//           says "Still loading", and once the read lands the rail is ready and nothing says "Still loading".
//   §shell  with the shell's bundle (top bar, rail badges, Atlas: the slowest of the boot's bundles) held 2.5 s, the
//           photo is in the page in the very frame the greeting first draws. Red at fd6a41b: the photo's address rode
//           in that bundle, so the greeting drew without it and the photo came after (the staging walk, 22 Dec).
//
// HOW IT GOES RED ON MAIN (2dbb35d): §photo (no <img> until the rail is ready), §rail (the skeleton until the read
// lands).
"use strict";

const HELD = /\/recurring\/health|recurring%2Fhealth/;

async function open(browser, a, holdMs, atMs, look, APP, held = HELD) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
  await ctx.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
    [a.token, JSON.stringify(a.user), JSON.stringify(a.org)]);
  const page = await ctx.newPage();
  const seen = [];
  await ctx.addInitScript(() => {   // §shell: what the page looked like in the frame the greeting first drew
    const t = () => { if (document.querySelector('[data-testid="home-greeting-line"]')) { window.__fix78First = { img: !!document.querySelector('[data-testid="home-wallpaper"] img') }; return; } requestAnimationFrame(t); };
    requestAnimationFrame(t);
  });
  await page.route(u => held.test(String(u)), async route => {
    await page.waitForTimeout(atMs);
    seen.push(await page.evaluate(look).catch(e => ({ error: e.message })));
    await page.waitForTimeout(Math.max(0, holdMs - atMs));
    await route.continue().catch(() => {});
  });
  await page.goto(APP + "/dashboard",   // Home's own address (main.jsx starts Home's reads for it)
    { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
  return { ctx, page, seen };
}

async function homePhotoFirst(browser, { ok, APP, a }) {
  // §photo
  {
    const { ctx, page, seen } = await open(browser, a, 3000, 3000, () => ({
      greeting: !!document.querySelector('[data-testid="home-greeting-line"]'),
      img: !!document.querySelector('[data-testid="home-wallpaper"] img'),
      photo: (document.querySelector('[data-testid="home-wallpaper"]') || {}).dataset?.heroPhoto || null,
    }), APP);
    await page.waitForSelector('[data-testid="home-rail"][data-ready="1"]', { timeout: 20000 }).catch(() => {});
    const first = seen[0] || {};
    ok("§fix78-photo with /recurring/health held 3 s, the wallpaper's photo is in the page before it answers", seen.length > 0 && first.greeting && first.img, seen);
    await ctx.close();
  }
  // §shell
  {
    const { ctx, page } = await open(browser, a, 2500, 0, () => null, APP, /\/home\/bundle\?[^#]*atlas%2Fstatus/);
    const first = await page.waitForFunction(() => window.__fix78First, null, { timeout: 20000 }).then(h => h.jsonValue()).catch(() => null);
    ok("§fix78-shell with the shell's bundle held 2.5 s, the photo is in the page in the frame the greeting first draws", !!first && first.img, first);
    await page.unrouteAll({ behavior: "ignoreErrors" }); await ctx.close();
  }
  // §rail
  {
    const { ctx, page, seen } = await open(browser, a, 6000, 5200, () => {
      const rail = document.querySelector('[data-testid="home-rail"]');
      return { skeleton: !!document.querySelector('[data-testid="home-rail-loading"]'), rail: !!rail, ready: rail ? rail.dataset.ready : null,
        still: rail ? /Still loading/.test(rail.innerText) : false };
    }, APP);
    const landed = await page.waitForSelector('[data-testid="home-rail"][data-ready="1"]', { timeout: 20000 }).then(() => true).catch(() => false);
    await page.waitForTimeout(300);
    const after = await page.evaluate(() => /Still loading/.test((document.querySelector('[data-testid="home-rail"]') || {}).innerText || "")).catch(() => true);
    const at5 = seen[0] || {};
    ok("§fix78-rail with a rail read held past 4 s, the rail draws what it has, and the card still waiting says Still loading", seen.length > 0 && !at5.skeleton && at5.rail && at5.ready === "0" && at5.still, seen);
    ok("§fix78-rail once the read lands the rail is ready and nothing says Still loading", landed && !after, { landed, after });
    await ctx.close();
  }
}

module.exports = { homePhotoFirst };
