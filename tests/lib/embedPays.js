// tests/lib/embedPays.js · FIX-322. A GIFT MADE INSIDE AN ORGANIZATION'S OWN WEBSITE REACHES THE PAYMENT PAGE.
//
// Called by tests/members3-embed.test.js. A host page on ANOTHER site (127.0.0.1, where Steward is localhost) holds each public
// page the way an organization pastes it. The payment page refuses frames, as Stripe's does (X-Frame-Options: DENY), so a page
// that sends its own frame there leaves the donor with an empty box, which is what main did.
//
//   §6 every page that can be framed and takes money ends with the payment page in the whole window, from ONE checkout
//   §7 a browser that holds the frame: the button becomes a link to that same checkout, until the gift is changed,
//      also while the browser is still holding it (review round 1: the link opened the old amount)
//   §8 "Add to your website": what each card's box hands out, read off the screen by a view-only person and pasted, draws its page
//
// HOW IT GOES RED: on main at 142afbb every §6 row but "one line" does. Put `window.location.href = url` back as the only way
// out in client/src/lib/leaveForPayment.js: the same rows. Take target="_top" off the event page's ticket form (server/events/lookEventPage.js): its row.
// Stamp the order when the address arrives instead of at the press (useOrder in that file): the three "changed while it waits" rows.
// §8 is red on main (no such button). Hand the membership box a data-form line in server/give/websiteBox.js, or drop
// `notOpen` from GET /forms/:id/public: its rows.
"use strict";
const http = require("http"), fs = require("fs"), path = require("path");
const { ok, q, BASE, browserLegOrSkip } = require("../helpers");
const { DIST } = require("./dist");
const bcrypt = require("bcryptjs");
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
  const open = async (html, look = {}) => { slot = html; const page = await browser.newPage({ viewport: { width: 1100, height: 1000 }, ...look }); page.setDefaultTimeout(12000); await page.goto(host.at + "/"); return { page, f: page.frameLocator("iframe") }; };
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

    console.log("\n§8 the box behind \"Add to your website\"");
    // A view-only person: the line is public, so everybody who sees the card can copy it.
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_m3view',$1,'view@m3-fixture.org',$2,'Vera View','viewer')`, [org, bcrypt.hashSync("demo1234", 4)]);
    await q(`INSERT INTO giving_pages (id,org_id,slug,title,status,page_kind,published,published_at,created_by,created_by_name) VALUES ('gp_m3vol',$1,'m3-help','Come and help','active','volunteer','[{"id":"w1","type":"hero","heading":"Saturdays at the pier","sub":"","image":null,"size":"tall"}]'::jsonb,NOW(),$2,$3)`, [org, ...by]);
    const login = await (await fetch(BASE + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "view@m3-fixture.org", password: "demo1234" }) })).json();
    const app = await browser.newPage({ viewport: { width: 1440, height: 1000 } }); app.setDefaultTimeout(15000);
    await app.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); }, [login.token, JSON.stringify(login.user), JSON.stringify(login.org)]);
    await app.goto(`${APP}/app/communications`, { waitUntil: "domcontentloaded" });
    const boxOf = async card => {
      await app.locator(card).locator('[data-act="website"]').click();
      const box = app.getByTestId("website-box"); await box.getByTestId("website-line").waitFor();
      const r = { line: await box.getByTestId("website-line").inputValue(), words: await box.innerText(), shut: await box.getByTestId("website-not-open").count() };
      if (await box.getByTestId("website-other").count()) { await box.getByTestId("website-other").click(); r.iframe = await box.getByTestId("website-iframe").inputValue(); }
      await app.getByRole("button", { name: "Done" }).click();
      return r;
    };
    let given = "";   // the giving form's "other code", as the box hands it out
    const draws = async (html, what, clear = false) => {
      const { page: p2, f: f2 } = await open(html);
      let there = await what(f2).first().waitFor().then(() => true, () => false);
      // Her own background shows through, never Steward's ink. The colour itself: browsers write a clear background in different words.
      if (there && clear) there = (await f2.locator("body").evaluate(b => getComputedStyle(b).backgroundColor)) === "rgba(0, 0, 0, 0)";
      await p2.close(); return there;
    };
    for (const [what, card, script, drawn, clear] of [
      ["a giving page", '[data-made="giving:gp_m3steps"]', /data-form="gp_m3steps"/, f2 => f2.locator(".give-next"), true],
      ["the membership levels", '[data-made="membership:membership-levels"]', new RegExp(`data-memberships="${slug}"`), f2 => f2.getByTestId("embedded-memberships")],
      ["a volunteer page", '[data-made="volunteers:gp_m3vol"]', null, f2 => f2.getByText("Saturdays at the pier")],
    ]) {
      const b = await boxOf(card).catch(e => ({ line: "", words: "", err: String(e.message).split("\n")[0] }));
      ok(`${what}: the box hands out ${script ? "its one line" : "its iframe, and says nothing of payment"}`, script ? script.test(b.line) && b.line.startsWith(`<script src="${APP}/embed.js"`) && /Stripe's secure page/.test(b.words) : b.line.startsWith("<iframe ") && !/stripe|payment/i.test(b.words), b);
      ok("…pasted on her website, it draws that page", !!b.line && await draws(b.line, drawn, clear), b.line);
      if (clear) given = b.iframe || "";
      if (script) ok("…and so does the other code", !!b.iframe && await draws(b.iframe, drawn, clear), b.iframe);
    }
    // A website that follows a dark computer: a browser paints a see-through frame white unless the frame says it is light. Her color is read from the screen.
    for (const [what, html] of [["the one line", `<script src="${APP}/embed.js" data-form="gp_m3steps"></script>`], ["the membership line", `<script src="${APP}/embed.js" data-memberships="${slug}"></script>`], ["the other code", given]]) {
      const { page: p3, f: f3 } = await open(`<style>:root{color-scheme:light dark}body{background:#204060;margin:0}</style>` + html, { colorScheme: "dark" });
      await f3.locator('.give-next, [data-testid="embedded-memberships"]').first().waitFor();
      const box = await p3.locator("iframe").boundingBox(), at = { clip: { x: box.x + 1, y: box.y + 40, width: 4, height: 4 } }, shown = await p3.screenshot(at);
      await p3.locator("iframe").evaluate(e => { e.style.visibility = "hidden"; });
      ok(`${what}, on a website in dark mode: her color shows around the form, not a white band`, shown.equals(await p3.screenshot(at)));
      await p3.close();
    }
    // What the box says a visitor will read while the page isn't open is what the pasted line then shows.
    await q(`UPDATE orgs SET stripe_connected=false WHERE id=$1`, [org]);
    const saysAndShows = async why => {
      const w = await (await fetch(`${BASE}/public-pages/website/gp_m3steps`, { headers: { Authorization: "Bearer " + login.token } })).json();
      const said = (/will show "([^"]+)" until/.exec(w.notOpen || "") || [])[1] || "(nothing said)";
      ok(`${why}: the box quotes what her website will show`, await draws(w.line || "", f2 => f2.locator(".embed-closed").filter({ hasText: said })), w);
    };
    await saysAndShows("payments not connected");
    await q(`UPDATE orgs SET stripe_connected=true WHERE id=$1`, [org]);
    await q(`UPDATE giving_pages SET status='draft' WHERE id='gp_m3steps'`);
    await saysAndShows("a draft");
    const other = await fetch(`${BASE}/public-pages/website/gp_nobody`, { headers: { Authorization: "Bearer " + login.token } });
    ok("an id that isn't one of her pages hands out nothing", other.status === 404, other.status);
    // Settings still lists a page she took down, with its own step to bring it back: nothing to paste until then.
    await q(`UPDATE giving_pages SET status='archived' WHERE id='gp_m3vol'`);
    await app.goto(`${APP}/app/settings?section=giving`, { waitUntil: "domcontentloaded" });
    const sharing = async title => {
      const row = app.locator("div").filter({ hasText: title }).filter({ has: app.getByRole("button", { name: /^Share/ }) }).last();
      await row.getByRole("button", { name: /^Share/ }).click(); await app.getByText("Copy link").first().waitFor();
      const n = await app.getByTestId("page-website").count(); await row.getByRole("button", { name: /^Share/ }).click(); return n;
    };
    const offered = { up: await sharing("In steps").catch(e => e.message.split("\n")[0]), down: await sharing("Come and help").catch(e => e.message.split("\n")[0]) };
    ok("in Settings, a page she took down isn't offered for her website, and one that is up is", offered.up === 1 && offered.down === 0, offered);
    await app.close();
  } finally {
    await browser.close(); pay.s.close(); host.s.close();
  }
}
module.exports = { embedPays };
