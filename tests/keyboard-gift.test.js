// tests/keyboard-gift.test.js · FIX-298. A GIFT MADE WITH THE KEYBOARD CHARGES THE AMOUNT ON THE BUTTON.
//
// On the giving form most organizations use, Tab through the custom amount box threw away the amount already picked: the
// button went back to "Enter an amount" (`onFocus={() => setIsCustom(true)}`, client/src/pages/Donate.jsx). Nothing here is
// clicked. Each gift is made with Tab, Enter and typing, and what Stripe was asked for is compared with the button.
//
//   §1 picked, custom, and custom typed then emptied, monthly and once: Stripe is asked for the amount on the button
//   §2 every control on the pages a donor uses has a name of its own, not only its gray example text
//   §3 a wrong entry is spoken (role=alert), the cursor goes to the box at fault, and that box points at the words
//   §4 changing a monthly gift in the portal: opening a panel changes nothing, and the cursor is never dropped
//
// HOW IT GOES RED: on main at f6e7b04 all four sections do. Planted one at a time: the onFocus put back (§1); an
// aria-label taken off a name box (§2); role="alert" or the focus call removed (§3); the panel's focus removed (§4).
"use strict";
const crypto = require("crypto"), fs = require("fs"), http = require("http"), path = require("path");
const { ok, summary, q, closeDb, BASE, STRIPE_MOCK_PORT, browserLegOrSkip } = require("./helpers");
const { DIST } = require("./lib/dist");
const PW = path.join(process.env.PLAYWRIGHT_DIR || (process.env.HOME + "/steward-qa"), "node_modules", "playwright");
const APP = process.env.APP_URL || "http://localhost:4173";

const T = crypto.randomBytes(5).toString("hex"), ORG = "org_kgift" + T, SLUG = "kgift" + T, DON = "d_kgift" + T, WHO = `ada.${T}@kgift-fixture.org`;
const NAME = "Shoreline Keys Trust";
const seen = [];   // every checkout Stripe was asked to open
const other = [];  // every other write Stripe was sent
function stripeMock() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      let b = ""; req.on("data", c => b += c);
      req.on("end", () => {
        res.setHeader("Content-Type", "application/json");
        const p = new URLSearchParams(b);
        if (req.method === "POST" && /\/v1\/checkout\/sessions$/.test(req.url)) {
          const id = "cs_test_" + crypto.randomBytes(6).toString("hex");
          seen.push({ cents: Number(p.get("line_items[0][price_data][unit_amount]")), every: p.get("line_items[0][price_data][recurring][interval]"), mode: p.get("mode") });
          return res.end(JSON.stringify({ id, object: "checkout.session", url: "https://checkout.stripe.test/" + id }));
        }
        if (req.method === "POST") other.push(req.url);
        res.end(JSON.stringify({ id: "x", object: "customer", data: [] }));
      });
    });
    srv.on("error", reject);
    srv.listen(STRIPE_MOCK_PORT, () => resolve(srv));
  });
}

// What the keyboard is on: its name as the page gives it (never the gray example text), and what it says.
const here = page => page.evaluate(() => {
  const e = document.activeElement;
  if (!e || e === document.body) return { body: true };
  const ids = a => (e.getAttribute(a) || "").split(/\s+/).filter(Boolean).map(i => (document.getElementById(i) || {}).textContent || "").join(" ");
  const label = e.getAttribute("aria-label") || ids("aria-labelledby") || [...(e.labels || [])].map(l => l.textContent).join(" ");
  return { tag: e.tagName, type: e.type, name: (label || (/^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName) ? "" : e.innerText) || "").replace(/\s+/g, " ").trim(),
    pressed: e.getAttribute("aria-pressed"), expanded: e.getAttribute("aria-expanded"), invalid: e.getAttribute("aria-invalid"), says: ids("aria-describedby").replace(/\s+/g, " ").trim() };
});
async function tabTo(page, match, max = 45) {
  for (let i = 0; i < max; i++) { await page.keyboard.press("Tab"); const h = await here(page); if (!h.body && match(h)) return h; }
  return null;
}
const named = re => h => re.test(h.name);
const alerts = page => page.evaluate(() => [...document.querySelectorAll('[role="alert"]')].filter(e => e.getClientRects().length).map(e => e.innerText.trim()).filter(Boolean));
const money = t => { const m = /\$([\d,]+(?:\.\d\d)?)/.exec(String(t || "")); return m ? Math.round(Number(m[1].replace(/,/g, "")) * 100) : null; };
// Every control on screen with no name but its placeholder.
const nameless = page => page.evaluate(() => [...document.querySelectorAll("input,select,textarea,button,a[href]")]
  .filter(e => e.type !== "hidden" && e.tabIndex >= 0 && e.getClientRects().length && !e.closest('[aria-hidden="true"]'))
  .filter(e => !(e.getAttribute("aria-label") || e.getAttribute("aria-labelledby") || [...(e.labels || [])].some(l => l.textContent.trim())
    || (/^(BUTTON|A)$/.test(e.tagName) && (e.innerText.trim() || e.querySelector("img[alt]:not([alt=''])")))))
  .map(e => e.outerHTML.slice(0, 140)));

(async () => {
  let why = "";
  if (!fs.existsSync(path.join(DIST, "index.html"))) why = "no built client";
  else { try { require(PW); } catch { why = "no Playwright at " + PW; } }
  if (!why) why = await fetch(APP + "/login").then(r => (r.ok ? "" : "the preview answered " + r.status)).catch(() => "nothing is serving " + APP);
  if (browserLegOrSkip(why)) { await closeDb(); return summary(); }

  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,stripe_account_id,stripe_connected,cover_fees_enabled)
           VALUES ($1,$2,$3,1,'active','team','America/New_York',$4,true,true)`, [ORG, NAME, SLUG, "acct_" + T]);
  await q(`INSERT INTO portal_settings (org_id,enabled) VALUES ($1,true) ON CONFLICT (org_id) DO UPDATE SET enabled=true`, [ORG]);
  await q(`INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ($1,$2,'Boats',false)`, ["ff_" + T, ORG]);
  await q(`INSERT INTO giving_pages (id,org_id,slug,title,story,status,design,created_by,created_by_name) VALUES ($1,$2,'evening','Paddle with us','A page.','active','{"look":"evening"}','system:test','Test')`, ["gp_" + T, ORG]);
  await q(`INSERT INTO donors (id,org_id,name,email) VALUES ($1,$2,'Ada Keys',$3)`, [DON, ORG, WHO]);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,25,to_char(CURRENT_DATE,'YYYY-MM-DD'),'recurring','system:test','Test')`, ["g_" + T, ORG, DON]);
  await q(`INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,stripe_customer_id,amount,interval,status) VALUES ($1,$2,$3,$4,$5,25,'month','active')`,
    ["rs_" + T, ORG, DON, "sub_" + T, "cus_" + T]);
  await q(`INSERT INTO giving_pages (id,org_id,slug,title,story,status,form_config,created_by,created_by_name) VALUES ($1,$2,'steps','In three steps','A page.','active',$3,'system:test','Test')`,
    ["gps_" + T, ORG, JSON.stringify({ amountsCents: [2500, 5000, 20000], allowOther: true, offerMonthly: true, defaultFrequency: "once" })]);
  const cookie = crypto.randomBytes(24).toString("hex");
  await q(`INSERT INTO portal_sessions (id,org_id,email,token_hash,expires_at) VALUES ($1,$2,$3,$4,NOW()+INTERVAL '1 day')`, ["psn_" + T, ORG, WHO, crypto.createHash("sha256").update(cookie).digest("hex")]);

  const srv = await stripeMock(), browser = await require(PW).chromium.launch();
  const newCtx = async () => { const c = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block", reducedMotion: "reduce" });
    await c.route(/checkout\.stripe\.test/, r => r.fulfill({ status: 200, contentType: "text/html", body: "<p>stripe</p>" })); return c; };
  const ctx = await newCtx();
  const open = async (url, c = ctx) => { const p = await c.newPage(); await p.goto(APP + url, { waitUntil: "networkidle", timeout: 45000 }); return p; };

  // ═══ §1 ═══
  console.log("\n— §1 · the amount on the button is the amount charged —");
  const GIVE = /^Give \$|^Enter an amount$/;
  const gift = async (label, { often, pick, type, empty, fee, cents, every }) => {
    const p = await open(`/give/${SLUG}`), n = seen.length;
    const o = await tabTo(p, named(often)); if (o) await p.keyboard.press("Enter");
    const a = await tabTo(p, named(pick)); if (a) await p.keyboard.press("Space");
    ok(`§1 ${label}: the picked amount says it is picked`, (await here(p)).pressed === "true", await here(p));
    if (type) {
      await tabTo(p, h => h.tag === "INPUT" && /^Custom .*amount in dollars$/.test(h.name));
      await p.keyboard.type(type);
      if (empty) for (const _ of type) await p.keyboard.press("Backspace");
    }
    if (fee) { await tabTo(p, h => h.type === "checkbox"); await p.keyboard.press("Space"); }
    const typed = [];
    for (const [re, v] of [[/^First name$/, "Kay"], [/^Last name$/, "Board"], [/^Email address$/, `kay.${T}@kgift-fixture.org`]]) { typed.push(!!(await tabTo(p, named(re)))); await p.keyboard.type(v); }
    const b = await tabTo(p, h => h.tag === "BUTTON" && GIVE.test(h.name)), says = b && b.name, line = await p.locator("form").innerText();
    ok(`§1 ${label}: every box is reached by its name, and the button says the amount`, typed.every(Boolean) && (fee ? money(says) > cents : money(says) === cents), { typed, says });
    if (fee) ok(`§1 ${label}: the card fee line is about the same amount`, line.includes(`receives your full $${cents / 100}`), line.slice(0, 600));
    await p.keyboard.press("Enter");
    for (let i = 0; i < 60 && seen.length === n; i++) await p.waitForTimeout(100);
    const got = seen[n] || {};
    ok(`§1 ${label}: Stripe is asked for exactly that, ${every ? "every " + every : "once"}`, seen.length === n + 1 && got.cents === money(says) && (got.every || null) === (every || null), { got, says });
    if (seen[n]) await p.waitForURL(/checkout\.stripe\.test/, { timeout: 10000 }).catch(() => {});
    await p.close();
  };
  const M = /^Monthly$/, O = /^One-time$/, m50 = /^\$50\/mo$/, o50 = /^\$50$/;
  await gift("$50 a month", { often: M, pick: m50, cents: 5000, every: "month" });
  await gift("$50 once", { often: O, pick: o50, cents: 5000 });
  await gift("$37 typed, monthly", { often: M, pick: m50, type: "37", cents: 3700, every: "month" });
  await gift("$12.34 typed, once", { often: O, pick: o50, type: "12.34", cents: 1234 });
  await gift("typed then emptied, monthly", { often: M, pick: m50, type: "37", empty: true, cents: 5000, every: "month" });
  await gift("typed then emptied, with the card fee", { often: O, pick: o50, type: "8", empty: true, fee: true, cents: 5000 });

  // A 0 left in the box is not beside a button that says $50.
  let z = await open(`/give/${SLUG}`);
  await tabTo(z, h => /^Custom .*amount in dollars$/.test(h.name)); await z.keyboard.type("0");
  await z.getByRole("button", { name: m50 }).press("Enter");
  ok("§1 picking an amount empties a 0 out of the other box", await z.locator("form input[data-amount-input]").inputValue() === "" && await z.getByRole("button", { name: /^Give \$50 / }).count() === 1);
  await z.close();

  // The three steps: Enter pressed twice on each Continue never answers a question nobody has read.
  const twice = async pg => { await pg.keyboard.press("Enter"); await pg.waitForTimeout(150); await pg.keyboard.press("Enter"); await pg.waitForTimeout(200); };
  z = await open(`/embed/gps_${T}`); let steps = seen.length;
  await tabTo(z, named(/^\$200$/)); await z.keyboard.press("Enter"); await tabTo(z, named(/^Continue$/)); await twice(z);
  ok("§1 three steps, Enter twice: the question is still there, and the cursor is on its words", /^Could this be /.test(await z.evaluate(() => document.activeElement.innerText)) && await z.locator(".give-upsell").count() === 1, await here(z));
  await tabTo(z, named(/^No, give \$200 once$/)); await z.keyboard.press("Enter"); await z.waitForTimeout(100);
  ok("§1 three steps: then the cursor is in the first name box", (await here(z)).name === "First name", await here(z));
  await z.keyboard.type("Kay"); await tabTo(z, named(/^Last name$/)); await z.keyboard.type("Board"); await tabTo(z, named(/^Email/)); await z.keyboard.type(`kay.steps.${T}@kgift-fixture.org`);
  await tabTo(z, named(/^Continue$/)); await twice(z);
  ok("§1 three steps, Enter twice: nothing was sent, and the cursor is on the amount", seen.length === steps && /^\$200/.test(await z.evaluate(() => document.activeElement.innerText)), await here(z));
  await tabTo(z, named(/^Give \$200$/)); await z.keyboard.press("Enter");
  for (let i = 0; i < 60 && seen.length === steps; i++) await z.waitForTimeout(100);
  ok("§1 three steps: Stripe is asked for $200, once", seen.length === steps + 1 && seen[steps].cents === 20000 && !seen[steps].every, seen.slice(steps));
  await z.close();

  // ═══ §2 and §3 ═══
  console.log("\n— §2, §3 · every control has a name, and a wrong entry is said —");
  // Press `button` with the boxes as they are; the words, where the cursor is, and what that box points at.
  const wrong = async (label, p, button, box, words) => {
    const b = await tabTo(p, h => h.tag === "BUTTON" && button.test(h.name)); if (b) await p.keyboard.press("Enter");
    for (let i = 0; i < 30 && !(await alerts(p)).length; i++) await p.waitForTimeout(100);
    await p.waitForTimeout(100);
    const said = await alerts(p), at = await here(p);
    ok(`§3 ${label}: the page says what went wrong`, said.some(s => words.test(s)), said);
    ok(`§3 ${label}: the cursor is in the box at fault, which points at the words`, box.test(at.name || "") && at.invalid === "true" && words.test(at.says || ""), at);
  };
  const names = async (label, p) => { const bare = await nameless(p); ok(`§2 ${label}: every control has a name of its own`, bare.length === 0, bare); };

  let p = await open(`/give/${SLUG}`);
  await names("the giving form", p);
  ok("§2 the browser tab names the organization", (await p.title()).includes(`Give to ${NAME}`), await p.title());
  ok("§2 the two sets of buttons are named", await p.getByRole("group", { name: "How often" }).count() === 1 && await p.getByRole("group", { name: "Monthly amount" }).count() === 1);
  await wrong("the giving form, no name", p, GIVE, /^First name$/, /name/i);
  await p.keyboard.type("Kay"); await tabTo(p, named(/^Last name$/)); await p.keyboard.type("Board"); await tabTo(p, named(/^Email address$/)); await p.keyboard.type("kay@");
  await wrong("the giving form, not an email", p, GIVE, /^Email address$/, /email/i);
  for (const odd of ["kay@board.com,", "kay@board.com.", "<kay@board.com>", "kay@board..com"]) {
    await p.locator("form input[type=email]").last().fill(odd);
    await wrong(`the giving form, ${odd}`, p, GIVE, /^Email address$/, /email/i);
  }
  ok("§3 and no gift was started by a wrong entry", seen.length === steps + 1, seen.length);
  await p.close();

  p = await open(`/give/${SLUG}/evening`);
  await names("a page in a look", p);
  await wrong("a page in a look, no name", p, /^Give \$/, /^First name$/, /name/i);
  await p.close();

  const bare = await newCtx();
  p = await open(`/portal/${SLUG}`, bare);
  await names("the donor portal's sign-in", p);
  await wrong("the donor portal's sign-in, no email", p, /^Email me a sign-in link$/, /^Email address$/, /email/i);
  await p.close();
  p = await open("/giving", bare);
  await tabTo(p, h => h.type === "email");
  await names("a donor's own account", p);
  await p.close();
  p = await open("/login", bare);
  await names("sign-in", p);
  await tabTo(p, h => h.type === "email"); await p.keyboard.type(`nobody.${T}@kgift-fixture.org`); await tabTo(p, h => h.type === "password"); await p.keyboard.type("not-the-password");
  await wrong("sign-in, wrong password", p, /^Sign in$/, /^(Email address|Password)$/, /./);
  await p.close();
  p = await open("/forgot-password", bare);
  await names("forgot password", p);
  ok("§2 forgot password has a heading", await p.locator("h1:visible").count() === 1);
  await p.close(); await bare.close();

  // ═══ §4 ═══
  console.log("\n— §4 · a monthly gift, changed by keyboard —");
  const mine = await newCtx();
  await mine.addCookies([{ name: "steward_portal", value: cookie, url: APP }]);
  p = await open(`/portal/${SLUG}`, mine);
  ok("§4 the browser tab says whose page this is", (await p.title()).includes(`Your giving to ${NAME}`), await p.title());
  await names("the donor portal", p);
  for (const [btn, first] of [["Change amount", /^New amount in dollars$/], ["Pause", /^Resume automatically on/], ["Cancel", /^Anything you'd like to share\? \(optional\)$/]]) {
    const at = await tabTo(p, named(new RegExp(`^${btn}$`))), shut = at && at.expanded; await p.keyboard.press("Enter"); await p.waitForTimeout(150);
    const inPanel = await here(p);
    ok(`§4 ${btn}: opens with the cursor in its first box`, shut === "false" && first.test(inPanel.name || ""), { at, inPanel });
    await names(`${btn}, open`, p);
    if (btn === "Change amount") {
      await p.keyboard.type("0"); await wrong("the new amount, nothing", p, /^Save$/, first, /amount/i);
    }
    await p.locator("button", { hasText: new RegExp(`^${btn}$`) }).focus();
    ok(`§4 ${btn}: says it is open`, (await here(p)).expanded === "true", await here(p));
    await p.keyboard.press("Enter"); await p.waitForTimeout(100);
    const back = await here(p);
    ok(`§4 ${btn}: closing leaves the cursor on its button`, back.name === btn && back.expanded === "false", back);
    await p.locator("body").evaluate(() => document.activeElement.blur());
    await p.reload({ waitUntil: "networkidle" });
  }
  const [sub] = await q("SELECT amount, status FROM recurring_subscriptions WHERE id=$1", ["rs_" + T]);
  ok("§4 and none of that changed the gift", Number(sub.amount) === 25 && sub.status === "active" && other.filter(u => /subscriptions/.test(u)).length === 0, { sub, other });
  // What went right is said too, and takes the cursor: the button that was pressed goes away with its panel. Answered here, so nothing reaches Stripe.
  await mine.route(/\/recurring\/[^/]+\/pause$/, r => r.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true}' }));
  await tabTo(p, named(/^Pause$/)); await p.keyboard.press("Enter"); await p.waitForTimeout(150);
  await tabTo(p, named(/^Pause my gift$/)); await p.keyboard.press("Enter"); await p.waitForTimeout(400);
  const good = await p.evaluate(() => ({ role: document.activeElement.getAttribute("role"), words: document.activeElement.innerText }));
  ok("§4 a change that is saved is said, and the cursor is on the words", good.role === "status" && /paused/.test(good.words || ""), good);
  await p.close();

  await browser.close(); srv.close();
  await closeDb(); summary();
})().catch(e => { console.error(e); process.exit(1); });
