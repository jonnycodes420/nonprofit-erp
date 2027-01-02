// GIVE-3 — THE ONE TEST. The giving page a donor opens is the page the editor
// guards: INV-25 (docs/INVARIANTS.md)
// showed, it takes a real (test-mode) gift through the one gift path in every
// layout, and the two numbers a stranger reads on it are true: the goal bar
// is the campaign's own total, and the trust panel states only what the org's
// record holds.
//
// It earns its place under CLAUDE.md's one-test rule because this page is
// money and donor trust at once: a preview that drifted from the live page is
// how half-typed words and amounts reach somebody holding a card (21 Oct: the
// preview drew a stand-in, not the page), a goal bar that does not foot is a
// public number nobody can check, and a trust line the org cannot back
// ("tax-deductible" with no EIN) is a claim made in its name.
//
// ── WHAT WOULD MAKE IT FAIL (the guard-must-be-able-to-fail rule) ──────────
//   1. Draw the editor preview from anything but the page's own component and
//      payload (the old FormPreview) → §5 markup comparison goes red.
//   2. Let the draft reach the public payload before Publish → §1 goes red.
//   3. Count the page's gifts, or ignore the campaign's dates → §3 goes red.
//   4. Show a trust line the record does not hold, or ignore "hide" → §2 red.
//   5. Drop giving_page_id on the way to recordGift → §4 goes red.
//   6. Crop the logo (object-fit cover) in the editor or on the page → §6 red.
//   7. POLISH-3: the org's own Donation form (/give/<org>, `?form=org` in the
//      editor) drew a stand-in (logo, name, amount buttons) and the Design
//      header image reached neither the preview nor a giving page. Now the
//      org form is the same page in the Story layout (no layout chosen: Story),
//      the header image shows with its focus and crop, and the preview's
//      markup equals the live page's → §7. Red on main: no preview route, no
//      real page in the org form, no header image.
//   8. EDITOR-1: the editor is the one shell with ONE preview at a time; the
//      headline is typed in the page and saves as the draft. Its editing
//      affordances are marked data-editor-*, and with them out the preview is
//      still the live page byte for byte → §5/§7. Planted: an editor-only
//      element left unmarked turns §5's markup comparison red.
//   9. DONOR-1: every line a look prints is true, on every look → §9. Planted
//      and watched go red: the EIN line printed with no real EIN (a placeholder
//      EIN, or the taxReady gate dropped from pageTruth); the fee rounded on
//      its own instead of through grossUpCents (the button's total and the
//      charge part by a cent); a #FFFF00 button left as she set it on a light
//      look (unreadable). Each line is asserted with its setting and without.
//  10. HOTFIX-FEE: the cover-the-fee box starts as the org set it, unchecked
//      unless she says otherwise, on every form that takes a gift → §10. Red
//      on main (28fa45cac): all four looks and the fundraiser's page loaded it
//      checked, so the button read $52.00 for a $50 gift and Stripe was asked
//      for it. Re-plant by seeding any form's box from truth.fee.
//  11. DONOR-4 item 2: every page made before DONOR-1 (Classic) is drawn as the
//      one giving form, in Evening, with its own amounts, fund and goal; nothing
//      is written to move it; a gift through the form's fields is recorded once
//      by recordGift on the page's fund, with the fee as the org set it → §12.
//      Planted and watched go red: the payload's fundId dropped for a moved
//      page; Classic left as Classic (no renderLook).
//  12. FIX-299: LookPage handed no blocks, so what she adds never reaches a
//      donor → §13 red on every look, and §5's band. (Red on main, Dec 29.)
//  13. FIX-247: one opening of a one-tap link is one payment, and only a refusal is called one → §14 (tests/lib/oneTapChecks.js).
// On main the whole suite is red: the preview route, the design field and the
// layouts do not exist. 1, 3 and 6 were planted and watched go red.
//
// Runs against the scratch server + scratch Postgres, never production.
const fs = require("fs");
const path = require("path");
const http = require("http");
const bcrypt = require("bcryptjs");
const Stripe = require("stripe");
const { BASE, ok, summary, api, q, closeDb, browserLegOrSkip, STRIPE_MOCK_PORT, civilToday, civilPlusDays } = require("./helpers");

const ORG = "org_give3", SLUG = "give3-harbor-test", ACCT = "acct_give3test";
const ROOT = path.join(__dirname, "..");
const { DIST } = require("./lib/dist");   // CI-2: this shard's dist
const APP = process.env.APP_URL || "http://localhost:4173";
const PW = path.join(process.env.PLAYWRIGHT_DIR || (process.env.HOME + "/steward-qa"), "node_modules", "playwright");
const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest";
const stripeLib = new Stripe("sk_test_dummy");
const PAGES = { story: "gp_give3story", simple: "gp_give3simple", campaign: "gp_give3camp" };
const cents = v => Math.round((Number(v) || 0) * 100);
const ONE_TAP = require("./lib/oneTapChecks");   // FIX-247
const QUIET = require("./lib/stripeQuietChecks");   // FIX-247, part 2

// The Stripe mock: what the server ASKED Stripe for is the honest record of
// the metadata the gift will carry back.
const seen = [];
function startStripeMock(port = STRIPE_MOCK_PORT) {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      let b = ""; req.on("data", c => b += c);
      req.on("end", () => {
        if (QUIET.opening(req, res, b)) return;
        if (/^acct_quiet/.test(req.headers["stripe-account"] || "")) return QUIET.stripe(req, res, b);
        if (/\/v1\/payment_intents/.test(req.url)) return ONE_TAP.stripe(req, res, b);
        res.setHeader("Content-Type", "application/json");
        if (/\/v1\/checkout\/sessions/.test(req.url) && req.method === "POST") {
          const p = new URLSearchParams(b);
          const id = "cs_test_" + Math.random().toString(36).slice(2, 12);
          const md = {};
          for (const [k, v] of p.entries()) { const m = /^payment_intent_data\[metadata\]\[(.+)\]$/.exec(k); if (m) md[m[1]] = v; }
          seen.push({ id, metadata: md, amount: Number(p.get("line_items[0][price_data][unit_amount]")) });
          res.end(JSON.stringify({ id, object: "checkout.session", url: "https://checkout.stripe.test/" + id }));
          return;
        }
        res.end(JSON.stringify({ ok: true }));
      });
    });
    srv.on("error", () => resolve(null));
    srv.listen(port, () => resolve(srv));
  });
}
async function fire(evt) {
  const payload = JSON.stringify(evt);
  const header = stripeLib.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
  const r = await fetch(BASE + "/stripe/webhook", { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": header }, body: payload });
  return r.status;
}

async function reset() {
  const CHILD = ["grants", "giving_page_versions", "gift_starts", "gift_soft_credits", "p2p_teams", "peer_fundraisers", "form_events", "giving_pages", "events",
    "receipts", "fin_audit_log", "fin_transactions", "ledger_post_batches", "gifts", "interactions", "tasks", "threads", "portal_settings", "asset_pointer_history", "portal_assets", "portal_magic_links"];
  for (const t of CHILD) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
  for (const t of ["donors", "campaigns", "fin_funds", "accounts", "users"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).catch(() => {});
  // A legal name but NO EIN, and no contact email: the trust panel may say who
  // the org is and that Stripe takes the card, and must not say "tax-deductible".
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,stripe_account_id,stripe_connected,
                             cover_fees_enabled,legal_name,receipt_address)
           VALUES ($1,'Give3 Harbor Trust',$2,1,'active','growth','America/New_York',$3,true,false,'Give3 Harbor Trust, Inc.','4 Pier Road, Salem, MA 01970')`, [ORG, SLUG, ACCT]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_give3',$1,'give3@example.org',$2,'Give Admin','admin')`,
    [ORG, bcrypt.hashSync("demo1234", 10)]);
  await q(`INSERT INTO accounts (id,org_id,code,name,type,subtype) VALUES ('acc_give3',$1,'4010','Individual Contributions','revenue','contributions')`, [ORG]);
  const today = civilToday();
  await q(`INSERT INTO campaigns (id,org_id,name,goal_amount,start_date,end_date,created_by,created_by_name)
           VALUES ('camp_give3',$1,'Give3 Boathouse',10000,$2::date,$3::date,'system:test','Test')`, [ORG, civilPlusDays(-30), civilPlusDays(20)]);
  await q(`INSERT INTO donors (id,org_id,name,email,status) VALUES ('d_give3a',$1,'Ada Shore','ada@give3.test','active'),('d_give3b',$1,'Ben Shore','ben@give3.test','active')`, [ORG]);
  // Two gifts inside the campaign's dates and one before it began: the bar is
  // $750 from two people, never $1,750.
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,campaign_id,type,created_by,created_by_name) VALUES
           ('g_give3_in1',$1,'d_give3a',500,$2,'camp_give3','one-time','system:test','Test'),
           ('g_give3_in2',$1,'d_give3b',250,$3,'camp_give3','one-time','system:test','Test'),
           ('g_give3_out',$1,'d_give3b',1000,$4,'camp_give3','one-time','system:test','Test')`,
    [ORG, civilPlusDays(-10), civilPlusDays(-2), civilPlusDays(-60)]);
  const page = (id, slug, title, story, extra = "") => q(
    `INSERT INTO giving_pages (id,org_id,slug,title,story,status,created_by,created_by_name${extra ? "," + extra.split("=")[0] : ""})
     VALUES ($1,$2,$3,$4,$5,'active','system:test','Test'${extra ? ",'" + extra.split("=")[1] + "'" : ""})`, [id, ORG, slug, title, story]);
  await page(PAGES.story, "story-page", "Paddle with us", "One.\n\nTwo.\n\nThree, the part behind Read more.");
  await page(PAGES.simple, "simple-page", "Give today", "");
  await page(PAGES.campaign, "campaign-page", "Build the boathouse", "A new home for the boats.", "campaign_id=camp_give3");
}

(async () => {
  const mock = await startStripeMock();
  await reset();
  const D = await import("../shared/givingPageDesign.js");
  const login = await api("POST", "/auth/login", null, { email: "give3@example.org", password: "demo1234" });
  const TOK = login.body && login.body.token;
  ok("§0 the fixture admin signs in", !!TOK, login.status);
  const pub = slug => api("GET", `/org/${SLUG}/giving-page/${slug}/public`, null);
  const prev = id => api("GET", `/giving-pages/${id}/page/preview`, TOK);
  const setDraft = (id, settings) => api("PUT", `/giving-pages/${id}/page/settings`, TOK, { settings });
  const publish = id => api("POST", `/giving-pages/${id}/page/publish`, TOK, {});

  // ── §1 · the preview is the page's own payload, and a draft stays a draft ──
  console.log("\n— §1 · one payload for the page and its preview —");
  let p0 = await pub("story-page"), v0 = await prev(PAGES.story);
  ok("§1 with no draft, preview and public payload are identical", v0.status === 200 && JSON.stringify(v0.body) === JSON.stringify(p0.body), { status: v0.status });
  const d1 = await setDraft(PAGES.story, { title: "A promise kept", design: { layout: "story", impact: { 5000: "buys a week of paddles." } } });
  ok("§1 a draft saves", d1.status === 200, d1.body);
  const p1 = await pub("story-page"), v1 = await prev(PAGES.story);
  ok("§1 the public page does not show the draft headline", p1.body.givingPage.title === "Paddle with us");
  ok("§1 the preview does", v1.body.givingPage.title === "A promise kept" && v1.body.givingPage.design.layout === "story");
  await publish(PAGES.story);
  const p2 = await pub("story-page"), v2 = await prev(PAGES.story);
  ok("§1 after Publish the public payload is exactly what the preview drew", JSON.stringify(p2.body) === JSON.stringify(v1.body)
    && JSON.stringify(p2.body) === JSON.stringify(v2.body));
  ok("§1 the impact line went live", D.impactFor(p2.body.givingPage.design, 5000) === "buys a week of paddles.");
  for (const [k, id] of Object.entries({ simple: PAGES.simple, campaign: PAGES.campaign })) {
    await setDraft(id, { design: { layout: k } }); await publish(id);
  }

  // ── §2 · the trust panel states only what the record holds ──────────────
  console.log("\n— §2 · the trust panel —");
  const facts = p2.body.org.facts;
  ok("§2 the page carries the org's own facts", facts && facts.legalName === "Give3 Harbor Trust, Inc." && facts.ein === "" && facts.stripe === true, facts);
  const keys = D.trustLines(facts, p2.body.givingPage.design).map(l => l.key);
  ok("§2 no EIN: no tax-deductible line and no EIN; no email: no contact line", JSON.stringify(keys) === JSON.stringify(["stripe", "legal", "privacy"]), keys);
  ok("§2 the legal line is the legal name alone", D.trustLines(facts, {}).find(l => l.key === "legal").text === "Give3 Harbor Trust, Inc.");
  await setDraft(PAGES.simple, { design: { hide: ["legal"], ways: { check: true, daf: true } } }); await publish(PAGES.simple);
  const ps = await pub("simple-page");
  ok("§2 a hidden line is gone", JSON.stringify(D.trustLines(ps.body.org.facts, ps.body.givingPage.design).map(l => l.key)) === JSON.stringify(["stripe", "privacy"]));
  const ways = D.waysLines(ps.body.org.facts, ps.body.givingPage.design).map(w => w.key);
  ok("§2 a donor-advised fund line needs an EIN; the check line has its address", JSON.stringify(ways) === JSON.stringify(["check"]), ways);

  // ── §3 · the campaign page's goal bar is the campaign's total ───────────
  console.log("\n— §3 · the goal bar foots —");
  const pc = await pub("campaign-page");
  const camps = await api("GET", "/fundraising/campaigns", TOK);
  const fr = (Array.isArray(camps.body) ? camps.body : []).find(c => c.id === "camp_give3");
  const totals = (await require("../server/numbers/screenTotals").campaignGiftTotals((sql, params) => q(sql.replace(/\?/g, (() => { let i = 0; return () => "$" + (++i); })()), params), ORG)).find(r => r.cid === "camp_give3");
  ok("§3 the bar shows $750: the two gifts inside the campaign's dates", cents(pc.body.givingPage.campaignRaised) === 75000, pc.body.givingPage.campaignRaised);
  ok("§3 it equals NUMBERS-1's campaign total", totals && cents(totals.raised) === cents(pc.body.givingPage.campaignRaised), totals);
  ok("§3 and the Fundraising screen's raised", fr && cents(fr.raised) === cents(pc.body.givingPage.campaignRaised), fr && fr.raised);
  ok("§3 two donors, and days left counted to the end date", pc.body.givingPage.campaignDonors === 2 && pc.body.givingPage.campaignDaysLeft === 20, pc.body.givingPage);

  // ── §4 · each layout takes a test-mode gift that lands through recordGift ─
  console.log("\n— §4 · a gift through every layout —");
  ok("§4 the Stripe mock is listening", !!mock);
  let n = 0;
  for (const [layout, slug] of [["story", "story-page"], ["simple", "simple-page"], ["campaign", "campaign-page"]]) {
    const page = (await pub(slug)).body.givingPage;
    ok(`§4 ${layout}: the page opens in its layout`, D.layoutFor(page.design, page) === layout);
    const before = seen.length;
    const r = await fetch(`${BASE}/donate/${SLUG}`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amount: 40, frequency: "one-time", firstName: "Cora", lastName: "Layout" + layout, email: `cora.${layout}@give3.test`, givingPageId: page.id }) });
    const body = await r.json().catch(() => ({}));
    const asked = seen[before];
    ok(`§4 ${layout}: the form sends the donor to Stripe on the org's own account`, r.ok && /checkout\.stripe\.test/.test(body.url || "") && asked && asked.metadata.giving_page_id === page.id, { status: r.status, body, asked });
    const pi = "pi_give3_" + layout + "_" + Math.random().toString(36).slice(2, 10);
    const st = await fire({ id: "evt_" + pi, type: "payment_intent.succeeded", account: ACCT,
      data: { object: { id: pi, amount_received: 4000, receipt_email: `cora.${layout}@give3.test`, metadata: { ...(asked ? asked.metadata : {}), donor_name: "Cora Layout" + layout } } } });
    await new Promise(res => setTimeout(res, 400));
    const [g] = await q(`SELECT id, amount::float AS amount, giving_page_id, campaign_id FROM gifts WHERE org_id=$1 AND stripe_payment_id=$2`, [ORG, pi]);
    const [tl] = g ? await q(`SELECT id FROM interactions WHERE org_id=$1 AND gift_id=$2`, [ORG, g.id]) : [null];
    ok(`§4 ${layout}: one gift on this page, with its timeline line (recordGift)`, st === 200 && g && g.amount === 40 && g.giving_page_id === page.id && !!tl, { st, g });
    if (layout === "campaign") {
      const after = (await pub("campaign-page")).body.givingPage;
      ok("§4 the campaign gift moves the bar by its amount", cents(after.campaignRaised) === 75000 + 4000, after.campaignRaised);
    }
    n++;
  }

  await ONE_TAP.server(ORG, SLUG);   // §14 · FIX-247
  await QUIET.server();              // §15 · FIX-247, part 2

  // ── §12 · DONOR-4 item 2: every page made before DONOR-1 is the one form ──
  // The three fixture pages never chose a look (Classic). They are drawn in the
  // one giving form's look with their own amounts, fund and goal, nothing is
  // written to move them, and a gift through the form's own fields is recorded
  // once by recordGift, on the page's fund, with the fee as the org set it.
  console.log("\n— §12 · the pages made before DONOR-1 move onto the one form —");
  {
    const L = await import("../shared/looks.js");
    const LT = await import("../shared/lookTruth.js");
    await q(`INSERT INTO fin_funds (id,org_id,name,public_name) VALUES ('fund_give3_boats',$1,'Boat Fund','Boat Fund') ON CONFLICT DO NOTHING`, [ORG]);
    await q(`UPDATE giving_pages SET fund_id='fund_give3_boats', goal_amount=5000, show_goal=true,
               form_config=jsonb_build_object('amountsCents', jsonb_build_array(3500,7000,14000), 'designation', jsonb_build_object('mode','fixed','fundId','fund_give3_boats'))
             WHERE id=$1 AND org_id=$2`, [PAGES.simple, ORG]);
    await q(`UPDATE orgs SET cover_fees_enabled=true, cover_fees_start_checked=true WHERE id=$1`, [ORG]);
    for (const [id, slug] of [[PAGES.story, "story-page"], [PAGES.simple, "simple-page"], [PAGES.campaign, "campaign-page"]]) {
      const [row] = await q(`SELECT design->>'look' AS look FROM giving_pages WHERE id=$1`, [id]);
      const gp = (await pub(slug)).body.givingPage || {};
      ok(`§12 ${slug}: never chose a look, and is drawn in the one form (${L.ONE_FORM_LOOK}) with its stored look untouched`,
        gp.look && gp.look.key === L.ONE_FORM_LOOK && gp.look.chosen === "classic" && !!gp.look.tokens && (row.look == null || row.look === "classic"), { look: gp.look && gp.look.key, stored: row.look });
      ok(`§12 ${slug}: every section has its photo (the top, the story, the tiles, the quote)`, !!(gp.look && gp.look.hero && gp.look.photos.length >= 4), gp.look && gp.look.photos.length);
    }
    const gp = (await pub("simple-page")).body.givingPage;
    const amounts = gp.form && gp.form.amount ? gp.form.amount.amountsCents : null;
    ok("§12 the moved page keeps its amounts", JSON.stringify(amounts) === JSON.stringify([3500, 7000, 14000]), amounts);
    ok("§12 the moved page keeps its fund", gp.fundId === "fund_give3_boats" && gp.fundName === "Boat Fund", { fundId: gp.fundId, fundName: gp.fundName });
    ok("§12 the moved page keeps its goal, and the bar says so", !!(gp.look.truth.bar && gp.look.truth.bar.goal === 5000), gp.look.truth.bar);
    ok("§12 the fee box starts the way the org set it (checked)", !!(gp.look.truth.fee && gp.look.truth.fee.startChecked === true), gp.look.truth.fee);
    // Exactly what LookForm sends for $70 with the box as it starts.
    const want = LT.lookTotalCents(7000, gp.look.truth, true);
    const before = seen.length;
    const r = await fetch(`${BASE}/donate/${SLUG}`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amount: 70, frequency: "once", fundId: "", firstName: "Dora", lastName: "Moved", email: "dora.moved@give3.test", coverFees: true, givingPageId: gp.id }) });
    const asked = seen[before];
    ok("§12 Stripe is asked for the button's total, the fee as the org set it", r.ok && asked && asked.amount === want && want > 7000, { status: r.status, asked: asked && asked.amount, want });
    ok("§12 the page's fund rides to Stripe", !!(asked && asked.metadata.fund_id === "fund_give3_boats"), asked && asked.metadata);
    const pi = "pi_give3_moved_" + Math.random().toString(36).slice(2, 10);
    const evt = { id: "evt_" + pi, type: "payment_intent.succeeded", account: ACCT,
      data: { object: { id: pi, amount_received: want, receipt_email: "dora.moved@give3.test", metadata: { ...(asked ? asked.metadata : {}), donor_name: "Dora Moved" } } } };
    const st = await fire(evt);
    await fire(evt);   // Stripe retries: still one gift
    await new Promise(res => setTimeout(res, 400));
    const gifts = await q(`SELECT id, amount::float AS amount, fund_id, giving_page_id FROM gifts WHERE org_id=$1 AND stripe_payment_id=$2`, [ORG, pi]);
    const [tl] = gifts[0] ? await q(`SELECT id FROM interactions WHERE org_id=$1 AND gift_id=$2`, [ORG, gifts[0].id]) : [null];
    ok("§12 one gift, recorded by recordGift (its timeline line), on the page and its fund, for the amount charged",
      st === 200 && gifts.length === 1 && cents(gifts[0].amount) === want && gifts[0].fund_id === "fund_give3_boats" && gifts[0].giving_page_id === gp.id && !!tl, { st, gifts });
    // A page from before the form's designation existed names its fund on the row only: its gift still lands there.
    await q(`UPDATE giving_pages SET form_config=jsonb_build_object('amountsCents', jsonb_build_array(3500,7000,14000)) WHERE id=$1 AND org_id=$2`, [PAGES.simple, ORG]);
    const n2 = seen.length;
    const r2 = await fetch(`${BASE}/donate/${SLUG}`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amount: 35, frequency: "once", fundId: "", firstName: "Ola", lastName: "Moved", email: "ola.moved@give3.test", coverFees: false, givingPageId: gp.id }) });
    const asked2 = seen[n2];
    const pi2 = "pi_give3_rowfund_" + Math.random().toString(36).slice(2, 10);
    const st2 = asked2 ? await fire({ id: "evt_" + pi2, type: "payment_intent.succeeded", account: ACCT,
      data: { object: { id: pi2, amount_received: asked2.amount, receipt_email: "ola.moved@give3.test", metadata: { ...asked2.metadata, donor_name: "Ola Moved" } } } }) : 0;
    await new Promise(res => setTimeout(res, 400));
    const g2 = await q(`SELECT fund_id, amount::float AS amount FROM gifts WHERE org_id=$1 AND stripe_payment_id=$2`, [ORG, pi2]);
    ok("§12 a page whose fund is on its row only: the gift lands once, on that fund, with no fee when the box is left off",
      r2.ok && st2 === 200 && g2.length === 1 && g2[0].fund_id === "fund_give3_boats" && cents(g2[0].amount) === 3500 && asked2.metadata.fund_id === "fund_give3_boats", { status: r2.status, g2, meta: asked2 && asked2.metadata.fund_id });
    // Put the fixture back as the later sections expect it: no fee coverage, the simple page plain.
    await q(`UPDATE giving_pages SET fund_id=NULL, goal_amount=NULL, show_goal=true, form_config=NULL WHERE id=$1 AND org_id=$2`, [PAGES.simple, ORG]);
    await q(`UPDATE orgs SET cover_fees_enabled=false, cover_fees_start_checked=false WHERE id=$1`, [ORG]);
  }

  // ── §5/§6 · the browser: the editor draws the page itself ───────────────
  const why = (() => {
    if (!fs.existsSync(path.join(DIST, "assets"))) return "client/dist not built";
    const apiHost = (process.env.BASE || "http://localhost:5601").replace(/^https?:\/\//, "");
    const js = fs.readdirSync(path.join(DIST, "assets")).filter(f => f.endsWith(".js"));
    if (!js.some(f => fs.readFileSync(path.join(DIST, "assets", f), "utf8").includes(apiHost))) return "client/dist not built against the local API";
    try { require(PW); } catch { return "Playwright not found (set PLAYWRIGHT_DIR)"; }
    return null;
  })();
  if (!browserLegOrSkip(why, "(browser leg)")) {
    // A wide logo (4:1). Cropped to a square it would lose three quarters.
    const sharp = require("sharp");
    const png = await sharp({ create: { width: 800, height: 200, channels: 3, background: { r: 31, g: 78, b: 95 } } }).png().toBuffer();
    const lg = await api("PUT", "/portal-settings", TOK, { logoData: "data:image/png;base64," + png.toString("base64"), primaryColor: "#1F4E5F" });
    ok("§6 the wide logo saves", lg.status === 200, lg.status);

    // FIX-299: the story page carries a block of its own, so §5 compares the band the blocks are drawn in too.
    const setBlocks = async (id, widgets) => { const d = await api("PUT", `/giving-pages/${id}/page/draft`, TOK, { widgets }); const u = await publish(id); return d.status === 200 && u.status === 200; };
    const noBlocks = id => q(`UPDATE giving_pages SET draft=NULL, published=NULL WHERE id=$1 AND org_id=$2`, [id, ORG]);
    ok("§13 a block saves and publishes on a page that never chose a look", await setBlocks(PAGES.story, [{ type: "faq", items: [{ q: "Do you lend boats?", a: "Yes, on Saturdays." }] }]));

    const { chromium } = require(PW);
    const browser = await chromium.launch();
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
    await ctx.addInitScript(([tk, u, o]) => { localStorage.setItem("npe_token", tk); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
      [TOK, JSON.stringify(login.body.user), JSON.stringify(login.body.org)]);
    const page = await ctx.newPage();
    // EDITOR-1: the editor shows ONE preview at a time (Phone or Desktop), and
    // the page in it carries the editing affordances (the headline and story
    // typed in place, the photo's tools, a block's handles). Those are marked
    // data-editor-only / data-editor-wrap / data-inline; with them taken out,
    // and the typed-in-place headline and story compared by their words, the
    // rest of the preview is the live page byte for byte.
    // DONOR-4: the page is drawn in its look (Classic pages in the one form's look). What a
    // donor meets, compared between the editor's preview and the live page: the look, every
    // section in order, the amounts and the give button's words.
    const norm = (sel) => page.evaluate(s => { const el = document.querySelector(s); if (!el) return null;
      return JSON.stringify({ look: el.getAttribute("data-look"), secs: [...el.querySelectorAll("[data-testid^=look-]")].map(n => n.getAttribute("data-testid")).filter(t => !/^look-(cta|mark|wordmark)$/.test(t)),
        amts: [...el.querySelectorAll(".lk-amt")].map(b => b.innerText.split("\n")[0]), give: (el.querySelector("[data-testid=look-give]") || {}).innerText }); }, sel);
    const liveNorm = (pg) => pg.evaluate(() => { const el = document.querySelector('[data-testid="giving-page"]'); if (!el) return null;
      return JSON.stringify({ look: el.getAttribute("data-look"), secs: [...el.querySelectorAll("[data-testid^=look-]")].map(n => n.getAttribute("data-testid")).filter(t => !/^look-(cta|mark|wordmark)$/.test(t)),
        amts: [...el.querySelectorAll(".lk-amt")].map(b => b.innerText.split("\n")[0]), give: (el.querySelector("[data-testid=look-give]") || {}).innerText }); });
    // POLISH-3/EDITOR-1: the org's own Donation form is still the Classic page (no look), compared byte for byte.
    const normClassic = (sel, editor) => page.evaluate(([s, ed]) => {
      const el = document.querySelector(s); if (!el) return null;
      const c = el.cloneNode(true);
      c.querySelectorAll("[data-editor-only]").forEach(n => n.remove());
      c.querySelectorAll("[data-editor-wrap]").forEach(w => { const inner = w.querySelector("[data-editor-node]"); w.replaceWith(...(inner ? [...inner.childNodes] : [])); });
      c.querySelectorAll(ed ? "[data-inline]" : "h1.g3-h1, .g3-story").forEach(n => n.remove());
      c.querySelectorAll('[data-edit="photo"][style]').forEach(n => { if (/^position: relative;?$/.test(n.getAttribute("style"))) n.removeAttribute("style"); });
      return c.innerHTML;
    }, [sel, editor]);
    const PREV_DESK = '[data-testid="scaled-desktop"] [data-testid="giving-page"]';
    const PREV_PHONE = '[data-testid="real-preview"] [data-testid="giving-page"]';

    // §5 the same markup, desktop and phone, against the live page.
    await page.goto(`${APP}/portal-editor?page=${PAGES.story}`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForSelector(PREV_DESK, { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(800);
    const shell = await page.evaluate(() => ({ rail: !!document.querySelector('[data-testid="editor-left-rail"]'), previews: document.querySelectorAll('[data-testid="giving-page"]').length,
      sideBySide: !!document.querySelector('[data-testid="preview-side-by-side"],[data-testid="editor-device-both"]') }));
    ok("§5 EDITOR-1: the shell, with one preview at a time and no Side by side", shell.rail && shell.previews === 1 && !shell.sideBySide, shell);
    const desk = await norm(PREV_DESK);
    const deskH1 = await page.evaluate(s => { const h = document.querySelector(s + " [data-inline=headline]"); return h ? h.innerText : null; }, PREV_DESK);
    await page.click('[data-testid="editor-device-phone"]');
    await page.waitForTimeout(600);
    const phone = await norm(PREV_PHONE);
    const live = await ctx.newPage();
    const liveHtml = async (w, h) => { await live.setViewportSize({ width: w, height: h }); await live.goto(`${APP}/give/${SLUG}/story-page`, { waitUntil: "networkidle" });
      await live.waitForSelector('[data-testid="giving-page"]', { timeout: 15000 }).catch(() => {});
      return { html: await liveNorm(live), h1: await live.evaluate(() => { const h = document.querySelector('[data-testid="giving-page"] h1'); return h ? h.textContent : null; }) }; };
    const l1440 = await liveHtml(1440, 900), l390 = await liveHtml(390, 844);
    ok("§5 the editor draws the real page (desktop, then phone)", !!desk && !!phone, { desk: !!desk, phone: !!phone });
    ok("§5 desktop preview = the live page at 1440 (look, sections, amounts, button)", !!desk && desk === l1440.html, { d: desk, l: l1440.html });
    ok("§5 phone preview = the live page at 390 (look, sections, amounts, button)", !!phone && phone === l390.html, { p: phone, l: l390.html });
    ok("§5 FIX-299: and both draw the page's own blocks", /look-blocks/.test(desk || "") && /look-blocks/.test(l390.html || ""), { d: desk, l: l390.html });
    ok("§5 the headline typed in place is the live page's headline", deskH1 === l1440.h1, { deskH1, live: l1440.h1 });
    const layoutAt = async (w) => { await live.setViewportSize({ width: w, height: 900 }); await live.waitForTimeout(150);
      return live.evaluate(() => { const g = document.querySelector(".lk-grid"); return g ? getComputedStyle(g).gridTemplateColumns.split(" ").length : 0; }); };
    ok("§5 two columns at 1440, one at 390", (await layoutAt(1440)) === 2 && (await layoutAt(390)) === 1);

    // §5 the headline, typed in the page itself, shows with no reload and saves as the draft.
    await page.evaluate(() => { window.__give3NoReload = true; });
    await page.click(`${PREV_PHONE} [data-inline=headline]`);
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type("Typed just now");
    await page.waitForTimeout(200);
    const h1s = await page.evaluate(() => [...document.querySelectorAll('[data-testid="real-preview"] h1')].map(h => h.innerText));
    ok("§5 typing the headline in the preview changes it there", h1s.length >= 1 && h1s.every(t => t === "Typed just now"), h1s);
    ok("§5 without a reload", await page.evaluate(() => window.__give3NoReload === true));
    await page.waitForTimeout(1800);
    const drafted = await api("GET", `/giving-pages/${PAGES.story}/page`, TOK);
    ok("§5 and it saves as the draft", ((drafted.body.draftSettings || {}).title || "") === "Typed just now", drafted.body.draftSettings && drafted.body.draftSettings.title);
    // Clicking the amounts in the preview opens the rail section that sets them.
    await page.click(`${PREV_PHONE} [data-edit="amounts"]`);
    await page.waitForTimeout(400);
    ok("§5 clicking the preview's amounts opens The gift", await page.evaluate(() => !!document.querySelector('[data-rail-section="gift"] [data-testid="details-amounts"]')));
    // INPUT-1 item 2: words typed at a person's pace through several autosaves keep their spaces.
    // The amount's line used to be drawn from the normalized design, which trimmed each line on
    // every render, so a space typed at the end of a word vanished: "Everygifthelps" was saved.
    const impactBox = page.locator('[data-testid^="details-impact-"]').first();
    if (await impactBox.count()) {
      const cents = (await impactBox.getAttribute("data-testid")).replace("details-impact-", "");
      await impactBox.click(); await page.keyboard.press("ControlOrMeta+A"); await page.keyboard.press("Backspace");
      for (const w of ["Every", "gift", "helps"]) {   // a pause after each space, longer than the autosave's wait
        await page.keyboard.type(w, { delay: 110 });
        if (w !== "helps") { await page.keyboard.type(" ", { delay: 110 }); await page.waitForTimeout(1500); }
      }
      await page.waitForTimeout(1800);
      const shown = await impactBox.inputValue();
      const imp = (((await api("GET", `/giving-pages/${PAGES.story}/page`, TOK)).body.draftSettings || {}).design || {}).impact || {};
      ok("§5 INPUT-1: \"Every gift helps\" typed through autosaves stays in the box", shown === "Every gift helps", shown);
      ok("§5 INPUT-1: and saves exactly that", imp[cents] === "Every gift helps", imp);
    } else ok("§5 INPUT-1: the gift section shows a line per amount", false, "no details-impact box");

    // DONOR-2: with layers the right pane shows only the selected layer; Done (or a click on the page
    // around the blocks) goes back to the page's own settings, where Design lives.
    // Page settings open there already open, so Design is clicked only when it is shut.
    const openDesign = async () => {
      const done = await page.$('[data-testid="layer-settings-clear"]');
      if (done) { await done.click(); await page.waitForTimeout(200); }
      const btn = page.locator('[data-rail-section="design"] > button');
      if ((await btn.getAttribute("aria-expanded")) !== "true") await btn.click();
    };
    // §6 the logo, whole, in the Design thumbnail and on the page.
    await page.click('[data-testid="editor-device-desktop"]');
    await openDesign();
    await page.waitForTimeout(400);
    const thumb = await page.evaluate(() => { const i = [...document.querySelectorAll("img")].find(x => /portal-assets|data:image/.test(x.src) && x.closest('[style*="1 / 1"],[style*="aspect-ratio: 1"]'));
      return i ? getComputedStyle(i).objectFit : null; });
    ok("§6 the Design tab's logo thumbnail fits, never crops", thumb === "contain", thumb);
    await live.setViewportSize({ width: 1440, height: 900 });
    await live.goto(`${APP}/give/${SLUG}/simple-page`, { waitUntil: "networkidle" });
    const bar = await live.evaluate(() => { const i = document.querySelector('[data-testid="look-mark"] img'); if (!i) return null;
      const r = i.getBoundingClientRect(); return { fit: getComputedStyle(i).objectFit, box: r.width / r.height, natural: i.naturalWidth / i.naturalHeight }; });
    ok("§6 the page's logo is whole: fit, and drawn at its own shape", bar && bar.fit === "contain" && Math.abs(bar.box - bar.natural) < 0.1, bar);

    // §6 DONOR-4: each page made before DONOR-1 renders as the one form, every section there, and
    // the tax line only when the record holds it (this org has no EIN, so never).
    for (const [layout, slug] of [["story", "story-page"], ["simple", "simple-page"], ["campaign", "campaign-page"]]) {
      await live.goto(`${APP}/give/${SLUG}/${slug}`, { waitUntil: "networkidle" });
      const r = await live.evaluate(() => ({ look: document.querySelector('[data-testid="giving-page"]')?.getAttribute("data-look"),
        form: !!document.querySelector("#look-give-form [data-testid=look-form]"), secs: ["look-hero", "look-portrait", "look-tiles", "look-quote", "look-footer"].filter(t => !document.querySelector(`[data-testid=${t}]`)),
        tax: !!document.querySelector("[data-testid=look-tax-line]"), donors: document.querySelector('[data-testid="look-donors-line"]')?.textContent || null }));
      ok(`§6 ${layout}: renders as the one form, every section present`, r.look === "evening" && r.form && r.secs.length === 0, r);
      ok(`§6 ${layout}: no tax line without an EIN`, r.tax === false, r.tax);
      if (layout === "campaign") ok("§6 the campaign page shows its donors", /\b3\b/.test(String(r.donors || "")), r.donors);
    }

    // ── §13 · FIX-299: what she adds to a giving page shows, and a match only while it is true ──
    // Planted and watched go red: LookPage handed no blocks (every look, below); the state left off the match (its heading
    // stayed "Gifts are being doubled" once it was met); the story's text block drawn as it is saved (the story twice).
    console.log("\n— §13 · the page's own blocks, on every look —");
    {
      await q(`INSERT INTO fin_funds (id,org_id,name,public_name) VALUES ('fund_give3_lend',$1,'Lending GL 4410','Lending boats'),('fund_give3_priv',$1,'Zzprivate GL 9',NULL) ON CONFLICT DO NOTHING`, [ORG]);
      await q(`UPDATE campaigns SET match_cents=500000, match_sponsor='Fenn Family Fund', match_started_at=NOW() WHERE id='camp_give3' AND org_id=$1`, [ORG]);
      const [was] = await q(`SELECT story, design FROM giving_pages WHERE id=$1`, [PAGES.campaign]);
      const blocks = [{ type: "video", url: "https://youtu.be/dQw4w9WgXcQ", caption: "The boathouse, end to end" },
        { type: "richtext", blocks: [{ type: "p", text: was.story }] },                                        // the story over again, as a campaign plan saves it
        { type: "richtext", blocks: [{ type: "p", text: "Forty oars arrived in May." }] },
        { type: "faq", items: [{ q: "Can I visit?", a: "Any Saturday." }] }, { type: "matchchallenge" }, { type: "countdown" },
        { type: "funds", heading: "Where it goes", fundIds: ["fund_give3_priv", "fund_give3_lend"] }];
      ok("§13 the blocks save and publish", await setBlocks(PAGES.campaign, blocks));
      const read = async () => {
        await live.goto(`${APP}/give/${SLUG}/campaign-page`, { waitUntil: "domcontentloaded" });
        await live.waitForSelector('[data-testid="look-footer"]', { timeout: 20000 });
        return live.evaluate(story => { const g = document.querySelector('[data-testid="giving-page"]'), b = g.querySelector('[data-testid="look-blocks"]'), f = g.querySelector("#look-give-form");
          return { look: g.dataset.look, text: b ? b.innerText : "", video: b ? b.querySelectorAll('iframe[src*="youtube-nocookie.com/embed/dQw4w9WgXcQ"]').length : 0, story: g.innerText.split(story).length - 1,
            under: !!(b && f && f.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING), give: b ? [...b.querySelectorAll("a")].map(x => x.getAttribute("href")) : [], whole: g.innerText }; }, was.story);
      };
      await live.setViewportSize({ width: 1440, height: 900 });
      for (const look of [null, "evening", "morning", "editorial", "bold"]) {
        await q(`UPDATE giving_pages SET design=(COALESCE(design,'{}'::jsonb)-'look') || $2::jsonb WHERE id=$1`, [PAGES.campaign, JSON.stringify(look ? { look } : {})]);
        const r = await read(), name = look || "never chose a look";
        ok(`§13 ${name}: the video, the words, the question, the match and the days left are under the form`, r.look === (look || "evening") && r.video === 1 && r.under
          && ["The boathouse, end to end", "Forty oars arrived in May.", "Can I visit?", "Gifts are being doubled", "Fenn Family Fund is doubling every gift up to $5,000.", "of the match is left.", "weeks left."].every(w => r.text.includes(w)), r);
        ok(`§13 ${name}: a screen reader hears the match as a heading, and which fund each Give is for`, await live.getByRole("heading", { name: "Gifts are being doubled" }).count() === 1 && await live.getByRole("link", { name: "Give to Lending boats" }).count() === 1);   // FIX-298
        ok(`§13 ${name}: the story is there once`, r.story === 1, r.story);
        ok(`§13 ${name}: a fund with no public name is nowhere, and the other's Give link names it`, !/Zzprivate|GL 4410/.test(r.whole) && r.text.includes("Lending boats") && r.give.join() === `/give/${SLUG}?fund=fund_give3_lend`, r.give);
      }
      // From the day before, so gifts this suite made just before midnight still count when it gets here just after.
      await q(`UPDATE campaigns SET match_cents=1000, match_started_at=match_started_at - INTERVAL '1 day' WHERE id='camp_give3' AND org_id=$1`, [ORG]);
      const met = await read();
      ok("§13 a match gifts have used up says so, and never that a gift is doubled", /The match has been met/.test(met.text) && /have reached the \$10 Fenn Family Fund promised to match\. Your gift still counts\./.test(met.text) && !/doubl/i.test(met.whole), met.text);
      await q(`UPDATE campaigns SET match_cents=500000, end_date=$2::date WHERE id='camp_give3' AND org_id=$1`, [ORG, civilPlusDays(-1)]);
      const over = await read();
      ok("§13 once the campaign is over the page says nothing of a match or the days left, and keeps the rest", !/doubl|match|days left|has closed/i.test(over.text) && over.text.includes("Forty oars arrived in May."), over.text);
      ok("§13 and the server sends no sentence that a gift is doubled", !/doubl(ed|ing)/i.test(JSON.stringify((await pub("campaign-page")).body.givingPage.page.filter(w => w.type !== "matchchallenge" || (w.match && w.match.sentence)))), null);
      // Nothing left to show: no empty band.
      await setBlocks(PAGES.campaign, [{ type: "matchchallenge" }, { type: "countdown" }, { type: "funds", fundIds: ["fund_give3_priv"] }]);
      const none = await live.goto(`${APP}/give/${SLUG}/campaign-page`, { waitUntil: "networkidle" }).then(() => live.evaluate(() => ({ band: !!document.querySelector('[data-testid="look-blocks"]'), form: !!document.querySelector("#look-give-form"), words: /No funds selected/.test(document.body.innerText) })));
      ok("§13 with nothing to show there is no band and no empty card", none.form && !none.band && !none.words, none);
      // A block saved damaged (put straight in the page; today's save refuses each) is left out by itself. The form stays.
      const [saved] = await q(`SELECT published FROM giving_pages WHERE id=$1`, [PAGES.campaign]);
      const bad = [{ id: "x1", type: "richtext", blocks: [null, { type: "p", text: "Hidden words" }] }, { id: "x2", type: "richtext", blocks: [{ type: "ul", items: [{ text: "a" }] }] },
        { id: "x3", type: "faq", items: [{ q: { a: 1 }, a: "b" }] }, { id: "x4", type: "quote", text: { a: 1 } }];
      const putRaw = w => q(`UPDATE giving_pages SET published=$2::jsonb WHERE id=$1`, [PAGES.campaign, JSON.stringify(w)]);
      await putRaw([...bad, { id: "x5", type: "faq", items: [{ q: "Still here?", a: "Yes." }] }]);
      const hurt = await read().catch(e => ({ text: "", whole: String(e.message).slice(0, 80) }));
      ok("§13 a damaged block is left out by itself: the form and the block after it are there", hurt.under && hurt.text.includes("Still here?"), hurt);
      await putRaw([{ id: "x6", type: "sparkle" }, { id: "x7", type: "columns" }]);
      const odd = await read().catch(e => ({ whole: String(e.message).slice(0, 80) }));
      ok("§13 a kind of block this page doesn't know draws no empty band", odd.look && odd.text === "" && await live.evaluate(() => !document.querySelector('[data-testid="look-blocks"]')), odd);
      await putRaw(saved.published);
      // The editor lists the blocks where they are drawn, says why donors don't see one, and offers more on a look.
      await page.goto(`${APP}/portal-editor?page=${PAGES.campaign}`, { waitUntil: "domcontentloaded", timeout: 60000 });
      await page.waitForSelector(PREV_DESK + ' [data-testid="editor-block"]', { timeout: 20000 }).catch(() => {});
      const ed = await page.evaluate(() => ({ layers: [...document.querySelectorAll('[data-testid="page-layers"] [aria-level="1"]')].map(n => n.dataset.layerId.replace(/^w:.*/, "block")).join(),
        notes: [...document.querySelectorAll('[data-testid="look-blocks"] [data-editor-node]:empty')].map(n => n.dataset.note) }));
      ok("§13 the editor's Layers lists the blocks right after the form", /ask,(story,)?block,block,block,/.test(ed.layers), ed.layers);
      ok("§13 and the page in the editor says why donors don't see each", ed.notes.length === 3 && ed.notes.filter(x => /^This campaign ended .+, so donors don't see this block\.$/.test(x)).length === 2 && ed.notes.includes("None of these funds has a name donors see, so donors don't see this block."), ed.notes);
      await q(`UPDATE campaigns SET match_cents=NULL, match_sponsor=NULL, match_started_at=NULL, end_date=$2::date WHERE id='camp_give3' AND org_id=$1`, [ORG, civilPlusDays(20)]);
      await q(`UPDATE giving_pages SET design=$2::jsonb WHERE id=$1`, [PAGES.campaign, JSON.stringify(was.design)]);
      for (const id of [PAGES.campaign, PAGES.story]) await noBlocks(id);
    }

    // ── §7 · POLISH-3: the org's Donation form is the page, header image and all ──
    console.log("\n— §7 · the org's own donation form, with its header image —");
    const pubOrg = await api("GET", `/org/${SLUG}/public`, null);
    const pvOrg = await api("GET", "/org-form/page/preview", TOK);
    ok("§7 the org form's preview is the public page's own payload", pvOrg.status === 200 && JSON.stringify(pvOrg.body) === JSON.stringify(pubOrg.body), { status: pvOrg.status });
    const banner = await sharp({ create: { width: 1200, height: 400, channels: 3, background: { r: 160, g: 110, b: 80 } } }).png().toBuffer();
    const hd = await api("PUT", "/portal-settings", TOK, { headerImageData: "data:image/png;base64," + banner.toString("base64"), headerFocalX: 0.2, headerFocalY: 0.8 });
    ok("§7 a header image saves (no layout was ever chosen)", hd.status === 200, hd.status);
    await page.goto(`${APP}/portal-editor?form=org`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForSelector(PREV_DESK, { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(800);
    const oDesk = await normClassic(PREV_DESK, true);
    const shown = await page.evaluate(sel => { const g = document.querySelector(sel); const i = g && g.querySelector('[data-testid="page-header-image"] img');
      return g ? { layout: g.getAttribute("data-layout"), header: !!i, pos: i ? getComputedStyle(i).objectPosition : null, form: !!g.querySelector("#give-form") } : null; }, PREV_DESK);
    ok("§7 the editor draws the real page in Story, with the header image and the form", !!shown && shown.layout === "story" && shown.header && shown.form, shown);
    ok("§7 at the focus she set", !!shown && shown.pos === "20% 80%", shown && shown.pos);
    const oLive = async (w, h) => { await live.setViewportSize({ width: w, height: h }); await live.goto(`${APP}/give/${SLUG}`, { waitUntil: "networkidle" });
      await live.waitForSelector('[data-testid="giving-page"]', { timeout: 15000 }).catch(() => {});
      return live.evaluate(() => { const el = document.querySelector('[data-testid="giving-page"]'); return el ? el.innerHTML : null; }); };
    const o1440 = await oLive(1440, 900), o390 = await oLive(390, 844);
    ok("§7 the public donation page shows the header image", /data-testid="page-header-image"/.test(o1440 || ""), !!o1440);
    ok("§7 desktop preview markup = the live donation page at 1440", !!oDesk && oDesk === o1440, { d: oDesk && oDesk.length, l: o1440 && o1440.length });
    await page.click('[data-testid="editor-device-phone"]');
    await page.waitForTimeout(600);
    const oPhone = await normClassic(PREV_PHONE, true);
    ok("§7 phone preview markup = the live donation page at 390", !!oPhone && oPhone === o390, { p: oPhone && oPhone.length, l: o390 && o390.length });
    // A new header image shows the moment it is dropped, before any save.
    await page.click('[data-testid="editor-device-desktop"]');
    await openDesign();
    await page.waitForTimeout(300);
    const headerInput = page.locator('[data-field="header-image"] + * input[type="file"]');
    const hi = await headerInput.count();
    const next = await sharp({ create: { width: 1200, height: 400, channels: 3, background: { r: 40, g: 90, b: 70 } } }).png().toBuffer();
    if (hi > 0) await headerInput.first().setInputFiles({ name: "clay.png", mimeType: "image/png", buffer: next });
    await page.waitForTimeout(500);
    const now = await page.evaluate(sel => { const i = document.querySelector(sel + ' [data-testid="page-header-image"] img'); return i ? i.getAttribute("src").slice(0, 22) : null; }, PREV_DESK);
    ok("§7 a new header image is in the preview at once, before the save", hi > 0 && now === "data:image/png;base64,", { hi, now });
    // A giving page with no photo of its own carries the header image too.
    await live.goto(`${APP}/give/${SLUG}/story-page`, { waitUntil: "networkidle" });
    ok("§7 a giving page with no photo shows the org's header image (DONOR-4: as its look's top photo)", await live.evaluate(() => { const i = document.querySelector('[data-testid="giving-page"] [data-testid="look-hero"] img'); return !!i && /^(data:image|.*portal-assets)/.test(i.getAttribute("src") || ""); }));

    // ── §8 · FIX-57: an anonymous visit asks nothing that can only say 401 ──
    // The giving page asked the donor portal's give-default on every visit,
    // and a stranger with no donor session took a 401 into the console. With
    // the portal on (the case where it was asked), a fresh browser with no
    // session loads the org form, a giving page and the membership page with
    // no 4xx response and no console error. Red on main: give-default, 401.
    console.log("\n— §8 · an anonymous visit has no 4xx —");
    await q(`UPDATE portal_settings SET enabled=true WHERE org_id=$1`, [ORG]);
    const anon = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
    const stranger = await anon.newPage();
    const bad = [], errs = [];
    // /_vercel/* (analytics) exists only on Vercel; the local preview 404s it.
    const vercelOnly = u => /\/_vercel\//.test(String(u || ""));
    stranger.on("response", r => { if (r.status() >= 400 && !vercelOnly(r.url())) bad.push(`${r.status()} ${r.url().replace(/^https?:\/\/[^/]+/, "")}`); });
    stranger.on("console", m => { if (m.type() === "error" && !vercelOnly(m.location() && m.location().url)) errs.push(`${m.text().slice(0, 120)} ${(m.location() && m.location().url) || ""}`); });
    for (const u of [`/give/${SLUG}`, `/give/${SLUG}/story-page`, `/give/${SLUG}?memberships`]) {
      await stranger.goto(`${APP}${u}`, { waitUntil: "networkidle" });
      await stranger.waitForTimeout(300);
    }
    ok("§8 an anonymous giving page load has no 4xx response", bad.length === 0, bad);
    ok("§8 and no console error", errs.length === 0, errs);
    await anon.close();
    await ONE_TAP.page(browser, APP);   // §14 · FIX-247
    await QUIET.page(browser, APP);     // §15
    await browser.close();
  }

  const wear = async (id, key) => { await setDraft(id, { design: { look: key } }); return publish(id); };
  const wearClassic = id => wear(id, "classic");

  // ── §9 · DONOR-1: every line a look prints is true ────────────────────────
  console.log("\n— §9 · the four looks: words kept, lines true, the fee foots, colours readable —");
  {
    const L = await import("../shared/lookTruth.js");
    const PT = await import("../shared/pageTheme.js");
    const look = async slug => { const b = (await pub(slug)).body; return { b, gp: b.givingPage, lk: b.givingPage && b.givingPage.look }; };
    // An untouched page is Classic, and Classic carries no look tokens.
    let c0 = await look("story-page");
    ok("§9 a page never given a look is drawn as the one form (DONOR-4: Evening), its stored choice still Classic", c0.lk && c0.lk.key === "evening" && c0.lk.chosen === "classic" && !!c0.lk.tokens, c0.lk && c0.lk.key);
    // Switching looks keeps the words, fund, amounts and photos.
    const keep = gp => JSON.stringify([gp.title, gp.story, gp.fundId, gp.form, gp.imageUrl, (gp.design || {}).impact]);
    const photosOf = gp => JSON.stringify((gp.design || {}).photos || []);
    let photos0 = null;   // FIX-68: the first look fills the photo slots of a page with none; every look after keeps them
    const base = keep((await look("simple-page")).gp);
    const seenKeys = [];
    for (const k of ["evening", "morning", "editorial", "bold"]) {
      const pr = await wear(PAGES.simple, k);
      const now = await look("simple-page");
      seenKeys.push(now.lk && now.lk.key);
      ok(`§9 ${k}: publishes and keeps the words, fund, amounts and photos`, pr.status === 200 && keep(now.gp) === base && photosOf(now.gp) !== "[]" && photosOf(now.gp) === (photos0 = photos0 || photosOf(now.gp)), { status: pr.status, k, photos: photosOf(now.gp) });
    }
    // FIX-68: those photos are on a page a donor opens, so the 90-day asset sweep must count them as in use.
    const liveRefs = await require("../server/shared/assetStore").collectLiveAssetRefs(ORG);
    const photoIds = (JSON.parse(photos0 || "[]")).map(p => (/pa_[a-f0-9]{24}/.exec(p.url) || [])[0]);
    ok("§9 a look's photos are never swept while the page uses them", photoIds.length > 0 && photoIds.every(i => i && liveRefs.has(i)), { photoIds, live: liveRefs.size });
    ok("§9 the page wore each look in turn", JSON.stringify(seenKeys) === JSON.stringify(["evening", "morning", "editorial", "bold"]), seenKeys);
    await wear(PAGES.simple, "morning");

    // The tax line and EIN: only with legal name, a real EIN and the receipt address.
    let t = (await look("simple-page")).lk.truth;
    ok("§9 no EIN: no tax line and no deductible line", t.taxLine === null && t.deductibleLine === null && !t.taxReady, t);
    await q(`UPDATE orgs SET ein='00-0000000' WHERE id=$1`, [ORG]);
    t = (await look("simple-page")).lk.truth;
    ok("§9 a placeholder EIN is no EIN: still no tax line", t.taxLine === null && t.deductibleLine === null, t);
    await q(`UPDATE orgs SET ein='04-3123456', receipt_address=NULL WHERE id=$1`, [ORG]);
    t = (await look("simple-page")).lk.truth;
    ok("§9 a real EIN with no receipt address: still no tax line", t.taxLine === null, t);
    await q(`UPDATE orgs SET receipt_address='4 Pier Road, Salem, MA 01970' WHERE id=$1`, [ORG]);
    t = (await look("simple-page")).lk.truth;
    ok("§9 legal name, EIN and address: the tax line names the EIN, never 501(c)(3)", t.taxLine === "Give3 Harbor Trust, Inc. · EIN 04-3123456" && !!t.deductibleLine && !/501/.test(JSON.stringify(t)), t);
    await q(`UPDATE orgs SET ein=NULL WHERE id=$1`, [ORG]);
    t = (await look("simple-page")).lk.truth;
    ok("§9 the EIN removed: the line goes", t.taxLine === null, t);

    // "100% goes to…" only in the org's own words.
    ok("§9 no wording in Settings: no full-gift line", t.fullGiftLine === null, t.fullGiftLine);
    await q(`UPDATE orgs SET full_gift_line='Every dollar goes to the boats.' WHERE id=$1`, [ORG]);
    t = (await look("simple-page")).lk.truth;
    ok("§9 her wording: her line, word for word", t.fullGiftLine === "Every dollar goes to the boats.", t.fullGiftLine);
    await q(`UPDATE orgs SET full_gift_line=NULL WHERE id=$1`, [ORG]);

    // The fee line: only with fee coverage on, at the real rate, and the button total is the charge.
    ok("§9 fee coverage off: no fee line", t.fee === null, t.fee);
    await q(`UPDATE orgs SET cover_fees_enabled=true WHERE id=$1`, [ORG]);
    const on = await look("simple-page");
    t = on.lk.truth;
    ok("§9 fee coverage on: the fee line at the org's own rate", t.fee && JSON.stringify(t.fee.rate) === JSON.stringify(on.b.org.feeRate), t.fee);
    const fee60 = L.lookFeeCents(6000, t), total60 = L.lookTotalCents(6000, t, true);
    ok("§9 $60: the button total is $60 plus the fee shown, to the cent", fee60 > 0 && total60 === 6000 + fee60, { fee60, total60 });
    const before = seen.length;
    const r = await fetch(`${BASE}/donate/${SLUG}`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amount: 60, frequency: "one-time", coverFees: true, firstName: "Fee", lastName: "Foots", email: "fee.foots@give3.test", givingPageId: on.gp.id }) });
    ok("§9 and Stripe is asked for exactly that total", r.ok && seen[before] && seen[before].amount === total60, { status: r.status, asked: seen[before] && seen[before].amount, total60 });
    await q(`UPDATE orgs SET cover_fees_enabled=false WHERE id=$1`, [ORG]);
    t = (await look("simple-page")).lk.truth;
    ok("§9 fee coverage off again: no fee line, and the button is the plain amount", t.fee === null && L.lookTotalCents(6000, t, true) === 6000, t.fee);

    // The bar and "N neighbors" from the fund's real figures.
    await wear(PAGES.campaign, "evening");
    const cp = await look("campaign-page");
    ok("§9 the bar is the campaign's own raised and goal", cp.lk.truth.bar && cents(cp.lk.truth.bar.raised) === cents(cp.gp.campaignRaised) && Number(cp.lk.truth.bar.goal) === 10000, cp.lk.truth.bar);
    ok("§9 the donors line counts the bar's own donors", cp.lk.truth.donorsLine === `${cp.gp.campaignDonors} neighbors have given so far`, cp.lk.truth.donorsLine);
    ok("§9 a page with no goal has no bar", (await look("simple-page")).lk.truth.bar === null);

    // A colour she set that can't be read is adjusted on the page, and Brand says so.
    await q(`INSERT INTO portal_settings (org_id) VALUES ($1) ON CONFLICT (org_id) DO NOTHING`, [ORG]);
    await q(`UPDATE portal_settings SET button_color='#FFFF00' WHERE org_id=$1`, [ORG]);
    const y = (await look("simple-page")).lk;
    ok("§9 #FFFF00 on Morning is adjusted to a readable button", y.tokens.act.toUpperCase() !== "#FFFF00" && PT.contrastRatio(y.tokens.act, y.tokens.bg) >= 3
      && PT.contrastRatio(y.tokens.actText, y.tokens.act) >= 4.5 && y.adjusted.some(a => a.slot === "act" && a.from.toUpperCase() === "#FFFF00"), { act: y.tokens.act, adjusted: y.adjusted });
    const brand = await api("GET", "/public-pages/brand", TOK);
    const said = brand.body && brand.body.check && brand.body.check.changes.find(c => c.slot === "button");
    ok("§9 and Brand and photos says so", brand.status === 200 && !!said && /adjust/.test(said.sentence) && brand.body.colours.button === "#FFFF00", said || brand.body);
    await q(`UPDATE portal_settings SET button_color=NULL WHERE org_id=$1`, [ORG]);
  }

  // ── §10 · HOTFIX-FEE: the fee box starts as the org set it, on every form ──
  // Read in the browser, because the bug was the box's first state. The button
  // is compared with the plain amount, and the charge with the button.
  console.log("\n— §10 · the cover-the-fee box starts the way the org set it —");
  {
    // One place decides the starting state: no form that sends coverFees keeps its own.
    const CL = path.join(ROOT, "client/src");
    const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : /\.jsx?$/.test(e.name) ? [path.join(d, e.name)] : []);
    const senders = walk(CL).filter(f => /\bcoverFees:/.test(fs.readFileSync(f, "utf8")));
    const own = senders.filter(f => { const t = fs.readFileSync(f, "utf8"); return !/useFeeBox\(/.test(t) || /\[\s*(cover|coverFees|expressCover)\s*,[^\]]*\]\s*=\s*useState/.test(t); });
    ok("§10 every form that sends coverFees reads the one starting state (useFeeBox)", senders.length >= 3 && own.length === 0, { senders: senders.length, own: own.map(f => path.relative(ROOT, f)) });

    // The setting itself: off for a new org, and only a real change turns it on.
    await q(`UPDATE orgs SET cover_fees_enabled=true WHERE id=$1`, [ORG]);
    const orgOf = async () => (await pub("simple-page")).body.org;
    ok("§10 by default the page is told the box starts unchecked", (await orgOf()).coverFeesStartChecked === false, (await orgOf()).coverFeesStartChecked);

    if (!browserLegOrSkip(why, "(§10 browser leg)")) {
      await q(`INSERT INTO peer_fundraisers (id,org_id,giving_page_id,name,email,slug,personal_goal_amount,status,edit_token)
               VALUES ('pf_give3',$1,$2,'Dana Shore','dana@give3.test','dana',500,'active','tok_give3')`, [ORG, PAGES.simple]);
      await q(`UPDATE giving_pages SET p2p_enabled=true WHERE id=$1`, [PAGES.simple]);
      // The campaign page takes the three-step form (a configured one), which the embed draws too.
      await q(`UPDATE giving_pages SET form_config='{"amountsCents":[2500,5000],"offerMonthly":false,"defaultFrequency":"once"}'::jsonb WHERE id=$1`, [PAGES.campaign]);
      await wearClassic(PAGES.campaign); await wearClassic(PAGES.story);
      const { chromium } = require(PW);
      const browser = await chromium.launch();
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 }, serviceWorkers: "block" });
      await ctx.route(/checkout\.stripe\.test/, r => r.fulfill({ status: 200, contentType: "text/html", body: "<p>stripe</p>" }));
      const BOX = 'label:has-text("card fee") input[type=checkbox], label:has-text("card-processing costs") input[type=checkbox]';
      const dollars = t => { const m = /\$([\d,]+(?:\.\d\d)?)/.exec(String(t || "")); return m ? Math.round(Number(m[1].replace(/,/g, "")) * 100) : null; };
      const open = async (url, steps) => {
        const p = await ctx.newPage();
        await p.goto(`${APP}${url}`, { waitUntil: "networkidle" });
        if (steps) {
          await p.click('.give-amt[data-cents="5000"]'); await p.click(".give-next");
          if (await p.locator(".give-upsell-no").count()) await p.click(".give-upsell-no");
          await p.fill(".give-first", "Fay"); await p.fill(".give-last", "Plain"); await p.fill(".give-email", "fay.plain@give3.test");
          await p.click(".give-next");
        }
        await p.locator(BOX).first().waitFor({ timeout: 15000 }).catch(() => {});
        return p;
      };
      const isLook = p => p.locator('[data-testid="look-give"]').count();
      const button = async (p, steps) => dollars(await p.locator(steps ? ".give-pay" : (await isLook(p)) ? '[data-testid="look-give"]' : 'form button[type="submit"]').first().textContent());
      // Press Give; what Stripe was asked for is the charge.
      const give = async (p, steps) => {
        const n = seen.length;
        if (!steps && await isLook(p)) { const f = p.locator('[data-testid="look-form"]');
          await f.getByLabel("First name").fill("Fay"); await f.getByLabel("Last name").fill("Plain"); await f.getByLabel("Email").fill("fay.plain@give3.test"); }
        await p.locator(steps ? ".give-pay" : '[data-testid="look-give"]').first().click();
        for (let i = 0; i < 50 && seen.length === n; i++) await p.waitForTimeout(100);
        // Let her reach checkout before the tab is closed. Closed on the way there, CI's Chromium (149) hangs or drops the browser
        // (three CI runs on 27 Dec; 10 of 296 in a loop, 0 of 498 with this wait).
        if (seen[n]) await p.waitForURL(/checkout\.stripe\.test/, { timeout: 10000 });
        return seen[n] || {};
      };
      const PAGES10 = [...["evening", "morning", "editorial", "bold"].map(k => ({ n: k, url: `/give/${SLUG}/simple-page`, look: k, charge: true })),
        { n: "a fundraiser's page", url: `/give/${SLUG}/simple-page/dana`, look: "evening", charge: true },
        { n: "a page that never chose a look", url: `/give/${SLUG}/story-page` }, { n: "the org's own form", url: `/give/${SLUG}` },
        { n: "a three-step page, moved onto the one form", url: `/give/${SLUG}/campaign-page`, charge: true },
        { n: "the embed", url: `/embed/${PAGES.campaign}`, steps: true, charge: true }];
      for (const start of [false, true]) {
        const word = start ? "checked" : "unchecked";
        if (start) {
          const set = await api("PATCH", `/orgs/${ORG}`, TOK, { coverFeesStartChecked: true });
          ok("§10 the org sets the box to start checked", set.status === 200 && (await orgOf()).coverFeesStartChecked === true, set.status);
        }
        for (const t of PAGES10) {
          if (t.look) await wear(PAGES.simple, t.look);
          let p = await open(t.url, t.steps);
          const box = p.locator(BOX).first();
          const there = await box.count() === 1;
          const first = there && await box.isChecked(), b0 = there && await button(p, t.steps);
          ok(`§10 ${t.n}: the box starts ${word}`, there && first === start, { there, first });
          if (there) {
            await box.click();
            const b1 = await button(p, t.steps);
            const [plain, total] = start ? [b1, b0] : [b0, b1];
            ok(`§10 ${t.n}: unticked the button is the plain amount, ticked it adds the fee`, plain > 0 && plain % 500 === 0 && total > plain, { plain, total });
            if (t.charge) {
              const asked = await give(p, t.steps);
              ok(`§10 ${t.n}: the charge is the button after the box changed`, asked.amount === b1 && (asked.metadata || {}).cover_fees === (start ? "" : "true"), { asked: asked.amount, button: b1 });
              await p.close(); p = await open(t.url, t.steps);
              const b2 = await button(p, t.steps), a2 = await give(p, t.steps);
              ok(`§10 ${t.n}: and with the box left alone`, a2.amount === b2 && b2 === b0, { asked: a2.amount, button: b2 });
            }
          }
          await p.close();
        }
        // The editor's preview is the same page.
        const ed = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
        await ed.addInitScript(([tk, u, o]) => { localStorage.setItem("npe_token", tk); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
          [TOK, JSON.stringify(login.body.user), JSON.stringify(login.body.org)]);
        const ep = await ed.newPage();
        await ep.goto(`${APP}/portal-editor?page=${PAGES.simple}`, { waitUntil: "domcontentloaded", timeout: 60000 });
        const eb = ep.locator('[data-testid="look-form"] [data-testid="look-fee"] input').first();
        await eb.waitFor({ timeout: 20000 }).catch(() => {});
        ok(`§10 the editor's preview: the box starts ${word}`, await eb.count() === 1 && (await eb.isChecked()) === start);
        await ed.close();
      }

      // FIX-298 · an event page's Give button can be read, in every look and with the org's own button color, a hard one
      // included. A plain link's color won over the button's, so its words were drawn in the page's ink on the button.
      // Red on main at f6e7b04; planted: take `.lk a.lk-pill` back out of server/public/lookHtml.js.
      await q(`INSERT INTO events (id,org_id,name,event_type,date,status,public_slug,created_by,created_by_name)
               VALUES ('ev_give3',$1,'Lantern Night','gala',CURRENT_DATE + 30,'upcoming','give3-lantern-night','system:test','Test')`, [ORG]);
      const PT = await import("../shared/pageTheme.js");
      for (const own of [null, "#0D5C3A", "#FFFF00"]) {
        await q(`UPDATE portal_settings SET button_color=$2 WHERE org_id=$1`, [ORG, own]);
        for (const k of ["evening", "morning", "editorial", "bold"]) {
          await q(`UPDATE events SET look=$2 WHERE id=$1`, ["ev_give3", k]);
          const p = await ctx.newPage(); await p.goto(`${BASE}/e/give3-lantern-night`, { waitUntil: "domcontentloaded" });
          const c = await p.evaluate(() => { const e = document.querySelector(".lk-nav a.lk-pill"); if (!e) return null; const s = getComputedStyle(e); return [s.color, s.backgroundColor].map(v => "#" + v.match(/\d+/g).slice(0, 3).map(n => (+n).toString(16).padStart(2, "0")).join("")); });
          ok(`§10 an event page in ${k}, ${own ? "button " + own : "the look's own colors"}: Give reads at 4.5 to 1 or better`, !!c && PT.contrastRatio(c[0], c[1]) >= 4.5, c && [c, PT.contrastRatio(c[0], c[1])]);
          await p.close();
        }
      }
      await q(`UPDATE portal_settings SET button_color=NULL WHERE org_id=$1`, [ORG]);
      await browser.close();
    }
  }

  // ── §11 · FIX-70 item 6: the goal, raised and givers have one source ─────
  // Fleet, 18 Dec: the editor's goal was blank, the list said "$175, 7 gifts, 7 donors", the public page "$22,500 of
  // $150,000" and then nothing, and the line under the form "10 neighbors have given". Here one page is linked to a
  // campaign that also holds offline gifts, one has its own goal, one has no goal; each has a gift refunded in full and
  // one whose amount nobody has confirmed. The keys are added up by hand below.
  console.log("\n— §11 · one goal, one raised, one count of givers, on every surface —");
  {
    const day = civilPlusDays(-1);
    await q(`INSERT INTO giving_pages (id,org_id,slug,title,story,status,goal_amount,created_by,created_by_name) VALUES
             ('gp_give3goal',$1,'own-goal','Own goal','x','active',1000,'system:test','Test'),('gp_give3none',$1,'no-goal','No goal','x','active',NULL,'system:test','Test')`, [ORG]);
    await q(`INSERT INTO campaigns (id,org_id,name,goal_amount,created_by,created_by_name) VALUES ('camp_give3w',$1,'Winter Shelves',150000,'system:test','Test')`, [ORG]);
    await q(`INSERT INTO giving_pages (id,org_id,slug,title,story,status,campaign_id,created_by,created_by_name) VALUES ('gp_give3w',$1,'winter','Winter','x','active','camp_give3w','system:test','Test')`, [ORG]);
    for (let i = 0; i < 10; i++) await q(`INSERT INTO donors (id,org_id,name,email,status) VALUES ($1,$2,$3,$4,'active')`, ["d_give3w" + i, ORG, "Shelf Giver " + i, `shelf${i}@give3.test`]);
    const gift = (id, d, amt, page, camp, x = "") => q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,giving_page_id,campaign_id,type${x ? "," + x.split("=")[0] : ""},created_by,created_by_name)
      VALUES ($1,$2,$3,$4,$5,$6,$7,'one-time'${x ? "," + x.split("=")[1] : ""},'system:test','Test')`, [id, ORG, "d_give3w" + d, amt, day, page, camp]);
    for (let i = 0; i < 7; i++) await gift("g3w" + i, i, 25, "gp_give3w", "camp_give3w");        // seven online, $175
    for (const [i, amt] of [[7, 7500], [8, 7500], [9, 7325]]) await gift("g3w" + i, i, amt, null, "camp_give3w");   // three by check
    for (const p of ["gp_give3w", "gp_give3goal", "gp_give3none"]) {
      await gift("g3u" + p, 0, 9999999, p, p === "gp_give3w" ? "camp_give3w" : null, "amount_asked_at=NOW()");   // nobody has confirmed it
      await gift("g3f" + p, 1, 60, p, null, "refunded_in_full=true"); await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,giving_page_id,type,refund_of,created_by,created_by_name) VALUES ($1,$2,'d_give3w1',-60,$3,$4,'refund',$5,'system:test','Test')`, ["g3r" + p, ORG, day, p, "g3f" + p]);
      if (p !== "gp_give3w") { await gift("g3a" + p, 2, 40, p, null); await gift("g3b" + p, 2, 10, p, null); await gift("g3c" + p, 3, 50, p, null); }
    }
    // [page, goal, raised, givers, and what came through the page itself]
    const KEYS = [["gp_give3w", "winter", 150000, 22500, 10, 175], ["gp_give3goal", "own-goal", 1000, 100, 2, 100], ["gp_give3none", "no-goal", null, 100, 2, 100]];
    const list = (await api("GET", "/giving-pages", TOK)).body, publicList = JSON.stringify((await api("GET", "/public-pages", TOK)).body);
    for (const [id, slug, goal, raised, givers, own] of KEYS) {
      const card = (list || []).find(p => p.id === id) || {}, ed = (await prev(id)).body.givingPage || {}, pubd = (await pub(slug)).body.givingPage || {};
      const read = pr => pr && [pr.goal, cents(pr.raised), pr.givers, pr.showBar];
      const want = [goal, cents(raised), givers, goal != null];
      ok(`§11 ${slug}: the list, the editor and the public page read the same goal, raised and givers`, [card.progress, ed.progress, pubd.progress].every(p => JSON.stringify(read(p)) === JSON.stringify(want)),
        { want, list: read(card.progress), editor: read(ed.progress), public: read(pubd.progress), old: { listRaised: card.raised_amount, publicRaised: pubd.campaignRaised ?? pubd.raisedAmount, publicGoal: pubd.campaignGoal ?? pubd.goalAmount } });
      ok(`§11 ${slug}: what came through the page itself is the card's separate line`, cents(card.raised_amount) === cents(own), card.raised_amount);
      const t = (pubd.look && pubd.look.truth) || {};
      ok(`§11 ${slug}: the look's bar and "neighbors have given" line are those numbers`, (goal == null ? t.bar === null : !!t.bar && cents(t.bar.raised) === cents(raised) && Number(t.bar.goal) === goal)
        && t.donorsLine === `${givers} neighbors have given so far`, { bar: t.bar, line: t.donorsLine });
      const opened = async src => { const r = await api("GET", `/figures/${src.key}/rows?` + new URLSearchParams(src.params), TOK); return r.body && r.body.value; };
      const pr = card.progress || {};
      ok(`§11 ${slug}: opening either figure finds the rows that make it`, pr.raisedSource && cents(await opened(pr.raisedSource)) === cents(raised) && Number(await opened(pr.giversSource)) === givers, pr.raisedSource);
      ok(`§11 ${slug}: the staff sentence says it all in words`, pr.words && pr.words.includes(goal ? `of $${goal.toLocaleString("en-US")}` : "no goal set") && pr.words.includes(`${givers} people have given`), pr.words);
    }
    ok("§11 the Public pages list says what the public bar shows", /its bar shows \$22,500 of \$150,000/.test(publicList), (publicList.match(/Counts toward[^"]{0,120}/) || [])[0]);
    // Leaving grants off the public bar changes every reader at once.
    await q(`INSERT INTO grants (id,org_id,funder,program,amount,status,campaign_id,awarded_at,created_by,created_by_name) VALUES ('gr_give3w',$1,'Harbor Fund','Shelves',2500,'awarded','camp_give3w',NOW(),'system:test','Test')`, [ORG]);
    for (const [off, want] of [[false, 25000], [true, 22500]]) {
      await q(`UPDATE campaigns SET grants_off_public_bar=$1 WHERE id='camp_give3w'`, [off]);
      const c = ((await api("GET", "/giving-pages", TOK)).body || []).find(p => p.id === "gp_give3w").progress || {}, p = (await pub("winter")).body.givingPage.progress || {};
      const r = c.raisedSource ? (await api("GET", `/figures/${c.raisedSource.key}/rows?` + new URLSearchParams(c.raisedSource.params), TOK)).body.value : null;
      ok(`§11 with grants ${off ? "left off" : "on"} the bar, the list, the page and the opened rows move together`, [c.raised, p.raised, r].every(v => cents(v) === cents(want)), [c.raised, p.raised, r]);
    }
    if (fs.existsSync(PW)) {
      const { chromium } = require(PW);
      const browser = await chromium.launch();
      const pg = await browser.newPage();
      for (const [, slug, goal, , givers] of KEYS) {
        // DONOR-4: the page is the one form; its bar is the gift card's (look-progress).
        await pg.goto(`${APP}/give/${SLUG}/${slug}`); await pg.locator('[data-testid="look-form"]').first().waitFor({ timeout: 15000 }).catch(() => {});
        const bar = await pg.locator('[data-testid="look-progress"] [role="progressbar"]').count(), words = await pg.locator('[data-testid="look-progress"]').count() ? await pg.locator('[data-testid="look-progress"]').innerText() : "";
        ok(`§11 ${slug}: the page a donor opens ${goal ? "draws the bar with its goal" : "draws no goal bar"}`, goal ? bar === 1 && words.includes(`raised of $${goal.toLocaleString("en-US")}`) : bar === 0, words || bar);
        if (slug === "winter") ok("§11 winter: and the same ten givers", new RegExp(`\\b${givers}\\b`).test(words), words);
      }
      await browser.close();
    }
  }

  if (mock) mock.close();
  summary();
  await closeDb();
})().catch(async e => { console.error(e); ok("suite ran", false, e.message); summary(); await closeDb(); process.exit(1); });
