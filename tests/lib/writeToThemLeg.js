// tests/lib/writeToThemLeg.js · FIX-184 item 2. "WRITE TO THEM" OPENS THE DRAFT SHE WAS READING.
//
// Home's This week's five shows a draft. "Write to them" copied it without a word, then opened the person's page,
// which asked the AI for a different email and showed that. Now the window holds the words she pressed on, no email
// is asked of the AI, and "Copied" is said only of the words that are on the clipboard.
//
// RED ON MAIN (5612963): the window is "Suggested", an email is asked for at once, Home's draft is nowhere in it.
// Planted and seen red: asking the AI for an email on open; "Copied" kept when a different draft arrives.
//
// The AI is stood in for by the browser (no key on this stack), and so is the clipboard, so the leg can refuse it.
"use strict";
const bcrypt = require("bcryptjs");

const SAY = "Rosa, thank you for your gift in March. It did real good, and we'd love to have you with us again this year.";
const OTHER = "It has been a pleasure to know you these last few years.";
const ORG = "org_f184_write", USER = "u_f184_write", ROSA = "d_f184_rosa";
const DOWN = "Suggestions aren't available right now.";
const LIMIT = "Your organization has used today's AI limit.";

function legs({ api, ok, APP, BASE, q }) {
  async function writeToThem(browser) {
    const tables = (await q(`SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.table_name);
    for (let pass = 0; pass < 6; pass++) {
      for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [ORG]).catch(() => {});
      if (await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).then(() => true).catch(() => false)) break;
    }
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,'Harbor Youth Arts','f184-write',1,'active','team','America/New_York')`, [ORG]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,'write@f184.test',$3,'Allie Walk','admin')`, [USER, ORG, bcrypt.hashSync("loadtest1234", 4)]);
    await q(`INSERT INTO donors (id,org_id,name,email,created_by,created_by_name) VALUES ($1,$2,'Rosa Whitcomb','rosa@f184.test','system:test','test')`, [ROSA, ORG]);
    const login = (await api("POST", "/auth/login", null, { email: "write@f184.test", password: "loadtest1234" })).body;
    let week = {};
    for (let i = 0; i < 20 && !week.weekOf; i++) { week = (await api("GET", "/home/five", login.token)).body || {}; if (!week.weekOf) await new Promise(r => setTimeout(r, 500)); }
    await q(`DELETE FROM home_week_five WHERE org_id=$1`, [ORG]);
    await q(`INSERT INTO home_week_five (id,org_id,user_id,week_of,donor_id,rank,move,state,created_by,created_by_name) VALUES ('wf_f184',$1,$2,$3,$4,1,$5::jsonb,'open','system:test','test')`,
      [ORG, USER, week.weekOf, ROSA, JSON.stringify({ kind: "review", itemKey: "g:1", ids: [ROSA], name: "Rosa Whitcomb", pill: "Keep", stakeCents: 25000, figure: "year", what: "Gave $250 on Mar 4, 2026, and nothing since.", say: SAY })]);

    // One visit: Home, Write to them, and the window that opens. `ai` on|off|down, `copies` false when the browser refuses.
    const visit = async ({ width = 1440, ai = "on", copies = true }, then) => {
      const ctx = await browser.newContext({ viewport: { width, height: width > 500 ? 1000 : 844 }, serviceWorkers: "block", ...(width < 500 ? { isMobile: true, hasTouch: true } : {}) });
      await ctx.addInitScript(([t, u, o, copies]) => {
        localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o);
        window.__clip = null; if (!copies) document.execCommand = () => false;   // lib/copyFallback.js tries it next
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async s => { if (!copies) throw new Error("not allowed"); window.__clip = s; } } });
      }, [login.token, JSON.stringify(login.user), JSON.stringify(login.org), copies]);
      const page = await ctx.newPage(), emails = [], state = { ai, hold: null };
      // The org's own answer, alone or in Home's one read, with AI on or off.
      await page.route(u => u.href.startsWith(BASE) && (u.pathname === "/org" || (u.pathname === "/home/bundle" && u.searchParams.getAll("p").includes("/org"))), async r => {
        const res = await r.fetch(), said = await res.text();
        await r.fulfill({ response: res, body: said.replace(/(\\*"capabilities\\*":\{[^}]*?\\*"ai\\*":)(?:true|false)/g, `$1${ai !== "off"}`) });
      });
      await page.route(/\/ai\/stream/, async r => {
        const asked = JSON.parse(r.request().postData() || "{}").userMessage || "", email = /^Write a personalized email/.test(asked);
        if (email) { emails.push(asked); if (state.hold) await state.hold; }
        if (state.ai !== "on") return r.fulfill({ status: state.ai === "limit" ? 429 : 503, contentType: "application/json", headers: { "Access-Control-Allow-Origin": APP, "Access-Control-Allow-Credentials": "true" },
          body: state.ai === "limit" ? JSON.stringify({ code: "ai_off", reason: "ai_budget", message: LIMIT }) : "{}" });
        await r.fulfill({ status: 200, contentType: "text/event-stream", headers: { "Access-Control-Allow-Origin": APP, "Access-Control-Allow-Credentials": "true" },
          body: `data: ${JSON.stringify({ text: email ? OTHER : "Call to say thank you." })}\n\ndata: [DONE]\n\n` });
      });
      await page.goto(APP + "/dashboard", { waitUntil: "domcontentloaded", timeout: 45000 });
      const read = (await page.locator('[data-testid="five-draft"]').innerText({ timeout: 30000 }).catch(() => "")).replace(/^“|”$/g, "");
      await page.locator('[data-testid="five-draft-write"]').click({ timeout: 10000 }).catch(() => {});
      const win = page.getByRole("dialog", { name: "Write to Rosa Whitcomb" });
      const opened = await win.waitFor({ timeout: 15000 }).then(() => true).catch(() => false);
      await page.waitForTimeout(opened ? 600 : 0);   // long enough for a request made on open to be seen
      const text = async () => (await win.innerText({ timeout: 3000 }).catch(() => "")).replace(/\s+/g, " ").trim();
      await then({ page, win, text, read, opened, emails, state, clip: () => page.evaluate(() => window.__clip) });
      await ctx.close();
    };
    const button = (win, name) => win.getByRole("button", { name, exact: true });

    await visit({}, async ({ page, win, text, read, opened, emails, state, clip }) => {
      const t = await text();
      ok("§fix184 Write to them opens a window titled with the person's name", opened, page.url());
      ok("§fix184 …holding exactly the words she was reading on Home, and no other suggestion", read === SAY && t.includes(SAY) && !/Call to say/.test(t), { read, t });
      ok("§fix184 …saying where they came from and that nothing was sent", /The draft you read on Home\. Nothing was sent: paste it into your own email\./.test(t), t);
      ok("§fix184 …with no email asked of the AI", emails.length === 0, emails.map(e => e.slice(0, 60)));
      ok("§fix184 …at the person's own address, with nothing about a draft in it", new URL(page.url()).pathname === `/donors/${ROSA}` && !new URL(page.url()).search, page.url());
      ok("§fix184 Copied is said, and those words are what was copied", await button(win, "Copied ✓").count() === 1 && await clip() === SAY, { t, clip: await clip() });
      let go; state.hold = new Promise(r => { go = r; });
      await button(win, "Write a different one").click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(300);
      ok("§fix184 while a different one is written, her draft stays", (await text()).includes(SAY), await text());
      go(); state.hold = null;
      await win.getByText(OTHER).waitFor({ timeout: 10000 }).catch(() => {});
      const t2 = await text();
      ok("§fix184 a different one takes its place", t2.includes(OTHER) && !t2.includes(SAY) && emails.length === 1, { t2, n: emails.length });
      ok("§fix184 …and is not called Copied: the clipboard still holds the first", await button(win, "Copy the draft").count() === 1 && !/Copied/.test(t2) && await clip() === SAY, t2);
      await button(win, "Copy the draft").click({ timeout: 3000 }).catch(() => {});
      ok("§fix184 …until she copies it", await button(win, "Copied ✓").waitFor({ timeout: 3000 }).then(() => true).catch(() => false) && await clip() === OTHER, await clip());
      state.ai = "down";
      await button(win, "Write a different one").click({ timeout: 3000 }).catch(() => {});
      await win.getByText(DOWN).waitFor({ timeout: 10000 }).catch(() => {});
      const t3 = await text();
      ok("§fix184 when one can't be written, the draft stays and it says so, once", t3.includes(OTHER) && t3.split(DOWN).length === 2, t3);
      // FIX-319: when the answer is `ai_off` with a sentence, that sentence is the one shown.
      state.ai = "limit";
      await button(win, "Write a different one").click({ timeout: 3000 }).catch(() => {});
      await win.getByText(LIMIT).waitFor({ timeout: 10000 }).catch(() => {});
      ok("§fix319 when AI is at its limit, it says why, not that suggestions aren't available", (await text()).includes(LIMIT) && !(await text()).includes(DOWN), await text());
      await page.keyboard.press("Escape");
      await win.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.locator('[data-testid="dp-more"], [data-testid="profile-more"]').first().waitFor({ timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(600);
      ok("§fix184 reloading opens the person, no window, and asks for no email", await page.getByRole("dialog").count() === 0 && emails.length === 3, { n: emails.length });
    });
    await Promise.all([
      visit({ width: 390, copies: false }, async ({ win, text, emails, clip }) => {
        const t = await text();
        ok("§fix184 on a phone whose browser won't copy: the draft, and Copy the draft, never Copied", t.includes(SAY) && await button(win, "Copy the draft").count() === 1 && !/Copied/.test(t) && await clip() === null && emails.length === 0, t);
      }),
      visit({ ai: "off" }, async ({ win, text, emails }) => {
        const t = await text();
        ok("§fix184 with AI off: the same draft, no Write a different one, no apology", t.includes(SAY) && await button(win, "Write a different one").count() === 0 && !t.includes(DOWN) && emails.length === 0, t);
      }),
    ]);
  }
  return { writeToThem };
}

module.exports = { legs };
