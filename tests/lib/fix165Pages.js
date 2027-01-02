// tests/lib/fix165Pages.js · FIX-165 item 5, run by tests/giveedit1-pages.test.js §19 and §20.
//
// CHANGING A GIVING PAGE IN SETTINGS NEVER UNDOES, OR GETS UNDONE BY, A CHANGE MADE IN THE PAGE EDITOR. It decides which
// fund a gift goes to, so the checks read the page a donor opens, and follow a gift to the fund handed to Stripe.
//
// Red on main: a fund chosen in the editor, then another in Settings: the page named the second and gifts went to the first. A headline waiting in the editor carried the old fund and goal, and publishing it put them back.
// Planted, each watched go red: return at the top of carryLiveChange (server/give/pageDraft.js) → §19 fund, photo, campaign;
// return at the top of carryFormChange → §19 form; return null from fixedFollows → §19 the gift follows;
// take FOR UPDATE off lockedPage → §19 same moment; send `body` whole in
// GivingPagesManager.jsx save → §20 the older list; send every setting in useSettingsSave.js → §20 the open editor. What a page saved from an older version is told: fix165OlderPage.js.
"use strict";
const http = require("http"), qs = require("querystring");
const { STRIPE_MOCK_PORT } = require("../helpers");

module.exports = ({ ok, api, q, pub, tok, ORG }) => {
  const FUND = "ff_ge1sch", OTHER = "ff_f165_other", SLUG = "ge1-harbor-test";
  let n = 0;
  const page = async title => {
    const made = await api("POST", "/giving-pages", tok, { title, story: "Help us", goalAmount: 5000 });
    await q(`UPDATE giving_pages SET status='active' WHERE id=$1`, [made.body.id]);
    n++;
    return made.body;
  };
  const wait = (id, settings) => api("PUT", `/giving-pages/${id}/page/settings`, tok, { settings });
  const set = (id, body) => api("PUT", `/giving-pages/${id}`, tok, body);
  const publish = id => api("POST", `/giving-pages/${id}/page/publish`, tok, {});
  const live = async p => {
    const g = (await pub(p.slug)).body.givingPage || {};
    const [r] = await q(`SELECT title, fund_id, goal_amount, campaign_id, story, image_url, image_meta, form_config, draft_settings FROM giving_pages WHERE id=$1`, [p.id]);
    return { shown: g.title, title: r.title, fund: r.fund_id, goal: Number(r.goal_amount), campaign: r.campaign_id, story: r.story, image: r.image_url, alt: (r.image_meta || {}).alt, form: r.form_config || {}, waiting: r.draft_settings };
  };

  // Where a gift goes: the fund checkout hands to Stripe (a stand-in here), which is not always the one the page names.
  const asked = [];
  const stripe = () => new Promise((yes, no) => {
    const srv = http.createServer((req, res) => {
      let b = ""; req.on("data", c => b += c);
      req.on("end", () => {
        res.setHeader("Content-Type", "application/json");
        if (/\/v1\/checkout\/sessions/.test(req.url) && req.method === "POST") asked.push(qs.parse(b)["metadata[fund_id]"] || null);
        res.end(JSON.stringify({ id: "cs_test_f165_" + asked.length, object: "checkout.session", url: "https://checkout.stripe.test/f165", charges_enabled: true }));
      });
    });
    srv.on("error", no); srv.listen(STRIPE_MOCK_PORT, () => yes(srv));
  });
  const gift = async p => {
    const at = asked.length;
    const r = await api("POST", `/donate/${SLUG}`, null, { amount: 25, firstName: "Ada", lastName: "Fernwood", email: "ada.f165@example.org", frequency: "once", givingPageId: p.id });
    return asked.length > at ? asked[at] : `refused ${r.status} ${JSON.stringify(r.body)}`;
  };
  // What the page editor's Fund box saves.
  const box = fund => ({ fundId: fund, form: { designation: fund ? { mode: "fixed", fundId: fund, fundIds: [] } : { mode: "none", fundId: null, fundIds: [] } }, formSet: true });

  // The page names a fund and its form can name one too. Whatever Settings last said is where the gift goes.
  const byGift = async () => {
    await q(`INSERT INTO fin_funds (id, org_id, name) VALUES ($1,$2,'FIX-165 choir') ON CONFLICT (id) DO NOTHING`, [OTHER, ORG]);
    const srv = await stripe();
    try {
      const says = async (name, p, want) => { const l = await live(p), to = await gift(p); ok(`§19 the gift follows: ${name}`, l.fund === want && to === want, { names: l.fund, to, form: l.form.designation }); };
      const a = await page("FIX-165 gift one");
      await wait(a.id, box(OTHER)); await publish(a.id);
      await says("a fund chosen in the editor and published", a, OTHER);
      await set(a.id, { fundId: FUND });
      await says("another chosen in Settings, nothing waiting", a, FUND);
      await set(a.id, { fundId: "" });
      await says("the fund cleared in Settings", a, null);
      const h = await page("FIX-165 gift headline");
      await wait(h.id, box(OTHER)); await publish(h.id);
      await wait(h.id, { title: "FIX-165 gift headline two", form: { showTribute: true } });
      await set(h.id, { fundId: FUND });
      await publish(h.id);
      await says("another chosen in Settings while a headline waited, published", h, FUND);
      const b = await page("FIX-165 gift two");
      await wait(b.id, box(OTHER));
      await set(b.id, { fundId: FUND });
      await says("a fund still waiting in the editor changes nothing yet", b, FUND);
      await publish(b.id);
      await says("a fund waiting in the editor, then another in Settings, published", b, FUND);
      const c = await page("FIX-165 gift three");
      await wait(c.id, { form: { designation: { mode: "choice", fundId: null, fundIds: [FUND, OTHER] } }, formSet: true }); await publish(c.id);
      await wait(c.id, { title: "FIX-165 gift choice" });
      await set(c.id, { fundId: FUND });
      const before = (await live(c)).form.designation; await publish(c.id);
      const after = (await live(c)).form.designation;
      ok("§19 a form that lets the donor choose still does", before.mode === "choice" && after.mode === "choice" && after.fundIds.length === 2, { before, after });
    } finally { await new Promise(r => srv.close(r)); }
  };

  const byServer = async () => {
    await byGift();
    // One person: a headline waits, then the fund, goal, campaign and story are set in Settings, then the headline is published.
    const a = await page("FIX-165 waiting headline");
    await wait(a.id, { title: "Waiting headline" });
    const s = await set(a.id, { fundId: FUND, goalAmount: "9000", campaignId: "camp_ge1", story: "From Settings" });
    const w = await live(a);
    ok("§19 the fund set in Settings is live, and the headline still waits", s.status === 200 && w.fund === FUND && w.title === "FIX-165 waiting headline" && w.waiting && w.waiting.title === "Waiting headline", w);
    const p1 = await publish(a.id), l1 = await live(a);
    ok("§19 publishing the headline keeps the fund, goal, campaign and story set in Settings", p1.status === 200 && l1.shown === "Waiting headline" && l1.fund === FUND && l1.goal === 9000 && l1.campaign === "camp_ge1" && l1.story === "From Settings", l1);

    // Only what Settings changed is carried: everything else she has waiting stays as she left it.
    const b = await page("FIX-165 what waits stays");
    await wait(b.id, { title: "Hers", goalAmount: 7000, fundId: FUND });
    await set(b.id, { story: "Only the story" });
    await publish(b.id);
    const l2 = await live(b);
    ok("§19 a change to the story leaves the waiting headline, goal and fund alone", l2.shown === "Hers" && l2.goal === 7000 && l2.fund === FUND && l2.story === "Only the story", l2);
    await wait(b.id, { title: "Hers again" });
    await set(b.id, { fundId: "", goalAmount: "" });
    await publish(b.id);
    const l3 = await live(b);
    ok("§19 a fund and goal cleared in Settings stay cleared", l3.shown === "Hers again" && l3.fund === null && l3.goal === 0, l3);

    // A photo from Settings goes live with its own words, not the ones waiting for another photo.
    const c = await page("FIX-165 photo");
    await wait(c.id, { imageUrl: "https://example.org/draft.jpg", imageMeta: { alt: "The draft's photo", fx: 0.1, fy: 0.1 } });
    await set(c.id, { imageUrl: "https://example.org/settings.jpg" });
    const before = await live(c);
    await publish(c.id);
    const l4 = await live(c);
    ok("§19 a photo set in Settings is the one published, and never with another photo's words", l4.image === "https://example.org/settings.jpg" && l4.alt === before.alt && l4.alt !== "The draft's photo", l4);

    // The form's choices, one at a time.
    const d = await page("FIX-165 form");
    await wait(d.id, { title: "Waiting with a form", form: { showTribute: true } });
    const f1 = await api("PUT", `/giving-pages/${d.id}/form`, tok, { change: { exitNudge: true } });
    await publish(d.id);
    const l5 = await live(d);
    ok("§19 a form choice made in Settings is live after Publish, beside the one that waited", f1.status === 200 && l5.form.exitNudge === true && l5.form.showTribute === true && l5.shown === "Waiting with a form", l5.form);
    const f2 = await api("PUT", `/giving-pages/${d.id}/form`, tok, { change: { showEmployerMatch: true } });
    ok("§19 changing one choice keeps the rest as saved, and answers with them", f2.status === 200 && f2.body.config.exitNudge && f2.body.config.showTribute && f2.body.config.showEmployerMatch, f2.body.config);
    const f3 = await api("PUT", `/giving-pages/${d.id}/form`, tok, { change: { designation: { mode: "fixed", fundId: "ff_not_ours" } } });
    ok("§19 a fund that isn't this organization's is still refused", f3.status === 400 && !JSON.stringify((await live(d)).form).includes("ff_not_ours"), f3.body);

    // Peer-to-peer turned on gives the page a campaign; a headline that waited doesn't take it off, and a campaign she chose stays.
    const e = await page("FIX-165 walk"), g = await page("FIX-165 walk with its own campaign");
    await wait(e.id, { title: "Our walk" });
    await wait(g.id, { campaignId: "camp_ge1" });
    for (const x of [e, g]) { await set(x.id, { p2pEnabled: true }); x.was = (await live(x)).campaign; await publish(x.id); }
    const le = await live(e), lg = await live(g);
    ok("§19 the campaign a peer-to-peer page was given survives Publish", !!e.was && le.campaign === e.was && le.shown === "Our walk", le);
    ok("§19 …and a campaign she had chosen in the editor is the one published", lg.campaign === "camp_ge1", lg);

    // At the same moment: the editor's own save, or Publish, against a save in Settings. Whichever is first, the fund is there.
    let lost = [];
    const h = await page("FIX-165 same moment");
    for (let i = 0; i < 12; i++) {
      await set(h.id, { fundId: "" });
      await wait(h.id, { title: `Round ${i}` });
      const race = i % 2 ? [wait(h.id, { title: `Round ${i}b` }), set(h.id, { fundId: FUND }), wait(h.id, { showGoal: false })] : [publish(h.id), set(h.id, { fundId: FUND })];
      await Promise.all(race);
      if (i % 2) await publish(h.id);
      const r = await live(h);
      if (r.fund !== FUND) lost.push(i);
    }
    ok("§19 saved at the same moment as the editor or Publish, the fund is never lost (12 rounds)", lost.length === 0, lost);
  };

  // The screens themselves. `open(path)` gives a signed-in page of its own.
  const byScreen = async open => {
    const saved = (p, path) => p.waitForResponse(r => r.request().method() === "PUT" && r.url().endsWith(path), { timeout: 15000 });
    const layer = async (p, name) => { await p.locator(`[data-testid="page-layers"] >> text="${name}"`).first().click(); };
    const headline = async (p, id, words) => { await layer(p, "Headline"); const r = saved(p, `/giving-pages/${id}/page/settings`); await p.locator('[data-testid="layer-headline"]').fill(words); return (await r).request().postDataJSON().settings; };
    const editor = async id => { const p = await open(`/portal-editor?page=${id}`); await p.locator('[data-testid="page-layers"] >> text="Headline"').first().waitFor({ timeout: 30000 }); return p; };
    const card = (p, title) => p.locator('div:has(> div [data-testid="edit-in-editor"])').filter({ hasText: title }).last();
    const settings = async () => { const p = await open("/app/settings?section=giving"); await p.locator('[data-testid="edit-in-editor"]').first().waitFor({ timeout: 30000 }); return p; };

    // One person, and the editor stays open the whole time.
    const a = await page("FIX-165 open editor"), z = await page("FIX-165 older list");
    const ed = await editor(a.id);
    await headline(ed, a.id, "Typed first");
    const st = await settings();
    await card(st, "FIX-165 open editor").getByRole("button", { name: "Edit", exact: true }).click();
    await st.locator('select:has(option:text-is("Where it\'s needed most"))').selectOption(FUND);
    await st.locator('input[placeholder="e.g. 25000"]').fill("9000");
    const put = saved(st, `/giving-pages/${a.id}`);
    await st.getByRole("button", { name: "Save changes" }).click();
    const sentA = (await put).request().postDataJSON();
    ok("§20 Settings sends only the boxes she changed", JSON.stringify(Object.keys(sentA).sort()) === JSON.stringify(["fundId", "goalAmount"]), sentA);
    // Items 3 and 4: her next word started from the page before that, so it isn't saved and she is asked. It used to be
    // saved beside the new fund (item 5), with nobody told.
    await headline(ed, a.id, "Typed after Settings");
    const asks = await ed.locator('[role="dialog"]').filter({ hasText: "newer version of this page" }).innerText();
    const u0 = (await live(a)).waiting || {};
    ok("§20 a word typed in the editor after that is not saved, and she is told where gifts go now", /Gifts now go to Scholarships\. The goal is \$9,000 now\./.test(asks) && u0.title === "Typed first" && u0.fundId === FUND && u0.goalAmount === 9000, { asks, u0 });
    await ed.locator('[data-testid="confirm-yes"]').click();
    await ed.locator('[data-testid="editor-newer"]').waitFor({ state: "detached" });
    await layer(ed, "Headline");
    const reads = await ed.locator('[data-testid="layer-headline"]').inputValue(), noUndo = await ed.locator('[data-testid="editor-undo"]').filter({ visible: true }).first().isDisabled();
    ok("§20 the newer page opened: the saved headline is in the box, and Undo starts again", reads === "Typed first" && noUndo, { reads, noUndo });
    const sentB = await headline(ed, a.id, "Typed after Settings");
    ok("§20 the open editor sends only the headline she typed", JSON.stringify(Object.keys(sentB)) === JSON.stringify(["title"]), sentB);
    // Undo takes back her words, and never the fund.
    const undone = saved(ed, `/giving-pages/${a.id}/page/settings`);
    await ed.locator('[data-testid="editor-undo"]').filter({ visible: true }).first().click();
    await undone;
    const u = (await live(a)).waiting || {};
    ok("§20 Undo in the editor takes back her words and leaves the fund and goal", u.title === "Typed first" && u.fundId === FUND && u.goalAmount === 9000, { title: u.title, fund: u.fundId, goal: u.goalAmount });
    await headline(ed, a.id, "Typed after Settings");
    const went = ed.waitForResponse(r => r.url().endsWith("/page/publish"), { timeout: 20000 });
    await ed.locator('[data-testid="editor-publish"]').click();
    await ed.locator('[data-testid="confirm-yes"]').click();
    const code = (await went).status(), la = await live(a);
    ok("§20 published from that editor, the page has the headline and the fund and goal from Settings", code === 200 && la.shown === "Typed after Settings" && la.fund === FUND && la.goal === 9000, la);

    // The Settings list was open before the fund was published in the editor, and she changes only the title there.
    await wait(z.id, { fundId: FUND, goalAmount: 8000 });
    await publish(z.id);
    await card(st, "FIX-165 older list").getByRole("button", { name: "Edit", exact: true }).click();
    await st.locator('[role="dialog"] input, input').filter({ visible: true }).evaluateAll(els => { const e = els.find(x => x.value === "FIX-165 older list"); if (e) e.setAttribute("data-f165", "title"); });
    await st.locator('[data-f165="title"]').fill("FIX-165 a new title");
    const put2 = saved(st, `/giving-pages/${z.id}`);
    await st.getByRole("button", { name: "Save changes" }).click();
    await put2;
    const lz = await live(z);
    ok("§20 an older Settings list that changes the title keeps the fund and goal published since", lz.shown === "FIX-165 a new title" && lz.fund === FUND && lz.goal === 8000, lz);

    // An address typed a letter at a time keeps its hyphens, and a stray one at either end is gone once saved.
    await st.getByRole("button", { name: "Save changes" }).waitFor({ state: "detached", timeout: 10000 });
    await card(st, "FIX-165 a new title").getByRole("button", { name: "Edit", exact: true }).click();
    const address = st.locator('input[placeholder="annual-gala-2026"]');
    await address.fill("");
    await address.pressSequentially("-Spring gala-165-");
    const typed = await address.inputValue(), kept3 = saved(st, `/giving-pages/${z.id}`);
    await st.getByRole("button", { name: "Save changes" }).click();
    const at = (await (await kept3).json()).slug;
    ok("§20 a page's address typed by hand keeps its hyphens", typed === "spring-gala-165-" && at === "spring-gala-165", { typed, at });

    // A form choice from an open panel keeps the one saved elsewhere since.
    await card(st, "FIX-165 a new title").getByRole("button", { name: /^Share/ }).click();
    const box = st.locator('[data-option="exitNudge"]');
    await box.waitFor({ timeout: 15000 });
    await api("PUT", `/giving-pages/${z.id}/form`, tok, { change: { showTribute: true } });
    const put3 = saved(st, `/giving-pages/${z.id}/form`);
    await box.click();
    await put3;
    const lf = (await live(z)).form;
    ok("§20 one form choice keeps the others saved since", lf.exitNudge === true && lf.showTribute === true, lf);
    // A headline that ends in a space is the same headline once saved: it isn't sent again over a title set in Settings.
    const w = await page("FIX-165 space"), sp = await editor(w.id);
    await headline(sp, w.id, "Every ");
    await sp.waitForTimeout(400);
    const kept = await sp.locator('[data-testid="layer-headline"]').inputValue();
    await layer(sp, "Goal bar");
    const toggle = async () => { const bar = saved(sp, `/giving-pages/${w.id}/page/settings`); await sp.locator('[data-testid="details-show-goal"]').filter({ visible: true }).first().click(); return (await bar).request().postDataJSON().settings; };
    const sentW = await toggle();
    ok("§20 a headline ending in a space keeps it in the box, and isn't sent again with the next change", kept === "Every " && !("title" in sentW), { kept, sentW });
    await set(w.id, { title: "FIX-165 from Settings" });
    await toggle();
    await sp.locator('[role="dialog"]').filter({ hasText: "The headline changed." }).waitFor();
    ok("§20 …and never goes over a headline set in Settings since", ((await live(w)).waiting || {}).title === "FIX-165 from Settings", (await live(w)).waiting);
    await sp.context().close(); await ed.context().close(); await st.context().close();
  };
  const cleanUp = async () => {
    await q(`DELETE FROM fin_funds WHERE id=$1 AND org_id=$2`, [OTHER, ORG]).catch(() => {});
    await q(`DELETE FROM gift_starts WHERE org_id=$1 AND email='ada.f165@example.org'`, [ORG]).catch(() => {});
    await q(`DELETE FROM giving_pages WHERE org_id=$1 AND (title LIKE 'FIX-165%' OR title IN ('Waiting headline','Hers again','Waiting with a form','Our walk','Typed after Settings') OR title LIKE 'Round %')`, [ORG]).catch(() => {});
  };
  return { byServer, byScreen, cleanUp };
};
