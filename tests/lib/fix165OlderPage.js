// tests/lib/fix165OlderPage.js · FIX-165 items 3 and 4, run by tests/giveedit1-pages.test.js §21 (the server) and §22 (the
// screens). SAVING OR PUBLISHING A PAGE NEVER REPLACES A NEWER VERSION OF IT WITHOUT ASKING.
//
// It decides which fund a gift goes to, so what a donor opens is read after each refusal, and a gift is followed.
//
// Red on main: every refusal here. A tab opened before the fund was chosen pressed Publish and gifts went to no fund.
// Planted, each watched go red. The server (server/give/pages.js, server/give/pageVersion.js):
//   ask before the lock and not under it, in a settings save or in Publish → three at once, waiting its turn;
//   answer a settings save with both marks → a save's answer moves only its own mark, Publish still asks about the blocks;
//   leave a design as it is stored in settingsMark → a publish that changed nothing;
//   name the last line of the trail whatever it is about → who, by kind.
// The screens (page-layers/usePageVersion.js): don't stop once held → typing more doesn't ask again; send saves side by
//   side → alone on a slow line; don't send a lost save again → a save whose answer was lost, and then Discard.
// From the review, red on the first version: the page read back outside the save line, over what she did since → a headline
//   and a fund changed while Publish finishes; read back with the newer mark while hers wait → somebody else's change.
"use strict";
const bcrypt = require("bcryptjs");
const { Client } = require("pg");
const http = require("http"), qs = require("querystring");
const { STRIPE_MOCK_PORT } = require("../helpers");

module.exports = ({ ok, api, q, pub, tok, ORG }) => {
  const GARDEN = "ff_f165_garden", SLUG = "ge1-harbor-test", SAM = "u_f165_sam", FORM = "/org-form/page";
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  let sam = null;
  const setUp = async () => {
    await q(`UPDATE orgs SET legal_name='Harbor Pages Trust Inc.', ein='84-2719305', receipt_address='14 Wharf Street, Salem, MA 01970' WHERE id=$1`, [ORG]);   // the tax line is true, so Publish is offered
    await q(`INSERT INTO fin_funds (id, org_id, name) VALUES ($1,$2,'Garden beds') ON CONFLICT (id) DO NOTHING`, [GARDEN, ORG]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,'sam.f165@example.org',$3,'Sam Ortiz','admin') ON CONFLICT (id) DO NOTHING`, [SAM, ORG, bcrypt.hashSync("demo1234", 10)]);
    sam = (await api("POST", "/auth/login", null, { email: "sam.f165@example.org", password: "demo1234" })).body.token;
    ok("§21 a second person is signed in", !!sam);
  };
  const page = async (title, body = {}) => {
    const made = await api("POST", "/giving-pages", tok, { title: `FIX-165 ${title}`, story: "Help us", goalAmount: 5000, ...body });
    await q(`UPDATE giving_pages SET status='active' WHERE id=$1`, [made.body.id]);
    return made.body;
  };
  // One open editor: it keeps the marks it was given, and a save's answer moves only its own.
  const tab = async (base, who = tok) => {
    const t = { d: (await api("GET", base, who)).body };
    t.marks = { ...t.d.marks };
    const go = async (method, path, body, kinds) => {
      const r = await api(method, base + path, who, { ...body, from: kinds ? Object.fromEntries(kinds.map(k => [k, t.marks[k]])) : t.marks });
      if (r.status === 200 && r.body.marks) Object.assign(t.marks, r.body.marks);
      return r;
    };
    t.set = settings => go("PUT", "/settings", { settings }, ["settings"]);
    t.blocks = (widgets, formPosition = "top") => go("PUT", "/draft", { widgets, formPosition }, ["blocks"]);
    t.publish = () => go("POST", "/publish", {});
    t.act = (path, body = {}) => go("POST", path, body);
    return t;
  };
  const of = p => `/giving-pages/${p.id}/page`;
  const fundBox = fund => ({ fundId: fund, form: { designation: fund ? { mode: "fixed", fundId: fund, fundIds: [] } : { mode: "none", fundId: null, fundIds: [] } }, formSet: true });
  const text = s => [{ type: "richtext", blocks: [{ type: "p", text: s }] }];
  const row = async id => (await q(`SELECT title, story, fund_id, goal_amount, form_config, design, published, draft, draft_settings, status FROM giving_pages WHERE id=$1`, [id]))[0];
  const versions = async id => (await q(`SELECT COUNT(*)::int AS n FROM giving_page_versions WHERE org_id=$1 AND page_id=$2`, [ORG, id]))[0].n;
  const refused = r => r.status === 409 && r.body.error === "changed_elsewhere";

  const asked = [];
  const stripe = () => new Promise((yes, no) => {
    const srv = http.createServer((req, res) => {
      let b = ""; req.on("data", c => b += c);
      req.on("end", () => {
        res.setHeader("Content-Type", "application/json");
        if (/\/v1\/checkout\/sessions/.test(req.url) && req.method === "POST") asked.push(qs.parse(b)["metadata[fund_id]"] || null);
        res.end(JSON.stringify({ id: "cs_test_f165c_" + asked.length, object: "checkout.session", url: "https://checkout.stripe.test/f165c", charges_enabled: true }));
      });
    });
    srv.on("error", no); srv.listen(STRIPE_MOCK_PORT, () => yes(srv));
  });
  const gift = async p => {
    const at = asked.length;
    const r = await api("POST", `/donate/${SLUG}`, null, { amount: 25, firstName: "Ada", lastName: "Fernwood", email: "ada.f165@example.org", frequency: "once", givingPageId: p.id });
    return asked.length > at ? asked[at] : `refused ${r.status} ${JSON.stringify(r.body)}`;
  };

  const byServer = async () => {
    await setUp();
    const srv = await stripe();
    try {
      // The worst one: a tab with nothing changed in it presses Publish after Sam chose the fund and the goal.
      const a = await page("older tab"), old = await tab(of(a)), hers = await tab(of(a), sam);
      ok("§21 an open page has a mark for its settings and one for its blocks", typeof old.marks.settings === "string" && typeof old.marks.blocks === "string", old.marks);
      const s1 = await hers.set({ ...fundBox(GARDEN), goalAmount: 9000 }), s2 = await hers.publish();
      ok("§21 Sam chooses a fund and a goal and publishes, and nothing asks", s1.status === 200 && s2.status === 200, [s1.body, s2.body]);
      const was = await row(a.id), kept = await versions(a.id), p1 = await old.publish();
      ok("§21 Publish from the older tab is refused", refused(p1), p1);
      ok("§21 …and says who published it, where gifts go and the goal", p1.body.by && p1.body.by.name === "Sam Ortiz" && p1.body.by.me === false && p1.body.by.published === true && !!p1.body.by.at && p1.body.said === "Gifts now go to Garden beds. The goal is $9,000 now.", p1.body);
      ok("§21 …nothing was published or written", same(was, await row(a.id)) && kept === await versions(a.id), await row(a.id));
      ok("§21 …and a gift goes to the fund Sam chose", (await gift(a)) === GARDEN, asked);
      const w1 = await old.set({ title: "FIX-165 typed in the older tab" });
      ok("§21 a word typed in the older tab is refused too, and writes nothing", refused(w1) && same(was, await row(a.id)), w1);
      const opened = await tab(of(a)), o1 = await opened.set({ title: "FIX-165 after opening it" }), o2 = await opened.publish();
      const shown = (await pub(a.slug)).body.givingPage;
      ok("§21 the newer page opened: her headline saves and is published, and gifts still go to that fund", o1.status === 200 && o2.status === 200 && shown.title === "FIX-165 after opening it" && (await gift(a)) === GARDEN, { o1: o1.body, o2: o2.body, title: shown.title });
      const m1 = await (await tab(of(a), sam)).set({ goalAmount: null }), mine = await opened.set({ title: "FIX-165 mine" });
      ok("§21 saved, not published: it says so, and that there is no goal now", m1.status === 200 && refused(mine) && mine.body.by.published === false && mine.body.said === "It has no goal now.", mine.body);

      // The other direction: Sam takes the fund off and publishes. An older tab can't put it back either.
      const u = await page("fund taken off"), before = await tab(of(u));
      await before.set(fundBox(GARDEN)); await before.publish();
      const t2 = await tab(of(u)), off = await tab(of(u), sam);
      await off.set(fundBox(null)); await off.publish();
      const r2 = await t2.set({ title: "FIX-165 x" }), g2 = await gift(u);
      ok("§21 a fund taken off: the older tab is told gifts go to no fund, and that is where they go", refused(r2) && r2.body.said === "Gifts now go to no fund." && g2 === null, { said: r2.body.said, g2 });

      // Changed in Settings, where a page is live at once.
      const c = await page("from Settings"), t3 = await tab(of(c));
      await api("PUT", `/giving-pages/${c.id}`, sam, { fundId: GARDEN });
      const r3 = await t3.publish();
      ok("§21 a fund set in Settings while the editor was open: Publish asks", refused(r3) && r3.body.by.name === "Sam Ortiz" && r3.body.by.published === false && r3.body.said === "Gifts now go to Garden beds.", r3.body);

      // A page's blocks have their own mark.
      const b = await page("blocks"), b1 = await tab(of(b)), b2 = await tab(of(b), sam);
      await b2.blocks(text("Sam's words"));
      const r4 = await b1.blocks(text("Older words")), free = await b1.set({ goalAmount: 6000 }), r5 = await b1.publish();
      ok("§21 blocks saved from an older tab are refused, and Sam's words stay", refused(r4) && r4.body.said === "The blocks changed." && r4.body.by.name === "Sam Ortiz" && JSON.stringify((await row(b.id)).draft).includes("Sam's words"), r4.body);
      ok("§21 …the settings, which nobody else changed, still save, and that answer moves only their own mark", free.status === 200 && same(Object.keys(free.body.marks || {}), ["settings"]), free.body);
      ok("§21 …and Publish still asks about the blocks", refused(r5) && r5.body.changed.join() === "blocks" && !(await row(b.id)).published, r5.body);
      const b3 = await tab(of(b)), b4 = await tab(of(b), sam);
      await b4.blocks(b3.d.draft, "bottom");
      const r6 = await b3.blocks(text("x"));
      ok("§21 the form moved to another place is named", refused(r6) && r6.body.said === "The form's place changed.", r6.body);
      // Who, by kind: Sam changed the settings, then she changed the blocks. A settings save is told about Sam.
      const k = await page("by kind"), k1 = await tab(of(k)), k2 = await tab(of(k), sam);
      await k2.set({ story: "Sam's story" });
      await k1.blocks(text("Hers"));
      await k1.blocks(text("Hers"));   // the same again: it changed nothing, so it isn't who
      const r7 = await k1.set({ story: "Older story" });
      ok("§21 who saved it is asked of saves of that kind", refused(r7) && r7.body.by.name === "Sam Ortiz" && r7.body.said === "The story changed.", r7.body);

      // Two of her own tabs.
      const h = await page("her own"), h1 = await tab(of(h)), h2 = await tab(of(h));
      await h2.set({ title: "FIX-165 hers", imageUrl: "https://example.org/h.jpg" });
      const r8 = await h1.set({ story: "x" });
      ok("§21 a newer version she saved herself says so", refused(r8) && r8.body.by.me === true && r8.body.said === "The headline and photo changed.", r8.body);

      // Never asked.
      const n = await page("alone"), n1 = await tab(of(n)), alone = [];
      for (let i = 0; i < 3; i++) { alone.push((await n1.set({ title: `FIX-165 alone ${i}`, ...(i === 1 ? fundBox(GARDEN) : {}) })).status); alone.push((await n1.blocks(text(`Words ${i}`))).status); }
      alone.push((await n1.publish()).status);
      n1.marks = (await tab(of(n))).marks;
      alone.push((await n1.set({ design: { look: "evening" } })).status, (await n1.act("/starter", { key: "simple" })).status, (await n1.set({ title: "FIX-165 after a starter" })).status, (await n1.blocks(text("After a starter"))).status, (await n1.publish()).status);
      ok("§21 alone, her own saves in a row never ask", alone.every(x => x === 200), alone);
      const lost = await tab(of(n)), again = await tab(of(n));
      await lost.set({ title: "FIX-165 its answer was lost" }); await lost.blocks(text("Sent twice"));
      const l1 = await again.set({ title: "FIX-165 its answer was lost" }), l2 = await again.blocks(text("Sent twice")), l3 = await again.set({ story: "Then the next change" });
      ok("§21 the same save sent twice is one save, and the next one lands", [l1, l2, l3].every(x => x.status === 200), [l1.body, l2.body, l3.body]);
      const e1 = await tab(of(n)), e2 = await tab(of(n), sam);
      await e2.set({ design: { layers: { order: [], hidden: [] } } });
      const e3 = await e2.publish(), e4 = await e1.set({ title: "FIX-165 Sam changed nothing" });
      ok("§21 a publish by Sam that changed nothing doesn't ask", e3.status === 200 && e4.status === 200, [e3.body, e4.body]);
      // The same words as before, from an older tab, change nothing, and don't let the next save over Sam's.
      const i1 = await tab(of(n)), i2 = await tab(of(n), sam);
      await i2.set({ goalAmount: 7000 });
      const j1 = await i1.set({ title: "FIX-165 Sam changed nothing" }), j2 = await i1.set({ title: "FIX-165 over it" });
      ok("§21 a save that changes nothing is taken, and moves no mark it didn't check", j1.status === 200 && j1.body.older === true && !j1.body.marks && refused(j2), [j1.body, j2.body]);

      // Three saves at one instant from one version.
      const bad = [];
      const m = await page("at once");
      for (let i = 0; i < 8; i++) {
        const ts = await Promise.all([1, 2, 3].map(() => tab(of(m))));
        const rs = await Promise.all(ts.map((t, x) => t.set({ title: `FIX-165 at once ${i} ${x}` }))), won = rs.findIndex(r => r.status === 200);
        const bs = await Promise.all(ts.map((t, x) => t.blocks(text(`at once ${i} ${x}`))));
        if (rs.filter(r => r.status === 200).length !== 1 || rs.filter(refused).length !== 2 || (await row(m.id)).draft_settings.title !== `FIX-165 at once ${i} ${won}`) bad.push(["settings", i, rs.map(r => r.status)]);
        if (bs.filter(r => r.status === 200).length !== 1 || bs.filter(refused).length !== 2) bad.push(["blocks", i, bs.map(r => r.status)]);
      }
      ok("§21 three saves at once from one version: one saved, two told (8 rounds, settings and blocks)", !bad.length, bad);

      // Asked under the lock: something else holds the page while each of these waits its turn, and changes the fund meanwhile.
      const w = await page("waiting its turn"), late = [];
      const acts0 = { save: t => t.set({ title: "FIX-165 late" }), Publish: t => t.publish(), Discard: t => t.act("/revert"), "a starting point": t => t.act("/starter", { key: "simple" }) };
      for (const [name, act] of Object.entries(acts0)) {
        await q(`UPDATE giving_pages SET draft_settings=NULL WHERE id=$1`, [w.id]);
        await (await tab(of(w))).set({ title: `FIX-165 waiting ${name}` });
        const t = await tab(of(w)), hand = new Client({ connectionString: process.env.DATABASE_URL });
        await hand.connect();
        try {
          await hand.query("BEGIN"); await hand.query("SELECT 1 FROM giving_pages WHERE id=$1 FOR UPDATE", [w.id]);
          const going = act(t);
          await new Promise(go => setTimeout(go, 350));
          await hand.query("UPDATE giving_pages SET draft_settings = draft_settings || $2::jsonb WHERE id=$1", [w.id, JSON.stringify({ fundId: GARDEN })]);
          await hand.query("COMMIT");
          const r = await going, now = await row(w.id);
          if (!refused(r) || r.body.said !== "Gifts now go to Garden beds." || now.fund_id !== null || (now.draft_settings || {}).fundId !== GARDEN) late.push([name, r.status, r.body]);
        } finally { await hand.end(); }
      }
      ok("§21 a save, Publish, Discard and a starting point each look again once the page is theirs", !late.length, late);

      // Discard, a starting point and Restore act on the whole page, so they ask too.
      const d = await page("whole page"), d0 = await tab(of(d));
      await d0.set({ title: "FIX-165 whole page two" }); await d0.publish();
      const vid = (await api("GET", of(d) + "/history", tok)).body.versions[0].id, d1 = await tab(of(d)), d2 = await tab(of(d), sam);
      await d2.set(fundBox(GARDEN));
      const wasD = await row(d.id), acts = [await d1.act("/revert"), await d1.act("/starter", { key: "simple" }), await d1.act(`/history/${vid}/restore`)];
      ok("§21 Discard, a starting point and Restore from an older tab write nothing", acts.every(refused) && same(wasD, await row(d.id)), acts.map(x => x.body));
      const d3 = await d2.act(`/history/${vid}/restore`), d4 = await d1.set({ title: "x" });
      ok("§21 …Sam's own Restore goes through, and is named as his", d3.status === 200 && refused(d4) === false, [d3.body, d4.body]);

      // Another organization's page, and one deleted while it was open.
      const other = { id: "gp_f165_theirs" };
      await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ('org_f165_other','Fernhill Test Trust','f165-other-test',1,'active','growth') ON CONFLICT (id) DO NOTHING`);
      await q(`INSERT INTO giving_pages (id,org_id,slug,title,status,created_by,created_by_name) VALUES ($1,'org_f165_other','theirs','Theirs','active','system:test','Test') ON CONFLICT (id) DO NOTHING`, [other.id]);
      {
        const x = await Promise.all([api("PUT", `/giving-pages/${other.id}/page/settings`, tok, { settings: { title: "x" }, from: { settings: "a" } }), api("PUT", `/giving-pages/${other.id}/page/draft`, tok, { widgets: [], from: { blocks: "a" } }), api("POST", `/giving-pages/${other.id}/page/publish`, tok, { from: { settings: "a", blocks: "b" } })]);
        ok("§21 another organization's page is not found, with no name and no time", x.every(r => r.status === 404 && !("by" in r.body) && !("said" in r.body)), x.map(r => [r.status, r.body]));
      }
      const gone = await page("deleted"), g1 = await tab(of(gone));
      await api("DELETE", `/giving-pages/${gone.id}`, sam);
      const gr = [await g1.set({ title: "x" }), await g1.blocks(text("x")), await g1.publish()];
      ok("§21 a page deleted while it was open is not found", gr.every(r => r.status === 404 && !("by" in r.body)), gr.map(r => r.body));

      // A volunteer page and a membership page are the same rows.
      for (const kind of ["volunteer", "membership"]) {
        const v = await page(kind);
        await q(`UPDATE giving_pages SET page_kind=$2 WHERE id=$1`, [v.id, kind]);
        const v1 = await tab(of(v)), v2 = await tab(of(v), sam);
        const v3 = await v2.set({ imageUrl: "https://example.org/v.jpg" }), v4 = await v1.set({ design: { theme: { sections: "dark" } } }), v5 = await v1.publish();
        ok(`§21 a ${kind} page asks the same way`, v3.status === 200 && refused(v4) && v4.body.said === "The photo changed." && refused(v5), [v3.body, v4.body, v5.body]);
      }

      // The organization's own donation form.
      const f1 = await tab(FORM), f2 = await tab(FORM, sam), ladder = async () => (await api("GET", FORM, tok)).body;
      const fs = await f2.set({ onetimeAmounts: [40, 80, 160] }), fp = await f2.publish(), fr = await f1.set({ onetimeAmounts: [1, 2, 3] }), fq = await f1.publish(), fv = await f1.act("/revert");
      ok("§21 the donation form: an older tab's amounts, Publish and Discard are refused, and it says who", fs.status === 200 && fp.status === 200 && [fr, fq, fv].every(refused) && fr.body.by.name === "Sam Ortiz" && fr.body.by.published === true && fr.body.said === "The one-time amounts changed." && same((await ladder()).settings.onetimeAmounts, [40, 80, 160]), [fr.body, fq.body, fv.body]);
      const fs3 = await Promise.all([1, 2, 3].map(() => tab(FORM))), fr3 = await Promise.all(fs3.map((t, i) => t.set({ monthlyAmounts: [10 + i, 20, 30] })));
      ok("§21 …three at once: one saved, two told", fr3.filter(r => r.status === 200).length === 1 && fr3.filter(refused).length === 2, fr3.map(r => r.status));
      const f5 = await tab(FORM), f6 = await f5.set({ monthlyAmounts: [15, 30, 60] }), f7 = await f5.set({ onetimeAmounts: [45, 90, 180] }), f8 = await f5.publish();
      ok("§21 …alone, it never asks, and what she set is live", [f6, f7, f8].every(r => r.status === 200) && !("savedAt" in f7.body.draftSettings) && same((await ladder()).settings, { onetimeAmounts: [45, 90, 180], monthlyAmounts: [15, 30, 60] }), await ladder());

      // A tab opened before this shipped sends no marks, and saves as it did.
      const z = await page("no marks"), z1 = await api("PUT", of(z) + "/settings", tok, { settings: { story: "As before" } }), z2 = await api("PUT", of(z) + "/draft", tok, { widgets: text("As before") }), z3 = await api("POST", of(z) + "/publish", tok, {});
      ok("§21 a save with no marks is taken as it was", [z1, z2, z3].every(r => r.status === 200), [z1.body, z2.body, z3.body]);
      // Refusals leave no line in the audit.
      const [au] = await q(`SELECT COUNT(*)::int AS n FROM fin_audit_log WHERE org_id=$1 AND status_code=409`, [ORG]);
      ok("§21 a refused save isn't in the audit as a change", au.n === 0, au);
    } finally { await new Promise(r => srv.close(r)); }
  };

  // The screens. `open(path)` gives a signed-in page of its own.
  const byScreen = async open => {
    if (!sam) await setUp();
    await q(`INSERT INTO fin_funds (id, org_id, name) VALUES ($1,$2,'Garden beds') ON CONFLICT (id) DO NOTHING`, [GARDEN, ORG]);
    const srv = await stripe();
    const seen = (p, s) => p.locator(s).filter({ visible: true }).first();
    const layer = (p, name) => p.locator(`[data-testid="page-layers"] >> text="${name}"`).first().click();
    // p.via = [address, what to do with it]. Asked for before the page opens: added to an open page, one run in ten the
    // browser stopped telling the test about that page's requests, though it sent them all.
    const via = p => p.route(/\/giving-pages\/[^/]+\/page(\/[a-z/0-9_]+)?$/, r => (p.via && p.via[0].test(r.request().url()) ? p.via[1](r) : r.continue().catch(() => {})));
    const editor = async id => { const p = await open(`/portal-editor?page=${id}`, via); await p.locator('[data-testid="page-layers"] >> text="Headline"').first().waitFor({ timeout: 30000 }); p.puts = 0; p.on("request", r => { if (r.method() !== "GET" && /\/page\//.test(r.url())) p.puts++; }); return p; };
    const type = async (p, words) => { await layer(p, "Headline"); await p.locator('[data-testid="layer-headline"]').fill(words); };
    const answer = (p, end) => p.waitForResponse(r => r.request().method() !== "GET" && r.url().endsWith(end));
    const box = async p => { const d = p.locator('[role="dialog"]').filter({ has: p.locator('[data-testid="confirm-yes"]', { hasText: "Open the newer page" }) }); await d.waitFor(); return (await d.innerText()).replace(/\u202f/g, " "); };
    const none = async p => (await p.locator('[role="dialog"]').count()) === 0;
    const strip = "This page has a newer version. Nothing you change here is saved until you open it.";
    const status = p => seen(p, '[data-testid="editor-status"]').innerText();
    const pressPublish = async p => { await seen(p, '[data-testid="editor-publish"]').click(); await p.locator('[data-testid="confirm-yes"]', { hasText: /^Publish/ }).click(); };
    const openNewer = async p => { await p.locator('[data-testid="confirm-yes"]').click(); await p.locator('[data-testid="editor-newer"]').waitFor({ state: "detached" }); };
    const at = String.raw`\d{1,2}:\d\d [AP]M\.`;
    try {
      // Publish from an older tab with nothing changed in it.
      const a = await page("older screen"), p = await editor(a.id), s = await tab(of(a), sam);
      await s.set({ ...fundBox(GARDEN), goalAmount: 9000 }); await s.publish();
      const was = await row(a.id);
      await pressPublish(p);
      const b1 = await box(p);
      ok("§22 Publish from an older tab: the box says who, when, where gifts go and the goal, and that nothing was published",
        b1.includes("Sam Ortiz changed this page while you had it open") && new RegExp(`Sam published it at ${at} Gifts now go to Garden beds\\. The goal is \\$9,000 now\\.\\s+Nothing was published\\. Open the newer page, check it, then publish\\.`).test(b1) && b1.includes("Not now"), b1);
      ok("§22 …in the app's own letters, not plain serif", /Jost/.test(await p.locator('[data-testid="confirm-yes"]').evaluate(e => getComputedStyle(e).fontFamily)));
      await p.locator('[data-testid="confirm-no"]').click();
      const said = await p.locator('[data-testid="editor-newer"]').innerText();
      ok("§22 Not now: a line at the top says so, and the status reads Not saved", said.includes(strip) && said.includes("Open the newer page") && (await status(p)) === "Not saved" && same(was, await row(a.id)), { said, status: await status(p) });
      p.puts = 0; await type(p, "FIX-165 kept on screen"); await p.waitForTimeout(1600);
      ok("§22 …typing more doesn't ask again or send anything, and her words stay", (await none(p)) && p.puts === 0 && (await p.locator('[data-testid="layer-headline"]').inputValue()) === "FIX-165 kept on screen", p.puts);
      await seen(p, '[data-testid="editor-publish"]').click();
      const b2 = await box(p);
      ok("§22 …Publish asks again", b2.includes("Nothing was published."), b2);
      await openNewer(p);
      await layer(p, "Headline");
      ok("§22 the newer page opened: its headline, no line, nothing to undo", (await p.locator('[data-testid="layer-headline"]').inputValue()) === "FIX-165 older screen" && (await seen(p, '[data-testid="editor-undo"]').isDisabled()) && (await status(p)) !== "Not saved", await status(p));
      const w1 = answer(p, "/settings"); await type(p, "FIX-165 after the newer page"); await w1;
      const w2 = answer(p, "/publish"); await pressPublish(p); await w2;
      ok("§22 …her headline is published from there, and a gift goes to the fund Sam chose", (await pub(a.slug)).body.givingPage.title === "FIX-165 after the newer page" && (await gift(a)) === GARDEN, asked);
      await p.context().close();

      // A change refused, then her own newer version, and the page deleted while it was open.
      const c = await page("a change"), pc = await editor(c.id), sc = await tab(of(c), sam), hers = await tab(of(c));
      await sc.set({ story: "Sam's story", ...fundBox(GARDEN) });
      await type(pc, "FIX-165 her last change");
      const b3 = await box(pc);
      ok("§22 a change refused: the box says her last change isn't saved", new RegExp(`Sam saved it at ${at} Gifts now go to Garden beds\\. The story changed\\.\\s+Your last change isn't saved\\. Open the newer page and make it there\\.`).test(b3) && !(await row(c.id)).draft_settings.title.includes("her last"), b3);
      await pc.locator('[data-testid="confirm-no"]').click();
      ok("§22 …Not now keeps her words on the screen", (await pc.locator('[data-testid="layer-headline"]').inputValue()) === "FIX-165 her last change");
      await pc.locator('[data-testid="editor-open-newer"]').click();
      await pc.locator('[data-testid="editor-newer"]').waitFor({ state: "detached" });
      hers.marks = (await tab(of(c))).marks; await hers.set({ goalAmount: null });
      await type(pc, "FIX-165 again");
      const b4 = await box(pc);
      ok("§22 a newer version she saved herself says You", b4.includes("You saved a newer version of this page") && new RegExp(`You saved it at ${at} It has no goal now\\.`).test(b4), b4);
      await openNewer(pc);
      await api("DELETE", `/giving-pages/${c.id}`, sam);
      await type(pc, "FIX-165 to nobody");
      await pc.getByText("This page was deleted while you had it open. Nothing here can be saved.").waitFor();
      ok("§22 a page deleted while it was open says so, with no box", (await none(pc)) && (await status(pc)) === "Not saved", await status(pc));
      await pc.context().close();

      // Alone, on a slow network: a headline, the goal bar and a block one after another, then Publish at once.
      const n = await page("alone on a slow line"), pn = await editor(n.id);
      pn.via = [/\/page\/(settings|draft|publish)$/, async r => { await new Promise(go => setTimeout(go, 500)); await r.continue(); }];
      await type(pn, "FIX-165 one"); await pn.waitForTimeout(1000); await type(pn, "FIX-165 one two");
      await layer(pn, "Goal bar"); await seen(pn, '[data-testid="details-show-goal"]').click(); await pn.waitForTimeout(1000);
      await type(pn, "FIX-165 one two three");
      const w3 = answer(pn, "/publish"); await pressPublish(pn);
      const code = (await w3).status(), g = (await pub(n.slug)).body.givingPage;
      await pn.waitForTimeout(600);
      ok("§22 alone on a slow line, nothing asks and everything she did is live", code === 200 && g.title === "FIX-165 one two three" && g.showGoal === false && (await none(pn)) && (await pn.locator('[data-testid="editor-newer"]').count()) === 0, { code, title: g.title, bar: g.showGoal });
      pn.via = null;
      // Undo, or the old choice picked again, while the save of the new one is on its way: its answer never brings the new one back.
      const u = await page("undone while saving"), pu = await editor(u.id);
      const put = () => pu.waitForRequest(r => r.method() === "PUT" && r.url().endsWith("/page/settings"));
      const fundIs = async (p, fund) => { await layer(p, "Fund"); await seen(p, 'select:has(option:text-is("Garden beds"))').selectOption(fund); };
      await type(pu, "FIX-165 kept"); await fundIs(pu, GARDEN); await pu.waitForTimeout(2000);
      pu.via = [/\/page\/settings$/, async r => { await new Promise(go => setTimeout(go, 1500)); await r.continue(); }];
      const wentW = put(); await type(pu, "FIX-165 kept word"); await wentW;
      await seen(pu, '[data-testid="editor-undo"]').click(); await pu.waitForTimeout(4500);
      const boxU = await pu.locator('[data-testid="layer-headline"]').inputValue(), rowU = (await row(u.id)).draft_settings || {};
      ok("§22 Undo while a save is on its way: the word is gone from the box and from the page", boxU === "FIX-165 kept" && rowU.title === "FIX-165 kept" && rowU.fundId === GARDEN && (await none(pu)), { boxU, title: rowU.title, fund: rowU.fundId });
      const wentF = put(); await fundIs(pu, ""); await wentF; await fundIs(pu, GARDEN); await pu.waitForTimeout(4500);
      const rowF = (await row(u.id)).draft_settings || {}, boxF = await seen(pu, 'select:has(option:text-is("Garden beds"))').inputValue();
      ok("§22 …a fund picked again in that moment is the one on the screen and the one saved", boxF === GARDEN && rowF.fundId === GARDEN && (await none(pu)), { boxF, fund: rowF.fundId });
      // Typed on the page itself, key by key. Pressing Undo takes the cursor out of the words, and that is not a change.
      pu.via = null;
      const onPage = seen(pu, '[data-testid="inline-headline"]'), shown = async () => (await onPage.innerText()).trim();
      const typeOn = async words => { await onPage.click(); await pu.keyboard.press("End"); await pu.keyboard.type(words, { delay: 40 }); };
      const undoes = async how => { await how(seen(pu, '[data-testid="editor-undo"]')); await pu.waitForTimeout(3000); const t = ((await row(u.id)).draft_settings || {}).title; return { shown: await shown(), saved: t, redo: await seen(pu, '[data-testid="editor-redo"]').isEnabled() }; };
      const right = r => r.shown === "FIX-165 kept" && r.saved === "FIX-165 kept" && r.redo;
      await typeOn(" Zebra"); await pu.waitForTimeout(300); const t1 = await undoes(b => b.click());
      await pu.waitForTimeout(1000); await typeOn(" Zebra"); await pu.waitForTimeout(1500); const t2 = await undoes(b => b.click());
      await pu.waitForTimeout(1000); await typeOn(" Zebra"); await pu.waitForTimeout(1500); await undoes(b => b.evaluate(e => e.click()));   // pressed with the cursor left in the words
      await onPage.evaluate(e => e.blur()); await pu.waitForTimeout(2500);
      const t3 = { shown: await shown(), saved: ((await row(u.id)).draft_settings || {}).title, redo: await seen(pu, '[data-testid="editor-redo"]').isEnabled() };
      ok("§22 a word typed on the page itself, undone at once, after a pause, and with the cursor still in it: gone each time, and Redo is there", [t1, t2, t3].every(right), { t1, t2, t3 });
      await pu.context().close();
      // The first choice of its kind on a page, undone after its save is finished: the page is as it was, for donors too.
      const f = await page("first choices undone"), pq = await editor(f.id), before = await row(f.id);
      const undoIt = async () => { await pq.waitForTimeout(1800); await seen(pq, '[data-testid="editor-undo"]').click(); await pq.waitForTimeout(2200); };
      await layer(pq, "Amounts"); const line = seen(pq, '[data-testid^="details-impact-"]');
      await line.fill("Feeds a family"); await pq.waitForTimeout(1500);
      const kept = Object.values(((await row(f.id)).draft_settings || {}).design.impact); await undoIt();
      const boxI = await line.inputValue();
      await fundIs(pq, GARDEN); await undoIt();
      const w8 = answer(pq, "/settings"); await type(pq, "FIX-165 published after Undo"); await w8;
      const w9 = answer(pq, "/publish"); await pressPublish(pq); await w9;
      const rf = await row(f.id), lines = Object.values((rf.design || {}).impact || {});
      ok("§22 a first impact line, undone after it was saved: not in the box, and not on the page donors see", kept.join() === "Feeds a family" && boxI === "" && !lines.length, { kept, boxI, lines });
      ok("§22 a form never set up, changed and undone: donors keep the form they had", rf.title === "FIX-165 published after Undo" && !rf.fund_id && same(rf.form_config, before.form_config), { title: rf.title, was: before.form_config, now: rf.form_config });
      await pq.context().close();
      // The answer to a save is lost on the way back; the save itself landed.
      let cut = 1; pn.via = [/\/page\/settings$/, async r => { if (cut-- > 0) { await r.fetch(); await r.abort(); } else await r.continue(); }];
      await type(pn, "FIX-165 its answer was lost"); await pn.waitForFunction(() => /Save failed/.test(document.body.innerText));
      const w4 = answer(pn, "/settings"); await type(pn, "FIX-165 its answer was lost, then more"); await w4; await pn.waitForTimeout(800);
      ok("§22 a save whose answer was lost isn't taken for somebody else's", (await none(pn)) && (await row(n.id)).draft_settings.title === "FIX-165 its answer was lost, then more", (await row(n.id)).draft_settings.title);
      await pn.context().close();

      // What she does while Publish finishes stays hers: the page read back after it doesn't go over it, or bring an old mark.
      const readBack = /\/giving-pages\/[^/]+\/page$/, wait = ms => new Promise(go => setTimeout(go, ms));
      const pickFund = async (p, fund) => { await layer(p, "Fund"); await seen(p, 'select:has(option:text-is("Garden beds"))').selectOption(fund); };
      const t = await page("typing through Publish"), pt = await editor(t.id);
      await type(pt, "FIX-165 published"); await pt.waitForTimeout(1500);
      pt.via = [readBack, async r => { const was = await r.fetch(); await wait(1800); await r.fulfill({ response: was }); }];   // read at once, answered late
      const w6 = answer(pt, "/publish"); await pressPublish(pt); await w6; await pt.waitForTimeout(200);
      await type(pt, "FIX-165 typed while it finished"); await pickFund(pt, GARDEN); await pt.waitForTimeout(3600);
      await layer(pt, "Headline");
      const kept6 = await pt.locator('[data-testid="layer-headline"]').inputValue(), saved6 = (await row(t.id)).draft_settings || {};
      ok("§22 a headline and a fund changed while Publish finishes stay on her screen and are saved", kept6 === "FIX-165 typed while it finished" && saved6.title === kept6 && saved6.fundId === GARDEN && (await none(pt)), { kept6, title: saved6.title, fund: saved6.fundId });
      pt.via = null;
      await type(pt, "FIX-165 the next word"); await pt.waitForTimeout(1600);
      ok("§22 …her next word saves, and she isn't asked", ((await row(t.id)).draft_settings || {}).title === "FIX-165 the next word" && (await none(pt)), (await row(t.id)).draft_settings);
      // Sam changes the fund in that same moment: her words aren't saved over it without asking.
      pt.via = [readBack, async r => { await wait(1500); await r.continue(); }];
      const w7 = answer(pt, "/publish"); await pressPublish(pt); await w7;
      const st7 = await tab(of(t), sam); await st7.set(fundBox(null));
      await type(pt, "FIX-165 over Sam's");
      const b7 = await box(pt), saved7 = (await row(t.id)).draft_settings || {};
      ok("§22 …somebody else's change in that moment is asked about, and stays", b7.includes("Gifts now go to no fund.") && !saved7.fundId && saved7.title !== "FIX-165 over Sam's", { b7, title: saved7.title, fund: saved7.fundId });
      await pt.context().close();

      // A save whose answer was lost, then an act on the whole page: Discard, Restore, a starting point.
      const acts = { Discard: "/revert", Restore: "/restore", "a starting point": "/starter" }, wrong = [];
      for (const [name, end] of Object.entries(acts)) {
        const y = await page(`lost then ${name}`), y1 = await tab(of(y));
        await y1.set({ story: "Second", design: { look: "classic" } }); await y1.publish();   // Classic: Add offers the starting points
        const py = await editor(y.id), more = async what => { await seen(py, '[data-testid="editor-more"]').click(); await py.locator(`[data-testid="editor-more-menu"] >> text=${what}`).first().click(); };
        let once = 1; py.via = [/\/page\/settings$/, async r => { if (once-- > 0) { await r.fetch(); await r.abort(); } else await r.continue(); }];
        await type(py, "FIX-165 its answer was lost"); await py.waitForFunction(() => /Save failed/.test(document.body.innerText));
        const got = answer(py, end).then(r => r.status(), e => e.message);
        if (name === "Restore") { await more("History"); await seen(py, 'button:has-text("Restore")').click(); await py.locator('[data-testid="confirm-yes"]', { hasText: "Restore" }).click(); }
        else if (name === "Discard") { await more("Revert to published"); await py.locator('[data-testid="confirm-yes"]', { hasText: "Discard draft" }).click(); }
        else { await seen(py, '[data-testid="page-left-tabs"] >> text="Add"').click(); await seen(py, '[data-testid="editor-starters"] button').click(); }
        const code = await got; await py.waitForTimeout(700);
        const now = (await row(y.id)).draft_settings || {};
        if (code !== 200 || !(await none(py)) || (await status(py)) === "Not saved" || (name !== "a starting point" && now.title)) wrong.push([name, code, await status(py), now.title]);
        await py.context().close();
      }
      ok("§22 a save whose answer was lost, then Discard, Restore or a starting point: done, and not taken for somebody else's", !wrong.length, wrong);

      // The organization's own donation form.
      const pf = await open("/portal-editor?form=org"), amounts = seen(pf, '[data-testid="details-rail"] input');
      await amounts.waitFor({ timeout: 30000 });
      const sf = await tab(FORM, sam); await sf.set({ onetimeAmounts: [35, 70, 140] });
      const first = seen(pf, '[data-testid="orgform-onetime"] input');
      await first.fill("33"); await first.blur();
      const b5 = await box(pf);
      ok("§22 the donation form asks the same way", /Sam saved it at .* The one-time amounts changed\./.test(b5), b5);
      await pf.context().close();

      // Settings' list after a save: the row keeps its fund's name and goal line, and they are the new ones.
      const l = await page("a row in the list"), st = await open("/app/settings?section=giving");
      const card = st.locator('div:has(> div [data-testid="edit-in-editor"])').filter({ hasText: "FIX-165 a row in the list" }).last();
      await card.waitFor({ timeout: 30000 }); await card.getByRole("button", { name: "Edit", exact: true }).click();
      await st.locator('select:has(option:text-is("Where it\'s needed most"))').selectOption(GARDEN);
      await st.locator('input[placeholder="e.g. 25000"]').fill("7000");
      const w5 = answer(st, `/giving-pages/${l.id}`); await st.getByRole("button", { name: "Save changes" }).click(); await w5;
      await st.locator('input[placeholder="e.g. 25000"]').waitFor({ state: "detached" });
      const after = await card.innerText();
      await st.reload(); await card.waitFor({ timeout: 30000 });
      ok("§22 after a save in Settings the row shows its new fund and goal, as it does after a reload", /Garden beds/.test(after) && /\$7,000/.test(after) && after === await card.innerText(), { after, reloaded: await card.innerText() });
      await st.context().close();
    } finally { await new Promise(r => srv.close(r)); }
  };
  const cleanUp = async () => {
    await q(`DELETE FROM giving_pages WHERE org_id='org_f165_other'`).catch(() => {});
    await q(`DELETE FROM orgs WHERE id='org_f165_other'`).catch(() => {});
    await q(`DELETE FROM gift_starts WHERE org_id=$1 AND email='ada.f165@example.org'`, [ORG]).catch(() => {});
    await q(`DELETE FROM giving_pages WHERE org_id=$1 AND title LIKE 'FIX-165%'`, [ORG]).catch(() => {});
    await q(`DELETE FROM giving_page_versions WHERE org_id=$1 AND page_id='org_form'`, [ORG]).catch(() => {});
    await q(`UPDATE portal_settings SET onetime_amounts=NULL, monthly_amounts=NULL, form_draft=NULL, form_published_at=NULL WHERE org_id=$1`, [ORG]).catch(() => {});
    await q(`DELETE FROM fin_funds WHERE id=$1 AND org_id=$2`, [GARDEN, ORG]).catch(() => {});
  };
  return { byServer, byScreen, cleanUp };
};
