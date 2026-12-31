// tests/lib/fix91Checks.js · FIX-91. HOME'S FIVE AND THE CALL LIST AGREE, AND A PLEDGE KEEPS ITS OWN DUE DATE.
//
//   onePick       run by tests/insights.test.js (§P91). Seven lapsed people; the deck's guess puts Cordelia ($450) last.
//   pledgeDates   run by tests/import-invariant.test.js (§C), into the database through both doors that read a pledge's dates.
//
// RED ON MAIN (cbd52b898), each run there: Cordelia leads the Call List and is not in Home's five; neither screen says why; a
// pledge with a Pledge Date and a Due Date is due on its Pledge Date; one with only a Pledge Date is due that day.
"use strict";
const { dayOffset, testNow } = require("../clock");
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function onePick({ ok, api, q, freshOrg }) {
  const ORG = "org_f91pick", tok = await freshOrg(ORG, "One Pick (test)"), P = {}, U = (await q(`SELECT id FROM users WHERE org_id=$1`, [ORG]))[0].id;
  const person = async (key, name, gifts, phone = "555-0190") => {
    const id = P[key] = `${ORG}_${key}`;
    await q(`INSERT INTO donors (id,org_id,name,email,phone,created_at) VALUES ($1,$2,$3,$4,$5,NOW() - INTERVAL '3000 days')`, [id, ORG, name, `${key}@f91.test`, phone]);
    for (const [days, amount] of gifts) await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,thanked_at,created_by) VALUES ($1,$2,$3,$4,$5,'one-time','check',$6,'system:test')`,
      [`g_${id}_${days}`, ORG, id, amount, dayOffset(-days), new Date(testNow()).toISOString()]);
  };
  // Her last year up to her last gift is $450; the deck's 12 months a year back holds $300 of it.
  await person("cordelia", "Cordelia Plum", [[450, 150], [600, 150], [750, 150], [900, 150]]);
  const REST = ["Alder Finch", "Bettina Crowe", "Caspian Holt", "Dorothea Vane", "Edmund Sallow", "Fern Whitlock"];
  for (const [i, n] of REST.entries()) await person(n.split(" ")[0].toLowerCase(), n, [425, 575, 725, 875].map(d => [d + i, 125 - i]));
  await person("recent", "Rowan Asher", [[5, 1]]);   // the file's newest gift, so the deck's years end 5 days ago
  await q(`UPDATE donors SET do_not_contact=true WHERE id=$1`, [P.recent]);
  await require("../../shared/numbers/donorTotals").recomputeStoredTotals(q, ORG, Object.values(P));
  const settled = async path => { let r; for (let i = 0; i < 40; i++) { r = await api("GET", path, tok); if (r.status !== 200 || !r.body.preparing) break; await new Promise(s => setTimeout(s, 1000)); } return r.body || {}; };
  const look = async () => { const h = await settled("/home/five"), c = await settled("/insights/call-list"); return { h, c, home: (h.open || []).map(r => r.donorId), list: (c.rows || []).map(r => r.donorId) }; };
  const ask = async text => ((await require("../fleet/lib/atlas").askAtlas(tok, text)).lines || []).map(l => l.line).join(" ");
  const names = L => ({ home: (L.h.open || []).map(r => [r.name, r.stakeCents]), list: (L.c.rows || []).map(r => r.name), says: [L.h.sentence, L.c.sentence] });

  const a = await look();
  ok("§P91 whoever has the most at stake is first in Home's five, though the deck's guess had them last", a.home.length === 5 && a.home[0] === P.cordelia && a.h.open[0].stakeCents === 45000, names(a));
  ok("§P91 Home's five are the first five of the Call List, in the same order, and it says it is in Home's order", a.home.length === 5 && same(a.list.slice(0, 5), a.home) && a.list.length === 7 && /Home's order/.test(a.c.sentence), names(a));
  const off = [];
  for (const r of a.h.open || []) {
    const s = r.stakeSource || {}, v = (await api("GET", `/figures/${s.key}/rows?${new URLSearchParams(s.params)}`, tok)).body || {};
    if (Math.round(Number(v.value) * 100) !== r.stakeCents || !r.stakeDefinition) off.push([r.name, r.stakeCents, v.value, r.stakeDefinition]);
  }
  ok("§P91 each stake opens rows that add up to it, and says what it counts", (a.h.open || []).length === 5 && off.length === 0, off);
  for (const t of ["Who should I call?", "Who should I call this week?", "Who should we call next?"]) { const l = await ask(t); ok(`§P91 Atlas, "${t}": Home's number 1`, l.startsWith("Call Cordelia Plum first today, Home's number 1."), l.slice(0, 300)); }
  await q(`UPDATE donors SET phone=NULL WHERE id=$1`, [P.cordelia]);
  const np = await ask("Who should I call today?");
  ok("§P91 ...and with no phone number on file it never says Call them", /^Start with Cordelia Plum/.test(np) && !/Call Cordelia/.test(np) && /No phone number/.test(np), np.slice(0, 300));
  await q(`UPDATE donors SET phone='555-0190' WHERE id=$1`, [P.cordelia]);

  // Not now on her: off both for the week. Then the same five as if chosen on Monday before she had the most at stake.
  await api("POST", "/home/five/start", tok, {});
  const row = (await settled("/home/five")).open.find(r => r.donorId === P.cordelia) || {};
  await api("POST", `/home/five/${row.id}/skip`, tok, { why: "not_now" });
  const b = await look();
  ok("§P91 Not now takes somebody off both, and the Call List says one person is set aside", !b.home.includes(P.cordelia) && !b.list.includes(P.cordelia) && b.home.length === 5 && same(b.list.slice(0, 5), b.home) && /1 person is set aside for this week/.test(b.c.sentence), names(b));
  await q(`DELETE FROM home_week_five WHERE org_id=$1 AND donor_id=$2`, [ORG, P.cordelia]);
  const c = await look(), WEEK = /Cordelia Plum has more at stake than somebody in the five, but the five were chosen earlier this week and stay until Monday\./;
  ok("§P91 the week's five don't change midweek, and both screens say why somebody with more at stake isn't in them",
    same(c.home, b.home) && same(c.list.slice(0, 5), c.home) && c.list[5] === P.cordelia && WEEK.test(c.h.sentence) && WEEK.test(c.c.sentence), names(c));
  await q(`UPDATE donors SET do_not_call=true WHERE id=$1`, [c.home[1]]);
  const d = await look(), quiet = c.h.open[1].name;
  ok("§P91 somebody in the five marked do not call is not on the Call List, by name with why, and Atlas does not say to call them",
    d.home.includes(c.home[1]) && !d.list.includes(c.home[1]) && d.c.sentence.includes(`${quiet} is in Home's five and not here: marked do not call.`) && new RegExp(`${quiet} is left out`).test(await ask("Who should I call?")), names(d));
  await q(`UPDATE donors SET do_not_call=false WHERE id=$1`, [c.home[1]]);

  // Her own people first: the smallest stake is hers, so they are drawn in, and somebody with more is named with the reason.
  await q(`DELETE FROM home_week_five WHERE org_id=$1`, [ORG]);
  await q(`UPDATE donors SET assigned_to=$2, assigned_to_name='Test' WHERE id=$1`, [P.fern, U]);
  const e = await look();
  ok("§P91 your own people still come first, and both screens say so of whoever has more at stake", e.home.includes(P.fern) && e.home.length === 5 && same(e.list.slice(0, 5), e.home)
    && [e.h.sentence, e.c.sentence].every(s => /have more at stake than somebody in the five, but your own people come first\./.test(s)), names(e));

  // A thank-you comes first, and a gift in is not a thank-you said: a gift today is thanked on both screens, not dropped from one.
  const W = require("../../server/insights/weekFive"), ev = { gifts: new Map([["x", { cents: 5000 }]]), talks: [], outcomes: new Set() }, r = kind => ({ state: "open", donor_id: "x", move: { ids: ["x"], kind, itemKey: "x" } });
  ok("§P91 a gift this week finishes every move but a thank-you, which waits until they are thanked", W.doneBy(r("lapsing"), ev) !== null && W.doneBy(r("thank"), ev) === null, [W.doneBy(r("lapsing"), ev), W.doneBy(r("thank"), ev)]);
}

async function pledgeDates({ ok, api, q, freshOrg }) {
  const SR = await import("../../shared/sheetRead.js"), ORG = "org_f91pledges", tok = await freshOrg(ORG);
  const sheet = text => [{ name: "Pledges", grid: SR.gridFromText(text) }];
  const land = async (fileName, text, answers = { pledgeDue: "none", emailOnly: "aside", emailGifts: "aside" }) => {
    const c = await api("POST", "/sheet-import/commit", tok, { fileName, sheets: sheet(text), answers });
    return c.status === 201 ? null : c.body;
  };
  const stored = async who => (await q(`SELECT p.due_date::text AS due, p.notes, (SELECT string_agg(COALESCE(i.due_date::text,'none'), ',') FROM pledge_installments i WHERE i.pledge_id=p.id) AS parts
      FROM pledges p JOIN donors d ON d.id=p.donor_id WHERE p.org_id=$1 AND d.name=$2`, [ORG, who]))[0] || {};
  const err = await land("both.csv", "Name,Email,Pledge Amount,Pledge Date,Due Date\nIsla Brandt,isla@f91.test,500,2026-03-01,2027-06-30\nJonas Reed,jonas@f91.test,250,2026-03-02,\n");
  const isla = await stored("Isla Brandt"), jonas = await stored("Jonas Reed");
  ok("§C FIX-91 a pledge is due on its Due Date, never its Pledge Date, and the day it was promised is on its note",
    !err && isla.due === "2027-06-30" && (isla.parts == null || isla.parts === "2027-06-30") && /Promised March 1, 2026|Promised Mar 1, 2026/.test(isla.notes || ""), err || isla);
  ok("§C FIX-91 ...and one whose Due Date is blank has no due date made up", !err && "due" in jonas && jonas.due === null && !/202\d-/.test(jonas.parts || ""), jonas);
  const text = "Name,Email,Pledge Amount,Pledge Date\nKit Lowell,kit@f91.test,300,2026-04-01\n";
  const plan = SR.understand({ fileName: "one.csv", sheets: sheet(text), answers: {} }, { today: "2026-12-24" });
  ok("§C FIX-91 with only a Pledge Date the check page says no due date was given and that she can set one", !(plan.questions || []).some(x => x.id === "pledgeDue") && (plan.dateLines || []).some(l => /Pledge Date/.test(l.sentence || l) && /not used as its due date/.test(l.sentence || l) && /no due date.+You can set one on each pledge/.test(l.sentence || l)), { q: plan.questions, lines: plan.dateLines });
  const e2 = await land("one.csv", text), kit = await stored("Kit Lowell");
  ok("§C FIX-91 ...and the pledge lands with no due date", !e2 && "due" in kit && kit.due === null, e2 || kit);
  const id = ((await q(`SELECT id FROM pledges WHERE org_id=$1 AND notes LIKE '%Promised%' AND due_date IS NULL LIMIT 1`, [ORG]))[0] || {}).id;
  const set = await api("PUT", `/pledges/${id}`, tok, { dueDate: "2027-01-15" });
  ok("§C FIX-91 ...and she can set one", set.status === 200 && (await q(`SELECT due_date::text AS d FROM pledges WHERE id=$1`, [id]))[0].d === "2027-01-15", set.body);

  // The workbook's door: the same two columns through the workbook screen's reader, and the write it posts to.
  const { extractWorkbookPledges } = await import("../../shared/importShape/workbookRows.js");
  const sem = await api("POST", "/donors/import-semantics", tok, { pledges: [
    { donorName: "Isla Brandt", donorEmail: "isla@f91.test", amount: 90, date: "2026-03-01", dueStated: true, dueDate: "2027-02-01", pledgedOn: "2026-03-01", externalId: "f91-1" },
    { donorName: "Isla Brandt", donorEmail: "isla@f91.test", amount: 91, date: "2026-03-01", dueStated: true, dueDate: null, pledgedOn: "2026-03-01", externalId: "f91-2" },
    { donorName: "Isla Brandt", donorEmail: "isla@f91.test", amount: 92, date: "", externalId: "f91-3" }], merges: [] });
  const due = async n => ((await q(`SELECT due_date::text AS d FROM pledges WHERE org_id=$1 AND amount=$2`, [ORG, n]))[0] || { d: "not written" }).d;
  ok("§C FIX-91 the workbook door writes the Due Date, and none when the file gave none", sem.status < 300 && same([await due(90), await due(91), await due(92)], ["2027-02-01", null, null]), [await due(90), await due(91), await due(92), sem.body]);
  const read = headers => extractWorkbookPledges({ name: "Pledges", headers, rows: [Object.fromEntries(headers.map((h, i) => [h, ["Isla Brandt", "$500", "2026-03-01", "2027-06-30"][i]]))] }, { currentYear: 2026 });
  const two = read(["Donor Name", "Total Pledged", "Pledge Date", "Due Date"]), one = read(["Donor Name", "Total Pledged", "Pledge Date"]);
  ok("§C FIX-91 the workbook reader takes the due day from Due Date, keeps the promised day, and says when no due date was given",
    same([two.pledges[0].dueDate, two.pledges[0].pledgedOn, one.pledges[0].dueDate, one.undated], ["2027-06-30", "2026-03-01", null, 1]) && /no due date/.test(one.dateLine || ""), [two.pledges, one.pledges, one.dateLine]);

  // The read-only count of what an earlier import may have got wrong: counts, no name.
  await q(`UPDATE pledges SET due_date='2026-03-01', notes=NULL WHERE org_id=$1 AND amount=500`, [ORG]);
  const before = await q(`SELECT id, due_date::text, notes FROM pledges WHERE org_id=$1 ORDER BY id`, [ORG]);
  const out = await new Promise(r => require("child_process").execFile(process.execPath, ["scripts/ops/fix91-pledge-due-readonly.js", "--org", ORG], { cwd: require("path").join(__dirname, "..", ".."), env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL } }, (e, so, se) => r({ code: e ? e.code : 0, so, se })));
  ok("§C FIX-91 the ops count finds the one due on or before the day it was imported, names nobody and changes nothing",
    out.code === 0 && /due on or before the day it was imported\D+1\b/.test(out.so) && !/Isla|Jonas|Kit|f91\.test/.test(out.so) && same(before, await q(`SELECT id, due_date::text, notes FROM pledges WHERE org_id=$1 ORDER BY id`, [ORG])), out);
}

module.exports = { onePick, pledgeDates };
