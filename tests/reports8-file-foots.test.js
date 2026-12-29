// REPORTS-8 · THE FILE FOOTS TO THE SCREEN.
// guards: INV-2 (docs/INVARIANTS.md)
//
// The build's one new test, because it guards money and donor data: the .xlsx a director hands
// the board is the screen, to the cent, and a donor's name in it is a name, never a formula.
// For the six reports that open on a sentence of their own (Giving summary, Gave last year not
// this year, Gifts by fund, First-time donors, Monthly givers, Pledges outstanding), the screen's
// answer (GET /reports/open) and the Download (GET /reports/file.xlsx) are read back, and:
//   1. the file's total is the screen's figure, to the cent;
//   2. the second sheet (the gifts, people or pledges behind the totals) adds up to the first;
//   3. a donor named =1+1 comes back as those characters: a string cell, and no cell anywhere
//      in the workbook is a formula;
//   4. money is money ($, two decimals), a month is a date, the header row is frozen, and the
//      file's name has nothing a computer can't use in it;
//   5. the file goes to whoever may open the report, and nobody else (a saved report kept by its
//      owner is refused to a colleague, as its screen is).
//
// WHAT WOULD MAKE THIS FAIL (planted before it was trusted):
//   · a rounding error: reportFile.js valueCell writes money as Math.round(v) (whole dollars)
//     → "the file's total is the screen's" and "the second sheet adds up" go red;
//   · an unguarded name: reportFile.js textCell writes a text that starts like a formula as
//     { type: "Formula" } → "=1+1 comes back as those characters" goes red.
//
// It builds its own small organisation; no suite names the demo.
//   BASE=http://localhost:5601 node tests/reports8-file-foots.test.js
"use strict";
const bcrypt = require("bcryptjs");
const { ok, summary, q, closeDb, login, api, BASE } = require("./helpers");
const { civilYear, dayOffset } = require("./clock");
const { readXlsx, values } = require("./lib/readXlsx");

const ORG = "org_r8file";
const ADMIN = "director@r8file.local", STAFF = "staff@r8file.local";
const Y = civilYear();
const TODAY = dayOffset(0);
const FIRST = `${Y}-01-01`;   // the fiscal year starts in January here, so this is always on or before today
const cents = v => Math.round(Number(v) * 100);

async function clear(org) {
  const tables = (await q(`SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.table_name);
  for (let pass = 0; pass < 6; pass++) {
    for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [org]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [org]).then(() => true).catch(() => false)) break;
  }
}

async function build() {
  await clear(ORG);
  // A name with a slash and a colon: the file's name must lose them.
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,vocabulary_json)
           VALUES ($1,'Foot / Harbour: Youth','r8file',1,'active','team','America/New_York','{"fiscal_year_start_month":1}')`, [ORG]);
  const hash = bcrypt.hashSync("loadtest1234", 10);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_r8_admin',$1,$2,$3,'Dana Footer','admin'), ('u_r8_staff',$1,$4,$3,'Sam Staff','staff')`, [ORG, ADMIN, hash, STAFF]);
  await q(`INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ('ff_r8_gen',$1,'General',false), ('ff_r8_sch',$1,'Scholarships',true)`, [ORG]);
  const person = (id, name) => q(`INSERT INTO donors (id,org_id,name,email,kind,stage,created_by,created_by_name) VALUES ($1,$2,$3,$4,'individual','steward','system:test','test')`,
    [id, ORG, name, id + "@r8.test"]);
  await person("d_r8_ada", "Ada Pell");
  await person("d_r8_eq", "=1+1");            // gave last year only: on Gave last year, not this year
  await person("d_r8_at", "@Home Trust");     // gave last year only
  await person("d_r8_bo", "Bo Kim");          // first gift this year
  await person("d_r8_min", "-Minus Quill");   // gives this year
  let n = 0;
  const gift = (donor, amount, date, fund = null) => q(
    `INSERT INTO gifts (id,org_id,donor_id,amount,date,type,fund_id) VALUES ($1,$2,$3,$4,$5,'cash',$6)`, [`g_r8_${++n}`, ORG, donor, amount, date, fund]);
  // Last year: amounts with cents, so whole dollars would show.
  await gift("d_r8_ada", 80.45, `${Y - 1}-02-02`, "ff_r8_gen");
  await gift("d_r8_eq", 45.55, `${Y - 1}-03-03`);
  await gift("d_r8_at", 1000.27, `${Y - 1}-04-04`, "ff_r8_sch");
  await gift("d_r8_min", 12.12, `${Y - 1}-05-05`);
  // This year.
  await gift("d_r8_ada", 120.10, FIRST, "ff_r8_gen");
  await gift("d_r8_ada", -20.03, FIRST, "ff_r8_gen");   // a refund
  await gift("d_r8_bo", 300.33, TODAY, "ff_r8_sch");
  await gift("d_r8_min", 19.99, TODAY);
  await q(`UPDATE donors d SET total_giving = COALESCE((SELECT SUM(amount) FROM gifts g WHERE g.org_id=d.org_id AND g.donor_id=d.id),0),
                               gift_count = (SELECT COUNT(*) FROM gifts g WHERE g.org_id=d.org_id AND g.donor_id=d.id),
                               last_gift_date = (SELECT MAX(date) FROM gifts g WHERE g.org_id=d.org_id AND g.donor_id=d.id),
                               first_gift_date = (SELECT MIN(date) FROM gifts g WHERE g.org_id=d.org_id AND g.donor_id=d.id)
            WHERE org_id=$1`, [ORG]).catch(async () => {
    await q(`UPDATE donors d SET total_giving = COALESCE((SELECT SUM(amount) FROM gifts g WHERE g.org_id=d.org_id AND g.donor_id=d.id),0) WHERE org_id=$1`, [ORG]);
  });
  // Monthly givers: one charging, one past due (the =1+1 donor).
  await q(`INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,amount,interval,status,created_at)
           VALUES ('rs_r8_1',$1,'d_r8_ada','sub_r8_1',25.25,'month','active',NOW()), ('rs_r8_2',$1,'d_r8_eq','sub_r8_2',10.50,'month','past_due',NOW())`, [ORG]);
  // Pledges: one open with some still to come.
  await q(`INSERT INTO pledges (id,org_id,donor_id,amount,due_date,status,created_by,created_by_name) VALUES ('pl_r8_1',$1,'d_r8_bo',500.55,$2,'open','system:test','test')`, [ORG, `${Y + 1}-06-30`]);
  // A saved report the admin keeps to herself.
  await q(`INSERT INTO saved_reports (id,org_id,name,definition,shared,owner_id,owner_name,created_by,created_by_name)
           VALUES ('rpt_r8_private',$1,'Private list',$2,false,'u_r8_admin','Dana Footer','u_r8_admin','Dana Footer')`,
    [ORG, JSON.stringify({ entity: "people", columns: ["name"], filter: { op: "and", rules: [] } })]);
}

async function file(path, tok) {
  const r = await fetch(BASE + path, { headers: { Authorization: "Bearer " + tok } });
  const buf = Buffer.from(await r.arrayBuffer());
  return { status: r.status, type: r.headers.get("content-type") || "", name: ((r.headers.get("content-disposition") || "").match(/filename="([^"]+)"/) || [])[1] || "", buf };
}
const figs = parts => (parts || []).filter(p => p && p.fig).map(p => p.fig);
// The Summary sheet's row whose first cell reads `label`.
const rowOf = (sheet, label) => values(sheet).find(r => r && r[0] === label) || null;
// The second sheet's body: under its header, above its total row.
function body(sheet) {
  const v = values(sheet);
  const end = v.findIndex((r, i) => i > 0 && r && typeof r[0] === "string" && /^Total, /.test(r[0]));
  return { header: v[0], rows: v.slice(1, end), total: v[end] };
}
const colSum = (b, label) => { const i = b.header.indexOf(label); return b.rows.reduce((s, r) => s + cents(r[i] || 0), 0); };

(async () => {
  console.log("reports8-file-foots");
  await build();
  const tok = await login(ADMIN, "loadtest1234");
  const staff = await login(STAFF, "loadtest1234");
  ok("fixture logins", !!tok && !!staff);
  const fy = "yearMode=fiscal";   // the current fiscal year, as the screen first asks it
  const REPORTS = [
    { id: "giving-summary", qs: fy, check: (o, w) => {
      const [total] = figs(o.answer);
      const sum = w.sheet("Summary"), behind = body(w.sheet("Every gift"));
      const foot = rowOf(sum, o.total.month);
      return [
        ["the sentence's total is the table's last row", cents(o.total.total) === cents(total.value), { sentence: total.value, table: o.total.total }],
        ["the file's total is the screen's", foot && cents(foot[2]) === cents(total.value), { file: foot, screen: total.value }],
        ["the second sheet adds up to the first", colSum(behind, "Amount") === cents(total.value) && cents(behind.total[2]) === cents(total.value), { rows: colSum(behind, "Amount"), total: behind.total }],
        ["a month is a date, written in words", (() => { const c = sum.rows[5] && sum.rows[5][0]; return !!c && c.t === "d" && /mmmm/.test(c.fmt); })(), sum.rows[5] && sum.rows[5][0]],
        ["money has a $ and two decimals", (() => { const c = sum.rows[5] && sum.rows[5][2]; return !!c && c.t === "n" && /\$/.test(c.fmt) && /0\.00/.test(c.fmt); })(), sum.rows[5] && sum.rows[5][2]],
        ["the header row is frozen", sum.frozen === 5, sum.frozen],
      ];
    } },
    { id: "lybunt", qs: fy, check: (o, w) => {
      const [people, money] = figs(o.answer);
      const sum = w.sheet("Summary"), behind = body(w.sheet("Every person"));
      return [
        ["the file's people are the screen's", rowOf(sum, "People") && rowOf(sum, "People")[1] === people.value, { file: rowOf(sum, "People"), screen: people.value }],
        ["the file's total is the screen's", cents((rowOf(sum, "What they gave last year") || [])[1]) === cents(money.value), { file: rowOf(sum, "What they gave last year"), screen: money.value }],
        ["the second sheet adds up to the first", behind.rows.length === people.value && colSum(behind, "Gave last year") === cents(money.value), { rows: behind.rows.length, sum: colSum(behind, "Gave last year") }],
        ["a donor named =1+1 comes back as those characters", (() => {
          const cell = w.sheet("Every person").rows.flat().find(c => c && c.v === "=1+1");
          return !!cell && cell.t === "s" && cell.f === undefined;
        })(), w.sheet("Every person").rows.flat().filter(c => c && /1\+1/.test(String(c.v)))],
        ["…and @Home Trust as those characters too", w.sheet("Every person").rows.flat().some(c => c && c.v === "@Home Trust" && c.t === "s"), null],
      ];
    } },
    { id: "by-group", qs: `groupBy=funds&${fy}`, check: (o, w) => {
      const [total] = figs(o.answer);
      const sum = w.sheet("Summary"), behind = body(w.sheet("Every gift"));
      const foot = rowOf(sum, "Total");
      return [
        ["the file's total is the screen's", foot && cents(foot[2]) === cents(total.value), { file: foot, screen: total.value }],
        ["the second sheet adds up to the first", colSum(behind, "Amount") === cents(total.value), { rows: colSum(behind, "Amount"), screen: total.value }],
      ];
    } },
    { id: "std:first-time", qs: "", check: (o, w) => {
      const [n] = figs(o.answer);
      const behind = body(w.sheet("Every person"));
      return [
        ["the file's count is the screen's", (rowOf(w.sheet("Summary"), "Count") || [])[1] === n.value, { file: rowOf(w.sheet("Summary"), "Count"), screen: n.value }],
        ["the second sheet adds up to the first", behind.rows.length === n.value, { rows: behind.rows.length }],
      ];
    } },
    { id: "std:monthly-givers", qs: "", check: (o, w) => {
      const [n, money] = figs(o.answer);
      const behind = body(w.sheet("Every monthly gift"));
      return [
        ["the file's total is the screen's", cents((rowOf(w.sheet("Summary"), "A month") || [])[1]) === cents(money.value) && (rowOf(w.sheet("Summary"), "Count") || [])[1] === n.value,
          { file: [rowOf(w.sheet("Summary"), "Count"), rowOf(w.sheet("Summary"), "A month")], screen: [n.value, money.value] }],
        ["the second sheet adds up to the first", behind.rows.length === n.value && colSum(behind, "A month") === cents(money.value), { rows: behind.rows.length, sum: colSum(behind, "A month") }],
      ];
    } },
    { id: "std:pledges-outstanding", qs: "", check: (o, w) => {
      const [money] = figs(o.answer);
      const behind = body(w.sheet("Every pledge"));
      return [
        ["the file's total is the screen's", cents((rowOf(w.sheet("Summary"), "Still to come") || [])[1]) === cents(money.value), { file: rowOf(w.sheet("Summary"), "Still to come"), screen: money.value }],
        ["the second sheet adds up to the first", colSum(behind, "Still to come") === cents(money.value), { sum: colSum(behind, "Still to come") }],
      ];
    } },
  ];

  for (const R of REPORTS) {
    const amp = R.qs ? "&" + R.qs : "";
    const o = await api("GET", `/reports/open?id=${encodeURIComponent(R.id)}${amp}`, tok);
    ok(`${R.id}: the screen opens on a sentence with figures`, o.status === 200 && figs(o.body && o.body.answer).length > 0, { status: o.status, answer: o.body && o.body.answer });
    if (o.status !== 200 || !o.body.answer) continue;
    const f = await file(`/reports/file.xlsx?id=${encodeURIComponent(R.id)}${amp}`, tok);
    const isXlsx = f.status === 200 && /spreadsheetml/.test(f.type) && f.buf.slice(0, 2).toString() === "PK";
    ok(`${R.id}: the Download is a real .xlsx`, isXlsx, { status: f.status, type: f.type });
    if (!isXlsx) continue;
    const w = readXlsx(f.buf);
    ok(`${R.id}: three sheets, Summary first and What this means last`, w.sheets.length === 3 && w.sheets[0].name === "Summary" && w.sheets[2].name === "What this means", w.sheets.map(s => s.name));
    ok(`${R.id}: the Summary names the org, the report and who made it`, (() => { const v = values(w.sheet("Summary")); return v[0][0] === "FOOT / HARBOUR: YOUTH" && v[1][0] === o.body.title && !!v[2][0] && /^Made by Dana Footer on /.test(v[3][0]); })(), values(w.sheet("Summary")).slice(0, 4));
    ok(`${R.id}: no cell in the workbook is a formula`, w.sheets.every(s => !/<f[\s>/]/.test(s.xml)), w.sheets.filter(s => /<f[\s>/]/.test(s.xml)).map(s => s.name));
    ok(`${R.id}: the file's name has nothing a computer can't use and its dates are words (${f.name})`, !!f.name && !/[\\/:*?"<>|]/.test(f.name) && !/\d{4}-\d{2}/.test(f.name) /* dates in words, never 2026-12-23 */ && f.name.startsWith("Foot Harbour Youth - ") && f.name.endsWith(".xlsx"), f.name);
    for (const [label, pass, info] of R.check(o.body, w)) ok(`${R.id}: ${label}`, pass, info);
  }
  // The file is named for the year the screen names (orgTime.orgReportYear), and the screen hands the same name.
  const gsOpen = (await api("GET", `/reports/open?id=giving-summary&${fy}`, tok)).body;
  const gsName = (await file(`/reports/file.xlsx?id=giving-summary&${fy}`, tok)).name;
  ok(`the giving summary's file is named for its year (${gsName})`, gsName === `Foot Harbour Youth - Giving summary - FY ${Y} to date.xlsx` /* FIX-211: the year its dates are in, never the picker's number */ && gsOpen.files.xlsx === gsName, { gsName, screen: gsOpen.files });

  // The file goes to whoever may open the report, and nobody else.
  const mine = await file("/reports/file.xlsx?id=rpt_r8_private", tok);
  const theirs = await file("/reports/file.xlsx?id=rpt_r8_private", staff);
  ok("a saved report's file goes to its owner", mine.status === 200, mine.status);
  ok("…and is refused to a colleague it is not shared with, as its screen is", theirs.status === 404 && (await api("GET", "/saved-reports/rpt_r8_private/run", staff)).status === 404, theirs.status);
  const none = await fetch(BASE + "/reports/file.xlsx?id=giving-summary");
  ok("nobody signed out gets a file", none.status === 401, none.status);

  // Print: one PDF, the same report.
  const pdf = await file(`/reports/file.pdf?id=giving-summary&${fy}`, tok);
  ok("Print is one PDF", pdf.status === 200 && /application\/pdf/.test(pdf.type) && pdf.buf.slice(0, 5).toString() === "%PDF-" && pdf.name === gsName.replace(/\.xlsx$/, ".pdf"), { status: pdf.status, name: pdf.name });

  await clear(ORG);
  summary();
  await closeDb();
})().catch(async e => { console.error(e); ok("the suite ran", false, e.message); summary(); await closeDb().catch(() => {}); });
