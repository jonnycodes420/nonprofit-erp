// tests/lib/smokeProduct.js · LANES-1. SMOKE-WALK ON ONE PRODUCT'S SCREENS.
//
// On a product lane (SMOKE_PRODUCT=programs|outreach|atlas, set by ci.yml) smoke-walk opens Home and then
// comes here instead of walking the whole app: that product's tabs ("screens" in
// docs/architecture/products.json), each judged by the walk's own `look`, its own legs, and every
// control on its screens. Main's battery walks everything.
// HOW IT GOES RED: plant `return null` in client/src/components/Volunteers.jsx's hub; "tab volunteers — draws
// something" fails with SMOKE_PRODUCT=programs.
"use strict";
const fs = require("fs");
const path = require("path");
const { openOffRail } = require("./offRailTab");

const SCREENS = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "docs/architecture/products.json"), "utf8")).screens;
const LEGS_OF = {
  programs: ["eventsAndPledgesSayNothingWrong"],
  outreach: ["homeSaysNothingWrong", "commsScreensSayNothingWrong", "emailEditorEverywhere"],
  atlas: [],
};

async function walkProduct(product, { browser, page, auth, api, ok, look, legs, want, csp, APP, password }) {
  ok(`the lane's product is one this walk knows (${product})`, !!LEGS_OF[product], product);
  if (!LEGS_OF[product]) return;
  const tabs = want.filter(id => SCREENS[id] === product);
  ok(`${product} has screens to open (${tabs.join(", ") || "Atlas, over Home"})`, tabs.length > 0 || product === "atlas", tabs);
  for (const id of tabs) {
    if (await openOffRail(id, { page, APP, look, ok })) continue;
    await page.goto(`${APP}/app/${id}`, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForTimeout(1500);
    await look(`tab ${id}`);
    ok(`tab ${id} — its address stays on it`, new URL(page.url()).pathname === `/app/${id}`, page.url());
  }
  if (product === "atlas") {       // its old page's address opens Atlas over Home (AGENT-5)
    await page.goto(`${APP}/app/agent`, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.locator('[data-testid="tell-steward-sheet"]').first().waitFor({ timeout: 15000 }).catch(() => {});
    ok("Atlas opens", await page.locator('[data-testid="tell-steward-sheet"]').count() > 0, page.url());
    await look("Atlas, open over Home");
  }
  for (const leg of LEGS_OF[product]) await legs[leg](browser);
  await require("./deadControlWalk").everyControlAnswers(browser, { auth, api, password, APP, ok, tabs, donorId: null, profileTabs: [], only: true });
  ok("§csp no Content-Security-Policy violation on any page the walk opened", csp.length === 0, csp.slice(0, 5));
}

module.exports = { walkProduct, SCREENS };
