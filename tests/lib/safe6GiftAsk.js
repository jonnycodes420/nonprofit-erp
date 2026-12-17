// tests/lib/safe6GiftAsk.js · SAFE-6 items 1 and 3, run by tests/smoke-walk.test.js (SMOKE_LEG=safe6GiftAsk).
// THE OUTLIER ASK SHOWS ON SCREEN, ON TOP, BEFORE ANYTHING IS SAVED.
//
// Jarvis (6 Dec, staging, b338c03): "FAIL: a $750,000 manual gift for Fenwick (largest gift $24,000) produced no outlier
// warning anywhere before saving. Nothing was saved." Staging's log: the save sent a blank date and was refused 400
// for the date before the question. The leg: Donors → Record a gift → someone on file → 750000 → Save shows "Is this
// amount right?" with Go back and Save anyway, drawn on top (the point under Save anyway is Save anyway); Go back writes
// nothing. Then the date box cleared and Save says "Type the date." beside Date and sends nothing.
//
// RED ON MAIN: the blank date reaches the server and comes back as the developer's date sentence, no "Type the date.".
"use strict";

async function giftAskShows(browser, auth, { ok, api, APP }) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
  await ctx.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
    [auth.token, JSON.stringify(auth.user), JSON.stringify(auth.org)]);
  const page = await ctx.newPage();
  const posts = [];
  page.on("request", r => { if (r.method() === "POST" && /\/gifts(\/new-person)?$/.test(r.url())) posts.push(r.postData() || ""); });
  const answers = [];
  page.on("response", r => { if (r.request().method() === "POST" && /\/gifts$/.test(r.url())) answers.push(r.status()); });
  const tid = id => page.locator(`[data-testid="${id}"]`);
  const wait = ms => page.waitForTimeout(ms);
  try {
    const list = (await api("GET", "/donors?limit=5", auth.token)).body;
    const rows = Array.isArray(list) ? list : (list && (list.donors || list.rows)) || [];
    const who = rows.find(d => d && d.name && d.id);
    if (!who) { ok("§SAFE-6 the walk found someone on file to record a gift from", false, list && Object.keys(list)); return; }
    const giftsOf = async () => { const d = (await api("GET", `/donors/${who.id}`, auth.token)).body || {}; return (d.gifts || []).length; };
    const before = await giftsOf();

    await page.goto(`${APP}/donors`, { waitUntil: "networkidle", timeout: 45000 });
    await tid("donors-record-gift").click({ timeout: 20000 });
    await tid("record-gift-who").fill(who.name);
    await tid("record-gift-match").first().click({ timeout: 15000 });
    await tid("record-gift-amount").fill("750000");
    await tid("record-gift-save").click();
    const title = page.getByText("Is this amount right?", { exact: true });
    await title.waitFor({ timeout: 15000 }).catch(() => {});
    const yes = page.locator('[data-testid="confirm-yes"]').last();
    const box = await yes.boundingBox().catch(() => null);
    const onTop = box ? await page.evaluate(([x, y]) => { const el = document.elementFromPoint(x, y); return !!el && !!el.closest('[data-testid="confirm-yes"]'); }, [box.x + box.width / 2, box.y + box.height / 2]) : false;
    const words = ((await page.locator('[role="dialog"]').filter({ hasText: "Is this amount right?" }).last().innerText().catch(() => "")) || "").replace(/\s+/g, " ");
    ok("§SAFE-6 Record a gift's $750,000 shows \"Is this amount right?\" with Go back and Save anyway, drawn on top of the form",
      (await title.count()) > 0 && /This is far larger than this organization's usual large gift \(\$[\d,.]+\)\. Save anyway\?/.test(words) && /Go back/.test(words) && onTop && answers.includes(409),
      { words: words.slice(0, 200), onTop, answers });
    await page.locator('[data-testid="confirm-no"]').last().click().catch(() => {});
    await wait(800);
    ok("§SAFE-6 …Go back writes nothing and leaves the form as she left it",
      (await giftsOf()) === before && (await tid("record-gift-amount").inputValue().catch(() => "")) === "750000", { before, after: await giftsOf() });

    // The date box cleared: said beside Date, nothing sent.
    const sent = posts.length;
    const date = tid("record-gift-date");
    await date.click(); await date.fill(""); await page.keyboard.press("Tab"); await wait(300);
    await tid("record-gift-save").click(); await wait(800);
    const said = ((await tid("record-gift").innerText().catch(() => "")) || "");
    ok("§SAFE-6 with the date box cleared, Save says \"Type the date.\" beside Date and sends nothing",
      /Type the date\./.test(said) && posts.length === sent && !/YYYY-MM-DD/.test(said), { sent: posts.length - sent, said: said.slice(0, 300) });
  } catch (e) {
    ok("§SAFE-6 the gift ask check ran", false, e.message.slice(0, 200));
  } finally {
    await ctx.close();
  }
}

function legs({ api, ok, APP, DEMO }) {
  return { safe6GiftAsk: async browser => giftAskShows(browser, (await api("POST", "/auth/login", null, DEMO)).body, { ok, api, APP }) };
}

module.exports = { legs, giftAskShows };
