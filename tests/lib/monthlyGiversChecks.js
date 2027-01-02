// tests/lib/monthlyGiversChecks.js · FIX-292, run by tests/import-columns.test.js §9. A sheet of what people give each month
// marks them as monthly givers and never saves a gift; a real list of gifts stays gifts. Everybody here is made up.
// Red on main: every workbook below saved 48 gifts and $1,200, and a file of only that sheet saved 16 gifts and $400.
"use strict";
const { undoAndWait } = require("./undoWait");
const FIRST = ["Ana", "Ben", "Cora", "Dev", "Elle", "Finn", "Gia", "Hal", "Ivy", "Jon", "Kay", "Lou", "Mia", "Ned", "Ola", "Pam"];
const { dayOffset } = require("../clock");
const ago = d => dayOffset(-d);

// cell(i): what differs from the ordinary row, by person
const planSheet = (cols, { name = "Recurring", cell = () => ({}) } = {}) => ({ name, grid: [cols, ...FIRST.map((f, i) => {
  const row = { "Donor ID": "D" + (100 + i), Name: `${f} Alder${i}`, Email: `${f.toLowerCase()}@example.org`, Frequency: "Monthly", "How often": "", Amount: 25, "Monthly Amount": 25, Recurring: "Yes",
    "Last Charge": ago(20), "Next Charge": ago(-10), "Next Payment Date": ago(-10), "Start Date": ago(700), "Gift Date": ago(20), Date: ago(20), Status: "Active", ...cell(i) };
  return cols.map(h => row[h]);
})] });
const people = { name: "People", grid: [["Donor ID", "First Name", "Last Name", "Email"], ...FIRST.map((f, i) => ["D" + (100 + i), f, "Alder" + i, `${f.toLowerCase()}@example.org`])] };
const gifts = { name: "Gifts", grid: [["Donor ID", "Gift Date", "Amount"], ...FIRST.flatMap((f, i) => [ago(40), ago(75)].map(d => ["D" + (100 + i), d, 25]))] };

module.exports = async function monthlyGivers({ ok, api, q, BASE, freshOrg }) {
  const S = await import("../../shared/sheetRead.js");
  const read = (sheets, answers = {}) => S.understand({ fileName: "g.xlsx", sheets, answers });
  const held = async orgId => (await q(`SELECT (SELECT count(*)::int FROM gifts WHERE org_id=$1) AS gifts, (SELECT coalesce(sum(amount),0)::float FROM gifts WHERE org_id=$1) AS dollars,
    (SELECT count(*)::int FROM donors WHERE org_id=$1 AND deleted_at IS NULL) AS people, (SELECT count(*)::int FROM donors WHERE org_id=$1 AND imported_sustainer AND deleted_at IS NULL) AS monthly,
    (SELECT count(*)::int FROM recurring_subscriptions WHERE org_id=$1) AS plans`, [orgId]))[0];
  const bring = async (o, sheets, answers = {}) => {
    const r = await api("POST", "/sheet-import/commit", o.tok, { fileName: "g.xlsx", sheets, useModel: false, previewOrgId: o.orgId, background: true, answers });
    let j = r.body;
    for (let i = 0; i < 240 && r.body.importId; i++) { j = (await api("GET", "/sheet-import/jobs/" + r.body.importId, o.tok)).body; if (!["running", "queued", "waiting"].includes(j.status)) break; await new Promise(z => setTimeout(z, 250)); }
    return { id: r.body.importId, ...(j.result || j) };
  };

  // ── a workbook of People, Gifts and Recurring, five ways the sheet is written ──
  for (const [what, cols] of [["a last charge", ["Donor ID", "Frequency", "Amount", "Last Charge", "Status"]], ["a next charge", ["Donor ID", "Frequency", "Amount", "Next Charge", "Status"]],
    ["a start date", ["Donor ID", "Frequency", "Amount", "Start Date", "Status"]], ["no date", ["Donor ID", "Frequency", "Amount", "Status"]], ["an empty How often column", ["Donor ID", "How often", "Amount", "Last Charge", "Status"]]]) {
    const o = await freshOrg(), done = await bring(o, [people, gifts, planSheet(cols)]), h = await held(o.orgId);
    ok(`a Recurring sheet with ${what}: 32 gifts, $800, 16 monthly givers, nothing Steward would charge`, h.gifts === 32 && h.dollars === 800 && h.people === 16 && h.monthly === 16 && h.plans === 0, h);
    ok(`...and the end says so`, /16 monthly givers, \$400 a month/.test(done.sentence || ""), done.sentence);
  }

  // ── what each row says, kept; and Undo ──
  {
    const o = await freshOrg(), cell = i => [{ Status: "Failed", "Last Charge": ago(90) }, { "Last Charge": ago(130) }, { Frequency: "Quarterly" }, { Status: "Cancelled" }][i] || {};
    const file = [people, gifts, planSheet(["Donor ID", "Frequency", "Amount", "Last Charge", "Status"], { cell })];
    await q("INSERT INTO donors (id, org_id, name, email, imported_sustainer, imported_sustainer_amount, tags, created_by, created_by_name) VALUES ($1,$2,'Elle Alder4','elle@example.org',true,40,'[]','system:test','test')", ["d_elle_" + o.orgId, o.orgId]);
    const done = await bring(o, file);
    const by = Object.fromEntries((await q("SELECT name, imported_sustainer AS on, imported_sustainer_amount::float AS amount, LEFT(imported_sustainer_last_gift::text,10) AS last, tags::text AS tags, custom_fields::text AS fields FROM donors WHERE org_id=$1", [o.orgId])).map(d => [d.name.split(" ")[0], d]));
    ok("a card that failed 90 days ago is marked so, with the amount and last charge", by.Ana.on && by.Ana.amount === 25 && by.Ana.last === ago(90) && /card-failed/.test(by.Ana.tags), by.Ana);
    ok("Active, with no charge for 130 days, may have stopped", by.Ben.on && /stale-frequency/.test(by.Ben.tags), by.Ben);
    ok("quarterly and cancelled rows mark nobody", !by.Cora.on && !by.Dev.on, [by.Cora, by.Dev]);
    ok("...and the receipt names both with what the file said", (done.monthly.others || []).length === 2 && /Cora.*"Quarterly", not monthly/.test(done.monthly.others[0].sentence) && /Dev.*Cancelled/.test(done.monthly.others[1].sentence), done.monthly);
    ok("a mark already there is left as it was", by.Elle.on && by.Elle.amount === 40 && done.monthly.here === 1, by.Elle);
    ok("the amount is kept under a name that says what it is", /"monthly_gift_in_your_file": "25"/.test(by.Finn.fields) && !/"amount"/i.test(by.Finn.fields), by.Finn.fields);
    const u = await undoAndWait(BASE, o.tok, done.id), h = await held(o.orgId);
    ok("Undo takes the gifts, the new people and their marks, and leaves the mark that was here", u.status === 200 && h.gifts === 0 && h.people === 1 && h.monthly === 1, [u.status, h]);
  }
  {
    const o = await freshOrg();
    await bring(o, [people, gifts]);
    const again = await bring(o, [people, planSheet(["Donor ID", "Frequency", "Amount", "Last Charge", "Status"], { cell: i => (i ? {} : { Status: "Failed", "Last Charge": ago(90) }) })]);
    ok("a file that only marks people already here says so, never \"Nothing new\"", /16 monthly givers, \$400 a month/.test(again.sentence) && !/Nothing new/.test(again.sentence), again.sentence);
    await undoAndWait(BASE, o.tok, again.id);
    const [l] = await q("SELECT count(*) FILTER (WHERE imported_sustainer)::int AS on, count(*) FILTER (WHERE imported_sustainer_last_gift IS NOT NULL)::int AS last, count(*) FILTER (WHERE tags::text LIKE '%card-failed%')::int AS failed, count(*)::int AS people FROM donors WHERE org_id=$1 AND deleted_at IS NULL", [o.orgId]);
    ok("...and Undo takes those marks off people who stay", l.on === 0 && l.last === 0 && l.failed === 0 && l.people === 16, l);
  }

  // ── a file that is only that list ──
  for (const [name, cols] of [["Recurring", ["Name", "Email", "Frequency", "Amount", "Last Charge", "Status"]], ["Recurring gifts", ["Name", "Email", "Frequency", "Amount", "Next Payment Date"]],
    ["Sustainers", ["Name", "Email", "Monthly Amount", "Start Date"]], ["Sheet1", ["Name", "Email", "Frequency", "Amount", "Last Charge"]]]) {
    const u = read([planSheet(cols, { name })]);
    ok(`a file of one sheet, "${name}" (${cols.slice(2).join(", ")}): no gifts, 16 monthly givers, $400 a month`, u.gifts.length === 0 && u.counts.monthlyGivers === 16 && u.counts.monthlyCents === 40000 && !u.questions.some(x => !x.optional), [u.gifts.length, u.counts.monthlyGivers, u.questions.map(x => x.id)]);
  }
  // ── a real list of gifts stays gifts ──
  for (const [name, cols] of [["Gifts", ["Name", "Email", "Gift Date", "Amount", "Frequency"]], ["Donations", ["Name", "Email", "Date", "Amount", "Frequency", "Status"]], ["Recurring gifts", ["Name", "Email", "Date", "Amount", "Recurring"]]]) {
    const u = read([planSheet(cols, { name })]);
    ok(`real gifts on "${name}" (${cols.slice(2).join(", ")}): 16 gifts, $400`, u.gifts.length === 16 && u.gifts.reduce((a, g) => a + g.cents, 0) === 40000 && !u.monthlyGivers, [u.gifts.length, u.monthlyGivers]);
  }
  // ── nothing settles it: she is asked, and nothing imports until she says ──
  {
    const unsure = [planSheet(["Name", "Email", "Frequency", "Amount"], { name: "Sheet1" })], u = read(unsure), qn = u.questions.find(x => x.kind === "sheetKind");
    ok("no day and no name to go by: it asks, and waits", qn && !qn.optional && !u.ready, [u.ready, u.questions.map(x => x.id)]);
    const a = read(unsure, { sheetKinds: { Sheet1: "monthly" } }), b = read(unsure, { sheetKinds: { Sheet1: "gifts" } });
    ok("...and her answer decides: monthly givers, or gifts", a.gifts.length === 0 && a.counts.monthlyGivers === 16 && b.gifts.length === 16 && !b.monthlyGivers, [a.gifts.length, b.gifts.length]);
    const over = read([people, gifts], { sheetKinds: { Gifts: "monthly" } });
    ok("Monthly givers picked on a real Gifts sheet: the rows and dollars that won't be gifts are there to say", over.gifts.length === 0 && over.monthlyGivers.sheets[0].chosen && over.monthlyGivers.sheets[0].rows === 32 && over.monthlyGivers.sheets[0].cents === 80000, over.monthlyGivers && over.monthlyGivers.sheets);
  }
  // ── the money review's rounds ── each line was red at c276043b
  const now = (name, cols, cell) => { const u = read([planSheet(cols, { name, cell })]); return { u, asks: u.questions.some(x => x.kind === "sheetKind" && !x.optional) && !u.ready, m: u.monthlyGivers }; };
  const N = ["Name", "Email"], silent = [];
  for (const [name, cols, extra] of [["Monthly donations", ["Amount", "Check Number"], { "Check Number": 1041 }], ["Monthly report", ["Amount"]], ["Recurring", ["Amount", "Transaction ID", "Last Charge"], { "Transaction ID": "tx_9" }], ["Recurring", ["Amount", "Last Charge", "Status"], { Status: "Processed" }], ["Recurring", ["Amount", "Paid", "Last Charge", "Frequency"], { Paid: "Yes" }],
    ...["Billing Date", "Charge Date", "Date Enrolled", "Effective Date", "Signup Date", "Date Started", "Date Created", "Setup Date", "Commitment Date", "Renewal Date", "First Gift Date", "Last Transaction Date"].map(d => ["Recurring", ["Frequency", "Amount", d, "Status"], { [d]: ago(400) }])])
    if (!now(name, [...N, ...cols], () => extra || {}).asks) silent.push([name, ...cols]);
  ok("a name alone, a sign money came in, or a day that isn't the gift's: it asks, and never picks gifts or monthly givers unsaid", !silent.length, silent);
  // staging test, Jan 1: a CSV's one sheet is "Sheet1", so the file's name has to count. Red at bd9a7112: all three were gifts, and Import was ready.
  const csv = (fileName, cols, name = "Sheet1") => { const u = S.understand({ fileName, sheets: [planSheet([...N, ...cols], { name, cell: () => ({ "Check Number": 1041 }) })], answers: {} }); return [u.gifts.length, u.ready, u.counts.monthlyGivers || 0].join(); };
  const files = [csv("Monthly givers.csv", ["Amount"]), csv("Monthly donations.csv", ["Amount", "Check Number"]), csv("sustainers_2026.csv", ["Amount", "Frequency"])];
  ok("a CSV is known by its file's name: a name alone asks, and with how often they are monthly givers", files.join(" ") === "16,false,0 16,false,0 0,true,16", files);
  // the money review: red at de2e3cf1, where a file's name and a plan-like day made 16 monthly givers of real gifts, unasked
  const report = ["Last Payment Date", "First Payment Date", "Start Date"].map(d => csv("Monthly report Dec 2026.csv", ["Amount", d]));
  const said = S.understand({ fileName: "Monthly report Dec 2026.csv", sheets: [planSheet([...N, "Amount", "Last Payment Date"], { name: "Sheet1", cell: () => ({ "Last Payment Date": ago(20) }) })], answers: { sheetKinds: { Sheet1: "gifts" } } });
  ok("a file's name and a plan's day still ask, and answering gifts keeps all 16", report.every(r => r.endsWith("false,0")) && said.gifts.length === 16 && !said.monthlyGivers, [report, said.gifts.length]);
  const real = [csv("Monthly donations.csv", ["Gift Date", "Amount"]), csv("Monthly report.xlsx", ["Date", "Amount"], "Gifts"), csv("Spring gifts.csv", ["Amount", "Check Number"])];
  ok("...and real gifts stay gifts, whatever the file is called", real.every(r => r === "16,true,0"), real);
  const since = now("Recurring", [...N, "Frequency", "Amount", "Donor since", "Status"], () => ({ "Donor since": ago(900) })), typed = now("Sheet1", [...N, "Type", "Amount", "Next Charge"], () => ({ Type: "Monthly" }));
  ok("\"Donor since\" is the person's day, and Type: Monthly with a next charge is a monthly giver", since.m && since.u.counts.monthlyGivers === 16 && typed.m && typed.u.counts.monthlyGivers === 16, [since.u.gifts.length, typed.u.gifts.length]);
  {
    const back = now("Recurring", [...N, "Frequency", "Amount", "Last Charge", "Status"], i => (i === 1 ? { Name: "Ana Alder0", Email: "ana@example.org", Amount: 40 } : i ? {} : { Status: "Cancelled" })).m;
    ok("one person cancelled and signed up again: still monthly givers, at the Active amount", back && back.people === 15 && back.cents === 39000 && back.others.length === 1, back);
    const words = ["Paused", "On hold", "Lapsed", "Suspended", "Not active", "Deceased"], st = now("Recurring", [...N, "Frequency", "Amount", "Last Charge", "Status"], i => ({ ...(words[i] ? { Status: words[i] } : {}), ...(i === 6 ? { Amount: -25 } : {}), ...(i === 7 ? { Frequency: "1st" } : {}), ...(i === 8 ? { Frequency: "Mo." } : {}) })).m;
    ok("a plan that isn't running marks nobody; \"Mo.\" is monthly; -$25 and \"1st\" are said as they are", st.people === 8 && st.others.length === 8 && /-\$25/.test(st.others[6].why) && /couldn't read "1st"/.test(st.others[7].why), st.others);
  }
  {
    const o = await freshOrg(), sam = n => [n, "Sam", "Lee", `sam${n}@example.org`];
    await q("INSERT INTO donors (id, org_id, name, email, tags, created_by, created_by_name) VALUES ($1,$2,'Ana Alder0','ana@example.org','[\"Card-Failed\"]','system:test','test')", ["d_ana_" + o.orgId, o.orgId]);
    const list = planSheet([...N, "Frequency", "Amount", "Last Charge", "Status"], { cell: i => [{ Status: "Failed", "Last Charge": ago(90) }, { Status: "Failed", "Last Charge": ago(400) }, { Name: "Sam Lee", Email: "" }][i] || {} });
    const file = [{ ...people, grid: [...people.grid, sam("D201"), sam("D202")] }, list], done = await bring(o, file);
    const by = Object.fromEntries((await q("SELECT name, tags::text AS tags, bool_or(imported_sustainer) OVER (PARTITION BY name) AS on FROM donors WHERE org_id=$1", [o.orgId])).map(d => [d.name, d]));
    ok("a tag she already has isn't added again in other letters", by["Ana Alder0"].on && !/card-failed/.test(by["Ana Alder0"].tags), by["Ana Alder0"]);
    ok("Failed long ago is marked with no tag, and the receipt says to check it", by["Ben Alder1"].on && !/failed/.test(by["Ben Alder1"].tags) && done.monthly.lines.some(l => /^1 of them says Failed/.test(l)), done.monthly);
    ok("a name two people have marks neither, and its row is listed", !by["Sam Lee"].on && /2 people in this file have this name/.test(JSON.stringify(done)), by["Sam Lee"]);
    await q("INSERT INTO recurring_subscriptions (id, org_id, donor_id, stripe_subscription_id, amount, status) SELECT 'rs_' || id, org_id, id, 'sub_' || id, 25, 'active' FROM donors WHERE org_id=$1 AND name='Finn Alder5'", [o.orgId]);
    await q("UPDATE donors SET imported_sustainer=false WHERE org_id=$1 AND name='Finn Alder5'", [o.orgId]);
    const same = await bring(o, [planSheet([...N, "Frequency", "Amount", "Last Charge"], { cell: i => (i === 2 ? { Name: "Dev Alder3", Email: "dev@example.org" } : {}) })]);
    ok("the same people again, one of them charged by Steward: never \"every row was already here\"", same.monthly && same.monthly.charged === 1 && !/every row in this file was already here/.test(same.sentence), [same.sentence, same.monthly]);
  }
};
