// fleet: "signing out in one tab leaves the other tab showing the full signed-in dashboard; navigating there shows '0 donors' with a 'The list didn't load' banner."
// fixed by: SAFE-3
// inputs: one browser, two tabs signed in as the same person (Home in tab A, Donors in tab B); Sign out in tab A's top bar; then tab B, and a reload of tab B
//
// SAFE-3 item 4. The session is one localStorage that every tab shares, so signing out in one tab takes it from all
// of them. Tab B now hears it go and goes to the sign-in page with its own address kept as `next`, and a 401 on a
// signed-in tab with no token does the same, never an empty list. Red on main: tab B stayed on Donors.
"use strict";
const fs = require("fs");
const path = require("path");
const { api, ok, browserLegOrSkip } = require("../helpers");
const { freshOrg, person, run } = require("./lib/org");
const { DIST } = require("../lib/dist");
const APP = process.env.APP_URL || "http://localhost:4173";
const ORG = "org_fleet_w1204tabs";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1204-Session-S4 (test)");
  await person(tok, "Zinnia Holloway");
  const PW = path.join(process.env.PLAYWRIGHT_DIR || path.join(process.env.HOME || "", "steward-qa"), "node_modules", "playwright");
  const why = !fs.existsSync(path.join(DIST, "index.html")) ? "(no client dist)" : !fs.existsSync(PW) ? "(playwright is not installed)" : null;
  if (browserLegOrSkip(why, "(browser leg)")) return;
  const lg = await api("POST", "/auth/login", null, { email: `${ORG}@fleet.test`, password: "loadtest1234" });
  const browser = await require(PW).chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await ctx.addInitScript(([t, u, o]) => { if (!sessionStorage.getItem("w1204_seeded")) { sessionStorage.setItem("w1204_seeded", "1"); if (!localStorage.getItem("npe_token")) { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); } } },
      [lg.body.token, JSON.stringify(lg.body.user), JSON.stringify(lg.body.org)]);
    const a = await ctx.newPage();
    await a.goto(`${APP}/app`, { waitUntil: "networkidle", timeout: 60000 });
    const b = await ctx.newPage();
    await b.goto(`${APP}/donors`, { waitUntil: "networkidle", timeout: 60000 });
    const bPath = new URL(b.url()).pathname;
    await a.bringToFront();
    await a.getByRole("button", { name: /^Sign out$/ }).first().click({ timeout: 20000 });
    await b.waitForURL(/\/login/, { timeout: 15000 }).catch(() => {});
    const url = new URL(b.url());
    ok("tab B goes to the sign-in page by itself, its address kept as next", url.pathname === "/login" && url.searchParams.get("next") === bPath, { url: b.url(), bPath });
    // FIX-62: the address changes before the page has drawn; read too soon it was empty (CI, 15 runs of 15 and 16 Dec).
    await b.getByText("You signed out in another tab.").first().waitFor({ timeout: 30000 }).catch(() => {});
    const said = (await b.locator("body").innerText().catch(() => "")).replace(/\s+/g, " ");
    ok("…saying why, never '0 donors' or 'The list didn't load'", /You signed out in another tab\./.test(said) && !/0 donors|didn't load/.test(said), said.slice(0, 300));
    await b.reload({ waitUntil: "networkidle" });
    ok("a reload of tab B stays on the sign-in page", /\/login/.test(b.url()), b.url());
  } finally { await browser.close(); }
});
