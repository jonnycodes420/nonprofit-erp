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

  const PW = path.join(process.env.PLAYWRIGHT_DIR || path.join(process.env.HOME || "", "steward-qa"), "node_modules", "playwright");
  const why = !fs.existsSync(path.join(DIST, "index.html")) ? "(no client dist)" : !fs.existsSync(PW) ? "(playwright is not installed)" : null;
  if (browserLegOrSkip(why, "(browser leg)")) return;
  const lg = await api("POST", "/auth/login", null, { email: `${ORG}@fleet.test`, password: "loadtest1234" });
  const browser = await require(PW).chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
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
    await page.goto(`${APP}/dashboard`, { waitUntil: "networkidle", timeout: 60000 });
    const tab = await page.locator('[data-testid="panel-tab-thanks"]').innerText({ timeout: 15000 }).catch(() => "");
    const rail = await page.locator('[data-testid="home-rail-thanks"]').innerText({ timeout: 15000 }).catch(() => "");
    ok("Home's Thank-yous tab names what it counts: 2 drafts ready", /Thank-yous · 2 drafts ready/.test(tab), tab);
    ok("Home's rail names what it counts: 3 gifts waiting for a thank-you", /3\s+gifts waiting for a thank-you/.test(rail), rail);
  } finally { await browser.close(); }
});
