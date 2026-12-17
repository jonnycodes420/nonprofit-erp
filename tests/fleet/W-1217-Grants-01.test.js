// fleet: "Editing a grant ask of $124 saved $120 in segments 7, 8, 9 and 12, and $121 in segments 12 and 15, never $124, across four builds, with the field verified reading 124 before save and the audit log confirming 100 to 121."
// fixed by: FIX-63
// inputs: a made-up grant asking $100; Grants, open it, Edit, clear the ask, type 124, scroll, Save; then 124.50 and 1,240
//
// The box was a number box: the wheel turned over it on the way to Save Changes stepped the number down. Chrome does that
// and the test browser does not, so this checks what stops it: the wheel over ANY number box somebody is in lets go of
// the box (client/src/lib/numberWheel.js), and the ask is a text box read by the one amount reader. Red on main: the
// number box keeps the keyboard through the wheel, and "1,240" can't be typed or is refused by the route.
"use strict";
const fs = require("fs");
const path = require("path");
const { api, q, ok, browserLegOrSkip } = require("../helpers");
const { freshOrg, run, cents, PASSWORD } = require("./lib/org");
const { DIST } = require("../lib/dist");
const APP = process.env.APP_URL || "http://localhost:4173";
const ORG = "org_fleet_w1217gr1";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1217-Grants-01 (test)");
  const made = await api("POST", "/grants", tok, { funder: "Larkfield Test Trust", program: "Boats", amount: 100, status: "researching" });
  const id = made.body && made.body.id;
  const stored = async () => cents((await q(`SELECT amount FROM grants WHERE id=$1 AND org_id=$2`, [id, ORG]))[0].amount);
  const put = amount => api("PUT", `/grants/${id}`, tok, { funder: "Larkfield Test Trust", program: "Boats", amount, status: "researching" });
  const bad = [];
  for (const [typed, want] of [["124", 12400], ["124.50", 12450], ["1,240", 124000], ["$1,240.75", 124075]]) { const r = await put(typed); const s = await stored(); if (r.status !== 200 || s !== want) bad.push([typed, r.status, s]); }
  ok("the grant route reads a typed ask to the cent: 124, 124.50, 1,240, $1,240.75", !bad.length, bad);
  await put("100");

  const PW = path.join(process.env.PLAYWRIGHT_DIR || path.join(process.env.HOME || "", "steward-qa"), "node_modules", "playwright");
  const why = !fs.existsSync(path.join(DIST, "index.html")) ? "(no client dist)" : !fs.existsSync(PW) ? "(playwright is not installed)" : null;
  if (browserLegOrSkip(why, "(browser leg)")) return;
  const { chromium } = require(PW);
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await page.goto(APP + "/login");
    await page.fill('input[type="email"]', `${ORG}@fleet.test`);
    await page.fill('input[type="password"]', PASSWORD);
    await page.keyboard.press("Enter");
    await page.waitForURL(u => !/login/.test(String(u)), { timeout: 30000 });
    const edit = async typed => {
      await page.goto(`${APP}/app/grants`, { waitUntil: "networkidle" });
      await page.getByText("Larkfield Test Trust").last().click();
      await page.getByTestId("grant-edit-open").click();
      const box = page.getByTestId("grant-edit-amount").or(page.locator('input[type="number"]').first());
      await box.first().fill("");
      await box.first().pressSequentially(typed);
      const at = await box.first().boundingBox();
      await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
      for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 120);
      const said = page.waitForResponse(r => r.request().method() === "PUT" && r.url().includes(`/grants/${id}`));
      await page.getByRole("button", { name: "Save Changes" }).click();
      return (await said).status();
    };
    const wrong = [];
    for (const [typed, want] of [["124", 12400], ["124.50", 12450], ["1,240", 124000]]) { const s = await edit(typed), v = await stored(); if (s !== 200 || v !== want) wrong.push([typed, s, v]); }
    ok("Grants, Edit, type 124, 124.50 or 1,240, scroll, Save Changes: what is stored is what was typed", !wrong.length, wrong);
    await page.evaluate(() => { const i = document.createElement("input"); i.type = "number"; i.id = "wheelprobe"; i.style.cssText = "position:fixed;top:200px;left:300px;z-index:99999"; document.body.appendChild(i); });
    await page.locator("#wheelprobe").fill("124");
    await page.mouse.move(320, 210);
    await page.mouse.wheel(0, 120);
    await page.waitForTimeout(150);
    ok("the wheel over a number box somebody is in lets go of it, so it can't step the number, on every screen",
      await page.evaluate(() => document.activeElement.id !== "wheelprobe" && document.getElementById("wheelprobe").value === "124"));
  } finally { await browser.close(); }
});
