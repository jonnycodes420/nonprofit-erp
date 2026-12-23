// tests/lib/focusRing.js · part of tests/smoke-walk.test.js.
// THE FOCUS RING IS BRASS, AND ONLY FOR THE KEYBOARD (client/src/lib/focusRing.js). Opened with a mouse, the Settings menu
// showed Safari's blue ring on "All settings"; so did nearly every button reached with the keyboard. WebKit is Safari's
// engine, and the only one here that shows the mouse half. "auto" is the browser's own ring.
async function brassFocusRing(pw, auth, { ok, APP }) {
  for (const engine of ["chromium", "webkit"]) {
    if (!pw[engine]) { ok(`§focus ${engine} is installed`, false, "no " + engine + " in Playwright"); continue; }
    const br = await pw[engine].launch();
    const ctx = await br.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
      [auth.token, JSON.stringify(auth.user), JSON.stringify(auth.org)]);
    const page = await ctx.newPage();
    const ring = () => page.evaluate(() => { const c = getComputedStyle(document.activeElement); return { on: document.activeElement.getAttribute("data-testid"), style: c.outlineStyle, color: c.outlineColor }; });
    const brass = r => r.style === "solid" && r.color === "rgb(201, 168, 76)";
    for (const where of ["/dashboard", "/app/finance", "/app/donors"]) {
      await page.goto(APP + where, { waitUntil: "networkidle", timeout: 45000 }).catch(() => {});
      await page.addStyleTag({ content: "*{transition:none!important}" });
      if (where === "/dashboard") {
        const menu = page.locator('[data-testid="settings-menu-all"]');
        await page.locator(".side-nav-btn").filter({ hasText: /^\s*Settings/ }).first().click(); await menu.waitFor({ timeout: 10000 }); await page.waitForTimeout(200);
        const mouse = await ring();
        ok(`§focus ${engine}: opened with the mouse, "All settings" has focus and no ring`, mouse.on === "settings-menu-all" && mouse.style === "none", mouse);
        await page.keyboard.press("ArrowDown"); const arrow = await ring();
        ok(`§focus ${engine}: an arrow key shows the brass ring`, arrow.on === "settings-menu-profile" && brass(arrow), arrow);
        await page.keyboard.press("Escape"); await page.keyboard.press("Enter"); await menu.waitFor({ timeout: 10000 }); await page.waitForTimeout(200);
        const key = await ring();
        ok(`§focus ${engine}: opened with the keyboard, "All settings" has the brass ring`, key.on === "settings-menu-all" && brass(key), key);
      }
      await page.keyboard.press("Shift");
      const seen = await page.evaluate(() => {
        const blue = []; let n = 0;
        for (const e of document.querySelectorAll("a[href],button,input,select,textarea,summary,[tabindex]")) {
          if (e.tabIndex < 0 || e.disabled || !e.getClientRects().length) continue;
          e.focus({ preventScroll: true });
          if (document.activeElement !== e || !e.matches(":focus-visible")) continue;
          n++; if (getComputedStyle(e).outlineStyle === "auto") blue.push(e.getAttribute("data-testid") || (e.textContent || e.tagName).trim().slice(0, 30));
        }
        return { n, blue: blue.length, first: blue.slice(0, 6) };
      });
      ok(`§focus ${engine} ${where}: no control shows the browser's own ring`, seen.n > 20 && seen.blue === 0, seen);
    }
    await br.close();
  }
}
module.exports = { brassFocusRing };
