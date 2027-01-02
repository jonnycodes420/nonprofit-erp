// tests/fix71.test.js: FIX-71's one new suite. Guards donor data and money.
//
//   §1 HISTORY. A phone edit writes a History line that says who, when, from what and to what; so does a change a second
//      file makes, and a change on a person nobody opened (a bulk tag). The org next door never sees it. An erased person's
//      values are gone from person_changes, from History and from every look at the table.
//   §2 A BIG JOB. A file of more than 10,000 rows shows on Home with its progress while it runs (import, then undo), says
//      in the bell that it ended, emails the person who started it once, and the undo asks the database for a small number
//      of statements, not one for each person: 300 people who were already here are put back as they were.
//   §4 THE BELL RINGS FOR MONEY (FIX-77 item 4). A gift of the org's big-gift size or more, a refund, a declined monthly
//      card, an import done and an import undone are each a line in the bell that opens its record; a gift under the
//      size, and the org next door, ring nothing. Each person turns each kind off for herself, and nothing is emailed.
//   §3 NOTHING GOES STALE. The check that fails a list or a count that reads once and listens for nothing: every screen
//      passes it, and a planted one does not.
//
// HOW IT GOES RED (each planted and seen red, 19 Dec): §1 drop trg_person_changed; §2 put a statement per person back in
// server/core/importPeople.js; §3 is its own plant. On main all three fail: there is no line, no card and no check.
// §4 pressed (28 Dec): on main the bell stays open over a pressed line, on the gift's own page and while a page loads (red, 2).
// §4 (FIX-77, 21 Dec): on main the bell has no gift, refund, card or import line and /me/bell-prefs is a 404 (red, 9 of 9);
// planted, each red: bell.js reading prefs as all on (the switch), and bellMoney.js without its floor (the $50 gift).
"use strict";
const bcrypt = require("bcryptjs");
const { testNow } = require("./clock");
const { ok, summary, login, api, q, closeDb, civilToday, browserLegOrSkip } = require("./helpers");
const { assertSurfacesAgree } = require("./lib/surfacesAgree");
const ORG = "org_fix71", NEXT = "org_fix71_next", PASSWORD = "fixseventyone123";
const path = require("path"), fs = require("fs");
const { DIST } = require("./lib/dist");
const APP = process.env.APP_URL || "http://localhost:4173";
const PW = path.join(process.env.PLAYWRIGHT_DIR || (process.env.HOME + "/steward-qa"), "node_modules", "playwright");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 60000) => { for (const end = testNow() + ms; testNow() < end; await sleep(250)) { const r = await f(); if (r) return r; } return null; };

async function freshOrg(id, name, who) {
  const tables = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  for (let pass = 0; pass < 5; pass++) {
    for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [id]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [id]).then(() => true).catch(() => false)) break;
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,legal_name,staff_mail_enabled,onboarded_at) VALUES ($1,$2,$3,1,'active','team',$2,true,NOW())`, [id, name, id.replace(/_/g, "-")]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,$5,'admin')`, ["u_" + id, id, `${id}@test.local`, bcrypt.hashSync(PASSWORD, 4), who]);
  return login(`${id}@test.local`, PASSWORD);
}
const commit = async (tok, fileName, grid, answers = {}) => {
  const b = { fileName, sheets: [{ name: "Sheet1", grid }], answers };
  const u = (await api("POST", "/sheet-import/understand", tok, b)).body;
  return { b: { ...b, fileKey: u.fileKey }, u };
};
const lines = async (tok, id) => ((await api("GET", `/donors/${id}/history`, tok)).body.rows || []).map(r => `${r.user_name} | ${r.description}`);

(async () => {
  // A red past the deadline says which step it was on, for how long, and what the import's card last said (Jan 2: it stopped once, silent).
  let step = "§1", since = performance.now(), last = null; const at = s => { step = s; since = performance.now(); last = null; };
  const deadline = setTimeout(() => { console.error(`fix71: past its 170 s deadline, ${Math.round((performance.now() - since) / 1000)} s into ${step}${last ? ", the card said " + JSON.stringify(last) : ""}`); process.exit(1); }, 170000);
  const tok = await freshOrg(ORG, "Fix Seventy One", "Wren Tester"), next = await freshOrg(NEXT, "Next Door", "Odell Nextdoor");
  const made = await api("POST", "/donors", tok, { name: "Marlowe Fenwick", email: "marlowe@fenwick.test", phone: "555-010-0259" });
  const id = made.body.id || (made.body.donor || {}).id;

  // ── §1 HISTORY ──────────────────────────────────────────────────────────
  const edit = await api("PATCH", `/donors/${id}/contact`, tok, { phone: "555-010-0281" });
  const h1 = await until(async () => { const l = await lines(tok, id); return l.some(x => /0281/.test(x)) && l; }, 8000) || await lines(tok, id);
  ok("§1 a phone edit is a History line with who, the old number and the new", edit.status === 200 && h1.some(l => /^Wren Tester \| .*phone.*555-010-0259.*555-010-0281/.test(l)), h1);
  const [row] = await q(`SELECT * FROM person_changes WHERE org_id=$1 AND donor_id=$2 AND after ? 'phone' ORDER BY created_at DESC LIMIT 1`, [ORG, id]);
  ok("§1 … stamped with the person who made it", row && row.created_by === "u_" + ORG && row.created_by_name === "Wren Tester" && row.after.phone === "555-010-0281", row);
  const bulk = await api("POST", "/donors/bulk", tok, { ids: [id], action: "tag", value: "Choir", tag: "Choir", tags: ["Choir"] });
  const second = await commit(tok, "second file.csv", [["Name", "Email", "City", "State"], ["Marlowe Fenwick", "marlowe@fenwick.test", "Duluth", "MN"], ["Ada Penn", "ada@penn.test", "Ely", "MN"]]);
  const c2 = await api("POST", "/sheet-import/commit", tok, second.b);
  // The file's name comes from the request's audit row, written just after the response (middleware/auditTrail.js, on finish).
  const h2 = await until(async () => { const l = await lines(tok, id); return l.some(x => /Duluth/.test(x) && /second file/.test(x)) && l; }, 8000) || await lines(tok, id);
  ok("§1 a change a file made is a line too, and names the file", c2.status === 201 && h2.some(l => /Duluth/.test(l) && /second file/.test(l)), [c2.status, bulk.status, h2]);
  ok("§1 the org next door reads none of it", [403, 404].includes((await api("GET", `/donors/${id}/history`, next)).status) || !(await lines(next, id)).length);
  const er = await api("POST", `/donors/${id}/erase`, tok, { confirm: "ERASE" });
  const kept = await q(`SELECT COUNT(*)::int AS n FROM person_changes WHERE org_id=$1 AND donor_id=$2`, [ORG, id]), h3 = JSON.stringify((await api("GET", `/donors/${id}/history`, tok)).body);
  // A line's own id is random hex, and once held "0281" by chance (al_c8e31d7e3020281e59b4), which read as her phone number left behind.
  const stays = /0259|0281|Duluth|marlowe@/i.exec(h3.replace(/\b[a-z]{1,6}_[0-9a-f]{16,}\b/g, ""));
  ok("§1 an erased person's old and new values are gone", er.status === 200 && kept[0].n === 0 && !stays, [er.status, er.body, kept, stays && stays[0], h3.slice(0, 300)]);

  // ── §4 THE BELL RINGS FOR MONEY ─────────────────────────────────────────
  at("§4 the bell"); const BELL = "org_fix71_bell", bt = await freshOrg(BELL, "Fix Seventy One Bell", "Rhea Tester");
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Ossian Tester','admin')`, ["u2_" + BELL, BELL, `${BELL}.two@test.local`, bcrypt.hashSync(PASSWORD, 4)]);
  const bt2 = await login(`${BELL}.two@test.local`, PASSWORD);
  await q(`UPDATE orgs SET call_gift_floor_cents=100000 WHERE id=$1`, [BELL]);
  const today = civilToday();
  const who = (await api("POST", "/donors", bt, { name: "Ada Quillfeather", email: "ada@quill.test" })).body;
  const ada = who.id || (who.donor || {}).id;
  const giftOf = r => (r.body && (r.body.gift || {}).id) || (r.body && r.body.id);
  const big1 = await api("POST", `/donors/${ada}/gifts`, bt, { amount: 1500, date: today });
  const small = await api("POST", `/donors/${ada}/gifts`, bt, { amount: 50, date: today });
  const g1 = giftOf(big1);
  const bellOf = async t => ((await api("GET", "/atlas/activity", t)).body.items || []).filter(i => /^bell:/.test(String(i.id)));
  const b1 = await bellOf(bt);
  const gifts1 = b1.filter(i => i.kind === "gift");
  ok("§4 a gift of the org's size or more is a line in the bell that opens the gift; one under it is not", big1.status < 300 && small.status < 300 && gifts1.length === 1
    && gifts1[0].line === "Ada Quillfeather gave $1,500" && /^Recorded by you · \d{1,2}:\d\d [AP]M$/.test(gifts1[0].detail) && gifts1[0].link.tab === "donor" && gifts1[0].link.donorId === ada && gifts1[0].link.anchor === `gift-${g1}`, [big1.status, small.status, b1]);
  const rf = await api("POST", `/gifts/${g1}/refund`, bt, { amount: 200, date: today, reason: "Part was a mistake" });
  const refunds = (await bellOf(bt)).filter(i => i.kind === "refund");
  ok("§4 a refund is a line that opens the gift it refunds", rf.status < 300 && refunds.length === 1 && refunds[0].line === "$200 was refunded to Ada Quillfeather" && /^By you · /.test(refunds[0].detail) && refunds[0].link.anchor === `gift-${g1}`, [rf.status, rf.body, refunds]);
  await q(`INSERT INTO payment_recovery_events (id,org_id,donor_id,subscription_id,type,stripe_event_id,detail) VALUES ('pre_f77bell',$1,$2,'sub_f77bell','payment_failed','evt_f77bell','{"amount":25}')`, [BELL, ada]);
  const cards = (await bellOf(bt)).filter(i => i.kind === "card_failed");
  ok("§4 a declined monthly card is a line that opens the person", cards.length === 1 && cards[0].line === "Ada Quillfeather’s $25 monthly gift was declined" && /^The card was refused · /.test(cards[0].detail) && cards[0].link.donorId === ada, cards);
  const fileB = await commit(bt, "bell test.csv", [["Name", "Email", "Gift Amount", "Gift Date"], ["Bram Oakhollow", "bram@oak.test", "40", today], ["Cleo Fernsby", "cleo@fern.test", "60", today]]);
  const cb = await api("POST", "/sheet-import/commit", bt, fileB.b), bimp = cb.body.importId;
  const imports = (await bellOf(bt)).filter(i => i.kind === "import");
  ok("§4 an import that finished is a line naming its file that opens the import", cb.status === 201 && imports.length === 1 && imports[0].line === "Your import finished" && /^“bell test\.csv”: 2 people and 2 gifts \(\$100\) added · \d/.test(imports[0].detail)
    && imports[0].link.tab === "imports" && imports[0].link.importId === bimp, [cb.status, imports]);
  const rv = await api("POST", `/imports/${bimp}/reverse`, bt, {});
  const undone = await until(async () => { const l = (await bellOf(bt)).filter(i => i.kind === "import_undone"); return l.length && l; }, 20000) || [];
  ok("§4 an import undone is a line that opens the import", rv.status < 300 && undone.length === 1 && undone[0].line === "“bell test.csv” was undone" && /^By you\. What it added is taken back · \d/.test(undone[0].detail) && undone[0].link.importId === bimp, [rv.status, undone]);
  const off = await api("PUT", "/me/bell-prefs", bt, { gift: false });
  const big2 = await api("POST", `/donors/${ada}/gifts`, bt, { amount: 2000, date: today });
  const mine = (await bellOf(bt)).filter(i => i.kind === "gift"), theirs = (await bellOf(bt2)).filter(i => i.kind === "gift");
  ok("§4 she turns gifts off for herself: her bell has none, her colleague's still rings", off.status === 200 && off.body.kinds.gift === false && off.body.kinds.refund === true && big2.status < 300
    && mine.length === 0 && theirs.length === 2 && /\$2,000/.test(theirs[0].line), [off.status, off.body, mine, theirs]);
  ok("§4 … and her other kinds still ring", (await bellOf(bt)).some(i => i.kind === "refund"));
  ok("§4 the org next door hears none of it", !(await bellOf(next)).length);
  // FIX-118 · THE NUMBER, THE SEEN TIME, A LIMIT A KIND, AND ONE FAILURE ALONE. (Red on main, 28 Dec: the number, the late gift,
  // the refund under 45 gifts and the kinds that still answer. Planted: one .catch around every kind in bell.js, red.)
  const act = async t => (await api("GET", "/atlas/activity", t)).body, seenOf = async u => (await q(`SELECT bell_seen_at AS at FROM users WHERE id=$1`, [u]))[0].at.toISOString();
  const [A1, A2] = ["u_" + BELL, "u2_" + BELL], open = async t => api("POST", "/me/bell-seen", t, { at: (await act(t)).newest });
  await q(`INSERT INTO org_memberships (id,user_id,org_id,role,created_by) VALUES ('om_f118',$1,$2,'staff','system:test')`, [A2, NEXT]);
  await q(`UPDATE org_memberships SET bell_seen_at='2026-01-01' WHERE id='om_f118'`); await q(`UPDATE users SET bell_seen_at='2026-01-01' WHERE org_id=$1`, [NEXT]);
  await q(`UPDATE users SET bell_seen_at=NOW() - interval '3 days' WHERE org_id=$1`, [BELL]);
  const n1 = await act(bt2), n0 = await act(bt);
  ok("§4 FIX-118: the number counts what her colleague did, and none of her own doing", n1.news === n1.items.filter(i => i.fresh).length && n1.items.some(i => i.fresh && i.kind === "gift" && /^Recorded by Rhea Tester · /.test(i.detail)) && n1.news === 6
    && n0.news === 1 && n0.items.filter(i => i.fresh).map(i => i.kind).join() === "card_failed", [n1.news, n0.news, n1.items.filter(i => i.fresh).map(i => [i.kind, i.line, i.detail])]);
  const seenBefore = await seenOf(A2); await act(bt2); await act(bt2);
  const kept2 = await seenOf(A2), op = await open(bt2), n2 = await act(bt2), at2 = await seenOf(A2);
  ok("§4 FIX-118: reading the bell changes nothing; opening it clears the number, and it stays clear", seenBefore === kept2 && op.status === 200 && n2.news === 0 && n2.items.length === n1.items.length && at2 === n1.newest, [seenBefore, kept2, op.status, n2.news, at2, n1.newest]);
  await api("POST", "/me/bell-seen", bt2, { at: "2026-02-02T00:00:00Z" }); const back = await seenOf(A2);
  const bad = await api("POST", "/me/bell-seen", bt2, { at: "soon" });
  const [others] = await q(`SELECT (SELECT COUNT(*) FROM users WHERE org_id=$1 AND bell_seen_at <> '2026-01-01')::int AS u, (SELECT COUNT(*) FROM org_memberships WHERE id='om_f118' AND bell_seen_at <> '2026-01-01')::int AS m`, [NEXT]);
  ok("§4 FIX-118: seen never moves back, and never touches another org's, her own membership there included", back === at2 && bad.status === 400 && others.u === 0 && others.m === 0, [back, at2, bad.status, others]);
  const late = await api("POST", `/donors/${ada}/gifts`, bt, { amount: 1250, date: `${Number(today.slice(0, 4)) - 1}-03-14` }), n3 = await act(bt2), lateLine = n3.items.find(i => i.line === "Ada Quillfeather gave $1,250");
  ok("§4 FIX-118: a gift typed today shows today whatever date is on it, says the date, and is new to her colleague", late.status < 300 && n3.news === 1 && !!lateLine && lateLine.fresh && lateLine.day === n3.today
    && lateLine.detail.startsWith(`Dated March 14, ${Number(today.slice(0, 4)) - 1} · recorded by Rhea Tester · `), [late.status, late.body, n3.news, lateLine]);
  // An old gift a connection read in is history; one dated ahead, or held for a yes, comes in when it starts to count.
  const put = (id, cols) => q(`INSERT INTO gifts (id,org_id,donor_id,amount,type,date,created_at,created_by,created_by_name,scheduled_on,amount_asked_at) VALUES ($1,$2,$3,$4,'cash',$5,$6,$7,$8,$9,$10)`,
    [id, BELL, ada, cols.amount, cols.date, cols.at, cols.by || A1, cols.name || "Rhea Tester", cols.on || null, cols.asked || null]);
  const ago = n => new Date(testNow() - n * 864e5).toISOString();
  await put("g_f118_old", { amount: 3100, date: ago(90).slice(0, 10), at: ago(0), by: "system:giving-source", name: "Steward" });
  await put("g_f118_ahead", { amount: 3200, date: today, at: ago(20), on: today });
  await put("g_f118_held", { amount: 3300, date: ago(40).slice(0, 10), at: ago(20), asked: ago(20) });   // dated well before it was typed, so its line says the date at any hour
  await q(`UPDATE users SET bell_seen_at=NOW() - interval '3 days' WHERE id=$1`, [A2]);
  const held0 = (await act(bt2)).items.some(i => /3,300/.test(i.line)), yes = await api("POST", "/gifts/g_f118_held/confirm-amount", bt, {}), n4 = await act(bt2), at4 = $ => n4.items.find(i => i.line === `Ada Quillfeather gave ${$}`) || {};
  ok("§4 FIX-118: a gift dated ahead comes in on its day, a held one when its amount is confirmed, and old history not at all", yes.status === 200 && !held0 && !at4("$3,100").id
    && at4("$3,200").fresh && /^Dated .*, counted from today · recorded by Rhea Tester$/.test(at4("$3,200").detail) && at4("$3,300").fresh && /^Dated .* · Rhea Tester confirmed the amount · \d/.test(at4("$3,300").detail), [yes.status, held0, at4("$3,100"), at4("$3,200"), at4("$3,300")]);
  // Somebody who sees only their own people: their gifts and no imports, and the number the same.
  await q(`UPDATE users SET role='staff', sees='assigned', bell_seen_at=NOW() - interval '3 days' WHERE id=$1`, [A2]);
  const none = await act(bt2); await q(`UPDATE donors SET assigned_to=$1 WHERE id=$2`, [A2, ada]); const theirs2 = await act(bt2);
  await q(`UPDATE users SET role='admin', sees='everyone' WHERE id=$1`, [A2]); await q(`UPDATE donors SET assigned_to=NULL WHERE id=$1`, [ada]);
  ok("§4 FIX-118: somebody who sees only their own people is told of nobody else's gifts, and of no import", none.news === 0 && !none.items.some(i => /^bell:/.test(i.id)) && theirs2.news > 0 && theirs2.items.some(i => i.kind === "gift")
    && !theirs2.items.some(i => /import/.test(i.kind)), [none.news, none.items.map(i => i.line), theirs2.news, theirs2.items.map(i => i.kind)]);
  // A drive: 45 gifts after the refund. Each kind keeps its own 40, and the last line opens the rest.
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,type,date,created_at,created_by,created_by_name) SELECT 'g_f118_d'||i,$1,$2,1000,'cash',$3,NOW(),$4,'Rhea Tester' FROM generate_series(1,45) i`, [BELL, ada, today, A1]);
  await require("../shared/numbers/donorTotals").recomputeStoredTotals(q, BELL, [ada]);   // the stored totals, as every door a gift comes in by keeps them
  const n5 = await act(bt2), g5 = n5.items.filter(i => i.kind === "gift"), more = n5.items.find(i => i.kind === "more") || {};
  const rest = await api("GET", "/figures/bell-gifts/rows?kind=gift&page=1&pageSize=50", bt2), past = (rest.body.rows || []).map(x => x.id);
  ok("§4 FIX-118: a busy kind hides no other, says how many more there are, and opens exactly those", g5.length === 40 && n5.items.some(i => i.kind === "refund") && past.length >= 5 && more.line === `${past.length} more gifts of $1,000 or more in the last 14 days`
    && more.link.source.key === "bell-gifts" && !past.some(id => g5.some(i => i.id === `bell:gift:${id}`)) && n5.news === n5.items.filter(i => i.fresh).length, [g5.length, more, rest.status, past.length, n5.news]);
  // One kind that can't be read (an amount no number can hold) is named, and the rest still show.
  await q(`UPDATE imports SET dollars_created='NaN' WHERE id=$1`, [bimp]);
  const n6 = await act(bt2); await q(`UPDATE imports SET dollars_created=100 WHERE id=$1`, [bimp]);
  ok("§4 FIX-118: one kind failing says so and takes no other with it", JSON.stringify(n6.failed) === '["Imports"]' && n6.items.filter(i => i.kind === "gift").length === 40 && n6.items.some(i => i.kind === "refund") && n6.items.some(i => i.kind === "card_failed")
    && !n6.items.some(i => /import/.test(i.kind)) && !n5.failed.length, [n6.failed, n6.items.length]);
  // A suggestion about nobody opens itself, though its row says Tasks.
  await q(`INSERT INTO atlas_actions (id,org_id,request_id,kind,state,line,link,waits,undoable,actor_id,actor_name,created_by,created_by_name) VALUES ('aa_f118',$1,'vm_f118','proposal','waiting','Here''s what I''d save: one thing.','{"tab":"tasks"}',true,false,'system:atlas','Atlas',$2,'Rhea Tester')`, [BELL, A1]);
  const sug = (await act(bt)).items.find(i => i.id === "aa_f118") || {};
  await q(`DELETE FROM atlas_actions WHERE id='aa_f118'`);
  ok("§4 FIX-118: a waiting suggestion opens itself, not Tasks", sug.waits === true && sug.opens === "vm_f118", sug);
  const [mailed] = await q(`SELECT (SELECT COUNT(*) FROM notification_sends WHERE org_id=$1)::int + (SELECT COUNT(*) FROM notification_failures WHERE org_id=$1)::int AS n`, [BELL]);
  ok("§4 nothing is emailed for any of it", mailed.n === 0, mailed);

  // PRESSED: a gift's line opens the gift by loading its address. Pressed while she was already on that gift, it did nothing
  // at all (smoke-walk's "every control answers a click", PRs 987 and 988); on a slow connection the bell stayed open,
  // unchanged, until the page came. The page is held back here for the second.
  const noWeb = !fs.existsSync(path.join(DIST, "index.html")) ? "no client dist" : (() => { try { require(PW); return null; } catch { return "playwright not installed"; } })();
  if (!browserLegOrSkip(noWeb, "(browser leg)")) {
    at("§4 the browser's start"); const browser = await require(PW).chromium.launch(); at("§4 the browser leg");
    try {
      const me = (await api("POST", "/auth/login", null, { email: `${BELL}.two@test.local`, password: PASSWORD })).body;
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
      await ctx.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); }, [me.token, JSON.stringify(me.user), JSON.stringify(me.org)]);
      const page = await ctx.newPage();
      await page.goto(`${APP}/app/calendar`, { waitUntil: "networkidle", timeout: 60000 });
      let letGo; const held = new Promise(r => { letGo = r; }); let asked = 0;
      await page.route(u => u.pathname.startsWith("/donors/"), async r => { if (r.request().resourceType() === "document") { asked++; await held; } await r.continue().catch(() => {}); });
      await page.locator('[data-testid="atlas-bell"]:visible').first().click();
      const list = page.locator('[data-testid="atlas-bell-list"]'); await list.waitFor({ timeout: 20000 });
      // The page says when the bell has gone: Playwright's own reads wait for the page that is on its way.
      let shut = false; page.on("console", m => { if (m.text() === "bell shut") shut = true; });
      const watch = () => page.evaluate(() => { new MutationObserver((_, o) => { if (!document.querySelector('[data-testid="atlas-bell-list"]')) { o.disconnect(); console.log("bell shut"); } }).observe(document.body, { childList: true, subtree: true }); });
      const line = list.locator('[data-testid="atlas-bell-item"][data-kind="gift"] [data-testid="atlas-bell-open"]').first();
      await watch();
      await line.click({ timeout: 20000, noWaitAfter: true });
      for (let i = 0; i < 20 && !(shut && asked); i++) await sleep(100);
      const still = new URL(page.url()).pathname;
      ok("§4 a pressed line closes the bell at once, while the gift's page is still on its way", shut && asked === 1 && still === "/app/calendar", { shut, asked, still });
      letGo();
      const there = await page.waitForURL(u => /^\/donors\//.test(u.pathname) && /^#gift-/.test(u.hash), { timeout: 30000 }).then(() => true).catch(() => false);
      ok("§4 … and the gift opens", there, page.url());
      const at = page.url(); await page.waitForLoadState("networkidle").catch(() => {});
      await page.locator('[data-testid="atlas-bell"]:visible').first().click(); await list.waitFor({ timeout: 20000 });
      shut = false; await watch(); await line.click({ timeout: 20000 });
      for (let i = 0; i < 20 && !shut; i++) await sleep(100);
      ok("§4 pressed again while she is on that gift, the line still answers: the bell closes over it", there && shut && page.url() === at, { shut, at, url: page.url() });
    } finally { await browser.close(); }
  }

  // ── §2 A BIG JOB ────────────────────────────────────────────────────────
  at("§2 the import's setup"); const N = 10400, P = 400, HERE = 300;
  await q(`INSERT INTO donors (id,org_id,name,email,kind,stage,created_by,created_by_name) SELECT 'd_f71_'||i,$1,'Person'||i||' Family'||i,'p'||i||'@big.test','person','prospect','system:test','Test' FROM generate_series(0,$2) i`, [ORG, HERE - 1]);
  // FIX-95: the 300 by the ids this test made, never `LIKE 'd_f71_%'` ("_" is any letter there, so an id the import made could be
  // counted as one of them: red three times in CI in December), and the whole of each person, every column but the time stamps.
  const HERE_IDS = Array.from({ length: HERE }, (_, i) => "d_f71_" + i), before = new Set((await q(`SELECT id FROM donors WHERE org_id=$1`, [ORG])).map(r => r.id));
  const STAMPS = (await q(`SELECT column_name AS c FROM information_schema.columns WHERE table_schema='public' AND table_name='donors' AND data_type LIKE 'timestamp%'`)).map(r => r.c);
  const people = async () => new Map((await q(`SELECT id, to_jsonb(d) - $3::text[] AS row FROM donors d WHERE org_id=$1 AND id = ANY($2::text[])`, [ORG, HERE_IDS, STAMPS])).map(r => [r.id, r.row]));
  const was = await people();
  const grid = [["First Name", "Last Name", "Email", "Phone", "City", "Tags", "Gift Amount", "Gift Date"]];
  for (let i = 0; i < N; i++) { const k = i % P; grid.push(["Person" + k, "Family" + k, `p${k}@big.test`, `555-020-${String(k).padStart(4, "0")}`, "Ely", "Choir", String(25 + (i * 13) % 475), `202${3 + i % 3}-0${1 + i % 9}-1${i % 9}`]); }
  const big = { fileName: "old donors.csv", sheets: [{ name: "Sheet1", grid }], answers: {}, importId: "imp_f71" + testNow().toString(36) + "0000", background: true };
  const c = await api("POST", "/sheet-import/commit", tok, big), imp = c.body.importId;
  const card = async kind => ((await api("GET", "/import-jobs/big", tok)).body.jobs || []).find(j => j.importId === imp && j.kind === kind);
  const follow = async kind => { at(`§2 the ${kind}`); const seen = []; const end = await until(async () => { const j = await card(kind); if (j) { seen.push(j); last = [j.status, j.percent]; } return j && j.status !== "running" && j; }, 180000); return { seen, end }; };
  // 180 s, not 90: on a loaded CI runner (PAYCHECK-1's run, 21 Dec) the import climbed 0→99 in order and was still
  // finishing its last step at 90 s; the retry ended in time. The order and the end are what §2 checks, not the clock.
  const home = (await api("GET", "/home/cards", tok)).body.jobs || [];
  const a = await follow("import");
  ok("§2 the import is a card on Home from its first second", c.status === 202 && home.some(j => j.importId === imp && j.status === "running" && /^Importing your file of 10,400 rows$/.test(j.title)), [c.status, home]);
  // FIX-90 item 6 (fleet, 24 Dec): a Home banner says what came in, not a file's name. Settings, the bell and the email keep it.
  ok("§2 FIX-90: no banner on Home carries the file's name", home.length > 0 && !home.some(j => /old donors|\.csv/.test(`${j.title} ${j.sentence || ""}`)), home.map(j => [j.title, j.sentence]));
  ok("§2 … with its progress, going up, and its end", a.seen.some(j => j.status === "running" && j.percent > 0) && a.seen.every((j, i) => !i || (j.percent ?? 0) >= (a.seen[i - 1].percent ?? 0)) && a.end && a.end.status === "done" && /10,400 gifts/.test(a.end.sentence),
    [a.seen.map(j => j.percent), a.end]);
  ok("§2 no other org sees it", !((await api("GET", "/import-jobs/big", next)).body.jobs || []).length);
  // Staging, 20 Dec: Steward's own sweep moved 200 of them to Lapsed, and Undo kept all 200 for "a line on their timeline".
  let swept = 0; for (let i = 0; i < 4; i++) swept += ((await api("POST", "/pipeline/run-auto-lapse", tok, {})).body.moved || 0);
  const [own] = await q(`SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE i.created_by LIKE 'system:%')::int AS signed FROM interactions i JOIN donors d ON d.id=i.donor_id WHERE i.org_id=$1 AND i.type='stage_change' AND d.created_import_id=$2`, [ORG, imp]);
  ok("§2 the stage Steward moves by itself says Steward moved it", own.n > 1 && own.signed === own.n, [swept, own]);
  await q(`UPDATE interactions SET created_by=NULL WHERE id=(SELECT i.id FROM interactions i JOIN donors d ON d.id=i.donor_id WHERE i.org_id=$1 AND i.type='stage_change' AND d.created_import_id=$2 LIMIT 1)`, [ORG, imp]);   // a line from before it did
  const pv = await api("GET", `/imports/${imp}/undo-preview`, tok);
  ok("§2 the confirm says about how long the undo takes", /takes about as long or less/.test(pv.body.sentence || ""), pv.body.sentence);
  const un = await api("POST", `/imports/${imp}/reverse`, tok, {});
  const b = await follow("undo");
  ok("§2 the undo has its own card and ends", un.status === 202 && b.end && b.end.status === "done" && /10,400 gifts removed/.test(b.end.sentence), [un.status, b.seen.map(j => j.percent), b.end]);
  // main-fix: the job saves roundTrips after undoImport returns, and undoImport writes "done" (what the card reads) before
  // that, so on a busy runner the count is read before it is saved ({"trips":null}, #866 shard 5). Wait for it as for the card.
  const st = await until(async () => { const [r] = await q(`SELECT (undo_state ->> 'roundTrips')::int AS trips FROM imports WHERE id=$1`, [imp]); return r && r.trips != null && r; }, 15000) || { trips: null };
  ok("§2 it sends a small number of statements, not one for each of the 300 people it puts back", st.trips > 0 && st.trips < 260, st);
  const now = await people();
  const left = await q(`SELECT (SELECT COUNT(*) FROM gifts WHERE org_id=$1)::int AS gifts, (SELECT COUNT(*) FROM donors WHERE org_id=$1 AND deleted_at IS NULL AND created_import_id=$2)::int AS people`, [ORG, imp]);
  // Its detail names who is missing, who is there that was not, and what differs on the rest.
  const missing = HERE_IDS.filter(x => !now.has(x));
  const extra = (await q(`SELECT id, name, created_import_id FROM donors WHERE org_id=$1 AND deleted_at IS NULL ORDER BY id`, [ORG])).filter(r => !before.has(r.id));
  const differs = HERE_IDS.filter(x => now.has(x)).flatMap(x => Object.keys(was.get(x)).filter(k => JSON.stringify(was.get(x)[k]) !== JSON.stringify(now.get(x)[k])).map(k => [x, k, was.get(x)[k], now.get(x)[k]]));
  ok("§2 everyone who was here is exactly as they were, and nothing of the file is left", was.size === HERE && !missing.length && !extra.length && !differs.length && left[0].gifts === 0 && left[0].people === 0,
    { left, missing: missing.slice(0, 6), extra: extra.slice(0, 6), differs: { n: differs.length, first: differs.slice(0, 6) } });
  const bell = ((await api("GET", "/atlas/activity", tok)).body.items || []).filter(i => i.kind === "job").map(i => i.line);
  ok("§2 the bell says each one finished", bell.some(l => /^Finished importing/.test(l)) && bell.some(l => /^Finished undoing/.test(l)), bell);
  // FIX-88 item 2 (fleet: "Finished undoing 05-load-10000.csv"): each is called by what the import brought in; the file is named after.
  ok("§2 FIX-88: a finished job is named by its gifts, not its file, and says which file it was", bell.some(l => /^Finished undoing your import of 10,400 gifts\. The file was .old donors\.csv.\./.test(l))
    && bell.some(l => /^Finished importing 10,400 gifts\. The file was .old donors\.csv.\./.test(l)) && !bell.some(l => /^Finished [^.]*\.csv/.test(l)), bell);
  // FIX-84 item 6: once the import is undone its own card leaves Home (the bell keeps its line), and a finished card she
  // closes stays closed on the server, in any window, while it stays in the list marked closed so no older card takes its place.
  const homeJobs = async () => ((await api("GET", "/home/cards", tok)).body.jobs || []).filter(j => j.importId === imp);
  const hj1 = await homeJobs();
  ok("§2 FIX-84: after the undo, Home has no card for the import itself, only the undo's", !hj1.some(j => j.kind === "import") && hj1.some(j => j.kind === "undo" && j.status === "done"), hj1.map(j => [j.kind, j.status]));
  const shut = await api("POST", "/import-jobs/big/close", tok, { id: `undo:${imp}:done` });
  const notShut = await api("POST", "/import-jobs/big/close", tok, { id: `undo:${imp}:running` });
  const hj2 = await homeJobs(), hj3 = ((await api("GET", "/import-jobs/big", tok)).body.jobs || []).filter(j => j.importId === imp);
  ok("§2 FIX-84: a closed card stays closed on Home's first read and on the card's own", shut.status === 201 && notShut.status === 400
    && hj2.every(j => j.closed === true) && hj3.every(j => j.closed === true) && hj2.length > 0, [shut.status, notShut.status, hj2.map(j => [j.kind, j.closed]), hj3.map(j => [j.kind, j.closed])]);
  const told = await until(async () => { const r = await q(`SELECT event_key, COUNT(*)::int AS n FROM notification_sends WHERE org_id=$1 AND event_key LIKE 'bigjob:%' GROUP BY 1`, [ORG]); const f = await q(`SELECT DISTINCT event_key FROM notification_failures WHERE org_id=$1 AND event_key LIKE 'bigjob:%'`, [ORG]);
    return new Set([...r, ...f].map(x => x.event_key)).size === 2 && r.every(x => x.n === 1) && [r, f]; }, 15000);
  ok("§2 the person who started them is told once for each", !!told, await q(`SELECT event_key FROM notification_sends WHERE org_id=$1`, [ORG]));
  at("§2 every screen after the undo"); const agree = await assertSurfacesAgree(ORG, { token: tok, soft: true, label: "after the big undo" });
  ok("§2 every screen says the same numbers after it", agree.ok !== false && !(agree.problems || agree.failures || []).length, agree);

  // ── §3 NOTHING GOES STALE ───────────────────────────────────────────────
  const LR = require("../scripts/ci/live-reads");
  ok("§3 every list and count of people, gifts or tasks listens for changes", LR.problems().length === 0, LR.problems());
  const planted = LR.problems({ "components/Planted.jsx": 'export default function Planted() {\n  const [n, setN] = useState(0);\n  useEffect(() => { apiFetch("/donors?limit=1").then(r => setN(r.total)); }, []);\n  return <b>{n}</b>;\n}\n' });
  ok("§3 … and a count that reads once and listens for nothing fails", planted.length === 1 && /Planted\.jsx#Planted/.test(planted[0]), planted);

  clearTimeout(deadline);
  await closeDb();
  summary("fix71");
})().catch(async e => { console.error(e); try { await closeDb(); } catch { /* closing */ } process.exit(1); });
