// tests/connect2/square1.js: SQUARE-1. EVERY PAYMENT A SOURCE HOLDS, IN STEWARD EXACTLY ONCE.
// A part of connect2-sources (the connections suite).
//
//   §1  NOT SET UP IS NOT READ. A connected Square with no location chosen can be checked any number of
//       times: nothing comes in and its history is not marked as read.
//   §2  SEE IT FIRST. With a location saved, a check (a person's or the schedule's) still writes nothing. The
//       preview counts what is held, what looks like a gift already here and what is new, and writes nothing.
//   §3  IMPORT DOES WHAT THE PREVIEW SAID, to the count and the cent: the 30-day-old payment, the 400-day-old one
//       (Square's own default stops at a year) and the one whose payer is only a customer id all come in.
//   §4  A TYPED GIFT IS A QUESTION. The $3,000 somebody typed stays one gift with one open question that names
//       who typed it. Two equal typed gifts and two equal payments are two questions about two gifts.
//   §5  A second read asks and adds nothing.
//   §6  "Same gift" puts the payment's id on the typed gift and leaves its fund and note alone. "Two gifts" adds
//       the payment once. A typed gift deleted since can't swallow the payment.
//   §7  A location added later has its own history previewed and read; the first one's is not read twice.
//   §8  The officer can look at none of it and change none of it.
//   §9  Every screen agrees on the money afterwards (assertSurfacesAgree).
//   §10 The repair script counts, then clears, only a source that never had a location.
//   §11 The screen (browser): Save locations opens the preview, Not yet writes nothing, Import brings it in, and
//       the questions are answered there.
//
// HOW IT GOES RED (run against main): §1 backfilled_at is set by the empty check; §3 the 30-day-old payment never
// comes in; §4 the typed $3,000 is two gifts and no question.
"use strict";
const fs = require("fs");
const http = require("http");
const path = require("path");
const bcrypt = require("bcryptjs");
const { execFileSync } = require("child_process");
const { browserLegOrSkip } = require("../helpers");
const { DIST } = require("../lib/dist");
const { testNow } = require("../clock");

const ORG = "org_sq1", ORG_B = "org_sq1b";
const DOMAIN = "sq1-fixture.org", PASSWORD = "loadtest1234";
const TABLES = ["merge_proposals", "data_health_dismissals", "data_health_runs", "gift_duplicate_questions", "giving_recurring", "imports", "threads", "tasks",
  "interactions", "connection_checks", "thank_you_drafts", "fin_transactions", "gifts", "giving_sources", "donors", "budgets", "accounts", "fin_funds", "users"];
const back = n => new Date(testNow() - n * 86400000).toISOString().slice(0, 10);
const D = back(2);

const pay = (id, loc, on, cents, extra = {}) => ({ id, location_id: loc, status: "COMPLETED", created_at: `${on}T17:04:05Z`, source_type: "CARD",
  total_money: { amount: cents, currency: "USD" }, amount_money: { amount: cents, currency: "USD" }, ...extra });
const by = (first, last) => ({ buyer_email_address: `${first.toLowerCase()}@${DOMAIN}`, billing_address: { first_name: first, last_name: last } });
// Made-up people. LOC_GIVE is not the seller's main location, which is the only one Square answers for by default.
const PAYMENTS = [
  pay("sqp_dana", "LOC_GIVE", D, 300000, by("Dana", "Reyes")),            // typed in by hand already
  pay("sqp_edge", "LOC_GIVE", back(9), 50000, by("Dana", "Reyes")),       // three days from a typed $500: outside the window
  pay("sqp_twin1", "LOC_GIVE", D, 2000, by("Omar", "Field")),             // two typed $20 gifts, two $20 payments
  pay("sqp_twin2", "LOC_GIVE", D, 2000, by("Omar", "Field")),
  pay("sqp_month", "LOC_GIVE", back(30), 5000, by("Priya", "Lane")),
  pay("sqp_old", "LOC_GIVE", back(400), 7500, by("Wes", "Marsh")),
  pay("sqp_cust", "LOC_GIVE", back(20), 12500, { customer_id: "CUST_1" }),
  pay("sqp_nobody", "LOC_GIVE", back(19), 1000),
  pay("sqp_shop", "LOC_MAIN", back(5), 4500, by("Lesson", "Buyer")),
  pay("sqp_two", "LOC_TWO", back(40), 6000, by("Nell", "Hart")),
];
const LOCATIONS = [["LOC_MAIN", "Front desk"], ["LOC_GIVE", "Giving table"], ["LOC_TWO", "Gala"]].map(([id, name]) => ({ id, name, status: "ACTIVE" }));
const HELD = { count: 8, cents: 300000 + 50000 + 2000 + 2000 + 5000 + 7500 + 12500 + 1000 };
const seen = [];
function square(req, res) {
  const url = new URL(req.url, "http://x"), p = url.pathname, s = url.searchParams;
  const send = (code, body) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
  seen.push(req.method + " " + p);
  if (req.method !== "GET") return send(405, {});
  if (p === "/square/v2/locations") return send(200, { locations: LOCATIONS });
  if (p === "/square/v2/customers/CUST_1") return send(200, { customer: { id: "CUST_1", given_name: "Ines", family_name: "Park", email_address: `ines@${DOMAIN}` } });
  if (p !== "/square/v2/payments") return send(404, { errors: [{ code: "NOT_FOUND" }] });
  // Square's own defaults: the main location, and a year back. Three to a page, so the cursor is walked.
  const loc = s.get("location_id") || "LOC_MAIN", from = s.get("begin_time") || new Date(testNow() - 365 * 86400000).toISOString();
  const all = PAYMENTS.filter(x => x.location_id === loc && x.created_at >= from).sort((a, b) => a.created_at < b.created_at ? -1 : 1);
  const at = Number(s.get("cursor") || 0);
  return send(200, { payments: all.slice(at, at + 3), ...(at + 3 < all.length ? { cursor: String(at + 3) } : {}) });
}

async function reset(q, org) {
  for (let i = 0; i < 8; i++) {
    for (const t of TABLES) await q(`DELETE FROM ${t} WHERE org_id=$1`, [org]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [org]).then(() => true).catch(() => false)) return;
    await new Promise(r => setTimeout(r, 300));
  }
}

async function seed(q, org) {
  const n = org === ORG ? "a" : "b";
  await reset(q, org);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,$2,$3,1,'active','team','UTC')`,
    [org, `Square One ${n}`, `square-one-${n}`]);
  const hash = bcrypt.hashSync(PASSWORD, 4);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$5,'Rosa Admin','admin'),($6,$2,$4,$5,'Otto Officer','staff')`,
    [`u_sq1${n}_a`, org, `admin-${n}@${DOMAIN}`, `officer-${n}@${DOMAIN}`, hash, `u_sq1${n}_o`]);
  await q(`INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ($1,$3,'General',false),($2,$3,'Building',true)`, [`ff_sq1${n}_gen`, `ff_sq1${n}_bld`, org]);
  await q(`INSERT INTO donors (id,org_id,name,email,status,stage,total_giving,gift_count,created_by,created_by_name) VALUES
           ($1,$3,'Dana Reyes',$4,'active','steward',3500,2,'system:test','test'),($2,$3,'Omar Field',$5,'active','steward',40,2,'system:test','test')`,
    [`d_sq1${n}_dana`, `d_sq1${n}_omar`, org, `dana@${DOMAIN}`, `omar@${DOMAIN}`]);
  for (const [id, donor, amount, on, fund, note] of [["big", "dana", 3000, D, "bld", "Handed over at the gala"], ["edge", "dana", 500, back(12), "gen", null],
    ["twin1", "omar", 20, D, "gen", null], ["twin2", "omar", 20, D, "gen", null]])
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,fund_id,notes,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'cash',$6,$7,$8,'Rosa Admin')`,
      [`g_sq1${n}_${id}`, org, `d_sq1${n}_${donor}`, amount, on, `ff_sq1${n}_${fund}`, note, `u_sq1${n}_a`]);
  return n;
}

const counts = async (q, org) => (await q(`SELECT (SELECT COUNT(*) FROM gifts WHERE org_id=$1)::int AS gifts, (SELECT COUNT(*) FROM donors WHERE org_id=$1)::int AS donors,
  (SELECT COUNT(*) FROM gift_duplicate_questions WHERE org_id=$1)::int AS questions, (SELECT COUNT(*) FROM imports WHERE org_id=$1)::int AS runs`, [org]))[0];

async function run({ ok, login, api, q, mockPort }) {
  const server = http.createServer(square);
  await new Promise((r, j) => server.once("error", j).listen(mockPort, r));
  try {
    const n = await seed(q, ORG);
    const tok = await login(`admin-${n}@${DOMAIN}`), off = await login(`officer-${n}@${DOMAIN}`);
    const src = (await api("POST", "/giving-sources", tok, { provider: "square", credentials: { accessToken: "sq_test_token" }, defaultFundId: `ff_sq1${n}_gen` })).body;
    ok("§0 Square connects", !!src.id, JSON.stringify(src));
    const S = `/giving-sources/${src.id}`;
    const row = async () => (await q(`SELECT backfilled_at, config FROM giving_sources WHERE id=$1`, [src.id]))[0];
    const gift = async key => q(`SELECT id, donor_id, fund_id, notes, external_id FROM gifts WHERE org_id=$1 AND (external_id=$2 OR also_external_ids @> $3::jsonb)`, [ORG, key, JSON.stringify([key])]);
    const asks = async () => (await api("GET", "/giving-sources/duplicates", tok)).body.questions || [];
    const before = await counts(q, ORG);

    // ── §1 ─────────────────────────────────────────────────────────────────
    const c0 = (await api("POST", S + "/sync", tok, {})).body;
    ok("§1 a check with no location goes through and brings nothing in", c0.ok === true && (await counts(q, ORG)).gifts === before.gifts, JSON.stringify(c0).slice(0, 300));
    ok("§1 its history is not marked as read", (await row()).backfilled_at === null, JSON.stringify(await row()));
    const early = await api("POST", S + "/import", tok, {});
    ok("§1 it can't be imported before a location is chosen", early.status === 400, String(early.status));

    // ── §2 ─────────────────────────────────────────────────────────────────
    const saved = await api("PATCH", S, tok, { config: { locationIds: ["LOC_GIVE"], importApproved: { locations: ["LOC_GIVE"] } } });
    ok("§2 saving the location says there is a first read to look at", saved.body.firstRead === true, JSON.stringify(saved.body));
    await api("POST", S + "/sync", tok, {});
    const after = await counts(q, ORG);
    ok("§2 a check before Import writes nothing", JSON.stringify(after) === JSON.stringify(before), JSON.stringify({ before, after }));
    const card = (((await api("GET", "/connections", tok)).body.cards) || []).find(c => c.provider === "square") || {};
    ok("§2 the card's one step is to see what will come in", card.flow && card.flow.step && card.flow.step.label === "See what will come in", JSON.stringify(card.flow));
    const pv = (await api("POST", S + "/preview", tok, {})).body;
    ok("§2 the preview holds every payment at the chosen location, to the cent", pv.held && pv.held.count === HELD.count && pv.held.cents === HELD.cents && pv.since === back(400),
      JSON.stringify(pv.held && { ...pv.held, since: pv.since }));
    ok("§2 three look like gifts typed in by hand, four are new, one names nobody",
      pv.ask && pv.ask.count === 3 && pv.askByHand === 3 && pv.fresh.count === 4 && pv.nobody.count === 1, JSON.stringify(pv).slice(0, 600));
    ok("§2 the parts add up to what is held", pv.held && ["ask", "fresh", "onFile", "nobody", "unreadable"].reduce((t, k) => t + pv[k].cents, 0) === pv.held.cents);
    ok("§2 looking writes nothing", JSON.stringify(await counts(q, ORG)) === JSON.stringify(before));

    // ── §8 the officer ─────────────────────────────────────────────────────
    const no = [await api("POST", S + "/preview", off, {}), await api("POST", S + "/import", off, {})].map(r => r.status);
    ok("§8 the officer can't preview or import", no.every(x => x === 403), no.join());

    // ── §3 ─────────────────────────────────────────────────────────────────
    const stale = await api("POST", S + "/import", tok, { locationIds: ["LOC_TWO"] });
    ok("§3 Import for locations other than the ones looked at is refused", stale.status === 409, String(stale.status));
    const im = (await api("POST", S + "/import", tok, { locationIds: pv.locationIds })).body || {};
    const now = await counts(q, ORG);
    ok("§3 Import writes what the preview said was new, to the cent", im.ok === true && pv.fresh && im.giftsCreated === pv.fresh.count && im.centsCreated === pv.fresh.cents
      && now.gifts - before.gifts === pv.fresh.count, JSON.stringify({ im, now }).slice(0, 500));
    ok("§3 and asks what the preview said it would ask", pv.ask && im.duplicateQuestions === pv.ask.count && now.questions === pv.ask.count, JSON.stringify(now));
    ok("§3 the 30-day-old payment is here", (await gift("square:sqp_month")).length === 1);
    ok("§3 the 400-day-old payment is here", (await gift("square:sqp_old")).length === 1);
    const [cust] = await q(`SELECT d.name FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.org_id=$1 AND g.external_id='square:sqp_cust'`, [ORG]);
    ok("§3 a payment that names only a customer is on that person", cust && cust.name === "Ines Park", JSON.stringify(cust));
    ok("§3 the shop's payment is not", (await gift("square:sqp_shop")).length === 0);
    const r3 = await row();
    ok("§3 now its history is read, and the approval is used up", r3.backfilled_at !== null && !r3.config.importApproved && (r3.config.historyReadFor || []).join() === "LOC_GIVE", JSON.stringify(r3));

    // ── §4 ─────────────────────────────────────────────────────────────────
    const dana = await q(`SELECT id FROM gifts WHERE org_id=$1 AND donor_id='d_sq1a_dana' AND ROUND(amount*100)=300000`, [ORG]);
    ok("§4 the typed $3,000 is still one gift", dana.length === 1, `${dana.length} gifts of $3,000`);
    const open = await asks();
    const qd = open.find(x => x.existingGiftId === "g_sq1a_big");
    ok("§4 and one open question that says who typed it", qd && /\$3,000 gift Rosa Admin entered by hand/.test(qd.sentence), JSON.stringify(qd));
    ok("§4 two equal typed gifts are asked about once each", open.filter(x => /twin/.test(x.existingGiftId)).map(x => x.existingGiftId).sort().join() === "g_sq1a_twin1,g_sq1a_twin2",
      JSON.stringify(open.map(x => x.existingGiftId)));
    ok("§4 a payment three days from a typed gift is its own gift", (await gift("square:sqp_edge")).length === 1);

    // ── §5 ─────────────────────────────────────────────────────────────────
    const again = (await api("POST", S + "/sync", tok, {})).body, now2 = await counts(q, ORG);
    ok("§5 a second read adds nothing and asks nothing", again.giftsCreated === 0 && now2.gifts === now.gifts && now2.questions === now.questions && now2.donors === now.donors, JSON.stringify(now2));

    // ── §6 ─────────────────────────────────────────────────────────────────
    if (qd) {
      const no2 = await api("POST", `/giving-sources/duplicates/${qd.id}/same-gift`, off, {});
      ok("§8 the officer can't answer", no2.status === 403, String(no2.status));
      const same = await api("POST", `/giving-sources/duplicates/${qd.id}/same-gift`, tok, {});
      const g = await gift("square:sqp_dana");
      ok("§6 Same gift: the typed gift carries the payment's id and keeps its fund and note", same.status === 200 && g.length === 1 && g[0].id === "g_sq1a_big"
        && g[0].external_id === "square:sqp_dana" && g[0].fund_id === "ff_sq1a_bld" && g[0].notes === "Handed over at the gala", JSON.stringify(g));
    } else ok("§6 Same gift has a question to answer", false);
    const [t1, t2] = open.filter(x => /twin/.test(x.existingGiftId));
    if (t1 && t2) {
      const two = await api("POST", `/giving-sources/duplicates/${t1.id}/keep-both`, tok, {});
      const omar = await q(`SELECT id FROM gifts WHERE org_id=$1 AND donor_id='d_sq1a_omar'`, [ORG]);
      ok("§6 Two gifts: the payment is added once, to the same person", two.status === 200 && omar.length === 3, JSON.stringify({ two: two.body, n: omar.length }));
      await q(`DELETE FROM gifts WHERE id=$1`, [t2.existingGiftId]);
      const gone = await api("POST", `/giving-sources/duplicates/${t2.id}/same-gift`, tok, {});
      ok("§6 a typed gift deleted since can't swallow the payment", gone.status === 409 && (await asks()).some(x => x.id === t2.id), JSON.stringify(gone.body));
      const late = await api("POST", `/giving-sources/duplicates/${t2.id}/keep-both`, tok, {});
      ok("§6 and Two gifts still brings it in", late.status === 200 && (await q(`SELECT id FROM gifts WHERE org_id=$1 AND donor_id='d_sq1a_omar'`, [ORG])).length === 3);
    } else ok("§6 Two gifts has questions to answer", false);
    const now3 = await counts(q, ORG);
    await api("POST", S + "/sync", tok, {});
    ok("§6 a read after the answers changes nothing", JSON.stringify({ ...(await counts(q, ORG)), runs: 0 }) === JSON.stringify({ ...now3, runs: 0 }));

    // ── §7 ─────────────────────────────────────────────────────────────────
    await api("PATCH", S, tok, { config: { locationIds: ["LOC_GIVE", "LOC_TWO"] } });
    const pv2 = (await api("POST", S + "/preview", tok, {})).body;
    ok("§7 the preview is the new location's history alone", pv2.held && pv2.held.count === 1 && pv2.fresh.count === 1 && (pv2.locationIds || []).join() === "LOC_TWO", JSON.stringify(pv2).slice(0, 300));
    await api("POST", S + "/sync", tok, {});
    ok("§7 a check in between keeps reading the first and leaves the new one", (await gift("square:sqp_two")).length === 0);
    await api("POST", S + "/import", tok, { locationIds: pv2.locationIds });
    ok("§7 Import brings in its 40-day-old payment and nothing twice", (await gift("square:sqp_two")).length === 1 && (await counts(q, ORG)).gifts === now3.gifts + 1);

    // ── §9 ─────────────────────────────────────────────────────────────────
    try { await require("../lib/surfacesAgree").assertSurfacesAgree(ORG, { token: tok, label: "after the Square import" }); ok("§9 every screen agrees on the money", true); }
    catch (e) { ok("§9 every screen agrees on the money", false, e.message.slice(0, 1500)); }

    // ── §10 ────────────────────────────────────────────────────────────────
    await seed(q, ORG_B);
    await q(`INSERT INTO giving_sources (id,org_id,provider,display_name,status,backfilled_at,config) VALUES ('gs_sq1_old',$1,'square','Square','active',NOW(),NULL)`, [ORG_B]);
    const script = (...a) => execFileSync(process.execPath, [path.join(__dirname, "../../scripts/ops/square1-first-read.js"), ...a], { env: process.env, encoding: "utf8" }).trim();
    const dry = script(`--org=${ORG_B}`);
    const [k1] = await q(`SELECT backfilled_at FROM giving_sources WHERE id='gs_sq1_old'`);
    ok("§10 the dry run counts one and changes nothing", /^dry run: no_location 1, saved_later 0\./.test(dry) && k1.backfilled_at !== null, dry);
    const did = script(`--org=${ORG_B}`, "--apply");
    const [k2] = await q(`SELECT backfilled_at FROM giving_sources WHERE id='gs_sq1_old'`);
    ok("§10 --apply clears it, and a second run finds none", /^applied: no_location 1/.test(did) && k2.backfilled_at === null && /no_location 0/.test(script(`--org=${ORG_B}`)), did);
    ok("§10 the source that has read its history is left alone", /no_location 0, saved_later 0/.test(script(`--org=${ORG}`)));

    await browser({ ok, api, q });
    ok("§0 Steward only ever read from Square", seen.length > 0 && seen.every(s => s.startsWith("GET ")));
  } finally {
    await new Promise(r => server.close(r));
    await reset(q, ORG); await reset(q, ORG_B);
  }
}

// ── §11 the screen ───────────────────────────────────────────────────────
async function browser({ ok, api, q }) {
  let chromium = null;
  try { ({ chromium } = require(path.join(process.env.PLAYWRIGHT_DIR || (process.env.HOME + "/steward-qa"), "node_modules", "playwright"))); } catch {}
  const why = !chromium ? "Playwright not found" : !fs.existsSync(path.join(DIST, "index.html")) ? "client/dist not built" : "";
  if (browserLegOrSkip(why, "square1 §11")) return;
  await seed(q, ORG_B);
  const APP = process.env.APP_URL || "http://localhost:4173", shots = process.env.SQUARE1_SHOTS || "";
  const enter = async (b, email, size) => {
    const auth = (await api("POST", "/auth/login", null, { email, password: PASSWORD })).body;
    const ctx = await b.newContext({ viewport: size, serviceWorkers: "block" });
    await ctx.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
      [auth.token, JSON.stringify(auth.user), JSON.stringify(auth.org)]);
    const page = await ctx.newPage();
    await page.goto(APP + "/app/settings?section=connections", { waitUntil: "networkidle", timeout: 20000 }).catch(() => {});
    await page.locator('[data-testid="conn-card"][data-key="square"] [data-testid="conn-button"]').click({ timeout: 15000 });
    return { page, token: auth.token, id: s => page.locator(`[data-testid="${s}"]`) };
  };
  const b = await chromium.launch();
  const shot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, name + ".png") }); };
  try {
    const admin = (await api("POST", "/auth/login", null, { email: `admin-b@${DOMAIN}`, password: PASSWORD })).body.token;
    await api("POST", "/giving-sources", admin, { provider: "square", credentials: { accessToken: "sq_test_token" }, defaultFundId: "ff_sq1b_gen" });
    const before = await counts(q, ORG_B);
    const { page, id } = await enter(b, `admin-b@${DOMAIN}`, { width: 1440, height: 1000 });
    await id("gs-square-locations").click(); await page.getByLabel("Giving table").check(); await shot(page, "1-locations");
    await id("gs-square-save").click();
    await id("gs-preview").waitFor({ timeout: 15000 });
    const words = (await id("gs-preview").innerText()).replace(/\s+/g, " ");
    ok("§11 saving the locations opens the preview with its counts", /Square holds 8 payments since .*\$3,800/.test(words) && /3 look like gifts already logged by hand/.test(words) && /4 are new/.test(words), words.slice(0, 500));
    await id("gs-preview-ask").locator("summary").click(); await shot(page, "2-preview");
    ok("§11 a count opens its payments", /Dana Reyes, \$3,000.*Rosa Admin entered by hand/s.test(await id("gs-preview-ask").innerText()));
    await id("gs-preview-later").click();
    ok("§11 Not yet writes nothing", JSON.stringify(await counts(q, ORG_B)) === JSON.stringify(before));
    await id("gs-see-first").waitFor(); await shot(page, "3-not-yet");
    ok("§11 the tile offers the preview again, and no Check now", (await id("gs-check-now").count()) === 0);
    await id("gs-see-first").click(); await id("gs-preview").waitFor({ timeout: 15000 }); await id("gs-preview-import").click();
    await id("gs-said").waitFor({ timeout: 30000 });
    ok("§11 Import says what it did", /4 gifts came in from Square\. 3 payments are waiting/.test(await id("gs-said").innerText()), await id("gs-said").innerText());
    await id("gs-same-gift-row").first().waitFor(); await shot(page, "4-imported");
    const low = page.locator('[data-testid="conn-detail"][data-key="square"] [data-testid="connections-view"]');
    await low.getByText("3 payments from Square look like gifts").waitFor({ timeout: 10000 }).catch(() => {});
    ok("§11 the panel under the tile says the same thing", !/Choose which locations/.test(await low.innerText()) && /3 payments from Square look like gifts/.test(await low.innerText()), (await low.innerText()).slice(0, 300));
    ok("§11 the panel is drawn once, not once more for every answer (CONNECT-5)", await page.locator('[data-testid="conn-detail"][data-key="square"] [data-testid="connections-view"]').count() === 1
      && await id("gs-same-gift").count() === 1);
    const danaRow = id("gs-same-gift-row").filter({ hasText: "Dana Reyes" });
    await danaRow.locator('[data-testid="gs-same"]').click(); await danaRow.waitFor({ state: "detached" });
    const [g] = await q(`SELECT external_id FROM gifts WHERE id='g_sq1b_big'`);
    ok("§11 Same gift is answered on the tile", g && g.external_id === "square:sqp_dana" && (await id("gs-same-gift-row").count()) === 2, JSON.stringify(g));
    await id("gs-same-gift-row").first().locator('[data-testid="gs-two"]').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="gs-same-gift-row"]').length === 1);
    ok("§11 so is Two gifts", (await counts(q, ORG_B)).gifts === before.gifts + 5); await shot(page, "5-answered");
    const o = await enter(b, `officer-b@${DOMAIN}`, { width: 390, height: 844 });
    await o.id("gs-same-gift-row").first().waitFor({ timeout: 15000 }); await o.id("gs-same-gift").scrollIntoViewIfNeeded(); await shot(o.page, "6-officer-phone");
    ok("§11 the officer reads the question and can't answer it", await o.id("gs-same").first().isDisabled() && await o.id("gs-two").first().isDisabled());
    ok("§11 nothing runs off a phone's screen", await o.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  } catch (e) { ok("§11 ran to the end", false, e.message.slice(0, 600)); }
  finally { await b.close(); }
}

module.exports = { run };
