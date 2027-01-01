// tests/lib/depositUndoLeg.js · FIX-270, run by tests/smoke-walk.test.js (SMOKE_LEG=depositUndo).
//
// A SLIP'S OWN UNDO SAYS WHAT IT WILL STOP, BEFORE SHE PRESSES IT. The box said the same words for every deposit, and never that
// a journey its gift started goes too. In an organization of its own, never the demo.
"use strict";
const { q, drainQueue } = require("../helpers"), { dayOffset } = require("../clock");
const { freshOrg, person, PASSWORD } = require("../fleet/lib/org");

function legs({ api, ok, APP }) {
  return { depositUndo: async browser => {
    const org = "org_fleet_f270box", tok = await freshOrg(org, "Alder House (test)", { sql: "UPDATE orgs SET onboarded_at=NOW()-INTERVAL '400 days', timezone_confirmed_at=NOW() WHERE id=$1" });
    await q("INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ($1,$2,'General',false)", [`ff_${org}`, org]);
    await person(tok, "Ada Lane");
    await api("POST", "/journeys", tok, { name: "New donor welcome", trigger: "first_gift", steps: [{ type: "follow_up", label: "Call", offsetDays: 0 }], priority: 50, enabled: true });
    const r = await api("POST", "/deposits/commit", tok, { paste: "Ada Lane\t50.00\tGeneral", depositDate: dayOffset(0), slipTotal: "50.00", lines: [], resolutions: { 1: { fundId: `ff_${org}` } } });
    await drainQueue({ orgId: org });
    const auth = (await api("POST", "/auth/login", null, { email: `${org}@fleet.test`, password: PASSWORD })).body;
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 }, serviceWorkers: "block" });
    await ctx.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); }, [auth.token, JSON.stringify(auth.user), JSON.stringify(auth.org)]);
    try {
      const page = await ctx.newPage();
      await page.goto(`${APP}/app/fundraising?fr=deposits`, { waitUntil: "domcontentloaded", timeout: 45000 });
      await page.locator('[data-testid="deposit-undo"]').click({ timeout: 20000 });
      const yes = page.getByRole("button", { name: "Undo the deposit" }); await yes.waitFor({ timeout: 15000 });
      const box = await page.locator(".modal-overlay").last().innerText();
      ok("§undo the deposit's own Undo box says the journey its gift started stops, before she presses it", r.status === 201 && /Undo removes 1 gift, .*stops 1 journey its gift started\./.test(box), box);
      await yes.click();
      const said = page.locator('[data-testid="deposit-undone"]'); await said.waitFor({ timeout: 20000 });
      ok("§undo …and says after that it stopped it", /1 journey it started stopped/.test(await said.innerText()), await said.innerText());
    } finally { await ctx.close(); }
  } };
}

module.exports = { legs };
