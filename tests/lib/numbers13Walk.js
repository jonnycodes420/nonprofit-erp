// tests/lib/numbers13Walk.js · NUMBERS-13's legs of tests/smoke-walk.test.js, kept here so the walk stays inside its size.
// Each runs in the walk's browser against the walk's server; each org is the leg's own.
"use strict";

// NUMBERS-13 item 1 · THE TRANSACTIONS TOTALS ROW IS ITS ROWS, ADDED. The fleet added the rows it could see to
// +$58,540.70 under a totals row of +$58,415.70: each refund row drew "+-$15" while the total took it off. In an org
// of its own: a gift, a $15 refund of it (the real refund route), money logged by hand and an expense. The rows that
// read "+" must add to the totals row's "+" line, and each refund must read "−". Red on main (the refund reads "+").
async function transactionsFootOnScreen(browser, { api, ok, APP }) {
  const bcrypt = require("bcryptjs");
  const { q } = require("../helpers");
  const org = "org_n13_ledgerfoot";
  const tables = (await q(`SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.table_name);
  for (let pass = 0; pass < 5; pass++) {
    for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [org]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [org]).then(() => true).catch(() => false)) break;
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,'Ledger Foot Walk','n13-ledgerfoot',1,'active','team','America/New_York')`, [org]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Tamsin Ledgerly','admin')`, ["u_" + org, org, `${org}@test.local`, bcrypt.hashSync("loadtest1234", 4)]);
  const auth = (await api("POST", "/auth/login", null, { email: `${org}@test.local`, password: "loadtest1234" })).body;
  const tok = auth.token;
  const day = require("../clock").civilDay();
  const d = await api("POST", "/donors", tok, { name: "Orrin Quayleford", email: "orrin.quayleford@walk.invalid" });
  const donorId = d.body.id || (d.body.donor && d.body.donor.id);
  const g = await api("POST", `/donors/${donorId}/gifts`, tok, { type: "one-time", amount: 120, date: day, paymentMethod: "Check" });
  const giftId = (g.body.gift && g.body.gift.id) || g.body.id;
  const rf = await api("POST", `/gifts/${giftId}/refund`, tok, { amount: 15, reason: "Asked for part back" });
  await api("POST", "/finance/transactions", tok, { date: day, description: "Bake sale cash", amount: 40, type: "income" });
  await api("POST", "/finance/transactions", tok, { date: day, description: "Lamp oil", amount: 12.5, type: "expense" });
  ok("ledger foot: the refund went through the refund route", rf.status < 300, rf.body);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
  await ctx.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
    [tok, JSON.stringify(auth.user), JSON.stringify(auth.org)]);
  const page = await ctx.newPage();
  await page.goto(`${APP}/app/finance?subtab=transactions`, { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.waitForFunction(() => [...document.querySelectorAll("table")].some(t => /Totals/.test(t.innerText) && t.querySelectorAll("tbody tr").length >= 4), null, { timeout: 15000 }).catch(() => {});
  const r = await page.evaluate(() => {
    const table = [...document.querySelectorAll("table")].find(t => /Totals/.test(t.innerText));
    if (!table) return null;
    const dollars = x => Math.round(parseFloat(String(x).replace(/[^0-9.]/g, "")) * 100) || 0;
    const rows = [...table.querySelectorAll("tbody tr")].map(tr => ((tr.querySelectorAll("td")[1] || {}).innerText || "").trim().split("\n")[0]);
    const plus = rows.filter(a => a.startsWith("+")).reduce((s, a) => s + dollars(a), 0);
    const footPlus = ((table.querySelector("tfoot td:nth-child(2)") || {}).innerText || "").split("\n").find(l => l.trim().startsWith("+")) || "";
    return { rows, plus, footPlus: dollars(footPlus), refundReads: rows.filter(a => /15$/.test(a)) };
  });
  ok("ledger foot: Transactions shows its rows and a totals row", r && r.rows.length >= 4, r);
  ok("ledger foot: the rows that read \"+\" add to the totals row's \"+\" line, to the cent", r && r.plus === r.footPlus && r.plus === 16000, r);
  ok("ledger foot: the $15 refund reads \"−$15\", not \"+-$15\"", r && r.refundReads.length === 1 && r.refundReads[0].startsWith("−"), r && r.refundReads);
  // FIX-65 item 4 (fleet F5): the search box takes an amount. "$250.00" is exactly $250.00, "250-300" the range with both
  // ends, and words still find words; the totals row adds the rows shown. Red before (the box searched words only).
  for (const [amount, description] of [[250, "Raffle tickets"], [275, "Quiz night"], [300, "Gala table"], [300.01, "Gala table and a penny"], [2500, "Spring appeal"]])
    await api("POST", "/finance/transactions", tok, { date: day, description, amount, type: "income" });
  await page.reload({ waitUntil: "domcontentloaded" });
  const BOX = '[data-testid="txn-search"], input[placeholder^="Search transactions"]';   // the second: the box before FIX-65
  await page.waitForSelector(BOX, { timeout: 15000 }).catch(() => {});
  const searched = async text => {
    await page.fill(BOX, text);
    await page.waitForTimeout(300);
    return page.evaluate(box => ({ rows: [...document.querySelectorAll('[data-testid="txn-amount"]')].map(td => td.innerText.trim().split("\n")[0]),
      sentence: (document.querySelector('[data-testid="txn-totals-sentence"]') || {}).innerText || "", hint: document.querySelector(box).placeholder }), BOX);
  };
  const exact = await searched("$250.00"), range = await searched("250-300"), words = await searched("Lamp oil"), plain = await searched("250");
  const cents = r => r.rows.map(a => (a.startsWith("−") ? "-" : "") + Math.round(parseFloat(a.replace(/[^0-9.]/g, "")) * 100)).sort().join();
  ok("Transactions search: \"$250.00\" and \"250\" find the $250.00 line and nothing else", cents(exact) === "25000" && cents(plain) === "25000", { exact, plain });
  ok("Transactions search: \"250-300\" finds $250, $275 and $300, not $300.01 or $2,500", cents(range) === "25000,27500,30000" && /The 3 lines above/.test(range.sentence), range);
  ok("Transactions search: words still find words, and the placeholder says an amount works", cents(words) === "-1250" && /\$250/.test(exact.hint) && /250-300/.test(exact.hint), { words, hint: exact.hint });
  // FIX-101 item 5: and a date, by the date the row shows. Red before: "Mar 15", "Mar <year>" and "<year>-03-15" found
  // nothing, and "<year>-03" was read as $3 to $2,0xx and listed other months. Last year's lines, so the year box moves.
  const Y = Number(day.slice(0, 4)), L = Y - 1;
  for (const [date, amount] of [[`${L}-03-15`, 61], [`${L}-03-31`, 62], [`${L}-04-01`, 63], [`${L - 1}-12-31`, 64], [`${L}-11-15`, 11]])
    await api("POST", "/finance/transactions", tok, { date, description: "Dated line", amount, type: "income" });
  const dated = async (text, year) => {
    await page.fill(BOX, text);
    await page.waitForFunction(y => { const s = document.querySelector('[data-testid="txn-year"]'); return s && s.value === y; }, String(year), { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(700);
    const r = await searched(text), foot = await page.evaluate(() => (document.querySelector('[data-testid="txn-totals"]') || { dataset: {} }).dataset.in);
    return { lines: cents(r), foot, year: await page.locator('[data-testid="txn-year"]').inputValue() };
  };
  for (const [text, lines, foot, year] of [[`Mar ${L}`, "6100,6200", "12300", L], [`${L}-03`, "6100,6200", "12300", L], ["Mar 15", "6100", "6100", L], ["3/15", "6100", "6100", L], [`${L}-03-15`, "6100", "6100", L],
    [`Mar 20 to Apr 2`, "6200,6300", "12500", L], [`Dec 31 ${L - 1} to Mar 15 ${L}`, "6100,6400", "12500", "all"]]) {
    const got = await dated(text, year);
    ok(`Transactions search: "${text}" lists those days only, the year box shows ${year}, and Totals adds them`, got.lines === lines && got.foot === foot && got.year === String(year), got);
  }
  await ctx.close();
}

// NUMBERS-13 items 3 and 4 · HOME'S TODAY IS TASKS' TODAY; SEE ALL OPENS THE THREAD; DONE CAN BE UNDONE.
// The fleet: Home's Today said "Nothing due today" over Tasks' Today 6 and Overdue 67; "See all 21" swapped the right
// rail into another list that left out the Thread's first person; Done on the five had no Undo anywhere. In an org of
// its own: tasks due today and late, people the five can pick. Red on main: the Today card has no task counts, See all
// opens no full list, and Done shows no Undo toast.
async function homeTodayThreadAndUndo(browser, { api, ok, APP }) {
  const bcrypt = require("bcryptjs");
  const { q } = require("../helpers");
  const org = "org_n13_home";
  const tables = (await q(`SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.table_name);
  for (let pass = 0; pass < 5; pass++) {
    for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [org]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [org]).then(() => true).catch(() => false)) break;
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,'Home Truth Walk','n13-home',1,'active','team','America/New_York')`, [org]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Wren Holloway','admin')`, ["u_" + org, org, `${org}@test.local`, bcrypt.hashSync("loadtest1234", 4)]);
  const auth = (await api("POST", "/auth/login", null, { email: `${org}@test.local`, password: "loadtest1234" })).body;
  const tok = auth.token;
  const { dayOffset } = require("../clock");
  const names = ["Odile Marchbanks", "Tobiah Fennimore", "Saoirse Quillfeather", "Bram Holloway-Pike", "Ines Corrowdale", "Jasper Whitlock", "Maren Ashcombe", "Cyprian Vale"];
  const ids = [];
  for (const [i, name] of names.entries()) {
    const d = await api("POST", "/donors", tok, { name, email: `${name.split(" ")[0].toLowerCase()}@walk.invalid` });
    const id = d.body.id || (d.body.donor && d.body.donor.id); ids.push(id);
    for (const back of [-500, -300]) await api("POST", `/donors/${id}/gifts`, tok, { type: "one-time", amount: 100 + 25 * i, date: dayOffset(back - i), paymentMethod: "Check" });
  }
  // main-fix (4 Dec): the five has to have people on ANY day (the same fix #636 made to W-1201-Home-02). Gifts at
  // -700 and -330 days made the newest gift 330 days old, so the deck read the data as stale (insights.js: dataEnd
  // is the last gift when it is over 30 days old) and the five came back empty from Dec 3. Now two gifts 200 days
  // apart, the last 300 days back (late, within 18 months), and one recent first gift so the data runs to today.
  { const w = await api("POST", "/donors", tok, { name: "Wendeline Ashcombe", email: "wendeline@walk.invalid" });
    await api("POST", `/donors/${w.body.id || (w.body.donor && w.body.donor.id)}/gifts`, tok, { type: "one-time", amount: 60, date: dayOffset(-5), paymentMethod: "Check" }); }
  for (const [k, due] of [[0, 0], [1, 0], [2, -3], [3, -5], [4, -1]]) await api("POST", "/tasks", tok, { title: `Call ${names[k]}`, donorId: ids[k], due: dayOffset(due) });
  const counts = (await api("GET", "/tasks/counts?scope=mine", tok)).body;
  const thread = (await api("GET", "/threads?scope=mine&cap=200", tok)).body;
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
  await ctx.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
    [tok, JSON.stringify(auth.user), JSON.stringify(auth.org)]);
  const page = await ctx.newPage();
  await page.goto(`${APP}/app/dashboard`, { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.waitForSelector('[data-testid="home-today"]', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(800);
  const today = await page.evaluate(() => { const el = document.querySelector('[data-testid="home-today-tasks"]'); const none = document.querySelector('[data-testid="home-today-none"]');
    return { today: el ? Number(el.dataset.today) : null, overdue: el ? Number(el.dataset.overdue) : null, none: !!none, text: (document.querySelector('[data-testid="home-today"]') || {}).innerText || "" }; });
  ok("Home: the Today card's tasks are Tasks' Today and Overdue (GET /tasks/counts), never \"Nothing due today\" over them",
    counts.today === 2 && counts.overdue === 3 && today.today === counts.today && today.overdue === counts.overdue && !today.none, { counts, today });
  // See all: the Thread's full list, from its first row, each band header its total.
  await page.waitForSelector('[data-testid="panel-thread-all"]', { timeout: 15000 }).catch(() => {});
  const seeAll = page.locator('[data-testid="panel-thread-all"]').first();
  if (await seeAll.count()) {
    await seeAll.click();
    await page.waitForSelector('[data-testid="home-thread-all"]', { timeout: 10000 }).catch(() => {});
    const all = await page.evaluate(() => {
      const ul = document.querySelector('[data-testid="home-thread-all"]');
      if (!ul) return null;
      return { first: ((ul.querySelector(".attn-donor-name") || {}).innerText || "").trim(), heads: [...ul.querySelectorAll(".attn-band")].map(b => [b.dataset.band, Number(b.dataset.count)]), rail: !!document.querySelector('.home-rail [data-testid="rail-list"]') };
    });
    const bands = Object.fromEntries((thread.bands || []).map(b => [b.key, b.count]));
    ok("Home: See all opens the Thread's full list, starting with its first person", !!all && all.first === ((thread.list || [])[0] || {}).donorName, { all, first: ((thread.list || [])[0] || {}).donorName });
    ok("Home: each band header in the full list is the band's total, and Overdue is the Thread's overdue count", !!all && all.heads.length > 0 && all.heads.every(([k, n]) => bands[k] === n)
      && (bands.overdue || 0) === thread.stat.overdue, { heads: all && all.heads, bands, stat: thread.stat });
  } else ok("Home: the Thread offers See all", false, "no panel-thread-all");
  // Done on the five, then the toast's Undo: the person is back.
  await page.goto(`${APP}/app/dashboard`, { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.waitForSelector('[data-testid="five-row"], [data-testid="five-done"]', { timeout: 30000 }).catch(() => {});
  const startBtn = page.locator('[data-testid="five-start"]');
  if (await startBtn.count()) { await startBtn.first().click().catch(() => {}); await page.waitForTimeout(800); }
  const openRow = page.locator('[data-testid="five-open-row"]').first();
  if (await openRow.count()) { await openRow.click(); await page.waitForTimeout(300); }
  const doneBtn = page.locator('[data-testid="five-done"]').first();
  if (await doneBtn.count()) {
    const before = ((await api("GET", "/home/five", tok)).body.open || []).map(r => r.donorId);
    await doneBtn.click();
    const toast = await page.waitForSelector('[data-testid="undo-toast-undo"]', { timeout: 8000 }).catch(() => null);
    ok("Home: Done on the five offers the standard Undo", !!toast);
    if (toast) {
      await toast.click();
      await page.waitForTimeout(1500);
      const after = ((await api("GET", "/home/five", tok)).body.open || []).map(r => r.donorId);
      ok("Home: Undo puts the person back in the five", before.length > 0 && before.every(id => after.includes(id)), { before, after });
    }
  } else ok("Home: the five has a person to mark done", false, "no five-done button");
  // FIX-65 item 5 (fleet F6): five Dones in a row, then Undo, brings back the FIFTH. The fourth's Undo stayed on screen
  // while the fifth Done was on its way, and an Undo pressed then took back the fourth. The fifth's answer is held here
  // so "then" is a second long; an Undo on screen in that second is pressed, as a person would. Red before the fix.
  await page.goto(`${APP}/app/dashboard`, { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.waitForSelector('[data-testid="five-done"]', { timeout: 30000 }).catch(() => {});
  const enabled = () => page.waitForFunction(() => { const b = document.querySelector('[data-testid="five-done"]'); return b && !b.disabled; }, null, { timeout: 10000 }).then(() => true).catch(() => false);
  let fifth = null, pressedEarly = false;
  for (let k = 0; k < 5 && await enabled(); k++) {
    if (k === 4) await page.route("**/home/five/*/done", async route => { fifth = route.request().url().split("/home/five/")[1].split("/")[0]; await new Promise(r => setTimeout(r, 1200)); await route.continue(); });
    await page.locator('[data-testid="five-done"]').first().click();
    if (k === 4) {
      await page.waitForTimeout(400);
      const early = page.locator('[data-testid="undo-toast-undo"]');
      if (await early.count()) { pressedEarly = true; await early.first().click().catch(() => {}); }
      await page.waitForTimeout(1600);
    } else await page.waitForSelector('[data-testid="undo-toast-undo"]', { timeout: 8000 }).catch(() => null);
  }
  await page.unroute("**/home/five/*/done").catch(() => {});
  const late = page.locator('[data-testid="undo-toast-undo"]');
  if (!pressedEarly && await late.count()) { await late.first().click(); await page.waitForTimeout(1500); }
  const now = (await api("GET", "/home/five", tok)).body;
  const backOpen = (now.open || []).some(r => r.id === fifth);
  ok("Home: five Dones in a row, then Undo, brings back the fifth (no earlier Undo on screen while it saves)", !!fifth && !pressedEarly && backOpen,
    { fifth, pressedEarly, open: (now.open || []).map(r => r.id), done: (now.done || []).map(r => r.id) });
  await ctx.close();
}

// NUMBERS-13 item 6 · EVERY ADDRESS, TYPED. The nav walk clicks; a person also types or pastes /app/connections, and
// that drew the rail and a blank main area. Every /app/* address the registry knows (tabRegistry APP_ADDRESSES: each
// tab, each routed id, each alias) is loaded directly, signed in as an admin of an org of its own, and must draw.
// It goes red when an address parses to a tab nothing renders (plant: main's appUrls.js, where /app/<word> is always a tab).
async function everyAddressTyped(browser, { api, ok, APP, path, ROOT }) {
  const bcrypt = require("bcryptjs");
  const { q } = require("../helpers");
  const org = "org_n13_addr";
  await q(`DELETE FROM users WHERE org_id=$1`, [org]).catch(() => {});
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,'Address Walk','n13-addr',1,'active','team','America/New_York') ON CONFLICT (id) DO NOTHING`, [org]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Perrin Addleby','admin')`, ["u_" + org, org, `${org}@test.local`, bcrypt.hashSync("loadtest1234", 4)]);
  const auth = (await api("POST", "/auth/login", null, { email: `${org}@test.local`, password: "loadtest1234" })).body;
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
  await ctx.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
    [auth.token, JSON.stringify(auth.user), JSON.stringify(auth.org)]);
  const page = await ctx.newPage();
  const { APP_ADDRESSES } = await import(path.join(ROOT, "client/src/lib/tabRegistry.js"));
  // FIX-61: drawn means the page's own words, not its loading shape, and the judgement is ONE reading. It was two (wait
  // for text, then read again), and between them the page could move on: /app/majorgifts showed its page, then emptied to
  // a frame while Fundraising loaded, so the second reading said "49 parts, no words" about a page that had drawn.
  const judge = () => {
    const m = document.querySelector(".app-content") || document.querySelector("main") || document.body, t = (m.innerText || "").trim();
    const st = { text: t.length, nodes: m.querySelectorAll("*").length, loading: !!m.querySelector('[data-testid="skeleton"]'),
      boundary: /Something went wrong|An error occurred in this part/i.test(t), at: location.pathname + location.search };
    return st.text > 0 && st.nodes > 8 && !st.loading ? st : null;
  };
  const said = new Set();
  page.on("request", r => said.add(r)); for (const e of ["requestfinished", "requestfailed"]) page.on(e, r => said.delete(r));
  for (const addr of [...APP_ADDRESSES, "/app/no-such-place"]) {
    await page.goto(APP + addr, { waitUntil: "domcontentloaded", timeout: 45000 });
    const st = await page.waitForFunction(judge, null, { timeout: 15000 }).then(h => h.jsonValue()).catch(() => null);
    ok(`${addr} typed in the address bar — draws a screen (${st ? st.at : addr})`, st && !st.boundary,
      st || { at: page.url(), waitingOn: [...said].map(r => r.url().replace(/^https?:\/\/[^/]+/, "").slice(0, 90)), html: (await page.locator(".app-content, main").first().innerHTML().catch(() => "")).slice(0, 200) });
  }
  await ctx.close();
  await neverNothing(browser, { api, ok, APP, q, org });
}

// FIX-61 item 1 · A PAGE ON ITS WAY SAYS SO, AND NEVER GOES BACK TO NOTHING. Every frame of Major Gifts and Pipeline is
// read while the code they need is slow. Red on main: the page draws, then an empty frame replaces it (and an officer's
// page is empty until GET /me answers; a pipeline that failed to load reads as an empty pipeline).
async function neverNothing(browser, { api, ok, APP, q, org }) {
  const bcrypt = require("bcryptjs");
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role,can_major_gifts) VALUES ($1,$2,$3,$4,'Corin Addleby','staff',true) ON CONFLICT (id) DO NOTHING`, ["us_" + org, org, `staff-${org}@test.local`, bcrypt.hashSync("loadtest1234", 4)]);
  for (const [who, email] of [["an admin", `${org}@test.local`], ["an officer", `staff-${org}@test.local`]]) {
    const auth = (await api("POST", "/auth/login", null, { email, password: "loadtest1234" })).body;
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
    await ctx.addInitScript(([t, u, o]) => {
      localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o);
      window.__frames = [];
      const look = () => {
        const m = document.querySelector(".app-content");
        if (m) { const now = !(m.innerText || "").trim() ? "nothing" : m.querySelector('[data-testid="skeleton"]') ? "loading" : "page", f = window.__frames;
          if (!f.length || f[f.length - 1].is !== now) f.push({ is: now, at: Math.round(performance.now()) }); }
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    }, [auth.token, JSON.stringify(auth.user), JSON.stringify(auth.org)]);
    const page = await ctx.newPage();
    const late = ms => async r => { await new Promise(go => setTimeout(go, ms)); await r.continue().catch(() => {}); };
    await page.route(/\/assets\/Fundraising-[^/]+\.js/, late(900));
    await page.route(u => u.pathname === "/me", late(700));
    for (const addr of ["/app/majorgifts", "/app/pipeline"]) {
      await page.goto(APP + addr, { waitUntil: "domcontentloaded", timeout: 45000 });
      await page.waitForFunction(() => /fr=/.test(location.search) && (window.__frames.at(-1) || {}).is === "page", null, { timeout: 20000 }).catch(() => {});
      const f = await page.evaluate(() => window.__frames);
      ok(`${addr} as ${who}, its code slow: a loading state, then the page, never an empty frame`, f.length > 0 && f.at(-1).is === "page" && !f.some(x => x.is === "nothing") && f.filter(x => x.is === "page").length === 1, f);
    }
    await page.route(u => u.pathname === "/pipeline", r => r.fulfill({ status: 500, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: '{"error":"Internal server error"}' }));
    await page.goto(`${APP}/app/pipeline`, { waitUntil: "domcontentloaded", timeout: 45000 });
    const failed = await page.locator('[data-testid="load-failed"]').innerText({ timeout: 15000 }).catch(() => null);
    ok(`a pipeline that failed to load says so to ${who}, and is not an empty pipeline`, /didn't load just now/.test(failed || ""), failed);
    await ctx.close();
  }
}

// The walk's one call (after the nav walk, in its signed-in page) and SMOKE_LEG's names for the two browser legs.
async function run(browser, deps) {
  await everyAddressTyped(browser, deps);
  await transactionsFootOnScreen(browser, deps);
  await homeTodayThreadAndUndo(browser, deps);
}
const legs = deps => ({ everyAddressTyped: b => everyAddressTyped(b, deps), numbers13: b => run(b, deps), transactionsFootOnScreen: b => transactionsFootOnScreen(b, deps), homeTodayThreadAndUndo: b => homeTodayThreadAndUndo(b, deps) });

module.exports = { transactionsFootOnScreen, homeTodayThreadAndUndo, everyAddressTyped, run, legs };
