// tests/lib/homePhotoSharpLeg.js · PHOTO-1, run by tests/perf-app.test.js.
//
// HOME'S PHOTO IS THERE WHEN HOME IS, AND IT'S SHARP, ON THE FIRST VISIT AFTER A DEPLOY TOO. Jonathan, 22 Dec: the
// photo was slow (1,903 ms on staging's server for one landscape: sharp cut each size on its first request and kept
// it only in memory, so every deploy threw them away) and soft (Steward's stock photos were 1,400 px, stretched to
// twice that on a laptop; an org's own was cut again on every request, from a 1,600 px copy).
//
// The server is restarted (a fresh server.js on a port of its own, on the same database, so nothing is in its
// memory), then Home is opened at laptop size (1440 by 900 at 2x: 2,880 real pixels across) in a fresh browser whose
// API calls go to that fresh server, three ways: the org's default (Steward's photo for its kind of work), a
// landscape chosen with Change photo, and a large photo the org uploaded and chose. Each time the photo's own
// request answers in under ANSWER_MS (from the request leaving to its headers, CDP's timing: cross-origin, so the
// page's Resource Timing has no server time), and the picture Home drew is at least as wide as the screen's real
// pixels. The org's photo choice is put back after.
//
// HOW IT GOES RED ON MAIN (2aa6a6585): the default draws /stock-photos/full/<id>?w=3840, a 1,400 px photo (narrower
// than 2,880); the landscape is cut by sharp on its first request (over a second); the org's own is 1,600 px.
"use strict";
const { spawn } = require("child_process");
const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const ANSWER_MS = 150;
const LAPTOP = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };
const LANDSCAPE = "mountain-ridges-sunset";   // the one staging measured at 1,903 ms
const UPLOAD = path.join(ROOT, "assets", "landscapes", "coastal-dunes-sunset.jpg");   // a real 4,429 px photograph
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });
const sleep = ms => new Promise(r => setTimeout(r, ms));

// A fresh server.js on the same database: what a deploy is to the photo's request.
async function restartedServer(app) {
  const port = await freePort();
  const dir = process.env.SUITE_LOG_DIR || os.tmpdir();
  fs.mkdirSync(dir, { recursive: true });
  const log = path.join(dir, `photo1-restarted-${process.pid}.log`);
  const out = fs.openSync(log, "w");
  const dead = `http://localhost:${await freePort()}`;   // mail, Stripe and the rest point at a port nothing listens on
  const child = spawn(process.execPath, ["server.js"], { cwd: ROOT, stdio: ["ignore", out, out],
    env: { ...process.env, PORT: String(port), TEST_MODE: "1", SESSION_CACHE_TTL_MS: "0", DISABLE_BACKGROUND_TICKS: "1",
      JWT_SECRET: process.env.JWT_SECRET || "local-test-secret", CORS_ORIGIN: new URL(app).origin, SENTRY_DSN: "",
      STEWARD_CREDENTIAL_KEY: process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789",
      RESEND_API_KEY: "re_dummy_local", RESEND_BASE_URL: dead, STRIPE_SECRET_KEY: "sk_test_dummy", STRIPE_API_BASE: dead,
      STEWARD_PROCESS: "web" } });
  const base = `http://localhost:${port}`;
  for (let i = 0; i < 240; i++) {
    if (child.exitCode != null) break;
    const up = await fetch(base + "/ready").then(r => r.ok).catch(() => false);   // /health answers before the boot gate opens
    if (up) return { base, stop: () => { try { child.kill("SIGTERM"); } catch { /* gone */ } } };
    await sleep(500);
  }
  try { child.kill("SIGKILL"); } catch { /* gone */ }
  throw new Error(`the restarted server did not come up (log: ${log})`);
}

async function openHome(browser, { app, apiBase, fresh, auth }) {
  // bypassCSP: the server writes Steward's own photo addresses with the host it was asked on, which here is the
  // restarted server's port, one the app's CSP doesn't name. The CSP is not what this leg measures.
  const ctx = await browser.newContext({ ...LAPTOP, serviceWorkers: "block", bypassCSP: true });
  await ctx.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
    [auth.token, JSON.stringify(auth.user), JSON.stringify(auth.org)]);
  // Every API call goes to the restarted server.
  await ctx.route(u => String(u).startsWith(apiBase), r => r.continue({ url: r.request().url().replace(apiBase, fresh) }).catch(() => {}));
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Network.enable");
  const timing = new Map();
  cdp.on("Network.responseReceived", e => {
    const t = e.response.timing;
    if (t) timing.set(e.response.url, Math.round(t.receiveHeadersEnd - t.sendStart));
  });
  await page.goto(app + "/dashboard", { waitUntil: "domcontentloaded", timeout: 45000 });
  const drawn = await page.waitForFunction(() => {
    const img = document.querySelector('[data-testid="home-wallpaper"] img:not(.home-wall-blur)');
    return img && img.complete && img.naturalWidth ? { src: img.currentSrc, natural: img.naturalWidth, screen: Math.round(window.innerWidth * window.devicePixelRatio) } : null;
  }, null, { timeout: 30000 }).then(h => h.jsonValue()).catch(() => null);
  const wall = drawn ? null : await page.evaluate(() => (document.querySelector('[data-testid="home-wallpaper"]') || {}).outerHTML || "no wallpaper").catch(e => e.message);
  await page.waitForTimeout(200);
  // The answer's timing, by the address the browser asked for (a route rewrites the API's host).
  const key = drawn && [...timing.keys()].find(u => u === drawn.src || u.replace(fresh, apiBase) === drawn.src);
  await ctx.close();
  return { ...(drawn || { wall: String(wall).slice(0, 300) }), ms: key != null ? timing.get(key) : null };
}

async function homePhotoSharp({ ok, browser, api, q, app, base, auth, orgId }) {
  // The org's own large photo, uploaded (and so cut) before the restart.
  const up = await api("POST", "/media/photos", auth.token, { file: "data:image/jpeg;base64," + fs.readFileSync(UPLOAD).toString("base64"), alt: "Dunes above a beach at sunset", title: "Our dunes", facesOk: true });
  const mediaId = up.body && up.body.item && up.body.item.id;
  ok("§photo1 the org's own large photo uploads", (up.status === 201 || up.status === 200) && !!mediaId, { status: up.status, body: up.body && (up.body.error || up.body.sentence) });
  const [before] = await q(`SELECT home_photo FROM orgs WHERE id=$1`, [orgId]);
  const server = await restartedServer(app);
  try {
    const cases = [
      ["the org's default photo", async () => q(`UPDATE orgs SET home_photo=NULL WHERE id=$1`, [orgId])],
      [`a landscape (${LANDSCAPE})`, async () => q(`UPDATE orgs SET home_photo=$2 WHERE id=$1`, [orgId, `landscape:${LANDSCAPE}`])],
      ["the org's own uploaded photo", async () => q(`UPDATE orgs SET home_photo=$2 WHERE id=$1`, [orgId, `media:${mediaId}`])],
    ];
    for (const [name, choose] of cases) {
      await choose();
      const r = await openHome(browser, { app, apiBase: base, fresh: server.base, auth });
      console.log(`  PHOTO-1 ${name}: ${r.src || "no photo"} answered in ${r.ms} ms, ${r.natural} px drawn on ${r.screen} real px`);
      ok(`§photo1 right after a restart, at laptop size, ${name}'s own request answers in under ${ANSWER_MS} ms (${r.ms} ms)`, r.ms != null && r.ms < ANSWER_MS, r);
      ok(`§photo1 and its picture is at least as wide as the screen's real pixels (${r.natural} of ${r.screen})`, !!r.natural && r.natural >= r.screen, r);
    }
  } finally {
    server.stop();
    await q(`UPDATE orgs SET home_photo=$2 WHERE id=$1`, [orgId, before ? before.home_photo : null]);
  }
}

module.exports = { homePhotoSharp };
