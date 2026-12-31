// tests/lib/fix243Checks.js · FIX-243, run by tests/reports5-import.test.js.
//
//   §fy        "FY2024" in a cell, a heading, a file's name or under "Fiscal Year" is the organization's own year; the days
//              the preview shows are the days saved; a plain year and a January organization stay January to December.
//   §check     a LYBUNT for FY2024 is set beside July to June, not January to December.
//   §old       one saved as January to December before this is said, never moved; taking it off takes its totals too.
//   §pack      a schedule on a private dashboard goes out, once, on its day; a deleted dashboard sends nothing and says so.
//   §pledge    Pledges outstanding shows the first payment not in yet, on the screen and in the file.
//   §grants    a deadline that went by is on the Fundraising dashboard, before the ones ahead, and opens.
//
// WHAT WOULD MAKE IT FAIL (each planted): fiscalSpan ignoring the start month; the run asking for the dashboard as nobody;
// the empty link read as the default pack; due_date read off the pledge; grantWin starting today.
"use strict";
const { settled } = require("./settledAnswer");   // a stored report is read once it says it is current
const http = require("http");
const bcrypt = require("bcryptjs");
const { ok, q, login, api } = require("../helpers");
const FS = require("../../server/figures");
const O = require("../../server/reports/oldReports");
const { dayOffset, civilYear } = require("../clock");
const { readXlsx } = require("./readXlsx");

const JULY = "org_r5july", JAN = "org_r5jan";
const url = t => "data:text/csv;base64," + Buffer.from(t).toString("base64");
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function makeOrg(clear, id, start) {
  await clear(id);
  const slug = id.slice(4);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,vocabulary_json,created_at,onboarded_at,emails_enabled,staff_mail_enabled) VALUES ($1,'Saltmarsh Youth Arts',$2,1,'active','team','America/New_York',$3,NOW() - INTERVAL '400 days',NOW(),true,true)`,
    [id, slug, JSON.stringify({ fiscal_year_start_month: start })]);
  for (const [who, name] of [["dana", "Dana Importer"], ["omar", "Omar Other"]])
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,$5,'admin')`, [`u_${slug}_${who}`, id, `${who}@${slug}.local`, bcrypt.hashSync("loadtest1234", 10), name]);
  return { id, slug, dana: await login(`dana@${slug}.local`), omar: await login(`omar@${slug}.local`) };
}
// Read, preview and save one file the way the wizard does. → what each step said, and what is on file.
async function bringIn(o, fileName, text, more = {}) {
  const f = { fileName, file: url(text) }, read = (await api("POST", "/old-reports/read", o.dana, f)).body, p = read.period || {};
  const prev = (await api("POST", "/old-reports/preview", o.dana, { table: read.table, mapping: read.mapping, periodFrom: p.from, periodTo: p.to })).body;
  const b = (await api("POST", "/old-reports/batches", o.dana, {})).body.id;
  const put = (await api("POST", `/old-reports/batches/${b}/files`, o.dana, { ...f, kind: read.kind, system: read.system, mapping: read.mapping, periodFrom: p.from, periodTo: p.to, pull: true, ...more })).body;
  const saved = await q(`SELECT period_from AS "from", period_to AS "to", amount::float8 AS amount FROM historical_totals WHERE sheet_id=$1 ORDER BY 1,3`, [put.sheetId]);
  return { read, prev, put, saved, batch: b, sheet: put.sheetId };
}
const spans = rows => (rows || []).map(r => `${r.from}..${r.to}`).sort();

async function run({ clear }) {
  const o = await makeOrg(clear, JULY, 7), jan = await makeOrg(clear, JAN, 1);
  const FY23 = "2022-07-01..2023-06-30", FY24 = "2023-07-01..2024-06-30";

  // ── §fy ──────────────────────────────────────────────────────────────────
  const csv = "Fiscal Year,Total Giving,Gifts\nFY2023,52000,120\nFY2024,61000,140\nTotal,113000,260\n";
  const s = await bringIn(o, "Giving summary.csv", csv);
  ok("§fy lines FY2023 and FY2024 are July to June", eq(spans(s.saved), [FY23, FY24]), s.saved);
  ok("§fy the days the preview shows are the days saved", eq(spans(s.prev.rows), spans(s.saved)) && eq((s.prev.rows || []).map(r => r.days), ["Jul 1, 2022 to Jun 30, 2023", "Jul 1, 2023 to Jun 30, 2024"]), s.prev.rows);
  ok("§fy the totals still foot to the file", s.put.totals && s.put.totals.cents === 11300000 && s.put.totals.footsToFile === true, s.put.totals);
  const g = (await settled(() => api("GET", "/reports/giving-summary?year=2024&yearMode=fiscal", o.dana))).body;
  const had = g.importedThisPeriod || {};
  ok("§fy the giving summary for that fiscal year shows it, labelled as from the old system", had.value === 61000 && had.label === "From your old system", had);
  ok("§fy ...and its figure opens rows that foot", had.source && (await FS.footCheck(o.id, had.source)).foots, had.source);
  for (const [name, text, want, why] of [
    ["Giving.csv", "Year,Total Giving\nFY 23,1\nFY'24,2\n", [FY23, FY24], "FY 23 and FY'24, two digits, in a cell"],
    ["Giving.csv", "Fiscal Year,Total Giving\n2023,1\n2023-24,2\n", [FY23, FY24], "2023 and 2023-24 under a Fiscal Year heading"],
    ["Board.csv", "Measure,FY2023,FY24\nTotal raised,1,2\n", [FY23, FY24], "years across the top"],
    ["Giving.csv", "Year,Total Giving\nFY2023-24,1\n", [FY24], "FY2023-24 names two years: the later one"],
    ["Giving FY2024.csv", "Fund,Amount\nBoats,900\n", [FY24], "the file's name, for lines with no year"],
    ["Giving.csv", "Year,Total Giving\n2023,1\n2024,2\n", ["2023-01-01..2023-12-31", "2024-01-01..2024-12-31"], "a plain year stays January to December"],
    ["Board.csv", "Measure,2023\nTotal raised,1\n", ["2023-01-01..2023-12-31"], "a plain year across the top too"],
  ]) {
    const r = await bringIn(o, name, text, { kind: "giving_summary" });
    ok(`§fy ${why}`, eq(spans(r.saved), want) && eq(spans(r.prev.rows), want), { saved: r.saved, prev: r.prev.rows });
    await api("POST", `/old-reports/batches/${r.batch}/undo`, o.dana, {});
  }
  const covers = async (org, name) => { const p = (await api("POST", "/old-reports/read", org.dana, { fileName: name, file: url("Name,Email,Last Year Giving\nAda Lane,ada@fleet.invalid,500\n") })).body.period; return p && [p.label, p.days]; };
  for (const [name, want] of [["LYBUNT FY2024.csv", ["FY2024", "Jul 1, 2023 to Jun 30, 2024"]], ["Giving summary fy24 final.csv", ["FY2024", "Jul 1, 2023 to Jun 30, 2024"]],
    ["Giving FY2024-25.csv", ["FY2025", "Jul 1, 2024 to Jun 30, 2025"]], ["Board report, fiscal 2023.csv", ["FY2023", "Jul 1, 2022 to Jun 30, 2023"]],
    ["Giving 2023-2024 fiscal year.csv", ["FY2024", "Jul 1, 2023 to Jun 30, 2024"]], ["2023-24 fiscal giving.csv", ["FY2024", "Jul 1, 2023 to Jun 30, 2024"]],
    ["Fiscal Year Report 2023-2024.csv", ["FY2024", "Jul 1, 2023 to Jun 30, 2024"]], ["FY 2023 to 2024.csv", ["FY2024", "Jul 1, 2023 to Jun 30, 2024"]],
    ["FYE 06-30-2024 giving.csv", ["FY2024", "Jul 1, 2023 to Jun 30, 2024"]], ["FYE 6.30.24.csv", ["FY2024", "Jul 1, 2023 to Jun 30, 2024"]],
    ["Giving FY2024 exported 2025-01-03.csv", ["FY2024", "Jul 1, 2023 to Jun 30, 2024"]],
    ["2024 fiscal sponsor report.csv", ["2024", "Jan 1, 2024 to Dec 31, 2024"]], ["2024 fiscal agent.csv", ["2024", "Jan 1, 2024 to Dec 31, 2024"]],
    ["FY22 to FY24.csv", ["FY2024", "Jul 1, 2023 to Jun 30, 2024"]],
    ["lybunt-2024.csv", ["2024", "Jan 1, 2024 to Dec 31, 2024"]], ["notify24.csv", null]]) {
    const got = await covers(o, name);
    ok(`§fy "${name}" covers ${want ? want.join(", ") : "no year it can name"}`, eq(got, want), got);
  }
  const j = await bringIn(jan, "Giving summary.csv", csv);
  ok("§fy in an organization on the calendar year, FY2024 is 2024", eq(spans(j.saved), ["2023-01-01..2023-12-31", "2024-01-01..2024-12-31"]) && eq(await covers(jan, "LYBUNT FY2024.csv"), ["FY2024", "Jan 1, 2024 to Dec 31, 2024"]), j.saved);

  // ── §check ───────────────────────────────────────────────────────────────
  // Ada gave in October 2022 (FY2023) and October 2024 (FY2025): on the FY2024 LYBUNT, and not on calendar 2024's.
  // Ben gave in May 2023 and May 2024: not on FY2024's. Cal's one gift, November 2023, is in FY2024.
  for (const [id, name, days] of [["ada", "Ada Lane", ["2022-10-05", "2024-10-05"]], ["ben", "Ben Moss", ["2023-05-05", "2024-05-05"]], ["cal", "Cal Reed", ["2023-11-05"]]]) {
    await q(`INSERT INTO donors (id,org_id,name,email,kind,stage,created_by,created_by_name) VALUES ($1,$2,$3,$4,'individual','steward','system:test','test')`, [`d_r5j_${id}`, o.id, name, `${id}@fleet.invalid`]);
    for (const [i, d] of days.entries()) await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,100,$4,'cash','system:test','test')`, [`g_r5j_${id}${i}`, o.id, `d_r5j_${id}`, d]);
  }
  const lyb = await bringIn(o, "LYBUNT FY2024.csv", "Name,Email,Last Year Giving\nAda Lane,ada@fleet.invalid,100\n");
  const chk = (await api("GET", `/old-reports/${lyb.sheet}/check`, o.dana)).body.check || {};
  ok("§check a LYBUNT for FY2024 is set beside July to June, and the year before that", chk.status === "matches" && eq(spans(chk.periods), [FY24]), chk);
  ok("§check ...and says those days", /for Jul 1, 2023 to Jun 30, 2024, person for person/.test(chk.sentence || ""), chk.sentence);
  const off = await bringIn(o, "LYBUNT FY2024 b.csv", "Name,Email,Last Year Giving\nBen Moss,ben@fleet.invalid,100\n");
  const why = (((await api("GET", `/old-reports/${off.sheet}/check`, o.dana)).body.check || {}).list || {}).onlyReport || [];
  ok("§check a person who shouldn't be on it is told why, in those days", why.length === 1 && why[0].why === "Steward has $100 from them between Jul 1, 2023 and Jun 30, 2024, so they are not on Steward's list.", why);

  // ── §old ─────────────────────────────────────────────────────────────────
  const line = async (id, org = o) => ((await api("GET", "/old-reports", org.dana)).body.reports || []).find(r => r.id === id) || {};
  ok("§old a report saved in its own fiscal year has no line", !(await line(s.sheet)).savedAsCalendar, await line(s.sheet));
  await q(`UPDATE historical_totals SET period_from = LEFT(period_to, 4) || '-01-01', period_to = LEFT(period_to, 4) || '-12-31' WHERE sheet_id=$1`, [s.sheet]);   // as it was saved before
  const asBefore = id => q(`UPDATE stored_sheets SET mapping = mapping - 'daysRead' WHERE id=$1`, [id]);
  await asBefore(s.sheet);
  const before = await q(`SELECT id, period_from, period_to, amount FROM historical_totals WHERE sheet_id=$1 ORDER BY id`, [s.sheet]);
  ok("§old one saved as January to December says so", (await line(s.sheet)).savedAsCalendar === "This says FY2023 and FY2024 and was saved as January to December. Take it out and bring it in again to put it in your fiscal year.", (await line(s.sheet)).savedAsCalendar);
  ok("§old ...and looking moves nothing", eq(before, await q(`SELECT id, period_from, period_to, amount FROM historical_totals WHERE sheet_id=$1 ORDER BY id`, [s.sheet])));
  // The line goes away: a file whose own lines are plain years, and days she typed herself, would be saved the same again.
  const plainIn = await bringIn(o, "Giving FY2024.csv", "Year,Total Giving\n2023,1\n2024,2\n");
  const typed = await bringIn(o, "Fund giving FY2024.csv", "Fund,Amount\nBoats,900\n", { kind: "by_fund", periodFrom: "2024-01-01", periodTo: "2024-12-31" });
  ok("§old a file named FY2024 whose lines are plain years, or whose days she typed, isn't told to come in again",
    eq(spans(plainIn.saved), ["2023-01-01..2023-12-31", "2024-01-01..2024-12-31"]) && !(await line(plainIn.sheet)).savedAsCalendar && eq(spans(typed.saved), ["2024-01-01..2024-12-31"]) && !(await line(typed.sheet)).savedAsCalendar, [await line(plainIn.sheet), await line(typed.sheet)]);
  await asBefore(plainIn.sheet); await asBefore(typed.sheet);
  ok("§old ...kept before this build, only the one that would change is", !(await line(plainIn.sheet)).savedAsCalendar && /^This says FY2024 and was saved/.test((await line(typed.sheet)).savedAsCalendar || ""), [await line(plainIn.sheet), await line(typed.sheet)]);
  for (const b of [plainIn, typed]) await api("POST", `/old-reports/batches/${b.batch}/undo`, o.dana, {});
  // "2023-24" was kept as January to December 2023: it is told too, and which year it was kept as. A sponsor's report isn't.
  for (const [name, want] of [["Giving FY2023-24.csv", "2023"], ["2023-2024 fiscal year.csv", "2023"], ["2024 fiscal sponsor report.csv", null]]) {
    const r = await bringIn(o, name, "Fund,Amount\nBoats,900\nSails,900\n", { kind: "by_fund" }), y = want || "2024";
    await q(`UPDATE historical_totals SET period_from=$2, period_to=$3 WHERE sheet_id=$1`, [r.sheet, `${y}-01-01`, `${y}-12-31`]);
    await q(`UPDATE stored_sheets SET period_from=$2, period_to=$3 WHERE id=$1`, [r.sheet, `${y}-01-01`, `${y}-12-31`]);
    await asBefore(r.sheet);
    const pulled = (await line(r.sheet)).savedAsCalendar;
    await q(`DELETE FROM historical_totals WHERE sheet_id=$1`, [r.sheet]);
    const file = (await line(r.sheet)).savedAsCalendar, says = want ? `This says FY2024 and was saved as January to December ${want}. Take it out and bring it in again to put it in your fiscal year.` : null;
    ok(`§old "${name}" kept as ${y} ${want ? "is told, naming the year it was kept as" : "is right, and isn't told anything"}, with its numbers in or only the file`, pulled === says && file === says, [pulled, file]);
    await api("POST", `/old-reports/batches/${r.batch}/undo`, o.dana, {});
  }
  ok("§old an organization on the calendar year has no line", !(await line(j.sheet, jan)).savedAsCalendar);
  const cal = async () => ((await settled(() => api("GET", "/reports/giving-summary?year=2024&yearMode=calendar", o.dana))).body.importedThisPeriod || {}).value || 0;
  ok("§old it stands under the calendar year until it is taken out", (await cal()) === 61000, await cal());
  await api("POST", `/sheets/${s.sheet}/remove`, o.dana, {});
  ok("§old taking it out takes its totals with it", (await cal()) === 0, await cal());
  await api("POST", `/sheets/${s.sheet}/restore`, o.dana, {});
  ok("§old Undo brings them back", (await cal()) === 61000, await cal());
  await api("POST", `/sheets/${s.sheet}/remove`, o.dana, {});
  const re = await bringIn(o, "Giving summary.csv", csv);
  const fy = ((await settled(() => api("GET", "/reports/giving-summary?year=2024&yearMode=fiscal", o.dana))).body.importedThisPeriod || {}).value;
  ok("§old brought in again it is in the fiscal year, once", eq(spans(re.saved), [FY23, FY24]) && fy === 61000 && (await cal()) === 0, { fy, cal: await cal() });
  const all = await FS.figureValue(o.id, { key: "historical-totals", params: { from: "2022-01-01", to: "2025-12-31", giving: true } });
  ok("§old no double: the old totals add up to the file's", all.value === 113000, all);

  // ── §pack ────────────────────────────────────────────────────────────────
  const mails = [], sink = http.createServer((rq, rs) => { let b = ""; rq.on("data", c => { b += c; }); rq.on("end", () => { try { mails.push(JSON.parse(b)); } catch { /* not mail */ } rs.setHeader("content-type", "application/json"); rs.end('{"id":"re_f243"}'); }); });
  await new Promise(r => sink.listen(Number(process.env.SINK_PORT || 5602), r));
  try {
    await q(`UPDATE orgs SET board_pack_emails='["jonathan@stewardapp.dev"]' WHERE id=$1`, [o.id]);
    const dash = async (who, name, shared = false) => (await api("POST", "/saved-dashboards", who, { name, tiles: [{ kind: "figure", source: "gifts" }], filters: {}, shared })).body.id;
    const put = (who, dashboardId, more = {}) => api("PUT", "/board-pack/schedule", who, { frequency: "monthly", dayOfMonth: 5, enabled: true, dashboardId, ...more });
    const go = today => api("POST", "/board-pack/schedule/run", o.dana, { today }).then(r => r.body);
    const sch = async who => (await api("GET", "/board-pack/schedule", who || o.dana)).body.schedule || {};
    const Y = civilYear() + 1, mine = await dash(o.dana, "Dana's own board page");
    ok("§pack another admin's private dashboard is refused at the save", (await put(o.omar, mine)).status === 400);
    ok("§pack her own private dashboard is taken", (await put(o.dana, mine)).status < 300);
    ok("§pack a schedule that never went out doesn't go the moment this lands, only on its day", (await go(`${Y}-03-04`)).reason === "not the day" && !mails.length, mails.length);
    const one = await go(`${Y}-03-05`);
    ok("§pack on its day the pack goes out, from her dashboard, to the staff list and nobody else", one.sent === 1 && mails.length === 1 && eq([].concat(mails[0].to), ["jonathan@stewardapp.dev"]) && /Dana's own board page/.test(mails[0].subject), { one, to: mails.map(m => [m.to, m.subject]) });
    ok("§pack ...and once: nothing for the months it missed", (await go(`${Y}-03-05`)).sent === 0 && mails.length === 1, mails.length);
    const theirs = await sch(o.omar);
    ok("§pack another admin is told whose private dashboard it is, and nothing more", theirs.privateTo === "Dana Importer" && !JSON.stringify(theirs).includes("board page"), theirs);
    const t = await api("POST", "/board-pack/schedule/test", o.omar, {});
    ok("§pack ...can't have it sent to them as a test", t.status === 400 && /private dashboard that only Dana Importer can open/.test(t.body.error || "") && mails.length === 1, t.body);
    ok("§pack ...can't keep it going by saving it", (await put(o.omar, mine)).status === 400);
    ok("§pack ...and can turn it off", (await put(o.omar, mine, { enabled: false })).status === 200 && (await sch()).enabled === false && (await sch()).dashboardId === mine, await sch());
    await put(o.dana, mine);
    const del = (await api("DELETE", `/saved-dashboards/${mine}`, o.dana)).body;
    const GONE = "The dashboard this schedule used isn't there any more, so nothing will go out. Pick another.";
    await q(`DELETE FROM board_pack_sends WHERE org_id=$1`, [o.id]);
    ok("§pack the dashboard deleted: the schedule says nothing will go out", (await sch()).dashboardGone === GONE, await sch());
    const none = await go(`${Y}-03-05`);
    ok("§pack ...and nothing does, not the default pack either", none.sent === 0 && none.reason === "dashboard gone" && mails.length === 1, { none, mails: mails.length });
    ok("§pack ...nor as a test", (await api("POST", "/board-pack/schedule/test", o.dana, {})).body.error === GONE && mails.length === 1);
    ok("§pack ...turning it off and on again doesn't quietly pick the default", (await put(o.dana, "gone", { enabled: false })).status === 200 && (await put(o.dana, "gone")).status === 400 && (await sch()).dashboardGone === GONE, await sch());
    await put(o.dana, "gone", { enabled: false });
    await api("POST", `/deleted-records/${del.undoId}/restore`, o.dana, {});
    ok("§pack Undo of the delete puts the schedule back on it", (await sch()).dashboardId === mine && !(await sch()).dashboardGone, await sch());
    await put(o.dana, mine);
    const again = (await api("DELETE", `/saved-dashboards/${mine}`, o.dana)).body;
    await put(o.omar, null);
    await api("POST", `/deleted-records/${again.undoId}/restore`, o.dana, {});
    ok("§pack ...but not over the pack another admin picked since: the board never gets a page nobody chose", (await sch()).dashboardId === null && !(await sch()).dashboardGone, await sch());
    await put(o.dana, mine);
    await api("DELETE", `/saved-dashboards/${mine}`, o.dana);
    ok("§pack picking the default pack is a pick: it goes", (await put(o.dana, null)).status === 200 && !(await sch()).dashboardGone && (await go(`${Y}-03-05`)).sent === 1 && mails.length === 2, await sch());
    await q(`DELETE FROM board_pack_sends WHERE org_id=$1`, [o.id]);
    const shared = await dash(o.omar, "Shared page", true);
    ok("§pack a shared dashboard still goes", (await put(o.dana, shared)).status === 200 && (await go(`${Y}-04-05`)).sent === 1 && /Shared page/.test(mails[2].subject), mails.map(m => m.subject));
    ok("§pack a schedule in one organization never finds another's dashboard", (await api("PUT", "/board-pack/schedule", jan.dana, { frequency: "monthly", dayOfMonth: 5, enabled: false, dashboardId: shared })).status === 400);
  } finally { await new Promise(r => sink.close(r)); }

  // ── §pledge ──────────────────────────────────────────────────────────────
  const day = dayOffset;
  const pledge = async (who, body) => { const r = (await api("POST", `/donors/d_r5j_${who}/pledges`, o.dana, body)).body; return r.id || (r.pledge || {}).id; };
  const many = await pledge("ada", { amount: "1200", dueDate: day(-60), frequency: "monthly", installmentCount: 12 });
  for (const k of [-60, -30]) await api("POST", "/donors/d_r5j_ada/gifts", o.dana, { amount: "100", date: day(k), type: "Check", pledgeId: many });
  const plain = day(200);
  await pledge("ben", { amount: "500", dueDate: plain });
  const third = (await q(`SELECT LEFT(due_date::text, 10) AS d FROM pledge_installments WHERE pledge_id=$1 ORDER BY seq`, [many]))[2].d;
  const rep = (await api("GET", "/saved-reports/std:pledges-outstanding/run", o.dana)).body;
  const key = ((rep.columns || []).find(c => c.label === "Next due") || {}).key;
  ok("§pledge two of twelve paid: Next due is the third payment's day", !!key && ((rep.rows || []).find(r => r._pid === "d_r5j_ada") || {})[key] === third, { third, columns: rep.columns, rows: rep.rows });
  ok("§pledge with no payments listed it is the pledge's own date, sorted after it", !!key && eq((rep.rows || []).map(r => r[key]), [third, plain]), rep.rows);
  const x = await fetch(`${process.env.BASE || "http://localhost:5601"}/reports/file.xlsx?id=${encodeURIComponent("std:pledges-outstanding")}`, { headers: { authorization: "Bearer " + o.dana } });
  const sheet = (readXlsx(Buffer.from(await x.arrayBuffer())).sheets || []).find(w => w.name === "Every pledge") || { rows: [] };
  const txt = JSON.stringify(sheet.rows);
  ok("§pledge the file says the same", /Next due/.test(txt) && !/"Due"/.test(txt), sheet.rows.slice(0, 4));

  // ── §grants ──────────────────────────────────────────────────────────────
  for (const [funder, program, status, k] of [["Tidewell Fund", "Boats", "researching", -5], ["Harbor Trust", "Sails", "invited", 20], ["Sent Fund", "Oars", "submitted", -5], ["Won Fund", "Masts", "awarded", -5], ["Ancient Fund", "Ropes", "loi", -500]])
    await q(`INSERT INTO grants (id,org_id,funder,program,amount,status,deadline,created_by,created_by_name) VALUES ($1,$2,$3,$4,5000,$5,$6,'system:test','test')`, [`gr_r5j_${funder.slice(0, 3)}`, o.id, funder, program, status, day(k)]);
  const d = (await api("GET", "/dashboards/fundraising", o.dana)).body, card = (d.metrics || []).find(m => m.key === "grantDeadlines") || {};
  ok("§grants the deadline that passed is first, then the ones ahead; one sent in or won isn't called missed", eq((card.value || []).map(r => [r.label, !!r.passed]), [["Tidewell Fund · Boats", true], ["Harbor Trust · Sails", false]]), card.value);
  ok("§grants the sentence says one has passed", / 1 grant deadline has passed\. 1 grant deadline falls in the next ninety days\./.test((d.answer || {}).text || ""), (d.answer || {}).text);
  const fig = (((d.answer || {}).parts || []).find(p => p.figure && p.figure.key === "grantDeadlinePassedCount") || {}).figure;
  const foot = fig && await FS.footCheck(o.id, fig.source);
  ok("§grants ...and opens it", foot && foot.foots && foot.value === 1, foot);

  await clear(JULY); await clear(JAN);
}
module.exports = { run };
