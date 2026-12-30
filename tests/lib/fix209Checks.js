// tests/lib/fix209Checks.js · FIX-209. A GROUP'S DECISION, AND ITS UNDO, SAVED WHOLE OR NOT AT ALL.
//
// Run by tests/asks2.test.js on an org of its own. "Stopped" is a refusal from the database at a chosen write (the
// middle row, the totals, the Undo's own line), which leaves the same thing a deploy or a crash there leaves: what was
// committed before it. `shot()` is every row a decision may touch, so "nothing changed" means nothing.
//
// HOW IT GOES RED: on main (rows saved one by one, totals and roles after them, no line in Recent changes); and here with
//   · recomputeStoredTotals moved out of decideMany's or undoMany's transaction   (stopped at the totals)
//   · WE.begin moved after it                                                     (stopped at the line)
//   · manyGifts.goesWith answering nothing                                        (Undo puts back everything)
//   · giftNow taken out of the edit, the refund or the delete                     (the three one-gift doors)
//   · beingChanged answering nothing                                              (a gift somebody is changing)
//   · at 0e2ff37e, before its money review: a receipt that reads its gift once; an Undo that leaves refunded_in_full, puts a
//     credit on a merged-away person or on the giver, a gift on a merged-away fund or campaign, or loses a credit of $0
//   · followMerges.join doing nothing                                             (undoing those merges)
"use strict";
const { hold, waiters, until } = require("./raceHold");
const { assertSurfacesAgree } = require("./surfacesAgree");

module.exports = async function fix209Checks({ ok, api, q, login, bcrypt, PW, run }) {
  const ORG = `org_f209_${run}`, OWNER = `f209-${run}@asks2.local`, STOP = `f209_stop_${run}`;
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,emails_enabled,timezone,onboarded_at) VALUES ($1,'Whole Groups',$1,1,'active','team',true,'America/New_York',NOW())`, [ORG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Ida Marsh','admin')`, [`u_f209_${run}`, ORG, OWNER, bcrypt.hashSync(PW, 10)]);
  const tok = await login(OWNER, PW), id = s => `${s}_f209_${run}`;
  await q(`INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ($1,$3,'General',false),($2,$3,'Garden',false)`, [id("ff1"), id("ff2"), ORG]);
  const who = ["'system:test'", "'Fixture'"].join();
  const memo = n => `Posted: ${n} Service Income - 2025 Fall Session`;
  const names = ["Abel Orrin", "Bea Tolland", "Cyd Marrow", "Dov Hask", "Etta Quillon", "Finn Sabel", "Greta Lund", "Hugo Pell", "Isla Rowe", "Jory Vane"];
  const P = names.map((n, i) => id(`d${i}`)), G = names.map((n, i) => id(`g${i}`));
  for (let i = 0; i < names.length; i++) {
    await q(`INSERT INTO donors (id,org_id,name,email,person_types,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5::jsonb,${who})`, [P[i], ORG, names[i], `p${i}-${run}@asks2.invalid`, i === 1 ? '["donor","volunteer"]' : '["donor"]']);
    await q(`INSERT INTO gifts (id,org_id,donor_id,date,amount,memo,fund_id,payment_method,thanked_at,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,'check',NOW(),${who})`,
      [G[i], ORG, P[i], i === 9 ? null : "2025-10-0" + (i + 1), 100 + i + 0.25, memo(names[i]), id("ff1")]);
  }
  await q(`INSERT INTO gifts (id,org_id,donor_id,date,amount,payment_method,thanked_at,created_by,created_by_name) VALUES ($1,$2,$3,'2025-05-01',50,'check',NOW(),${who})`, [id("real"), ORG, P[0]]);   // Abel has a real gift too
  // the ledger already has two of them, one is split between funds, two credit somebody else, one names whom to tell
  for (const i of [2, 3]) await q(`INSERT INTO fin_transactions (id,org_id,date,description,vendor_donor,amount,type,fund_id,donor_id,source,gift_id,created_by,created_by_name) SELECT $1,org_id,date,'Gift from '||$2,$2,amount,'income',fund_id,donor_id,'gift',id,${who} FROM gifts WHERE id=$3`, [id(`ft${i}`), names[i], G[i]]);
  await q(`INSERT INTO gift_soft_credits (id,org_id,gift_id,donor_id,amount,pct,role,created_by,created_by_name) VALUES ($1,$3,$4,$6,90,NULL,'other',${who}),($2,$3,$5,$6,51.13,50,'other',${who})`, [id("sc1"), id("sc2"), ORG, G[1], G[2], P[0]]);
  await q(`INSERT INTO tribute_notices (id,org_id,gift_id,donor_id,tribute_type,honouree_name,body,created_by,created_by_name) VALUES ($1,$2,$3,$4,'honor','Una Fell','A gift was made.',${who})`, [id("tn"), ORG, G[4], P[4]]);
  for (const [l, f, a] of [["fl1", "ff1", 60], ["fl2", "ff2", 45.25]]) await q(`INSERT INTO gift_fund_lines (id,org_id,gift_id,fund_id,amount,created_by) VALUES ($1,$2,$3,$4,$5,'system:test')`, [id(l), ORG, G[5], id(f), a]);
  // four that are left alone: a voided receipt, a refund, a pledge it paid; and Jory's has no date
  await q(`INSERT INTO receipts (id,org_id,gift_id,donor_id,receipt_number,type,amount,deductible_amount,snapshot,voided_at) VALUES ($1,$2,$3,$4,1,'gift',106.25,106.25,'{}',NOW())`, [id("rc"), ORG, G[6], P[6]]);
  await q(`INSERT INTO gifts (id,org_id,donor_id,date,amount,refund_of,created_by,created_by_name) VALUES ($1,$2,$3,'2025-11-01',-20,$4,${who})`, [id("ref"), ORG, P[7], G[7]]);
  await q(`INSERT INTO pledges (id,org_id,donor_id,amount,due_date,status,fulfilled_gift_id) VALUES ($1,$2,$3,108.25,'2025-12-01','fulfilled',$4)`, [id("pl"), ORG, P[8], G[8]]);
  const dq = (sql, args = []) => { let i = 0; return q(sql.replace(/\?/g, () => `$${++i}`), args); };
  const { recomputeStoredTotals } = require("../../shared/numbers/donorTotals");
  await recomputeStoredTotals(dq, ORG, P);

  // Refuse one write, or make it wait: a row in STOP names the point.
  await q(`CREATE TABLE ${STOP} (point text, wait text)`);
  await q(`CREATE FUNCTION ${STOP}() RETURNS trigger LANGUAGE plpgsql AS $f$ DECLARE s record; BEGIN
             SELECT * INTO s FROM ${STOP} WHERE point = TG_ARGV[0];
             IF FOUND AND s.wait IS NULL THEN RAISE EXCEPTION 'stopped at %', TG_ARGV[0]; END IF;
             IF FOUND THEN PERFORM pg_advisory_xact_lock(hashtext(s.wait)); END IF;
             IF TG_OP = 'DELETE' THEN RETURN OLD; END IF; RETURN NEW; END $f$`);
  const TRIG = [["row", "insight_reviews", "INSERT", `NEW.gift_id = '${G[3]}'`], ["total", "donors", "UPDATE OF total_giving", `NEW.id = '${P[3]}'`],
    ["line", "write_effects", "INSERT", `NEW.org_id = '${ORG}'`], ["back", "insight_reviews", "DELETE", `OLD.gift_id = '${G[3]}'`]];
  for (const [p, t, ev, when] of TRIG) await q(`CREATE TRIGGER ${STOP}_${p} BEFORE ${ev} ON ${t} FOR EACH ROW WHEN (${when}) EXECUTE FUNCTION ${STOP}('${p}')`);
  const stopAt = async (p, wait = null) => { await q(`DELETE FROM ${STOP}`); if (p) await q(`INSERT INTO ${STOP} VALUES ($1,$2)`, [p, wait]); };

  const shot = async () => JSON.stringify(await Promise.all([
    `SELECT to_jsonb(g) AS r FROM gifts g WHERE org_id=$1 ORDER BY id`, `SELECT to_jsonb(f) AS r FROM fin_transactions f WHERE org_id=$1 ORDER BY id`,
    `SELECT to_jsonb(s) AS r FROM gift_soft_credits s WHERE org_id=$1 ORDER BY id`, `SELECT to_jsonb(s) AS r FROM gift_fund_lines s WHERE org_id=$1 ORDER BY id`,
    `SELECT to_jsonb(s) AS r FROM tribute_notices s WHERE org_id=$1 ORDER BY id`, `SELECT gift_id, decision, row_data IS NULL AS bare FROM insight_reviews WHERE org_id=$1 ORDER BY gift_id`,
    `SELECT id, total_giving, gift_count, first_gift_date, last_gift_date, last_gift_amount, person_types FROM donors WHERE org_id=$1 ORDER BY id`].map(s => q(s, [ORG]))));
  const lines = async () => (((await api("GET", "/recent-changes", tok)).body || {}).rows || []).filter(r => /rows? /.test(r.sentence) && /^effect_review/.test(r.kind));
  const wrongTotals = async () => (await q(`SELECT d.name, d.total_giving, (SELECT COALESCE(SUM(amount),0) FROM gifts g WHERE g.donor_id=d.id) AS gifts FROM donors d WHERE d.org_id=$1 AND COALESCE(d.total_giving,0) <> (SELECT COALESCE(SUM(amount),0) FROM gifts g WHERE g.donor_id=d.id)`, [ORG]));
  const moneyIn = async () => (await q(`SELECT (SELECT COALESCE(SUM(amount),0) FROM gifts WHERE org_id=$1) + (SELECT COALESCE(SUM(amount),0) FROM fin_transactions WHERE org_id=$1 AND source='not_a_gift') AS s`, [ORG]))[0].s;
  const isDonor = async i => (await q(`SELECT person_types @> '["donor"]' AS y FROM donors WHERE id=$1`, [P[i]]))[0].y;
  const agree = async label => { try { await assertSurfacesAgree(ORG, { token: tok, label }); return true; } catch (e) { console.log("  " + e.message.slice(0, 900)); return false; } };

  const NG = require("../../shared/numbers/notGiftGroups"), I = require("../../server/insights/insights");
  const key = NG.groupKey(I.notAGift(memo(names[0])).kind || "other", NG.patternOf(memo(names[0]), [names[0]]));
  const press = decision => api("POST", "/insights/review-group", tok, { groupKey: key, giftIds: G, decision, ...(decision === "partly" ? { value: "40" } : {}) });
  const start = await shot(), all = await moneyIn();
  const SAYS = { keep: "Kept 10 rows as gifts.", not_gift: "Marked 6 rows not a gift.", partly: "Marked 6 rows partly a gift." };
  try {
    for (const decision of ["keep", "not_gift", "partly"]) {
      const bad = [];
      for (const p of decision === "keep" ? ["row", "line"] : ["row", "total", "line"]) {
        await stopAt(p);
        const r = await press(decision);
        await stopAt(null);
        const same = (await shot()) === start, listed = (await lines()).length, wrong = await wrongTotals();
        if (r.status < 500 || !same || listed || wrong.length) bad.push({ p, status: r.status, same, listed, wrong });
      }
      ok(`§5 ${decision}, stopped partway (${decision === "keep" ? "a row, the line" : "a row, the totals, the line"}): nothing is changed and no Undo is listed`, !bad.length, bad);
      const r = await press(decision), done = await shot(), l = await lines(), b = r.body || {};
      const n = Number(/\d+/.exec(SAYS[decision])[0]);
      ok(`§5 ${decision}: ${n} rows, the others left with a reason, and one line in Recent changes, "${SAYS[decision]}"`,
        r.status === 200 && b.done === n && (b.skipped || []).length === 10 - n && l.length === 1 && l[0].sentence === SAYS[decision], { status: r.status, b, l });
      ok(`§5 ${decision}: every person's total is the sum of their gifts, and Finance foots to the cent`, !(await wrongTotals()).length && (await moneyIn()) === all, [await wrongTotals(), await moneyIn(), all]);
      if (decision === "not_gift") ok("§5 …the people with no gift left are contacts, a volunteer stays one, and Abel, with a real gift, is a donor",
        (await isDonor(0)) && !(await isDonor(1)) && !(await isDonor(3)) && JSON.stringify((await q(`SELECT person_types AS t FROM donors WHERE id=$1`, [P[1]]))[0].t) === '["volunteer"]', null);
      if (decision !== "keep") ok(`§5 ${decision}: every place that shows it agrees`, await agree(`after ${decision}`), null);
      const undo = l[0] ? l[0].undo.path : b.undo || "/none", cut = [];
      for (const p of decision === "keep" ? ["back"] : ["back", "total"]) {
        await stopAt(p);
        const u = await api("POST", undo, tok, {});
        await stopAt(null);
        const same = (await shot()) === done, listed = (await lines()).length;
        if (u.status < 500 || !same || listed !== 1) cut.push({ p, status: u.status, same, listed });
      }
      ok(`§5 ${decision}, its Undo stopped partway: still decided, whole, and the Undo is still listed`, !cut.length, cut);
      const u = await api("POST", undo, tok, {}), now = await shot();
      ok(`§5 ${decision}, undone from Recent changes: every row, credit, Finance line, total and role is what it was, and the line goes`, u.status === 200 && now === start && !(await lines()).length, { u: u.body, same: now === start });
      if (now !== start) {   // say which table, then start the next one clean
        const a = JSON.parse(start), z = JSON.parse(now);
        a.forEach((t, i) => { if (JSON.stringify(t) !== JSON.stringify(z[i])) console.log("  differs:", i, JSON.stringify(t.filter((x, j) => JSON.stringify(x) !== JSON.stringify(z[i][j]))).slice(0, 500), "NOW", JSON.stringify(z[i].filter((x, j) => JSON.stringify(x) !== JSON.stringify(t[j]))).slice(0, 500)); });
      }
      if (decision !== "keep") ok(`§5 ${decision}, undone: every place that shows it agrees`, await agree(`after ${decision}'s Undo`), null);
    }

    // Two presses at once: the first is held at the totals until the second is waiting behind it.
    const at = async (name, first, second) => {
      const h = await hold(`${STOP}:${name}`);
      await stopAt("total", h.key);
      const a = first(); await until(async () => (await waiters(q, h.key)) >= 1);
      const pids = async () => (await q(`SELECT COUNT(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`))[0].n;
      const b = second(); await until(async () => (await pids()) >= 2, 2500); if (name==='receipt') console.log('DBG', JSON.stringify(await q(`SELECT wait_event_type w, wait_event e, left(query,150) q FROM pg_stat_activity WHERE datname=current_database() AND state<>'idle'`)));
      await h.release(); await stopAt(null);
      return [await a, await b];
    };
    const [a, b] = await at("twice", () => press("not_gift"), () => press("not_gift"));
    ok("§5 pressed twice at once: one decides, the other is told none is waiting, and there is one Undo",
      a.status === 200 && a.body.done === 6 && (b.status === 409 ? /^None of these rows is waiting/.test(b.body.sentence) : b.body.done === 0) && (await lines()).length === 1 && !(await wrongTotals()).length, [a.body, b.status, b.body]);
    await api("POST", a.body.undo || "/none", tok, {});
    const u2 = await press("not_gift");
    const [x, y] = await at("undo", () => api("POST", u2.body.undo || "/none", tok, {}), () => api("POST", u2.body.undo || "/none", tok, {}));
    ok("§5 Undo pressed twice at once: put back once", x.status === 200 && x.body.undone === 6 && y.status === 404 && (await shot()) === start, [x.body, y.status, y.body]);

    // A gift's own doors, while a group holds it.
    const day = "2025-12-02";
    for (const [say, decision, door, want] of [
      ["edited", "partly", () => api("PUT", `/gifts/${G[1]}`, tok, { notes: "seen" }), 409],
      ["refunded", "partly", () => api("POST", `/gifts/${G[1]}/refund`, tok, { amount: "90", date: day, reason: "test" }), 409],
      ["deleted", "not_gift", () => api("DELETE", `/gifts/${G[1]}`, tok), 404]]) {
      const [g, d] = await at(say, () => press(decision), door);
      const fine = !(await wrongTotals()).length && (await moneyIn()) === all, l = await lines();
      const back = await api("POST", g.body.undo || "/none", tok, {});
      ok(`§5 a gift ${say} while its group is marked ${decision}: the ${say === "edited" ? "edit" : say === "refunded" ? "refund" : "delete"} is told, and nothing is counted twice`,
        g.status === 200 && d.status === want && fine && l.length === 1 && back.status === 200 && (await shot()) === start, { g: g.body, d: [d.status, d.body], fine, l: l.length, back: back.body });
    }
    // …and the other way round: somebody is in the middle of changing one of them.
    const { Client } = require("pg");
    const c = new Client({ connectionString: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest", ssl: false });
    await c.connect();
    await c.query("SELECT pg_advisory_lock(hashtext($1))", [`gift:${G[1]}`]);
    const m = await Promise.race([press("not_gift"), new Promise(z => setTimeout(() => z({ status: 0, body: {} }), 20000))]);
    await c.query("SELECT pg_advisory_unlock_all()"); await c.end();
    ok("§5 a gift somebody is changing right now is left, with a reason, and the rest are decided", m.status === 200 && m.body.done === 5 && /1 row is being changed by somebody else right now and was left/.test(m.body.sentence), m.body);
    if (m.body.undo) await api("POST", m.body.undo, tok, {});

    // One row, by its own button: the same code, so the same role, total and line.
    const one = await api("POST", `/insights/review/${G[3]}`, tok, { decision: "not_gift" }), l1 = await lines();
    ok("§5 one row, Not a gift: the role goes with its last gift, and its Undo is in Recent changes too", one.status === 200 && !(await isDonor(3)) && l1.length === 1 && l1[0].sentence === "Marked 1 row not a gift.", [one.body, l1]);
    const o2 = l1[0] ? await api("POST", l1[0].undo.path, tok, {}) : {};
    ok("§5 …and it puts everything back", o2.status === 200 && (await shot()) === start && !(await lines()).length, o2.body);

    // Erased in between: that row stays, the rest go back, and the words Steward kept of it are gone.
    const e1 = await press("not_gift");
    const er = await api("POST", `/donors/${P[4]}/erase`, tok, { confirm: "ERASE" });
    const e2 = await api("POST", e1.body.undo || "/none", tok, {});
    const kept = (await q(`SELECT row_data::text || COALESCE(fin_prev::text,'') AS t FROM insight_reviews WHERE org_id=$1`, [ORG]));
    ok("§5 a person erased since: their row stays, the others go back, and nothing Steward kept of it names anyone",
      er.status === 200 && e2.status === 200 && e2.body.undone === 5 && /1 row stays as it is\. The person it was from was erased/.test(e2.body.sentence) && kept.length === 1 && !/Quillon|Una Fell/.test(kept[0].t) && !(await wrongTotals()).length && !(await lines()).length,
      [er.status, er.body, e2.body, kept]);

    // What may happen to one of them between the press and what follows it (the money review of PR 1044).
    await q(`UPDATE orgs SET receipts_enabled=true, legal_name='Whole Groups', ein='12-3456789' WHERE id=$1`, [ORG]);
    let made = 0;
    const gift = async (i, more = {}) => {
      const g = id(`m${++made}`), row = { id: g, org_id: ORG, donor_id: P[i], date: "2025-11-0" + (made % 9 + 1), amount: 100, memo: memo(names[i]), payment_method: "check", created_by: "system:test", created_by_name: "Fixture", ...more };
      await q(`INSERT INTO gifts (${Object.keys(row)}) VALUES (${Object.keys(row).map((k, n) => `$${n + 1}`)})`, Object.values(row));
      await recomputeStoredTotals(dq, ORG, [row.donor_id]);
      return g;
    };
    const group = (decision, ids, value = "40") => api("POST", "/insights/review-group", tok, { groupKey: key, giftIds: ids, decision, ...(decision === "partly" ? { value } : {}) });
    const undoOf = r => api("POST", r.body.undo || "/none", tok, {}), first = async (sql, a) => (await q(sql, a))[0] || {};
    const credit = (sc, g, d, amount, pct = null) => q(`INSERT INTO gift_soft_credits (id,org_id,gift_id,donor_id,amount,pct,role,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,$6,'other',${who})`, [id(sc), ORG, g, d, amount, pct]);
    const credits = g => q(`SELECT donor_id, amount::float AS amount FROM gift_soft_credits WHERE gift_id=$1`, [g]);

    for (const [decision, want] of [["partly", 409], ["not_gift", 404]]) {
      const g1 = await gift(3), g2 = await gift(2);
      const [g, r] = await at("receipt", () => group(decision, [g1, g2]), () => api("POST", `/gifts/${g2}/receipt`, tok, { send: false }));
      const rc = await q(`SELECT amount::float AS amount FROM receipts WHERE gift_id=$1`, [g2]);
      const next = decision === "partly" ? await api("POST", `/gifts/${g2}/receipt`, tok, { send: false }) : null;
      const now = await q(`SELECT amount::float AS amount FROM receipts WHERE gift_id=$1`, [g2]);
      ok(`§5 a receipt pressed while its gift is being marked ${decision}: the group is saved, no receipt says the old amount${next ? ", and the next one says the gift part" : ""}`,
        g.status === 200 && g.body.done === 2 && r.status === want && !!r.body.message && !rc.length && (!next || (next.status < 300 && now.length === 1 && now[0].amount === 60)),
        { g: g.body, r: [r.status, r.body.error, r.body.message], rc, next: next && [next.status, now] });
    }

    const rf = await gift(2), rp = await group("partly", [rf]);
    const rr = await api("POST", `/gifts/${rf}/refund`, tok, { amount: "60", date: day, reason: "test" }), full = await first(`SELECT refunded_in_full AS y FROM gifts WHERE id=$1`, [rf]);
    const ru = await undoOf(rp), after = await first(`SELECT refunded_in_full AS y, amount::float AS amount FROM gifts WHERE id=$1`, [rf]);
    ok("§5 the gift part refunded in full, then Undo: $40 of it stands, so it is no longer a gift refunded in full",
      rr.status < 300 && full.y === true && ru.status === 200 && after.amount === 100 && after.y !== true && !(await wrongTotals()).length, [rr.status, full, ru.body, after, await wrongTotals()]);

    const tiny = await gift(2);
    await credit("sc5", tiny, P[0], 1, 1);
    const tp = await group("partly", [tiny], "99.90"), none = await credits(tiny), tu = await undoOf(tp), again = await credits(tiny);
    ok("§5 a 1% credit that came to nothing on a 10 cent gift part: Undo puts it back", tp.body.done === 1 && !none.length && tu.status === 200 && again.length === 1 && again[0].amount === 1 && again[0].donor_id === P[0], { tp: tp.body, none, again });

    const X = id("x"), Y = id("y"), Z = id("z");
    for (const [d, n] of [[X, "Xan Merrow"], [Y, "Yul Tarn"], [Z, "Zia Holm"]]) await q(`INSERT INTO donors (id,org_id,name,person_types,created_by,created_by_name) VALUES ($1,$2,$3,'["donor"]'::jsonb,${who})`, [d, ORG, n]);
    const c1 = await gift(2), c2 = await gift(0, { donor_id: Z, memo: memo("Zia Holm") });
    await credit("sc6", c1, X, 50); await credit("sc7", c1, Y, 20); await credit("sc8", c2, Y, 30);
    const cp = await group("not_gift", [c1, c2]);
    const m1 = await api("POST", "/data-health/merge", tok, { keptId: Y, mergedId: X }), m2 = await api("POST", "/data-health/merge", tok, { keptId: Y, mergedId: Z });
    const cu = await undoOf(cp), k1 = await credits(c1), k2 = await credits(c2);
    ok("§5 the people it credited were merged since: Undo credits the one kept, once, and never the giver",
      cp.body.done === 2 && m1.status === 201 && m2.status === 201 && cu.body.undone === 2 && k1.length === 1 && k1[0].donor_id === Y && !k2.length, { cp: cp.body, m: [m1.status, m2.status], cu: cu.body, k1, k2 });

    // Garden into Harbor into Meadow; Fall Appeal into Autumn Appeal into Year Appeal
    await q(`INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ($1,$3,'Harbor',false),($2,$3,'Meadow',false)`, [id("ff3"), id("ff4"), ORG]);
    for (const [c, n] of [["ca1", "Fall Appeal"], ["ca2", "Autumn Appeal"], ["ca3", "Year Appeal"]]) await q(`INSERT INTO campaigns (id,org_id,name) VALUES ($1,$2,$3)`, [id(c), ORG, n]);
    const f1 = await gift(2, { fund_id: id("ff2"), campaign_id: id("ca1"), campaign: "Fall Appeal" });
    for (const [l, f, a] of [["fl5", "ff2", 60], ["fl6", "ff3", 40]]) await q(`INSERT INTO gift_fund_lines (id,org_id,gift_id,fund_id,amount,created_by) VALUES ($1,$2,$3,$4,$5,'system:test')`, [id(l), ORG, f1, id(f), a]);
    await q(`INSERT INTO fin_transactions (id,org_id,date,description,amount,type,fund_id,donor_id,source,gift_id,created_by,created_by_name) SELECT $1,org_id,date,'Gift',amount,'income',fund_id,donor_id,'gift',id,${who} FROM gifts WHERE id=$2`, [id("ft9"), f1]);
    const on = async () => ({ ...await first(`SELECT g.fund_id, g.amount::float AS amount, g.campaign_id, g.campaign, f.fund_id AS books FROM gifts g LEFT JOIN fin_transactions f ON f.gift_id=g.id WHERE g.id=$1`, [f1]),
      lines: await q(`SELECT fund_id, amount::float AS amount FROM gift_fund_lines WHERE gift_id=$1 ORDER BY fund_id`, [f1]) });
    const fp = await group("not_gift", [f1]), fm = [];
    for (const [keep, from] of [["ff3", "ff2"], ["ff4", "ff3"]]) fm.push(await api("POST", "/finance/funds/merge", tok, { keeperId: id(keep), mergeIds: [id(from)] }));
    for (const [keep, from] of [["ca2", "ca1"], ["ca3", "ca2"]]) fm.push(await api("POST", "/campaign-tidy/merge", tok, { keepId: id(keep), mergeIds: [id(from)] }));
    const fu = await undoOf(fp), w1 = await on();
    ok("§5 its fund and campaign were merged since: Undo puts all $100 of the gift and its Finance line on the ones kept, with no split left",
      fp.body.done === 1 && fm.every(m => m.status === 200) && fu.status === 200 && w1.fund_id === id("ff4") && w1.books === id("ff4") && !w1.lines.length && w1.amount === 100
        && w1.campaign_id === id("ca3") && w1.campaign === "Year Appeal", { fp: fp.body, fm: fm.map(m => [m.status, m.body]), fu: fu.body, w1 });
    const mu = [];
    for (const n of [1, 0, 3, 2]) mu.push((await api("POST", n < 2 ? `/finance/funds/merge/${fm[n].body.mergeId}/undo` : (fm[n].body.undo || {}).path || "/none", tok, {})).status);
    const w2 = await on();
    ok("§5 …and undoing those merges takes it back, split $60 and $40 as it was, with its Finance line", mu.every(s => s === 200) && w2.fund_id === id("ff2") && w2.books === id("ff2") && w2.campaign_id === id("ca1") && w2.campaign === "Fall Appeal"
      && w2.amount === 100 && w2.lines.length === 2 && w2.lines.every((l, i) => l.fund_id === id(["ff2", "ff3"][i]) && l.amount === [60, 40][i]), { mu, w2 });
    ok("§5 after all of that, every person's total is the sum of their gifts", !(await wrongTotals()).length, await wrongTotals());
  } finally {
    for (const [p, t] of TRIG) await q(`DROP TRIGGER IF EXISTS ${STOP}_${p} ON ${t}`);
    await q(`DROP FUNCTION IF EXISTS ${STOP}()`); await q(`DROP TABLE IF EXISTS ${STOP}`);
  }
};
