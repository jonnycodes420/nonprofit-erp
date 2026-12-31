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
};
