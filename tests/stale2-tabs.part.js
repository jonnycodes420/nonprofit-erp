// tests/stale2-tabs.part.js · FIX-286 items 2 to 4. EACH BROWSER TAB KEEPS TO ITS OWN ORGANIZATION. Run by stale2 §11c.
//
// One browser context is one browser: its tabs share what is kept in it. Tab 1 stays in the first organization while tab 2
// switches to the second. What tab 1 saves, reads and types must stay its own, and tab 2 must never notice.
"use strict";
const bcrypt = require("bcryptjs");

module.exports = async function tabs({ ok, api, q, browser, app, org, only = null }) {
  const two = org + "_two", PW = "loadtest1234", base = process.env.BASE || "http://localhost:5601", hash = bcrypt.hashSync(PW, 4);
  const NAME = (await q(`SELECT name FROM orgs WHERE id=$1`, [org]))[0].name, NAME2 = (await q(`SELECT name FROM orgs WHERE id=$1`, [two]))[0].name;
  const person = async (key, here, there, sees = "everyone") => {
    const id = `u_${org}_tab_${key}`, email = `${key}.${org}@tabs.example.org`.replace(/_/g, "-");
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role,sees) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [id, org, email, hash, "Tab " + key, here, sees]);
    if (there) await q(`INSERT INTO org_memberships (id,user_id,org_id,role,created_by,created_by_name) VALUES ($1,$2,$3,$4,'system:test/stale2','FIX-286 test')`, ["mem_" + id, id, two, there]);
    return { id, email };
  };
  const signIn = async email => (await api("POST", "/auth/login", null, { email, password: PW })).body;
  const keepIn = (page, s) => page.evaluate(x => { localStorage.setItem("npe_token", x.token); localStorage.setItem("npe_user", JSON.stringify(x.user)); localStorage.setItem("npe_org", JSON.stringify(x.org)); }, s);
  const open = async (email, path) => {
    const s = await signIn(email), ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await ctx.addInitScript(([t, u, o]) => { localStorage.setItem("steward_test_hooks", "1"); if (!localStorage.getItem("npe_token")) { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); } }, [s.token, JSON.stringify(s.user), JSON.stringify(s.org)]);
    const toLogin = [], tab = async p => {
      const page = await ctx.newPage();
      page.on("framenavigated", f => { if (f === page.mainFrame() && /\/login/.test(f.url())) toLogin.push(f.url()); });
      await page.goto(app + p, { waitUntil: "networkidle", timeout: 60000 });
      return page;
    };
    return { ctx, tab, toLogin, one: await tab(path), tab2: await tab("/app/tasks") };
  };
  // The switcher's own request and what it keeps, then its reload.
  const switchTo = async (page, to) => {
    const r = await page.evaluate(async ([b, o]) => {
      const h = { "Content-Type": "application/json", Authorization: "Bearer " + localStorage.getItem("npe_token"), "X-Steward-Org": JSON.parse(localStorage.getItem("npe_org")).id, "X-Steward-User": JSON.parse(localStorage.getItem("npe_user")).id };
      const res = await fetch(b + "/auth/switch-org", { method: "POST", headers: h, body: JSON.stringify({ orgId: o }) }), a = await res.json();
      if (res.ok) { localStorage.setItem("npe_token", a.token); localStorage.setItem("npe_user", JSON.stringify(a.user)); localStorage.setItem("npe_org", JSON.stringify(a.org)); }
      return res.status;
    }, [base, to]);
    await page.goto(app + "/app/tasks", { waitUntil: "networkidle", timeout: 60000 });
    return r;
  };
  const says = page => page.locator('[data-testid="org-changed-banner"]').innerText({ timeout: 700 }).then(s => s.replace(/\s+/g, " "), () => null);
  const comes = (page, ms = 10000) => page.locator('[data-testid="org-changed-banner"]').waitFor({ timeout: ms }).then(() => true, () => false);
  const goes = (page, ms = 6000) => page.locator('[data-testid="org-changed-banner"]').waitFor({ state: "detached", timeout: ms }).then(() => true, () => false);
  const stay = async page => { await comes(page); await page.locator('[data-testid="org-changed-stay"]').click({ timeout: 8000 }); await goes(page); };
  const shared = page => page.evaluate(() => { const r = k => JSON.parse(localStorage.getItem(k) || "{}"); return { org: r("npe_org").id, name: r("npe_org").name, role: r("npe_user").role, portfolio: r("npe_user").portfolio }; });
  const send = (page, path, method, body) => page.evaluate(([p, m, b]) => window.__stewardFetch(p, m === "GET" ? {} : { method: m, body: JSON.stringify(b) }).then(() => "saved", e => String(e.message)), [path, method, body]);
  const saveName = async (page, name) => {
    await page.locator('[data-testid="settings-org-name-edit"]').click({ timeout: 15000 });
    await page.locator('[data-testid="settings-org-name-input"]').fill(name);
    await page.locator('[data-testid="settings-org-name-save"]').click();
    await page.waitForTimeout(1200);
    return (await page.locator('[data-testid="settings-org-name"]').innerText().catch(() => "")).replace(/\s+/g, " ");
  };
  const nameOnFile = async () => (await q(`SELECT name FROM orgs WHERE id=$1`, [org]))[0].name;
  const SETTINGS = "/app/settings?section=organization";

  const legs = {
    async name() {
      const p = await person("name", "admin", "admin"), b = await open(p.email, SETTINGS);
      const third = await b.tab("/app/tasks");   // a tab that hasn't chosen: its message must outlast what tab 1 saves
      await switchTo(b.tab2, two); await stay(b.one);
      const thirdBefore = await says(third), said = await saveName(b.one, "Stale Two Heron Renamed");
      const top = await b.one.locator('[data-testid="topbar-org"]').innerText({ timeout: 3000 }).catch(() => "(none)");
      const kept = await shared(b.tab2), said2 = await says(b.tab2), said3 = await says(third);
      ok("§11c a name saved in the tab that stayed is saved and shown there at once", (await nameOnFile()) === "Stale Two Heron Renamed" && /Renamed/.test(top) && !/view-only/.test(said), { said, top });
      ok("§11c …the other tab hears nothing of it: no message, and the browser still holds its organization", said2 === null && kept.org === two && kept.name === NAME2, { said2, kept });
      ok("§11c …and a third tab's true message stays", /You switched to/.test(thirdBefore || "") && said3 === thirdBefore, { thirdBefore, said3 });
      await b.tab2.reload({ waitUntil: "networkidle" });
      ok("§11c …and reloaded, the other tab is still in the organization it switched to", (await b.tab2.locator('[data-testid="topbar-org"]').innerText({ timeout: 5000 }).catch(() => "")).includes(NAME2) && b.toLogin.length === 0, b.toLogin);
      await b.ctx.close(); await q(`UPDATE orgs SET name=$2 WHERE id=$1`, [org, NAME]);
    },
    async mark() {
      const p = await person("mark", "staff", "admin", "assigned"), b = await open(p.email, "/app/tasks");
      await switchTo(b.tab2, two); await stay(b.one);
      const before = await shared(b.tab2);
      await send(b.one, "/tasks", "GET");
      const after = await shared(b.tab2), closed = await send(b.one, "/finance/summary", "GET");
      ok("§11c \"only their own people\" in one organization is never remembered for the other", before.org === two && !before.portfolio && !after.portfolio, { before, after });
      ok("§11c …and the tab that stayed still keeps to it", /isn't part of what you see/.test(closed), closed);
      await b.ctx.close();
    },
    async role() {
      const p = await person("role", "admin", "viewer"), b = await open(p.email, SETTINGS);
      await switchTo(b.tab2, two); await stay(b.one);
      const said = await saveName(b.one, "Stale Two Heron By Role");
      ok("§11c an admin here who is view-only there saves in the tab that stayed", (await nameOnFile()) === "Stale Two Heron By Role" && !/view-only/.test(said), said);
      const there = await send(b.tab2, "/tasks", "POST", { title: "Never saved" });
      ok("§11c …and is view-only in the other", /view-only access/.test(there), there);
      await b.ctx.close(); await q(`UPDATE orgs SET name=$2 WHERE id=$1`, [org, NAME]);
      const v = await person("viewer", "viewer", "admin"), c = await open(v.email, "/app/tasks");
      await switchTo(c.tab2, two); await stay(c.one);
      const sent = []; c.one.on("request", r => { if (r.method() === "POST" && /\/tasks$/.test(r.url())) sent.push(r.url()); });
      const here = await send(c.one, "/tasks", "POST", { title: "Never saved" });
      ok("§11c view-only here and an admin there: the tab that stayed sends no save", /view-only access/.test(here) && sent.length === 0, { here, sent });
      await c.ctx.close();
    },
    async draft() {
      const p = await person("draft", "admin", "admin"), b = await open(p.email, "/donors");
      await switchTo(b.tab2, two); await stay(b.one);
      // The form opens by itself when it has a draft to put back, and the button would close it again.
      const add = async page => { if (!(await page.locator('[data-draft="add-donor"]').waitFor({ timeout: 2500 }).then(() => true, () => false))) await page.locator('[data-testid="donors-add-person"]').first().click({ timeout: 15000 }); await page.locator('[data-draft="add-donor"] input').first().waitFor({ timeout: 8000 }); await page.waitForTimeout(900); };
      const holds = page => page.evaluate(() => [...document.querySelectorAll("input")].some(i => /Zaxby/.test(i.value)));
      await add(b.one);
      await b.one.locator('[data-draft="add-donor"] input[type="text"], [data-draft="add-donor"] input:not([type])').first().pressSequentially("Zaxby Draftwell", { delay: 10 });
      await b.one.waitForTimeout(700);
      const keys = await b.one.evaluate(() => Object.keys(localStorage).filter(k => /^steward:draft:/.test(k)));
      await b.tab2.goto(app + "/donors", { waitUntil: "networkidle" }); await add(b.tab2);
      const there = await holds(b.tab2), back = await b.tab2.locator('[data-testid="draft-restored"]').count();
      ok("§11c a name typed in the tab that stayed is that organization's draft, never the other's", keys.length === 1 && keys[0].startsWith(`steward:draft:${org}:`) && !there && back === 0, { keys, there, back });
      // Back in the first organization, it is there.
      await b.tab2.evaluate(() => { window.onbeforeunload = null; });
      await switchTo(b.tab2, org); await b.tab2.goto(app + "/donors", { waitUntil: "networkidle" }); await add(b.tab2);
      ok("§11c …and is put back when its form opens there again", await holds(b.tab2), keys);
      await b.ctx.close();
    },
    async back() {
      const p = await person("back", "admin", "admin"), b = await open(p.email, SETTINGS);
      await b.one.locator('[data-testid="settings-org-name-edit"]').click({ timeout: 15000 });
      await b.one.locator('[data-testid="settings-org-name-input"]').fill("Stale Two Heron Back");
      await switchTo(b.tab2, two);
      const away = await comes(b.one), said = await says(b.one);
      await switchTo(b.tab2, org);
      const gone = await goes(b.one), typed = await b.one.locator('[data-testid="settings-org-name-input"]').inputValue().catch(() => null);
      await b.one.locator('[data-testid="settings-org-name-save"]').click(); await b.one.waitForTimeout(1200);
      ok("§11c away and back in another tab: the message comes, then goes by itself, and what she had typed is still there", away && /You switched to/.test(said) && gone && typed === "Stale Two Heron Back", { away, said, gone, typed });
      ok("§11c …and it saves, with no reload", (await nameOnFile()) === "Stale Two Heron Back", await nameOnFile());
      await q(`UPDATE orgs SET name=$2 WHERE id=$1`, [org, NAME]);
      await switchTo(b.tab2, two); await stay(b.one); await switchTo(b.tab2, org); await switchTo(b.tab2, two);
      ok("§11c a choice to stay still holds when she goes there, back, and there again", !(await comes(b.one, 1500)) && b.toLogin.length === 0, await says(b.one));
      await b.ctx.close();
    },
    async another() {
      const p = await person("first", "admin", "admin"), other = await person("other", "admin", "admin"), b = await open(p.email, "/app/tasks");
      await switchTo(b.tab2, two); await comes(b.one);
      const own = await says(b.one);
      await keepIn(b.tab2, await signIn(other.email)); await b.one.waitForTimeout(1500);   // somebody else, signing in to tab 1's organization
      ok("§11c the message stays when it is somebody else who signs in to that organization", !!own && (await says(b.one)) === own, { own, now: await says(b.one) });
      await b.ctx.close();
    },
    async moved() {
      // She was moved out of the first organization while its tab stayed open: /me answers with the other one.
      const p = await person("moved", "admin", "admin"), b = await open(p.email, SETTINGS);
      await b.one.route("**/me", async r => { const a = await r.fetch(), j = await a.json(); await r.fulfill({ response: a, json: { ...j, org: { ...j.org, id: two, name: NAME2 } } }); });
      await saveName(b.one, "Stale Two Heron Moved");
      const said = await says(b.one), top = await b.one.locator('[data-testid="topbar-org"]').innerText({ timeout: 3000 }).catch(() => ""), kept = await shared(b.one);
      ok("§11c a tab told it is somewhere else says so, and never quietly becomes the other organization", /for another organization/.test(said || "") && !top.includes(NAME2) && kept.org === org, { said, top, kept });
      await b.ctx.close(); await q(`UPDATE orgs SET name=$2 WHERE id=$1`, [org, NAME]);
    },
    async both() {
      const p = await person("both", "admin", "admin"), b = await open(p.email, "/app/tasks");
      let n = 0, go; const together = new Promise(r => { go = r; }), answers = [];
      await b.ctx.route("**/auth/switch-org", async r => { if (r.request().method() === "POST" && ++n === 2) go(); if (n <= 2) await together; const a = await r.fetch(); if (r.request().method() === "POST") answers.push(a.status()); await r.fulfill({ response: a }); });
      const press = async t => { await t.locator('[data-testid="topbar-org"], [data-testid="topbar-avatar"]').first().waitFor({ timeout: 10000 }); await t.locator('[data-testid="topbar-org"]').click({ timeout: 10000 }); await t.locator(`[data-testid="switch-org-${two}"]`).click({ timeout: 10000 }); };
      await Promise.all([press(b.one), press(b.tab2)]);
      await b.one.waitForTimeout(5000);
      const at = [b.one.url(), b.tab2.url()], works = [await send(b.one, "/tasks", "GET"), await send(b.tab2, "/tasks", "GET")];
      const live = (await q(`SELECT COUNT(*)::int n FROM user_sessions WHERE user_id=$1 AND revoked_at IS NULL`, [p.id]))[0].n;
      ok("§11c two tabs switching at the same moment: both stay signed in, and one sign-in is left", b.toLogin.length === 0 && works.every(w => w === "saved") && at.every(u => /\/dashboard/.test(u)) && live === 1, { toLogin: b.toLogin, works, at, answers, live, said: await says(b.one) });
      await b.ctx.unrouteAll({ behavior: "ignoreErrors" }); await b.ctx.close();
    },
  };
  // Name changes are read back from the one organization, so those run in turn; the rest have nothing in common.
  const run = async names => { for (const k of names) if (!only || only.includes(k)) await legs[k]().catch(async e => { ok(`§11c ${k} ran to its end`, false, String(e.message).slice(0, 300)); await q(`UPDATE orgs SET name=$2 WHERE id=$1`, [org, NAME]); }); };
  await Promise.all([run(["name", "role", "back", "moved"]), run(["mark", "draft", "another", "both"])]);
};
