// fleet: "Profile Next banner now names every gift (the right rail Next step card still names only one)."
// fixed by: HONEST-6
// inputs: a profile with two gifts on different days waiting for a thank-you: the Next banner under the header, and the right rail's Next step card (made-up data in the test's own org)
//
// HONEST-6 item 5. The banner reads server/insights/afterMove.js's list of every gift waiting; the rail's thank-you step said
// only the newest ("$50 received"). The rail now reads the banner's own words. Red on main: the rail named one gift.
"use strict";
const fs = require("fs");
const path = require("path");
const { api, ok, browserLegOrSkip } = require("../helpers");
const { freshOrg, person, give, wait, run } = require("./lib/org");
const { dayOffset } = require("../clock");
const { DIST } = require("../lib/dist");
const APP = process.env.APP_URL || "http://localhost:4173";
const ORG = "org_fleet_w1201prof";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1201-Profile-01 (test)");
  const d = await person(tok, "Hesper Waddingham");
  await give(tok, d, { amount: 50, date: dayOffset(-6) });
  await give(tok, d, { amount: 25, date: dayOffset(-2) });
  await wait(1500);
  const PW = path.join(process.env.PLAYWRIGHT_DIR || path.join(process.env.HOME || "", "steward-qa"), "node_modules", "playwright");
  const why = !fs.existsSync(path.join(DIST, "index.html")) ? "(no client dist)" : !fs.existsSync(PW) ? "(playwright is not installed)" : null;
  if (browserLegOrSkip(why, "(browser leg)")) return;
  const lg = await api("POST", "/auth/login", null, { email: `${ORG}@fleet.test`, password: "loadtest1234" });
  const browser = await require(PW).chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
      [lg.body.token, JSON.stringify(lg.body.user), JSON.stringify(lg.body.org)]);
    await page.goto(`${APP}/donors/${d}`, { waitUntil: "networkidle", timeout: 60000 });
    const banner = await page.locator('[data-testid="dp-next-move-thank"]').first().innerText({ timeout: 20000 }).catch(() => "");
    const rail = await page.locator('[data-testid="dp-next"]').first().innerText({ timeout: 20000 }).catch(() => "");
    const both = s => /\$50 gift on/.test(s) && /\$25 gift on/.test(s);
    ok("the Next banner names both gifts", both(banner), banner);
    ok("the right rail's Next step names the same two gifts", both(rail), rail);
  } finally { await browser.close(); }
});
