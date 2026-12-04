// fleet: "Walk org Connections header '3 file tools' vs 5 file tool cards listed."
// fixed by: HONEST-6
// inputs: Settings → Connections, the summary line's "N file tools" beside the cards under its file section (the test's own org, nothing connected)
//
// HONEST-6 item 4. A card drawn as a file row was bucketed by its sign-in word, so an unconnected one counted as "not
// connected" while it sat in the file tools list. A card drawn as a file row is a file tool now. Red on main: the count was
// lower than the rows.
"use strict";
const fs = require("fs");
const path = require("path");
const { api, ok, browserLegOrSkip } = require("../helpers");
const { freshOrg, run } = require("./lib/org");
const { DIST } = require("../lib/dist");
const APP = process.env.APP_URL || "http://localhost:4173";
const ORG = "org_fleet_w1201conn";

run(async () => {
  await freshOrg(ORG, "Fleet W-1201-Connections-01 (test)");
  const PW = path.join(process.env.PLAYWRIGHT_DIR || path.join(process.env.HOME || "", "steward-qa"), "node_modules", "playwright");
  const why = !fs.existsSync(path.join(DIST, "index.html")) ? "(no client dist)" : !fs.existsSync(PW) ? "(playwright is not installed)" : null;
  if (browserLegOrSkip(why, "(browser leg)")) return;
  const lg = await api("POST", "/auth/login", null, { email: `${ORG}@fleet.test`, password: "loadtest1234" });
  const browser = await require(PW).chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
      [lg.body.token, JSON.stringify(lg.body.user), JSON.stringify(lg.body.org)]);
    await page.goto(`${APP}/app/settings?section=connections`, { waitUntil: "networkidle", timeout: 60000 });
    await page.locator('[data-testid="connections-summary"]').waitFor({ timeout: 20000 });
    const said = Number(await page.locator('[data-testid="summary-file"]').getAttribute("data-count").catch(() => "0"));
    const rows = await page.locator('[data-testid="file-row"]').count();
    ok("every file row listed is counted among the file tools", rows > 0 && said >= rows, { said, rows });
    await page.locator('[data-testid="summary-file"]').click();
    await page.waitForTimeout(600);
    const shown = (await page.locator('[data-testid="file-row"]').count()) + (await page.locator('[data-testid="connections-section"] [data-testid="conn-card"]').count());
    ok("pressing 'file tools' shows exactly that many", shown === said, { shown, said });
  } finally { await browser.close(); }
});
