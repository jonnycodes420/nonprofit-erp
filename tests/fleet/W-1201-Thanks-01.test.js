// fleet: "Home tab 'Thank-yous 3' counts drafts only and is never labeled as such next to the rail 117" · "Acknowledgments heading 164 drafts vs a '188 gifts waiting' sentence that never updates with Mark sent or Undo"
// fixed by: HONEST-6
// inputs: Home's Thank-yous tab and rail; Fundraising → Acknowledgments, Read the draft → I sent it, then Undo (made-up data in the test's own org: two gifts from one person on one day, one older gift from another)
//
// HONEST-6 item 2. Each count names what it counts: the tab "N drafts ready", the rail "N gifts waiting for a thank-you",
// the drafts heading "N drafts", and the backlog line says how fewer drafts cover more gifts (a draft thanks a person for
// every gift that day). The page's own sentence ("N of the M gifts … arrived more than 7 days ago") re-reads on I sent it
// and on Undo. Red on main: the backlog line said "each has a draft ready" beside fewer drafts, the tab and rail named
// nothing, and the page's sentence kept its first reading through Mark sent and Undo.
"use strict";
const fs = require("fs");
const path = require("path");
const { api, ok, q, browserLegOrSkip } = require("../helpers");
const { freshOrg, person, give, wait, run } = require("./lib/org");
const { dayOffset } = require("../clock");
const { DIST } = require("../lib/dist");
const APP = process.env.APP_URL || "http://localhost:4173";
const ORG = "org_fleet_w1201thanks";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1201-Thanks-01 (test)");
  const a = await person(tok, "Ottilie Marchbank"), b = await person(tok, "Bramwell Quillfeather");
  // She started with Steward two months ago, so these gifts are owed a thank-you (thankBacklog.js `since`).
  await q(`UPDATE donors SET created_at = NOW() - interval '60 days' WHERE org_id=$1`, [ORG]);
  await give(tok, a, { amount: 50, date: dayOffset(-10) });
  await give(tok, a, { amount: 25, date: dayOffset(-10) });
  await give(tok, b, { amount: 75, date: dayOffset(-12) });
  await wait(1500);
  const ty = (await api("GET", "/thank-yous", tok)).body || {};
  ok("two drafts thank three gifts (one person's two gifts that day are one draft)", (ty.drafts || []).length === 2 && ty.backlog && ty.backlog.n === 3, { drafts: (ty.drafts || []).length, n: ty.backlog && ty.backlog.n });
  ok("the line under the drafts says how two drafts cover three gifts, never 'each has a draft ready'",
    /each is in one of the 2 drafts listed, since a draft thanks a person for every gift they gave that day/.test(ty.backlog && ty.backlog.sentence || "") && !/each has a draft ready/.test(ty.backlog.sentence),
    ty.backlog && ty.backlog.sentence);

  // FIX-92 item 4: two gifts of one person on two days, both from before Steward (Caspian's file). Each letter names its own
  // row's gift, and marking one sent thanks that gift and leaves the other waiting.
  const c = await person(tok, "Caspian Thornbury");
  await q(`UPDATE donors SET created_at = NOW() - interval '60 days' WHERE id=$1`, [c]);
  await give(tok, c, { amount: 150, date: dayOffset(-200) });
  await give(tok, c, { amount: 175, date: dayOffset(-230) });
  await wait(1500);
  const list = async () => { const r = (await api("GET", "/thank-yous", tok)).body || {}; return [...(r.drafts || []), ...((r.before || {}).drafts || [])]; };
  const cas = (await list()).filter(d => d.donorId === c), names = d => (String(d.body).match(/\$[\d,]+(?:\.\d\d)?/g) || []).map(x => Number(x.replace(/[$,]/g, "")));
  const sums = d => [d.amount, ...(d.alsoGifts || []).map(a => a.amount)].map(Number);
  ok("two gifts from before Steward: every letter names the gifts its own row names, and no other", cas.length > 0 && cas.every(d => names(d).length > 0 && names(d).every(n => sums(d).includes(n))), cas.map(d => [sums(d), names(d)]));
  if (cas[0]) {
    const ids0 = [cas[0].giftId, ...(cas[0].alsoGifts || []).map(a => a.id)];
    await api("POST", `/thank-yous/${cas[0].id}/sent`, tok, {});
    const done = (await q(`SELECT id FROM gifts WHERE donor_id=$1 AND thanked_at IS NOT NULL`, [c])).map(r => r.id);
    ok("marking it sent thanks the gifts the letter names, and only those", JSON.stringify([...done].sort()) === JSON.stringify([...ids0].sort()), { done, ids0 });
    await api("POST", `/thank-yous/${cas[0].id}/unsent`, tok, {});
  }
  await q(`UPDATE thank_you_drafts SET skipped_at=NOW() WHERE donor_id=$1`, [c]);

  const PW = path.join(process.env.PLAYWRIGHT_DIR || path.join(process.env.HOME || "", "steward-qa"), "node_modules", "playwright");
  const why = !fs.existsSync(path.join(DIST, "index.html")) ? "(no client dist)" : !fs.existsSync(PW) ? "(playwright is not installed)" : null;
  if (browserLegOrSkip(why, "(browser leg)")) return;
  const lg = await api("POST", "/auth/login", null, { email: `${ORG}@fleet.test`, password: "loadtest1234" });
  const browser = await require(PW).chromium.launch();
  try {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
    await page.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
      [lg.body.token, JSON.stringify(lg.body.user), JSON.stringify(lg.body.org)]);
    const older = async () => ((await page.locator('[data-testid="ack-view"]').innerText({ timeout: 15000 }).catch(() => "")).split("\n").find(l => /arrived more than/.test(l)) || "").trim();
    await page.goto(`${APP}/app/fundraising?fr=acknowledgments`, { waitUntil: "networkidle", timeout: 60000 });
    await page.locator('[data-testid="ack-view"]').waitFor({ timeout: 20000 });
    const s0 = await older();
    ok("Acknowledgments: 3 of the 3 waiting gifts arrived more than 7 days ago", /^3 of the 3 gifts waiting/.test(s0), s0);
    ok("Acknowledgments: the drafts heading says it counts drafts", /· 2 drafts/.test(await page.locator('[data-testid="ack-ty-drafts"]').innerText()), await page.locator('[data-testid="ack-ty-drafts"] >> nth=0').innerText().catch(() => ""));
    // Either draft: Bramwell's leaves 2 of 2 waiting, Ottilie's (two gifts in one draft) leaves 1 of 1.
    await page.locator('[data-testid="ack-ty-drafts"] button', { hasText: "Read the draft" }).first().click({ timeout: 10000 });
    await page.locator('[data-testid="ack-ty-drafts"] button', { hasText: "I sent it" }).first().click({ timeout: 10000 });
    await page.waitForFunction(() => /2 of the 2 gifts waiting|1 of the 1 gift waiting/.test(document.body.innerText), null, { timeout: 8000 }).catch(() => {});
    const s1 = await older();
    ok("I sent it: the page's own sentence re-reads (one fewer gift waiting), with no reload", /^(2 of the 2 gifts|1 of the 1 gift) waiting/.test(s1), s1);
    await page.locator("button", { hasText: /^Undo/ }).first().click({ timeout: 10000 });
    await page.waitForFunction(() => /3 of the 3 gifts waiting/.test(document.body.innerText), null, { timeout: 8000 }).catch(() => {});
    ok("Undo: the sentence reads 3 of the 3 again, with no reload", /^3 of the 3 gifts waiting/.test(await older()), await older());

    // FIX-92 item 4 (fleet: Mark sent then Undo, the list back to 13 and its header still 12). A read of the list that left
    // after I sent it lands after Undo's own read: the header and the list are one answer, so neither goes back to it.
    // Red on main: the list kept 2 drafts and the header said "1 gift waiting" (or 2) from the older read.
    const heading = () => page.locator('[data-testid="ack-ty-drafts"] [data-testid="ty-drafts-count"]').innerText({ timeout: 10000 }).catch(() => "");
    const shown = () => page.locator('[data-testid="ack-ty-drafts"] [data-testid="ty-draft-row"]').count();
    const settle = async re => { for (let i = 0; i < 40 && !re.test(await heading()); i++) await page.waitForTimeout(200); return heading(); };
    await settle(/2 drafts · 3 gifts waiting/);
    let late = null, holding = true; const held = new Promise(r => { late = r; });
    await page.route(u => u.pathname === "/thank-yous", async route => {
      if (!holding) return route.continue();
      holding = false; const r = await route.fetch(); await held; await route.fulfill({ response: r }).catch(() => {});
    });
    await page.locator('[data-testid="ack-ty-drafts"] button', { hasText: "Read the draft" }).first().click({ timeout: 10000 });
    await page.locator('[data-testid="ack-ty-drafts"] button', { hasText: "I sent it" }).first().click({ timeout: 10000 });
    await page.waitForTimeout(400);
    ok("I sent it: the header counts the rows left, before any server answers", /1 draft · [12] gifts? waiting/.test(await heading()) && await shown() === 1, [await heading(), await shown()]);
    for (let i = 0; i < 40 && holding; i++) await page.waitForTimeout(100);
    await page.waitForTimeout(500);
    await page.locator("button", { hasText: /^Undo/ }).first().click({ timeout: 10000 });
    await settle(/2 drafts · 3 gifts waiting/); await page.waitForTimeout(800);
    late(); await page.waitForTimeout(1500);
    ok("Undo: the header and the list are both back, whichever read lands last", /2 drafts · 3 gifts waiting/.test(await heading()) && await shown() === 2 && !holding, [await heading(), await shown(), holding]);
    await page.unroute(u => u.pathname === "/thank-yous").catch(() => {});

    await page.goto(`${APP}/dashboard`, { waitUntil: "networkidle", timeout: 60000 });
    const tab = await page.locator('[data-testid="panel-tab-thanks"]').innerText({ timeout: 15000 }).catch(() => "");
    // FIX-108: the finished-gifts card took the rail card's place. This org uses no receipts and no books, so a gift to finish is a gift to thank:
    // the last 30 days' count and the older count are the same 3 gifts, and they add up to them.
    const card = async () => { const t = await page.locator('[data-testid="home-finished"]').innerText({ timeout: 15000 }).catch(() => ""); const n = re => Number((re.exec(t) || [])[1] || 0);
      const done = /(\d+) of (\d+) gifts? (?:is|are) finished/.exec(t); return { waiting: (done ? done[2] - done[1] : n(/(\d+) gifts? to finish/)) + n(/(\d+) older gifts? still needs? a thank-you/), t }; };
    const c0 = await card();
    ok("Home's Thank-yous tab names what it counts: 2 drafts ready", /Thank-yous · 2 drafts ready/.test(tab), tab);
    ok("Home's finished-gifts card counts the same 3 gifts waiting for a thank-you", c0.waiting === 3, c0);
    // FIX-92 item 4 (fleet: "Caspian's draft thanked for both gifts and Mark sent named his $150"): the row and the toast
    // name every gift the letter names. Red on main: "$50" and "Marked Ottilie Marchbank's $50 gift thanked".
    await page.locator('[data-testid="panel-tab-thanks"]').click();
    const two = page.locator('[data-thank-you]', { hasText: "Ottilie Marchbank" }).first();
    const rowSays = await two.innerText({ timeout: 10000 }).catch(() => "");
    ok("Home's row names both gifts its letter thanks for", /\$50 and \$25|\$25 and \$50/.test(rowSays), rowSays);
    await two.locator('[data-testid="ty-open"]').click();
    const letter = await two.locator("textarea").inputValue({ timeout: 8000 }).catch(() => "");
    ok("the letter names the two gifts its row names", /\$50 and \$25|\$25 and \$50/.test(letter), letter);
    await two.locator('[data-testid="ty-sent"]').click();
    const toast = async re => { for (let i = 0; i < 30; i++) { const t = await page.locator("body").innerText(); const m = re.exec(t); if (m) return m[0]; await page.waitForTimeout(150); } return ""; };
    ok("Mark sent names them both too", !!(await toast(/Marked Ottilie Marchbank's \$(50 and \$25|25 and \$50) gifts thanked/)), (await page.locator("body").innerText()).match(/Marked [^\n]+/));
    let after = {}; for (let i = 0; i < 40; i++) { after = await card(); if (after.waiting === 1) break; await page.waitForTimeout(200); }
    ok("Mark sent: the card counts the two gifts the letter named as thanked, with no reload", after.waiting === 1, after);
    await page.locator("button", { hasText: /^Undo/ }).first().click({ timeout: 10000 });
    let last = [];
    for (let i = 0; i < 40; i++) { last = [await page.locator('[data-testid="panel-tab-thanks"]').innerText(), (await card()).waiting, await page.locator("[data-thank-you]").count()]; if (/2 drafts/.test(last[0]) && last[1] === 3 && last[2] === 2) break; await page.waitForTimeout(200); }
    ok("Undo on Home: the tab, the card and the rows agree again", /2 drafts ready/.test(last[0]) && last[1] === 3 && last[2] === 2, last);

    // FIX-209 (staging walk, 29 Dec): with no reload, Recent changes listed one press twice, once from the server and once from
    // the tab, and the second Undo said "no longer marked sent". Red on main: 2 lines after each press.
    for (const press of ["ty-mark-all", "ty-sent", "ty-skip"]) {
      await q(`UPDATE thank_you_drafts SET opened_at=NOW() WHERE org_id=$1`, [ORG]);   // Mark all shows once every draft was read
      await page.reload({ waitUntil: "networkidle", timeout: 60000 });
      await page.locator('[data-testid="panel-tab-thanks"]').click();
      if (press !== "ty-mark-all") await page.locator('[data-thank-you] [data-testid="ty-open"]').first().click({ timeout: 10000 });
      await page.locator(`[data-testid="${press}"]`).first().click({ timeout: 10000 });
      await page.locator('[data-testid="undo-toast-see-all"]').click({ timeout: 10000 });
      const rows = page.locator('[data-testid="recent-change"]', { hasText: /thank-you|thanked/i });
      await rows.first().waitFor({ timeout: 10000 }).catch(() => {}); await page.waitForTimeout(1200);
      const lines = await rows.allInnerTexts();
      ok(`${press}: Recent changes lists the press once, with its Undo`, lines.length === 1 && /Undo|Bring back/.test(lines[0]), lines);
      await rows.first().locator("button", { hasText: /^(Undo|Bring back)/ }).click({ timeout: 10000 }).catch(() => {});
      await page.waitForTimeout(800);
      await page.reload({ waitUntil: "networkidle", timeout: 60000 });
      await page.locator('[data-testid="panel-tab-thanks"]').click();
      const n = await page.locator("[data-thank-you]").first().waitFor({ timeout: 10000 }).then(() => page.locator("[data-thank-you]").count(), () => 0);
      ok(`${press}: that Undo puts both drafts back`, n === 2, n);
    }

    // FIX-238: the letter named in the box is the letter that prints. Red on main: the box named her letter, and nothing was sent.
    const EV = `ev_${ORG}`;
    await q(`UPDATE donors SET address='7 Fixture Row', city='Lexington', state='KY', zip='40508' WHERE org_id=$1`, [ORG]);
    await q(`INSERT INTO events (id,org_id,name,event_type,date) VALUES ($1,$2,'Harvest Supper','gala',$3)`, [EV, ORG, dayOffset(-12)]);
    await q(`UPDATE gifts SET event_id=$1 WHERE org_id=$2 AND donor_id=$3`, [EV, ORG, b]);
    await require("../lib/fix238Checks").letterBox({ page, APP, tok, EV });
    await require("../lib/fix236Names").unprintedUnticked({ page, APP, tok, ORG });   // FIX-236
    await require("../lib/fix277Letters").uploadPage({ page, APP, tok, ORG });   // FIX-277
  } finally { await browser.close(); }
});
