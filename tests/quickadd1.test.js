// tests/quickadd1.test.js: QUICKADD-1. ADD A PERSON AND THEIR GIFT IN ONE GO.
// Guards donor data and money: a gift entered with a new person must land on
// that person, with the campaign and fundraiser she chose, and a refused gift
// must add nobody.
//
// A beta customer (10 Nov): six Good Giving Challenge
// donors took four screens each (add, search, open giving, record the gift).
//
// API leg:
//   §A1 POST /gifts/new-person with no person: the gift is refused, nothing written
//   §A2 a new person and a gift in one write: person (actor-stamped), gift on
//       them, with campaign, appeal and giving page; Everyone +1
//   §A3 the same name again: 409 "… is already on file. Use that record?";
//       useExistingId puts the gift on them and adds nobody
//   §A4 a gift refused after the checks (a foreign appeal) adds nobody
//   §A5 six new donors on one deposit sheet, each line with the campaign and
//       fundraiser: six people, six gifts carrying both, Everyone +6
//   §A6 SAFE-EDIT-1 (Duet: "double-click Save. Two records… 5 ms apart"): two
//       creates with one request key make one person (and one task); an email
//       already on someone is asked about before the create; a phone the Edit
//       form did not touch stays as it was stored; bulk tag Remove names who changed
//   §B7 SAFE-EDIT-1: a real double-click on Save makes one person; an email on
//       file opens "Already in Steward?" and Back to the form adds nobody
// Browser leg (real clicks on the built client):
//   §B1 Add person, Save: lands on their profile
//   §B2 Save and record a gift: the profile, with Record a gift open
//   §B3 Save and add another: the form stays, emptied, with "Added … Open"
//   §B4 Record a gift → "+ New person: '…'" → saves person and gift; the
//       campaign made inline ("+ New campaign: …") is on the gift; a second
//       gift shows the campaign as "Same as last"
//   §B5 the deposit sheet: six new names, line 1's campaign and fundraiser
//       carried down as "Same as last"; all six gifts carry them; Everyone +6
//   §B8 FIX-192: after each save, pick and refusal the cursor is where the next thing is typed
//   §B6 the next Save and record a gift starts from the last gift's campaign
//
// Planted defect (QUICKADD-1 report): the client drops `person` from the
// inline create, and §A1's refusal is what §B4 meets: red.
"use strict";
const path = require("path");
const http = require("http");
const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb, civilToday, browserLegOrSkip, SINK_PORT } = require("./helpers");
const { DIST } = require("./lib/dist");

const PASSWORD = "loadtest1234";
const ORG = "org_quickadd1";
const EMAIL = `${ORG}@test.local`;
const ME = "u_" + ORG;
const OTHER = "org_quickadd1b";
const APP = process.env.APP_URL || "http://localhost:4173";
const PW = path.join(process.env.PLAYWRIGHT_DIR || (process.env.HOME + "/steward-qa"), "node_modules", "playwright");
const optional = f => { try { return require(f); } catch { return null; } };

const sink = http.createServer((req, res) => { req.resume(); req.on("end", () => { res.writeHead(200, { "Content-Type": "application/json" }); res.end('{"id":"re_sink"}'); }); });

async function wipe(org) {
  const all = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  for (let pass = 0; pass < 5; pass++) {
    for (const t of all) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [org]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [org]).then(() => true).catch(() => false)) break;
  }
}
async function freshOrg() {
  await wipe(ORG); await wipe(OTHER);
  for (const [id, name] of [[ORG, "Quick Add Wrenfield Trust"], [OTHER, "Quick Add Other Org"]]) {
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,$2,$3,1,'active','team','America/New_York')`, [id, name, id.replace(/_/g, "-")]);
    await q(`UPDATE orgs SET onboarded_at=NOW() WHERE id=$1`, [id]);
  }
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Wren Holloway','admin')`, [ME, ORG, EMAIL, bcrypt.hashSync(PASSWORD, 4)]);
  await q(`INSERT INTO fin_funds (id,org_id,name) VALUES ('f_qa1_gen',$1,'General Operating')`, [ORG]);
  await q(`UPDATE orgs SET default_fund_id='f_qa1_gen' WHERE id=$1`, [ORG]);
  await q(`INSERT INTO giving_pages (id,org_id,slug,title) VALUES ('gp_qa1_ggc',$1,'ggc-qa1','Good Giving Challenge page')`, [ORG]);
  await q(`INSERT INTO appeals (id,org_id,name,created_by,created_by_name) VALUES ('apl_qa1_other',$1,'Not yours','system:test/quickadd1','QUICKADD-1 test')`, [OTHER]);
  return login(EMAIL, PASSWORD);
}
const everyone = async tok => { const r = await api("GET", "/donors/counts", tok); return Number(r.body && (r.body.total ?? r.body.everyone)) || 0; };
const giftCount = async () => Number((await q(`SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=$1`, [ORG]))[0].n);
const donorNamed = async name => (await q(`SELECT * FROM donors WHERE org_id=$1 AND name=$2 AND deleted_at IS NULL`, [ORG, name]));

(async () => {
  await new Promise(r => sink.listen(SINK_PORT, r)).catch(() => {});
  const tok = await freshOrg();
  const today = civilToday();

  // ── §A1 · NO PERSON, NO GIFT ───────────────────────────────────────────────
  const g0 = await giftCount();
  const a1 = await api("POST", "/gifts/new-person", tok, { amount: 40, date: today, type: "cash", payment_method: "Check" });
  ok("§A1 a new-person gift with no person is refused (400 no_person) and nothing is written",
    a1.status === 400 && a1.body.code === "no_person" && (await giftCount()) === g0, { status: a1.status, body: a1.body });

  // ── §A2 · PERSON AND GIFT IN ONE WRITE ─────────────────────────────────────
  const camp = await api("POST", "/gift-attribution/campaign", tok, { name: "Good Giving Challenge" });
  const campAgain = await api("POST", "/gift-attribution/campaign", tok, { name: "good giving challenge" });
  ok("§A2 \"+ New campaign\" makes one campaign; the same name again hands it back",
    camp.status === 201 && campAgain.status === 200 && campAgain.body.id === camp.body.id, { camp: camp.body, again: campAgain.body });
  const appeal = await api("POST", "/gift-attribution/appeal", tok, { name: "Match day", campaignId: camp.body.id });
  const pages = await api("GET", "/gift-attribution/page?q=good", tok);
  const page = (pages.body.rows || []).find(r => r.givingPageId === "gp_qa1_ggc");
  const before = await everyone(tok);
  const a2 = await api("POST", "/gifts/new-person", tok, {
    person: { firstName: "Ana", lastName: "Whitfield", email: "ana.whitfield@qa1.example.org", phone: "", address: "12 Fern Row", city: "Ely", state: "NC", zip: "27001" },
    amount: 75, date: today, type: "cash", payment_method: "Check", fund_id: "f_qa1_gen",
    campaign_id: camp.body.id, appealId: appeal.body.id, givingPageId: page && page.givingPageId, idempotencyKey: "qa1-a2" });
  const [ana] = await donorNamed("Ana Whitfield");
  const anaGifts = ana ? await q(`SELECT * FROM gifts WHERE org_id=$1 AND donor_id=$2`, [ORG, ana.id]) : [];
  ok("§A2 one request adds the person (actor-stamped, address kept) and records the gift on them",
    a2.status === 201 && a2.body.created === true && !!ana && ana.created_by === ME && ana.city === "Ely"
      && anaGifts.length === 1 && Number(anaGifts[0].amount) === 75 && a2.body.person.id === ana.id,
    { status: a2.status, body: a2.body && (a2.body.error || a2.body.code), ana: ana && { id: ana.id, by: ana.created_by }, gifts: anaGifts.length });
  ok("§A2 the gift carries the campaign, the appeal and the giving page",
    anaGifts[0] && anaGifts[0].campaign_id === camp.body.id && anaGifts[0].appeal_id === appeal.body.id && anaGifts[0].giving_page_id === "gp_qa1_ggc",
    anaGifts[0] && { c: anaGifts[0].campaign_id, a: anaGifts[0].appeal_id, p: anaGifts[0].giving_page_id });
  ok("§A2 Everyone goes up by one", (await everyone(tok)) === before + 1, { before, after: await everyone(tok) });

  // ── §A3 · THE SAME NAME OFFERS THE PERSON ON FILE ──────────────────────────
  const dup = await api("POST", "/gifts/new-person", tok, { person: { firstName: "ana", lastName: "whitfield" }, amount: 20, date: today, type: "cash" });
  ok("§A3 the same name again: 409, naming the person on file and asking to use them",
    dup.status === 409 && dup.body.code === "possible_duplicate" && dup.body.matches[0].id === (ana && ana.id)
      && /^Ana Whitfield is already on file.*Use that record\?$/.test(dup.body.sentence || ""), dup.body);
  const nBefore = (await q(`SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1`, [ORG]))[0].n;
  const use = await api("POST", "/gifts/new-person", tok, { useExistingId: ana && ana.id, amount: 20, date: today, type: "cash", idempotencyKey: "qa1-a3" });
  const nAfter = (await q(`SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1`, [ORG]))[0].n;
  ok("§A3 \"Use that record\" puts the gift on them and adds nobody",
    use.status === 201 && use.body.gift && use.body.gift.donor_id === (ana && ana.id) && nAfter === nBefore, { status: use.status, nBefore, nAfter });

  // ── §A4 · A REFUSED GIFT ADDS NOBODY ───────────────────────────────────────
  const refused = await api("POST", "/gifts/new-person", tok, { person: { firstName: "Corin", lastName: "Ashdown" }, amount: 30, date: today, appealId: "apl_qa1_other" });
  ok("§A4 another org's appeal refuses the gift, and Corin Ashdown is not added",
    refused.status === 404 && (await donorNamed("Corin Ashdown")).length === 0, { status: refused.status });

  // ── §A5 · SIX NEW DONORS ON ONE DEPOSIT SHEET ──────────────────────────────
  const six = ["Bea Lindqvist", "Cyrus Pemberton", "Dalia Okonkwo", "Elio Marchetti", "Fern Abernathy", "Gus Halvorsen"];
  const paste = six.map((n, i) => `${n}\t${25 * (i + 1)}`).join("\n");
  const slip = six.reduce((s, _, i) => s + 25 * (i + 1), 0);
  const before5 = await everyone(tok);
  const plan = await api("POST", "/deposits/plan", tok, { paste, depositDate: today, slipTotal: slip });
  const lines = ((plan.body && plan.body.lines) || []).map(l => ({ line: l.line, campaignId: camp.body.id, givingPageId: "gp_qa1_ggc",
    person: l.line === 1 ? { email: "bea@qa1.example.org" } : undefined }));
  const commit = await api("POST", "/deposits/commit", tok, { paste, depositDate: today, slipTotal: slip, lines });
  const sixGifts = await q(`SELECT d.name, d.email, g.campaign_id, g.giving_page_id FROM gifts g JOIN donors d ON d.id=g.donor_id
                             WHERE g.org_id=$1 AND d.name = ANY($2::text[])`, [ORG, six]);
  ok("§A5 the deposit sheet records six new donors' gifts, each with the campaign and the fundraiser page",
    commit.status < 300 && sixGifts.length === 6 && sixGifts.every(g => g.campaign_id === camp.body.id && g.giving_page_id === "gp_qa1_ggc"),
    { status: commit.status, err: commit.body && (commit.body.error || commit.body.message), n: sixGifts.length });
  ok("§A5 the email typed on a new person's line is on their record",
    sixGifts.some(g => g.name === "Bea Lindqvist" && g.email === "bea@qa1.example.org"), sixGifts.map(g => g.email));
  ok("§A5 Everyone goes up by 6", (await everyone(tok)) === before5 + 6, { before5, after: await everyone(tok) });

  // ── §A6 SAFE-EDIT-1 · a double-click makes one ──────────────────────────
  // Planted defect (run against main): without server/shared/requestKey.js both
  // creates write a row, so "one person" and "one task" go red.
  {
    const key = "rk_safeedit1_" + "a".repeat(12);
    const body = { name: "Wilhelmina Fennick", email: "wfennick@example.org", requestKey: key };
    const [r1, r2] = await Promise.all([api("POST", "/donors", tok, body), api("POST", "/donors", tok, body)]);
    const rows = await q(`SELECT id FROM donors WHERE org_id=$1 AND name='Wilhelmina Fennick' AND deleted_at IS NULL`, [ORG]);
    ok("§A6 two creates with one request key make one person, and both answers name them",
      rows.length === 1 && [r1.status, r2.status].sort().join() === "200,201" && r1.body.id === rows[0].id && r2.body.id === rows[0].id,
      { statuses: [r1.status, r2.status], ids: [r1.body && r1.body.id, r2.body && r2.body.id], rows });
    const r3 = await api("POST", "/donors", tok, body);
    ok("§A6 a third click, after both, is the same person again (repeated: true)", r3.status === 200 && r3.body.id === rows[0].id && r3.body.repeated === true, [r3.status, r3.body && r3.body.id]);
    const other = await api("POST", "/donors", tok, { name: "Wilhelmina Fennick", requestKey: "rk_safeedit1_" + "b".repeat(12) });
    ok("§A6 a new key is a new create (Save and add another)", other.status === 201 && other.body.id !== rows[0].id, [other.status]);
    await q(`UPDATE donors SET deleted_at=NOW() WHERE id=$1`, [other.body && other.body.id]);

    const tkey = "rk_safeedit1_" + "c".repeat(12);
    const tb = { title: "Call Wilhelmina about the spring visit", due: "2026-12-01", donorId: rows[0].id, type: "donor", requestKey: tkey };
    const [t1, t2] = await Promise.all([api("POST", "/tasks", tok, tb), api("POST", "/tasks", tok, tb)]);
    const tasks = await q(`SELECT id FROM tasks WHERE org_id=$1 AND donor_id=$2 AND title=$3`, [ORG, rows[0].id, tb.title]);
    ok("§A6 two task creates with one request key make one task", tasks.length === 1 && t1.body.id === t2.body.id, { statuses: [t1.status, t2.status], tasks });

    const ask = await api("POST", "/donors", tok, { name: "Wil Fennick", email: "WFennick@example.org", askFirst: true, requestKey: "rk_safeedit1_" + "d".repeat(12) });
    const none = await q(`SELECT id FROM donors WHERE org_id=$1 AND name='Wil Fennick'`, [ORG]);
    ok("§A6 an email already on someone is asked about BEFORE the create: 409 naming them, nobody added",
      ask.status === 409 && ask.body.error === "email_on_file" && (ask.body.others || [])[0] && ask.body.others[0].id === rows[0].id
      && /Open them, or add a new person anyway\?/.test(ask.body.sentence || "") && none.length === 0, [ask.status, ask.body, none]);
    const anyway = await api("POST", "/donors", tok, { name: "Wil Fennick", email: "WFennick@example.org", requestKey: "rk_safeedit1_" + "d".repeat(12) });
    ok("§A6 \"Add a new person anyway\" (the same key, without the question) adds them", anyway.status === 201 && anyway.body.name === "Wil Fennick", [anyway.status]);
    await q(`UPDATE donors SET deleted_at=NOW() WHERE id=$1`, [anyway.body && anyway.body.id]);

    // the Edit form sends every field back; a phone she did not touch is not rewritten
    await q(`UPDATE donors SET phone='617.555.0142' WHERE id=$1`, [rows[0].id]);
    const put = await api("PUT", `/donors/${rows[0].id}`, tok, { name: "Wilhelmina Fennick", email: "wfennick@example.org", phone: "617.555.0142", employer: "Harbor Mill", stage: "cultivate", status: "new", tags: [] });
    const [kept] = await q(`SELECT phone, employer FROM donors WHERE id=$1`, [rows[0].id]);
    ok("§A6 saving Edit with the phone untouched keeps it exactly as stored", put.status === 200 && kept.phone === "617.555.0142" && kept.employer === "Harbor Mill", [put.status, kept]);
    const put2 = await api("PUT", `/donors/${rows[0].id}`, tok, { name: "Wilhelmina Fennick", email: "wfennick@example.org", phone: "6175550199", stage: "cultivate", status: "new", tags: [] });
    const [typed] = await q(`SELECT phone FROM donors WHERE id=$1`, [rows[0].id]);
    ok("§A6 a phone she did change is still put in the one format", put2.status === 200 && typed.phone === "(617) 555-0199", [put2.status, typed]);

    const ids = [rows[0].id];
    const add = await api("POST", "/donors/bulk-tag", tok, { ids, tag: "Lantern Circle" });
    const off = await api("POST", "/donors/bulk-tag", tok, { ids, tag: "lantern circle", remove: true });
    const [t] = await q(`SELECT tags FROM donors WHERE id=$1`, [rows[0].id]);
    const back = await api("POST", "/donors/bulk-tag", tok, { ids: off.body.changedIds, tag: "Lantern Circle" });
    const [t3] = await q(`SELECT tags FROM donors WHERE id=$1`, [rows[0].id]);
    const tagsOf = x => (typeof x.tags === "string" ? JSON.parse(x.tags) : x.tags) || [];
    ok("§A6 bulk tag: Remove takes the tag off and names who changed; Undo (the same call back) puts it back",
      add.body.tagged === 1 && off.status === 200 && off.body.removed === 1 && (off.body.changedIds || []).join() === rows[0].id
      && !tagsOf(t).some(x => /lantern circle/i.test(x)) && back.body.tagged === 1 && tagsOf(t3).includes("Lantern Circle"), { add: add.body, off: off.body, t, t3 });
  }

  // ── BROWSER LEG ────────────────────────────────────────────────────────────
  const pw = optional(PW);
  const why = !pw ? "playwright not installed" : !require("fs").existsSync(path.join(DIST, "index.html")) ? "no client dist" : null;
  if (browserLegOrSkip(why, "(browser leg)")) { sink.close(); await closeDb(); summary(); return; }
  const { chromium } = pw;
  const browser = await chromium.launch();
  const pg = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const me = (await api("GET", "/me", tok)).body;
  await pg.addInitScript(([tk, u, o]) => {
    localStorage.setItem("npe_token", tk); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o);
  }, [tok, JSON.stringify(me.user || me), JSON.stringify(me.org || {})]);
  const consoleErrors = [];
  pg.on("pageerror", e => consoleErrors.push(String(e && e.message || e)));
  const open = async url => { await pg.goto(`${APP}${url}`, { waitUntil: "networkidle", timeout: 60000 }); };
  const shot = async name => { if (process.env.QUICKADD1_SHOTS) await pg.screenshot({ path: path.join(process.env.QUICKADD1_SHOTS, name + ".png"), fullPage: false }).catch(() => {}); };
  const tid = id => pg.locator(`[data-testid="${id}"]`).first();
  const addPerson = async (name, button) => {
    await open("/donors");
    await pg.getByRole("button", { name: "Add a person" }).first().click({ timeout: 20000 });
    await tid("add-name").fill(name);
    await shot(`add-${button}`);
    await pg.locator(`[data-testid="add-${button}"]`).first().click({ timeout: 5000 })
      .catch(() => pg.getByRole("button", { name: "Save", exact: true }).first().click({ timeout: 5000 }));
  };

  try {
    // §B1 · Save lands on the profile
    await addPerson("Hollis Brightwater", "save");
    await pg.waitForURL(u => /\/donors\/d_/.test(String(u)), { timeout: 15000 }).catch(() => {});
    const [hollis] = await donorNamed("Hollis Brightwater");
    await tid("dp-head").waitFor({ timeout: 20000 }).catch(() => {});
    await shot("b1-profile");
    ok("§B1 Add person → Save opens their new profile",
      !!hollis && pg.url().includes(`/donors/${hollis.id}`) && await tid("dp-head").isVisible().catch(() => false), pg.url());

    // §B2 · Save and record a gift opens the gift form on the profile
    await addPerson("Imogen Sallow", "save-gift");
    await pg.waitForURL(u => /\/donors\/d_/.test(String(u)), { timeout: 15000 }).catch(() => {});
    const [imogen] = await donorNamed("Imogen Sallow");
    await tid("dp-add-gift-form").waitFor({ timeout: 20000 }).catch(() => {});
    await shot("b2-gift-open");
    ok("§B2 Save and record a gift opens their profile with Record a gift open",
      !!imogen && pg.url().includes(`/donors/${imogen.id}`) && await tid("dp-add-gift-form").isVisible().catch(() => false), pg.url());
    const noneCarried = await pg.locator('[data-testid="dp-add-gift-form"] [data-testid$="-same"]').count().catch(() => -1);
    ok("§B2 with no gift typed yet this session, nothing reads \"Same as last\"", noneCarried === 0, noneCarried);

    // §B3 · Save and add another stays, emptied, and says who was added
    await addPerson("Jasper Quillon", "save-another");
    await tid("add-toast").waitFor({ timeout: 15000 }).catch(() => {});
    const toast = ((await tid("add-toast").innerText().catch(() => "")) || "").replace(/\s+/g, " ");
    const nameNow = await tid("add-name").inputValue().catch(() => "gone");
    await shot("b3-another");
    ok("§B3 Save and add another keeps the form, empty, with \"Added Jasper Quillon. Open\"",
      (await donorNamed("Jasper Quillon")).length === 1 && nameNow === "" && /Added Jasper Quillon\.\s*Open/.test(toast), { toast, nameNow });

    // §B8 · FIX-192: what she types next lands where it belongs. RED on main: Save switches its own button off, which
    // drops the cursor on the page, and the letters go nowhere. PLANTED: take the cursorTo call out of any one of them.
    const at = () => pg.evaluate(() => (document.activeElement && document.activeElement.getAttribute("data-testid")) || document.activeElement.tagName);
    await pg.keyboard.type("Mira");
    ok("§B8 after Save and add another, the next letters typed are in Full name", (await tid("add-name").inputValue().catch(() => "gone")) === "Mira", await at());
    await tid("add-name").fill("");
    await tid("add-save-another").click();
    ok("§B8 ...and Save with no name puts the cursor in Full name", (await at()) === "add-name", await at());
    await pg.route("**/donors", r => (r.request().method() === "POST" ? r.fulfill({ status: 500, contentType: "application/json", body: '{"error":"no"}' }) : r.continue()));
    await tid("add-name").fill("Mira Notsaved"); await tid("add-save-another").click();
    await tid("add-donor-error").waitFor({ timeout: 10000 }).catch(() => {}); await pg.waitForTimeout(300);
    ok("§B8 ...and a save that failed leaves her on the button she pressed, the name still typed", (await at()) === "add-save-another" && (await tid("add-name").inputValue()) === "Mira Notsaved", await at());
    await pg.unroute("**/donors");
    await pg.keyboard.press("Enter"); await tid("add-toast").getByText("Mira Notsaved").waitFor({ timeout: 10000 }).catch(() => {});
    ok("§B8 ...where Enter tries again, and it saves once", (await donorNamed("Mira Notsaved")).length === 1, await at());

    // §B4 · + New person inside Record a gift
    await open("/donors");
    await tid("donors-record-gift").click({ timeout: 20000 });
    await tid("record-gift-who").fill("Kit Ravensworth");
    await tid("record-gift-new-person").click({ timeout: 10000 });
    await tid("record-gift-np-first").waitFor({ timeout: 10000 }).catch(() => {}); const npAt = await at();   // there as soon as the boxes are
    await tid("record-gift-np-email").fill("kit@qa1.example.org");
    await tid("record-gift-amount").fill("60");
    await tid("record-gift-campaign").fill("Spring Lantern Night");
    await tid("record-gift-campaign-create").click({ timeout: 10000 });
    await tid("record-gift-campaign-picked").waitFor({ timeout: 10000 }).catch(() => {});
    await shot("b4-new-person");
    // Each save is waited for by what the screen shows once it's done: letters typed while it still runs go nowhere, and 1.5 s wasn't always enough.
    await tid("record-gift-save-another").click();
    await tid("record-gift-saved").waitFor({ timeout: 15000 }).catch(() => {});
    const [kit] = await donorNamed("Kit Ravensworth");
    const kitGifts = kit ? await q(`SELECT g.*, c.name AS cname FROM gifts g LEFT JOIN campaigns c ON c.id=g.campaign_id WHERE g.org_id=$1 AND g.donor_id=$2`, [ORG, kit.id]) : [];
    ok("§B4 Record a gift → + New person saves the person and the gift together, with the campaign made inline",
      !!kit && kit.email === "kit@qa1.example.org" && kitGifts.length === 1 && Number(kitGifts[0].amount) === 60 && kitGifts[0].cname === "Spring Lantern Night",
      { kit: !!kit, gifts: kitGifts.length, c: kitGifts[0] && kitGifts[0].cname, err: await tid("record-gift").innerText().catch(() => "") });
    ok("§B8 + New person had put the cursor in First name", npAt === "record-gift-np-first", npAt);
    await pg.keyboard.type("Jasper Qui");
    ok("§B8 after Save and add another, the next letters typed are in From", (await tid("record-gift-who").inputValue().catch(() => "gone")) === "Jasper Qui", await at());
    await tid("record-gift-matches").getByText("Jasper Quillon").first().click({ timeout: 10000 }); await pg.waitForTimeout(200);
    ok("§B8 choosing a person puts the cursor in Amount", (await at()) === "record-gift-amount", await at());
    // Jarvis, 29 Dec: Enter in From picked nobody, so the amount was typed into the name. Red: take onKeyDown off From.
    await tid("record-gift-who").fill(""); await tid("record-gift-who").focus();
    const inAmount = () => pg.waitForFunction(() => document.activeElement?.dataset.testid === "record-gift-amount", null, { timeout: 8000 }).catch(() => {});
    const fromNow = async () => ({ who: await tid("record-gift-who").inputValue(), at: await at(), marked: await pg.locator('[data-testid="record-gift-match"][aria-selected="true"]').evaluateAll(els => els.map(e => e.dataset.person)) });
    const typeFrom = async (text, settle = 1200) => { await tid("record-gift-who").fill(""); await tid("record-gift-who").focus(); await pg.keyboard.type(text); if (settle) await pg.waitForTimeout(settle); };
    await pg.keyboard.type("Jasper Quillon"); await pg.keyboard.press("Enter"); await inAmount();
    ok("§B8 Enter in From picks the person of exactly that name, pressed even before the matches are in, and the cursor is in Amount", (await at()) === "record-gift-amount" && (await tid("record-gift-who").inputValue()) === "Jasper Quillon", await at());
    await typeFrom("Jasper Quil"); await pg.keyboard.press("Enter"); await inAmount();
    ok("§B8 ...and part of a name picks the one match she can see", (await fromNow()).who === "Jasper Quillon" && (await at()) === "record-gift-amount", await fromNow());
    // The review of PR 1127: Enter and Save put a gift on somebody else. Red: pick the one match whoever it is; let Save look
    // the name up and take the first; take a repeated key; leave a waiting Enter to act on other words.
    for (const [id, name, employer, gave] of [["d_qa1_joann", "Joann Leeds", null, 0], ["d_qa1_dana", "Dana Reyes", "Acme Foundation", 0], ["d_qa1_mary1", "Mary Smith", null, 500],
      ["d_qa1_mary2", "Mary Smith", null, 0], ["d_qa1_zel1", "Zelda Abbot", null, 0], ["d_qa1_zel2", "Zelda Baker", null, 0], ["d_qa1_wes", "Wes Okafor", null, 0]])
      await q(`INSERT INTO donors (id,org_id,name,email,employer,total_giving,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,$6,'system:test/quickadd1','QUICKADD-1 test')`, [id, ORG, name, id + "@else.example.org", employer, gave]);
    const giftsOf = async id => (await q(`SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=$1 AND donor_id=$2`, [ORG, id]))[0].n;
    const said = async () => ((await tid("record-gift").innerText().catch(() => "")) || "").replace(/\s+/g, " ");
    await typeFrom("Ann Lee", 0); await pg.keyboard.press("Enter"); await pg.waitForTimeout(1200); const ann = await fromNow();
    await tid("record-gift-amount").fill("25"); await tid("record-gift-save-another").click(); await pg.waitForTimeout(1000);
    ok("§B8 a new \"Ann Lee\" is not Joann Leeds: Enter only marks, and Save asks who it is", ann.who === "Ann Lee" && ann.at === "record-gift-who" && ann.marked.join() === "d_qa1_joann" && (await giftsOf("d_qa1_joann")) === 0 && /Joann Leeds is marked, not chosen/.test(await said()), { ann, said: await said() });
    await typeFrom("Acme Foundation"); await pg.keyboard.press("Enter"); await pg.waitForTimeout(400); const acme = await fromNow();
    ok("§B8 ...nor is a new organization somebody who works there, even when she shows", acme.who === "Acme Foundation" && acme.at === "record-gift-who" && acme.marked.join() === "d_qa1_dana", acme);
    await pg.keyboard.press("Enter"); await inAmount();
    ok("§B8 ...and a second Enter picks whoever is marked", (await fromNow()).who === "Dana Reyes", await fromNow());
    await typeFrom("Zelda"); await pg.keyboard.down("Enter"); await pg.keyboard.down("Enter"); await pg.keyboard.down("Enter"); await pg.keyboard.up("Enter"); await pg.waitForTimeout(400); const held = await fromNow();
    ok("§B8 holding Enter down marks and goes no further", held.who === "Zelda" && held.marked.length === 1 && held.at === "record-gift-who", held);
    await typeFrom("Wes Okafor"); await pg.keyboard.type("x"); await pg.keyboard.press("Enter"); await pg.keyboard.press("Backspace"); await pg.waitForTimeout(1200); const back = await fromNow();
    ok("§B8 an Enter pressed on other words does nothing once she goes back to these", back.who === "Wes Okafor" && back.at === "record-gift-who" && !back.marked.length, back);
    await typeFrom("Mary Smith"); await tid("record-gift-amount").fill("40"); await tid("record-gift-save-another").click(); await pg.waitForTimeout(1000);
    ok("§B8 two people of one name and nobody chosen: Save asks which, and saves nothing", (await giftsOf("d_qa1_mary1")) + (await giftsOf("d_qa1_mary2")) === 0 && /more than one Mary Smith/.test(await said()), await said());
    await typeFrom("Mary Smith"); await pg.keyboard.press("ArrowDown"); await pg.keyboard.press("ArrowDown"); const mary = await fromNow();
    await tid("record-gift-amount").fill("40"); await tid("record-gift-save-another").click(); await tid("record-gift-saved").waitFor({ timeout: 10000 }).catch(() => {}); await pg.waitForTimeout(300);
    ok("§B8 ...and with the second one marked the gift is hers", mary.marked.join() === "d_qa1_mary2" && (await giftsOf("d_qa1_mary2")) === 1 && (await giftsOf("d_qa1_mary1")) === 0, { mary, first: await giftsOf("d_qa1_mary1"), second: await giftsOf("d_qa1_mary2"), said: await said() });
    await tid("record-gift-who").fill("qa1.example.org"); await tid("record-gift-match").nth(1).waitFor({ timeout: 10000 }).catch(() => {}); await pg.waitForTimeout(500);
    await tid("record-gift-who").press("Enter"); await pg.waitForTimeout(200);
    const many = await pg.locator('[data-testid="record-gift-match"]').evaluateAll(els => els.map(e => [e.getAttribute("aria-selected"), e.querySelector("span").textContent]));
    ok("§B8 with several matches the first Enter only marks one: nobody is picked unseen", many.length > 1 && many[0][0] === "true" && many.filter(m => m[0] === "true").length === 1 && (await at()) === "record-gift-who", { many, at: await at() });
    await pg.keyboard.press("ArrowDown"); await pg.keyboard.press("Enter"); await pg.waitForTimeout(300);
    ok("§B8 the arrow moves the mark, and Enter picks the marked person", (await tid("record-gift-who").inputValue()) === (many[1] && many[1][1]) && (await at()) === "record-gift-amount", { many, who: await tid("record-gift-who").inputValue() });
    await tid("record-gift-who").fill("Jasper Quillon"); await tid("record-gift-match").first().click({ timeout: 10000 }); await pg.waitForTimeout(200);
    await pg.route("**/donors/*/gifts", r => (r.request().method() === "POST" ? r.fulfill({ status: 500, contentType: "application/json", body: '{"error":"no"}' }) : r.continue()));
    await pg.keyboard.type("25"); await tid("record-gift-save-another").click();
    await tid("record-gift").getByRole("alert").first().waitFor({ timeout: 10000 }).catch(() => {}); await pg.waitForTimeout(300);
    ok("§B8 a gift that did not save leaves her on the button she pressed, the form as it was", (await at()) === "record-gift-save-another" && (await tid("record-gift-who").inputValue()) === "Jasper Quillon", await at());
    await pg.unroute("**/donors/*/gifts"); await tid("record-gift-who").fill(""); await tid("record-gift-amount").fill("");
    const sticky = ((await tid("record-gift-campaign-same").innerText().catch(() => "")) || "").replace(/\s+/g, " ");
    await shot("b4-sticky");
    ok("§B4 the next gift shows the campaign as \"Same as last\"", /Same as last/.test(sticky) && /Spring Lantern Night/.test(sticky), sticky);
    // FLOWS-7 (W-1112-Volunteers-03X): the From box shows the person on file
    // among its matches, above "+ New person", and choosing New for a name
    // that is exactly someone's asks first. Planted: the From search hiding an
    // exact match (match=person dropped) turns the first check red.
    await tid("record-gift-who").fill("kit ravensworth");
    await tid("record-gift-match").first().waitFor({ timeout: 10000 }).catch(() => {});
    const matchNames = await pg.locator('[data-testid="record-gift-match"]').allInnerTexts().catch(() => []);
    const order = await pg.evaluate(() => { const m = document.querySelector('[data-testid="record-gift-matches"]'), n = document.querySelector('[data-testid="record-gift-new-person"]');
      return m && n ? !!(m.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING) : null; });
    await shot("b4-matches");
    ok("§B4 FLOWS-7 a full name typed finds the person on file, listed above + New person",
      matchNames.some(t => /Kit Ravensworth/.test(t)) && order === true, { matchNames, order });
    await tid("record-gift-new-person").click({ timeout: 10000 }).catch(() => {});
    await tid("record-gift-already").waitFor({ timeout: 10000 }).catch(() => {});
    const alreadyText = ((await tid("record-gift-already").innerText().catch(() => "")) || "").replace(/\s+/g, " ");
    await shot("b4-already");
    ok("§B4 FLOWS-7 choosing New for a name on file asks first", /There's already a Kit Ravensworth\. Use that record\?/.test(alreadyText), alreadyText);
    await tid("record-gift-already-use").click().catch(() => {});
    await tid("record-gift-amount").fill("15");
    await tid("record-gift-save").click();
    await tid("record-gift").waitFor({ state: "detached", timeout: 15000 }).catch(() => {});
    const kitAll = kit ? await q(`SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=$1 AND donor_id=$2`, [ORG, kit.id]) : [{ n: 0 }];
    ok("§B4 \"Use that record\" puts the gift on Kit, and no second Kit is added",
      kitAll[0].n === 2 && (await donorNamed("Kit Ravensworth")).length === 1, kitAll[0]);

    // §B5 · the deposit sheet, six new names, sticky campaign and fundraiser
    const names = ["Lark Penhallow", "Milo Tregarth", "Nell Ashcombe", "Otto Brannagh", "Pia Underhill", "Quin Farrowby"];
    const before6 = await everyone(tok);
    await open("/app/fundraising?fr=deposits");
    await tid("add-a-deposit").click({ timeout: 20000 });
    await tid("deposit-paste").fill(names.map((n, i) => `${n}\t${10 * (i + 1)}`).join("\n"));
    await tid("deposit-slip-total").fill(String(names.reduce((s, _, i) => s + 10 * (i + 1), 0)));
    await tid("deposit-read").click();
    await pg.locator('[data-deposit-line="6"]').waitFor({ timeout: 20000 }).catch(() => {});
    await tid("deposit-campaign-1").fill("Good Giving");
    await pg.locator('[data-testid="deposit-campaign-1-opt"]').first().click({ timeout: 10000 }).catch(() => {});
    await tid("deposit-page-1").fill("Good Giving");
    await pg.locator('[data-testid="deposit-page-1-opt"]').first().click({ timeout: 10000 }).catch(() => {});
    await pg.waitForTimeout(500);
    const chips = await pg.locator('[data-testid$="-same"]').allInnerTexts().catch(() => []);
    await shot("b5-sheet");
    ok("§B5 lines 2 to 6 show the campaign and the fundraiser as \"Same as last\"",
      chips.filter(t => /Same as last/.test(t)).length >= 10, chips.length);
    await tid("deposit-commit").click({ timeout: 10000 }).catch(() => {});
    await pg.waitForTimeout(2500);
    const sheetGifts = await q(`SELECT g.campaign_id, g.giving_page_id FROM gifts g JOIN donors d ON d.id=g.donor_id
                                 WHERE g.org_id=$1 AND d.name = ANY($2::text[])`, [ORG, names]);
    await shot("b5-done");
    ok("§B5 all six new donors have gifts carrying the campaign and the fundraiser",
      sheetGifts.length === 6 && sheetGifts.every(g => g.campaign_id === camp.body.id && g.giving_page_id === "gp_qa1_ggc"), sheetGifts);
    ok("§B5 Everyone goes up by 6", (await everyone(tok)) === before6 + 6, { before6, after: await everyone(tok) });
    // §B6 · the next person through Save and record a gift starts from the last gift
    await addPerson("Rowan Tilby", "save-gift");
    await tid("dp-add-gift-form").waitFor({ timeout: 20000 }).catch(() => {});
    await tid("dp-gift-campaign-same").waitFor({ timeout: 10000 }).catch(() => {});
    const carried = ((await tid("dp-gift-campaign-same").innerText().catch(() => "")) || "").replace(/\s+/g, " ");
    await pg.locator('[data-testid="dp-add-gift-form"] input[placeholder="Amount ($)"]').first().fill("45");
    await shot("b6-carried");
    await tid("dp-add-gift-save").click();
    await tid("dp-add-gift-form").waitFor({ state: "detached", timeout: 15000 }).catch(() => {});
    const rowan = (await donorNamed("Rowan Tilby"))[0];
    const rg = rowan ? await q(`SELECT c.name AS cname, g.amount FROM gifts g LEFT JOIN campaigns c ON c.id=g.campaign_id WHERE g.org_id=$1 AND g.donor_id=$2`, [ORG, rowan.id]) : [];
    ok("§B6 Save and record a gift carries the last gift's campaign as \"Same as last\", and the gift saves with it",
      /Same as last: Spring Lantern Night/.test(carried) && rg.length === 1 && rg[0].cname === "Spring Lantern Night", { carried, rg });
    // §B7 SAFE-EDIT-1: a real double-click on Save makes one person
    await open("/donors");
    await pg.getByRole("button", { name: "Add a person" }).first().click({ timeout: 20000 });
    await tid("add-name").fill("Ottoline Brackwater");
    await tid("add-save").dblclick();
    await pg.waitForTimeout(2500);
    ok("§B7 a double-click on Save makes one person", (await donorNamed("Ottoline Brackwater")).length === 1, await donorNamed("Ottoline Brackwater"));
    await open("/donors");
    await pg.getByRole("button", { name: "Add a person" }).first().click({ timeout: 20000 });
    await tid("add-name").fill("Otto Brackwater");
    await tid("add-email").fill("wfennick@example.org");
    await tid("add-save").click();
    await tid("confirm-no").waitFor({ timeout: 10000 }).catch(() => {});
    const asked = ((await pg.locator("[role=dialog]").last().innerText().catch(() => "")) || "").replace(/\s+/g, " ");
    await tid("confirm-no").click().catch(() => {});
    await pg.waitForTimeout(800);
    ok("§B7 an email on file asks \"Open them, or add a new person anyway?\" before saving, and Back to the form adds nobody",
      /Already in Steward\?/.test(asked) && /Open them, or add a new person anyway\?/.test(asked) && (await donorNamed("Otto Brackwater")).length === 0
      && await tid("add-name").isVisible().catch(() => false), asked.slice(0, 200));
    ok("browser: no page errors", consoleErrors.length === 0, consoleErrors.slice(0, 3));
  } catch (e) {
    await shot("crash");
    ok("browser leg ran to its end", false, String((e && e.message) || e));
  }
  await browser.close();
  sink.close(); await closeDb(); summary();
})().catch(async e => { console.error(e); ok("suite ran", false, String(e && e.message)); await closeDb().catch(() => {}); summary(); });
