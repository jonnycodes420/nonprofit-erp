// tests/lib/money1Boxes.js · FIX-70 item 4. THE BOXES THEMSELVES, in a browser, for tests/money1-amounts.test.js §7.
// "abc123" typed into a gift, a pledge, a goal and a membership level: each keeps what was typed, says so beside the
// box, and Save writes nothing (the money columns of every table, added up before and after). Then a real amount
// clears the message. SHOTS=<folder> keeps a picture of each.
"use strict";
const fs = require("fs"), path = require("path");
const { ok, api, browserLegOrSkip } = require("../helpers");
const DIST = path.join(__dirname, "..", "..", "client", "dist");

async function walk({ org, email, password, donorId, written }) {
  console.log("\n§7 abc123 typed into the boxes themselves (browser)");
  const app = process.env.APP_URL || "http://localhost:4173";
  const PW = path.join(process.env.PLAYWRIGHT_DIR || path.join(process.env.HOME || "", "steward-qa"), "node_modules", "playwright");
  const why = !fs.existsSync(path.join(DIST, "index.html")) ? "(no client dist)" : !fs.existsSync(PW) ? "(playwright is not installed)"
    : !(await fetch(app).then(r => r.ok).catch(() => false)) ? `(no client is served at ${app})` : null;
  if (browserLegOrSkip(why, "(browser leg)")) return;
  const lg = await api("POST", "/auth/login", null, { email, password });
  const browser = await require(PW).chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await ctx.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); }, [lg.body.token, JSON.stringify(lg.body.user), JSON.stringify(lg.body.org)]);
    const T = { timeout: 20000 };
    const BOXES = [
      ["a gift", `/donors/${donorId}`, async page => {
        await page.locator('button:visible', { hasText: /^Giving/ }).first().click(T);
        await page.locator('button:visible', { hasText: /^\+ Add Gift$/ }).first().click(T);
        return { box: page.locator('[data-testid$="-amount"][data-testid*="gift"]:visible').first(), save: page.locator('[data-testid="dp-add-gift-form"] button:visible', { hasText: /^Save/ }).first() };
      }],
      ["a pledge", `/donors/${donorId}`, async page => {
        await page.locator('button:visible', { hasText: /^Giving/ }).first().click(T);
        await page.locator('button:visible', { hasText: /^\+ Add Pledge$/ }).first().click(T);
        return { box: page.locator('[data-testid="dp-pledge-amount"]'), save: page.locator('[data-testid="dp-pledge-save"]') };
      }],
      ["a membership level", "/app/fundraising?fr=members", async page => {
        await page.locator('[data-testid="level-add"]').click(T);
        await page.locator('input[placeholder="Level name"]').fill("Patron");
        return { box: page.locator('input[placeholder="Price"]'), save: page.locator('[data-testid="level-save"]') };
      }],
      ["a campaign's goal", "/app/fundraising?fr=campaigns", async page => {
        await page.locator('button:visible', { hasText: /New campaign/ }).first().click(T);
        await page.locator('input[placeholder="e.g. Spring Studio Scholarships"]').fill("Boathouse two");
        return { box: page.locator('input[placeholder="e.g. 15000"]'), save: page.locator('button:visible', { hasText: /^(Save|Create)/ }).last() };
      }],
    ];
    for (const [what, url, open] of BOXES) {
      const said = { what }, page = await ctx.newPage();   // a page each: an unsaved form asks before it lets one go
      try {
        await page.goto(app + url, { waitUntil: "domcontentloaded", timeout: 60000 });
        const { box, save } = await open(page);
        await box.waitFor(T);
        const before = await written();
        await box.click(); await box.press("ControlOrMeta+a"); await page.keyboard.type("abc123");
        await save.click(T).catch(e => { said.save = e.message.slice(0, 80); });
        await page.waitForTimeout(900);
        said.shows = await box.inputValue().catch(() => "the form is gone");
        said.says = await page.locator('[data-testid="amount-input-error"]:visible').allInnerTexts();
        if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${process.env.SHOT_PREFIX || ""}${what.replace(/\W+/g, "-")}.png`) });
        said.wrote = before !== await written();
        if (said.says.length) { await box.click(); await box.press("ControlOrMeta+a"); await page.keyboard.type("$1,250.00"); said.cleared = (await page.locator('[data-testid="amount-input-error"]:visible').count()) === 0 && (await box.inputValue()) === "$1,250.00"; }
      } catch (e) { said.error = String(e.message).slice(0, 300); if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `error-${what.replace(/\W+/g, "-")}.png`) }).catch(() => {}); }
      await page.close();
      ok(`${what}: "abc123" stays as typed, one line says so beside the box, Save writes nothing, and $1,250.00 clears it`,
        said.shows === "abc123" && said.says && said.says.length === 1 && /^Type the amount in numbers/.test(said.says[0]) && said.wrote === false && said.cleared === true, said);
    }
  } finally { await browser.close(); }
}
module.exports = { walk };
