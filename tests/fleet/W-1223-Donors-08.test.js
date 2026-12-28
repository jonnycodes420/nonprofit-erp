// fleet: "STALE COUNTS AFTER EVERY DELETE, TRASH, CANCEL, AND DISMISS: Donors header after trash (13 and $2,420 against rows of 12 and $2,400)."
// fixed by: FIX-87
// inputs: three made-up givers and a volunteer; trash one from their profile, one from Donors, and remove the shift in a tab the browser reports as hidden, as the walker's is; read each header with no reload
//
// A re-read was parked until the tab was looked at, whoever made the change. The tab that wrote it now re-reads at once
// (client/src/lib/changes.js); a change made elsewhere still waits. Red on main: the profile trash, the Trash line and the hours keep the old number.
"use strict";
const fs = require("fs");
const path = require("path");
const { ok, api, browserLegOrSkip } = require("../helpers");
const { freshOrg, person, give, run, PASSWORD } = require("./lib/org");
const { dayOffset } = require("../clock");
const { DIST } = require("../lib/dist");
const M = require("../lib/donorsMenus");   // FIX-102: the menus above the Donors list
const APP = process.env.APP_URL || "http://localhost:4173";
const ORG = "org_fleet_w1223do8";

run(async () => {
  const tok = await freshOrg(ORG, "Larkhill Counts (fleet test)");
  for (const [n, amount] of [["Marlow Tetherby", 20], ["Isolde Fenwright", 40], ["Corin Ashdown", 60]]) await give(tok, await person(tok, n), { amount, date: dayOffset(0), payment_method: "check" });
  const V = await person(tok, "Thea Larkspur", { person_types: ["volunteer"] });
  await api("POST", `/donors/${V}/volunteer-hours`, tok, { date: dayOffset(0), hours: 2, role: "Shelving" });
  const PW = path.join(process.env.PLAYWRIGHT_DIR || path.join(process.env.HOME || "", "steward-qa"), "node_modules", "playwright");
  const why = !fs.existsSync(path.join(DIST, "index.html")) ? "(no client dist)" : !fs.existsSync(PW) ? "(playwright is not installed)" : null;
  if (browserLegOrSkip(why, "(browser leg)")) return;
  const lg = (await api("POST", "/auth/login", null, { email: `${ORG}@fleet.test`, password: PASSWORD })).body;
  const browser = await require(PW).chromium.launch();
  try {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
    page.setDefaultTimeout(15000);
    await page.addInitScript(([t, u, o]) => {
      localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o);
      Object.defineProperty(document, "visibilityState", { get: () => "hidden" }); Object.defineProperty(document, "hidden", { get: () => true });
    }, [lg.token, JSON.stringify(lg.user), JSON.stringify(lg.org)]);
    await page.goto(`${APP}/donors`, { waitUntil: "networkidle", timeout: 60000 });
    const count = async () => { const lists = await M.openMenu(page, "lists", "[data-testid=dir-people-everyone-count]"); const n = (await lists.locator("[data-testid=dir-people-everyone-count]").innerText()).trim(); await M.closeMenu(page); return n; };
    const text = () => page.evaluate(() => document.body.innerText);
    // Within three seconds, with no reload.
    const comes = async (read, want) => { let v = ""; for (let i = 0; i < 30; i++) { v = await read().catch(() => ""); if (want.test(v)) return [true, v]; await page.waitForTimeout(100); } return [false, String(v).slice(0, 200)]; };
    ok("More lists counts four people", /\b4\b/.test(await count()), await count());

    await page.getByText("Marlow Tetherby").first().click();
    await page.getByRole("button", { name: /^More/ }).first().click();
    await page.getByText("Delete donor").first().click();
    await page.locator("[role=dialog]").getByRole("button", { name: "Move to trash" }).click();
    let [is, v] = await comes(count, /\b3\b/);
    ok("one trashed from their profile: the Donors header says three", is, v);

    await page.getByText("Corin Ashdown").first().locator(`xpath=ancestor::*[.//input[@type="checkbox"]][1]`).locator("input[type=checkbox]").first().click();
    await page.click("[data-testid=bulk-more]"); await page.click("[data-testid=bulk-trash]");
    await page.click("[data-testid=bulk-trash-include]"); await page.click("[data-testid=bulk-trash-go]");
    [is, v] = await comes(async () => (/in the Trash \(\d+\)/.exec(await text()) || [""])[0], /\(2\)/);
    ok("one trashed from the list: \"in the Trash\" says two", is, v);
    [is, v] = await comes(count, /\b2\b/);
    ok("…and the header says two", is, v);

    await page.goto(`${APP}/app/volunteers`, { waitUntil: "networkidle", timeout: 60000 });
    ok("the volunteer header counts the shift's two hours", /\b2 hours logged/.test(await text()));
    await page.locator('button:has-text("Records")').first().click();
    await page.locator('button[aria-label^="Remove the shift"]').first().click();
    await page.locator("[data-testid=confirm-yes]").click();
    [is, v] = await comes(async () => (/\d+ hours logged/.exec(await text()) || [""])[0], /^0 hours/);
    ok("the shift removed: the volunteer header says none", is, v);
  } finally { await browser.close(); }
});
