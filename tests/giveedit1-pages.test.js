// GIVE-EDIT-1 — THE ONE TEST. Every giving page is edited in one place, and an
// edit never reaches a donor until somebody publishes it.
//
// It earns its place under CLAUDE.md's one-test rule because a giving page is
// the most donor-facing thing Steward makes, and it guards donor data and
// money: a draft that leaked onto the live page would put half-typed words and
// amounts in front of a stranger holding a card, and an editor that touched a
// Stripe or receipt setting would move money nobody agreed to move.
//
// ── WHAT WOULD MAKE IT FAIL (the guard-must-be-able-to-fail rule) ──────────
//   1. Write the settings straight to the live columns on save → §2 goes red
//      (the public page shows the draft headline and amounts before publish).
//   2. Let publish regenerate the slug from the new headline → §3 goes red.
//   3. Stamp a version without its actor → §4 goes red ("who published").
//   4. Restore only the widgets and not the page's own fields → §5 goes red.
//   5. Let any edit write to orgs (fees, Stripe account, receipts) → §9 red.
//   6. Put /volunteer/join sign-ups back on the roster → §10 goes red.
//   7. Lower-case the first word of "Meridian Foundation" → §11 goes red.
//   8. FIX-168, §19: send the whole event from Notes, or from the page editor
//      → a note is lost, a canceled event is on again and sells a place.
// 1, 2, 4, 6 and 8 were planted and watched go red before this suite was trusted.
// On main the whole suite is red: the routes and the fields do not exist.
//
// Runs against the scratch server + scratch Postgres, never production.
const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");
const { BASE, ok, summary, api, q, closeDb, browserLegOrSkip, STRIPE_MOCK_PORT } = require("./helpers");
const http = require("http");
const { civilDay } = require("./clock");

const ORG = "org_ge1pages", SLUG = "ge1-harbor-test";
const ROOT = path.join(__dirname, "..");
const { DIST } = require("./lib/dist");   // CI-2: this shard's dist
const APP = process.env.APP_URL || "http://localhost:4173";
const PW = path.join(process.env.PLAYWRIGHT_DIR || (process.env.HOME + "/steward-qa"), "node_modules", "playwright");

async function reset() {
  const CHILD = ["giving_page_versions", "volunteer_applications", "volunteer_page_signups", "gift_soft_credits", "p2p_teams",
    "peer_fundraisers", "form_events", "event_attendees", "event_levels", "events", "giving_pages", "portal_settings", "fin_audit_log", "fin_transactions", "thank_you_drafts", "interactions", "tasks", "gifts", "asset_pointer_history"];
  for (const t of CHILD) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
  for (const t of ["donors", "campaigns", "fin_funds", "accounts", "users"])
    await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).catch(() => {});
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,
                             stripe_account_id,stripe_connected,cover_fees_enabled)
           VALUES ($1,'Harbor Pages Trust',$2,1,'active','growth','America/New_York','acct_ge1test',true,true)`, [ORG, SLUG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role)
           VALUES ($1,$2,$3,$4,'Edit Admin','admin')`,
    ["u_ge1pages", ORG, "ge1pages@example.org", bcrypt.hashSync("demo1234", 10)]);
  await q(`INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ('ff_ge1gen',$1,'General Operating',false), ('ff_ge1sch',$1,'Scholarships',true)`, [ORG]);
  await q(`INSERT INTO accounts (id,org_id,code,name,type,subtype) VALUES ('acc_ge1',$1,'4010','Individual Contributions','revenue','contributions')`, [ORG]);
  await q(`INSERT INTO campaigns (id,org_id,name,goal_amount,created_by,created_by_name) VALUES ('camp_ge1',$1,'Spring Paddle',20000,'system:test','Test')`, [ORG]).catch(e => console.log("campaign insert:", e.message));
  // Two pages as they exist today: an unbuilt one with no form set up (the
  // original one-step form) and one already built with blocks.
  await q(`INSERT INTO giving_pages (id,org_id,slug,title,goal_amount,story,status,created_by,created_by_name)
           VALUES ('gp_ge1plain',$1,'spring-paddle','Spring Paddle',5000,'Paddle the bay with us.','active','system:test','Test')`, [ORG]);
  await q(`INSERT INTO giving_pages (id,org_id,slug,title,story,status,draft,published,published_at,created_by,created_by_name)
           VALUES ('gp_ge1built',$1,'year-end','Year-end',' ','active',$2::jsonb,$2::jsonb,NOW(),'system:test','Test')`,
    [ORG, JSON.stringify([{ id: "wid_ge1hero1", type: "hero", heading: "Close the year with us", sub: "", image: null, size: "standard" }])]);
}

// Everything on the org row that decides how money moves: the Stripe account,
// fees and receipts. No page edit may change any of it.
async function moneyRow() {
  const [o] = await q(`SELECT * FROM orgs WHERE id=$1`, [ORG]);
  const out = {};
  for (const [k, v] of Object.entries(o)) if (!/updated_at|last_|_seen|_at$/.test(k)) out[k] = v;
  return JSON.stringify(out);
}
const pub = slug => api("GET", `/org/${SLUG}/giving-page/${slug}/public`, null);

(async () => {
  await reset();
  const tok = (await api("POST", "/auth/login", null, { email: "ge1pages@example.org", password: "demo1234" })).body.token;
  ok("§0 signed in", !!tok);
  const money0 = await moneyRow();

  // §1 — the editor reads a giving page's own fields.
  const p0 = await api("GET", "/giving-pages/gp_ge1plain/page", tok);
  ok("§1 the editor reads the page's settings", p0.status === 200 && p0.body.settings && p0.body.settings.title === "Spring Paddle", p0.status);
  ok("§1 …with no draft waiting", p0.body.draftSettings === null, p0.body.draftSettings);
  ok("§1 …and the link it will keep", p0.body.publicUrl === `/give/${SLUG}/spring-paddle`, p0.body.publicUrl);

  // §2 — a draft does not reach the live page.
  const live0 = await pub("spring-paddle");
  const d = await api("PUT", "/giving-pages/gp_ge1plain/page/settings", tok,
    { settings: { title: "Paddle for a scholarship", story: "Twenty kids on the water this summer.", showGoal: false,
                  form: { amountsCents: [3000, 6000, 12000], defaultFrequency: "annual", offerAnnual: true, showCoverFee: false,
                          thankYou: { message: "Thank you, truly.", redirectUrl: "" } } } });
  ok("§2 the draft saves", d.status === 200 && d.body.draftSettings && d.body.draftSettings.title === "Paddle for a scholarship", d.body);
  const bad = await api("PUT", "/giving-pages/gp_ge1plain/page/settings", tok, { settings: { title: "", form: { amountsCents: [0] } } });
  ok("§2 a bad edit is refused, every field named", bad.status === 400 && Array.isArray(bad.body.errors) && bad.body.errors.length >= 2, bad.body);
  const live1 = await pub("spring-paddle");
  ok("§2 the live headline is unchanged by a draft", live1.body.givingPage.title === "Spring Paddle", live1.body.givingPage.title);
  ok("§2 the live form is unchanged by a draft (still the original form)", live1.body.givingPage.form.configured === false
     && JSON.stringify(live1.body.givingPage.form.amount) === JSON.stringify(live0.body.givingPage.form.amount), live1.body.givingPage.form.amount);
  ok("§2 the live goal bar is unchanged by a draft", live1.body.givingPage.showGoal === true, live1.body.givingPage.showGoal);
  const list1 = await api("GET", "/giving-pages", tok);
  const card1 = (list1.body || []).find(p => p.id === "gp_ge1plain");
  ok("§2 the card says a draft is waiting", card1 && card1.has_draft === true, card1 && card1.has_draft);
  ok("§2 the card's gifts and views open their rows", card1 && card1.gifts_source && card1.gifts_source.key === "page-gifts" && card1.views_source && card1.views_source.key === "page-views", card1);

  // §3 — publish makes it live and keeps the link.
  const pubd = await api("POST", "/giving-pages/gp_ge1plain/page/publish", tok, {});
  ok("§3 publish answers with the version it made", pubd.status === 200 && pubd.body.version && pubd.body.version.number >= 2, pubd.body);
  const live2 = await pub("spring-paddle");
  ok("§3 the same link serves the published page", live2.status === 200, live2.status);
  ok("§3 the headline is live", live2.body.givingPage.title === "Paddle for a scholarship", live2.body.givingPage.title);
  ok("§3 the amounts are live", JSON.stringify(live2.body.givingPage.form.amount.amountsCents) === "[3000,6000,12000]", live2.body.givingPage.form.amount);
  ok("§3 it opens on a yearly gift", live2.body.givingPage.form.amount.defaultFrequency === "annual" && live2.body.givingPage.form.amount.frequencies.includes("annual"), live2.body.givingPage.form.amount);
  ok("§3 the fee box and the goal bar are off", live2.body.givingPage.form.showCoverFee === false && live2.body.givingPage.showGoal === false, [live2.body.givingPage.form.showCoverFee, live2.body.givingPage.showGoal]);
  const [slugRow] = await q(`SELECT slug, draft_settings FROM giving_pages WHERE id='gp_ge1plain'`);
  ok("§3 the slug never changed", slugRow.slug === "spring-paddle", slugRow.slug);
  ok("§3 the draft is cleared once live", slugRow.draft_settings === null, slugRow.draft_settings);

  // §4 — history says who published, and keeps what was there before.
  const h = await api("GET", "/giving-pages/gp_ge1plain/page/history", tok);
  const vs = (h.body && h.body.versions) || [];
  ok("§4 two versions: what was there before, and this publish", vs.length === 2, vs);
  ok("§4 the newest says who published it", vs[0] && vs[0].byName === "Edit Admin", vs[0]);
  const [vrow] = await q(`SELECT created_by FROM giving_page_versions WHERE org_id=$1 AND page_id='gp_ge1plain' ORDER BY number DESC LIMIT 1`, [ORG]);
  ok("§4 the version row carries the actor", vrow && vrow.created_by === "u_ge1pages", vrow);

  // §5 — restore puts the earlier version back in one step.
  const base = vs.find(v => v.number === 1);
  const r = await api("POST", `/giving-pages/gp_ge1plain/page/history/${base && base.id}/restore`, tok, {});
  ok("§5 restore answers with a new version that names its source", r.status === 200 && r.body.version && r.body.version.restoredFrom === 1, r.body);
  const live3 = await pub("spring-paddle");
  ok("§5 the old headline is back", live3.body.givingPage.title === "Spring Paddle", live3.body.givingPage.title);
  ok("§5 the original one-step form is back", live3.body.givingPage.form.configured === false, live3.body.givingPage.form.configured);
  ok("§5 the goal bar is back", live3.body.givingPage.showGoal === true, live3.body.givingPage.showGoal);

  // §5b — a built page: blocks and fields publish together.
  await api("PUT", "/giving-pages/gp_ge1built/page/draft", tok, { widgets: [{ id: "wid_ge1hero1", type: "hero", heading: "Close the year strong", sub: "", image: null, size: "standard" }] });
  const builtLive = await pub("year-end");
  ok("§5b a block draft does not reach the live page", JSON.stringify(builtLive.body.givingPage.page).includes("Close the year with us") && !JSON.stringify(builtLive.body.givingPage.page).includes("strong"), builtLive.body.givingPage.page);
  await api("POST", "/giving-pages/gp_ge1built/page/publish", tok, {});
  const builtLive2 = await pub("year-end");
  ok("§5b publish makes the block live", JSON.stringify(builtLive2.body.givingPage.page).includes("Close the year strong"), builtLive2.body.givingPage.page);

  // §6 — a page from each template opens in the editor, in real words.
  const t = await api("GET", "/giving-page-templates", tok);
  const keys = ((t.body && t.body.templates) || []).map(x => x.key);
  ok("§6 five templates", ["givingtuesday", "yearend", "event", "tribute", "monthly"].every(k => keys.includes(k)), keys);
  for (const key of keys) {
    const made = await api("POST", "/giving-pages", tok, { template: key });
    const pg = made.body && made.body.id ? await api("GET", `/giving-pages/${made.body.id}/page`, tok) : { status: 0, body: {} };
    const st = pg.body.settings || {};
    ok(`§6 ${key}: opens in the editor with its own words`, made.status === 201 && pg.status === 200 && st.title && st.story.length > 40, { status: made.status, st });
    ok(`§6 ${key}: no placeholder text`, !/lorem|ipsum|placeholder|\[|\{\{/i.test(st.title + st.story + JSON.stringify(st.form.thankYou)), st);
    if (key === "monthly") ok("§6 monthly opens on a monthly gift", st.form.defaultFrequency === "monthly", st.form.defaultFrequency);
    if (key === "tribute") ok("§6 tribute asks who the gift honors", st.form.showTribute === true, st.form.showTribute);
  }

  // §7 — the org-wide donation form, the same way.
  const o0 = await api("GET", `/org/${SLUG}/public`, null);
  const ladder0 = o0.body.org && o0.body.org.theme && o0.body.org.theme.onetimeAmounts;
  const od = await api("PUT", "/org-form/page/settings", tok, { settings: { onetimeAmounts: [20, 40, 80, 160] } });
  ok("§7 the donation form's draft saves", od.status === 200, od.body);
  const o1 = await api("GET", `/org/${SLUG}/public`, null);
  ok("§7 the draft does not reach /give", JSON.stringify(o1.body.org.theme.onetimeAmounts) === JSON.stringify(ladder0), o1.body.org.theme.onetimeAmounts);
  const op = await api("POST", "/org-form/page/publish", tok, {});
  const o2 = await api("GET", `/org/${SLUG}/public`, null);
  ok("§7 publish makes it live", op.status === 200 && JSON.stringify(o2.body.org.theme.onetimeAmounts) === "[20,40,80,160]", o2.body.org.theme.onetimeAmounts);
  const oh = await api("GET", "/org-form/page/history", tok);
  ok("§7 its history says who published", oh.body.versions && oh.body.versions[0] && oh.body.versions[0].byName === "Edit Admin", oh.body);

  // §8 — an id that is not this org's page is refused.
  // (Foreign tokens are the tenant matrix's job; this is the suite's own 404.)
  const foreign = await api("POST", `/giving-pages/gp_doesnotexist/page/publish`, tok, {});
  ok("§8 an unknown page is a 404, never a false success", foreign.status === 404, foreign.status);

  // §9 — no edit moved money.
  ok("§9 no Stripe, fee or receipt setting changed after any edit", (await moneyRow()) === money0);

  // §10 — the standing volunteer link waits in Pending applications.
  const link = await api("GET", "/volunteer-hub/signup-link", tok);
  const token = new URL(String(link.body.url || link.body.standing || "http://x/?token=")).searchParams.get("token");
  const [{ n: before }] = await q(`SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1`, [ORG]);
  const jr = await fetch(`${BASE}/volunteer/join`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token, name: "Robin Ueno", email: "robin.ge1@example.org", phone: "", availability: "Saturdays" }).toString() });
  const [{ n: after }] = await q(`SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1`, [ORG]);
  const [appRow] = await q(`SELECT status, answers FROM volunteer_applications WHERE org_id=$1 AND email='robin.ge1@example.org'`, [ORG]);
  ok("§10 the join link answers", jr.status === 200, jr.status);
  ok("§10 nobody is added to the roster by the link", after === before, { before, after });
  ok("§10 the sign-up waits in Pending applications", appRow && appRow.status === "pending", appRow);
  ok("§10 what they said about when they can help is kept", appRow && JSON.stringify(appRow.answers).includes("Saturdays"), appRow && appRow.answers);

  // §11 — names in a next-step line keep their casing.
  const { stepInSentence } = await import("../shared/stepCase.js");
  ok("§11 Meridian Foundation keeps its capital", stepInSentence("Meridian Foundation grant report", ["Meridian Foundation"]) === "Meridian Foundation grant report");
  ok("§11 a step still reads mid-sentence", stepInSentence("Send the proposal", ["Ana Ruiz"]) === "send the proposal");
  ok("§11 Home uses it", require("../scripts/lib/readSource").readSource("client/src/components/Dashboard.jsx").includes("stepInSentence(t.nextStep.label"));

  // §14 FIX-58 — an org with no payments connected has no public form that can
  // take a gift: the org-wide form is "not open yet" like its giving pages, a
  // gift posted anyway is refused, and the memberships page (?memberships=1)
  // still reads the org's brand. Red on main: /org/<slug>/public answered 200.
  await q(`UPDATE orgs SET stripe_connected=false WHERE id=$1`, [ORG]);
  try {
    const orgForm = await api("GET", `/org/${SLUG}/public`, null);
    ok("§14 the org-wide form is not open without payments", orgForm.status === 404 && orgForm.body.notOpen === true && /isn't published yet/.test(orgForm.body.error || "")   /* HONEST-3: no opening date, so never "open yet" */, { status: orgForm.status, body: orgForm.body });
    const pagePub = await pub("spring-paddle");
    ok("§14 …nor is a giving page", pagePub.status === 404 && pagePub.body.notOpen === true, pagePub.status);
    const members = await api("GET", `/org/${SLUG}/public?memberships=1`, null);
    ok("§14 the memberships page still reads the org's brand", members.status === 200 && members.body.org && members.body.org.theme, members.status);
    const gift = await api("POST", `/donate/${SLUG}`, null, { amount: 25, firstName: "Pat", lastName: "Lee", email: "pat.ge1@example.org", frequency: "once" });
    ok("§14 a gift posted anyway is refused", gift.status >= 400 && gift.status < 600 && !gift.body.url, { status: gift.status, body: gift.body });
  } finally {
    await q(`UPDATE orgs SET stripe_connected=true WHERE id=$1`, [ORG]);
  }
  const back = await api("GET", `/org/${SLUG}/public`, null);
  ok("§14 with payments connected the org-wide form is open", back.status === 200 && back.body.org, back.status);

  // §15 SAFE-2 item 1 — a new giving page can't take a card until someone publishes
  // it, and Publish waits for Stripe. Red on main: a new page was born 'active' and
  // its public link drew a form saying "Secure payment through Stripe".
  // Planted: NEW_PAGE_STATUS = "active" (server/give/pageLive.js) → §15 red.
  {
    const NOT_LIVE = "Finish Stripe setup in Connections first. Until then this page can't take a gift.";
    const made = await api("POST", "/giving-pages", tok, { template: "yearend", title: "SAFE2 born a draft" });
    ok("§15 a new giving page saves as a Draft", made.status === 201 && made.body.status === "draft", made.body && made.body.status);
    const slug = made.body.slug, id = made.body.id;
    const p1 = await pub(slug);
    ok("§15 a Draft's public link says it isn't live yet, with no form", p1.status === 404 && p1.body.error === "This page isn't live yet." && !p1.body.givingPage && !p1.body.org, { status: p1.status, body: p1.body });
    // Stripe can't take gifts: the link was made but Stripe said no (orgs.stripe_charges_enabled).
    await q(`UPDATE orgs SET stripe_charges_enabled=false WHERE id=$1`, [ORG]);
    try {
      const r1 = await api("PUT", `/giving-pages/${id}`, tok, { status: "active" });
      ok("§15 Publish is refused while Stripe can't take gifts, in one sentence", r1.status === 409 && r1.body.sentence === NOT_LIVE, { status: r1.status, body: r1.body });
      const r2 = await api("POST", `/giving-pages/${id}/page/publish`, tok, {});
      ok("§15 …and from the editor too", r2.status === 409 && r2.body.sentence === NOT_LIVE, { status: r2.status, body: r2.body });
      const [st] = await q(`SELECT status FROM giving_pages WHERE id=$1`, [id]);
      ok("§15 the page is still a Draft after both refusals", st.status === "draft", st.status);
      // SAFE-3 item 1: an existing live page is read live too. Stripe can't take a gift, so it shows no form:
      // "This page can't take gifts online right now" and the org's contact line (SAFE-2 drew the form and every
      // submit was a 500). The page's own status is not changed.
      const live = await pub("spring-paddle");
      const [lst] = await q(`SELECT status FROM giving_pages WHERE org_id=$1 AND slug='spring-paddle'`, [ORG]);
      ok("§15 an existing live page shows no form while Stripe can't take gifts, and says why (SAFE-3)",
        live.status === 404 && live.body.notTaking === true && !live.body.givingPage && live.body.brand && live.body.brand.heading === "This page can't take gifts online right now"
        && /^To give another way, /.test(live.body.error || "") && lst && lst.status === "active", { status: live.status, body: live.body, lst });
      const orgPage = await api("GET", `/org/${SLUG}/public`, null);
      ok("§15 …and the org-wide form says the same (SAFE-3)", orgPage.status === 404 && orgPage.body.notTaking === true && !orgPage.body.org, { status: orgPage.status, body: orgPage.body });
    } finally { await q(`UPDATE orgs SET stripe_charges_enabled=NULL WHERE id=$1`, [ORG]); }
    await q(`UPDATE orgs SET stripe_connected=false WHERE id=$1`, [ORG]);
    try {
      const r3 = await api("PUT", `/giving-pages/${id}`, tok, { status: "active" });
      ok("§15 Publish is refused with Stripe not connected", r3.status === 409 && r3.body.sentence === NOT_LIVE, r3.status);
    } finally { await q(`UPDATE orgs SET stripe_connected=true WHERE id=$1`, [ORG]); }
    const emb = await api("GET", `/forms/${id}/public`, null);
    ok("§15 its embed address says the same, never \"This form is closed.\"", emb.body && emb.body.closed === true && emb.body.message === "This page isn't live yet.", emb.body);
    const r4 = await api("POST", `/giving-pages/${id}/page/publish`, tok, {});
    const [st2] = await q(`SELECT status FROM giving_pages WHERE id=$1`, [id]);
    ok("§15 with Stripe ready, Publish makes the page live", r4.status === 200 && st2.status === "active", { status: r4.status, page: st2.status, body: r4.body });
    const p2 = await pub(slug);
    ok("§15 …and its link draws the form", p2.status === 200 && p2.body.givingPage, p2.status);
    const c = await api("GET", "/giving-pages", tok);
    ok("§15 existing pages kept their status", (c.body || []).filter(x => ["gp_ge1plain", "gp_ge1built"].includes(x.id)).every(x => x.status === "active"), (c.body || []).map(x => [x.id, x.status]));
  }

  // §16 SAFE-3 item 1 — Stripe refuses a gift at /donate. Red on main: a bare 500 "Internal server error"
  // after "Redirecting to Stripe…", seven times, and nothing anywhere said why. Planted: take the try/catch
  // off the checkout call (routes/give.js donateHandler) → §16 red (the 500 comes back).
  {
    const REFUSAL = "In order to use Checkout, you must set an account or business name at https://dashboard.stripe.com/account.";
    const asked = [];
    const mock = await new Promise(resolve => {
      const srv = http.createServer((req, res) => {
        let b = ""; req.on("data", c => b += c);
        req.on("end", () => {
          res.setHeader("Content-Type", "application/json");
          if (/\/v1\/checkout\/sessions/.test(req.url) && req.method === "POST") {
            asked.push(req.url);
            res.statusCode = 400;
            res.end(JSON.stringify({ error: { type: "invalid_request_error", message: REFUSAL } }));
            return;
          }
          res.end(JSON.stringify({ ok: true }));
        });
      });
      srv.on("error", () => resolve(null));
      srv.listen(STRIPE_MOCK_PORT, () => resolve(srv));
    });
    if (!mock) ok("§16 the Stripe stand-in started (port " + STRIPE_MOCK_PORT + ")", false, "port busy");
    try {
      await q(`UPDATE orgs SET stripe_refusal=NULL, stripe_refused_at=NULL, stripe_charges_enabled=NULL WHERE id=$1`, [ORG]);
      await q(`DELETE FROM gift_starts WHERE org_id=$1`, [ORG]).catch(() => {});
      const before = await pub("spring-paddle");
      ok("§16 before the refusal the live page draws its form", before.status === 200 && before.body.givingPage, before.status);
      const gift = await api("POST", `/donate/${SLUG}`, null, { amount: 25, firstName: "Tamsin", lastName: "Reprowell", email: "tamsin.ge1@example.org", frequency: "once" });
      ok("§16 Stripe's refusal is a plain sentence for the donor, never a 500",
        gift.status === 409 && gift.body.code === "stripe_refused" && /^This organization can't take gifts online right now, so nothing was charged\. To give another way, /.test(gift.body.error || "")
        && !/Stripe|Checkout|Internal server error/.test(gift.body.error || "") && asked.length === 1, { status: gift.status, body: gift.body, asked: asked.length });
      const starts = await q(`SELECT email, checkout_session_id FROM gift_starts WHERE org_id=$1`, [ORG]).catch(() => []);
      ok("§16 the started gift was recorded before Stripe was called", starts.length === 1 && starts[0].email === "tamsin.ge1@example.org" && !starts[0].checkout_session_id, starts);
      const [o] = await q(`SELECT stripe_refusal, stripe_refused_at FROM orgs WHERE id=$1`, [ORG]);
      ok("§16 Stripe's reason is kept on the org, in Stripe's words", o.stripe_refusal === REFUSAL && o.stripe_refused_at, o);
      const conns = (await api("GET", "/connections", tok)).body || {};
      const card = ((conns.cards || conns.connections || (Array.isArray(conns) ? conns : [])) || []).find(c => c.id === "own_stripe") || {};
      ok("§16 the Connections card names Stripe's reason", JSON.stringify(card).includes(REFUSAL) && /can't take gifts online/.test(JSON.stringify(card)), card.parts || card);
      const after = await pub("spring-paddle");
      ok("§16 after the refusal the page shows no form, and says it can't take gifts online", after.status === 404 && after.body.notTaking === true && !after.body.givingPage, { status: after.status, body: after.body });
      const again = await api("POST", `/donate/${SLUG}`, null, { amount: 25, firstName: "Tamsin", lastName: "Reprowell", email: "tamsin.ge1@example.org", frequency: "once" });
      ok("§16 a second try is answered without asking Stripe again", again.status === 409 && again.body.code === "stripe_refused" && asked.length === 1, { status: again.status, asked: asked.length });
    } finally {
      await q(`UPDATE orgs SET stripe_refusal=NULL, stripe_refused_at=NULL WHERE id=$1`, [ORG]);
      if (mock) await new Promise(r => mock.close(r));
    }
  }

  // §20 FIX-215: a page, its fundraisers, teams and event count only what was kept of their gifts.
  await require("./lib/fix215Checks").pages({ ORG, SLUG, tok, ok, api, q });

  // §17 DONOR-2 — a page saved in the editor by layers renders the same money fields and posts to the same
  // gift path, and Publish is refused while a line it prints is untrue (the tax line with no EIN on file).
  // Planted: return null at the top of server/give/publishCheck.js → "§17 …refused" goes red; drop the
  // `hidden` filter in server/boot/helpers-8.js resolveWidgetsPublic → "§17 a hidden block" goes red.
  {
    const asked = [];
    const mock = await new Promise(resolve => {
      const srv = http.createServer((req, res) => {
        let b = ""; req.on("data", c => b += c);
        req.on("end", () => {
          res.setHeader("Content-Type", "application/json");
          if (/\/v1\/checkout\/sessions/.test(req.url) && req.method === "POST") { asked.push(decodeURIComponent(b)); res.end(JSON.stringify({ id: "cs_test_donor2_" + asked.length, url: "https://checkout.stripe.test/donor2" })); return; }
          res.end(JSON.stringify({ id: "x_donor2", object: "account", charges_enabled: true }));
        });
      });
      srv.on("error", () => resolve(null));
      srv.listen(STRIPE_MOCK_PORT, () => resolve(srv));
    });
    if (!mock) ok("§17 the Stripe stand-in started (port " + STRIPE_MOCK_PORT + ")", false, "port busy");
    const money = p => JSON.stringify({ form: p.form, fundId: p.fundId, goalAmount: p.goalAmount, showGoal: p.showGoal, p2p: p.p2pEnabled });
    const giftTo = async () => {
      const n = asked.length;
      const g = await api("POST", `/donate/${SLUG}`, null, { amount: 40, firstName: "Odile", lastName: "Fernwood", email: "odile.donor2@example.org", frequency: "once", givingPageId: "gp_ge1plain" });
      const body = asked[n] || "";
      return { status: g.status, url: g.body && g.body.url, page: (body.match(/metadata\[giving_page_id\]=([^&]*)/) || [])[1] || null, amount: (body.match(/unit_amount\]=(\d+)/) || [])[1] || null };
    };
    const [org0] = await q(`SELECT legal_name, ein, receipt_address FROM orgs WHERE id=$1`, [ORG]);
    // The page goes back to Classic afterwards: §13's browser leg reads it as a page that never chose a look.
    const [page0] = await q(`SELECT design, draft_settings, published_at FROM giving_pages WHERE id='gp_ge1plain'`);
    try {
      await q(`UPDATE orgs SET stripe_refusal=NULL, stripe_refused_at=NULL, stripe_charges_enabled=NULL, legal_name=NULL, ein=NULL WHERE id=$1`, [ORG]);
      const before = await pub("spring-paddle");
      const gift0 = await giftTo();
      ok("§17 before: the page takes a gift through the giving-page path", before.status === 200 && gift0.url && gift0.page === "gp_ge1plain", { status: before.status, gift0 });
      // What the editor by layers writes: a look, the order of its sections, and a part hidden.
      const layers = { order: ["hero", "ask", "quote", "tiles", "story", "footer"], hidden: ["quote.who", "tiles.intro"] };
      const s = await api("PUT", "/giving-pages/gp_ge1plain/page/settings", tok, { settings: { design: { look: "morning", layers } } });
      ok("§17 the editor's layers save as a draft", s.status === 200 && s.body.draftSettings && s.body.draftSettings.design && s.body.draftSettings.design.layers, s.body);
      const no = await api("POST", "/giving-pages/gp_ge1plain/page/publish", tok, {});
      ok("§17 with no EIN on file, Publish is refused, naming the tax line", no.status === 409 && no.body.error === "not_true" && /Tax line/.test(no.body.sentence || ""), { status: no.status, body: no.body });
      // FIX-88 item 2: a page refused for its questions email opens the Settings screen that keeps it, and that screen's box saves it.
      const [ps0] = await q(`SELECT contact_email FROM portal_settings WHERE org_id=$1`, [ORG]);
      await q(`INSERT INTO portal_settings (org_id, contact_email) VALUES ($1,'hello@example.org') ON CONFLICT (org_id) DO UPDATE SET contact_email='hello@example.org'`, [ORG]);
      const ask = await api("POST", "/giving-pages/gp_ge1plain/page/publish", tok, {}), at = new URL(((((ask.body.lines || [])[0] || {}).fix || {}).settings) || "/none", "https://x.invalid").searchParams;
      const src = f => require("fs").readFileSync(require("path").join(__dirname, "../client/src/components", f), "utf8");
      ok("§17 FIX-88: refused for its questions email, the fix opens the tab that keeps it", ask.status === 409 && at.get("section") === "brandkit" && at.get("subtab") === "address" && /Settings, Brand kit, Questions email/.test(ask.body.sentence)
        && /section==="brandkit"&&tab==="address"&&<QuestionsEmail /.test(src("Settings.jsx")) && /contactEmail: email/.test(src("settings/QuestionsEmail.jsx")), ask.body);
      const put1 = await api("PUT", "/portal-settings", tok, { contactEmail: "questions@harborpages.org" }), again = await api("POST", "/giving-pages/gp_ge1plain/page/publish", tok, {});
      ok("§17 FIX-88: with her own address saved there, that line no longer stops it", put1.status === 200 && !(again.body.lines || []).some(l => l.id === "contact"), [put1.status, again.body]);
      await q(`UPDATE portal_settings SET contact_email=$2 WHERE org_id=$1`, [ORG, ps0 ? ps0.contact_email : null]);
      const still = await pub("spring-paddle");
      ok("§17 …and the live page is untouched by the refusal", money(still.body.givingPage) === money(before.body.givingPage) && !(still.body.givingPage.design && still.body.givingPage.design.layers), still.body.givingPage.design);
      await q(`UPDATE orgs SET legal_name='Harbor Pages Trust Inc.', ein='84-2719305', receipt_address='14 Wharf Street, Salem, MA 01970' WHERE id=$1`, [ORG]);
      const yes = await api("POST", "/giving-pages/gp_ge1plain/page/publish", tok, {});
      ok("§17 once the EIN is on file, it publishes", yes.status === 200, { status: yes.status, body: yes.body });
      const after = await pub("spring-paddle");
      const ga = after.body.givingPage || {};
      ok("§17 the live page wears the look with its layers", ga.design && ga.design.look === "morning" && JSON.stringify(ga.design.layers) === JSON.stringify(layers), ga.design);
      ok("§17 the same money fields: amounts, frequencies, fee box, fund, goal", money(ga) === money(before.body.givingPage), { before: money(before.body.givingPage), after: money(ga) });
      const gift1 = await giftTo();
      ok("§17 a gift posts to the same giving-page path, for the same amount", gift1.url && gift1.page === "gp_ge1plain" && gift1.amount === gift0.amount, { gift0, gift1 });
      // A hidden block is left off the live page everywhere (block pages hide on the block itself).
      await api("PUT", "/giving-pages/gp_ge1built/page/draft", tok, { widgets: [
        { id: "wid_ge1hero1", type: "hero", heading: "Close the year strong", sub: "", image: null, size: "standard" },
        { id: "wid_ge1quote1", type: "quote", text: "Hidden words for DONOR-2", attribution: "A parent", hidden: true }] });
      const hb = await api("POST", "/giving-pages/gp_ge1built/page/publish", tok, {});
      const built = await pub("year-end");
      const ws = JSON.stringify((built.body.givingPage || {}).page || []);
      ok("§17 a hidden block is left off the live page, and stays in the editor", hb.status === 200 && !ws.includes("Hidden words for DONOR-2") && ws.includes("Close the year strong")
        && JSON.stringify((await api("GET", "/giving-pages/gp_ge1built/page", tok)).body).includes("Hidden words for DONOR-2"), { status: hb.status, ws });
    } finally {
      await q(`UPDATE orgs SET legal_name=$2, ein=$3, receipt_address=$4 WHERE id=$1`, [ORG, org0.legal_name, org0.ein, org0.receipt_address]);
      await q(`UPDATE giving_pages SET design=$2, draft_settings=$3, published_at=$4 WHERE id=$1`, ["gp_ge1plain", page0.design, page0.draft_settings, page0.published_at]);
      if (mock) await new Promise(r => mock.close(r));
    }
  }

  // §18 DONOR-2 — an event page in a look states each ticket's deductible part from its fair-market value, and
  // never more than the ticket costs; a page that would state more is refused at Publish.
  // Planted: state price + fmv in server/events/ticketTruth.js ticketFacts → every §18 line about the stated part
  // goes red (the page states $100 of a $75 ticket, and the check refuses it).
  {
    const EV = "ev_ge1gala", EVSLUG = "ge1-spring-gala";
    const [org0] = await q(`SELECT legal_name, ein, receipt_address FROM orgs WHERE id=$1`, [ORG]);
    try {
      await q(`DELETE FROM event_levels WHERE org_id=$1`, [ORG]).catch(() => {});
      await q(`DELETE FROM events WHERE org_id=$1`, [ORG]).catch(() => {});
      await q(`UPDATE orgs SET legal_name='Harbor Pages Trust Inc.', ein='84-2719305', receipt_address='14 Wharf Street, Salem, MA 01970', stripe_charges_enabled=NULL, stripe_refusal=NULL, stripe_refused_at=NULL WHERE id=$1`, [ORG]);
      await q(`INSERT INTO events (id,org_id,name,event_type,date,status,public_slug,created_by,created_by_name)
               VALUES ($1,$2,'Spring Gala','gala',CURRENT_DATE + 40,'published',$3,'system:test','Test')`, [EV, ORG, EVSLUG]);
      await q(`INSERT INTO event_levels (id,org_id,event_id,kind,name,price,fmv,benefits) VALUES
               ('evl_ge1seat',$1,$2,'ticket','Dinner seat',75,25,'[]'::jsonb), ('evl_ge1free',$1,$2,'ticket','Gift to the night',100,0,'[]'::jsonb)`, [ORG, EV]);
      const put = await api("PUT", `/events/${EV}/page/look`, tok, { look: "evening" });
      const chk = await api("GET", `/events/${EV}/page/check`, tok);
      const seat = ((chk.body && chk.body.lines) || []).find(l => /Dinner seat/.test(l.says || ""));
      ok("§18 the check states the seat's deductible part from its fair-market value: $50 of $75", put.status === 200 && seat && seat.ok === true && /\$50 /.test(seat.says), { put: put.status, lines: chk.body && chk.body.lines });
      const pubd = await api("POST", `/events/${EV}/page/look/publish`, tok, {});
      ok("§18 the event page publishes in its look", pubd.status === 200, { status: pubd.status, body: pubd.body });
      const html = await (await fetch(`${BASE}/e/${EVSLUG}`)).text();
      const rows = [...html.matchAll(/data-price="(\d+)" data-ded="(\d+)"/g)].map(m => ({ price: +m[1], ded: +m[2] }));
      ok("§18 the live page states each ticket's deductible part, and never more than the ticket costs",
        rows.length === 2 && rows.every(r => r.ded >= 0 && r.ded <= r.price) && rows.some(r => r.price === 7500 && r.ded === 5000), rows);
      // The check refuses a page that states more than the ticket costs, whoever drew it.
      const PP = await import(path.join(ROOT, "shared", "pagePrePublish.js"));
      const over = PP.prePublish("event", { truth: { taxReady: true }, tickets: [{ id: "t", name: "Dinner seat", priceCents: 7500, fmvCents: 2500, statedDeductibleCents: 9000 }] });
      ok("§18 a page stating $90 deductible on a $75 ticket is refused, naming the ticket", over.blocked === true && /Dinner seat/.test(PP.blockedSentence(over) + JSON.stringify(over.lines)), over);
    } finally {
      await q(`UPDATE orgs SET legal_name=$2, ein=$3, receipt_address=$4 WHERE id=$1`, [ORG, org0.legal_name, org0.ein, org0.receipt_address]);
    }
  }

  // §19 FIX-165 item 5 — a fund, goal, photo or form choice set in Settings is never undone by a headline that was
  // waiting in the editor. The checks, what was red on main and what was planted: tests/lib/fix165Pages.js.
  const F165 = require("./lib/fix165Pages")({ ok, api, q, pub, tok, ORG });
  await q(`UPDATE orgs SET stripe_connected=true, stripe_charges_enabled=NULL, stripe_refusal=NULL, stripe_refused_at=NULL WHERE id=$1`, [ORG]);
  try { await F165.byServer(); } finally { await F165.cleanUp(); }
  // §21 FIX-165 items 3 and 4 — a page saved or published from an older version of it is refused, and says who and what.
  const F165C = require("./lib/fix165OlderPage")({ ok, api, q, pub, tok, ORG });
  try { await F165C.byServer(); } finally { await F165C.cleanUp(); }

  // §22 · FIX-150 item 2: a giving page that is live says Live in its editor, by either way of going live.
  {
    const row = async () => (await q(`SELECT status, published_at FROM giving_pages WHERE id='gp_ge1live'`))[0];
    const word = async () => ((await api("GET", "/giving-pages/gp_ge1live/page", tok)).body.pageState || {}).statusWords;
    await q(`INSERT INTO giving_pages (id, org_id, slug, title, status, created_by, created_by_name) VALUES ('gp_ge1live',$1,'ge1-live','Live Check','draft','system:test','Test')`, [ORG]);
    ok("§22 a draft says Draft", (await word()) === "Draft", await word());
    const card = await api("PUT", "/giving-pages/gp_ge1live", tok, { status: "active" });
    ok("§22 published from its card: the editor says Live, and it is dated", card.status === 200 && (await word()) === "Live" && !!(await row()).published_at, [card.status, await word(), await row()]);
    await q(`UPDATE giving_pages SET status='draft', published_at=NULL WHERE id='gp_ge1live'`);
    const ed = await api("POST", "/giving-pages/gp_ge1live/page/publish", tok, {});
    ok("§22 published in the editor with nothing drafted: the same", ed.status === 200 && (await word()) === "Live" && !!(await row()).published_at, [ed.status, ed.body, await row()]);
    await q(`UPDATE giving_pages SET published_at=NULL WHERE id='gp_ge1live'`);
    ok("§22 a live page from before, with no date, says Live", (await word()) === "Live", await word());
    await q(`DELETE FROM giving_pages WHERE id='gp_ge1live'`);
  }

  // §12 — every card has the same four buttons (browser leg).
  const why = (() => {
    if (!fs.existsSync(path.join(DIST, "assets"))) return "client/dist not built";
    const apiHost = (process.env.BASE || "http://localhost:5601").replace(/^https?:\/\//, "");
    const js = fs.readdirSync(path.join(DIST, "assets")).filter(f => f.endsWith(".js"));
    if (!js.some(f => fs.readFileSync(path.join(DIST, "assets", f), "utf8").includes(apiHost))) return "client/dist not built against the local API";
    try { require(PW); } catch { return "Playwright not found (set PLAYWRIGHT_DIR)"; }
    return null;
  })();
  if (!browserLegOrSkip(why, "(browser leg)")) {
    const login = await api("POST", "/auth/login", null, { email: "ge1pages@example.org", password: "demo1234" });
    const { chromium } = require(PW);
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.addInitScript(([tk, u, o]) => {
      localStorage.setItem("npe_token", tk); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o);
    }, [login.body.token, JSON.stringify(login.body.user), JSON.stringify(login.body.org)]);
    await page.goto(`${APP}/app/fundraising?fr=pages`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForSelector('[data-testid="page-card"]', { timeout: 20000 }).catch(() => {});
    // ATLAS-28: a card's own page (picture, state, links) is a second read, GET /public-pages/cards. Reading at the first card
    // raced it: red once in CI shard 1 on 19 Dec, every picture false. Wait for each card's, then judge what is there.
    await page.waitForFunction(() => { const c = [...document.querySelectorAll('[data-testid="page-card"],[data-testid="volunteer-page-card"],[data-testid="org-donation-share"]')];
      return c.length > 0 && c.every(x => x.querySelector('[data-testid="page-card-top"]')); }, null, { timeout: 20000 }).catch(() => {});
    const rows = await page.evaluate(() => [...document.querySelectorAll('[data-testid="page-card"],[data-testid="volunteer-page-card"],[data-testid="org-donation-share"]')]
      .map(c => ({ share: [...c.querySelectorAll('[data-testid="page-action"]')].map(b => b.textContent.trim()), id: (c.querySelector('[data-testid="page-card-top"]') || { dataset: {} }).dataset.pageId || null,
        picture: !!c.querySelector('[data-testid="page-picture"]'), state: (c.querySelector('[data-testid="page-card-state"]') || {}).textContent || "",
        edit: (c.querySelector('[data-testid="page-card-edit"]') || { getAttribute: () => "" }).getAttribute("href") || "", view: !!c.querySelector('[data-testid="page-card-view"]') })));
    const share = JSON.stringify(["Copy link", "Add to your website"]);
    // SAFE-2: a new page is born a Draft and has its card like a live one, so "every page" counts both.
    const [{ n: cards }] = await q(`SELECT COUNT(*)::int AS n FROM giving_pages WHERE org_id=$1 AND status IN ('active','draft')`, [ORG]);
    ok("§12 a card for every page, and one for the donation form", rows.length === cards + 1, { rows: rows.length, cards });
    // FIX-68 item 6: each card opens with the page itself: its picture, its state, Edit page and View as a donor; the sharing buttons are the same two everywhere.
    ok("§12 every card starts with the page: picture, state, Edit page (the one editor), View as a donor", rows.length > 0
      && rows.every(r => r.picture && /^(Live|Draft|Not open yet)$/.test(r.state.trim()) && /^\/portal-editor\?/.test(r.edit) && r.view), rows);
    ok("§12 every card shares with the same two buttons", rows.length > 0 && rows.every(r => JSON.stringify(r.share) === share), rows);

    // §13 FIX-45 — the cover photo is the picture at the TOP of the public
    // page, above the gift form, in a 16:9 box, on a desktop and a phone. It
    // sat inside the story column (order 2) and rendered below the form.
    await q(`UPDATE giving_pages SET image_url=$2, image_meta=$3::jsonb WHERE id=$1`,
      ["gp_ge1plain", APP + "/favicon.svg", JSON.stringify({ alt: "Boats on the bay", fx: 0.5, fy: 0.5 })]);
    // FIX-46: a configured form, so the page draws the three steps.
    await q(`UPDATE giving_pages SET form_config=$2::jsonb WHERE id='gp_ge1plain' AND org_id=$1`,
      [ORG, JSON.stringify({ amountsCents: [2500, 5000, 10000], allowOther: true, offerMonthly: true, defaultFrequency: "once" })]);
    // DONOR-4: a page that never chose a look is drawn in the one giving form's
    // look, so the cover is the look's full-bleed hero, at the top of the page,
    // and the gift form (still #give-form) comes after it, on a desktop and a phone.
    for (const width of [1440, 390]) {
      const pp = await browser.newPage({ viewport: { width, height: 900 } });
      await pp.goto(`${APP}/give/${SLUG}/spring-paddle`, { waitUntil: "domcontentloaded", timeout: 60000 });
      await pp.waitForSelector('[data-testid="look-hero"]', { timeout: 20000 }).catch(() => {});
      await pp.waitForSelector('#give-form button', { state: "visible", timeout: 20000 }).catch(() => {});
      const geo = await pp.evaluate(() => {
        const box = el => { if (!el) return null; const r = el.getBoundingClientRect(); return { top: r.top + scrollY, w: r.width, h: r.height }; };
        const hero = document.querySelector('[data-testid="look-hero"]');
        const img = hero && hero.querySelector("img");
        return { cover: box(hero), src: img ? img.getAttribute("src") : null, form: box(document.getElementById("give-form")), wide: document.documentElement.scrollWidth };
      });
      ok(`§13 the cover is the page's own photo, at the top of the page, at ${width}`, !!geo.cover && geo.cover.top < 200 && /favicon\.svg/.test(geo.src || ""), geo);
      ok(`§13 the cover comes before the gift form at ${width}`, !!geo.cover && !!geo.form && geo.cover.top < geo.form.top && geo.form.h > 0, geo);
      ok(`§13 the cover fills the width at ${width}`, !!geo.cover && geo.cover.w >= width - 20 && geo.cover.h > 200, geo.cover);
      ok(`§13 FIX-46 the give page has no sideways scroll at ${width}`, !!geo.form && geo.wide <= width, geo.wide);
      await pp.close();
    }

    // §14 FIX-45 — a giving page can be removed from its card. Nothing came
    // through the built page, so Remove deletes it; Undo brings it back.
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-testid="page-card"]', { timeout: 20000 }).catch(() => {});
    const mores = await page.$$eval('[data-testid="page-card"] [data-testid="row-more"]', els => els.map(e => e.getAttribute("data-kind")));
    ok("§14 every giving page card has a Remove menu", mores.length === cards && mores.every(k => k === "giving_page"), { mores, cards });
    const builtCard = page.locator('[data-testid="page-card"]', { hasText: "Year-end" });
    await builtCard.locator('[data-testid="row-more"]').click().catch(() => {});
    await page.locator('[data-testid="row-remove"]').click({ timeout: 5000 }).catch(() => {});
    const dialog = await page.locator('[data-testid="confirm-yes"]').first().evaluate(b => b.closest('[role="dialog"]') ? b.closest('[role="dialog"]').innerText : b.parentElement.parentElement.innerText).catch(() => "");
    ok("§14 the confirm says it is deleted, since nothing came through it", /deleted/i.test(dialog), dialog.slice(0, 300));
    await page.locator('[data-testid="confirm-yes"]').first().click({ timeout: 5000 }).catch(() => {});
    await page.waitForFunction(() => ![...document.querySelectorAll('[data-testid="page-card"]')].some(c => c.innerText.includes("Year-end")), null, { timeout: 8000 }).catch(() => {});
    const [gone] = await q(`SELECT COUNT(*)::int AS n FROM giving_pages WHERE id='gp_ge1built'`);
    ok("§14 the page is deleted", gone.n === 0, gone);
    await page.locator('[data-testid="undo-toast"] button', { hasText: /^Undo/ }).click({ timeout: 5000 }).catch(() => {});
    await page.waitForSelector('[data-testid="page-card"]:has-text("Year-end")', { timeout: 8000 }).catch(() => {});
    const [back] = await q(`SELECT status FROM giving_pages WHERE id='gp_ge1built'`);
    const shown = await page.$$eval('[data-testid="page-card"]', els => els.some(e => e.innerText.includes("Year-end")));
    ok("§14 Undo brings the page back, on the list too", !!back && back.status === "active" && shown, { back, shown });

    // §20 FIX-165 item 5 — the same on the screens, with the editor and Settings both open (tests/lib/fix165Pages.js).
    const open = async (at, first) => {
      const c = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
      c.setDefaultTimeout(20000);
      await c.addInitScript(([tk, u, o]) => { localStorage.setItem("npe_token", tk); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
        [login.body.token, JSON.stringify(login.body.user), JSON.stringify(login.body.org)]);
      const p = await c.newPage(); if (first) await first(p);
      await p.goto(APP + at, { waitUntil: "domcontentloaded", timeout: 60000 });
      return p;
    };
    await q(`UPDATE orgs SET legal_name='Harbor Pages Trust Inc.', ein='84-2719305', receipt_address='14 Wharf Street, Salem, MA 01970' WHERE id=$1`, [ORG]);   // the tax line is true, so Publish is offered
    try { await F165.byScreen(open); } catch (e) { ok("§20 the walk finished", false, e.message); } finally { await F165.cleanUp(); }
    try { await F165C.byScreen(open); } catch (e) { ok("§20 the walk finished", false, e.message); } finally { await F165C.cleanUp(); }   // §22: the same on the screens
    // §19 FIX-168 — saving one thing about an event never puts back another. Each screen is opened BEFORE somebody else's
    // save. On main: the note is never kept, a fixed word turns a canceled event back on, and a page taken down comes back.
    {
      const mk = async (n, o = {}) => {
        const e = (await api("POST", "/events", tok, { name: `Lantern Night ${n}`, eventType: "gala", date: "2027-04-10", endDate: "2027-04-11", location: "Town Hall", description: "Supper and lanterns.", capacity: 80, cost: 500, ...o })).body;
        const lv = (await api("POST", `/events/${e.id}/levels`, tok, { kind: "ticket", name: "Free place", price: 0 })).body;
        await api("PUT", `/events/${e.id}`, tok, { publicSlug: `ge1-lantern-${n}` });
        return { id: e.id, slug: `ge1-lantern-${n}`, level: lv.id || (lv.level && lv.level.id) };
      };
      const row = async id => (await q(`SELECT name, date::text AS date, end_date::text AS "end", start_time AS start, location, capacity, status, description, notes, cost::float AS cost, public_slug AS slug, hero_video_url AS film FROM events WHERE id=$1`, [id]))[0];
      // Somebody else's Edit event: the whole form, as every version of Steward has accepted it.
      const { eventEditForm } = await import("../client/src/lib/eventEditForm.js");
      const theirs = async (id, o) => { const r = await api("PUT", `/events/${id}`, tok, { ...eventEditForm((await api("GET", `/events/${id}`, tok)).body), ...o }); ok("§19 setup: somebody else's save lands", r.status === 200, r.body); };
      const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
      const live = async slug => { const r = await fetch(`${BASE}/e/${slug}`, { redirect: "manual" }); return { status: r.status, text: (await r.text()).replace(/<style[\s\S]*?<\/style>|<[^>]+>/g, " ") }; };
      const studio = async id => {
        await page.goto(`${APP}/app/events?event=${id}&edit=page`, { waitUntil: "domcontentloaded" });
        await page.frameLocator('[data-testid="event-page-preview"]').locator("[data-st-edit=description]").first().waitFor({ timeout: 20000 });
      };
      const word = async (k, v) => { const el = page.frameLocator('[data-testid="event-page-preview"]').locator(`[data-st-edit=${k}]`).first(); await el.click(); await el.fill(v); await el.blur(); };
      const saved = async () => {
        await page.getByTestId("event-page-save").click();
        await page.getByTestId("event-page-msg").waitFor({ timeout: 10000 }).catch(() => {});
        return page.getByTestId("event-page-msg").innerText().catch(() => "");
      };
      const open = async id => { await page.goto(`${APP}/app/events?event=${id}`, { waitUntil: "domcontentloaded" }); await page.getByTestId("ev-edit").waitFor({ timeout: 20000 }); };
      const box = page.getByPlaceholder("Event notes, debrief");
      const putDone = () => page.waitForResponse(r => r.request().method() === "PUT" && /\/events\/[^/]+$/.test(r.url()), { timeout: 5000 }).catch(() => null);

      // The notes, on an event with a gift on it (the money sentence is on the event the screen read).
      const n = await mk("notes");
      await q(`INSERT INTO donors (id,org_id,name,created_by,created_by_name) VALUES ('d_ge1lantern',$1,'Ottoline Marsh','system:test','Test')`, [ORG]);
      await api("POST", "/donors/d_ge1lantern/gifts", tok, { amount: "50.00", date: civilDay(), type: "cash", payment_method: "check", eventId: n.id });
      await open(n.id);
      let was = await row(n.id), wait = putDone();
      await box.fill("The caterer was late.\nBook the hall for May."); await box.blur(); await wait;
      ok("§19 a note is saved when she leaves the box, and nothing else moves", same(await row(n.id), { ...was, notes: "The caterer was late.\nBook the hall for May." }), await row(n.id));
      await open(n.id);
      ok("§19 …and is there after a reload", (await box.inputValue()) === "The caterer was late.\nBook the hall for May.", await box.inputValue());
      let sent = 0; const count = r => { if (r.method() === "PUT" && /\/events\//.test(r.url())) sent++; };
      page.on("request", count); await box.click(); await box.blur(); await page.waitForTimeout(500); page.off("request", count);
      ok("§19 clicking into Notes and out again saves nothing", sent === 0, sent);
      await page.route(/\/events\/evt_[^/]+$/, r => (r.request().method() === "PUT" ? r.fulfill({ status: 500, headers: { "access-control-allow-origin": APP, "access-control-allow-credentials": "true" }, contentType: "application/json", body: "{}" }) : r.continue()));
      await box.fill("Words she must not lose."); await box.blur();
      const said = await page.getByTestId("ev-action-error").innerText({ timeout: 5000 }).catch(() => "");
      ok("§19 a note that did not save says so and stays in the box", said === "That did not save." && (await box.inputValue()) === "Words she must not lose.", { said, box: await box.inputValue() });
      await page.unroute(/\/events\/evt_[^/]+$/);
      wait = putDone(); await box.click(); await box.blur(); await wait;
      ok("§19 …and leaving the box again saves it", (await row(n.id)).notes === "Words she must not lose.", await row(n.id));

      // The save has landed; the screen drops the message a moment after. One that never goes is still red.
      await page.getByTestId("ev-action-error").waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
      ok("§19 …and the message goes once it is saved", (await page.getByTestId("ev-action-error").count()) === 0, await page.getByTestId("ev-action-error").count());

      // Leaving the page from the box, still typing in it. On the first build: the browser's Back sent nothing, and a save
      // that failed on the way out took its message and her words with it.
      const EV = /\/events\/evt_[^/]+$/, refuse = r => (r.request().method() === "PUT" ? r.fulfill({ status: 500, headers: { "access-control-allow-origin": APP, "access-control-allow-credentials": "true" }, contentType: "application/json", body: "{}" }) : r.continue());
      const fromList = async name => { await page.goto(`${APP}/app/events`, { waitUntil: "domcontentloaded" }); await page.getByText(name, { exact: true }).first().click(); await box.waitFor({ timeout: 20000 }); };
      const noteIs = async (id, want) => { for (let i = 0; i < 25 && (await row(id)).notes !== want; i++) await page.waitForTimeout(200); return (await row(id)).notes; };
      const w = await mk("walkaway");
      await fromList("Lantern Night walkaway");
      await box.click(); await page.keyboard.type("Typed, then Back."); await page.goBack();
      ok("§19 typed, then the browser's Back: the note is saved", (await noteIs(w.id, "Typed, then Back.")) === "Typed, then Back." && (await box.count()) === 0, { row: (await row(w.id)).notes, box: await box.count() });
      await page.route(EV, refuse); await fromList("Lantern Night walkaway");
      await box.click(); await page.keyboard.press("Control+End"); await page.keyboard.type(" More."); await page.getByRole("button", { name: "← Back" }).click();
      const after = await page.getByTestId("ev-action-error").innerText({ timeout: 5000 }).catch(() => "");
      await page.waitForTimeout(600);
      ok("§19 the save fails as she leaves: the list still says so", after === "That did not save." && (await box.count()) === 0 && (await page.getByTestId("ev-action-error").count()) === 1, after);
      await open(w.id);
      ok("§19 …and her words are in the box when she opens it again, a reload later", (await box.inputValue()) === "Typed, then Back. More.", await box.inputValue());
      await page.unroute(EV); await open(w.id);
      ok("§19 …and they are saved once saving works", (await noteIs(w.id, "Typed, then Back. More.")) === "Typed, then Back. More.", (await row(w.id)).notes);
      // Kept words meet a note somebody wrote since: both are kept.
      await page.route(EV, refuse); await box.fill("Hers."); await box.blur(); await page.getByTestId("ev-action-error").waitFor({ timeout: 5000 }).catch(() => {});
      await page.goto(`${APP}/app/events`, { waitUntil: "domcontentloaded" }); await theirs(w.id, { notes: "Theirs." }); await page.unroute(EV);
      await open(w.id);
      ok("§19 …beside a note somebody else saved since, never over it", (await noteIs(w.id, "Theirs.\n\nHers.")) === "Theirs.\n\nHers." && (await box.inputValue()) === "Theirs.\n\nHers.", { row: (await row(w.id)).notes, box: await box.inputValue() });
      // The save lands but its answer never comes: what she typed after it goes on from that note, not under it. The page
      // goes as a closed tab does, with nothing run on the way out.
      const lost = async r => { if (r.request().method() !== "PUT") return r.continue(); await r.fetch(); return r.abort(); };
      const gone = async () => { await page.goto("about:blank"); await page.unroute(EV); };
      const l = await mk("lost"); await open(l.id); await page.route(EV, lost);
      await box.fill("One."); await box.blur(); await page.getByTestId("ev-action-error").waitFor({ timeout: 5000 }).catch(() => {});
      await box.click(); await page.keyboard.press("Control+End"); await page.keyboard.type(" Two."); await gone(); await open(l.id);
      ok("§19 a save that landed with no answer, then more typed: the note is there once", (await noteIs(l.id, "One. Two.")) === "One. Two." && (await box.inputValue()) === "One. Two.", { row: (await row(l.id)).notes, box: await box.inputValue() });
      // …and a colleague who cuts the note short isn't undone: with nothing known to have landed, both are kept.
      await page.route(EV, refuse); await box.fill("One. Two. Three."); await box.blur(); await page.waitForTimeout(400); await gone();
      await theirs(l.id, { notes: "One." }); await open(l.id);
      ok("§19 …but a note somebody else cut short stays as they left it, with hers under it", (await noteIs(l.id, "One.\n\nOne. Two. Three.")) === "One.\n\nOne. Two. Three.", (await row(l.id)).notes);
      // Words found saved when the event opens are not kept any longer, so they can't come back over a later rewrite.
      const f = await mk("found"); await open(f.id); await page.route(EV, lost);
      await box.fill("Mine."); await box.blur(); await noteIs(f.id, "Mine."); await page.waitForTimeout(400); await gone();
      await open(f.id); await page.waitForTimeout(400); await gone();
      await theirs(f.id, { notes: "Rewritten." }); await open(f.id); await page.waitForTimeout(800);
      ok("§19 words already saved don't come back after somebody else rewrites the note", (await row(f.id)).notes === "Rewritten." && (await box.inputValue()) === "Rewritten.", { row: (await row(f.id)).notes, box: await box.inputValue() });
      // She takes her unsaved words out again: the box shows the note that is saved.
      const b = await mk("blank"); await open(b.id); await page.route(EV, refuse);
      await box.fill("Mine."); await box.blur(); await page.getByTestId("ev-action-error").waitFor({ timeout: 5000 }).catch(() => {});
      await theirs(b.id, { notes: "Their note." }); await page.unroute(EV);
      await page.getByText("Edit page").first().click(); await page.getByTestId("event-page-studio").waitFor(); await page.waitForTimeout(500);
      await page.getByRole("button", { name: /Event$/ }).first().click(); await page.getByTestId("event-page-studio").waitFor({ state: "detached" }); await page.waitForTimeout(800);
      const kept = await box.inputValue(); await box.fill(""); await box.blur(); await page.waitForTimeout(500);
      ok("§19 her unsaved words taken out again: the box shows the saved note, and it stays saved", kept === "Mine." && (await box.inputValue()) === "Their note." && (await row(b.id)).notes === "Their note.", { kept, box: await box.inputValue(), row: (await row(b.id)).notes });

      // Somebody else writes a note while hers sits untouched; Edit event then shows her the newer event.
      await open(n.id);
      await theirs(n.id, { notes: "The newer note.", status: "cancelled", date: "2027-05-08", endDate: "2027-05-08" });
      was = await row(n.id);
      await page.getByTestId("ev-edit").click();
      wait = putDone(); await page.getByTestId("ev-edit-cost").fill("650"); await page.getByRole("button", { name: "Save Changes" }).click(); await wait;
      ok("§19 Edit event, open on the older event, changes only the cost", same(await row(n.id), { ...was, cost: 650 }), await row(n.id));
      await page.waitForFunction(() => [...document.querySelectorAll("textarea")].some(t => t.value === "The newer note."), null, { timeout: 5000 }).catch(() => {});
      await box.click(); await box.blur(); await page.waitForTimeout(500);
      ok("§19 …and the Notes box shows the newer note, so clicking through it puts nothing back", (await box.inputValue()) === "The newer note." && (await row(n.id)).notes === "The newer note.", { box: await box.inputValue(), row: (await row(n.id)).notes });

      // The page editor, open since before each of these.
      const m = await mk("moved"); await studio(m.id);
      await theirs(m.id, { date: "2027-05-08", endDate: "2027-05-08", location: "Garden Hall", capacity: 40 });
      was = await row(m.id); await word("description", "Supper, lanterns and song.");
      let msg = await saved(), pg = await live(m.slug);
      ok("§19 the event was moved: a fixed word keeps the new date, place and places", same(await row(m.id), { ...was, description: "Supper, lanterns and song." }), await row(m.id));
      ok("§19 …and the public page says so", pg.status === 200 && /May 8/.test(pg.text) && !/April 1[01]/.test(pg.text) && /Supper, lanterns and song/.test(pg.text) && msg === "Saved. The page shows it now.", { msg, status: pg.status });

      const c = await mk("canceled"); await studio(c.id);
      await theirs(c.id, { status: "cancelled" });
      was = await row(c.id); await word("description", "Supper, lanterns and song.");
      msg = await saved(); pg = await live(c.slug);
      ok("§19 the event was canceled: a fixed word leaves it canceled, and its page down", same(await row(c.id), { ...was, description: "Supper, lanterns and song." }) && pg.status === 404, { row: await row(c.id), page: pg.status });
      ok("§19 …and it never says the page shows it", msg === "Saved.", msg);
      const reg = await fetch(`${BASE}/e/${c.slug}/checkout`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ levelId: c.level, quantity: 1, name: "Test Guest", email: "guest.ge1@example.org", items: [{ levelId: c.level, quantity: 1 }] }) });
      const [g] = await q(`SELECT COUNT(*)::int AS n FROM event_attendees WHERE event_id=$1`, [c.id]);
      ok("§19 …and nobody can register for it", !!c.level && reg.status === 404 && g.n === 0, { status: reg.status, guests: g.n });

      const d = await mk("down"); await studio(d.id);
      await theirs(d.id, { publicSlug: "" });
      was = await row(d.id); await page.getByTestId("event-start-time").fill("18:30"); msg = await saved();
      ok("§19 the page was taken down: a new start time leaves it down", same(await row(d.id), { ...was, start: "18:30" }) && (await live(d.slug)).status === 404 && msg === "Saved.", { msg, row: await row(d.id) });

      // A click is not a change. The editor tidies stray line ends as it reads the page, so a click alone used to count.
      const k = await mk("clicked", { name: "Lantern  Night clicked", description: " Supper.\n\n\n\nMusic.\n" }); await studio(k.id);
      await theirs(k.id, { name: "Their gala", description: "Their words." });
      was = await row(k.id);
      for (const f of ["name", "description"]) { const el = page.frameLocator('[data-testid="event-page-preview"]').locator(`[data-st-edit=${f}]`).first(); await el.click(); await el.blur(); }
      const calm = !/Unsaved changes/.test(await page.getByTestId("event-page-studio").innerText());
      await page.getByTestId("event-start-time").fill("18:30"); await saved();
      ok("§19 a click in the name and the description, nothing typed, changes neither", calm && same(await row(k.id), { ...was, start: "18:30" }), { calm, row: await row(k.id) });

      const s = await mk("dragged", { endDate: null }); await studio(s.id);
      await api("PATCH", `/events/${s.id}/schedule`, tok, { date: "2027-05-08", startTime: "17:00", endTime: "20:00" });
      was = await row(s.id); await page.getByTestId("rail-film").or(page.getByText("Film", { exact: true })).first().click(); await page.getByTestId("event-video").fill("https://vimeo.com/76979871"); await saved();
      ok("§19 the event was dragged on the calendar: a new film keeps its day and time", same(await row(s.id), { ...was, film: (await row(s.id)).film }) && /76979871/.test((await row(s.id)).film || ""), await row(s.id));

      // Alone, in one tab: the page editor, then Edit event, which opens on what she just saved.
      const o = await mk("alone"); await studio(o.id);
      await word("name", "Lantern Supper"); await saved(); await word("description", "Two saves in a row."); await saved();
      await page.getByRole("button", { name: /Event$/ }).first().click();
      await page.getByTestId("event-page-studio").waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
      await page.waitForFunction(() => /Lantern Supper/.test((document.querySelector('[data-testid="event-detail"]') || {}).innerText || ""), null, { timeout: 5000 }).catch(() => {});
      await page.getByTestId("ev-edit").click();
      const shows = await page.getByTestId("ev-edit-name").inputValue();
      wait = putDone(); await page.getByTestId("ev-edit-location").fill("The boathouse"); await page.getByRole("button", { name: "Save Changes" }).click(); await wait;
      const end = await row(o.id);
      ok("§19 alone: the page editor, then Edit event, and every change is kept", shows === "Lantern Supper" && end.name === "Lantern Supper" && end.description === "Two saves in a row." && end.location === "The boathouse" && end.slug === o.slug, { shows, end });

      // The event screen in Fundraising is read again when its page editor closes.
      await page.goto(`${APP}/app/fundraising?fr=events&event=${o.id}`, { waitUntil: "domcontentloaded" });
      await page.getByText("Edit page").first().click();
      await page.frameLocator('[data-testid="event-page-preview"]').locator("[data-st-edit=name]").first().waitFor({ timeout: 20000 });
      await word("name", "Lantern Dinner"); await saved(); await page.getByRole("button", { name: /Event$/ }).first().click();
      const headed = await page.waitForFunction(() => /Lantern Dinner/.test((document.querySelector('[data-testid="event-detail-head"]') || {}).innerText || ""), null, { timeout: 5000 }).then(() => true, () => false);
      ok("§19 the event screen in Fundraising shows the new name when the editor closes", headed, await page.getByTestId("event-detail-head").innerText().catch(() => ""));
    }
    await browser.close();
  }

  summary();
  await closeDb();
})().catch(async e => { console.error(e); ok("suite ran", false, e.message); summary(); await closeDb(); });
