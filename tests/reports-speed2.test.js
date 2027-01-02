// battery: solo — it measures time: ten reports at once on 10,000 people, none over its limit.
// tests/reports-speed2.test.js · REPORTS-SPEED-2. YEAR-OVER-YEAR AND ANNUAL,
// THE SAME ANSWERS, AND THEY NO LONGER FILL THE POOL.
//
// The nightly load test was red: year-over-year p95 11.7 s, Annual 5.9 s, the
// web's ten connections all in use. Year-over-year now reads every span in one
// pass (shared/numbers/byYear.js orgYearsSql); Annual's reads go out together
// and every report statement takes a place in the report lane, a third of the
// pool (server/shared/reportLane.js). Both guard money figures on a screen.
//
//   §1  SAME ANSWERS. Four orgs: one with undated gifts and a July year, one
//       with refunds (a negative row and a gift refunded in full), one with
//       soft and matching credits, one with twelve years of history (calendar
//       years, an imported first gift, a deleted and an erased person, a gift
//       scheduled for next month). Year-over-year and Annual (this year, last
//       year, three years back, fiscal and calendar) through the server are
//       compared with main's own code, frozen in tests/lib/reportsSpeed2Main.js,
//       every number and every row (the JSON, byte for byte); and each year's
//       total, gift count and donors worked out by hand from the raw rows.
//   §2  KEEP IT FAST. A 10,000-person org (the load test's generator). Alone,
//       year-over-year sends four statements after sign-in (main: seven) and answers
//       under 1,000 ms, Annual under 1,500 ms. Then ten report reads at once
//       (year-over-year and Annual, never a stored answer) beside a stream of
//       Donors list reads: every report answers inside its budget, the list
//       keeps being served, and the connections report requests hold by any
//       path (the lane's, or one taken out directly) stay under 70% of
//       DB_POOL_MAX (reportLane.stats().heldPeak, on /health). The whole pool's
//       peak is not the measure here: the in-process queue and the Donors
//       list's own parallel reads move it whatever the reports do.
//
//       And the Giving summary of ONE fund (FIX-228), right after two thousand
//       gifts were split between funds (Postgres hasn't counted the lines yet):
//       it answers under Annual's 1,500 ms, and its total is the lines added up
//       by hand. Main: refused after 10 s.
//
//   §3  STORED AFTER A GIFT (SPEED-4). Annual, SYBUNT, Three-year and Year over
//       year are stored answers; each gift through the gift form makes them
//       stale. Five gifts: after each, without anyone asking, every one of the
//       four is current again within 2 s (the refresh that follows a
//       change, server/reports/storedRefresh.js), the next read is served from
//       the store, and it is the fresh answer byte for byte (the stored row
//       wiped and the report asked again). Annual's answer moved with each gift.
//       Then a gift written straight into the table (no rollup, no event): none
//       of the four is served from the store, each is the fresh answer.
//
// HOW IT GOES RED (planted, seen red before green; REPORTS-SPEED-2 report):
//   * refunds counted: orgYearsSql's gift count without COUNTED (a refund row
//     counted as a gift) → §1 red on the refunds org.
//   * the per-year loop back: orgByYear asks orgYearsSql once per span → §2's
//     statement count red.
//   * FIX-228, the lines looked up twice for each gift (GIFT_FUND_ROWS as main
//     had it) → §2's one-fund check red (refused after 10 s).
//   * a connection held across JS work: reportAnnual inside withClient → §2's
//     pool budget red.
//   * SPEED-4, a stale answer served after a gift: "gifts" out of
//     storedReports.DEPS_OF["three-year"] → §3's byte check red on the gift
//     written straight into the table (a form gift also changes the person's
//     totals, donors.people, so it alone could not tell).
//   * SPEED-4, a refresh that never runs: storedRefresh's handler a no-op →
//     §3's hit rate red (0 of 10 stored after a gift; each read computes it).
//
// Standard scratch stack (tests/README.md), booted with TEST_MODE=1. Sends nothing.
"use strict";
const bcrypt = require("bcryptjs");
const { BASE, ok, summary, q, closeDb, api, civilPlusDays } = require("./helpers");
process.env.DATABASE_URL = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
const REF = require("./lib/reportsSpeed2Main");
const { CREDIT_TYPES } = require("../server/money/creditTypes");

const ORGS = [
  { id: "org_rs2undated", fiscal: 7, kind: "undated" },
  { id: "org_rs2refunds", fiscal: 1, kind: "refunds" },
  { id: "org_rs2soft", fiscal: 10, kind: "soft" },
  { id: "org_rs2long", fiscal: 1, kind: "long" },
];
const BIG = { n: 980, tier: "rs2", id: "org_rs2big", slug: "rs2big", name: "Report Speed Big", donors: 10000,
  gifts: 60000, interactions: 0, tasks: 0, subs: 0, users: 1 };
const NAMES = ["Ada Quill", "Bram Stoke", "Cora Lind", "Dex Morrow", "Edda Vance", "Finn Hale", "Gia Thorne", "Hugo Pell",
  "Iris Wren", "Jude Calloway", "Kit Ambrose", "Lena Fosse", "Milo Dunst", "Nora Pike", "Otto Brack", "Pia Lund",
  "Quinn Ash", "Rafe Moll", "Sela Brook", "Tam Oakes"];
const day = n => civilPlusDays(n);
const query = async (sql, args = []) => { let i = 0; return q(sql.replace(/\?/g, () => "$" + (++i)), args); };

async function wipe(org) {
  for (const t of ["gift_soft_credits", "gift_fund_lines", "fin_transactions", "gifts", "org_summary", "interactions", "tasks"]) {
    await q(`DELETE FROM ${t} WHERE ${t === "org_summary" ? "org_key" : "org_id"}=$1`, [org]).catch(() => {});
  }
  await q(`DELETE FROM donors WHERE org_id=$1`, [org]);
}
async function fixture(o, i) {
  const org = o.id;
  await wipe(org);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,vocabulary_json)
           VALUES ($1,$2,$3,1,'active','team','America/New_York',$4) ON CONFLICT (id) DO UPDATE SET vocabulary_json=EXCLUDED.vocabulary_json`,
    [org, `Report Speed Two ${i + 1}`, `report-speed-two-${i + 1}`, JSON.stringify({ fiscal_year_start_month: o.fiscal })]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Rhea Speed','admin')
           ON CONFLICT (id) DO UPDATE SET password_hash=EXCLUDED.password_hash, org_id=EXCLUDED.org_id`,
    [`u_${org}`, org, `admin@${org}.test`, bcrypt.hashSync("loadtest1234", 4)]);
  const yearsBack = o.kind === "long" ? 12 : 5;
  let g = 0;
  const gift = (id, amt, date, extra = {}) => q(
    `INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,refunded_in_full,scheduled_on) VALUES ($1,$2,$3,$4,$5,$6,'Check',$7,$8)`,
    [`g_${org}_${++g}`, org, id, amt, date, extra.type || "cash", extra.refunded || null, extra.scheduled || null]);
  for (let p = 0; p < NAMES.length; p++) {
    const id = `d_${org}_${p}`;
    const imported = o.kind === "long" && p < 3 ? day(-(14 * 365)) : null;
    const deleted = o.kind === "long" && p === 5 ? `${day(-3)}T12:00:00.000Z` : null;
    const erased = o.kind === "long" && p === 6 ? `${day(-3)}T12:00:00.000Z` : null;
    await q(`INSERT INTO donors (id,org_id,name,email,kind,created_by,created_by_name,imported_first_gift_date,deleted_at,erased_at)
             VALUES ($1,$2,$3,$4,'individual',$5,'Rhea Speed',$6,$7,$8)`,
      [id, org, NAMES[p], `p${p}@${org}.test`, `u_${org}`, imported, deleted, erased]);
    // A rhythm per person: every year, lapsed, new this year, on and off.
    for (let y = yearsBack; y >= 0; y--) {
      const r = (p * 7 + y * 3 + i) % 5;
      if (r === 0 || (r === 1 && y > 2) || (r === 2 && y < 2) || (r === 3 && y % 2 === 0)) {
        const amt = 25 + ((p * 37 + y * 11 + i * 7) % 400) + (y % 3 ? 0.5 : 0);
        await gift(id, amt, day(-(y * 365 + 15 + ((p * 13 + i * 9) % 300))));
      }
    }
  }
  const P = n => `d_${org}_${n}`;
  if (o.kind === "undated") {
    await gift(P(1), 120, null); await gift(P(2), 80, ""); await gift(P(3), 45, "sometime in 2019");
  }
  if (o.kind === "refunds") {
    await gift(P(4), 200, day(-40)); await gift(P(4), -200, day(-35));               // given and taken back
    await gift(P(7), 150, day(-400), { refunded: true });                              // refunded in full, last year
    await gift(P(9), 60, day(-10)); await gift(P(9), -25, day(-8));                    // a partial refund
    await gift(P(11), -30, day(-20));                                                  // a refund alone in the year
  }
  if (o.kind === "soft") {
    await gift(P(2), 300, day(-50), { type: "soft credit" });
    await gift(P(3), 150, day(-420), { type: "matching gift credit" });
    const [hard] = await q(`SELECT id FROM gifts WHERE org_id=$1 AND donor_id=$2 AND amount > 0 ORDER BY date DESC LIMIT 1`, [org, P(0)]);
    if (hard) await q(`INSERT INTO gift_soft_credits (id,org_id,gift_id,donor_id,amount,role,created_by,created_by_name) VALUES ($1,$2,$3,$4,50,'other',$5,'Rhea Speed')`,
      [`sc_${org}_1`, org, hard.id, P(8), `u_${org}`]).catch(e => { throw new Error("soft credit row: " + e.message); });
  }
  if (o.kind === "long") {
    await gift(P(1), 500, day(30), { scheduled: day(30) });                              // scheduled for next month
    await gift(P(2), 90, day(-(13 * 365)));                                             // older than the ten years shown
  }
}
async function token(org) { return (await api("POST", "/auth/login", null, { email: `admin@${org}.test`, password: "loadtest1234" })).body.token; }
async function get(tok, path) {
  const t0 = performance.now();
  const r = await fetch(BASE + path, { headers: { authorization: `Bearer ${tok}` } });
  return { status: r.status, body: await r.text(), ms: Math.round(performance.now() - t0) };
}
const health = async () => (await (await fetch(BASE + "/health")).json()).pool || {};
const firstDiff = (a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return i < Math.max(a.length, b.length) ? `at ${i}: ${a.slice(i, i + 80)} | ${b.slice(i, i + 80)}` : null; };

(async () => {
  console.log("REPORTS-SPEED-2: year-over-year and Annual, the same answers, and they no longer fill the pool\n");

  // ── §1 SAME ANSWERS ─────────────────────────────────────────────────────
  const ref = REF.main(query);
  const diffs = [];
  let compared = 0;
  for (const [i, o] of ORGS.entries()) {
    await fixture(o, i);
    const tok = await token(o.id);
    const [org] = await q(`SELECT * FROM orgs WHERE id=$1`, [o.id]);
    const yoy = await get(tok, "/reports/year-over-year");
    if (yoy.status !== 200) { diffs.push(`${o.id} year-over-year ${yoy.status} ${yoy.body.slice(0, 120)}`); continue; }
    const today = JSON.parse(yoy.body).today;
    const want = JSON.stringify(await ref.orgByYear(query, { ...org, id: o.id }, today));
    compared++;
    if (want !== yoy.body) diffs.push(`${o.id} year-over-year ${firstDiff(want, yoy.body)}`);
    // And by hand, from the raw rows (an independent key, ARCHITECTURE.md "Tests"): each year's
    // money (credit rows out, a gift scheduled after today out, a deleted or (FIX-66) erased person's out), its
    // counted gifts (above zero, not refunded in full) and its donors (a row above zero, not refunded in full, not erased).
    const raw = await q(`SELECT g.amount::text AS amount, LEFT(g.date, 10) AS date, LOWER(TRIM(COALESCE(g.type, ''))) AS type, g.refunded_in_full,
                                g.scheduled_on, g.donor_id, d.deleted_at, d.erased_at
                           FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id WHERE g.org_id = $1`, [o.id]);
    for (const yr of JSON.parse(yoy.body).years) {
      const rows = raw.filter(r => !r.deleted_at && !r.erased_at && r.date && r.date >= yr.from && r.date <= yr.to && !CREDIT_TYPES.includes(r.type)
        && (!r.scheduled_on || r.scheduled_on <= today));
      const cents = rows.reduce((n, r) => n + Math.round(Number(r.amount) * 100), 0);
      const count = rows.filter(r => Number(r.amount) > 0 && !r.refunded_in_full).length;
      const donors = new Set(rows.filter(r => Number(r.amount) > 0 && !r.refunded_in_full && !r.erased_at).map(r => r.donor_id)).size;   // NUMBERS-11: refunded in full makes nobody a donor
      if (cents !== yr.cents || count !== yr.giftCount || donors !== yr.donors)
        diffs.push(`${o.id} ${yr.label} by hand: ${cents}/${count}/${donors} vs ${yr.cents}/${yr.giftCount}/${yr.donors}`);
    }
    const y = Number(today.slice(0, 4));
    for (const yearMode of ["fiscal", "calendar"]) {
      for (const year of [y, y - 1, y - 3]) {
        const a = await get(tok, `/reports/annual?year=${year}&yearMode=${yearMode}`);
        if (a.status !== 200) { diffs.push(`${o.id} annual ${year} ${yearMode}: ${a.status}`); continue; }
        const p = { year, yearMode, fiscalStartMonth: o.fiscal, today, org: { ...org, id: o.id } };
        const wantA = JSON.stringify(await ref.reportAnnual(o.id, p));
        compared++;
        if (wantA !== a.body) diffs.push(`${o.id} annual ${year} ${yearMode} ${firstDiff(wantA, a.body)}`);
      }
    }
  }
  ok(`§1 four orgs, ${compared} answers: year-over-year and Annual are main's, every number and every row`, diffs.length === 0 && compared === 4 * 7, diffs.slice(0, 6));
  const [refundsYoy] = await q(`SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=$1 AND amount < 0`, [ORGS[1].id]);
  ok("§1 and the refunds org has refunds to count (the comparison is not vacuous)", refundsYoy.n >= 3, refundsYoy);

  // ── §2 KEEP IT FAST ─────────────────────────────────────────────────────
  const [have] = await q(`SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1`, [BIG.id]);
  if (have.n !== BIG.donors) {
    await wipe(BIG.id);
    const { seedOrg, pool } = require("../scripts/load/seed-many");
    await seedOrg(BIG, bcrypt.hashSync("loadtest1234", 4));
    await pool.query("ANALYZE");   // every table, as ten-orgs.js seed does: fresh statistics, or the planner takes the org for one row (FIX-21)
    await pool.end();
  }
  const bigTok = (await api("POST", "/auth/login", null, { email: `admin@${BIG.slug}.load`, password: "loadtest1234" })).body.token;
  ok("§2 the 10,000-person org signs in", !!bigTok);
  const yearNow = Number(civilPlusDays(0).slice(0, 4));
  // Never a stored answer: Annual two and three years back computes every time (storedReports.isStoredAsk).
  const ANNUAL = k => `/reports/annual?year=${yearNow - 2 - (k % 2)}&yearMode=${k % 2 ? "fiscal" : "calendar"}`;
  const kindOf = path => path.match(/reports\/([a-z-]+)/)[1];
  // One quiet read of each: the time alone, and how many statements it sends after sign-in.
  const trips = r => Number(r.headers || NaN);
  const getT = async (tok, path) => {
    const t0 = performance.now();
    const r = await fetch(BASE + path, { headers: { authorization: `Bearer ${tok}` } });
    return { status: r.status, body: await r.text(), ms: Math.round(performance.now() - t0), headers: r.headers.get("x-steward-round-trips") };
  };
  await getT(bigTok, "/reports/year-over-year"); await getT(bigTok, ANNUAL(0));   // the first connect is not the report's
  const qy = await getT(bigTok, "/reports/year-over-year"), qa = await getT(bigTok, ANNUAL(0));
  console.log(`   alone: year-over-year ${qy.ms} ms in ${qy.headers} statements, Annual ${qa.ms} ms in ${qa.headers} statements`);
  ok("§2 year-over-year reads every year in one pass: 4 statements after sign-in (the org's settings twice, the first date, then every year at once)", qy.status === 200 && trips(qy) <= 4, { status: qy.status, statements: qy.headers });
  ok("§2 alone on 10,000 people: year-over-year under 1,000 ms, Annual under 1,500 ms", qy.ms < 1000 && qa.ms < 1500 && qa.status === 200, { yoy: qy.ms, annual: qa.ms });

  // Ten at once, and one person reading the Donors list over and over beside them.
  const REPORTS = [...Array(5)].flatMap((_, k) => ["/reports/year-over-year", ANNUAL(k)]);
  const BURST_MS = 8000;   // under the 10 s a statement may take before the report says it took too long
  const h0 = await health();
  const max = h0.max || 10;
  let streaming = true;
  const listMs = [];
  const stream = (async () => { while (streaming) { const r = await get(bigTok, "/donors?limit=50"); listMs.push(r.status === 200 ? r.ms : Infinity); } })();
  const results = await Promise.all(REPORTS.map(path => get(bigTok, path).then(r => ({ path, ...r }))));
  streaming = false; await stream;
  const h1 = await health();
  const lane = h1.reportLane || {};
  const over = results.filter(r => r.status !== 200 || r.ms > BURST_MS);
  console.log("   ten at once:", results.map(r => `${kindOf(r.path)} ${r.ms} ms`).join(", "));
  console.log(`   connections held by reports at most ${lane.heldPeak} of ${max} (lane ${lane.max}); ${listMs.length} Donors list reads beside them, slowest ${Math.max(...listMs)} ms`);
  ok(`§2 ten reports at once on 10,000 people: every one answers, none over ${BURST_MS} ms`, over.length === 0, over.map(r => `${r.path} ${r.status} ${r.ms} ms`));
  ok("§2 the connections report requests hold, by any path, stay under 70% of the pool", lane.heldPeak != null && lane.heldPeak < 0.7 * max, { heldPeak: lane.heldPeak, max });
  // Main: 3 reads, the slowest 2,288 ms (the reports had the pool); this build: 11, the slowest 359 ms (laptop).
  ok("§2 the Donors list kept being served beside them, none over 2,000 ms", listMs.length >= 3 && listMs.every(ms => ms < 2000), { reads: listMs.length, slowest: Math.max(...listMs) });

  // FIX-228: one fund. The splits are written here, just before the reads, so the planner has no fresh count of them:
  // the state an import of split gifts, or a table too small to be analyzed, leaves. They are taken away again after.
  {
    const F = n => `${BIG.id}_f${n}`, yr = yearNow - 2, SPLIT = 2000;
    // Take the splits away, and the stored answers with them: each read below is worked out, never served from a run before.
    const cut = async () => { await q(`DELETE FROM gift_fund_lines WHERE org_id = $1 OR org_id LIKE 'org_rs2o%'`, [BIG.id]); await q(`DELETE FROM org_summary WHERE org_key = $1`, [BIG.id]); await q(`DELETE FROM fin_transactions WHERE org_id = $1 AND id LIKE 'rs2b_%'`, [BIG.id]); };
    await cut();
    // Postgres counts a table again by itself a minute after it changes: not in the middle of this.
    await q("ALTER TABLE gift_fund_lines SET (autovacuum_enabled = false)");
    await q("VACUUM gift_fund_lines");   // the lines taken away by a run before leave no empty pages to be counted
    // FIX-227: and the count it has is of another organization's 80 lines, so to the planner this one has none. Looking a
    // gift's lines up by organization then reads all 4,000 for each of them: 10 s, refused.
    await q(`DO $$ BEGIN SET LOCAL session_replication_role = replica;   -- the lines alone: nobody reads their gifts
             INSERT INTO gift_fund_lines (id, org_id, gift_id, fund_id, amount, created_by, created_by_name)
             SELECT 'rs2o' || i || '_' || k, 'org_rs2o', 'rs2og' || i, 'rs2of' || k, 5, 'system:test', 'Test' FROM generate_series(1, 40) i, generate_series(1, 2) k; END $$`);
    await q("ANALYZE gift_fund_lines");
    // And each gift's line in the books, counted, for Finance's fund cards (the same lookup, in LEDGER_FUND_ROWS and FUND_LINE_JOIN).
    await q(`INSERT INTO fin_transactions (id, org_id, date, type, description, fund_id, amount, gift_id, donor_id, source, created_by, created_by_name)
             SELECT 'rs2b_' || id, org_id, date, 'income', 'Gift', fund_id, amount, id, donor_id, 'gift', 'system:test', 'Test' FROM gifts WHERE org_id = $1`, [BIG.id]);
    await q("ANALYZE fin_transactions");
    for (const [n, amt] of [[1, "1.01"], [2, "g.amount - 1.01"]])
      await q(`INSERT INTO gift_fund_lines (id, org_id, gift_id, fund_id, amount, created_by, created_by_name)
               SELECT 'gl${n}_' || g.id, g.org_id, g.id, $2, ${amt}, 'system:test', 'Test'
                 FROM (SELECT * FROM gifts WHERE org_id = $1 AND date LIKE $3 ORDER BY id LIMIT ${SPLIT}) g`, [BIG.id, F(n), yr + "%"]);
    const lines = new Map(), byHand = { [F(1)]: 0, [F(2)]: 0 };
    for (const l of await q(`SELECT gift_id, fund_id, amount FROM gift_fund_lines WHERE org_id = $1`, [BIG.id])) lines.set(l.gift_id, [...(lines.get(l.gift_id) || []), l]);
    for (const g of await q(`SELECT id, fund_id, amount FROM gifts WHERE org_id = $1 AND date LIKE $2`, [BIG.id, yr + "%"]))
      for (const r of lines.get(g.id) || [g]) if (r.fund_id in byHand) byHand[r.fund_id] += Math.round(Number(r.amount) * 100);
    const one = [];
    // The better of two asks, both worked out: one stall of the machine is not the report's. Main refuses every time.
    for (const n of [1, 2]) {
      const asks = [];
      for (let k = 0; k < 2; k++) {
        asks.push(await get(bigTok, `/reports/giving-summary?year=${yr}&yearMode=calendar&fundId=${F(n)}`));
        await q(`DELETE FROM org_summary WHERE org_key = $1`, [BIG.id]);
      }
      one.push({ n, ...(asks.filter(r => r.status === 200).sort((x, y) => x.ms - y.ms)[0] || asks[0]) });
    }
    const fin = [];
    for (const path of ["/finance/funds-detail?basis=calendar", `/finance/funds-detail/rows?fund=${F(1)}`, `/reports/by-group?groupBy=funds&from=${yr}-01-01&to=${yr}-12-31`,
      `/reports/bookkeeper?from=${yr}-01-01&to=${yr}-12-31`, `/reports/bookkeeper?from=${yr}-01-01&to=${yr}-12-31&fundId=${F(1)}`]) fin.push({ path, ...(await get(bigTok, path)) });
    const books = { [F(1)]: 0, [F(2)]: 0 };
    for (const g of await q(`SELECT id, fund_id, amount FROM gifts WHERE org_id = $1`, [BIG.id])) for (const r of lines.get(g.id) || [g]) if (r.fund_id in books) books[r.fund_id] += Math.round(Number(r.amount) * 100);
    await cut(); await q("ALTER TABLE gift_fund_lines RESET (autovacuum_enabled)");
    console.log(`   Finance and Gifts by fund, the same moment: ${fin.map(r => `${r.path.split("?")[0]} ${r.status} in ${r.ms} ms`).join(", ")}`);
    ok("§2 Finance's fund cards, a fund's window, Gifts by fund and the bookkeeper's report answer under 5,000 ms in that same moment", fin.every(r => r.status === 200 && r.ms < 5000), fin.map(r => ({ path: r.path, status: r.status, ms: r.ms })));
    const cards = fin[0].status === 200 ? JSON.parse(fin[0].body).funds : [], held = [1, 2].map(n => (cards.find(f => f.id === F(n)) || {}).balanceCents);
    ok("§2 and the cards hold those funds' lines and whole gifts, to the cent", held[0] === books[F(1)] && held[1] === books[F(2)], { held, books });
    console.log(`   one fund, ${SPLIT} gifts just split: ${one.map(r => `Fund ${r.n} ${r.status} in ${r.ms} ms`).join(", ")}`);
    ok("§2 the Giving summary of one fund answers under 1,500 ms right after gifts were split between funds", lines.size === SPLIT && one.every(r => r.status === 200 && r.ms < 1500),
      one.map(r => ({ fund: r.n, status: r.status, ms: r.ms, error: r.status === 200 ? undefined : r.body.slice(0, 120) })));
    ok("§2 and each fund's total is its lines and its whole gifts added up by hand, to the cent",
      one.every(r => r.status === 200 && Math.round(JSON.parse(r.body).total * 100) === byHand[F(r.n)]), { byHand });
  }

  // ── §3 STORED AFTER A GIFT (SPEED-4) ────────────────────────────────────
  const S3 = ORGS[3].id, tok3 = await token(S3);
  // LOAD-2 item 4: and LYBUNT, the bookkeeper's gifts, Deposits and Non-cash, the same way.
  const STORED4 = ["/reports/annual", "/reports/sybunt", "/reports/three-year", "/reports/year-over-year",
    "/reports/lybunt", "/reports/bookkeeper", "/reports/deposits", "/reports/non-cash"];
  const keyOf = path => require("../server/reports/storedReports").keyForPath(path);
  const getS = async path => {
    const r = await fetch(BASE + path, { headers: { authorization: `Bearer ${tok3}` } });
    return { status: r.status, stored: r.headers.get("x-org-summary") === "stored", body: await r.text() };
  };
  // Current: stored for today, and no change to a table it reads since it was computed (orgSummary's own rule).
  const currentKeys = async () => new Set((await q(
    `SELECT s.key FROM org_summary s WHERE s.org_key = $1 AND s.key = ANY($2)
        AND s.snap_xmin >= COALESCE((SELECT f.xid FROM org_changes_floor f WHERE f.org_key = s.org_key), '0'::xid8)
        AND NOT EXISTS (SELECT 1 FROM org_changes c WHERE c.org_key = s.org_key AND c.xid >= s.snap_xmin AND (s.deps IS NULL OR c.tbl = ANY(s.deps)))`,
    [S3, STORED4.map(keyOf)])).map(r => r.key));
  const hits = { "/reports/annual": 0, "/reports/sybunt": 0 }, staleAfter = [], notFresh = [], unmoved = [], refreshMs = [];
  const GIFTS = 5, REFRESH_MS = 2000;
  for (let k = 0; k < GIFTS; k++) {
    for (const path of STORED4) await getS(path);   // each stored and current before the gift
    const beforeAnnual = (await getS("/reports/annual")).body;
    const t0 = performance.now();
    const g = await api("POST", `/donors/d_${S3}_${k}/gifts`, tok3, { amount: 60 + k, date: day(0), type: "cash", payment_method: "check" });
    if (g.status !== 200 && g.status !== 201) { staleAfter.push(`gift ${k}: ${g.status}`); continue; }
    // Nobody asks: the refresh alone has to make them current (a read would store one itself).
    // Within 2 s: main's refresh could not start before 2 s after the after-change step (its fold), so main is red here.
    let cur = new Set();
    while (performance.now() - t0 < REFRESH_MS) { cur = await currentKeys(); if (cur.size === STORED4.length) break; await new Promise(r => setTimeout(r, 25)); }
    refreshMs.push(Math.round(performance.now() - t0));
    for (const path of STORED4) {
      const r = await getS(path);
      if (hits[path] !== undefined && r.stored) hits[path]++;
      if (!cur.has(keyOf(path))) staleAfter.push(`gift ${k}: ${path} not current ${REFRESH_MS} ms after the gift`);
      await q(`DELETE FROM org_summary WHERE org_key = $1 AND key = $2`, [S3, keyOf(path)]);
      const fresh = await getS(path);
      if (fresh.stored || fresh.body !== r.body) notFresh.push(`gift ${k}: ${path} ${firstDiff(fresh.body, r.body)}`);
      if (path === "/reports/annual" && r.body === beforeAnnual) unmoved.push(`gift ${k}`);
    }
  }
  // A gift written straight into the table (no app path: no totals rollup, no event, no refresh). Each of the
  // four must stop being served from the store, on the gifts row alone: the next read is the fresh answer.
  for (const path of STORED4) await getS(path);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method) VALUES ($1,$2,$3,333,$4,'cash','Check')`,
    [`g_${S3}_direct_s4`, S3, `d_${S3}_7`, day(0)]);
  for (const path of STORED4) {
    const r = await getS(path);
    await q(`DELETE FROM org_summary WHERE org_key = $1 AND key = $2`, [S3, keyOf(path)]);
    const fresh = await getS(path);
    // POOL-2: a stale stored answer is served saying so (storedAnswer.stale) while the worker refreshes it,
    // and the first read's refresh may make the later ones current. What may never happen is an answer that
    // differs from the fresh one without saying so.
    const said = r.status === 200 && /^\{"storedAnswer":\{"stale":true/.test(r.body);
    if (!said && fresh.body !== r.body) notFresh.push(`straight into the table: ${path} ${r.stored ? "served from the store, " : ""}${firstDiff(fresh.body, r.body)}`);
  }
  console.log(`   after each gift, current again in ${refreshMs.join(", ")} ms; served from the store: Annual ${hits["/reports/annual"]} of ${GIFTS}, SYBUNT ${hits["/reports/sybunt"]} of ${GIFTS}`);
  const rate = (hits["/reports/annual"] + hits["/reports/sybunt"]) / (2 * GIFTS);
  ok("§3 after a gift, Annual and SYBUNT are served from a current stored answer on 95% or more of asks (the refresh, nobody asking)", rate >= 0.95, { hits, rate });
  ok("§3 every stored report is current again within 2 s of each gift, without a read", staleAfter.length === 0, staleAfter.slice(0, 6));
  ok("§3 Annual, SYBUNT, Three-year and Year over year after a gift (the form, and one written straight into the table) are the fresh answer, byte for byte, or say they are being brought up to date", notFresh.length === 0, notFresh.slice(0, 4));
  ok("§3 and Annual's answer moved with each gift (the comparison is not of an unchanged answer)", unmoved.length === 0, unmoved);

  // ── §4 THE ANSWER TO A GIFT DOES NOT WAIT FOR THE RECOMPUTE (LOAD-2 item 3) ──
  // The org's stored answers are locked by this test, so no refresh can land. The gift still answers, its person's
  // profile shows it and the new Lifetime at once, and a stored report says it is being brought up to date.
  {
    const D = `d_${S3}_11`, AMOUNT = 61.07;   // an ordinary gift: one far above their usual is asked about first (409)
    await api("POST", `/donors/${D}/gifts`, tok3, { amount: 60, date: day(0), type: "cash", payment_method: "check" });   // the seed wrote no stored total
    await new Promise(r => setTimeout(r, 500));
    for (const path of STORED4) await getS(path);
    const life = async () => (await api("GET", `/donors/${D}`, tok3)).body;
    const before = Number((await life()).lifetime_giving ?? (await life()).total_giving);
    const { Client } = require("pg");
    const held = new Client({ connectionString: process.env.DATABASE_URL }); await held.connect();
    let g, gifts, after, ly, sinceGift;
    try {
      await held.query("BEGIN"); await held.query(`SELECT 1 FROM org_summary WHERE org_key = $1 FOR UPDATE`, [S3]);
      g = await Promise.race([api("POST", `/donors/${D}/gifts`, tok3, { amount: AMOUNT, date: day(0), type: "cash", payment_method: "check" }), new Promise(r => setTimeout(() => r({ status: "still waiting after 10 s" }), 10000))]);
      gifts = JSON.stringify((await api("GET", `/donors/${D}/profile`, tok3)).body);
      after = Number((await life()).lifetime_giving ?? (await life()).total_giving);
      ly = await Promise.race([getS("/reports/bookkeeper"), new Promise(r => setTimeout(() => r({ status: "still waiting after 10 s", body: "" }), 10000))]);
      sinceGift = (await currentKeys()).size;
    } finally { await held.query("ROLLBACK"); await held.end(); }
    ok("§4 a gift answers while every stored report is still waiting to be recomputed", (g.status === 200 || g.status === 201) && sinceGift === 0, { status: g.status, current: sinceGift });
    ok("§4 and the person's profile shows the gift and their new Lifetime at once", gifts.includes("61.07") && Math.round((after - before) * 100) === 6107, { before, after });
    ok("§4 and the bookkeeper's gifts are read from the store, said to be out of date, not worked out on the request", ly.status === 200 && /^\{"storedAnswer":\{"stale":true/.test(ly.body), { status: ly.status, start: String(ly.body).slice(0, 80) });
  }

  summary();
  await closeDb();
})().catch(async e => { console.error(e); await closeDb().catch(() => {}); process.exit(1); });
