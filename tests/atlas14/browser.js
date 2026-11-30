// tests/atlas14/browser.js · ATLAS-14 item 5. The proof cases with real clicks on the built client,
// as the admin and as the officer: the question typed into Atlas over the page it is about, the card,
// Approve, the screen and the records after it, and Undo. Skips (or fails, with REQUIRE_BROWSER=1)
// without Playwright or a dist built against the shard's API (tests/atlas5/browser.js's rule).
"use strict";
const fs = require("fs");
const http = require("http");
const path = require("path");
const { browserLegOrSkip } = require("../helpers");
const { DIST } = require("../lib/dist");

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".webp": "image/webp", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };
const PW = () => path.join(process.env.PLAYWRIGHT_DIR || (process.env.HOME + "/steward-qa"), "node_modules", "playwright");

function ready(base) {
  if (!base) return "no shard server (BASE) to walk against";
  if (!fs.existsSync(path.join(DIST, "index.html"))) return "client/dist not built";
  const origin = base.replace(/^https?:\/\//, "");
  const dir = path.join(DIST, "assets");
  const js = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith(".js")) : [];
  if (!js.some(f => fs.readFileSync(path.join(dir, f), "utf8").includes(origin))) return "client/dist not built against the local API";
  try { require(PW()); } catch { return "Playwright not found (set PLAYWRIGHT_DIR)"; }
  return null;
}
async function frontend(app) {
  try { const r = await fetch(app + "/", { signal: AbortSignal.timeout(1500) }); if (r.ok) return null; } catch { /* serve it here */ }
  const INDEX = fs.existsSync(path.join(DIST, "app.html")) ? path.join(DIST, "app.html") : path.join(DIST, "index.html");
  const srv = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split("?")[0]);
    const full = path.resolve(DIST, "." + path.posix.normalize("/" + url));
    const inside = full === DIST || full.startsWith(DIST + path.sep);
    const file = inside && fs.existsSync(full) && !fs.statSync(full).isDirectory() ? full : INDEX;
    res.setHeader("Content-Type", MIME[path.extname(file)] || "application/octet-stream");
    res.end(fs.readFileSync(file));
  });
  await new Promise(r => srv.listen(Number(new URL(app).port || 80), r));
  return srv;
}

// Atlas over the page: open it, start over, ask, and wait for the card (or the answer).
async function askAtlas(page, words) {
  await page.click('[data-testid="sidebar-tell-steward"]');
  const so = await page.waitForSelector('[data-testid="atlas-start-over"]', { timeout: 4000 }).catch(() => null);
  if (so) await so.click();
  await page.fill('[data-testid="tell-text"]', words);
  await page.click('[data-testid="tell-send"]');
  await page.waitForSelector('[data-testid="atlas-reply"]', { timeout: 30000 });
  return page.$('[data-testid="atlas-fix"]');
}
const stateOf = async page => page.$eval('[data-testid="atlas-fix"]', el => el.getAttribute("data-state")).catch(() => null);
async function press(page, testid, want) {
  await page.click(`[data-testid="${testid}"]`);
  await page.waitForSelector(`[data-testid="atlas-fix"][data-state="${want}"]`, { timeout: 30000 }).catch(() => null);
  return stateOf(page);
}
const closeAtlas = async page => { await page.keyboard.press("Escape"); await page.waitForTimeout(300); };

async function leg({ ok, F, base, q, api, admin, officer }) {
  console.log("\n§3-§5 in the browser");
  const why = ready(base);
  if (browserLegOrSkip(why, "(browser leg)")) return;
  const APP = process.env.APP_URL || "http://localhost:4173";
  const srv = await frontend(APP);
  const { chromium } = require(PW());
  const browser = await chromium.launch();
  const shots = process.env.ATLAS14_SHOTS || null;   // the walk's pictures, outside git
  try {
    const [imp] = await q(`SELECT id FROM imports WHERE org_id=$1 AND shape='sheet' AND reversed_at IS NULL ORDER BY created_at DESC LIMIT 1`, [F.ORG]);
    for (const [who, email] of [["admin", F.ADMIN], ["officer", F.OFFICER]]) {
      const a = await (await fetch(base + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: F.PASSWORD }) })).json();
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
      await ctx.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
        [a.token, JSON.stringify(a.user), JSON.stringify(a.org)]);
      const page = await ctx.newPage();
      const errs = []; page.on("pageerror", e => errs.push(e.message));
      const shot = async name => { if (shots) await page.screenshot({ path: path.join(shots, `${who}-${name}.png`), fullPage: false }).catch(() => {}); };

      // A · on Margo's record: "this $15,000 gift" is hers
      await page.goto(APP + "/donors/d_atl14_margo", { waitUntil: "networkidle", timeout: 45000 });
      const cardA = await askAtlas(page, "Move this donor's $15,000 gift to the Building Fund");
      const rowsA = cardA ? await cardA.innerText() : "";
      ok(`browser ${who} A: the card shows the gift, General Operating to Building Fund, before Approve`, !!cardA && (await stateOf(page)) === "proposed" && /General Operating/.test(rowsA) && /Building Fund/.test(rowsA), rowsA.slice(0, 300));
      await shot("A-card");
      const fundAt = async () => (await q(`SELECT fund_id FROM gifts WHERE id='g_atl14_15k'`))[0].fund_id;
      const doneA = await press(page, "atlas-fix-approve", "done");
      ok(`browser ${who} A: Approve moves it (the record says Building Fund)`, doneA === "done" && (await fundAt()) === "f_atl14_bldg", { doneA, fund: await fundAt() });
      await shot("A-approved");
      const undoneA = await press(page, "atlas-fix-undo", "undone");
      ok(`browser ${who} A: Undo restores it (General Operating again)`, undoneA === "undone" && (await fundAt()) === "f_atl14_gen", undoneA);
      await closeAtlas(page);

      // B · on Finance: the deposit
      await page.goto(APP + "/app/finance", { waitUntil: "networkidle", timeout: 45000 });
      const cardB = await askAtlas(page, "Match the bank deposit of $6,345 to its checks");
      const nB = cardB ? await page.$$eval('[data-testid="atlas-fix"] [data-testid="atlas-fix-rows-row"]', r => r.length) : 0;
      ok(`browser ${who} B: the card lists 19 checks for $6,345.00`, nB === 19 && /\$6,345\.00/.test(cardB ? await cardB.innerText() : ""), nB);
      await shot("B-card");
      const depositedB = async () => (await q(`SELECT COUNT(*)::int n FROM gifts WHERE org_id=$1 AND deposit_ref LIKE 'Deposit of $6,345.00%'`, [F.ORG]))[0].n;
      ok(`browser ${who} B: Approve records the 19`, (await press(page, "atlas-fix-approve", "done")) === "done" && (await depositedB()) === 19);
      ok(`browser ${who} B: Undo puts them back`, (await press(page, "atlas-fix-undo", "undone")) === "undone" && (await depositedB()) === 0);
      await closeAtlas(page);

      // C · the import's receipt open in Settings > Imports
      await page.goto(APP + "/app/settings?section=imports", { waitUntil: "networkidle", timeout: 45000 });
      // the receipt open (newest first), and Atlas asked from it: the receipt is the screen
      await page.click('[data-testid="imports-open"]');
      await page.waitForSelector('[data-testid="import-receipt-ask-atlas"]', { timeout: 15000 });
      const rowsBefore = await page.$eval('[data-testid="import-receipt-footing-rows"]', el => el.textContent);
      await page.click('[data-testid="import-receipt-ask-atlas"]');
      await page.waitForSelector('[data-testid="atlas-fix"]', { timeout: 30000 }).catch(() => null);
      const cardC = await page.$('[data-testid="atlas-fix"]');
      const nC = cardC ? await page.$$eval('[data-testid="atlas-fix"] [data-testid="atlas-fix-rows-row"]', r => r.length) : 0;
      ok(`browser ${who} C: the card lists the 12 set-aside rows with the date each becomes`, nC === 12, nC);
      await shot("C-card");
      const fixedC = async () => (await q(`SELECT COUNT(*)::int n FROM gifts WHERE org_id=$1 AND notes LIKE 'From line%'`, [F.ORG]))[0].n;
      ok(`browser ${who} C: the receipt it was asked from read 20 gifts + 14 set aside`, /= 20 gifts \+ 14 set aside/.test(rowsBefore || ""), rowsBefore);
      ok(`browser ${who} C: Approve writes the 12 through the import`, (await press(page, "atlas-fix-approve", "done")) === "done" && (await fixedC()) === 12);
      // the receipt under Atlas re-reads: the same element, read where it is drawn
      const receiptSays = re => page.waitForFunction(r => { const el = document.querySelector('[data-testid="import-receipt-footing-rows"]'); return el && new RegExp(r).test(el.textContent) ? el.textContent : null; }, re, { timeout: 15000 }).then(h => h.jsonValue()).catch(() => null);
      const rowsAfter = await receiptSays("32 gifts");
      ok(`browser ${who} C: the open receipt now reads 32 gifts + 2 set aside, and foots`, /= 32 gifts \+ 2 set aside ✓/.test(rowsAfter || ""), rowsAfter);
      await shot("C-approved");
      ok(`browser ${who} C: Undo sets them aside again, and the receipt says so`, (await press(page, "atlas-fix-undo", "undone")) === "undone" && (await fixedC()) === 0
        && /= 20 gifts \+ 14 set aside ✓/.test((await receiptSays("20 gifts")) || ""));
      await closeAtlas(page);

      ok(`browser ${who}: no page error on the way`, errs.length === 0, errs.slice(0, 3));
      await ctx.close();
    }
  } finally {
    await browser.close();
    if (srv) srv.close();
  }
}

module.exports = { leg };
