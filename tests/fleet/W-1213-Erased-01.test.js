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
  const [jr] = await q(`INSERT INTO sequences (id, org_id, name, created_by, created_by_name) VALUES ('seq_w1213eras', $1, 'Fleet welcome', 'system:test', 'Test') ON CONFLICT DO NOTHING RETURNING id`, [ORG]).catch(() => [null]);
  await wait(800);
  const er = await api("POST", `/donors/${d}/erase`, tok, { confirm: "ERASE" });
  ok("setup: the person is erased", er.status === 200, er.body);
  await wait(800);   // the after-change step runs after the gift; nothing it makes may survive for an erased person

  // §1 · every write or send that takes the person answers 410 with the one sentence, and writes nothing.
  const before = (await q(`SELECT
      (SELECT COUNT(*)::int FROM interactions WHERE org_id=$1 AND donor_id=$2) AS ints,
      (SELECT COUNT(*)::int FROM tasks WHERE org_id=$1 AND donor_id=$2) AS tasks,
      (SELECT COUNT(*)::int FROM pledges WHERE org_id=$1 AND donor_id=$2) AS pledges,
      (SELECT COUNT(*)::int FROM gifts WHERE org_id=$1 AND donor_id=$2) AS gifts,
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
    ["Add a relationship", "POST", `/donors/${d}/relationships`, { other: keep, type: "friend" }],
  ];
  for (const [label, m, p, b] of WRITES) {
    const r = await api(m, p, tok, b);
    ok(`§1 ${label}: 410 with the one sentence`, r.status === 410 && REFUSAL.test(r.body && r.body.sentence || ""), { status: r.status, body: JSON.stringify(r.body).slice(0, 200) });
  }
  const after = (await q(`SELECT
      (SELECT COUNT(*)::int FROM interactions WHERE org_id=$1 AND donor_id=$2) AS ints,
      (SELECT COUNT(*)::int FROM tasks WHERE org_id=$1 AND donor_id=$2) AS tasks,
      (SELECT COUNT(*)::int FROM pledges WHERE org_id=$1 AND donor_id=$2) AS pledges,
      (SELECT COUNT(*)::int FROM gifts WHERE org_id=$1 AND donor_id=$2) AS gifts,
      (SELECT COALESCE(email,'') || COALESCE(phone,'') FROM donors WHERE org_id=$1 AND id=$2) AS contact`, [ORG, d]))[0];
  ok("§1 nothing was written to the record", JSON.stringify(after) === JSON.stringify(before) && after.contact === "", { before, after });
  ok("§1 their $5 gift stays (the books keep it)", after.gifts === 1, after);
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

  // §5 · the profile: the erasure and the one line about money, and not one enabled action or "Always include".
  const PW = path.join(process.env.PLAYWRIGHT_DIR || path.join(process.env.HOME || "", "steward-qa"), "node_modules", "playwright");
  const why = !fs.existsSync(path.join(DIST, "index.html")) ? "(no client dist)" : !fs.existsSync(PW) ? "(playwright is not installed)" : null;
  if (browserLegOrSkip(why, "(browser leg)")) return;
  const lg = await api("POST", "/auth/login", null, { email: `${ORG}@fleet.test`, password: PASSWORD });
  const browser = await require(PW).chromium.launch();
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
    ok("§5 the one line about money is there, and no figure", /Their gifts stay in your totals because your books must keep them\./.test(txt) && !/\$\d/.test(txt), txt);
    ok("§5 no enabled action but Back", enabled.every(t => /^← Donors$/.test(t)), enabled);
    ok("§5 no Always include, and Automatic emails says why", !/Always include/.test(txt) && /Never included: this person was erased\./.test(txt), txt);
    ok("§5 the rail is still there, on its own ground", await page.locator('[data-testid="dp-right-rail"]').count() === 1);
  } finally { await browser.close(); }
});
