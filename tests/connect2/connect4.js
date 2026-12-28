// tests/connect2/connect4.js: CONNECT-4. A CONNECTED SQUARE CAN BE FINISHED FROM ITS OWN MANAGE PANEL.
// A part of connect2-sources (the connections suite).
//
//   §1  THE CARD NAMES THE STEP. A connected Square with no location chosen carries
//       needsLocations, its flow is waiting and its one step is "Choose which locations take
//       donations"; once a location is chosen the step is gone.
//   §2  THE MANAGE PANEL FINISHES IT (browser). Settings → Connections, the Square card's button
//       opens a panel holding the location picker (gs-square-locations), Gifts go to (gs-fund) and
//       Check now (gs-check-now), the picker above the figures and the item mapping. As the officer (staff) the
//       panel still shows the picker, switched off.
//
// HOW IT GOES RED (planted and seen red on main): Connections.jsx drew the giving tile only for
// kind "source", and Square is kind "pos", so §2 finds no gs-square-locations in the panel; and
// GET /connections carried no needsLocations, so §1's step was missing.
"use strict";
const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");
const { browserLegOrSkip } = require("../helpers");
const { DIST } = require("../lib/dist");

const ORG = "org_c2con4";
const ADMIN = "admin@c2con4-fixture.org", OFFICER = "officer@c2con4-fixture.org";
const PASSWORD = "loadtest1234";
const TABLES = ["connection_checks", "gifts", "pos_sales", "giving_sources", "donors", "fin_funds", "users"];

async function reset(q) {
  for (let i = 0; i < 6; i++) {
    for (const t of TABLES) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).then(() => true).catch(() => false)) break;
    await new Promise(r => setTimeout(r, 300));
  }
}

async function run({ ok, login, api, q }) {
  await reset(q);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone)
           VALUES ($1,'Connect Four Rowing','connect-four-rowing',1,'active','team','America/New_York')`, [ORG]);
  const hash = bcrypt.hashSync(PASSWORD, 4);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_c4_a',$1,$2,$4,'Cora Admin','admin'),('u_c4_o',$1,$3,$4,'Otto Officer','staff')`,
    [ORG, ADMIN, OFFICER, hash]);
  await q(`INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ('ff_c4_gen',$1,'General',false)`, [ORG]);
  await q(`INSERT INTO giving_sources (id,org_id,provider,display_name,status,credentials_sealed,created_by,created_by_name)
           VALUES ('gs_c4_sq',$1,'square','Square','active','v1.sealed-fixture','system:test','connect4 suite')`, [ORG]);

  const tok = await login(ADMIN);
  const squareCard = async () => ((await api("GET", "/connections", tok)).body.cards || []).find(c => c.provider === "square");

  // ── §1 the card names the step ─────────────────────────────────────────
  const c1 = await squareCard();
  ok("§1 a connected Square is a pos card", c1 && c1.kind === "pos" && c1.connected, JSON.stringify(c1 || null).slice(0, 300));
  ok("§1 with no location chosen it needs locations", c1 && c1.needsLocations === true, JSON.stringify(c1 || null).slice(0, 300));
  ok("§1 its one step is Choose which locations take donations",
    c1 && c1.flow && c1.flow.state === "waiting" && c1.flow.step && c1.flow.step.label === "Choose which locations take donations",
    JSON.stringify(c1 && c1.flow));

  // ── §2 the Manage panel finishes it ────────────────────────────────────
  let chromium = null;
  try { ({ chromium } = require(path.join(process.env.PLAYWRIGHT_DIR || (process.env.HOME + "/steward-qa"), "node_modules", "playwright"))); } catch {}
  const why = !chromium ? "Playwright not found" : !fs.existsSync(path.join(DIST, "index.html")) ? "client/dist not built" : "";
  if (!browserLegOrSkip(why, "connect4 §2")) {
    const APP = process.env.APP_URL || "http://localhost:4173";
    const browser = await chromium.launch();
    try {
      for (const [who, email] of [["admin", ADMIN], ["officer", OFFICER]]) {
        const auth = (await api("POST", "/auth/login", null, { email, password: PASSWORD })).body;
        const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
        await ctx.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
          [auth.token, JSON.stringify(auth.user), JSON.stringify(auth.org)]);
        const page = await ctx.newPage();
        await page.goto(APP + "/app/settings?section=connections", { waitUntil: "networkidle", timeout: 20000 }).catch(() => {});
        const card = page.locator('[data-testid="conn-card"][data-key="square"]');
        await card.waitFor({ timeout: 15000 }).catch(() => {});
        if (!(await card.count())) console.log("    page shows:", page.url(), JSON.stringify(await page.locator('[data-testid="conn-card"]').evaluateAll(els => els.map(e => e.dataset.key))),
          (await page.locator("body").innerText().catch(() => "")).slice(0, 300).replace(/\s+/g, " "));
        const reason = await card.locator('[data-testid="conn-reason"]').innerText().catch(() => "");
        const btnText = await card.locator('[data-testid="conn-button"]').innerText().catch(() => "");
        ok(`§2 ${who}: the card's line and button say Choose which locations take donations`,
          /Choose which locations take donations/.test(reason) && /Choose which locations take donations/.test(btnText), JSON.stringify({ reason, btnText }));
        await card.locator('[data-testid="conn-button"]').click().catch(() => {});
        const detail = page.locator('[data-testid="conn-detail"][data-key="square"]');
        const picker = detail.locator('[data-testid="gs-square-locations"]');
        await picker.waitFor({ timeout: 10000 }).catch(() => {});
        await detail.locator('[data-testid="connection-sales-figure"]').waitFor({ timeout: 10000 }).catch(() => {});   // FIX-113: its own read, so the order is asked once both are drawn
        const has = async sel => (await detail.locator(sel).count()) > 0;
        ok(`§2 ${who}: the Manage panel has the location picker`, await has('[data-testid="gs-square-locations"]'));
        ok(`§2 ${who}: the Manage panel has Gifts go to and Check now`, await has('[data-testid="gs-fund"]') && await has('[data-testid="gs-check-now"]'));
        const order = await detail.evaluate(el => {
          // The figures are always drawn; the item mapping only once the register has items.
          const a = el.querySelector('[data-testid="gs-square-locations"]'), fig = el.querySelector('[data-testid="connection-sales-figure"]'),
            map = el.querySelector('[data-testid="pos-mapping"]');
          const before = b => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
          return !!a && !!fig && before(fig) && (!map || before(map));
        }).catch(() => false);
        ok(`§2 ${who}: the picker comes before the figures and the item mapping`, order);
        ok(`§2 ${who}: only Square's tile, not the whole manager`, !(await has('[data-gs-group="upload"]')));
        const disabled = await picker.isDisabled().catch(() => null);
        ok(`§2 ${who}: the picker is ${who === "admin" ? "on" : "off"}`, disabled === (who !== "admin"), String(disabled));
        await ctx.close();
      }
    } finally { await browser.close(); }
  }

  // §1 again: a location chosen, the step is gone.
  await api("PATCH", "/giving-sources/gs_c4_sq", tok, { config: { locationIds: ["LOC_GIVING"] } });
  const c2 = await squareCard();
  ok("§1 once a location is chosen the step is gone", c2 && !c2.needsLocations && !(c2.flow && c2.flow.step && /locations/.test(c2.flow.step.label || "")),
    JSON.stringify(c2 && c2.flow));
  await reset(q);
}

module.exports = { run };
