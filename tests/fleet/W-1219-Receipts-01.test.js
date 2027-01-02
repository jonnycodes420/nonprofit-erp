// fleet: "Year-end statements time out (6 of 6) while Home says '862 donors get a 2026 statement. Made.'; statementTimeouts 3 to 17"
// fixed by: FIX-70
// inputs: 9,000 givers with a statement each from one run, then one gift added, one late giver, one erased; volunteer hours for one person
//
// Two reads grew with the square of the statements: for each one the list looked for anybody erased by reading the whole
// paper again per person, and the year's sum read every run's items to find the run that made it. The screen must open in
// under 3 seconds, and "Made" may be said only when every statement is built.
// Red on main: the runs read is past 3 s (a 503 at 10 s on a slower machine), and ready has no `built`.
"use strict";
const { Client } = require("pg");
const { api, q, ok } = require("../helpers");
const { freshOrg, person, give, run } = require("./lib/org");
const { makeRun } = require("../lib/yearend2Org");
const { civilDay } = require("../clock");

const ORG = "org_fleet_w1219r1", N = 9000, LIMIT = 3000;
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1219-Receipts-01 (test)");
  const today = civilDay(), Y = Number(today.slice(0, 4));
  await q(`UPDATE orgs SET receipts_enabled=true, legal_name='Fleet Harbor Trust, Incorporated', ein='00-4821935', receipt_address='18 Ferry Landing, Rockport, MA 01966' WHERE id=$1`, [ORG]);
  const get = async p => { const t = performance.now(), r = await api("GET", p, tok); return { ...r, ms: Math.round(performance.now() - t) }; };

  // ── the words follow the papers ──
  const fern = await person(tok, "Fern Calloway"), jory = await person(tok, "Jory Blackwood");
  await give(tok, fern, { amount: 50, date: today }); await give(tok, jory, { amount: 30, date: today });
  await q(`INSERT INTO volunteer_shifts (id,org_id,person_id,date,hours,role) VALUES ('vs_w1219r1',$1,$2,$3,4.5,'Sail repair')`, [ORG, fern, today]);
  const ready = async () => (await get(`/receipts/year-end/ready?year=${Y}`)).body;
  let r = await ready();
  ok("before a run none are made, and it says so", r.statements === 2 && r.built === 0 && r.builtSentence === "None are made yet.", r);
  const dry = (await api("POST", "/receipts/year-end-run", tok, { year: Y, dryRun: true, includeHours: true })).body;
  ok("with volunteer hours ticked the list names the hours", dry.withHours === 1 && dry.rows.find(x => x.donorId === fern).hours === 4.5 && dry.rows.find(x => x.donorId === jory).hours === 0, dry);
  const one = await makeRun(tok, Y, { includeHours: true });
  r = await ready();
  ok("after it every one is built: Made", one.view.run.status === "done" && r.built === 2 && /^Made\./.test(r.builtSentence), r);
  const [paper] = await q(`SELECT id, snapshot FROM receipts WHERE org_id=$1 AND donor_id=$2 AND voided_at IS NULL`, [ORG, fern]);
  ok("and her statement says the hours", /4\.5 hours/.test(paper.snapshot.hoursGiven && paper.snapshot.hoursGiven.sentence), paper.snapshot.hoursGiven);
  await give(tok, fern, { amount: 5, date: today });
  r = await ready();
  ok("a gift since: 1 of 2 are right and the other is named (FIX-202), never \"Made.\"", r.built === 1 && r.builtSentence === "1 of 2 are right. 1 is out of date. Make the statements again to put it right." && r.outOfDateTotal === 1 && r.outOfDate[0].name === "Fern Calloway", r);
  await q(`INSERT INTO statement_runs (id,org_id,tax_year,total,done,status,created_by,created_by_name) VALUES ('yer_w1219go',$1,$2,2,1,'running','system:test','test')`, [ORG, Y]);
  await q(`INSERT INTO job_queue (id,name,org_id,key,status,payload,created_by,created_by_name) VALUES ('job_w1219go','yearEndRun',$1,'yearEndRun:yer_w1219go','running','{}','system:test','test')`, [ORG]);
  r = await ready();
  ok("while a run builds them it says how many of how many", r.making && r.making.done === 1 && r.builtSentence === "Making them: 1 of 2 so far. Nothing is emailed.", r);
  await q(`DELETE FROM job_queue WHERE id='job_w1219go'`); await q(`UPDATE statement_runs SET status='stopped' WHERE id='yer_w1219go'`);
  const gone = await api("POST", `/donors/${jory}/erase`, tok, { confirm: "ERASE" });
  const left = await q(`SELECT COUNT(*)::int AS n FROM receipts WHERE org_id=$1 AND (to_jsonb(receipts) - 'pdf_data')::text LIKE '%Blackwood%'`, [ORG]);
  ok("someone erased is in neither the paper nor the facts kept beside it", gone.status === 200 && left[0].n === 0, { s: gone.status, left });

  // ── the size of it ──
  const by = `'system:test','test'`;
  await q(`INSERT INTO donors (id,org_id,name,email,stage,address,city,state,zip,created_by,created_by_name) SELECT 'd_w1219_'||i,$1,'Giver '||i,'g'||i||'@w1219.invalid','active',i||' Oar St','Rockport','MA','01966',${by} FROM generate_series(1,$2::int) i`, [ORG, N]);
  // Four gifts each, and the paper lists them, so the check line by line (FIX-202) is timed too.
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,created_by,created_by_name) SELECT 'g_w1219_'||i||'_'||m,$1,'d_w1219_'||i,(20+i%9)/4.0,$3::int||'-0'||m||'-03','cash','Check',${by} FROM generate_series(1,$2::int) i, generate_series(2,5) m`, [ORG, N, Y]);
  await q(`INSERT INTO statement_runs (id,org_id,tax_year,total,done,status,result,created_by,created_by_name,created_at,finished_at) VALUES ('yer_w1219big',$1,$2,$3,$3,'done',$4,${by},NOW(),NOW())`, [ORG, Y, N, JSON.stringify({ statements: N, cents: 0, new: N, changed: 0, same: 0, withdrawn: 0 })]);
  await q(`INSERT INTO receipts (id,org_id,donor_id,type,tax_year,receipt_number,amount,deductible_amount,snapshot,pdf_data,created_by,created_by_name)
    SELECT 'r_w1219_'||i,$1,'d_w1219_'||i,'year_end',$3::int,$3::int||'-W'||i,20+i%9,20+i%9,jsonb_build_object('type','year_end','orgLegalName','Fleet Harbor Trust, Incorporated','orgEin','00-4821935','orgAddress','18 Ferry Landing','donorName','Giver '||i,'donorAddress',i||E' Oar St\nRockport, MA 01966','orgLogo',repeat(md5(i::text),150),'lineItems',(SELECT jsonb_agg(jsonb_build_object('date',mon||' 3, '||$3::int,'kind','gift','amount',(20+i%9)/4.0,'paymentMethod','Check','deductibleAmount',(20+i%9)/4.0) ORDER BY n) FROM unnest(ARRAY['February','March','April','May']) WITH ORDINALITY t(mon,n))),'x',${by} FROM generate_series(1,$2::int) i`, [ORG, N, Y]);
  await q(`INSERT INTO statement_run_items (run_id,org_id,entry_key,receipt_id,change) SELECT 'yer_w1219big',$1,'d:d_w1219_'||i,'r_w1219_'||i,'new' FROM generate_series(1,$2::int) i`, [ORG, N]);
  // As the database is just after so many rows arrive: it still believes the tables are nearly empty, and plans for that.
  await q("DELETE FROM pg_statistic WHERE starelid IN ('gifts'::regclass,'donors'::regclass,'receipts'::regclass,'statement_run_items'::regclass)");
  await q("UPDATE pg_class SET reltuples=1, relpages=GREATEST(relpages, pg_relation_size(oid)/8192) WHERE oid IN ('gifts'::regclass,'donors'::regclass,'receipts'::regclass,'statement_run_items'::regclass)");
  const a = await get(`/receipts/year-end/ready?year=${Y}`), b = await get(`/receipts/year-end/runs?year=${Y}`), c = await get("/receipts/year-end/runs/yer_w1219big");
  ok(`the screen's three reads each open in under ${LIMIT} ms`, [a, b, c].every(x => x.status === 200 && x.ms < LIMIT), [a, b, c].map(x => [x.status, x.ms]));
  await q("ANALYZE gifts, donors, receipts, statement_run_items");
  ok("the year's sum still foots", b.body.ledger && b.body.ledger.foots && b.body.ledger.runs.yer_w1219big.made === N, b.body.ledger && b.body.ledger.runs);
  const again = await get(`/receipts/year-end/ready?year=${Y}`), p2 = await get("/receipts/year-end/runs/yer_w1219big/statements?page=2&size=25"), who = await get("/receipts/year-end/runs/yer_w1219big/statements?q=Giver%208999");
  ok("a second visit reads the same answer", JSON.stringify(again.body) === JSON.stringify(a.body), { a: a.body, again: again.body });
  ok("the review carries a page of statements, not all of them", c.body.statements === N && c.body.rows.length === 100, { n: c.body.statements, rows: (c.body.rows || []).length });
  ok("and the rest come by page or by name", p2.body.total === N && p2.body.rows.length === 25 && who.body.total === 1 && who.body.rows[0].name === "Giver 8999", { p2: p2.body.total, who: who.body });

  // ── a gift saved while the review is being read ──
  // Held on a table read between two of its sums, a gift is saved, and it goes on. The gap that makes is not a real one.
  await q(`INSERT INTO households (id,org_id,name,primary_donor_id) VALUES ('h_w1219',$1,'The Giver 9000 household','d_w1219_9000')`, [ORG]);
  await q(`UPDATE donors SET household_id='h_w1219' WHERE id IN ('d_w1219_9000','d_w1219_8999')`);   // so the plan reads households
  for (const [table, when] of [["households", "after the plan read the year's gifts"], ["fin_transactions", "between the books and the year's total"]]) {
    const hold = new Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } });
    await hold.connect();
    try {
      await hold.query("BEGIN"); await hold.query(`LOCK TABLE ${table} IN ACCESS EXCLUSIVE MODE`);
      const page = get("/receipts/year-end/runs/yer_w1219big");
      let held = false;
      for (let i = 0; i < 80 && !held; i++) { await new Promise(r => setTimeout(r, 50)); held = (await q(`SELECT 1 FROM pg_locks WHERE relation = $1::regclass AND NOT granted`, [table])).length > 0; }
      await new Promise(r => setTimeout(r, 400));   // anything asked for beside it has its answer
      await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,'d_w1219_8000',25,$3,'cash',${by})`, [`g_w1219_${table}`, ORG, `${Y}-05-05`]);
      await hold.query("COMMIT");
      const r = await page, lines = (r.body.books && r.body.books.lines) || [];
      ok(`a gift saved ${when}: the review never says "Don't send until it is"`, held && r.status === 200 && lines.length > 0 && !/Not explained/.test(r.text) && !lines.some(l => l.key === "credit"), { held, status: r.status, lines: lines.map(l => [l.key, l.cents]) });
    } finally { await hold.end(); }
  }
});
