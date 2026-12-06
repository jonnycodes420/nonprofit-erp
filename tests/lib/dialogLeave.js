// tests/lib/dialogLeave.js · SAFE-5 item 4, run by tests/smoke-walk.test.js. NO DIALOG TRAPS THE PERSON.
//
// Fleet (5 to 6 Dec): "Fundraising > Campaigns > New campaign: with ANY unsaved change, Cancel, the Close button,
// Escape and a backdrop click all do nothing and no unsaved changes prompt appears." The shared Modal now asks
// "Leave without saving?" in Steward's own dialog on every way out. The check: open New campaign, type, then
// Escape, the ✕, Cancel and the backdrop each show the prompt; Keep editing keeps the dialog and her words; Leave
// closes it. A dialog with nothing typed closes on Escape without asking. Nothing is saved, so nothing is written.
//
// RED ON MAIN: the dialog asked through window.confirm, which Playwright dismisses unseen; no Steward prompt ever
// appears and the dialog stays open on every way out.
"use strict";

async function dialogsLetHerLeave(browser, auth, { ok, APP }) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
  await ctx.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
    [auth.token, JSON.stringify(auth.user), JSON.stringify(auth.org)]);
  const page = await ctx.newPage();
  const native = [];
  page.on("dialog", d => { native.push(d.message()); d.dismiss().catch(() => {}); });
  const wait = ms => page.waitForTimeout(ms);
  const sheets = () => page.locator(".modal-sheet-inner").count();
  const prompt = () => page.getByText("Leave without saving?", { exact: true }).count();
  try {
    await page.goto(`${APP}/app/fundraising?fr=campaigns`, { waitUntil: "networkidle", timeout: 45000 });
    const open = async () => { await page.getByRole("button", { name: /New campaign/ }).first().click({ timeout: 15000 }); await wait(600); };

    // Nothing typed: Escape closes it and asks nothing.
    await open();
    await page.keyboard.press("Escape"); await wait(500);
    ok("§SAFE-5 a dialog with nothing typed closes on Escape without asking", (await sheets()) === 0 && (await prompt()) === 0, { sheets: await sheets() });

    // Typed: every way out asks.
    await open();
    const box = page.locator(".modal-sheet-inner").last();
    await box.locator("input").first().fill("Spring Lantern Appeal"); await wait(300);
    const ways = {
      Escape: () => page.keyboard.press("Escape"),
      Close: () => box.getByRole("button", { name: "Close" }).first().click(),
      Cancel: () => box.getByRole("button", { name: "Cancel" }).first().click(),
      backdrop: () => page.mouse.click(8, 8),
    };
    const seen = {};
    for (const [how, go] of Object.entries(ways)) {
      await go().catch(e => { seen[how + "-err"] = e.message.slice(0, 80); });
      await wait(600);
      seen[how] = (await prompt()) > 0;
      if (seen[how]) { await page.getByRole("button", { name: "Keep editing" }).last().click(); await wait(400); }
    }
    const kept = await box.locator("input").first().inputValue().catch(() => "");
    ok("§SAFE-5 with typing, Escape, the ✕, Cancel and the backdrop each ask \"Leave without saving?\"",
      seen.Escape && seen.Close && seen.Cancel && seen.backdrop && native.length === 0, { seen, native });
    ok("§SAFE-5 …Keep editing keeps the dialog and her words", (await sheets()) >= 1 && kept === "Spring Lantern Appeal", { sheets: await sheets(), kept });
    await page.keyboard.press("Escape"); await wait(500);
    await page.getByRole("button", { name: "Leave without saving" }).last().click().catch(() => {}); await wait(600);
    ok("§SAFE-5 …Leave without saving closes it", (await sheets()) === 0, { sheets: await sheets() });
  } catch (e) {
    ok("§SAFE-5 the dialog check ran", false, e.message.slice(0, 200));
  } finally {
    await ctx.close();
  }
}

// smoke-walk's leg registry (LEGS): signs in as the demo itself, so SMOKE_LEG=safe5Dialogs runs it alone.
function legs({ api, ok, APP, DEMO }) {
  return { safe5Dialogs: async browser => dialogsLetHerLeave(browser, (await api("POST", "/auth/login", null, DEMO)).body, { ok, APP }) };
}

module.exports = { dialogsLetHerLeave, legs };
