// tests/insights.test.js: INSIGHTS-1. WHO TO CALL, WHY, AND WHAT TO SAY, FROM
// THE REAL-SHAPED FILES. Guards donor data and money: the Review card moves a
// row out of every total (and Undo puts it back), the Link card writes
// relationships, and every card's words may carry only numbers its facts hold.
//
// Into one EMPTY fresh org: the gift file, then the dinner file, then the
// contacts file. asOf = 2026-10-27 throughout (GET ?asOf=, TEST_MODE only):
//   §1 the gift file's own numbers, by donor NAME, are the brief's: 182 donors;
//      113, 72, 31 in 2024-26; 25 of 2024's gave in 2025; 47 first-time in
//      2025, 3 gave in 2026; 66 gave in 2025 not 2026 ($127,781.77), 23 of them
//      $1,000+ ($121,860.04); 20 gave $99,834.70 in Dec 2025; top 10 give
//      69.13%; 129 gave once; pace $73,771.96 by Sep 30 2026 vs $132,495.60.
//   §2 the engine counts GIVING UNITS: the same numbers from the same rows,
//      with each name mapped to the record the import put its gifts on. Where
//      the import made one record of two names, that is listed, and the
//      engine's figure must equal the file's under that mapping, exactly.
//   §3 Major slipping names Cranville: $100,000 (2024), $100,000 (2025),
//      $25,577.60 (2026). Upgrade names Ashham: $1,000 (Jan 2025), $5,000
//      (Dec 2025) through The Ashham Family Foundation; ask $5,000, held at
//      their own level because Room to give is not yet known (NUMBERS-5: the
//      profile's rule, so Home and the profile ask the same).
//   §4 Review: rows that look like purchases are listed with a reason; nothing
//      moves until she decides; Not a gift makes the row a Finance revenue line
//      (out of every giving total, still money in) and the truth check agrees,
//      and can fail; Undo restores the gift exactly. Ashham is not Lapsing.
//      HOME-3: Partly a gift moves only the value received: the donor's
//      total, Reports and the Board drop by exactly it, Finance gains exactly
//      that revenue, the letter and the receipt state it, Undo restores all
//      of it; a raffle row says raffle tickets are never a gift and is never
//      offered Partly.
//   §5 after the dinner: Belley Wilah's undated $10,000 keeps her off
//      slipping, off Drift and off Home's "Gone quiet"; Marshaw's $20,000 pledge is in Collect pledges; Stock,
//      Retirement Dist, Investment Dist and Foundation are planned signals
//      and gift types on their pledges; 7 multi-year pledges show 2027, 2028.
//   §6 family: OAKVILLE, the Warburys (dinner) and the Bradbrooks are one
//      suggested network; nothing is linked until Link; then it is.
//   §7 every card's words hold only numbers in its facts; with Atlas off every
//      card has template words; outcomes take a card away and What worked
//      counts what followed.
//   §8 the first look for 2,000 donors and 10,000 gifts in under 3 seconds.
//   §9 HOME-3: the moves deck (tabs in rung order, one person one move with
//      "also" lines, ranked by dollars, the December card's 20 givers each
//      once, every move's numbers in its facts), Planned is for people, same-day
//      gifts read as one gift, a top-level sponsor gets no offer, downgrades
//      across any two years, Done/Not now/Doesn't fit advance and are recorded,
//      and the greeting's pace is the one number (the truth check can fail).
//      Red on main: there is no deck, OAKVILLE's upgrade says "$20,000", and
//      RINGBURY's ask says "renew at Platinum ($8,000), and offer Platinum".
//   §M (needs the memo-kept gift file Jonathan gives with the brief): the
//      reimbursement, auction-table and ticket rows in Review; "Stable Moments"
//      designated; FOXWOOD and Redwick in the Warbury network. When the
//      fixture in the repo is still the scrubbed one, these are counted as
//      WAITING, printed by name, and the suite fails: they are not passes.
//
// assertSurfacesAgree after every step, including Review confirm and Undo.
//
// HOW IT GOES RED ON MAIN: GET /insights is a 404 (§2-§8), a pledge has no
// gift type (§5), and Home's lead says "Call Belley Wilah" (gone quiet) though
// her $10,000 dinner gift has no date (§5).
//
// Standard scratch stack (tests/README.md). Sends nothing.
"use strict";
const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb } = require("./helpers");
const { assertSurfacesAgree } = require("./lib/surfacesAgree");
const { dayOffset } = require("./clock");
const { numbersOk } = require("../server/insights/insights");

const XLSX = require(path.join(__dirname, "..", "client", "node_modules", "xlsx"));
const FX = path.join(__dirname, "fixtures", "import", "real-shaped");
const AS_OF = "2026-10-27";
const PASSWORD = "loadtest1234";
const cents = v => Math.round(Number(v || 0) * 100);
const norm = s => String(s || "").toLowerCase().replace(/\band\b/g, "&").replace(/[^a-z0-9&]+/g, " ").trim();
const WAITING = [];
const waiting = (name, why) => { WAITING.push(name); console.log(`  WAITING ${name}: ${why}`); };

let R = null;
async function sheetsOf(file) {
  R = R || await import("../shared/sheetRead.js");
  return R.gridsFromWorkbook(XLSX.read(fs.readFileSync(path.join(FX, file)), { type: "buffer", cellDates: true }), XLSX);
}
async function freshOrg(id, name) {
  const all = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  for (let pass = 0; pass < 5; pass++) {
    for (const t of all) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [id]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [id]).then(() => true).catch(() => false)) break;
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ($1,$2,$3,1,'active','team')`, [id, name, id.replace(/_/g, "-")]);
  const email = `${id}@test.local`;
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Allie Test','admin')`, ["u_" + id, id, email, bcrypt.hashSync(PASSWORD, 4)]);
  return login(email, PASSWORD);
}
async function importFile(tok, file) {
  // IMPORT-5: the dinner names an event and holds no dates, so its answers are
  // given: Oct 22, its gifts left "No date", its pledges due from the event's date
  const body = { fileName: file, sheets: await sheetsOf(file),
                 ...(/dinner/.test(file) ? { answers: { eventDate: "2026-10-22", useEventDate: false, pledgeDue: "event" } } : {}) };
  const u = await api("POST", "/sheet-import/understand", tok, body);
  if (u.status !== 200 || !u.body.ready) return { ok: false, why: JSON.stringify(u.body).slice(0, 300) };
  const r = await api("POST", "/sheet-import/commit", tok, { ...body, background: true });
  const t0 = performance.now();
  for (;;) {
    const j = await api("GET", `/sheet-import/jobs/${encodeURIComponent(r.body.importId)}`, tok);
    if (j.status === 200 && j.body.status !== "running") return { ok: j.body.status === "done", importId: r.body.importId, why: j.body.status };
    if (performance.now() - t0 > 120000) return { ok: false, why: "timeout" };
    await new Promise(res => setTimeout(res, 150));
  }
}

// The brief's numbers, from the file's rows, keyed by `keyOf(name)`.
function fileStats(rows, keyOf) {
  const pos = rows.filter(r => r.c > 0);
  const by = new Map();
  for (const g of pos) { const k = keyOf(g.n); (by.get(k) || by.set(k, []).get(k)).push(g); }
  const yr = y => new Set(pos.filter(g => g.d.startsWith(y)).map(g => keyOf(g.n)));
  const [a, b, c] = ["2024", "2025", "2026"].map(yr);
  const first = k => by.get(k).map(g => g.d).sort()[0];
  const ft = [...by.keys()].filter(k => first(k).startsWith("2025"));
  const s25 = k => by.get(k).filter(g => g.d.startsWith("2025")).reduce((n, g) => n + g.c, 0);
  const lyb = [...b].filter(k => !c.has(k));
  const big = lyb.filter(k => s25(k) >= 100000);
  const dec = pos.filter(g => g.d.startsWith("2025-12"));
  const tot = [...by.values()].map(gs => gs.reduce((n, g) => n + g.c, 0)).sort((x, y) => y - x);
  const T = tot.reduce((n, x) => n + x, 0);
  const pace = (lo, hi) => pos.filter(g => g.d >= lo && g.d <= hi).reduce((n, g) => n + g.c, 0);
  return {
    givers: by.size, y2024: a.size, y2025: b.size, y2026: c.size, retained: [...a].filter(k => b.has(k)).length,
    firstTime: ft.length, firstTimeAgain: ft.filter(k => c.has(k)).length,
    lybunt: lyb.length, lybuntCents: lyb.reduce((n, k) => n + s25(k), 0), big: big.length, bigCents: big.reduce((n, k) => n + s25(k), 0),
    dec: new Set(dec.map(g => keyOf(g.n))).size, decCents: dec.reduce((n, g) => n + g.c, 0),
    top10: Math.round((tot.slice(0, 10).reduce((n, x) => n + x, 0) / T) * 10000) / 100,
    once: [...by.values()].filter(gs => gs.length === 1).length,
    paceThis: pace("2026-01-01", "2026-09-30"), paceLast: pace("2025-01-01", "2025-09-30"),
  };
}
const engineStats = s => ({
  givers: s.givers, y2024: s.byYear[2024], y2025: s.byYear[2025], y2026: s.byYear[2026], retained: s.retainedFromPrior,
  firstTime: s.firstTime.count, firstTimeAgain: s.firstTime.gaveAgain, lybunt: s.lybunt.count, lybuntCents: s.lybunt.cents,
  big: s.lybunt.big, bigCents: s.lybunt.bigCents, dec: s.december.count, decCents: s.december.cents, top10: s.top10Share, once: s.once,
  paceThis: s.pace.thisCents, paceLast: s.pace.lastCents,
});
const BRIEF = { givers: 182, y2024: 113, y2025: 72, y2026: 31, retained: 25, firstTime: 47, firstTimeAgain: 3, lybunt: 66, lybuntCents: 12778177,
  big: 23, bigCents: 12186004, dec: 20, decCents: 9983470, top10: 69.13, once: 129, paceThis: 7377196, paceLast: 13249560 };

async function main() {
  // FIX-300: the turn of the year, on named days, no database (tests/lib/fix300Checks.js). First, so a red says so in a second.
  await require("./lib/fix300Checks").newYear({ ok });
  if (process.env.FIX300_ONLY === "1") { summary(); await closeDb(); return; }
  if (process.env.THANK_FIRST_ONLY === "1") { await require("./lib/thankFirstChecks").thankFirst({ ok, api, q, freshOrg }); summary(); await closeDb(); return; }   // HONEST-15, alone
  if (process.env.CALL_LIST_ONLY === "1") { await require("./lib/fix89Checks").callList({ ok, api, q, freshOrg }); await require("./lib/fix91Checks").onePick({ ok, api, q, freshOrg }); summary(); await closeDb(); return; }
  if (process.env.FIX313_ONLY === "1") { await require("./lib/fix313Checks").smallSentences({ ok, api, q, freshOrg }); summary(); await closeDb(); return; }
  // ONE-MOVE-1: ONE_MOVE_ONLY=1 runs §OM alone (a quick local loop); CI runs everything.
  if (process.env.ONE_MOVE_ONLY === "1") { await require("./lib/oneMoveChecks").oneMove({ ok, api, q, freshOrg }); summary(); await closeDb(); return; }
  const ORG = "org_ins1test";
  const tok = await freshOrg(ORG, "Insights (test)");
  const truth = async step => {
    try { await assertSurfacesAgree(ORG, { token: tok, step }); ok(`truth check: ${step}`, true, ""); }
    catch (e) { ok(`truth check: ${step}`, false, e.message.slice(0, 600)); }
  };
  const get = async (p = "") => (await api("GET", `/insights?asOf=${AS_OF}${p}`, tok));
  const card = (r, kind) => (r.body.cards || []).find(c => c.kind === kind);
  const itemNamed = (c, name) => c && c.items.find(i => norm(i.name) === norm(name));

  // ── §1 the file, by name ────────────────────────────────────────────────
  const gSheets = await sheetsOf("jp-gift-history-287.xlsx");
  const fileRows = gSheets[0].grid.slice(1).filter(r => r[1]).map(r => ({ d: String(r[0]).slice(0, 10), n: String(r[1]).trim(), c: cents(r[2]), memo: String(r[3] || "") }));
  const byName = fileStats(fileRows, n => n);
  for (const [k, v] of Object.entries(BRIEF)) ok(`§1 the file by name: ${k} = ${v}`, byName[k] === v, byName[k]);
  const memoKept = fileRows.some(r => /Reimbursement|Stable Moments/i.test(r.memo));
  console.log(`  [insights] gift fixture: ${memoKept ? "memo-kept copy" : "scrubbed copy (memo words replaced)"}`);
  await truth("empty org");

  const g = await importFile(tok, "jp-gift-history-287.xlsx");
  ok("the gift file imports", g.ok, g.why);
  await truth("after the gift file");

  // ── §2 the engine, by giving unit ───────────────────────────────────────
  const r1 = await get();
  ok("§2 GET /insights answers", r1.status === 200 && Array.isArray(r1.body.cards), r1.status);
  if (r1.status !== 200) { summary(); await closeDb(); process.exit(1); }
  // each file name -> the unit the import put its gifts on (matched by date and amount)
  const landed = await q(`SELECT g.date::text AS d, ROUND(g.amount*100)::bigint AS c, COALESCE('h:'||d.household_id, 'p:'||d.id) AS u,
                                   d.name AS dn, h.name AS hn
                            FROM gifts g JOIN donors d ON d.id=g.donor_id LEFT JOIN households h ON h.id=d.household_id
                           WHERE g.org_id=$1 AND g.import_id=$2 ORDER BY g.id`, [ORG, g.importId]);
  const pool = new Map();
  for (const l of landed) { const k = `${l.d}|${l.c}`; (pool.get(k) || pool.set(k, []).get(k)).push(l); }
  // Two people can give the same amount on the same day: of the rows with that
  // date and amount, take the one whose record's name shares the most words
  // with the file's name (never the database's row order).
  const words = t => new Set(norm(t).split(" ").filter(w => w.length > 1));
  const overlap = (a, b) => { const B = words(b); return [...words(a)].filter(w => B.has(w)).length; };
  const votes = new Map();
  for (const fr of fileRows.filter(x => x.c > 0)) {
    const cands = pool.get(`${fr.d}|${fr.c}`) || [];
    let bi = -1, bs = -1;
    cands.forEach((l, i) => { const sc = Math.max(overlap(fr.n, l.dn), overlap(fr.n, l.hn || "")); if (sc > bs) { bs = sc; bi = i; } });
    const u = bi >= 0 ? cands.splice(bi, 1)[0].u : null;
    if (!u) continue;
    const v = votes.get(fr.n) || votes.set(fr.n, new Map()).get(fr.n);
    v.set(u, (v.get(u) || 0) + 1);
  }
  const unitOf = new Map([...votes].map(([n, v]) => [n, [...v].sort((a, b) => b[1] - a[1])[0][0]]));
  const names = new Map();
  for (const [n, u] of unitOf) (names.get(u) || names.set(u, []).get(u)).push(n);
  const merged = [...names.values()].filter(ns => ns.length > 1);
  console.log(`  [insights] the import made one record of: ${merged.map(ns => ns.join(" + ")).join("; ") || "none"}`);
  const byUnit = fileStats(fileRows, n => unitOf.get(n) || "?" + n);
  const eng = engineStats(r1.body.stats);
  for (const k of Object.keys(BRIEF)) ok(`§2 the engine, by giving unit: ${k} = ${byUnit[k]} (by name ${byName[k]})`, eng[k] === byUnit[k], eng[k]);
  ok("§2 the coverage line says where the history ends", /Gift history ends Sep 30, 2026/.test(r1.body.coverage.sentence), r1.body.coverage.sentence);
  // NUMBERS-4: the line is the org's Giving levels major cut ($10,000 by default), the Major tag's own.
  ok("§2 the major line is shown, with its rule (the Giving levels cut, as the Major tag)", r1.body.majorLine && r1.body.majorLine.cents === 1000000 && /\$10,000/.test(r1.body.majorLine.rule) && /Giving levels/.test(r1.body.majorLine.rule), r1.body.majorLine);

  // ── §3 named cards ──────────────────────────────────────────────────────
  const ms = itemNamed(card(r1, "major_slipping"), "Ulis & Verin Cranville Family Foundation");
  ok("§3 Major slipping names Cranville: $100,000 (2024), $100,000 (2025), $25,577.60 (2026)",
     !!ms && ms.facts.some(f => f[1] === "$100,000 (2024), $100,000 (2025), $25,577.60 (2026)"), ms && ms.facts);
  ok("§3 …and suggests a range, never a single number", !!ms && ms.how.ask && Array.isArray(ms.how.ask.range) && ms.how.ask.cents === undefined, ms && ms.how.ask);
  const up = itemNamed(card(r1, "upgraded"), "Alin and Dalbrook Ashham");
  const f = Object.fromEntries((up && up.facts) || []);
  ok("§3 Upgrade names Ashham: $1,000 (January 2025), then $5,000 (December 2025) through The Ashham Family Foundation",
     !!up && f["earlier gift"] === "$1,000 (January 2025)" && f["recent gift"] === "$5,000 (December 2025)" && f.through === "The Ashham Family Foundation", up && up.facts);
  // NUMBERS-4: the one suggested-ask rule (shared/numbers/ask.js). NUMBERS-5: rising, with Room
  // to give not yet known, so held at their level ($5,000) as the profile holds, and it says why.
  ok("§3 …ask $5,000, held, with its rule (the one suggested-ask rule)", !!up && up.how.ask.cents === 500000 && up.how.ask.held
     && /Room to give is not yet known\.$/.test(up.how.ask.words) && /one rule/.test(up.how.ask.rule), up && up.how.ask);
  if (memoKept) ok("§M Ashham designated Stable Moments", !!up && f.designated === "Stable Moments", up && up.facts);
  else waiting("§M Ashham designated Stable Moments", "the scrubbed fixture has no program words");

  // ── §4 Review ───────────────────────────────────────────────────────────
  const rv = card(r1, "review");
  ok("§4 Review lists rows that may not be gifts, each with its reason", !!rv && rv.items.length > 0 && rv.items.every(i => i.reason && i.giftId), rv && rv.items.length);
  const want = [["Reimbursement on buying the Horse From Cardford Jenin", "Selin and Orlie Marshaw", 500000], ["Double Barrel Head End Table", "Orwen Northhurst"], ["Defender"], ["UK Basketball"]];
  for (const [memo, who, c] of want) {
    if (!memoKept) { waiting(`§M Review lists "${memo}"`, "the scrubbed fixture replaced that memo"); continue; }
    const it = rv && rv.items.find(i => i.memo.includes(memo));
    ok(`§M Review lists "${memo}"`, !!it && (!who || norm(it.name) === norm(who)) && (!c || it.cents === c), it);
  }
  if (rv && rv.items.length) {
    const it = rv.items.find(i => /Reimbursement/.test(i.memo)) || rv.items.slice().sort((a, b) => b.cents - a.cents)[0];
    const lifeOf = async () => Number((await q(`SELECT COALESCE(SUM(total_giving),0) AS s FROM donors WHERE org_id=$1 AND id = ANY($2)`, [ORG, it.ids]))[0].s);
    const giftRow = async () => (await q(`SELECT * FROM gifts WHERE id=$1`, [it.giftId]))[0];
    const before = await lifeOf(), row0 = await giftRow();
    ok("§4 nothing moved before she decides", before > 0 && !!row0, before);
    const as = /reimburse/i.test(it.reason) ? "reimbursement" : /ticket/i.test(it.reason) ? "ticket" : "purchase";
    const no = await api("POST", `/insights/review/${it.giftId}`, tok, { decision: "not_gift", as });
    ok(`§4 Not a gift: ${as}, with an Undo`, no.status === 200 && no.body.as === as && !!no.body.undo && !!no.body.finId, JSON.stringify(no.body).slice(0, 200));
    const [line] = await q(`SELECT t.amount, t.date, t.donor_id, t.type, t.source, t.description, a.code FROM fin_transactions t LEFT JOIN accounts a ON a.id=t.account_id WHERE t.id=$1`, [no.body.finId]);
    ok(`§4 …the money stays in Finance as revenue: one line, same amount, date and person, in ${as === "reimbursement" ? "Other" : "Special Events"} Revenue`,
       !!line && Math.round(Number(line.amount) * 100) === it.cents && line.date === row0.date && line.donor_id === row0.donor_id && line.type === "income"
       && line.source === "not_a_gift" && /not a gift/.test(line.description) && (line.code == null || line.code === (as === "reimbursement" ? "4060" : "4050")), line);
    ok("§4 …and it is out of every giving total: no longer a gift row", !(await giftRow()), "");
    ok(`§4 …Lifetime moved by exactly ${it.cents} cents`, Math.round((before - (await lifeOf())) * 100) === it.cents, [before, await lifeOf()]);
    ok("§4 …it leaves the Review card, and the profile says it was not a gift",
       !(card(await get(), "review") || { items: [] }).items.some(x => x.giftId === it.giftId)
       && ((await api("GET", `/insights/donor/${it.lead}?asOf=${AS_OF}`, tok)).body.notGifts || []).some(x => x.giftId === it.giftId && x.cents === it.cents), "");
    await truth("after Not a gift");
    // Planted: the Finance line goes missing. The truth check's money-in check must see it.
    // Finance's money in is the twelve months to this one, and the file's rows
    // have fixed dates, so the row she marked (in Dec 2025) left that window on
    // 1 Dec 2026 and the plant changed nothing Finance shows. For the plant, the
    // row and its Finance line are dated today, whatever day the battery runs,
    // then put back exactly.
    {
      const here = dayOffset(0), finId = no.body.finId;
      const [was] = await q(`SELECT t.date AS fin, r.row_data->>'date' AS rev FROM fin_transactions t, insight_reviews r WHERE t.id=$1 AND r.org_id=$2 AND r.gift_id=$3`, [finId, ORG, it.giftId]);
      const dateTo = (fin, rev) => Promise.all([
        q(`UPDATE fin_transactions SET date=$2 WHERE id=$1`, [finId, fin]),
        q(`UPDATE insight_reviews SET row_data = jsonb_set(row_data, '{date}', to_jsonb($3::text)) WHERE org_id=$1 AND gift_id=$2`, [ORG, it.giftId, rev])]);
      await dateTo(here, here);
      let before = "";
      try { await assertSurfacesAgree(ORG, { token: tok, step: "dated today, before the plant" }); } catch (e) { before = e.message; }
      await q(`UPDATE fin_transactions SET source='planted' WHERE id=$1`, [finId]);
      let caught = false;
      try { await assertSurfacesAgree(ORG, { token: tok, step: "planted" }); } catch (e) { caught = /money in/.test(e.message); }
      await q(`UPDATE fin_transactions SET source='not_a_gift' WHERE id=$1`, [finId]);
      if (was) await dateTo(was.fin, was.rev);
      ok("§4 the truth check can fail: a Not a gift line missing from Finance's money in is caught", !!was && !/money in/.test(before) && caught, { was, before: before.slice(0, 300) });
    }
    const undo = await api("POST", `/insights/review/${it.giftId}/undo`, tok);
    const row2 = await giftRow();
    ok("§4 Undo puts the gift back exactly, and its Finance line goes", undo.status === 200 && !!row2 && JSON.stringify({ ...row2, updated_at: 0 }) === JSON.stringify({ ...row0, updated_at: 0 })
       && (await q(`SELECT 1 FROM fin_transactions WHERE id=$1`, [no.body.finId])).length === 0, undo.status);
    ok("§4 …Lifetime is restored to the cent", Math.round((await lifeOf()) * 100) === Math.round(before * 100), "");
    ok("§4 …and the row is back in Review, undecided", (card(await get(), "review") || { items: [] }).items.some(x => x.giftId === it.giftId), "");
    await truth("after Undo");
    const keep = await api("POST", `/insights/review/${it.giftId}`, tok, { decision: "keep" });
    ok("§4 Keep as gift: recorded, the row stays a gift and leaves the card", keep.status === 200 && !!(await giftRow())
       && !(card(await get(), "review") || { items: [] }).items.some(x => x.giftId === it.giftId), keep.status);
  }
  // ── §4 Partly a gift (HOME-3, a pilot equine center 27 Oct) ──────────────────────
  // A sponsorship with two tickets, an auction item bought above its value:
  // mostly a gift. Only the value received leaves giving and becomes Finance
  // revenue; the receipt and the letter say what was received; Undo restores
  // it all. A raffle row is never offered Partly.
  {
    const rvP = card(await get(), "review") || { items: [] };
    const raffle = rvP.items.find(i => /raffle/i.test(i.memo));
    ok("§4 a raffle row's reason says raffle tickets are never a gift, not even in part, and Partly is not offered",
       !!raffle && /Raffle tickets are never a gift, not even in part/.test(raffle.reason) && raffle.partly === false, raffle && [raffle.reason, raffle.partly]);
    if (raffle) {
      const rr = await api("POST", `/insights/review/${raffle.giftId}`, tok, { decision: "partly", value: "1" });
      ok("§4 …and the route refuses Partly on it", rr.status === 400 && !!(await q(`SELECT 1 FROM gifts WHERE id=$1 AND amount=$2`, [raffle.giftId, raffle.cents / 100])).length, rr.status);
    }
    const boardOf = async () => {
      const b = (await api("GET", "/dashboards/board", tok)).body || {};
      return { fy: b.fiscalYear || {}, today: b.asOf, cents: cents(((b.metrics || []).find(m => m.key === "revenueThisYear") || {}).value) };
    };
    const b0 = await boardOf();
    const inFy = i => i.date && b0.fy.start && i.date >= b0.fy.start && i.date <= (b0.today || "9999");
    const pt = rvP.items.find(i => i.partly !== false && inFy(i) && i.cents > 10000) || rvP.items.find(i => i.partly !== false && /ticket/i.test(i.memo));
    ok("§4 a review row offers Partly a gift", !!pt && pt.partly === true, pt && pt.partly);
    if (pt) {
      const X = Math.min(25000, Math.floor(pt.cents / 2)), Y = pt.cents - X;
      const ORIGIN = "2024-01-01";
      const reportsOf = async () => cents(((await api("GET", `/reports/giving-summary?from=${ORIGIN}&to=${b0.today}`, tok)).body || {}).total);
      const finOf = async () => ((await api("GET", "/finance/overview", tok)).body.byMonth || []).reduce((n, m) => n + Number(m.cents || 0), 0);
      const lifeP = async () => Number((await q(`SELECT COALESCE(SUM(total_giving),0) AS s FROM donors WHERE org_id=$1 AND id = ANY($2)`, [ORG, pt.ids]))[0].s);
      const rowP = async () => (await q(`SELECT * FROM gifts WHERE id=$1`, [pt.giftId]))[0];
      const p0 = { life: await lifeP(), reports: await reportsOf(), board: b0.cents, fin: await finOf(), row: await rowP() };
      // the value received is required, more than nothing and less than the row
      const bad = await Promise.all([undefined, "0", String(pt.cents / 100), "abc"].map(v => api("POST", `/insights/review/${pt.giftId}`, tok, { decision: "partly", value: v })));
      ok("§4 Partly needs the value received: more than $0 and less than the row's amount", bad.every(r => r.status === 400) && JSON.stringify(await rowP()) === JSON.stringify(p0.row), bad.map(r => r.status));
      const partly = async () => api("POST", `/insights/review/${pt.giftId}`, tok, { decision: "partly", value: (X / 100).toFixed(2), as: "ticket" });
      const pr = await partly();
      ok("§4 Partly a gift: recorded, with an Undo", pr.status === 200 && pr.body.decision === "partly" && !!pr.body.finId && !!pr.body.undo, JSON.stringify(pr.body).slice(0, 300));
      const g1 = await rowP();
      ok(`§4 …the gift stays, at the rest (${Y} cents), and carries the value received`, !!g1 && cents(g1.amount) === Y && cents(g1.quid_pro_quo_value) === X && cents(g1.deductible_amount) === Y, g1 && [g1.amount, g1.quid_pro_quo_value, g1.deductible_amount]);
      ok(`§4 …the donor's giving total drops by exactly the value received (${X} cents)`, Math.round((p0.life - (await lifeP())) * 100) === X, [p0.life, await lifeP()]);
      // The report reads its cache, refreshed just after the write: read until it moves (up to 5 s), then compare once.
      let rep1 = await reportsOf();
      for (let i = 0; i < 20 && rep1 === p0.reports; i++) { await new Promise(r => setTimeout(r, 250)); rep1 = await reportsOf(); }
      ok("§4 …Reports' giving drops by exactly the value received", p0.reports - rep1 === X, [p0.reports, rep1]);
      ok("§4 …the Board's giving this year drops by exactly the value received", p0.board - (await boardOf()).cents === (inFy(pt) ? X : 0), [p0.board, (await boardOf()).cents, inFy(pt)]);
      const [ln] = await q(`SELECT t.amount, t.date, t.donor_id, t.type, t.source, t.gift_id, t.description, t.created_by FROM fin_transactions t WHERE t.id=$1`, [pr.body.finId || ""]);
      ok("§4 …Finance gains exactly that revenue: one income line for the value received, same date and person",
         !!ln && cents(ln.amount) === X && ln.date === p0.row.date && ln.donor_id === p0.row.donor_id && ln.type === "income" && ln.source === "not_a_gift" && !ln.gift_id && !!ln.created_by, ln);
      ok("§4 …and Finance's money in is unchanged (the gift part plus the revenue)", (await finOf()) === p0.fin, [p0.fin, await finOf()]);
      ok("§4 …it leaves the Review card", !(card(await get(), "review") || { items: [] }).items.some(x => x.giftId === pt.giftId), "");
      await truth("after Partly a gift");
      if (inFy(pt) || Number(String(p0.row.date || "").slice(0, 4)) >= 2025) {
        await q(`UPDATE fin_transactions SET source='planted' WHERE id=$1`, [pr.body.finId]);
        let caught = false;
        try { await assertSurfacesAgree(ORG, { token: tok, step: "planted partly" }); } catch (e) { caught = /money in/.test(e.message); }
        await q(`UPDATE fin_transactions SET source='not_a_gift' WHERE id=$1`, [pr.body.finId]);
        ok("§4 the truth check can fail: a Partly line missing from Finance's money in is caught", caught, "");
      }
      // the thank-you letter states the value received (a read-only preview)
      await q(`UPDATE donors SET address='1 Paddock Lane', city='Lexington', state='KY', zip='40502' WHERE id=$1 AND org_id=$2 AND COALESCE(address,'')=''`, [g1.donor_id, ORG]);
      const money2 = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const disclosure = `You received goods or services valued at ${money2(X)}; the deductible amount is ${money2(Y)}.`;
      const lp = await api("POST", "/acknowledgments/letters/preview", tok, { giftIds: [pt.giftId] });
      ok("§4 …the acknowledgment letter states the value received and the deductible amount", lp.status === 200 && (lp.body.letters || []).some(l => l.text.includes(disclosure)), (lp.body.letters || [])[0] && lp.body.letters[0].text.slice(-300));
      const undo = await api("POST", `/insights/review/${pt.giftId}/undo`, tok);
      const g2 = await rowP();
      ok("§4 Undo restores the gift exactly (amount, value received, deductible part)", undo.status === 200 && JSON.stringify({ ...g2, updated_at: 0 }) === JSON.stringify({ ...p0.row, updated_at: 0 }), [undo.status, g2 && g2.amount]);
      ok("§4 …and its Finance line goes", (await q(`SELECT 1 FROM fin_transactions WHERE id=$1`, [pr.body.finId])).length === 0, "");
      // Reports' cache is refreshed just after the Undo too: read until it is back (up to 5 s), as after Partly above, then compare once.
      let rep2 = await reportsOf();
      for (let i = 0; i < 20 && rep2 !== p0.reports; i++) { await new Promise(r => setTimeout(r, 250)); rep2 = await reportsOf(); }
      const back = { life: await lifeP(), reports: rep2, board: (await boardOf()).cents, fin: await finOf() };
      ok("§4 …giving total, Reports, the Board and Finance are restored to the cent",
         Math.round(back.life * 100) === Math.round(p0.life * 100) && back.reports === p0.reports && back.board === p0.board && back.fin === p0.fin, { was: { ...p0, row: undefined }, back });
      ok("§4 …and the row is back in Review, undecided", (card(await get(), "review") || { items: [] }).items.some(x => x.giftId === pt.giftId), "");
      await truth("after Partly a gift, Undo");
      // the receipt states it too; a receipt pins the gift part, so Undo then waits for a void
      await q(`UPDATE orgs SET receipts_enabled=true WHERE id=$1`, [ORG]);
      const pr2 = await partly();
      const rc = await api("POST", `/gifts/${pt.giftId}/receipt`, tok);
      const snap = rc.body && rc.body.snapshot ? (typeof rc.body.snapshot === "string" ? JSON.parse(rc.body.snapshot) : rc.body.snapshot) : {};
      ok("§4 …the tax receipt states the value received and the deductible amount, for the gift part",
         pr2.status === 200 && rc.status === 201 && cents(rc.body.amount) === Y && cents(rc.body.deductible_amount) === Y && String(snap.goodsServicesSentence || "").includes(disclosure), [rc.status, snap.goodsServicesSentence]);
      const u2 = await api("POST", `/insights/review/${pt.giftId}/undo`, tok);
      ok("§4 …with a receipt issued for the gift part, Undo is refused until the receipt is voided", u2.status === 409 && cents((await rowP()).amount) === Y, u2.status);
      if (rc.body && rc.body.id) await api("POST", `/receipts/${rc.body.id}/void`, tok, { reason: "test" });
      const u3 = await api("POST", `/insights/review/${pt.giftId}/undo`, tok);
      ok("§4 …and after the void, Undo puts the amount back", u3.status === 200 && cents((await rowP()).amount) === pt.cents && (await rowP()).quid_pro_quo_value == null, u3.status);
      await q(`UPDATE orgs SET receipts_enabled=false WHERE id=$1`, [ORG]);
      await truth("after the receipt, the void and Undo");
    }
  }

  // The Lapsing tag respects rhythm: a yearly giver whose usual time is ahead is not Lapsing.
  const [ash] = await q(`SELECT id FROM donors WHERE org_id=$1 AND name='Alin Ashham' AND deleted_at IS NULL`, [ORG]);
  const ashSt = ash && (await api("GET", `/donors/${ash.id}/status`, tok)).body;
  const ashU = ash && (await api("GET", `/insights/donor/${ash.id}?asOf=${AS_OF}`, tok)).body.unit;
  // main-fix: /donors/:id/status has no asOf and reads the real clock, and Ashham's usual
  // time (next gift expected Nov 2026) has come, so from 25 Nov 2026 Ashham IS Lapsing by the
  // rule (shared/numbers/lapse.js: last gift 9-12 months ago and the rhythm's on-time date
  // passed). The check holds the rule on whatever day it runs: Lapsing exactly when the
  // on-time date is before today; before it, not Lapsing (what this checked until then).
  const { ON_TIME_THROUGH } = require("../shared/numbers/lapse");
  const [ot] = ash ? await q(`SELECT ${ON_TIME_THROUGH("$1", "$2")} AS through`, [ash.id, ORG]) : [];
  const through = ot && ot.through ? String(ot.through).slice(0, 10) : null;
  const ahead = !!through && through >= require("./helpers").civilToday();
  const tagged = k => !!ashSt && JSON.stringify(ashSt).includes(`"key":"${k}"`);
  // once 12 months pass (Dec 2026) the rule says Lapsed instead, which is also "the time has passed"
  const late = tagged("lapsing") || tagged("lapsed");
  ok(`§4 Ashham (a yearly giver, usual time through ${through}) is tagged Lapsing only once that time has passed; the ladder says Moving up`,
     !!ashSt && !!through && (ahead ? !late : late) && !!ashU && ashU.status === "up", [through, ahead, JSON.stringify(ashSt).match(/"key":"[a-z_]+"/g), ashU && ashU.status]);

  // ── §5 the dinner file ──────────────────────────────────────────────────
  const d = await importFile(tok, "jp-dinner-gifts-106.xlsx");
  ok("the dinner file imports", d.ok, d.why);
  await truth("after the dinner file");
  const r2 = await get();
  const units2 = new Map();
  for (const c of r2.body.cards) for (const it of c.items) (units2.get(norm(it.name)) || units2.set(norm(it.name), []).get(norm(it.name))).push(c.kind);
  const [bw] = await q(`SELECT id FROM donors WHERE org_id=$1 AND name='Belley Wilah' AND deleted_at IS NULL`, [ORG]);
  const bwp = bw && (await api("GET", `/insights/donor/${bw.id}?asOf=${AS_OF}`, tok)).body;
  ok("§5 Belley Wilah has an undated $10,000 dinner gift", (await q(`SELECT 1 FROM gifts WHERE org_id=$1 AND donor_id=$2 AND date IS NULL AND amount=10000`, [ORG, bw && bw.id])).length === 1, "");
  ok("§5 …and is not slipping, nor in Major slipping", !!bwp && bwp.unit.status !== "slipping" && !(units2.get(norm("Belley Wilah")) || []).includes("major_slipping"), bwp && bwp.unit);
  const dr = await api("GET", "/drift", tok);
  const drNames = JSON.stringify(dr.body || {});
  const homeLead = await api("GET", "/home/lead", tok);
  ok("§5 …and Drift and Home's lead never call her gone quiet", dr.status === 200 && !drNames.includes("Belley Wilah") && !JSON.stringify(homeLead.body || {}).includes("Call Belley Wilah"),
     [dr.status, homeLead.status, (JSON.stringify(homeLead.body || {}).match(/Call [^"]+/) || [])[0]]);
  ok("§5 …her profile says to set the undated gift's date", !!bwp && /^Has an undated gift from .+; set its date\.$/.test(bwp.unit.undatedNote || ""), bwp && bwp.unit.undatedNote);
  const pl = card(r2, "pledges");
  const mar = pl && pl.items.find(i => /marshaw/i.test(i.name) && i.facts.some(x => x[0] === "pledged" && x[1] === "$20,000"));
  ok("§5 Selin and Orlie Marshaw: a $20,000 open pledge, in Collect pledges", !!mar, pl && pl.items.slice(0, 3).map(i => i.name));
  const marUnit = mar && (await api("GET", `/insights/donor/${mar.lead}?asOf=${AS_OF}`, tok)).body.unit;
  ok("§5 …and not slipping", !!marUnit && marUnit.status !== "slipping", marUnit && marUnit.status);
  const multi = (pl ? pl.items : []).filter(i => i.installments && i.installments.length === 3);
  ok("§5 7 multi-year pledges show their 2027 and 2028 installments", multi.length === 7 && multi.every(i => ["2027", "2028"].every(y => i.installments.some(x => x.year === y))), multi.length);
  const types = await q(`SELECT gift_type, COUNT(*)::int AS n FROM pledges WHERE org_id=$1 AND gift_type IS NOT NULL GROUP BY 1 ORDER BY 1`, [ORG]);
  const T = Object.fromEntries(types.map(t => [t.gift_type, t.n]));
  ok("§5 the dinner's methods are gift types on their pledges: Stock 2, Retirement 1, Investment 3, Foundation 1", T.stock === 2 && T.ira === 1 && T.investment === 3 && T.foundation === 1, T);
  const plan = card(r2, "planned");
  const planned = n => !!plan && plan.items.some(i => norm(i.name) === norm(n));
  // HONEST-15 item 3: the signals are still read from the dinner's methods; a signal alone no longer makes a Planned move.
  const SIGNALS = ["Brookhurst Bradmere", "Oakford Bradridge", "Everbrook Sallow", "Rosyn Cardgate"];
  const unitNamed = n => { for (const c of r2.body.cards) for (const it of c.items) if (norm(it.name) === norm(n)) return it; return null; };
  const unitOfName = new Map();
  for (const n of SIGNALS) { const it = unitNamed(n); unitOfName.set(n, it && (await api("GET", `/insights/donor/${it.lead}?asOf=${AS_OF}`, tok)).body.unit); }
  const hasSignal = n => ((unitOfName.get(n) || {}).plannedWhy || []).length > 0;
  ok("§5 the dinner's Stock, Retirement Dist, Investment Dist and Foundation rows are signals, and with no conversation and a first gift this month nobody is Planned yet",
     SIGNALS.every(hasSignal) && !SIGNALS.some(planned), { signals: SIGNALS.map(hasSignal), planned: plan && plan.items.map(i => i.name).slice(0, 20) });
  // A conversation logged, and a first gift more than 12 months back: now the same signal is worth a legacy conversation.
  const told = [];
  for (const n of SIGNALS) {
    const x = unitNamed(n);
    const iv = await api("POST", `/donors/${x.lead}/conversations`, tok, { touchKind: "call", outcome: "reached", line: "Talked about how the dinner went", date: "2026-10-26", nextStep: { skipped: true } });
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,thanked_at,created_by) VALUES ($1,$2,$3,50,'2024-03-04','one-time',NOW(),'system:test')`, ["g_h15_" + x.lead, ORG, x.lead]);
    told.push(iv.status);
  }
  const r2b = await get();
  const planB = card(r2b, "planned");
  ok("§5 …and each is Planned once they have given for more than 12 months and somebody has talked with them",
     SIGNALS.every(n => planB && planB.items.some(i => norm(i.name) === norm(n))), { told, planned: planB && planB.items.map(i => i.name) });
  await q(`DELETE FROM gifts WHERE org_id=$1 AND id LIKE 'g_h15_%'`, [ORG]);
  await q(`DELETE FROM interactions WHERE org_id=$1 AND note LIKE '%how the dinner went%'`, [ORG]);

  // ── §6 family ───────────────────────────────────────────────────────────
  const fam = card(r2, "family");
  const net = fam && fam.items.find(i => i.members.some(m => /OAKVILLE/.test(m.name)));
  ok("§6 OAKVILLE Foundation and the dinner's Warburys are one suggested network", !!net && net.members.some(m => /Warbury/.test(m.name)), net && net.members.map(m => m.name));
  for (const n of ["FOXWOOD. Kelley", "KY Redwick Farm Everwell' Club"]) {
    if (memoKept) ok(`§M ${n} is in the Warbury network`, !!net && net.members.some(m => m.name === n), net && net.members.map(m => m.name));
    else waiting(`§M ${n} is in the Warbury network`, "its memo naming a Warbury was scrubbed");
  }
  const relCount = async () => (await q(`SELECT COUNT(*)::int AS n FROM donor_relationships WHERE org_id=$1`, [ORG]))[0].n;
  ok("§6 nothing is linked until she says so", (await relCount()) === 0, await relCount());
  if (net) {
    const lk = await api("POST", "/insights/link", tok, { networkKey: net.key, decision: "link", leadIds: net.members.map(m => m.lead) });
    ok("§6 Link writes the relationships", lk.status === 200 && (await relCount()) === net.members.length - 1, [lk.status, await relCount()]);
    const prof = (await api("GET", `/insights/donor/${net.members[0].lead}?asOf=${AS_OF}`, tok)).body;
    ok("§6 …and the profile shows their combined giving", !!prof.combined && prof.combined.cents === net.cents, prof.combined);
    ok("§6 …and the suggestion goes", !((card(await get(), "family") || { items: [] }).items.some(i => i.key === net.key)), "");
  }

  // ── the contacts file, and the words ───────────────────────────────────
  const c = await importFile(tok, "jp-contacts-656.xlsx");
  ok("the contacts file imports", c.ok, c.why);
  await truth("after the contacts file");
  const r3 = await get();
  // §7 every number in the words is in the facts
  const bad = [];
  for (const cd of r3.body.cards) {
    for (const w of [cd.words.what, cd.words.why, cd.words.how]) {
      const chk = numbersOk(w, cd.facts);
      if (!chk.ok) bad.push(`${cd.kind}: ${chk.bad.join(",")} in "${w}"`);
    }
    for (const it of cd.items) if (it.how && it.how.say) { const chk = numbersOk(it.how.say, cd.facts); if (!chk.ok) bad.push(`${cd.kind}/${it.name}: ${chk.bad.join(",")}`); }
  }
  ok("§7 every card's words hold only numbers its facts hold", bad.length === 0, bad.slice(0, 5));
  const planted = numbersOk("Ask $7,512 by Nov 3.", [["ask", "$7,500"]]);
  ok("§7 the number check can fail (a planted $7,512 is caught)", !planted.ok && planted.bad.includes("7512"), planted);
  {
  // ── §9 HOME-3: the moves deck, and the words fixed on 27 Oct ──────────
  const deck = r3.body.deck;
  ok("§9 the deck: Keep, Grow, Major and Planned, in rung order", !!deck && deck.tabs.map(t => t.key).join() === "keep,grow,major,planned", deck && deck.tabs.map(t => t.key));
  const moves = deck ? deck.tabs.flatMap(t => t.moves) : [];
  const moveUnit = m => m.itemKey.split(":").slice(0, 2).join(":");
  const dupes = moves.map(moveUnit).filter((u, i, a) => a.indexOf(u) !== i);
  ok("§9 one person, one move: nobody leads two cards", moves.length > 0 && dupes.length === 0, dupes.slice(0, 5));
  const multi = moves.filter(m => (m.also || []).length);
  ok("§9 …their other moves ride on that card as 'also' lines", multi.length > 0 && multi.every(m => m.also.every(a => a.kind !== m.kind || a.line)), multi.length);
  // FIX-59: Grow ranks second gifts first, then came-didn't-give, then the rest; dollars inside each
  const growRank = m => ({ second_gift: 0, gave_before: 0, impact_note: 1, came_no_gift: 2 })[m.kind] ?? 3;   // HONEST-15: the note before a second ask ranks after the asks
  const inOrder = (t, p, m) => t.key === "grow" ? (growRank(p) < growRank(m) || (growRank(p) === growRank(m) && p.cents >= m.cents)) : p.cents >= m.cents;
  ok("§9 each tab counts its moves, ranked by dollars (Grow: second gifts first); Keep opens first", deck.tabs.every(t => t.moves.length === Math.min(t.count, 150) && t.moves.every((m, i) => i === 0 || inOrder(t, t.moves[i - 1], m))) && deck.open === "keep",
     deck.tabs.map(t => `${t.key} ${t.count}/${t.moves.length}`));
  const yeCard = card(r3, "year_end");
  const yePlaced = yeCard.items.filter(it => moves.some(m => (m.kind === "year_end" && m.itemKey === it.key) || (moveUnit(m) === it.key && (m.also || []).some(a => a.kind === "year_end"))));
  const yeLead = moves.filter(m => m.kind === "year_end");
  ok(`§9 the ${yeCard.items.length}-giver December card is ${yeCard.items.length} people, each once, ranked by dollars`,
     yeCard.items.length === 20 && yePlaced.length === 20 && yeLead.every((m, i) => i === 0 || yeLead[i - 1].cents >= m.cents), [yeCard.items.length, yePlaced.length]);
  const deckBad = [];
  for (const m of moves) for (const w of [m.what, m.why, m.say, m.ask && m.ask.words, ...(m.also || []).map(a => a.line)]) {
    if (!w) continue;
    const chk = numbersOk(w, m.facts);
    if (!chk.ok) deckBad.push(`${m.kind}/${m.name}: ${chk.bad.join(",")} in "${w}"`);
  }
  ok("§9 every move's words hold only numbers its facts hold", deckBad.length === 0, deckBad.slice(0, 5));
  // HOME-4: Home has no Drift section, so every person Drift flags (past their
  // own pattern and the early signs, GET /drift's own list) is in the deck, and
  // Home's deck view carries the deck without the cards.
  const dr = (await api("GET", "/drift?all=1&includeMedium=1", tok)).body;
  const deckIds = new Set(moves.flatMap(m => m.ids));
  const saysDrift = id => moves.some(m => m.ids.includes(id) && (m.kind === "drift" || (m.also || []).some(x => x.kind === "drift")));
  const lost = (dr.list || []).filter(x => !deckIds.has(x.donorId) || !saysDrift(x.donorId)).map(x => x.donorName);
  ok(`§9 HOME-4 every one of Drift's ${(dr.list || []).length} people is in the deck with Drift's reason on their move, nobody lost with Drift off Home`, Array.isArray(dr.list) && lost.length === 0, lost.slice(0, 5));
  const dv = (await api("GET", `/insights?asOf=${AS_OF}&view=deck`, tok)).body;
  ok("§9 HOME-4 Home's deck view: the same deck, no cards, and Drift's counts for its chip",
     dv.cards.length === 0 && JSON.stringify(dv.deck.tabs.map(t => [t.key, t.count])) === JSON.stringify(deck.tabs.map(t => [t.key, t.count]))
     && dv.deck.drift && typeof dv.deck.drift.medium === "number", dv.deck && dv.deck.drift);
  const plannedTab = deck.tabs.find(t => t.key === "planned");
  const orgKinds = new Map((await q(`SELECT id, kind, name FROM donors WHERE org_id=$1`, [ORG])).map(r => [r.id, r]));
  const orgy = plannedTab.moves.filter(m => m.ids.some(id => /organi[sz]ation/.test((orgKinds.get(id) || {}).kind || "") || /\b(foundation|fund|inc|llc|company)\b/i.test((orgKinds.get(id) || {}).name || "")));
  ok("§9 Planned is for people: no foundation, company or fund, and it counts people, not dollars", orgy.length === 0 && plannedTab.cents === null && /\b(person|people)$/.test(plannedTab.atStake),
     { orgs: orgy.map(m => m.name), atStake: plannedTab.atStake });
  const oak = (r3.body.cards.find(x => x.kind === "upgraded") || { items: [] }).items.find(i => /OAKVILLE/i.test(i.name));
  // NUMBERS-11 item 2 reverses the old "one gift in the words" rule: a day's gifts are named each, never their sum.
  ok("§9 same-day gifts are named each in the words: OAKVILLE's $5,000 and $20,000 on Dec 16, 2025, never $25,000", !!oak && /\$20,000 and \$5,000|\$5,000 and \$20,000/.test(oak.how.say) && !/gifts? of \$25,000/.test(oak.how.say)
     && !moves.filter(m => /OAKVILLE/i.test(m.name)).some(m => /gifts? of \$25,000/.test(m.what + m.say)), { say: oak && oak.how.say, moves: moves.filter(m => /OAKVILLE/i.test(m.name)).map(m => m.what + " | " + m.say) });   // "Gave $25,000 in December 2025" is a month's total, and right
  const oakUnit = oak && (await api("GET", `/insights/donor/${oak.lead}?asOf=${AS_OF}`, tok)).body.unit;
  ok("§9 …and a foundation never gets the Planned flag", !!oakUnit && oakUnit.planned === false, oakUnit && oakUnit.plannedWhy);
  const spCard = card(r3, "sponsors");
  const topLevel = spCard.items.filter(i => i.levels && /platinum/i.test(i.levels.last.level) && i.state === "not_renewed");
  ok("§9 a sponsor already at Platinum is asked to renew at Platinum, with no offer", topLevel.length > 0 && topLevel.every(i => /^Ask to renew at Platinum \(\$[\d,]+\)\.$/.test(i.how.ask.words) && !/offer/i.test(i.how.ask.words) && !/level this year/.test(i.how.say)),
     topLevel.map(i => i.how.ask.words));
  const lower = spCard.items.filter(i => i.down);
  ok("§9 downgrades across any two years: the sponsors who dropped a level are counted", lower.length >= 2 && new RegExp(`${lower.length} sponsors at a lower level`).test(spCard.words.what)
     && lower.every(i => i.levels.prev && i.levels.prev.year < i.levels.last.year), [spCard.words.what, lower.map(i => `${i.name}: ${i.levels.prev.level} ${i.levels.prev.year} to ${i.levels.last.level} ${i.levels.last.year}`)]);
  // Done, Not now and Doesn't fit each advance the deck and are recorded as outcomes
  const pick = k => deck.tabs.find(t => t.key === k).moves;
  const [m1, m2, m3] = [...pick("grow"), ...pick("major")].slice(0, 3);
  const deckAfter = async (at) => (await api("GET", `/insights?asOf=${at || AS_OF}`, tok)).body.deck.tabs.flatMap(t => t.moves).map(m => m.id);
  await api("POST", "/insights/outcome", tok, { kind: m1.kind, itemKeys: [m1.itemKey], donorIds: m1.ids, state: "done" });
  await api("POST", "/insights/outcome", tok, { kind: m2.kind, itemKeys: [m2.itemKey], donorIds: m2.ids, state: "snoozed", until: "2026-11-20" });
  await api("POST", "/insights/outcome", tok, { kind: m3.kind, itemKeys: [m3.itemKey], donorIds: m3.ids, state: "dismissed", reason: "test" });
  const after9 = await deckAfter();
  const rec = await q(`SELECT kind, item_key, state FROM insight_outcomes WHERE org_id=$1 AND item_key = ANY($2)`, [ORG, [m1.itemKey, m2.itemKey, m3.itemKey]]);
  ok("§9 Done, Not now and Doesn't fit take the move off the deck, each recorded as its outcome",
     ![m1, m2, m3].some(m => after9.includes(m.id)) && ["done", "snoozed", "dismissed"].every(st => rec.some(r => r.state === st)), rec);
  ok("§9 …and Not now brings it back on its date", (await deckAfter("2026-11-20")).includes(m2.id), m2.id);
  // HOME-5: Home's greeting carries no pace; the comparison lives on Fundraising and the Board.
  const lead9 = (await api("GET", "/home/lead", tok)).body;
  ok("§9 Home's lead carries no pace sentence (HOME-5)", lead9 && !("pace" in lead9), lead9 && lead9.pace);
  const d9 = lead9 && lead9.doors && (lead9.doors.why || lead9.doors.what);
  if (d9) {
    let doorCaught = false;
    try {
      await assertSurfacesAgree(ORG, { token: tok, step: "planted door", plant: ({ lead }) => { const d = lead && lead.doors && (lead.doors.why || lead.doors.what); if (d) d.line = d.line.replace(/\$([\d,]+)/, (x, n) => "$" + (Number(n.replace(/,/g, "")) + 2169).toLocaleString("en-US")); } });
    } catch (e) { doorCaught = /Home's door/.test(e.message); }
    ok("§9 the truth check can fail: Home's door saying a different gap from the Board is caught", doorCaught, "");
  }
  }

  await q(`UPDATE orgs SET ai_enabled=false WHERE id=$1`, [ORG]).catch(() => {});
  const r4 = await get();
  ok("§7 with Atlas off every card has its template words", r4.body.cards.length >= 5 && r4.body.cards.every(x => x.wordsFrom === "template" && x.words.what && x.words.why), r4.body.cards.map(x => x.kind));
  const first = await get("&view=first");
  ok("§7 the first look: 5 to 7 cards, no Home-only card, the coverage line first", first.body.cards.length >= 5 && first.body.cards.length <= 7 && !first.body.cards.some(x => x.homeOnly) && !!first.body.coverage.sentence, first.body.cards.map(x => x.kind));
  const homeKinds = r4.body.cards.map(x => x.kind), lastPeople = Math.max(...r4.body.cards.map((x, i) => (x.rung ? i : -1)));
  ok("§7 Review leads the first look, and on Home it follows the cards about people",
     first.body.cards[0].kind === "review" && homeKinds.indexOf("review") > lastPeople, [first.body.cards[0].kind, homeKinds]);
  const ranks = first.body.cards.map(x => x.rung).filter(Boolean);
  const order = ["retain", "second", "upgrade", "major", "planned"];
  ok("§7 cards rank by rung (Retain, Second gift, Upgrade, Major, Planned)", ranks.every((x, i) => i === 0 || order.indexOf(x) >= order.indexOf(ranks[i - 1])), ranks);
  // outcomes
  const ye = card(r3, "year_end");
  const seen = await api("POST", "/insights/seen", tok, { asOf: AS_OF, items: ye.items.map(i => ({ kind: "year_end", itemKey: i.key, donorIds: i.ids })) });
  ok("§7 the page records what it showed (a POST; the GET wrote nothing)", seen.status === 200 && seen.body.recorded === ye.items.length, seen.body);
  const done = await api("POST", "/insights/outcome", tok, { kind: "year_end", itemKey: ye.items[0].key, donorIds: ye.items[0].ids, state: "done" });
  ok("§7 Done takes that giver off the card", done.status === 200 && !card(await get(), "year_end").items.some(i => i.key === ye.items[0].key), done.status);
  const sn = await api("POST", "/insights/outcome", tok, { kind: "year_end", itemKey: ye.items[1].key, donorIds: ye.items[1].ids, state: "snoozed", until: "2026-11-05" });
  ok("§7 Not now hides it until its date, then it is back", sn.status === 200 && !card(await get(), "year_end").items.some(i => i.key === ye.items[1].key)
     && (await api("GET", "/insights?asOf=2026-11-05", tok)).body.cards.find(x => x.kind === "year_end").items.some(i => i.key === ye.items[1].key), sn.status);
  const lead = ye.items[0];
  await q(`INSERT INTO gifts (id, org_id, donor_id, amount, date, created_by, created_by_name) VALUES ($1,$2,$3,250,'2026-11-01','system:test','test')`, ["g_ins_follow", ORG, lead.lead]);
  const wk = (await api("GET", "/insights/worked", tok)).body;
  const row = wk.rows.find(x => x.kind === "year_end");
  ok("§7 What worked: shown, done, and a gift within 60 days with its dollars", !!row && row.shown === ye.items.length && row.acted === 1 && row.followed >= 1 && row.cents >= 25000, row);
  await q(`DELETE FROM gifts WHERE id='g_ins_follow'`);

  // ── §8 speed: 2,000 donors and 10,000 gifts ────────────────────────────
  const BIG = "org_ins1speed";
  const tokB = await freshOrg(BIG, "Insights speed (test)");
  await q(`INSERT INTO donors (id, org_id, name, created_by, created_by_name) SELECT 'dsp_'||i, $1, 'Speed Person '||i, 'system:test', 'test' FROM generate_series(1,2000) i`, [BIG]);
  await q(`INSERT INTO gifts (id, org_id, donor_id, amount, date, notes, created_by, created_by_name)
           SELECT 'gsp_'||i, $1, 'dsp_'||(1 + (i % 2000)), 25 + (i % 40) * 25, (DATE '2024-01-01' + (i * 7919 % 1030))::text, CASE WHEN i % 97 = 0 THEN 'Tickets' ELSE 'Donation' END, 'system:test', 'test'
             FROM generate_series(1,10000) i`, [BIG]);
  const t0 = performance.now();
  const sp = await api("GET", `/insights?asOf=${AS_OF}&view=first`, tokB);
  const ms8 = Math.round(performance.now() - t0);
  ok(`§8 the first look for 2,000 donors and 10,000 gifts in under 3 seconds (${ms8} ms)`, sp.status === 200 && sp.body.cards.length > 0 && ms8 < 3000, ms8);
  // the speed org's rows were written straight in (no totals): it goes, so no other suite reads it
  const allT = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  for (let pass = 0; pass < 5; pass++) {
    for (const t of allT) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [BIG]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [BIG]).then(() => true).catch(() => false)) break;
  }

  // §10 FIX-57 · no reason sentence says a zero or a plural one. Two gifts
  // four days apart read "4 days apart", not "1 weeks"; one day apart, "1 day";
  // a gift today, "The last gift was today", not "Nothing for 0 weeks".
  // Red on main: "1 weeks apart", "0 weeks apart", "Nothing for 0 weeks".
  {
    const D = require("../shared/numbers/drift");
    const said = (a, b, today) => D.assessDrift([{ date: a, amount: 100 }, { date: b, amount: 50 }], today).reason || "";
    const BAD = /\b(0 (day|week|month|year)s?|1 (days|weeks|months|years))\b/;
    const four = said("2025-01-01", "2025-01-05", "2026-10-01");
    ok(`§10 two gifts 4 days apart read "4 days apart" (${four})`, /\b4 days apart\b/.test(four) && !BAD.test(four), four);
    const one = said("2025-01-01", "2025-01-02", "2026-10-01");
    ok(`§10 two gifts a day apart read "1 day apart" (${one})`, /\b1 day apart\b/.test(one) && !BAD.test(one), one);
    const today = said("2025-01-01", "2025-01-03", "2025-01-03");
    ok(`§10 a gift today never reads "Nothing for 0 weeks" (${today})`, /The last gift was today\./.test(today) && !BAD.test(today), today);
    const spans = [0, 1, 2, 4, 6, 7, 10, 13, 14, 20, 30, 44, 45, 60, 200, 400, 800, 1200].map(D.humanSpan);
    ok(`§10 no span says a zero or a plural one (${spans.join(", ")})`, spans.every(s => s && !BAD.test(s)), spans);
  }

  // §11 HOME-7 · THIS WEEK'S FIVE. Chosen on the org's Monday from the deck, ranked by what is at
  // stake, one person each, Planned never above money; kept per user all week; Not now brings in the
  // sixth in rank; Done moves a person to the done strip and brings in the next (HONEST-7 item 5). Tue 27 Oct 2026
  // is in the week of Mon 26 Oct; Fri 30 Oct is the same week.
  {
    const five = async (day, method = "GET", path = "", body = {}) => (await api(method, `/home/five${path}?asOf=${day}`, tok, method === "GET" ? undefined : { ...body, asOf: day })).body;
    const until = async day => { for (let i = 0; i < 30; i++) { const b = await five(day); if (b && !b.preparing) return b; await new Promise(r => setTimeout(r, 1000)); } return null; };
    const pv = await until(AS_OF);
    const people = b => (b && b.open || []).map(r => r.donorId);
    ok("§11 the first read is a preview: five people, one each, and nothing is stored by a GET", !!pv && pv.preview === true && pv.weekOf === "2026-10-26" && people(pv).length === 5 && new Set(people(pv)).size === 5
       && Number((await q(`SELECT COUNT(*)::int AS n FROM home_week_five WHERE org_id=$1`, [ORG]))[0].n) === 0, pv && { weekOf: pv.weekOf, open: people(pv) });
    const st = pv && pv.open.filter(r => r.tab !== "planned").map(r => r.stakeCents);
    ok("§11 ranked by what is at stake, largest first (nobody here is owned), and no Planned move above a move with money", !!st && st.length > 0 && st.every((c, i) => i === 0 || c <= st[i - 1])
       && pv.open.every((r, i) => r.tab !== "planned" || pv.open.slice(i).every(x => x.tab === "planned")), pv && pv.open.map(r => [r.name, r.tab, r.stakeCents]));
    const s1 = await five(AS_OF, "POST", "/start");
    const again = await five(AS_OF, "POST", "/start");
    ok("§11 start keeps those five, once (a second start changes nothing)", JSON.stringify(people(s1)) === JSON.stringify(people(pv)) && JSON.stringify(people(again)) === JSON.stringify(people(pv))
       && Number((await q(`SELECT COUNT(*)::int AS n FROM home_week_five WHERE org_id=$1`, [ORG]))[0].n) === 5, { s1: people(s1), again: people(again) });
    const fri = await until("2026-10-30");
    ok("§11 the same five all week: Friday reads Tuesday's five", !!fri && fri.weekOf === "2026-10-26" && JSON.stringify(people(fri)) === JSON.stringify(people(pv)), fri && people(fri));
    const first = s1.open[0];
    const after = await five(AS_OF, "POST", `/${encodeURIComponent(first.id)}/skip`, { why: "not_now" });
    const sixth = after && after.open.find(r => !people(pv).includes(r.donorId));
    ok("§11 Not now takes the person out and brings in the sixth in rank, so five still show", !!after && after.open.length === 5 && !people(after).includes(first.donorId) && !!sixth
       && people(pv).slice(1).every(id => people(after).includes(id)), after && { open: people(after), sixth: sixth && sixth.name });
    const d = after.open[0];
    const done = await five(AS_OF, "POST", `/${encodeURIComponent(d.id)}/done`);
    // HONEST-7 item 5 (fleet: "Done moves the person to the strip ... but no replacement enters"): red on main, four showed.
    const seventh = done && done.open.find(r => !people(after).includes(r.donorId));
    ok("§11 Done moves the person to the done strip and brings in the next in rank, so five still show", !!done && done.open.length === 5 && done.done.some(r => r.donorId === d.donorId && /done/.test(r.outcome))
       && !people(done).includes(d.donorId) && !!seventh && people(after).filter(id => id !== d.donorId).every(id => people(done).includes(id)), done && { open: people(done), done: done.done.map(r => [r.name, r.outcome]) });
    // HONEST-8 item 6 (fleet: "This week's five holds 6 names after a Done while the counter reads '2 of 5 done'"): the five
    // are the open five, and the counter counts Done this week on its own.
    ok("§11 HONEST-8 after a Done the counter says five to reach and one done this week, never 'of 5'", !!done && done.counter === "5 to reach · 1 done this week" && done.shown === 5, done && done.counter);
    const twice = await api("POST", `/home/five/${encodeURIComponent(d.id)}/done?asOf=${AS_OF}`, tok, { asOf: AS_OF });
    ok("§11 a second Done on the same person brings nobody else in", twice.status === 409 && (await five(AS_OF)).open.length === 5, twice.body);
    // NUMBERS-13 item 4 (fleet: "Done on This week's five offers no Undo anywhere"): Done and Not now each answer with
    // what their Undo reopens, the moves browser lists both, and Reopen puts each back: the row open, the outcome the
    // Done wrote gone, and the person Not now brought in out again. Red on main: there is no /reopen (404).
    const outcomesOf = async id => Number((await q(`SELECT COUNT(*)::int AS n FROM insight_outcomes WHERE org_id=$1 AND $2 = ANY(donor_ids)`, [ORG, id]))[0].n);
    const handled = (await api("GET", `/home/moves/handled?asOf=${AS_OF}`, tok)).body || {};
    ok("§11 the moves browser lists this week's Done and Not now, each with Reopen", done.undo && done.undo.id === d.id && after.undo && after.undo.id === first.id
       && ["done", "not_now"].every(st => (handled.rows || []).some(r => r.kind === "five" && r.state === st && /reopen$/.test(r.reopen))), { undo: [done.undo, after.undo], rows: handled.rows });
    const o0 = await outcomesOf(d.donorId);
    const re1 = await api("POST", `/home/five/${encodeURIComponent(d.id)}/reopen?asOf=${AS_OF}`, tok, { asOf: AS_OF });
    const v1 = await five(AS_OF);
    ok("§11 Reopen on a Done puts the person back in the five, takes the Done's outcome away and the one who came in for them out", re1.status === 200 && people(v1).includes(d.donorId) && !(v1.done || []).some(r => r.donorId === d.donorId)
       && (!seventh || !people(v1).includes(seventh.donorId))
       && o0 >= 1 && (await outcomesOf(d.donorId)) === o0 - 1, { status: re1.status, body: re1.body, open: people(v1), o0 });
    const re2 = await api("POST", `/home/five/${encodeURIComponent(first.id)}/reopen?asOf=${AS_OF}`, tok, { asOf: AS_OF });
    const v2 = await five(AS_OF);
    ok("§11 Reopen on a Not now puts the person back, and the one who came in for them goes back out", re2.status === 200 && people(v2).includes(first.donorId) && (!sixth || !people(v2).includes(sixth.donorId))
       && JSON.stringify([...people(v2)].sort()) === JSON.stringify([...people(pv)].sort()), { status: re2.status, body: re2.body, open: people(v2), was: people(pv) });
    const re3 = await api("POST", `/home/five/${encodeURIComponent(first.id)}/reopen?asOf=${AS_OF}`, tok, { asOf: AS_OF });
    ok("§11 a second Reopen says it is already open and changes nothing", re3.status === 409 && /already open/.test(re3.body.sentence || ""), re3.body);
    // Put the five back as the steps below expect it (Not now on the first, Done on the next).
    await five(AS_OF, "POST", `/${encodeURIComponent(first.id)}/skip`, { why: "not_now" });
    await five(AS_OF, "POST", `/${encodeURIComponent(d.id)}/done`);
    const tok2 = await (async () => { const u = "u2_" + ORG; await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Second Test','admin') ON CONFLICT DO NOTHING`, [u, ORG, `${u}@test.local`, bcrypt.hashSync(PASSWORD, 4)]); return login(`${u}@test.local`, PASSWORD); })();
    const other = await api("GET", `/home/five?asOf=${AS_OF}`, tok2);
    ok("§11 the five are per user: a second person in the org gets a fresh five on first open", other.status === 200 && other.body.preview === true && other.body.open.length === 5, other.body && people(other.body));
    // Staging walk (28 Nov): Not now brought in the next in rank, who had already been called that week, so they
    // went straight to the done strip and four showed. The next in rank already done this week is passed over.
    if (sixth) {
      await q(`INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by) VALUES ($1,$2,$3,'call','Called them (§11)',$4,'u_' || $2)`, ["i_h7_" + sixth.donorId, ORG, sixth.donorId, AS_OF]);
      const five2 = async (path = "", method = "GET", body = {}) => (await api(method, `/home/five${path}?asOf=${AS_OF}`, tok2, method === "GET" ? undefined : { ...body, asOf: AS_OF })).body;
      const s2 = await five2("/start", "POST");
      const out2 = await five2(`/${encodeURIComponent(s2.open[0].id)}/skip`, "POST", { why: "not_now" });
      ok("§11 Not now passes over the next in rank when they are already done this week (called): five still show, and the called person is not one of them",
         !!out2 && out2.open.length === 5 && !people(out2).includes(sixth.donorId) && !people(out2).includes(s2.open[0].donorId), out2 && { open: people(out2), done: (out2.done || []).map(r => [r.name, r.outcome]), called: sixth.name });
    }
    // HONEST-8 item 6: a Done found at read (a call logged since Monday) left a slot nobody took. The GET says so (topUp)
    // and writes nothing; the page's POST on open brings the next in rank in, once. The second person's own five.
    {
      const f2 = async (path = "", method = "GET") => (await api(method, `/home/five${path}?asOf=${AS_OF}`, tok2, method === "GET" ? undefined : { asOf: AS_OF })).body;
      const rowsOf2 = async () => Number((await q(`SELECT COUNT(*)::int AS n FROM home_week_five WHERE org_id=$1 AND user_id=$2`, [ORG, "u2_" + ORG]))[0].n);
      const base = await f2("/start", "POST");
      const called = base.open[0];
      await q(`INSERT INTO interactions (id,org_id,donor_id,type,date,note,created_by) VALUES ($1,$2,$3,'call',$4,'h8','system:test') ON CONFLICT DO NOTHING`, ["i_h8_" + called.donorId, ORG, called.donorId, AS_OF]);
      const g1 = await f2();
      const n1 = await rowsOf2();
      ok("§11 HONEST-8 a call logged makes the person done at read: four open, a top-up owed, nothing stored by the GET",
        g1.open.length === 4 && g1.topUp === true && g1.done.some(r => r.donorId === called.donorId) && n1 === (await rowsOf2()), { open: people(g1), topUp: g1.topUp });
      const t1 = await f2("/start", "POST");
      const t2 = await f2("/start", "POST");
      const n2 = await rowsOf2();
      ok("§11 HONEST-8 the page's start brings one in for them, once: five open, and the counter counts Done this week on its own",
        t1.open.length === 5 && !t1.topUp && new RegExp(`^5 to reach · ${t1.done.length} done this week$`).test(t1.counter || "") && n2 === n1 + 1 && JSON.stringify(people(t2)) === JSON.stringify(people(t1)),
        { open: people(t1), counter: t1.counter, n1, n2 });
    }
  }

  // §11b FIX-67 item 3 · THIS WEEK'S FIVE IS IN ORDER OF WHAT IS AT STAKE; A REOPEN IS HEARD; THE THREAD IS ONE LINE A PERSON.
  // Jarvis, 17-18 Dec: "Wrenfield $1,000, Marguerite $320, Test Household $300, Fenwick $26,175, Ledger $2,686" (her own people
  // were shown first, and a person brought in after a Done sat last); Undo and Reopen needed a reload; "Ledger Recheck One
  // appeared twice" on the Thread. Red on main: the owned smallest stake is shown first, shared/numbers/atStake.js does not
  // exist, a Reopen of a Not now announces nothing ("none"), and two records sharing an email are two Thread lines.
  {
    const AT = (() => { try { return require("../shared/numbers/atStake"); } catch { return null; } })();
    ok("§11b the stake is one rule: a thank-you move is its gifts waiting, a lapsed person their year up to their last gift, an ask the ask",
      !!AT && AT.stakeOf({ kind: "thank", cents: 50000 }, { l12Cents: 900000 }).figure === "unthanked" && AT.stakeOf({ kind: "thank", cents: 50000 }, {}).cents === 50000
        && AT.stakeOf({ kind: "lapsing" }, { l12Cents: 0, p12Cents: 2617500 }).figure === "lapsed" && AT.stakeOf({ kind: "lapsing" }, { l12Cents: 0, p12Cents: 2617500 }).cents === 2617500
        && AT.stakeOf({ kind: "major_slipping", ask: { cents: 1000000 } }, { l12Cents: 5 }).figure === "ask"
        && JSON.stringify([{ stakeCents: 100000 }, { stakeCents: 32000 }, { stakeCents: 2617500 }, { stakeCents: 9, planned: true }, { stakeCents: 268600 }].sort(AT.byStake).map(r => r.stakeCents)) === "[2617500,268600,100000,32000,9]",
      AT ? "ok" : "no shared/numbers/atStake.js");
    const inOrder = b => { const o = (b && b.open) || []; const st = o.filter(r => !r.planned && r.tab !== "planned").map(r => r.stakeCents);
      return o.length > 0 && st.every((c, i) => i === 0 || c <= st[i - 1]) && o.every((r, i) => !(r.planned || r.tab === "planned") || o.slice(i).every(x => x.planned || x.tab === "planned")); };
    // A third user who owns the person with the smallest stake in the deck's top five: on main she saw them first.
    const u3 = "u3_" + ORG;
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Third Test','admin') ON CONFLICT DO NOTHING`, [u3, ORG, `${u3}@test.local`, bcrypt.hashSync(PASSWORD, 4)]);
    const tok3 = await login(`${u3}@test.local`, PASSWORD);
    const f3 = async (path = "", method = "GET", body = {}) => (await api(method, `/home/five${path}?asOf=${AS_OF}`, tok3, method === "GET" ? undefined : { ...body, asOf: AS_OF })).body;
    const before = await f3();
    const small = (before.open || []).filter(r => r.tab !== "planned").slice(-1)[0];
    if (small) await q(`UPDATE donors SET assigned_to=$1, assigned_to_name='Third Test' WHERE org_id=$2 AND id=$3`, [u3, ORG, small.donorId]);
    const mine = await f3();
    ok("§11b her own person is drawn into the five but shown in dollar order, not first: the five read largest stake first",
      !!small && (mine.open || []).some(r => r.donorId === small.donorId) && inOrder(mine) && (mine.open.length < 2 || mine.open[0].donorId !== small.donorId),
      (mine.open || []).map(r => [r.name, r.stakeCents, r.figure]));
    const k3 = await f3("/start", "POST");
    const d3 = await f3(`/${encodeURIComponent(k3.open[0].id)}/done`, "POST", { kind: k3.open[0].kind, itemKey: k3.open[0].itemKey });
    const n3 = await f3(`/${encodeURIComponent(d3.open[0].id)}/skip`, "POST", { why: "not_now" });
    ok("§11b after a Done and a Not now bring people in, the five are still largest stake first", inOrder(k3) && inOrder(d3) && inOrder(n3),
      [k3, d3, n3].map(b => (b.open || []).map(r => r.stakeCents)));
    ok("§11b each stake opens the figure its rule names (a thank-you its gifts waiting), and nobody reads '$0 a year of giving'",
      [...(n3.open || []), ...(n3.done || [])].every(r => r.stakeSource && (r.kind !== "thank" || r.stakeSource.key === "unthanked" || r.figure === "year")
        && !(r.figure === "year" && !r.stakeCents)),
      (n3.open || []).map(r => [r.name, r.kind, r.figure, r.stakeCents, r.stakeSource && r.stakeSource.key]));
    // The Undo toast and Reopen re-read the five on the change their POST announces (WeekFive.jsx useLive "insights"): a
    // Reopen of a Not now wrote only home_week_five, which said nothing, so a five already redrawn never heard it.
    const BASE3 = require("./helpers").BASE;
    const raw = async path => { const r = await fetch(`${BASE3}${path}?asOf=${AS_OF}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + tok3 }, body: JSON.stringify({ asOf: AS_OF }) });
      return { status: r.status, changed: r.headers.get("X-Steward-Changed") || "" }; };
    const skipped = (await q(`SELECT id FROM home_week_five WHERE org_id=$1 AND user_id=$2 AND state='not_now' LIMIT 1`, [ORG, u3]))[0];
    const reN = skipped ? await raw(`/home/five/${encodeURIComponent(skipped.id)}/reopen`) : null;
    const doneRow = (await q(`SELECT id FROM home_week_five WHERE org_id=$1 AND user_id=$2 AND state='done' LIMIT 1`, [ORG, u3]))[0];
    const reD = doneRow ? await raw(`/home/five/${encodeURIComponent(doneRow.id)}/reopen`) : null;
    ok("§11b Reopen (the Undo toast's, the done strip's, the moves browser's) announces the move list, so a five on screen re-reads with no reload",
      !!reN && reN.status === 200 && /insights/.test(reN.changed) && !!reD && reD.status === 200 && /insights/.test(reD.changed), { notNow: reN, done: reD });
    const after3 = await f3();
    ok("§11b ...and the five then hold both people again, in dollar order", !!skipped && (after3.open || []).length === 5 && inOrder(after3), (after3.open || []).map(r => [r.name, r.stakeCents]));
    // The Thread: two records of one person (one email) each with an open step are one line, the other step inside it.
    const mk = async n => (await q(`INSERT INTO donors (id,org_id,name,email,created_by,created_by_name) VALUES ($1,$2,'Ledger Recheck Five',$3,'system:test','Test') RETURNING id`, [`d_lr5_${n}_${ORG}`, ORG, n === 1 ? "recheck.five@fleet.invalid" : " Recheck.Five@Fleet.invalid "]))[0].id;
    const a = await mk(1), b = await mk(2);
    for (const [id, day] of [[a, "2026-10-28"], [b, "2026-10-29"]]) await api("POST", `/donors/${encodeURIComponent(id)}/threads`, tok, { label: "Call them", due: day });
    const th = (await api("GET", "/threads?scope=all&cap=200", tok)).body || {};
    const lines = (th.list || []).filter(t => t.donorId === a || t.donorId === b);
    ok("§11b the Thread is one line per person: two records sharing an email are one line, the other record's step inside it",
      lines.length === 1 && (lines[0].moreSteps || []).length >= 1, lines.map(t => [t.donorId, t.nextStep && t.nextStep.due, (t.moreSteps || []).length]));
  }

  // ONE-MOVE-1: one move and one ask per person on every screen (tests/lib/oneMoveChecks.js)
  await require("./lib/oneMoveChecks").oneMove({ ok, api, q, freshOrg });

  // HONEST-15: thank first, the second ask waits, legacy is earned (tests/lib/thankFirstChecks.js)
  await require("./lib/thankFirstChecks").thankFirst({ ok, api, q, freshOrg });

  // FIX-89 items 1 and 5: the Call List, and the five account for everybody (tests/lib/fix89Checks.js)
  await require("./lib/fix89Checks").callList({ ok, api, q, freshOrg });

  // FIX-91 item 1: Home's five, the Call List and Atlas are one pick (tests/lib/fix91Checks.js)
  await require("./lib/fix91Checks").onePick({ ok, api, q, freshOrg });
  // FIX-313: the video page's name, and "thanked" beside a gift that is gone (tests/lib/fix313Checks.js)
  await require("./lib/fix313Checks").smallSentences({ ok, api, q, freshOrg });

  if (WAITING.length) {
    ok(`§M ${WAITING.length} checks wait on the memo-kept gift file (NEEDS-JONATHAN): ${WAITING.join("; ")}`, false, "fixture");
  }
  summary();
  await closeDb();
}
main().catch(async e => { console.error(e); try { await closeDb(); } catch {} process.exit(1); });
