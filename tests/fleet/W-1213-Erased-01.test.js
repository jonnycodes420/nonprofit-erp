// fleet: "an erased person is reachable and actionable through the profile, top search, the report builder, Reports Ask, and Atlas, with live outreach controls and an 'Always include' automatic email radio ... Top search returns the erased $5 gift. Report builder counts 162 people including the 3 erased records and shows Erased person rows in preview, while Everyone counts 159 excluding them. Reports Ask answers 'Erased person has given $5 in 1 gift, all time.' Atlas answers 'I found 3 people matching Erased person' and lists all three with amounts."
// fixed by: SAFE-7
// inputs: a made-up person with an email, a phone and a $5 cash gift, erased (POST /donors/:id/erase); then every write or send the profile offered (note, touch, task, pledge, contact edit, visit, journey, sequence, payment link, automatic email, page link, video thanks, plan, gift), Brief me, Atlas on the erased record and by name, Reports Ask by name and by id, top search, the report builder's people, and the profile at 1440 (made-up data in the test's own org)
//
// SAFE-7. Once a person is erased, nothing can draft to them, contact them, enroll them, add to their record or describe
// them; the money the books keep stays. The one check is middleware/erasedGuard.js, mounted once above every router.
// PLANTED (before this suite was trusted): `return next();` as the guard's first line turns every route assertion in §1
// red (each answers 2xx or 4xx-not-410 and writes); NOT_ERASED dropped from shared/reportBuilder.js's people turns §4's
// builder count red; the erasedAt check removed from routes/why.js personAnswer turns §3's Ask-by-id red.
"use strict";
const fs = require("fs");
const path = require("path");
const { api, ok, q, browserLegOrSkip } = require("../helpers");
const { freshOrg, person, give, wait, run, PASSWORD } = require("./lib/org");
const { dayOffset } = require("../clock");
const { DIST } = require("../lib/dist");
const APP = process.env.APP_URL || "http://localhost:4173";
const ORG = "org_fleet_w1213eras";
const REFUSAL = /^This person was erased on [A-Z][a-z]{2} \d{1,2}, \d{4}\. Nothing can be added to or sent from their record\.$/;
const ONLY = /^This person was erased on [A-Z][a-z]{2} \d{1,2}, \d{4}\.$/;

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1213-Erased-01 (test)");
  const keep = await person(tok, "Orrin Talbot-Vey");
  await give(tok, keep, { amount: 40, date: dayOffset(-3) });
  const d = await person(tok, "Wrenna Quillfeather", { phone: "555-0100" });
  await give(tok, d, { amount: 5, date: dayOffset(-2), payment_method: "cash" });
  // SAFE-8: a 3 h shift before the erasure (the fleet's "Nov 24, 2026 3 h shift with Edit and Remove controls")
  const sh = await api("POST", `/donors/${d}/volunteer-hours`, tok, { date: dayOffset(-2), hours: 3, role: "Fleet desk" });
  const [jr] = await q(`INSERT INTO sequences (id, org_id, name, created_by, created_by_name) VALUES ('seq_w1213eras', $1, 'Fleet welcome', 'system:test', 'Test') ON CONFLICT DO NOTHING RETURNING id`, [ORG]).catch(() => [null]);
  await wait(800);
  const er = await api("POST", `/donors/${d}/erase`, tok, { confirm: "ERASE" });
  ok("setup: the person is erased", er.status === 200, er.body);
  const erasedAt = (await q("SELECT clock_timestamp() AS t"))[0].t;
  await wait(800);   // the after-change step runs after the gift; nothing it makes may survive for an erased person

  // §1 · every write or send that takes the person answers 410 with the one sentence, and writes nothing.
  const before = (await q(`SELECT
      (SELECT COUNT(*)::int FROM interactions WHERE org_id=$1 AND donor_id=$2) AS ints,
      (SELECT COUNT(*)::int FROM tasks WHERE org_id=$1 AND donor_id=$2) AS tasks,
      (SELECT COUNT(*)::int FROM pledges WHERE org_id=$1 AND donor_id=$2) AS pledges,
      (SELECT COUNT(*)::int FROM gifts WHERE org_id=$1 AND donor_id=$2) AS gifts,
      (SELECT CONCAT(tags, stage, assigned_to, in_pipeline) FROM donors WHERE org_id=$1 AND id=$2) AS worked,
      (SELECT COALESCE(email,'') || COALESCE(phone,'') FROM donors WHERE org_id=$1 AND id=$2) AS contact`, [ORG, d]))[0];
  const today = dayOffset(0);
  const WRITES = [
    ["Add a note", "POST", `/donors/${d}/interactions`, { type: "note", note: "probe", date: today }],
    ["Log a touch", "POST", `/donors/${d}/conversations`, { touchKind: "call", note: "probe", date: today, nextStep: { skipped: true } }],
    ["Add a task (donor_id)", "POST", "/tasks", { donor_id: d, title: "probe" }],
    ["Add a task (donorId)", "POST", "/tasks", { donorId: d, title: "probe" }],
    ["Record a pledge", "POST", `/donors/${d}/pledges`, { amount: 10, due_date: today }],
    ["Add email or phone", "PATCH", `/donors/${d}/contact`, { email: "back@fleet.invalid" }],
    ["Edit the record", "PUT", `/donors/${d}`, { name: "Wrenna Quillfeather", email: "back@fleet.invalid" }],
    ["Book a visit", "POST", `/donors/${d}/book-visit`, { start: `${today}T15:00:00Z`, end: `${today}T16:00:00Z` }],
    ["Add to a journey", "POST", `/journeys/${jr ? jr.id : "seq_w1213eras"}/apply`, { donorIds: [d] }],
    ["Start a journey (sequence)", "POST", `/sequences/${jr ? jr.id : "seq_w1213eras"}/enroll`, { donorIds: [d] }],
    ["Send a payment link", "POST", "/stripe/donation-page", { donorId: d, donorName: "x", donorEmail: "x@fleet.invalid" }],
    ["Automatic emails: Always include", "POST", `/donors/${d}/auto-email`, { mode: "always" }],
    ["Send their page link", "POST", `/donors/${d}/your-page-link`, {}],
    ["Record a video thank you", "POST", `/donors/${d}/video-thanks`, {}],
    ["Plan a follow-up", "POST", `/donors/${d}/plan`, {}],
    ["Start an email thread", "POST", `/donors/${d}/threads`, {}],
    ["Record a gift", "POST", `/donors/${d}/gifts`, { amount: 5, date: today }],
    ["Year-end statement", "POST", `/donors/${d}/year-end-statement`, {}],
    // FIX-241: a bulk change to people picked on a list, wherever on the list they are.
    ["Tag people in bulk", "POST", "/donors/bulk-tag", { ids: [keep, d], tag: "Probe", action: "add" }],
    ["Tag people in bulk, last of 6,000", "POST", "/donors/bulk-tag", { ids: [...Array.from({ length: 5999 }, (_, i) => `d_nobody_${i}`), d], tag: "Probe", action: "add" }],
    ["Move people to a stage in bulk", "PATCH", "/donors/bulk-stage", { ids: [d], stage: "solicit" }],
    ["Give people an owner in bulk", "PATCH", "/donors/bulk-assign", { ids: [d], assignedTo: `u_${ORG}` }],
    ["Add people to the pipeline", "POST", "/pipeline/add", { ids: [d] }],
    ["Automatic emails in bulk", "POST", "/donors/auto-email/bulk", { ids: [d], mode: "always" }],
    ["Add a relationship", "POST", `/donors/${d}/relationships`, { other: keep, type: "friend" }],
  ];
  for (const [label, m, p, b] of WRITES) {
    const r = await api(m, p, tok, b);
    ok(`§1 ${label}: 410 with the one sentence`, r.status === 410 && REFUSAL.test(r.body && r.body.sentence || ""), { status: r.status, body: JSON.stringify(r.body).slice(0, 200) });
  }
  // FIX-172: the check reads an address as the router does.
  const SAME = [["PATCH", `/Donors/${d}/contact`, { email: "back@fleet.invalid" }], ["POST", `/DONORS/${d}/interactions/`, { type: "note", note: "probe", date: today }]];
  for (const [m, p, b] of SAME) { const r = await api(m, p, tok, b); ok("§1 the same request, its address written another way: 410", r.status === 410 && REFUSAL.test(r.body && r.body.sentence || ""), r.status); }
  const after = (await q(`SELECT
      (SELECT COUNT(*)::int FROM interactions WHERE org_id=$1 AND donor_id=$2) AS ints,
      (SELECT COUNT(*)::int FROM tasks WHERE org_id=$1 AND donor_id=$2) AS tasks,
      (SELECT COUNT(*)::int FROM pledges WHERE org_id=$1 AND donor_id=$2) AS pledges,
      (SELECT COUNT(*)::int FROM gifts WHERE org_id=$1 AND donor_id=$2) AS gifts,
      (SELECT CONCAT(tags, stage, assigned_to, in_pipeline) FROM donors WHERE org_id=$1 AND id=$2) AS worked,
      (SELECT COALESCE(email,'') || COALESCE(phone,'') FROM donors WHERE org_id=$1 AND id=$2) AS contact`, [ORG, d]))[0];
  ok("§1 nothing was written to the record", JSON.stringify(after) === JSON.stringify(before) && after.contact === "", { before, after });
  ok("§1 their $5 gift stays (the books keep it)", after.gifts === 1, after);
  // FIX-283: a refused save is in no log, and the same press without them goes through.
  await wait(600);
  const logged = await q(`SELECT request_method, request_path FROM fin_audit_log WHERE org_id=$1 AND created_at > $2 AND (request_path ILIKE $3 OR to_jsonb(fin_audit_log.*)::text ~* 'probe|back@fleet')`, [ORG, erasedAt, `/donors/${d}/%`]);
  ok("§1 the audit log has no line for any of them", logged.length === 0, logged);
  const two = await person(tok, "Isolde Fairweather-Pim"), press = await api("POST", "/donors/bulk-tag", tok, { ids: [keep, two], tag: "Fleet pair", action: "add" });
  const pair = await q(`SELECT id FROM donors WHERE org_id=$1 AND tags::text LIKE '%Fleet pair%'`, [ORG]);
  ok("§1 the same press on the other two tags both, and says nobody was left out", press.status === 200 && pair.length === 2 && !(press.body || {}).erasedLeftOut, { body: press.body, pair });
  await api("DELETE", `/donors/${two}`, tok);
  const live = await api("POST", `/donors/${keep}/interactions`, tok, { type: "note", note: "still fine", date: today });
  ok("§1 a person who was not erased is written to as before", live.status === 201, live.status);
  const left = await api("DELETE", `/donors/${d}`, tok);
  ok("§1 left open on purpose: the record can still go to the trash", left.status !== 410, left.status);
  await q(`UPDATE donors SET deleted_at = NULL WHERE org_id=$1 AND id=$2`, [ORG, d]);

  // §2 · item 5: nothing open is left pointing at them (tasks, drafts, journey enrollments).
  const open = (await q(`SELECT
      (SELECT COUNT(*)::int FROM tasks WHERE org_id=$1 AND donor_id=$2 AND COALESCE(done,0)=0 AND voided_at IS NULL) AS tasks,
      (SELECT COUNT(*)::int FROM thank_you_drafts WHERE org_id=$1 AND donor_id=$2) AS drafts,
      (SELECT COUNT(*)::int FROM sequence_enrollments WHERE org_id=$1 AND donor_id=$2) AS enrollments`, [ORG, d]))[0];
  ok("§2 no open task, draft or journey enrollment points at the erased person", open.tasks === 0 && open.drafts === 0 && open.enrollments === 0, open);

  // §3 · Brief me, Atlas and Reports Ask say only that the person was erased.
  const brief = await api("POST", `/donors/${d}/brief`, tok, {});
  ok("§3 Brief me: the erasure and no facts", brief.status === 410 && ONLY.test(brief.body.sentence || "") && !/\$5|gift/i.test(JSON.stringify(brief.body)), brief.body);
  const atlasHere = await api("POST", "/atlas", tok, { text: "Brief me on this person", screen: { donorId: d } });
  const atlasText = JSON.stringify(atlasHere.body || {});
  ok("§3 Atlas on the erased record: the erasure and no facts", atlasHere.status < 300 && /This person was erased on [A-Z][a-z]{2} \d{1,2}, \d{4}\./.test(atlasText) && !/\$5/.test(atlasText), atlasText.slice(0, 400));
  const atlasName = await api("POST", "/atlas", tok, { text: "Tell me about Erased person" });
  ok("§3 Atlas by name finds no erased person", !JSON.stringify(atlasName.body || {}).includes(d), JSON.stringify(atlasName.body).slice(0, 400));
  const askName = await api("POST", "/ask", tok, { text: "How much has Erased person given?" });
  ok("§3 Reports Ask by name finds no erased person", !JSON.stringify(askName.body || {}).includes(d) && !/Erased person has given/.test(JSON.stringify(askName.body || {})), JSON.stringify(askName.body).slice(0, 400));
  const askId = await api("POST", "/ask", tok, { person: { donor: d, intent: "given" } });
  ok("§3 Reports Ask by id: the erasure and no facts", askId.status === 200 && ONLY.test(askId.body.sentence || "") && !/\$5/.test(JSON.stringify(askId.body)), askId.body);

  // §4 · no read surface finds them: top search (people and gifts) and the report builder.
  for (const term of ["Erased", "5", "Quillfeather"]) {
    const s = await api("GET", `/search?q=${encodeURIComponent(term)}`, tok);
    ok(`§4 top search "${term}" has no erased row`, s.status === 200 && !JSON.stringify(s.body).includes(d), JSON.stringify(s.body).slice(0, 300));
  }
  const rb = await api("POST", "/report-builder/run", tok, { definition: { entity: "people", columns: ["name", "lifetime"] } });
  const [ev] = await q(`SELECT COUNT(*)::int AS n FROM donors d WHERE d.org_id=$1 AND ${require("../../shared/numbers/everyone").EVERYONE("d")} AND d.is_sample IS NOT TRUE`, [ORG]);
  ok("§4 the report builder counts people the way Everyone does", rb.status === 200 && rb.body.totals.count === ev.n, { builder: rb.body && rb.body.totals, everyone: ev.n });
  ok("§4 and its preview has no erased row", !(rb.body.rows || []).some(r => r._pid === d || /Erased/.test(JSON.stringify(r))), rb.body.rows);

  await safe8(tok, d, keep, sh);

  // §5 · the profile: the erasure and the one line about money, and not one enabled action or "Always include".
  const PW = path.join(process.env.PLAYWRIGHT_DIR || path.join(process.env.HOME || "", "steward-qa"), "node_modules", "playwright");
  const why = !fs.existsSync(path.join(DIST, "index.html")) ? "(no client dist)" : !fs.existsSync(PW) ? "(playwright is not installed)" : null;
  if (browserLegOrSkip(why, "(browser leg)")) return;
  const lg = await api("POST", "/auth/login", null, { email: `${ORG}@fleet.test`, password: PASSWORD });
  // SAFE-8 §11: with the browser's back/forward cache on, as a person's browser has it (Playwright turns it off).
  const browser = await require(PW).chromium.launch({ ignoreDefaultArgs: ["--disable-back-forward-cache"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
      [lg.body.token, JSON.stringify(lg.body.user), JSON.stringify(lg.body.org)]);
    await page.goto(`${APP}/donors/${d}`, { waitUntil: "networkidle", timeout: 60000 });
    await page.locator('[data-testid="dp-erased"]').first().waitFor({ timeout: 20000 }).catch(() => {});
    const prof = page.locator('[data-testid="donor-profile"]');
    const txt = await prof.innerText().catch(() => "");
    const enabled = await prof.locator("button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]").evaluateAll(els =>
      els.filter(e => e.offsetParent).map(e => (e.innerText || e.getAttribute("aria-label") || e.value || "").trim()));
    ok("§5 the profile says the person was erased", /This person was erased on /.test(txt), txt.slice(0, 300));
    ok("§5 the one line about money is there, and no figure", /Their gifts stay on your books, on Finance's erased line, and in no total\./.test(txt) && !/\$\d/.test(txt), txt);
    ok("§5 no enabled action but Back", enabled.every(t => /^← Donors$/.test(t)), enabled);
    ok("§5 no Always include, and Automatic emails says why", !/Always include/.test(txt) && /Never included: this person was erased\./.test(txt), txt);
    ok("§5 the rail is still there, on its own ground", await page.locator('[data-testid="dp-right-rail"]').count() === 1);

    // §11 · SAFE-8 item 5: sign out from a profile, press Back once: the sign-in page, and nothing of the session kept.
    const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const p2 = await ctx2.newPage();
    await p2.goto(`${APP}/login`, { waitUntil: "domcontentloaded" });
    await p2.fill('input[type="email"]', `${ORG}@fleet.test`); await p2.fill('input[type="password"]', PASSWORD); await p2.click('button[type="submit"]');
    await p2.waitForURL(u => !/\/login/.test(String(u)), { timeout: 30000, waitUntil: "commit" });
    await p2.goto(`${APP}/donors/${keep}`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await p2.locator('[data-testid="donor-profile"]').first().waitFor({ timeout: 30000 }).catch(() => {});
    const seen = await p2.locator('[data-testid="donor-profile"]').innerText().catch(() => "");
    await p2.evaluate(() => { localStorage.setItem("steward_ask_thread", JSON.stringify([{ q: "Tell me about Orrin" }])); sessionStorage.setItem("steward_mic_asks", "[1]"); });
    await p2.locator("button.app-signout:visible, button:visible:has-text(\"Sign out\")").first().click();
    await p2.waitForURL(/\/login/, { timeout: 20000, waitUntil: "commit" });
    await p2.waitForLoadState("domcontentloaded");
    const kept = await p2.evaluate(() => [localStorage.getItem("npe_token"), localStorage.getItem("steward_ask_thread"), sessionStorage.getItem("steward_mic_asks")]);
    ok("§11 sign-out keeps no token, no Ask conversation and no mic asks", kept.every(v => v === null), kept);
    await p2.goBack({ waitUntil: "commit" }).catch(() => {});
    await p2.waitForURL(/\/login/, { timeout: 15000, waitUntil: "commit" }).catch(() => {});
    await p2.waitForTimeout(1500);
    const back = await p2.locator("body").innerText().catch(() => "");
    ok("§11 Back after sign-out shows the sign-in page, not the profile", /Orrin/.test(seen) && /\/login/.test(p2.url()) && !/Orrin Talbot-Vey/.test(back), { url: p2.url(), back: back.slice(0, 200) });
    // Playwright's Chrome never puts a page back on Back ("masked"); a person's Chrome does (reproduced in plain Chrome on
    // origin/main: the profile came back whole, signed out). What stops it there is the shell's own header, checked here.
    const shellHead = await fetch(`${APP}/donors/${keep}`, { headers: { accept: "text/html" } });
    ok("§11 the app shell is served no-store, so no browser keeps the signed-in page to put back", shellHead.headers.get("cache-control") === "no-store", shellHead.headers.get("cache-control"));
    await ctx2.close();
  } finally { await browser.close(); }
});

// ── SAFE-8 · AN ERASED PERSON APPEARS NOWHERE: NOT AS A ROW, A LINK, A QUEUE ITEM OR AN EXPORT LINE ──────────────────
// fleet (13 to 14 Dec): "Home Recent gifts shows a clickable 'Erased person $5 Dec 13, 2026' row. Finance Transactions
// shows 'Erased person' +$5 rows ... Report builder December results include two named 'Erased person $5' rows. The
// Atlas waiting queue holds two erased-person disambiguation questions ... Volunteers Records shows an erased person's
// Nov 24, 2026 3 h shift with Edit and Remove controls. The pass 40 full export donors.csv carries erased people as rows
// flagged Erased=Yes."
// PLANTED (before this section was trusted): gift rows reading the person's name (shared/numbers/giftPerson.js
// PERSON_NAME and PERSON_ID returning d.name and d.id, hideErasedRows a no-op) turned §6's four gift surfaces red.
const NAMED = /Erased person|Wrenna|Quillfeather|Former donor/;
async function safe8(tok, d, keep, sh) {
  const { ANON_GIFT, ERASED_VOLUNTEER } = require("../../shared/numbers/giftPerson");
  const AW = await import("../../shared/anonymousWords.js");
  ok("§6 the words are the gift form's own: an erased person's gift is an Anonymous gift", ANON_GIFT === AW.ANON_MARK);
  const from = dayOffset(-3), to = dayOffset(0);

  // §6 · item 1, as FIX-66 left it: an erased person's gift is in no list and no total (shared/numbers/countsInTotals.js);
  // it is on Finance's named erased line only. Every surface leaves the $5 out, and still names and links nobody erased.
  const fig = await api("GET", `/figures/gifts/rows?from=${from}&to=${to}&page=1&pageSize=200`, tok);
  ok("§6 the gifts figure (Home, every drawer, Atlas's lists): no $5 row, nobody erased named or linked",
    !(fig.body.rows || []).some(r => Number(r.amount) === 5 || NAMED.test(r.name) || r.donorId === d), fig.body.rows);
  ok("§6 and the total leaves the $5 out (40)", Number(fig.body.value) === 40, fig.body.value);
  const home = await api("GET", "/home/cards", tok);
  const rg = ((home.body || {}).recentGifts || {}).rows || [];
  ok("§6 Home Recent gifts: no $5 row, nothing to thank, nobody erased", !rg.some(r => r.cents === 500 || NAMED.test(r.name) || r.donorId === d), rg);
  const tx = await api("GET", `/finance/transactions?year=${to.slice(0, 4)}`, tok);
  const txs = Array.isArray(tx.body) ? tx.body : (tx.body.transactions || tx.body.rows || []);
  ok("§6 Finance Transactions: no +$5 line, and no person erased named", !txs.some(t => Number(t.amount) === 5 || NAMED.test(t.vendor_donor || "") || t.donor_id === d), txs.filter(t => Number(t.amount) === 5));
  const fin = (await api("GET", "/finance/summary", tok)).body || {};
  ok("§6 Finance's erased line carries the $5, with no name", JSON.stringify(fin.erased || fin.erasedLine || (fin.ledgerStatus && fin.ledgerStatus.foot) || {}).includes("erased") && !NAMED.test(JSON.stringify(fin)), fin.erased || (fin.ledgerStatus && fin.ledgerStatus.foot));
  const rb = await api("POST", "/report-builder/run", tok, { definition: { entity: "gifts", columns: ["donor", "amount", "date"] } });
  ok("§6 the report builder's gifts: no $5 row, nothing named", rb.status === 200
    && !(rb.body.rows || []).some(r => (/\b5(\.00)?\b/.test(JSON.stringify(r)) && JSON.stringify(r).includes(ANON_GIFT)) || NAMED.test(JSON.stringify(r)) || r._pid === d), rb.body.rows);
  ok("§6 and its total leaves the $5 out (40)", Math.round(Number(((rb.body.totals || {}).sums || [])[0] ? rb.body.totals.sums[0].cents / 100 : NaN)) === 40, rb.body.totals);
  const atl = await api("POST", "/atlas", tok, { text: "Show me gifts this week" });
  ok("§6 Atlas's gift list names and links no erased person", !NAMED.test(JSON.stringify(atl.body || {})) && !JSON.stringify(atl.body || {}).includes(d), JSON.stringify(atl.body).slice(0, 400));

  // §7 · item 2: no queue holds them, even rows written before the erasure (planted as they sat on staging).
  await q(`INSERT INTO voice_memos (id, org_id, text, source, status, created_by, read) VALUES ('vm_w1213_q', $1, 'Tell me about Erased person', 'atlas', 'needs_answers', $2,
            $3::jsonb) ON CONFLICT (id) DO NOTHING`, [ORG, "u_" + ORG, JSON.stringify({ atlas: { questions: [{ id: "q1", kind: "person", said: "Erased person", sums: true, sentence: "Two people match: Erased person ($5) and Erased person ($0). Which one?",
              // As on staging (vm_05f1…): every person a choice was erased, but "Both" (whichPerson's __all) is no person and kept it waiting.
              options: [{ id: d, name: "Erased person", lifetimeCents: 500 }, { id: "__all", name: "Both", detail: "Add their giving together" }] }] } })]);
  await q(`INSERT INTO voice_memos (id, org_id, text, source, status, created_by, read) VALUES ('vm_w1213_k', $1, 'Tell me about Orrin', 'atlas', 'needs_answers', $2,
            $3::jsonb) ON CONFLICT (id) DO NOTHING`, [ORG, "u_" + ORG, JSON.stringify({ atlas: { questions: [{ id: "q1", kind: "person", said: "Orrin", sums: true,
              // Asked before the erasure, so the sentence was frozen with their name then: it must never show again.
              sentence: "Two people match: Wrenna Quillfeather ($5) and Orrin Talbot-Vey ($40). Which one?",
              options: [{ id: d, name: "Wrenna Quillfeather", lifetimeCents: 500 }, { id: keep, name: "Orrin Talbot-Vey", lifetimeCents: 4000 }, { id: "__all", name: "Both", detail: "Add their giving together" }] }] } })]);
  await q(`INSERT INTO atlas_actions (id, org_id, request_id, kind, state, line, waits, actor_id, created_by, donor_id) VALUES ('aa_w1213', $1, 'vm_w1213_q', 'proposal', 'waiting', 'Log a note for Erased person?', true, 'atlas', $2, $3)
            ON CONFLICT (id) DO NOTHING`, [ORG, "u_" + ORG, d]).catch(e => ok("setup: a bell line planted (" + e.message + ")", false));
  await q(`INSERT INTO tasks (id, org_id, donor_id, title, done, created_by, created_by_name) VALUES ('t_w1213', $1, $2, 'Call Erased person', 1, 'system:test', 'Test') ON CONFLICT (id) DO NOTHING`, [ORG, d]);
  const act = await api("GET", "/atlas/activity", tok);
  const actS = JSON.stringify(act.body || {});
  ok("§7 Atlas's waiting queue: no question or line about the erased person", act.status === 200 && !NAMED.test(actS) && !actS.includes(d), actS.slice(0, 600));
  ok("§7 and a question with a live choice still waits, asking about that one only", /Orrin Talbot-Vey/.test(actS) && /Tell me about Orrin/.test(actS), actS.slice(0, 600));
  const one = await api("GET", "/atlas/vm_w1213_k", tok);
  const opts = ((one.body.request || one.body).questions || []).flatMap(x => x.options || []);
  ok("§7 the request itself offers only the live choice", opts.length === 1 && opts[0].id === keep, opts);
  const tasks = await api("GET", "/tasks?view=done", tok), tasksAll = await api("GET", "/tasks", tok);
  ok("§7 Tasks lists nothing for the erased person", !JSON.stringify([tasks.body, tasksAll.body]).includes(d), JSON.stringify(tasksAll.body).slice(0, 300));
  const un = await api("GET", "/acknowledgments/backlog", tok);
  ok("§7 the thank-you backlog holds no erased person", !JSON.stringify(un.body || {}).includes(d) && !NAMED.test(JSON.stringify(un.body || {})), JSON.stringify(un.body).slice(0, 300));
  const unf = await api("GET", `/figures/unthanked/rows?since=${from}&page=1&pageSize=200`, tok);
  ok("§7 the unthanked figure (Atlas's unthanked list) holds no erased person", !JSON.stringify(unf.body || {}).includes(d) && !NAMED.test(JSON.stringify(unf.body || {})), JSON.stringify(unf.body).slice(0, 300));
  const repair = require("../../scripts/ops/safe8-erased-queues");
  const { Pool } = require("pg"); const pool = new Pool({ connectionString: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest" });
  const c = await pool.connect();
  try { const f = await repair.scan(c, ORG); ok("§7 the repair's dry run finds both planted rows", f.atlas_questions.length === 2 && f.atlas_lines.length === 1, f); }
  finally { c.release(); await pool.end(); }

  // §8 · item 3: the shift is hours, not a person: in the totals, "Erased volunteer", no link, no Edit or Remove.
  ok("setup: the shift was logged before the erasure", sh.status === 201 && sh.body && sh.body.id, sh.body);
  const shifts = await api("GET", "/volunteer-hub/shifts?limit=50", tok);
  const s3 = (shifts.body.shifts || []).find(x => x.id === sh.body.id);
  ok("§8 Volunteers Records: the shift says Erased volunteer, opens no one, and is marked erased", !!s3 && s3.person_name === ERASED_VOLUNTEER && !s3.person_id && s3.erased === true && s3.hours === 3, s3);
  const ed = await api("PATCH", `/volunteer-shifts/${sh.body.id}`, tok, { hours: 1 });
  const rm = await api("DELETE", `/volunteer-shifts/${sh.body.id}`, tok);
  ok("§8 Edit and Remove are refused: the hours are kept", ed.status === 410 && rm.status === 410 && Number((await q(`SELECT hours FROM volunteer_shifts WHERE id=$1`, [sh.body.id]))[0].hours) === 3, [ed.status, rm.status]);
  const hrs = await api("GET", `/figures/volunteer-hours/rows?from=${from}&to=${to}&page=1&pageSize=200`, tok);
  ok("§8 the hours stay in the hour total, as an erased volunteer's", Number(hrs.body.value) === 3 && (hrs.body.rows || []).every(r => r.name === ERASED_VOLUNTEER && !r.donorId), hrs.body);

  // §9 · item 4: exports leave them out; their gifts are anonymous; the manifest says how many were left out.
  const zr = await fetch(`${require("../helpers").BASE}/org/export/csv`, { headers: { Authorization: "Bearer " + tok } });
  const zip = await require("jszip").loadAsync(Buffer.from(await zr.arrayBuffer()));
  const donorsCsv = await zip.file("donors.csv").async("string"), giftsCsv = await zip.file("gifts.csv").async("string"), readme = await zip.file("README.txt").async("string");
  ok("§9 donors.csv has no erased row and no Erased column", zr.status === 200 && !NAMED.test(donorsCsv) && !/,Erased(,|\r?\n)/.test(donorsCsv.split(/\r?\n/)[0]) && /Orrin Talbot-Vey/.test(donorsCsv), donorsCsv.slice(0, 300));
  ok("§9 gifts.csv carries the $5 as an Anonymous gift, with no email", /Anonymous gift,,/.test(giftsCsv) && !NAMED.test(giftsCsv), giftsCsv.slice(0, 400));
  ok("§9 the manifest says one person was left out because they were erased", /1 person was left out because they were erased/.test(readme)
    && /^1 person was left out/.test(JSON.parse(zr.headers.get("X-Steward-Export-Manifest") || "{}").leftOut || ""), readme);
  const full = await api("GET", "/org/export/full", tok);
  ok("§9 the full export's people leave them out too", !(((full.body || {}).tables || {}).donors || []).some(r => r.id === d), ((full.body || {}).tables || {}).donors);
  const dl = await fetch(`${require("../helpers").BASE}/donors/export/csv`, { headers: { Authorization: "Bearer " + tok } });
  ok("§9 the Donors list's export leaves them out", !NAMED.test(await dl.text()));

  // §10 · item 5's server half: answers that carry donor data are never kept (the browser half is tests/auth-revocation).
  const pr = await fetch(`${require("../helpers").BASE}/donors/${keep}`, { headers: { Authorization: "Bearer " + tok } });
  const ap = await fetch(`${require("../helpers").BASE}/report-builder/run`, { method: "POST", headers: { Authorization: "Bearer " + tok, "Content-Type": "application/json" }, body: JSON.stringify({ definition: { entity: "gifts", columns: ["donor"] } }) });
  ok("§10 a profile read is no-store, and a POST that answers with donors carries no freshness", pr.headers.get("cache-control") === "no-store" && !/max-age|public|immutable/i.test(ap.headers.get("cache-control") || "") && !ap.headers.get("expires"), [pr.headers.get("cache-control"), ap.headers.get("cache-control")]);
}
