// tests/gift-summary.test.js · SPEED-6. EACH PERSON'S GIVING IS ADDED UP ONCE, WHEN THE GIFT IS WRITTEN, AND IT IS
// ALWAYS WHAT THE GIFTS TABLE SAYS.
//
// donor_gift_summary (server/money/giftSummary.js) is a cache of the gifts table, written only by the gifts triggers
// (server/db/ddl/builds/2026-12-20-speed6.js). For every door that writes a gift, this suite writes or changes one and
// asserts that the person's summary equals a fresh recount of their gifts (giftSummary.DRIFT_SQL: the triggers' own
// recompute beside what is stored). Then:
//   §plant   a refund whose writes skip the summary (the summary triggers off for that one request): this suite's
//            recount and the truth check (tests/lib/surfacesAgree.js giftSummary) both go red, and the nightly check
//            fixes the row and logs the person, the column and both values.
//   §both    (FIX-147) a person's only gift deleted at the moment another is added still leaves them one row, a recount.
//   §day     a row whose day has passed (a scheduled gift came due) is never read: the list's Lifetime and the counts
//            ask the gifts until the row is rolled forward.
//   §room    the kept Room to give ranks (roomCache.js) equal a fresh whole-org count after each kind of change, and a
//            skipped stamp (planted) leaves one stale, which the compare catches.
//   §store   (SPEED-7) a process with nothing kept reads the worker's stored ranks (room_rank_store) and works out only
//            the people changed since, never the whole org; a row for another day is not read; a planted wrong rank in
//            the stored row goes red here and in the truth check (surfacesAgree roomStore).
//   §ready   an org still pending its backfill is not read from the summary, and the backfill makes it ready.
//   §limits  (FIX-234, tests/lib/fix234Checks.js) the time limits the count, the check and an import's tidying up set for
//            themselves are gone from every connection afterwards, and a scan finds any other left on.
// Fixture org only, fake people, nothing sends. Run: node tests/gift-summary.test.js (server on $BASE).
"use strict";
const bcrypt = require("bcryptjs");
const H = require("./helpers");
const { ok, summary, api, q, login, mailTypesOn } = H;
const GS = require("../server/money/giftSummary");
const { dayOffset } = require("./clock");

const ORG = "org_speed6_gs", PASSWORD = "loadtest1234";
const day = (n = 0) => dayOffset(n);   // the run's own clock (tests/clock.js)

async function freshOrg() {
  const all = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  for (let pass = 0; pass < 4; pass++) {
    for (const t of all) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [ORG]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).then(() => true).catch(() => false)) break;
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ($1,'Speed Six Summary','speed6-gs',1,'active','team')`, [ORG]);
  await mailTypesOn(ORG, "everyone", ["campaign"]);
  const email = `${ORG}@test.local`;
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Allie Test','admin')`, ["u_" + ORG, ORG, email, bcrypt.hashSync(PASSWORD, 4)]);
  return login(email, PASSWORD);
}
const person = async (id, name) => q(`INSERT INTO donors (id,org_id,name,email,created_by,created_by_name) VALUES ($1,$2,$3,$4,'system:test','Test')`, [id, ORG, name, `${id}@example.test`]);
// The person's summary against a recount of their gifts: [] when they agree and the stored row holds today.
async function driftOf(ids) {
  const rows = await q(GS.DRIFT_SQL, [ORG]);
  const mine = ids ? rows.filter(r => ids.includes(r.donor_id)) : rows;
  const { fix } = GS.diffsOf(mine);
  const notHolding = mine.filter(r => r.stored && (!r.money_holds || !r.kept_holds)).map(r => r.donor_id);
  return { fix, notHolding, rows: mine };
}
async function agrees(label, ids) {
  const d = await driftOf(ids);
  const stored = d.rows.filter(r => r.stored).map(r => r.donor_id).sort();
  // a row exactly for each person who has a gift row (a person with none holds no row, as before their first gift)
  const giving = (await q(`SELECT DISTINCT donor_id FROM gifts WHERE org_id=$1 AND donor_id = ANY($2) ORDER BY donor_id`, [ORG, ids])).map(r => r.donor_id);
  ok(`${label}: the summary is a recount of the gifts, to the cent`, d.fix.length === 0 && d.notHolding.length === 0 && JSON.stringify(stored) === JSON.stringify(giving),
    { fix: d.fix, notHolding: d.notHolding, stored, giving, rows: d.rows.map(r => [r.donor_id, r.s_money, r.f_money, r.s_gift_count, r.f_gift_count, r.s_kept_last, r.f_kept_last]) });
}
const giftOf = r => r.body && (r.body.id || (r.body.gift && r.body.gift.id));
const save = (tok, id, amount, date, extra = {}) => api("POST", `/donors/${id}/gifts`, tok, { amount, date, type: "cash", payment_method: "check", askIfOnFile: true, confirmOnFile: true, ...extra });

(async () => {
  const tok = await freshOrg();
  const P = n => `d_s6gs_${n}`;
  for (let i = 1; i <= 9; i++) await person(P(i), `Summary Person ${i}`);

  // ── recordGift (POST /donors/:id/gifts) ──
  const s1 = await save(tok, P(1), "1234.56", day(-10));
  const s1b = await save(tok, P(1), "0.07", day(-400));
  ok("recordGift saves two gifts", s1.status === 201 && s1b.status === 201, [s1.status, s1b.status, s1.body]);
  await agrees("recordGift", [P(1)]);
  // a scheduled gift (dated after today) is not money yet, and the row says the day it will be
  const s2 = await save(tok, P(2), "50", day(-3));
  const s2b = await save(tok, P(2), "75.25", day(6));
  ok("a scheduled gift saves", s2.status === 201 && s2b.status === 201, [s2.status, s2b.status]);
  await agrees("recordGift, scheduled", [P(2)]);
  const [r2] = await q(`SELECT money::text, money_next, kept_last FROM donor_gift_summary WHERE org_id=$1 AND donor_id=$2`, [ORG, P(2)]);
  ok("a scheduled gift is out of the money until its day, which the row names", r2 && Number(r2.money) === 50 && r2.money_next === day(6), r2);
  // a soft credit never becomes money (FIX-73)
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ('g_s6gs_soft',$1,$2,500,$3,'soft credit','system:test','Test')`, [ORG, P(2), day(-2)]);
  const [r2s] = await q(`SELECT money::text, gift_count FROM donor_gift_summary WHERE org_id=$1 AND donor_id=$2`, [ORG, P(2)]);
  ok("a soft credit is not money and not a counted gift", r2s && Number(r2s.money) === 50 && r2s.gift_count === 1, r2s);
  await agrees("a fixture's own INSERT (any writer, the webhook branch's included)", [P(2)]);

  // ── edit, refund, delete, undo (restore) ──
  const g1 = giftOf(s1);
  const e = await api("PUT", `/gifts/${g1}`, tok, { amount: "1300.01", date: day(-500), type: "cash", payment_method: "check" });
  ok("gift edit", e.status === 200, [e.status, e.body]);
  await agrees("gift edit", [P(1)]);
  const rf = await api("POST", `/gifts/${g1}/refund`, tok, { amount: "300.01", date: day(), reason: "Asked for it back" });
  ok("refund", rf.status === 201 || rf.status === 200, [rf.status, rf.body]);
  await agrees("refund", [P(1)]);
  const s3 = await save(tok, P(3), "555", day(-1));
  const g3 = giftOf(s3);
  const del = await api("DELETE", `/gifts/${g3}`, tok);
  ok("delete", del.status === 200, [del.status, del.body]);
  await agrees("delete", [P(3)]);
  const und = await api("POST", `/gifts/${g3}/restore`, tok, {});
  ok("undo of the delete", und.status === 200, [und.status, und.body]);
  await agrees("undo of the delete", [P(3)]);
  const [r3] = await q(`SELECT money::text FROM donor_gift_summary WHERE org_id=$1 AND donor_id=$2`, [ORG, P(3)]);
  ok("the undo puts the $555 back", r3 && Number(r3.money) === 555, r3);

  // ── merge, and its undo ──
  await save(tok, P(4), "40", day(-20)); await save(tok, P(5), "60.5", day(-700));
  const m = await api("POST", "/donors/merge", tok, { primaryId: P(4), secondaryId: P(5) });
  ok("merge", m.status === 200, [m.status, m.body]);
  await agrees("merge (the kept person)", [P(4)]);
  const [r4] = await q(`SELECT money::text FROM donor_gift_summary WHERE org_id=$1 AND donor_id=$2`, [ORG, P(4)]);
  ok("the kept person holds both gifts' money", r4 && Number(r4.money) === 100.5, r4);
  const mid = m.body && (m.body.mergeId || m.body.merge_id || (m.body.merge && m.body.merge.id));
  const mu = mid ? await api("POST", `/data-health/merges/${mid}/undo`, tok, {}) : { status: "no merge id", body: m.body };
  ok("merge undo", mu.status === 200, [mu.status, mu.body]);
  await agrees("merge undo", [P(4), P(5)]);

  // ── the two old-gift import routes, and an import's undo ──
  const ih = await api("POST", "/gifts/import-history", tok, { gifts: [{ donorId: P(6), amount: 410.1, date: day(-800), type: "cash" }, { donorId: P(6), amount: 9.99, date: day(-90), type: "cash" }] });
  ok("old gifts through /gifts/import-history", ih.status === 200, [ih.status, ih.body && ih.body.inserted]);
  await H.waitFor(async () => ((await q(`SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=$1 AND donor_id=$2`, [ORG, P(6)]))[0].n === 2 ? true : null), { timeout: 20000 }).catch(() => null);
  await agrees("/gifts/import-history", [P(6)]);
  const { sheetFromText } = await import("../shared/sheetRead.js");
  const csv = `Name,Email,Amount,Date\nSummary Person 7,${P(7)}@example.test,250,${day(-900)}\nSummary Person 7,${P(7)}@example.test,12.34,${day(-60)}\n`;
  const body = { fileName: "speed6-gifts.csv", sheets: [sheetFromText("Sheet1", csv)] };
  await api("POST", "/sheet-import/understand", tok, body);
  const imp = await api("POST", "/sheet-import/commit", tok, { ...body, background: true });
  const iid = imp.body && imp.body.importId;
  for (let i = 0; i < 400 && iid; i++) { const j = await api("GET", `/sheet-import/jobs/${encodeURIComponent(iid)}`, tok); if (j.status === 200 && j.body.status !== "running") break; await new Promise(z => setTimeout(z, 150)); }
  const who7 = (await q(`SELECT DISTINCT donor_id FROM gifts WHERE org_id=$1 AND import_id=$2`, [ORG, iid || "none"])).map(r => r.donor_id);
  ok("old gifts through the file import", imp.status === 202 && who7.length >= 1, [imp.status, imp.body, who7]);
  await agrees("the file import", who7);
  const before7 = await q(`SELECT donor_id, money::text FROM donor_gift_summary WHERE org_id=$1 AND donor_id = ANY($2)`, [ORG, who7]);
  const rv = iid ? await api("POST", `/imports/${iid}/reverse`, tok, {}) : { status: "no import" };
  for (let i = 0; i < 200 && iid; i++) { if (!(await q(`SELECT 1 FROM gifts WHERE org_id=$1 AND import_id=$2 LIMIT 1`, [ORG, iid])).length) break; await new Promise(z => setTimeout(z, 150)); }
  ok("the import's undo", rv.status === 200 || rv.status === 202, [rv.status, rv.body]);
  await agrees("the import's undo", who7);
  const after7 = await q(`SELECT donor_id, money::text FROM donor_gift_summary WHERE org_id=$1 AND donor_id = ANY($2)`, [ORG, who7]);
  ok("the import's undo takes its $262.34 back off, to the cent", before7.reduce((n, r) => n + Math.round(Number(r.money) * 100), 0) - after7.reduce((n, r) => n + Math.round(Number(r.money) * 100), 0) === 26234, [before7, after7]);

  // ── erasure: the gifts stay money, as the erased person's ──
  await save(tok, P(8), "80", day(-30));
  const er = await api("POST", `/donors/${P(8)}/erase`, tok, { confirm: "ERASE" });
  ok("erasure", er.status === 200, [er.status, er.body]);
  const after8 = (await q(`SELECT DISTINCT donor_id FROM gifts WHERE org_id=$1 AND amount = 80`, [ORG])).map(r => r.donor_id);
  await agrees("erasure", after8.length ? after8 : [P(8)]);

  // ── sample data, in an org of its own ──
  {
    const SAMPLE = "org_speed6_gs_sample";
    const all = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
    for (let pass = 0; pass < 4; pass++) { for (const t of all) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [SAMPLE]).catch(() => {}); if (await q(`DELETE FROM orgs WHERE id=$1`, [SAMPLE]).then(() => true).catch(() => false)) break; }
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ($1,'Speed Six Sample','speed6-gs-sample',1,'active','team')`, [SAMPLE]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Allie Test','admin')`, ["u_" + SAMPLE, SAMPLE, `${SAMPLE}@test.local`, bcrypt.hashSync(PASSWORD, 4)]);
    const st = await login(`${SAMPLE}@test.local`, PASSWORD);
    const sd = await api("POST", "/org/load-sample-data", st, {});
    const rows = await q(GS.DRIFT_SQL, [SAMPLE]);
    const { fix } = GS.diffsOf(rows);
    ok("sample data: every person's summary is a recount of their gifts", (sd.status === 200 || sd.status === 201) && rows.length > 0 && fix.length === 0, [sd.status, rows.length, fix.slice(0, 3)]);
  }

  // ── §both (FIX-147): a person's only gift deleted at the moment another is added ──
  // Nothing waits on timing: an open session holds the person's summary row, both writers are seen waiting for it in the order
  // asked for, and then it lets go. The second writer used to find the row the first had just deleted gone, and nobody made it again.
  {
    const { Client } = require("pg");
    const open = async () => { const c = new Client({ connectionString: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest", ssl: false }); await c.connect(); return c; };
    const waits = async c => { for (let i = 0; i < 200; i++) { if ((await q(`SELECT 1 FROM pg_stat_activity WHERE pid=$1 AND wait_event_type='Lock'`, [c.processID])).length) return true; await new Promise(r => setTimeout(r, 50)); } return false; };
    const put = (run, id, who, amt) => run(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'cash','system:test','Test')`, [id, ORG, who, amt, day(-7)]);
    for (const [who, label, deleteFirst] of [["d_s6gs_b1", "the delete first", true], ["d_s6gs_b2", "the add first", false]]) {
      await person(who, `Both At Once ${label}`);
      await put(q, `${who}_old`, who, 25);
      const holder = await open(), one = await open(), two = await open();
      let seen = [];
      try {
        await holder.query("BEGIN");
        await holder.query(`SELECT 1 FROM donor_gift_summary WHERE org_id=$1 AND donor_id=$2 FOR UPDATE`, [ORG, who]);
        const del = c => c.query(`DELETE FROM gifts WHERE id=$1`, [`${who}_old`]), add = c => put(c.query.bind(c), `${who}_new`, who, 60);
        const first = (deleteFirst ? del : add)(one); seen.push(await waits(one));
        const second = (deleteFirst ? add : del)(two); seen.push(await waits(two));
        await holder.query("COMMIT");
        await Promise.all([first, second]);
      } finally { await Promise.all([holder.end(), one.end(), two.end()]); }
      const rows = await q(`SELECT money::text, gift_count FROM donor_gift_summary WHERE org_id=$1 AND donor_id=$2`, [ORG, who]);
      ok(`§both ${label}: both were waiting, and the person has one row, of the $60 gift`, seen.join() === "true,true" && rows.length === 1 && Number(rows[0].money) === 60 && rows[0].gift_count === 1, { seen, rows });
      await agrees(`§both ${label}`, [who]);
    }
    // locking a row that is already there does not write it: one gift, one write
    const c = await open();
    try {
      await c.query("BEGIN");
      const n = async () => (await c.query(`SELECT n_tup_ins::int AS i, n_tup_upd::int AS u, n_tup_del::int AS d FROM pg_stat_xact_user_tables WHERE relname='donor_gift_summary'`)).rows[0];
      const a = await n(); await put(c.query.bind(c), "g_s6gs_once", "d_s6gs_b2", 5); const b = await n();
      await c.query("COMMIT");
      ok("§both one gift to somebody with a row writes that row once", b.i - a.i === 0 && b.u - a.u === 1 && b.d - a.d === 0, [a, b]);
    } finally { await c.end(); }
    await agrees("§both one more gift", ["d_s6gs_b2"]);
  }

  // ── §day: a row out of its day is never read ──
  {
    // P(9) has a gift that came due today, but the row was added up yesterday, before it did (as if the day turned).
    // the database's today for the org (money.js reads NOW() in the org's zone), not the suite's clock
    const [{ t }] = await q(`SELECT to_char((NOW() AT TIME ZONE 'America/New_York')::date, 'YYYY-MM-DD') AS t`);
    const sday = n => new Date(Date.parse(t + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ('g_s6gs_old',$1,$2,20,$3,'cash','system:test','Test')`, [ORG, P(9), sday(-5)]);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,scheduled_on,type,created_by,created_by_name) VALUES ('g_s6gs_due',$1,$2,30,$3,$3,'cash','system:test','Test')`, [ORG, P(9), t]);
    await q(`UPDATE donor_gift_summary SET as_of=$3, money=20, gift_count=1, money_next=$4, kept_last=$5, kept_next=$4 WHERE org_id=$1 AND donor_id=$2`, [ORG, P(9), sday(-1), t, sday(-5)]);
    const list = await api("GET", `/donors?limit=100&offset=0`, tok);
    const row = ((list.body && list.body.donors) || []).find(d => d.id === P(9));
    ok("§day the list's Lifetime asks the gifts once the row's day has passed ($50, not the stored $20)", row && Number(row.total_giving) === 50, row && row.total_giving);
    const d9 = await driftOf([P(9)]);
    ok("§day the row is out of its day, which is not a drift", d9.fix.length === 0 && d9.notHolding.includes(P(9)), d9);
    const chk = await GS.check({ orgId: ORG, log: { log() {}, error() {} } });
    ok("§day the nightly check rolls it forward without calling it a fix", chk.fixed === 0 && chk.rolled >= 1, chk);
    await agrees("§day after the roll", [P(9)]);
  }

  // ── the whole org, and the truth check ──
  const all = await driftOf(null);
  ok("every person in the org: the summary is a recount of the gifts", all.fix.length === 0, all.fix.slice(0, 5));
  const { assertSurfacesAgree } = require("./lib/surfacesAgree");
  const t0 = await assertSurfacesAgree(ORG, { token: tok, soft: true, label: "gift summary" });
  const sumDiffs = (t0.diffs || []).filter(x => /gift summary/.test(x));
  ok("the truth check finds the summary equal to the gifts", sumDiffs.length === 0, sumDiffs);

  // ── §plant: a refund that skips the summary ──
  {
    const s = await save(tok, P(1), "200", day(-2));
    await agrees("§plant before", [P(1)]);
    await q(`ALTER TABLE gifts DISABLE TRIGGER trg_gift_summary_ins`); await q(`ALTER TABLE gifts DISABLE TRIGGER trg_gift_summary_upd`);
    let pr;
    try { pr = await api("POST", `/gifts/${giftOf(s)}/refund`, tok, { amount: "200", date: day(), reason: "Planted: the summary is skipped" }); }
    finally { await q(`ALTER TABLE gifts ENABLE TRIGGER trg_gift_summary_ins`); await q(`ALTER TABLE gifts ENABLE TRIGGER trg_gift_summary_upd`); }
    ok("§plant the refund itself saves", pr.status === 201 || pr.status === 200, [pr.status, pr.body]);
    const d = await driftOf([P(1)]);
    ok("§plant RED as it must be: this suite's recount finds the person's summary is not their gifts", d.fix.length === 1 && d.fix[0][1].some(([c]) => c === "money"), d.fix);
    const t1 = await assertSurfacesAgree(ORG, { token: tok, soft: true, label: "planted" });
    ok("§plant RED as it must be: the truth check names the person's summary", (t1.diffs || []).some(x => x.includes(`gift summary of ${P(1)}: money`)), (t1.diffs || []).filter(x => /summary/.test(x)));
    const logged = [];
    const chk = await GS.check({ orgId: ORG, log: { log() {}, error: m => logged.push(m) } });
    ok("§plant the nightly check fixes the one row", chk.fixed === 1 && chk.fixes[0].donorId === P(1), chk);
    const fx = await q(`SELECT col, stored, fresh FROM gift_summary_fixes WHERE check_id=$1 AND org_id=$2 AND donor_id=$3 ORDER BY col`, [chk.checkId, ORG, P(1)]);
    const mo = fx.find(f => f.col === "money");
    ok("§plant it logs the person, the column and both values", mo && Math.round(Number(mo.stored) * 100) - Math.round(Number(mo.fresh) * 100) === 20000 && logged.some(l => l.includes(P(1)) && l.includes("money")), [fx, logged]);
    await agrees("§plant after the nightly fix", [P(1)]);
  }

  // The kept ranks count a write as new until every transaction that was open beside it has ended (xmin), so with another suite
  // running on the same Postgres a look re-reads people nothing changed (right, but not "kept"): main and PR 939 both went red on
  // it on 28 Dec. Before a look whose work is counted, wait for whatever was open at that moment to end.
  const settled = async () => {
    const [{ x }] = await q(`SELECT pg_snapshot_xmax(pg_current_snapshot())::text AS x`);
    for (let i = 0; i < 600; i++) {
      if ((await q(`SELECT pg_snapshot_xmin(pg_current_snapshot()) >= $1::xid8 AS done`, [x]))[0].done) return;
      await new Promise(r => setTimeout(r, 100));
    }
    throw new Error("gift-summary: a transaction on this Postgres stayed open for a minute");
  };

  // ── §room: the kept Room to give ranks (server/wealth/roomCache.js) are a fresh whole-org count, after each kind of change ──
  {
    const RC = require("../server/wealth/roomCache");
    RC._forget();
    const same = async (label, want = null) => {
      const kept = new Map(await RC.roomRanks(ORG)), fresh = await RC.freshRanks(ORG);
      const off = [...new Set([...kept.keys(), ...fresh.keys()])].filter(id => kept.get(id) !== fresh.get(id));
      ok(`§room ${label}: the kept ranks are a fresh count`, off.length === 0 && (!want || want(kept)), { off, kept: [...kept], fresh: [...fresh] });
      return { kept, off };
    };
    const ins = (id, who, camp, amt = 40) => q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,campaign,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'cash',$6,'system:test','Test')`, [id, ORG, who, amt, day(-30), camp]);
    await person(P(10), "Room Person Ten"); await person(P(11), "Room Person Eleven"); await person(P(12), "Room Person Twelve");
    await ins("g_s6gs_r1", P(10), "Spring"); await ins("g_s6gs_r2", P(10), "Fall"); await ins("g_s6gs_r3", P(11), "Spring");
    const s0 = { ...RC.stats };
    await settled();
    await same("worked out whole", k => k.get(P(10)) === 1 && !k.has(P(11)));
    ok("§room the first look works out the whole org", RC.stats.full === s0.full + 1, RC.stats);
    await same("nothing changed", k => k.get(P(10)) === 1);
    ok("§room a look with nothing changed keeps every rank", RC.stats.kept === s0.kept + 1, RC.stats);
    // a column only Room to give reads (the campaign): P(10) now gave to one place
    await q(`UPDATE gifts SET campaign='Spring' WHERE id='g_s6gs_r2'`);
    await same("a gift's campaign changed", k => !k.has(P(10)));
    ok("§room only the changed people were worked out again", RC.stats.partial === s0.partial + 1, RC.stats);
    await ins("g_s6gs_r4", P(11), "Fall");
    await same("a gift saved", k => k.get(P(11)) === 1);
    await q(`DELETE FROM gifts WHERE donor_id=$1 AND org_id=$2`, [P(11), ORG]);
    await same("a person's last gift deleted", k => !k.has(P(11)));
    // another table the rank reads: a score of 90 is a reason with no gift at all
    await q(`INSERT INTO donor_scores (org_id,donor_id,engagement,generosity,created_by,created_by_name) VALUES ($1,$2,0,90,'system:test','Test')
             ON CONFLICT (org_id, donor_id) DO UPDATE SET generosity = 90`, [ORG, P(12)]);
    const f0 = RC.stats.full, p0 = RC.stats.partial;
    await same("a score changed", k => k.get(P(12)) === 1);
    ok("§room a change to another table the rank reads works out only its people (the row's own xmin)", RC.stats.full === f0 && RC.stats.partial === p0 + 1, RC.stats);
    await q(`DELETE FROM donor_scores WHERE org_id=$1 AND donor_id=$2`, [ORG, P(12)]);
    await settled();
    await same("a score row deleted", k => !k.has(P(12)));
    // PLANTED: the stamp skipped (the update trigger off) leaves a kept rank stale, and the compare says so
    await q(`ALTER TABLE gifts DISABLE TRIGGER trg_gift_summary_upd`);
    try { await q(`UPDATE gifts SET campaign='Fall' WHERE id='g_s6gs_r2'`); }
    finally { await q(`ALTER TABLE gifts ENABLE TRIGGER trg_gift_summary_upd`); }
    const kept = new Map(await RC.roomRanks(ORG)), fresh = await RC.freshRanks(ORG);
    ok("§room PLANTED RED as it must be: with the stamp skipped, the kept rank is not the fresh one", fresh.get(P(10)) === 1 && !kept.has(P(10)), { kept: kept.get(P(10)), fresh: fresh.get(P(10)) });
    RC._forget(ORG);
    await same("after the plant, worked out whole again", k => k.get(P(10)) === 1);
  }

  // ── §store (SPEED-7): the first look after a start reads the worker's stored ranks, and they are a fresh count ──
  {
    const RC = require("../server/wealth/roomCache");
    const { assertSurfacesAgree } = require("./lib/surfacesAgree");
    const same = async (label, want) => {
      const got = new Map(await RC.roomRanks(ORG)), fresh = await RC.freshRanks(ORG);
      const off = [...new Set([...got.keys(), ...fresh.keys()])].filter(id => got.get(id) !== fresh.get(id));
      ok(`§store ${label}: the ranks are a fresh count`, off.length === 0 && (!want || want(got)), { off, got: [...got], fresh: [...fresh] });
    };
    await settled();
    ok("§store the worker keeps the org's ranks", (await RC.warm(ORG)) === true);
    const [row] = await q(`SELECT computed_for, people FROM room_rank_store WHERE org_id=$1`, [ORG]);
    ok("§store the stored row is for the org's today", row && row.computed_for === (await require("../server/wealth/prospect").today(ORG)) && row.people >= 1, row);
    RC._forget(ORG);   // a web process that has just started
    let s0 = { ...RC.stats };
    await same("a started process, nothing changed", k => k.get(P(10)) === 1);
    ok("§store the first look reads the stored row and works out nobody whole", RC.stats.stored === s0.stored + 1 && RC.stats.full === s0.full && RC.stats.kept === s0.kept + 1, RC.stats);
    const ck = await RC.check(ORG);
    ok("§store check() finds nothing off", ck && ck.off.length === 0, ck);
    // a change after the worker's count: only that person is worked out again
    await q(`UPDATE gifts SET campaign='Spring' WHERE id='g_s6gs_r2'`);
    RC._forget(ORG); s0 = { ...RC.stats };
    await same("a started process after a gift changed", k => !k.has(P(10)));
    ok("§store only the changed person was worked out again", RC.stats.stored === s0.stored + 1 && RC.stats.partial === s0.partial + 1 && RC.stats.full === s0.full, RC.stats);
    // a row for another day is never read
    await q(`UPDATE room_rank_store SET computed_for = to_char(computed_for::date - 1, 'YYYY-MM-DD') WHERE org_id=$1`, [ORG]);
    RC._forget(ORG); s0 = { ...RC.stats };
    await same("a stored row for yesterday");
    ok("§store a row for another day is not read: the whole org is worked out", RC.stats.stored === s0.stored && RC.stats.full === s0.full + 1, RC.stats);
    ok("§store check() reads no row for another day", (await RC.check(ORG)) === null);
    // PLANTED: a wrong rank in the stored row (P(11) said to rank 3, the facts say nothing)
    await settled();
    await RC.warm(ORG);
    await q(`UPDATE room_rank_store SET ranks = jsonb_set(ranks, ARRAY[$2], '[3, 1]'::jsonb) WHERE org_id=$1`, [ORG, P(11)]);
    RC._forget(ORG);
    const planted = new Map(await RC.roomRanks(ORG));
    const ck2 = await RC.check(ORG);
    const ta = await assertSurfacesAgree(ORG, { only: ["roomStore"] }).catch(e => ({ thrown: e.message }));
    const taDiffs = JSON.stringify(ta);
    ok("§store PLANTED RED as it must be: the stored wrong rank is read, check() and the truth check name the person",
      planted.get(P(11)) === 3 && ck2 && ck2.off.some(([id]) => id === P(11)) && taDiffs.includes(P(11)), { planted: planted.get(P(11)), ck2, ta });
    // the worker's next warm counts from its own memory or fresh, never from the row, so the wrong rank is written over
    await settled();
    await RC.warm(ORG);
    RC._forget(ORG);
    await same("after the plant, warmed again", k => !k.has(P(11)));
    await q(`DELETE FROM room_rank_store WHERE org_id=$1`, [ORG]);
    RC._forget(ORG);
  }

  // ── §ready: an org pending its backfill is read from the gifts until the backfill is done ──
  {
    await q(`INSERT INTO gift_summary_pending (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, [ORG]);
    await q(`DELETE FROM donor_gift_summary WHERE org_id=$1`, [ORG]);
    // (the server remembers an org it has seen ready: an org goes pending only once, the day the triggers are made)
    GS._forgetReady(ORG);   // this process asked already (§room): forget it, as a process started before the backfill would
    ok("§ready an org with a pending row is not read from the summary", (await GS.ready(ORG)) === false);
    const { pool } = require("../server/db/pool");
    const cl = await pool.connect();
    try { await GS.backfillOrg(cl, ORG); } finally { cl.release(); }
    const pend = await q(`SELECT 1 FROM gift_summary_pending WHERE org_id=$1`, [ORG]);
    const d = await driftOf(null);
    ok("§ready the backfill adds every person up and the org is ready", (await GS.ready(ORG)) === true && !pend.length && d.fix.length === 0 && d.rows.filter(r => r.stored).length >= 8, [pend.length, d.fix.slice(0, 3)]);
    // ── §limits (FIX-234): the count and the check hand their connection back as it came ──
    await require("./lib/fix234Checks").run({ ok, q, ORG });
    await pool.end().catch(() => {});
  }

  await H.closeDb && H.closeDb();
  summary();
})().catch(e => { console.error(e); ok("the suite ran to the end", false, e.message); summary(); });
