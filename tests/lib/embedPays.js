// tests/lib/embedPays.js · FIX-322. A GIFT MADE INSIDE AN ORGANIZATION'S OWN WEBSITE REACHES THE PAYMENT PAGE.
//
// Called by tests/members3-embed.test.js. A host page on ANOTHER site (127.0.0.1, where Steward is localhost) holds each public
// page the way an organization pastes it. The payment page refuses frames, as Stripe's does (X-Frame-Options: DENY), so a page
// that sends its own frame there leaves the donor with an empty box, which is what main did.
//
//   §6 every page that can be framed and takes money ends with the payment page in the whole window, from ONE checkout
//   §7 a browser that holds the frame: the button becomes a link to that same checkout, until the gift is changed,
//      also while the browser is still holding it (review round 1: the link opened the old amount)
//
// HOW IT GOES RED: on main at 142afbb every §6 row but "one line" does. Put `window.location.href = url` back as the only way
// out in client/src/lib/leaveForPayment.js: the same rows. Take target="_top" off the event page's ticket form (server/events/lookEventPage.js): its row.
// Stamp the order when the address arrives instead of at the press (useOrder in that file): the three "changed while it waits" rows.
"use strict";
const http = require("http"), fs = require("fs"), path = require("path");
const { ok, q, BASE, browserLegOrSkip } = require("../helpers");
const { DIST } = require("./dist");
const PW = path.join(process.env.PLAYWRIGHT_DIR || (process.env.HOME + "/steward-qa"), "node_modules", "playwright");
const APP = process.env.APP_URL || "http://localhost:4173";
const serve = fn => new Promise(r => { const s = http.createServer(fn).listen(0, "127.0.0.1", () => r({ s, at: `http://127.0.0.1:${s.address().port}` })); });

async function embedPays({ org, slug, levelId, seen, payAt }) {
  let why = fs.existsSync(path.join(DIST, "index.html")) ? "" : "no built client";
  if (!why) { try { require(PW); } catch { why = "no Playwright at " + PW; } }
  if (!why) why = await fetch(APP + "/login").then(r => (r.ok ? "" : "the preview answered " + r.status)).catch(() => "nothing is serving " + APP);
  if (browserLegOrSkip(why, "FIX-322")) return;

  const by = ["system:test", "members3 suite"];
  await q(`INSERT INTO giving_pages (id,org_id,slug,title,story,status,form_config,created_by,created_by_name) VALUES ('gp_m3steps',$1,'m3-steps','In steps','A page.','active',$2,$3,$4)`,
    [org, JSON.stringify({ amountsCents: [2500, 5000], allowOther: true, offerMonthly: true, defaultFrequency: "once" }), ...by]);
  await q(`INSERT INTO events (id,org_id,name,event_type,date,status,public_slug,created_by,created_by_name) VALUES ('ev_m3',$1,'Made-up supper','gala',(CURRENT_DATE + 40),'upcoming','ev-m3',$2,$3)`, [org, ...by]);
  await q(`INSERT INTO event_levels (id,org_id,event_id,kind,name,price,fmv,position,created_by,created_by_name) VALUES ('el_m3',$1,'ev_m3','ticket','Seat',40,0,1,$2,$3)`, [org, ...by]);
  await q(`INSERT INTO events (id,org_id,name,event_type,date,status,public_slug,created_by,created_by_name) VALUES ('ev_m3f',$1,'Open day','gala',(CURRENT_DATE + 40),'upcoming','ev-m3-free',$2,$3)`, [org, ...by]);
  await q(`INSERT INTO event_levels (id,org_id,event_id,kind,name,price,fmv,position,created_by,created_by_name) VALUES ('el_m3f',$1,'ev_m3f','ticket','Place',0,0,1,$2,$3)`, [org, ...by]);

  const pay = await serve((req, res) => { res.setHeader("X-Frame-Options", "DENY"); res.setHeader("Content-Type", "text/html"); res.end("<h1>Payment page</h1>"); });
  let slot = "";
  const host = await serve((req, res) => { res.setHeader("Content-Type", "text/html"); res.end(`<!DOCTYPE html><h1>Our own website</h1>${slot}`); });
  payAt(pay.at + "/c/pay/");
  const iframe = (src, more = "") => `<iframe src="${src}" width="100%" height="900" frameborder="0"${more}></iframe>`;

  const names = async f => {
    await f.locator('input[autocomplete="given-name"]:visible').first().fill("Ada");
    await f.locator('input[autocomplete="family-name"]:visible').first().fill("Testwell");
    await f.locator('input[autocomplete="email"]:visible').first().fill("ada.frame@m3-fixture.org");
  };
  const submit = f => f.locator('button[type="submit"]:visible').first().click();
  const steps = async f => { await f.locator(".give-next").click(); await names(f); await f.locator(".give-next, .give-continue, .give-steps button:visible").filter({ hasText: /continue/i }).first().click(); await f.locator("button.give-pay").click(); };
  const eventPage = async f => {
    await f.locator('[data-step="1"]').first().click();
    await f.locator('#ev-tickets input[name="name"]').fill("Ada Testwell"); await f.locator('#ev-tickets input[name="email"]').fill("ada.frame@m3-fixture.org");
    await f.getByTestId("event-get-tickets").click();
  };
  const plain = async f => { await names(f); await submit(f); };

  const rows = [
    ["the giving page's pasted iframe", iframe(`${APP}/give/${slug}`), plain],
    ["a giving page with steps, in an iframe", iframe(`${APP}/give/${slug}/m3-steps`), steps],
    ["a giving form pasted as one line", `<script src="${APP}/embed.js" data-form="gp_m3steps"></script>`, steps],
    ["one membership level's page, in an iframe", iframe(`${APP}/give/${slug}?membership=${levelId}`), plain],
    ["an event's tickets, in an iframe", iframe(`${APP}/give/${slug}?event=ev_m3`), async f => { await f.locator('input[name="level"]').first().check(); await plain(f); }],
    ["an event page's ticket", iframe(`${BASE}/e/ev-m3`), eventPage],
  ];
  const HELD = ' sandbox="allow-scripts allow-same-origin allow-forms"';
  const browser = await require(PW).chromium.launch();
  const open = async html => { slot = html; const page = await browser.newPage({ viewport: { width: 1100, height: 1000 } }); page.setDefaultTimeout(12000); await page.goto(host.at + "/"); return { page, f: page.frameLocator("iframe") }; };
  try {
    console.log("\n§6 a gift made inside another website");
    for (const [what, html, give] of rows) {
      const before = seen.length, { page, f } = await open(html);
      let err = "";
      try { await give(f); await page.waitForURL(u => String(u).startsWith(pay.at), { timeout: 5000 }); } catch (e) { err = String(e.message).split("\n")[0]; }
      ok(`${what}: the payment page fills the window`, page.url().startsWith(pay.at), { at: page.url(), err });
      ok("…from one checkout", seen.length === before + 1, seen.length - before);
      await page.close();
    }

    // A free event registers instead of paying, and the page it lands on refuses frames too.
    { const { page, f } = await open(iframe(`${BASE}/e/ev-m3-free`));
      let err = "";
      try { await eventPage(f); await page.waitForURL(u => String(u).startsWith(BASE), { timeout: 5000 }); } catch (e) { err = String(e.message).split("\n")[0]; }
      ok("a free event's registration fills the window, not an empty box", page.url().startsWith(BASE + "/e/ev-m3-free"), { at: page.url(), err });
      await page.close(); }

    console.log("\n§7 a browser that will not let the frame leave");
    const before = seen.length, { page, f } = await open(iframe(`${APP}/give/${slug}`, HELD));
    await plain(f);
    const link = f.getByTestId("pay-continue");
    await link.waitFor();
    ok("the button becomes a link to the checkout already made", seen.length === before + 1 && (await link.getAttribute("href")) === pay.at + "/c/pay/" + seen[seen.length - 1].id && (await link.getAttribute("target")) === "_top", { made: seen.length - before });
    ok("…and the donor is still on the form, with nothing blank", (await f.locator('input[autocomplete="email"]').first().inputValue()) === "ada.frame@m3-fixture.org");
    await f.locator('button[aria-pressed="false"]').filter({ hasText: /^\$/ }).first().click();
    ok("a changed amount takes that link away and brings the button back", (await link.count()) === 0 && await f.locator('button[type="submit"]').first().isEnabled());
    await page.close();

    // The amount changed while the frame is still being held (1.5 s): the checkout that comes back is for the old amount.
    const held = [
      ["the giving page", iframe(`${APP}/give/${slug}`, HELD), plain, f => f.locator('button[aria-pressed="false"]').filter({ hasText: /^\$/ }).first().click()],
      ["a page with steps", iframe(`${APP}/give/${slug}/m3-steps`, HELD), steps, f => f.locator('.give-steps input[type="checkbox"]:visible').first().click()],
      ["one membership level's page", iframe(`${APP}/give/${slug}?membership=${levelId}`, HELD), plain, f => f.locator('input[autocomplete="email"]:visible').first().fill("ada.second@m3-fixture.org")],
    ];
    for (const [what, html, give, change] of held) {
      const made = seen.length, { page, f } = await open(html);
      await give(f);
      for (let i = 0; i < 40 && seen.length === made; i++) await page.waitForTimeout(50);
      await change(f);
      await page.waitForTimeout(2200);
      ok(`${what}: changed while it waits, no link to the old checkout, and the button is back`, seen.length === made + 1 && (await f.locator('[data-testid="pay-continue"]:visible, [data-testid="membership-continue"]:visible').count()) === 0
        && await f.locator('button[type="submit"]:visible, button.give-pay:visible').first().isEnabled(), { made: seen.length - made, buttons: await f.locator('button:visible, a:visible').allTextContents() });
      await page.close();
    }
  } finally {
    await browser.close(); pay.s.close(); host.s.close();
  }
}
module.exports = { embedPays };
