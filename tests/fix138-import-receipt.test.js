// tests/fix138-import-receipt.test.js · FIX-138. THE END OF AN IMPORT SAYS WHAT WAS REALLY SAVED, AND A MARK IN THE FILE IS KEPT.
//
// A workbook with a gift for somebody already in Steward ended on "Not finished: what we showed you and what was written
// differ", with nothing written, when everything had saved. And a file that said somebody already here was deceased, or not to
// be asked, saved neither mark. Each file here is built with the workbook screen's own builder, sent as the screen sends it, and
// its answer read through the function the screen reads (shared/workbookReceipt.js), with the database counted beside it.
//
// What would make it fail: counting only the people an import created; counting saved gifts and not the ones still in the queue;
// counting the whole organization's pledges or folds; a gift lost between the screen and the database that shows a check mark; a
// mark dropped, a Spouse cell saying "None" greeted, or a spouse's name a person cleared filled in again (FIX-316, §7), a mark put on somebody with another name, taken off by a No, or left on (or taken off) wrongly by Undo.
const path = require("path");
const bcrypt = require("bcryptjs");
const { ok, summary, q, api, login, closeDb, civilPlusDays, BASE, importWorkSettled } = require("./helpers");
const { undoAndWait } = require("./lib/undoWait");
const { assertSurfacesAgree } = require("./lib/surfacesAgree");
const XLSX = require(path.join(__dirname, "..", "client", "node_modules", "xlsx"));

const TAG = "org_fix138", RECENT = civilPlusDays(-2), MARKS = ["deceased", "do_not_contact", "do_not_solicit", "do_not_mail", "do_not_email"];
let S, W, GR, IS, n = 0;

async function wipe() {
  const cols = await q("SELECT DISTINCT table_name AS t FROM information_schema.columns WHERE column_name='org_id' AND table_schema='public' AND table_name NOT IN ('audit_log','orgs')");
  const orgs = (await q("SELECT id FROM orgs WHERE id LIKE 'org\\_fix138%'")).map(r => r.id);
  for (let pass = 0; orgs.length && pass < 6; pass++) {
    for (const { t } of cols) await q(`DELETE FROM "${t}" WHERE org_id = ANY($1)`, [orgs]).catch(() => {});
    if (await q("DELETE FROM orgs WHERE id = ANY($1)", [orgs]).then(() => true).catch(() => false)) break;
  }
}
async function org() {
  const id = `${TAG}_${++n}`, em = `${id}@example.org`;
  await q("INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,emails_enabled,timezone) VALUES ($1,'Receipt Test Org',$2,1,'active','growth',false,'America/New_York')", [id, id.replace(/_/g, "-")]);
  await q("INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Test Admin','admin')", ["u_" + id, id, em, bcrypt.hashSync("loadtest1234", 4)]);
  return { id, em, tok: await login(em) };
}
let k = 0;
const add = async (o, name, email, set = {}) => {
  const id = `d138_${++k}`, cols = Object.keys(set);
  await q(`INSERT INTO donors (id,org_id,name,email,status,stage,person_types,created_by,created_by_name${cols.map(c => "," + c).join("")})
    VALUES ($1,$2,$3,$4,'active','prospect','["donor"]'::jsonb,'u_test','Test Admin'${cols.map((_, i) => ",$" + (i + 5)).join("")})`, [id, o.id, name, email, ...Object.values(set)]);
  return id;
};
const person = async id => (await q("SELECT * FROM donors WHERE id=$1", [id]))[0];
const marksOf = d => MARKS.filter(m => d[m] === true).join(",");

// A workbook, read and built the way the workbook screen does it.
// `hide`: { sheet: [row numbers] }, rows she hid in Excel. `answers`: what she says to each kind of question about them.
function build(sheets, { hide = {}, answers = {}, ...opts } = {}) {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    for (const line of hide[name] || []) (ws["!rows"] = ws["!rows"] || [])[line - 1] = { hidden: true };
    XLSX.utils.book_append_sheet(wb, ws, name);
  }
  const read = XLSX.read(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }), { type: "buffer", cellNF: true, cellFormula: true, cellStyles: true });
  const roled = S.classifyWorkbookSheets(S.extractWorkbookFromSheetJS(read, XLSX).map(sh => { const a = S.analyzeWorkbookSheet(sh.records); return { name: sh.name, ...a, rowCount: a.records, meta: sh.meta, formulaCellRatio: sh.formulaCellRatio }; }));
  for (const s of roled) if (s.name === "Pledges") s.role = "pledges";   // her choice on the screen
  const signals = S.buildWorkbookSignals(roled, S.extractWorkbookLegend(roled)), signalAnswers = Object.fromEntries(signals.filter(s => answers[s.kind]).map(s => [s.id, answers[s.kind]]));
  return Object.assign(S.buildWorkbookSubmission(roled, { currentYear: Number(RECENT.slice(0, 4)), signals, signalAnswers, ...opts }), { roled });
}
const fig = (x, v) => (x.money ? "$" + Number(v).toFixed(2) : String(v));
const leadOf = (sub, res, sem, end) => IS.importLeadSentence({ decisions: IS.decisionsFromSubmission(sub, { ...res, semantics: sem }), totals: end.totals });
const newRun = () => "imp_f138" + require("crypto").randomBytes(10).toString("hex");
// The screen's own writes (WorkbookImport.jsx doImport), and what the end of the import says about them. `lose` and `sem` change what
// is sent after the screen was built, which is what a loss on the way looks like.
async function imp(o, sheets, { opts, lose } = {}) {
  const sub = build(sheets, opts), runId = newRun();
  let c, sem = null;
  if (sub.giftAloneItems) c = await api("POST", "/donors/import-combined", o.tok, { donors: [], linkToExisting: true, importId: runId,
    gifts: sub.giftAloneItems.map(i => ({ donorExternalId: i.donorId, email: i.email || "", name: i.name || "", line: i.line, ...i.gift })) });
  else {
    const donors = sub.donors.map(({ _line, _freqMonthlyClaim, _staleChargeClaim, staleFrequency, address1, ...d }) => d);
    c = await api("POST", "/donors/import-combined", o.tok, { donors, gifts: lose ? sub.gifts.slice(lose) : sub.gifts, emailMarks: sub.emailMarks, identityResolved: true, importId: runId });
    sem = await api("POST", "/donors/import-semantics", o.tok, { importId: runId, fileStats: sub.fileStats,
      pledges: sub.pledges.pledges.map(p => ({ donorExternalId: p.donorExternalId, donorName: p.donorName, donorEmail: p.donorEmail, amount: p.amount, date: p.date, dueDate: p.dueDate, dueStated: p.dueStated, pledgedOn: p.pledgedOn, externalId: p.externalId, status: p.status })),
      merges: sub.merges.map(m => ({ surviving: m.surviving, survivingEmail: m.survivingEmail || "", folded: m.folded })) });
  }
  if (c.status !== 200 || (sem && sem.status !== 200)) throw new Error(`import answered ${c.status} ${sem && sem.status}: ${JSON.stringify(c.body).slice(0, 300)}`);
  await importWorkSettled(o.id);
  const semSaid = sem && sem.body, late = c.body.recentQueued ? (await api("GET", `/imports/${runId}/progress`, o.tok)).body.errors : [];
  const end = W.workbookEnd(sub, c.body, semSaid, late), checks = end.checks, at = key => checks.find(x => x.key === key) || {};
  const [db] = await q("SELECT count(*)::int AS gifts, coalesce(sum(amount),0)::float AS dollars FROM gifts WHERE org_id=$1 AND import_id=$2", [o.id, runId]);
  return { sub, runId, c: c.body, sem: sem && sem.body, checks, at, db, wrong: checks.filter(x => !x.ok).map(x => `${x.label}: shown ${x.shown}, written ${x.written}`),
    headline: GR.receiptDiffHeadline(end.differs, fig), end, lead: leadOf(sub, c.body, semSaid, end),
    line: key => { const said = W.receiptLineWords(at(key), fig); return said.text + (said.mark ? " ✓" : ""); } };
}
const undo = async (o, r) => {
  const rec = await api("POST", "/imports", o.tok, { id: r.runId, name: "people.xlsx", sourceFilename: "people.xlsx", shape: "workbook", rowsIn: 1, giftsCreated: r.db.gifts, donorsCreated: r.c.created });
  const back = await undoAndWait(BASE, o.tok, r.runId);
  if (rec.status >= 300 || back.status !== 200) throw new Error("undo: " + JSON.stringify([rec.status, back]).slice(0, 300));
  return back.body.sentence || "";
};
// It finished, and each line is what the database has.
const finished = (name, r, want) => ok(name, r.headline === null && !r.wrong.length && Object.entries(want).every(([key, v]) => { const x = r.at(key); return Object.entries(v).every(([f, val]) => x[f] === val); })
  && r.at("gifts").written === r.db.gifts && Math.abs(r.at("cash").written - r.db.dollars) < 0.005,
  { headline: r.headline, wrong: r.wrong, db: r.db, lines: Object.keys(want).map(key => r.at(key)) });

const P = (...r) => [["Name", "Email", "Birthday"], ...r], G = (...r) => [["Name", "Email", "Amount", "Date"], ...r];
const IDS = (...r) => [["Constituent ID", "Name", "Email"], ...r], GI = (...r) => [["Gift ID", "Constituent ID", "Donor Name", "Gift Date", "Amount"], ...r];
const PL = (...r) => [["Donor Name", "Pledge Date", "Pledge Amount", "Status"], ...r];
const ADA = ["Ada Seven", "ada7@example.com", "1990-05-04"], OLD = ["Ada Seven", "ada7@example.com", 10, "2024-03-01"], NEW = ["Ada Seven", "ada7@example.com", 10, RECENT];
const plant = async (o, count) => { const d = await add(o, "Old Pledger", "old@example.com"); for (let i = 0; i < count; i++) await q("INSERT INTO pledges (id,org_id,donor_id,amount,due_date,created_by,created_by_name) VALUES ($1,$2,$3,50,'2027-01-01','u_test','Test Admin')", [`pl138_${++k}`, o.id, d]); };
const one = (o, email) => q("SELECT * FROM donors WHERE org_id=$1 AND lower(email)=$2 AND deleted_at IS NULL", [o.id, email]).then(r => r[0]);

(async () => {
  S = await import("../shared/importShape.js"); W = await import("../shared/workbookReceipt.js"); GR = await import("../shared/importGiftRules.js"); IS = await import("../shared/importSentence.js");
  await wipe();
  let o, r;

  console.log("\n§1 what was written is what this import wrote");
  o = await org(); await add(o, "Ada Seven", "ada7@example.com"); await plant(o, 4);
  r = await imp(o, { People: P(ADA), Gifts: G(NEW) });
  finished("§1 a gift for somebody already here", r, { donors: { written: 1, here: 1 }, gifts: { written: 1 }, cash: { written: 10 }, pledges: { written: 0 } });
  const [again] = await q("SELECT count(*)::int AS n, sum(amount)::float AS s FROM gifts WHERE org_id=$1", [o.id]);
  ok("§1 ...and after its job has run there is one gift, the same dollars", again.n === 1 && again.s === 10, again);
  o = await org();
  r = await imp(o, { People: P(ADA), Gifts: G(NEW) });
  finished("§1 a brand new person with a gift from this month, into an empty organization", r, { donors: { written: 1, here: 0 }, gifts: { written: 1 }, cash: { written: 10 } });
  const other = await org(); await plant(other, 3);
  o = await org(); await plant(o, 4);
  r = await imp(o, { People: P(ADA), Gifts: G(OLD), Pledges: PL(["Ada Seven", "2025-09-01", 900, "Open"]) });
  finished("§1 one pledge, where this organization had 4 and another has 3", r, { pledges: { written: 1, here: 0 }, gifts: { written: 1 } });
  o = await org(); await add(o, "Ada Seven", "ada7@example.com");
  await q("INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) SELECT 'g138_old',$1,id,77,'2023-01-01','cash','u_test','Test Admin' FROM donors WHERE org_id=$1", [o.id]);
  r = await imp(o, { People: P(ADA, ["Ben Eight", "ben8@example.com", ""]), Gifts: G(OLD, ["Ben Eight", "ben8@example.com", 20, RECENT]) });
  finished("§1 one already here with an older gift, one new: only this file's two gifts", r, { donors: { written: 2, here: 1 }, gifts: { written: 2 }, cash: { written: 30 } });
  o = await org();
  r = await imp(o, { People: P(ADA), Gifts: [["Name", "Email", "Amount", "Date", "Type"], [...OLD, "Pledge payment"], ["Ada Seven", "ada7@example.com", 15, RECENT, "Pledge payment"], ["Ada Seven", "ada7@example.com", 5, "2024-04-01", "Cash"]] });
  finished("§1 gifts the file calls Pledge payment, one old and one from this month", r, { pledgePayments: { shown: 2, written: 2 }, gifts: { written: 3 } });

  console.log("\n§2 every line adds up, and a real difference still says so");
  o = await org();
  const people = IDS(["W1", "Ada Seven", "ada7@example.com"], ["W2", "Ben Eight", "ben8@example.com"]), gifts = GI(["G1", "W1", "Ada Seven", "2024-03-01", 10], ["G2", "W2", "Ben Eight", RECENT, 20]);
  const file = { People: people, Gifts: gifts, Pledges: PL(["Ada Seven", "2025-09-01", 900, "Open"]) };
  finished("§2 a file with gift IDs and a pledge", await imp(o, file), { gifts: { written: 2 }, pledges: { written: 1 } });
  r = await imp(o, file);
  finished("§2 the same file again: nothing added, all of it already here", r, { donors: { written: 2, here: 2 }, gifts: { written: 0, here: 2 }, cash: { written: 0, here: 30 }, pledges: { written: 0, here: 1 } });
  const [twice] = await q("SELECT count(*)::int AS n FROM gifts WHERE org_id=$1", [o.id]);
  ok("§2 ...and no gift is doubled, not even this month's", twice.n === 2 && r.c.recentQueued === 0, [twice, r.c.recentQueued]);
  r = await imp(o, { People: IDS(["W9", "Cy Nine", "cy9@example.com"]), Gifts: GI(["G1", "W9", "Cy Nine", "2024-03-01", 10]) });
  ok("§2 a gift ID, day and amount that are somebody else's gift is not \"already here\": it says Not finished", r.at("gifts").ok === false && r.at("gifts").here === 0 && /^Not finished/.test(r.headline), [r.at("gifts"), r.headline]);

  o = await org(); const typed = await add(o, "Ada Seven", "ada7@example.com");
  await api("POST", `/donors/${typed}/gifts`, o.tok, { amount: 10, date: "2024-03-01", type: "cash" });
  for (const time of ["", ", and when it is imported again before she answers"]) {
    r = await imp(o, { People: P(ADA), Gifts: G(OLD, ["Ada Seven", "ada7@example.com", time ? 26 : 25, "2024-05-01"]) });
    const [open] = await q("SELECT count(*)::int AS n FROM gift_duplicate_questions WHERE org_id=$1 AND status='open'", [o.id]);
    finished("§2 a gift Steward will ask about is waiting, not lost" + time, r, { gifts: { shown: 2, written: 1, waiting: 1 }, cash: { waiting: 10 }, giftRowsAccounted: { shown: 2, written: 2 } });
    ok("§2 ...and there is one question" + time, open.n === 1, open);
  }

  o = await org();
  const twin = (a, b, c) => ({ People: IDS([a, "Ada Seven", "ada7@example.com"], [b, "Ada Seven", "ada7@example.com"], [c, "Ben Eight", "ben8@example.com"]), Gifts: GI(["G1", a, "Ada Seven", "2024-03-01", 10]) });
  const merges = () => q("SELECT * FROM import_merges WHERE org_id=$1 ORDER BY created_at", [o.id]);
  finished("§2 two rows for one person", await imp(o, twin("W1", "W3", "W2")), { merges: { shown: 1, written: 1 } });
  const second = { People: IDS(["X1", "Cy Nine", "cy9@example.com"], ["X3", "Cy Nine", "cy9@example.com"], ["X2", "Di Ten", "di10@example.com"]), Gifts: GI(["G7", "X1", "Cy Nine", "2024-03-01", 10]) };
  const r2 = await imp(o, second);
  finished("§2 two rows for one person, where an older import had joined two", r2, { merges: { shown: 1, written: 1 } });
  finished("§2 that file again keeps the joined rows it logged", await imp(o, second), { merges: { shown: 1, written: 0, here: 1 } });
  ok("§2 ...and saves no second undo record", (await merges()).length === 2, (await merges()).length);
  await undo(o, r2);
  finished("§2 undone and imported once more, the joined rows get an undo record on the person who is here now", await imp(o, second), { donors: { written: 2 }, merges: { written: 1, here: 0 } });
  const last = (await merges()).pop(), cy = await one(o, "cy9@example.com");
  ok("§2 ...that person's", !!cy && last.donor_id === cy.id, [last && last.donor_id, cy && cy.id]);

  o = await org();
  const bad = G(OLD, ["Ada Seven", "ada7@example.com", "abc", "2024-03-02"]);
  finished("§2 a sheet called Donations with one bad row", await imp(o, { People: P(ADA), Donations: bad }), { giftRowsAccounted: { shown: 2, written: 2 }, gifts: { written: 1 } });
  o = await org(); await add(o, "Ada Seven", "ada7@example.com");
  r = await imp(o, { Gifts: G(OLD, NEW, ["Nobody Here", "no@example.com", 5, "2024-03-02"]) });
  finished("§2 a gifts sheet alone: two saved, and the row that matches nobody is refused", r, { gifts: { shown: 2, written: 2 }, cash: { shown: 20, written: 20 }, giftRowsAccounted: { shown: 3, written: 3 } });
  ok("§2 ...and it compares only gifts, dollars and rows", r.checks.map(x => x.key).join() === "gifts,cash,giftRowsAccounted" && r.c.reconciliation.erroredReasons.no_donor_match.rows === 1, r.checks.map(x => x.key));

  o = await org();
  r = await imp(o, { People: people, Gifts: GI(["G1", "W1", "Ada Seven", "2024-03-01", 10]), Pledges: [["Constituent ID", "Pledge Date", "Pledge Amount", "Status"], ["W99", "2025-09-01", 900, "Open"]] });
  ok("§2 a pledge with only an ID nobody has, in the file or in Steward, still says Not finished, and only that line is wrong", /^Not finished.*pledges recorded as commitments: we showed you 1, and 0 were written/.test(r.headline) && r.wrong.length === 1, [r.headline, r.wrong]);
  r = await imp(o, { People: people, Gifts: GI(["G5", "W1", "Ada Seven", "2024-08-01", 10]), Pledges: PL(["Ada Seven", "2025-09-01", 900, "Open"], ["Ada Seven", "2025-09-01", 900, "Open"]) });
  ok("§2 the same pledge on two rows is saved once, and that is a difference, not \"already here\"", r.at("pledges").written === 1 && r.at("pledges").here === 0 && r.at("pledges").ok === false, r.at("pledges"));
  r = await imp(o, { People: people, Gifts: GI(["G8", "W1", "Ada Seven", "2024-05-01", 10], ["G9", "W2", "Ben Eight", RECENT, 20]) }, { lose: 1 });
  ok("§2 a gift lost on the way is never a check mark", r.at("gifts").ok === false && r.at("cash").ok === false && r.at("giftRowsAccounted").ok === false && /gifts: we showed you 2, and 1 was written/.test(r.headline), [r.headline, r.wrong]);
  const blind = W.workbookChecks(r.sub, { ...r.c, written: { error: "no answer" } }, { error: "no answer" });
  ok("§2 a count that could not be read back says so on every line, and none is a check mark", blind.length > 4 && blind.every(x => x.readBack === false && x.ok === false), blind.filter(x => x.readBack || x.ok));
  ok("§2 ...and so does an answer that never came", W.workbookChecks(r.sub, {}, null).every(x => !x.readBack && !x.ok), "");

  console.log("\n§3 a mark in the file is kept on somebody already here");
  o = await org();
  const [ada, ben, cal, dot, eve, fay] = [await add(o, "Ada Seven", "ada7@example.com"), await add(o, "Ben Eight", "ben8@example.com", { do_not_email: true }), await add(o, "Cal Nine", "cal9@example.com", { do_not_solicit: true, deceased: true }),
    await add(o, "Dot Ten", "dot10@example.com"), await add(o, "Eve Eleven", "eve11@example.com"), await add(o, "Fay Twelve", "fay12@example.com")];
  const marked = { People: [["Constituent ID", "Name", "Email", "Status", "No Solicit", "Do Not Mail", "Do Not Email", "Notes"], ["W1", "Ada Seven", "ada7@example.com", "Deceased", "", "", "", ""], ["W2", "Ben Eight", "ben8@example.com", "Active", "Yes", "", "Yes", ""],
      ["W3", "Cal Nine", "cal9@example.com", "Active", "No", "", "", ""], ["W4", "Dot Ten", "dot10@example.com", "Active", "", "Yes", "", ""], ["W5", "Eve Eleven", "eve11@example.com", "Active", "", "", "", "Passed away last spring"], ["W6", "Fay Twelve", "fay12@example.com", "Active", "", "", "", "Do not contact"]],
    Gifts: GI(["G1", "W1", "Ada Seven", "2024-03-01", 10]) };
  r = await imp(o, marked, { opts: { noteFlags: "apply" } });
  const now = async () => Object.fromEntries(await Promise.all(Object.entries({ ada, ben, cal, dot, eve, fay }).map(async ([key, id]) => [key, marksOf(await person(id))])));
  const m1 = await now();
  ok("§3 each mark the file carries is on, and a No or a blank takes nothing off", JSON.stringify(m1) === JSON.stringify({ ada: "deceased", ben: "do_not_solicit,do_not_email", cal: "deceased,do_not_solicit", dot: "do_not_mail", eve: "deceased", fay: "do_not_contact" }), m1);
  finished("§3 ...and the end of the import counts them", r, { donors: { written: 6, here: 6 }, excluded: { shown: 5, written: 5, toCheck: 0 } });
  await assertSurfacesAgree(o.id, { token: o.tok, label: "after marks on people already here" });
  const said = await undo(o, r);
  const m2 = await now();
  ok("§3 Undo takes off what this file added, and a mark that was on before stays", JSON.stringify(m2) === JSON.stringify({ ada: "", ben: "do_not_email", cal: "deceased,do_not_solicit", dot: "", eve: "", fay: "" }), m2);
  ok("§3 ...and Undo says so", said === "Undone. 1 gift removed. The marks it put on 5 people who were already here are off. Nothing was sent. Nothing else was touched.", said);
  await assertSurfacesAgree(o.id, { token: o.tok, label: "after the undo" });

  o = await org(); const alice = await add(o, "Alice Shore", "shared@example.com"), fam = await add(o, "The Reed Family", "reed@example.com");
  r = await imp(o, { People: [["Name", "Email", "Status", "Do Not Email"], ["Bob Shore", "shared@example.com", "Deceased", "Yes"], ["Tom Reed", "reed@example.com", "Deceased", ""]], Gifts: G(["Bob Shore", "shared@example.com", 10, "2024-03-01"]) });
  // FIX-152: Bob at Alice's address is his own person, with both of his marks and his own gift
  const bobs = await q("SELECT * FROM donors WHERE org_id=$1 AND name='Bob Shore' AND deleted_at IS NULL", [o.id]), whose = await q("SELECT donor_id FROM gifts WHERE org_id=$1", [o.id]);
  ok("§3 Bob is deceased and only Alice is here, at the same address: he is somebody new with both marks and his gift, and she has none of them", bobs.length === 1 && marksOf(bobs[0]) === "deceased,do_not_email" && whose.length === 1 && whose[0].donor_id === bobs[0].id && marksOf(await person(alice)) === "" && marksOf(await person(fam)) === "", [bobs.map(marksOf), whose, marksOf(await person(alice)), marksOf(await person(fam))]);
  ok("§3 ...and the end of the import doesn't say Tom's was saved: it names the one record to check", r.at("excluded").ok === false && r.at("excluded").toCheck === 1 && r.at("excluded").written === 1 && JSON.stringify((r.c.written.notMarked || []).map(x => [x.inFile, x.here])) === JSON.stringify([["Tom Reed", "The Reed Family"]]), [r.at("excluded"), r.c.written.notMarked]);
  const { importLeadSentence, decisionsFromSubmission } = await import("../shared/importSentence.js");
  for (const [convention, order] of [["mdy", "month first"], ["dmy", "day first"]]) {   // nobody is asked: the dates in the file settle it
    const said = importLeadSentence({ decisions: decisionsFromSubmission({ conventions: [{ convention, slashCells: 3, monthFirstEvidence: 1, dayFirstEvidence: 1 }] }, {}), totals: {} });
    ok(`§3 dates read ${order} are said to follow the file, never "as you chose"`, said.includes(`Dates are read ${order}, as the dates in the file show, across 3 rows.`) && !/you chose/.test(said), said);
  }
  ok("§3 ...and the sentence at the top counts Bob, who was marked, and not Tom", /^Your file marks 1 row as deceased and 1 row as do not email\./.test(importLeadSentence({ decisions: decisionsFromSubmission(r.sub, r.c), totals: {} })), importLeadSentence({ decisions: decisionsFromSubmission(r.sub, r.c), totals: {} }));

  o = await org(); await add(o, "Ada Seven", "ada7@example.com", { do_not_email: true });
  await q("UPDATE donors SET deleted_at=NOW() WHERE org_id=$1", [o.id]);
  finished("§3 a new record that takes a mark from its twin in the Trash isn't counted as the file's", await imp(o, { People: P(ADA), Gifts: G(OLD) }), { excluded: { shown: 0, written: 0 } });

  o = await org(); const mon = await add(o, "Ada Seven", "ada7@example.com");
  r = await imp(o, { People: people, Gifts: gifts, Recurring: [["Constituent ID", "Frequency", "Amount", "Last Charge", "Card On File", "Status"], ["W1", "Monthly", 25, civilPlusDays(-90), "Visa", "Failed"]] });
  const sus = await person(mon);
  finished("§3 the monthly donor mark on somebody already here", r, { sustainers: { shown: 1, written: 1 } });
  ok("§3 ...is on their record with its amount", sus.imported_sustainer === true && Number(sus.imported_sustainer_amount) === 25, [sus.imported_sustainer, sus.imported_sustainer_amount]);
  await undo(o, r); const off = await person(mon);
  ok("§3 ...and Undo takes both off", off.imported_sustainer !== true && off.imported_sustainer_amount == null, [off.imported_sustainer, off.imported_sustainer_amount]);

  console.log("\n§4 a mark goes on the right person, and on nobody else");
  o = await org();
  const here = ["Mrs. John Shore", "John B. Reed", "Mrs. Lark", "Robert A. Poe", "Mrs. Hal Moss", "Ms. Ivy Dale", "John C. Vale", "Dr. Kit Lowe", "Lee Hart Sr.", "Mr. Max Orr"], theirs = {};
  for (const [i, name] of here.entries()) theirs[name] = await add(o, name, name.startsWith("Robert") ? "" : `p${i}@example.com`);
  const inFile = ["Mr. John Shore", "John A. Reed", "Mr. Lark", "Robert C. Poe", "Hal Moss", "Ivy Dale", "John Vale", "Kit Lowe", "Lee Hart Jr.", "Max Orr"];
  r = await imp(o, { People: [["Name", "Email", "Status"], ...inFile.map((name, i) => [name, name.startsWith("Robert") ? "rcp@example.com" : `p${i}@example.com`, "Deceased"])], Gifts: G(["Mr. John Shore", "p0@example.com", 10, "2024-03-01"]) });
  const died = []; for (const name of here) if ((await person(theirs[name])).deceased) died.push(name);
  ok("§4 another title, another middle initial or another suffix is another person: only the four that fit are marked deceased", died.join() === "Ms. Ivy Dale,John C. Vale,Dr. Kit Lowe,Mr. Max Orr", died);
  // FIX-152: another title or suffix at the same email is somebody new, with their own mark. A middle initial is a close name,
  // which still joins, and "Hal Moss" beside "Mrs. Hal Moss" doesn't say who died, so those are still named to check.
  const newOnes = (await q("SELECT name, deceased FROM donors WHERE org_id=$1 AND deleted_at IS NULL AND id <> ALL($2::text[]) ORDER BY name", [o.id, Object.values(theirs)])).map(d => `${d.name}${d.deceased ? " (died)" : ""}`);
  const poe = newOnes.filter(x => x === "Robert C. Poe (died)");   // no email on the one here: joined by name and named to check, or his own person
  ok("§4 ...Mr. John Shore, Mr. Lark and Lee Hart Jr. are three new people at those addresses, each marked", newOnes.filter(x => !poe.includes(x)).join() === "Lee Hart Jr. (died),Mr. John Shore (died),Mr. Lark (died)", newOnes);
  ok("§4 ...and the others are named to check", (r.c.written.notMarked || []).map(x => x.here).sort().join() === ["John B. Reed", "Mrs. Hal Moss", ...(poe.length ? [] : ["Robert A. Poe"])].sort().join() && r.at("excluded").ok === false, r.c.written.notMarked);
  o = await org(); const [mia, joe] = [await add(o, "Sam Reed", "sam@example.com", { middle_name: "Beth" }), await add(o, "Pat Shore", "pat@example.com", { salutation: "Mrs." })];
  r = await imp(o, { People: [["First Name", "Last Name", "Middle Name", "Title", "Email", "Status"], ["Sam", "Reed", "Adam", "", "sam@example.com", "Deceased"], ["Pat", "Shore", "", "Mr.", "pat@example.com", "Deceased"]], Gifts: G(OLD) });
  // FIX-152: Pat's record says Mrs. and the row says Mr., so he is somebody new; Sam's middle name is a close name, held and to check
  const pats = await q("SELECT id, deceased FROM donors WHERE org_id=$1 AND name='Pat Shore' AND id<>$2 AND deleted_at IS NULL", [o.id, joe]);
  ok("§4 ...also when the title and the middle name have columns of their own", marksOf(await person(mia)) === "" && marksOf(await person(joe)) === "" && r.at("excluded").toCheck === 1 && pats.length === 1 && pats[0].deceased === true, [[await person(mia), await person(joe)].map(marksOf), pats, r.at("excluded")]);

  const LETTERS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map(c => (c < "a" ? "z" + c.toLowerCase() : c));
  const NOTES = [["Husband passed away in 2021", ""], ["Has included us in a bequest", ""], ["Her mother died last spring, sent a card", ""], ["Gives in memory of his deceased wife", ""], ["Not deceased, moved to Ohio", ""], ["Passed away 2022", "deceased"], ["Deceased. Bequest received in 2023", "deceased,do_not_solicit"], ["Husband died, do not contact", "do_not_contact"],
    ["Tom passed away in 2021", ""], ["Former board chair Bill died 2020", ""], ["Mr passed away, Mrs still gives", ""], ["Significant other passed away 2021", ""], ["Deceased? please check", ""], ["Deceased, not confirmed", ""],
    ["Deceased board chair Bill was a mentor", ""], ["Passed away 2021: Tom", ""], ["He passed away in 2021", ""], ["d. Nov 2023", "deceased"], ["d. Smith sent her", ""], ["Note Persont died in March 2024", "deceased"], ["Donor has passed away", "deceased"], ["passed away last spring, widow is Helen", "deceased"], ["Deceased per obituary. Tom called us", "deceased"], ["DECEASED | Prefers email", "deceased"], ["Deceased: No", ""], ["Deceased - no", ""], ["Passed away: unknown", ""],
    ["Passed away - Tom", ""], ["Deceased - Martin", ""], ["Deceased - June", ""], ["d. 2020 - Tom", ""], ["Deceased; husband", ""], ["Deceased | Tom", ""], ["DECEASED: TOM LARK", ""], ["Deceased (Tom)", ""], ["Passed away - Husband", ""],
    ["Passed away, husband Tom", ""], ["Deceased wife was on the board", ""], ["Passed away, send condolences to spouse", "deceased"], ["DECEASED | Spouse handles giving", "deceased"]];
  const noted = [["Name", "Email", "Birthday", "Notes"], ...NOTES.map(([t], i) => [`Note Person${LETTERS[i]}`, `n${i}@example.com`, "1950-01-02", t])], said4 = {};
  o = await org(); const np = []; for (const [i] of NOTES.entries()) np.push(await add(o, `Note Person${LETTERS[i]}`, `n${i}@example.com`));
  r = await imp(o, { People: noted, Gifts: G(["Note Persona", "n0@example.com", 10, "2024-03-01"]) }, { opts: { noteFlags: "apply" } });
  for (const [i, [t]] of NOTES.entries()) said4[t] = marksOf(await person(np[i]));
  ok("§4 a note about a husband, a mother, somebody it names or a bequest marks nobody deceased, and one about the donor does", NOTES.every(([t, want]) => said4[t] === want), said4);
  const { noteSaysDonorDied } = await import("../shared/importShape/people.js");
  ok("§4 ...a name after a dash at the end of a cell comment is who wrote it; in a note it may be who died", noteSaysDonorDied("passed away last spring - Cheryl", "", { signed: true }) && !noteSaysDonorDied("passed away last spring - Cheryl", "") && !noteSaysDonorDied("Passed away - Husband", "", { signed: true }), "");
  ok("§4 ...and every one of those notes is still in the list to read", r.sub.noteMentions.length === NOTES.length && r.wrong.length === 0, [r.sub.noteMentions.length, r.wrong]);

  o = await org(); const [a4, b4, c4] = [await add(o, "Ada Seven", "ada7@example.com"), await add(o, "Ben Eight", "ben8@example.com"), await add(o, "Mrs. Cy Nine", "cy9@example.com")];
  r = await imp(o, { People: [["Constituent ID", "Name", "Email", "Status", "No Solicit"], ["W1", "Ada Seven", "ada7@example.com", "Active", ""], ["W2", "Ada Seven", "ada7@example.com", "Active", "Yes"], ["W3", "Ben Eight", "ben8@example.com", "Active", ""], ["W4", "Ben Eight", "ben8@example.com", "Deceased", ""],
    ["W5", "Mrs. Cy Nine", "cy9@example.com", "Active", ""], ["W6", "Mr. Cy Nine", "cy9@example.com", "Deceased", "Yes"]], Gifts: G(OLD) });
  const folded = [a4, b4, c4]; for (const i in folded) folded[i] = marksOf(await person(folded[i]));
  const mrCy = await q("SELECT * FROM donors WHERE org_id=$1 AND LOWER(email)='cy9@example.com' AND id<>$2 AND deleted_at IS NULL", [o.id, c4]);   // FIX-152: he is his own person
  ok("§4 two rows for one person: the second row's mark is kept, and neither of a husband's marks is put on his wife", folded.join("|") === "do_not_solicit|deceased|" && mrCy.length === 1 && marksOf(mrCy[0]) === "deceased,do_not_solicit", [folded, mrCy.map(marksOf)]);
  ok("§4 ...the line counts the three of them, and there is nobody left to check", r.at("excluded").shown === 3 && r.at("excluded").written === 3 && r.at("excluded").toCheck === 0 && r.at("excluded").ok === true, r.at("excluded"));

  const { detectExclusionColumn } = await import("../shared/customFieldShape.js"), KEYS = ["deceased", "doNotContact", "doNotSolicit", "doNotMail", "doNotEmail"], unread = [];
  for (const [h, v] of [["Do Not Contact", "Yes"], ["DNC", "x"], ["No Contact", "Y"], ["Opted Out", "Yes"], ["Don\u2019t Mail", "Yes"], ["No Mailings", "Yes"], ["No E-mail", "Yes"], ["Do Not Solicit", "Yes"], ["Is Deceased", "Yes"], ["Date of Death", "2020-02-03"], ["Date of Death", 2019], ["Deceased Date", "May 2019"], ["Flag", "Do not contact"], ["Flag", "Do not e-mail"]]) {
    const b = build({ People: [["Name", "Email", "Birthday", h], ...["Ann Lee", "Bo Fox", "Di Ray"].map((name, i) => [name, `c${i}@example.com`, "1950-01-02", v])], Gifts: G(["Ann Lee", "c0@example.com", 10, "2024-03-01"]) });
    const flag = detectExclusionColumn(h, [v, v, v]).flag.replace("deceasedDate", "deceased"), got = b.donors.map(d => KEYS.filter(x => d[x]).join()).join("|");
    if (got !== [flag, flag, flag].join("|")) unread.push(`${h} = ${v}: the screen says ${flag}, the file gave ${got || "nothing"}`);
  }
  ok("§4 every column the screen says is a mark is read as that mark", unread.length === 0, unread);
  const two = build({ People: [["Name", "Email", "Deceased", "Date of Death", "DNC", "Do Not Contact"], ["Ann Lee", "a@example.com", "", "2020-02-03", "", "Yes"], ["Bo Fox", "b@example.com", "Yes", "", "No", ""], ["Di Ray", "d@example.com", "", "unknown", "", ""]], Gifts: G(["Ann Lee", "a@example.com", 10, "2024-03-01"]) }).donors;
  ok("§4 ...both of them, when two columns say the same thing, and a blank or a No is still nothing", two.map(d => KEYS.filter(x => d[x]).join()).join("|") === "deceased,doNotContact|deceased|" && two[0].deceasedDate === "2020-02-03", two);

  console.log("\n§5 a gift waiting in an older import, and a card that is still charged");
  for (const [status, want] of [["running", { written: 0, here: 1 }], ["cancelled", { written: 1, here: 0 }]]) {
    o = await org(); const d = await add(o, "Ada Seven", "ada7@example.com"), old = newRun();
    await q("INSERT INTO import_recent_jobs (import_id,org_id,status,total,created_by,created_by_name) VALUES ($1,$2,$3,1,'u_test','Test Admin')", [old, o.id, status]);
    await q("INSERT INTO import_recent_work (id,org_id,import_id,seq,gift) VALUES ($1,$2,$3,1,$4)", ["irw_" + old, o.id, old, JSON.stringify({ donorId: d, amount: 10, date: RECENT, type: "cash", externalId: "G1" })]);
    r = await imp(o, { People: IDS(["W1", "Ada Seven", "ada7@example.com"]), Gifts: GI(["G1", "W1", "Ada Seven", RECENT, 10]) });
    const got = await q("SELECT import_id FROM gifts WHERE org_id=$1", [o.id]);
    ok(`§5 a gift left in the queue of an import that is ${status === "running" ? "stuck: that import is started again" : "being undone: this file saves it"}, and it is saved once`, got.length === 1 && got[0].import_id === (status === "running" ? old : r.runId) && r.headline === null && r.at("gifts").written === want.written && r.at("gifts").here === want.here, [got, r.headline, r.at("gifts")]);
    await q("DELETE FROM import_recent_work WHERE org_id=$1", [o.id]); await q("DELETE FROM import_recent_jobs WHERE org_id=$1", [o.id]);
  }
  o = await org();
  const live = await add(o, "Ada Seven", "ada7@example.com"), byId = await add(o, "Ben Eight", "ben8@example.com", { stripe_subscription_id: "sub_138b", stripe_subscription_status: "past_due" }), ended = await add(o, "Cy Nine", "cy9@example.com", { stripe_subscription_id: "sub_138c", stripe_subscription_status: "canceled" });
  await q("INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,status,amount,interval) VALUES ('rs138a',$1,$2,'sub_138a','active',25,'month')", [o.id, live]);
  r = await imp(o, { People: IDS(["W1", "Ada Seven", "ada7@example.com"], ["W2", "Ben Eight", "ben8@example.com"], ["W3", "Cy Nine", "cy9@example.com"]), Gifts: gifts,
    Recurring: [["Constituent ID", "Frequency", "Amount", "Last Charge", "Card On File", "Status"], ...["W1", "W2", "W3"].map(w => [w, "Monthly", 25, civilPlusDays(-90), "Visa", "Failed"])] });
  ok("§5 somebody whose card Steward already charges isn't put on the list to reconnect; somebody whose plan ended is", (await person(live)).imported_sustainer !== true && (await person(byId)).imported_sustainer !== true && (await person(ended)).imported_sustainer === true, "");
  finished("§5 ...and the end of the import counts them as already here", r, { sustainers: { shown: 3, written: 1, here: 2 } });

  console.log("\n§6 the end of the import says it in plain words, and what isn't finished yet");
  const says = (name, r, want) => { const got = { lead: r.lead, donors: r.line("donors"), gifts: r.line("gifts"), cash: r.line("cash"), big: [r.end.donors, r.end.gifts, r.end.dollars].join(), headline: r.headline };
    ok(name, Object.entries(want).every(([key, v]) => got[key] === v), got); };
  const BEN = ["Ben Eight", "ben8@example.com", ""], CY = ["Cy Nine", "cy9@example.com", ""];
  o = await org(); await add(o, "Ada Seven", "ada7@example.com");
  says("§6 one person, already here, and a gift from this month", await imp(o, { People: P(ADA), Gifts: G(NEW) }),
    { lead: "1 donor already in Steward and 1 gift, $10.00, all of it accounted for.", donors: "1, already in Steward ✓", gifts: "1 ✓", cash: "$10.00 ✓", big: "1,1,10", headline: null });
  await add(o, "Ben Eight", "ben8@example.com");
  says("§6 one new person and two already here", await imp(o, { People: P(ADA, BEN, CY), Gifts: G(["Ada Seven", "ada7@example.com", 40, "2024-04-01"], ["Ben Eight", "ben8@example.com", 100, "2024-04-02"], ["Cy Nine", "cy9@example.com", 125, RECENT]) }),
    { lead: "1 new donor, 2 already in Steward, and 3 gifts, $265.00, all of it accounted for.", donors: "1 new, 2 already in Steward ✓", gifts: "3 ✓", big: "3,3,265" });
  o = await org();
  says("§6 everybody new: the sentence stays as it was", await imp(o, file), { lead: "2 donors and 2 gifts, $30.00, all of it accounted for.", donors: "2 ✓", gifts: "2 ✓", big: "2,2,30" });
  r = await imp(o, file);
  says("§6 the same file again: nothing new to add", r, { lead: "Nothing new to add: 2 donors and 2 gifts were already in Steward.", donors: "2, already in Steward ✓", gifts: "0 added, 2 already here ✓", cash: "$0.00 added, $30.00 already here ✓", big: "2,0,0", headline: null });
  says("§6 ...and not when the file added so much as a pledge", await imp(o, { ...file, Pledges: PL(["Ben Eight", "2025-10-01", 50, "Open"]) }), { lead: "2 donors already in Steward and 0 gifts, $0.00, all of it accounted for." });

  says("§6 ...nor when a row in it couldn't be read and was refused", await imp(o, { ...file, Gifts: GI(["G1", "W1", "Ada Seven", "2024-03-01", 10], ["G2", "W2", "Ben Eight", RECENT, 20], ["G4", "W2", "Ben Eight", "2024-03-09", "abc"]) }), { lead: "2 donors already in Steward and 0 gifts, $0.00, all of it accounted for." });

  o = await org(); const handed = await add(o, "Ada Seven", "ada7@example.com");
  await api("POST", `/donors/${handed}/gifts`, o.tok, { amount: 10, date: "2024-03-01", type: "cash" });
  r = await imp(o, { People: P(ADA), Gifts: G(OLD) });
  says("§6 a gift Steward will ask about has no check mark, and isn't \"nothing new\"", r, { lead: "1 donor already in Steward and 0 gifts, $0.00, all of it accounted for.", gifts: "0 added, 1 waiting for your answer", cash: "$0.00 added, $10.00 waiting for your answer", headline: null });
  ok("§6 ...and it says where to answer it", r.end.waiting === "1 gift looks like one already in Steward, so it wasn't added. Answer it under Connections, Statement imports.", r.end.waiting);
  const three = W.workbookEnd(r.sub, { ...r.c, reconciliation: { ...r.c.reconciliation, skippedReasons: { same_gift_asked: { rows: 3, dollars: 30 } } } }, r.sem).waiting;
  ok("§6 ...and for three", three === "3 gifts look like ones already in Steward, so they weren't added. Answer them under Connections, Statement imports.", three);

  o = await org(); const wife = await add(o, "Alice Shore", "shared@example.com");
  r = await imp(o, { People: [["Name", "Email", "Status"], ["Bob Shore", "shared@example.com", "Deceased"]], Gifts: G(["Bob Shore", "shared@example.com", 10, "2024-03-01"]) });
  if (r.at("excluded").toCheck) ok("§6 a deceased row that matched a different name is to check, by name, and it isn't \"Not finished\"", r.headline === null && r.line("excluded") === "0 marked, 1 to check" && !/deceased/.test(r.lead)
    && JSON.stringify(r.end.toCheck) === JSON.stringify(["Your file says Bob Shore is deceased. That row matched Alice Shore, a different name, so nobody was marked deceased. Check Alice Shore's record."]), [r.headline, r.line("excluded"), r.end.toCheck, r.lead]);
  else ok("§6 a deceased row with a different name is a person of its own", (await person(wife)).deceased !== true && r.headline === null, r.line("excluded"));
  const mixed = W.workbookEnd(r.sub, { ...r.c, written: { ...r.c.written, notMarked: [{ inFile: "", here: "Alice Shore" }, { inFile: "alice shore", here: "Alice Shore" }, { inFile: "Bob Shore", here: "" }] } }, r.sem).toCheck;
  ok("§6 ...with no name in the file, the same name with another title, and no name on the record", JSON.stringify(mixed) === JSON.stringify(["A row in your file says somebody is deceased, and gives no name. That row matched Alice Shore, so nobody was marked deceased. Check Alice Shore's record.",
    "Your file says alice shore is deceased. That row matched Alice Shore, but their title, middle name or suffix differs, so nobody was marked deceased. Check Alice Shore's record.",
    "Your file says Bob Shore is deceased. That row matched somebody with no name, a different name, so nobody was marked deceased. Check that record."]), mixed);

  // a gift from this month whose turn came and that couldn't be saved (over the most the database takes for one gift): the server says whose, and the screen stops counting it
  o = await org(); const wasHere = await add(o, "Ada Seven", "ada7@example.com"), stuck = newRun();
  await q("INSERT INTO import_recent_jobs (import_id,org_id,status,total,created_by,created_by_name) VALUES ($1,$2,'running',2,'u_test','Test Admin')", [stuck, o.id]);
  for (const [i, g] of [{ amount: 10, date: RECENT, externalId: "G1" }, { amount: 200000000, date: RECENT, externalId: "G2" }].entries())
    await q("INSERT INTO import_recent_work (id,org_id,import_id,seq,gift) VALUES ($1,$2,$3,$4,$5)", [`irw${i}_${stuck}`, o.id, stuck, i, JSON.stringify({ donorId: wasHere, type: "cash", ...g })]);
  await imp(o, { People: IDS(["W1", "Ada Seven", "ada7@example.com"]), Gifts: GI(["G1", "W1", "Ada Seven", RECENT, 10]) });
  await q("UPDATE donors SET name='Ada Marlowe' WHERE id=$1", [wasHere]);
  const lost = (await api("GET", `/imports/${stuck}/progress`, o.tok)).body.errors || [], [kept] = await q("SELECT errors FROM import_recent_jobs WHERE import_id=$1", [stuck]);
  ok("§6 a recent gift that couldn't be saved says whose it is and how much, by the name they have now, and the job itself keeps no name", lost.length === 1 && lost[0].name === "Ada Marlowe" && lost[0].amount === 200000000 && !lost[0].asked && !/Ada/.test(JSON.stringify(kept.errors)), [lost, kept]);
  o = await org();
  r = await imp(o, { People: P(ADA), Gifts: G(OLD, ["Ada Seven", "ada7@example.com", 40, RECENT]) });
  const after = W.workbookEnd(r.sub, r.c, r.sem, lost.map(e => ({ ...e, amount: 40 }))), gone = after.checks.find(x => x.key === "gifts"), cash = after.checks.find(x => x.key === "cash");
  ok("§6 ...and the screen says so, counts one gift, and has no check mark on it", after.late === "1 recent gift couldn't be saved: Ada Marlowe, $40.00." && after.gifts === 1 && after.dollars === 10 && gone.differs && !gone.ok && cash.differs && after.totals.balanced === false && !/accounted for/.test(leadOf(r.sub, r.c, r.sem, after)), [after.late, gone, cash, leadOf(r.sub, r.c, r.sem, after)]);
  const creditOnly = W.workbookEnd(r.sub, r.c, r.sem, [{ saved: true, donorId: "x", amount: 40, name: "Ada Seven", error: "credit" }]), clean = W.workbookEnd(r.sub, r.c, r.sem, []);
  ok("§6 ...a gift that is in, whose credit alone couldn't be written, is not called unsaved", creditOnly.late === null && JSON.stringify(creditOnly) === JSON.stringify(clean), creditOnly);
  const askedLate = W.workbookEnd(r.sub, r.c, r.sem, [{ asked: true, donorId: "x", amount: 40, name: "Ada Seven" }]), waits = askedLate.checks.find(x => x.key === "gifts");
  ok("§6 ...and one Steward asks about by then is waiting, not lost", askedLate.late === null && /^1 gift looks like one already in Steward/.test(askedLate.waiting) && waits.waiting === 1 && waits.written === 1 && !waits.differs, [askedLate.waiting, waits]);
  const seven = W.workbookEnd(r.sub, r.c, r.sem, Array.from({ length: 7 }, (_, i) => ({ amount: 1000 + i, name: i ? `Ada ${i}` : null }))).late;
  ok("§6 ...and seven of them name five", seven === "7 recent gifts couldn't be saved: somebody no longer in Steward, $1,000.00; Ada 1, $1,001.00; Ada 2, $1,002.00; Ada 3, $1,003.00; Ada 4, $1,004.00; and 2 more.", seven);
  o = await org();
  r = await imp(o, { People: people, Gifts: GI(["G1", "W1", "Ada Seven", "2024-03-01", 10]), Pledges: [["Constituent ID", "Pledge Date", "Pledge Amount", "Status"], ["W99", "2025-09-01", 900, "Open"]] });
  says("§6 what really wasn't saved still says Not finished, with both numbers", r, { headline: "Not finished: what we showed you and what was written differ. pledges recorded as commitments: we showed you 1, and 0 were written. Undo puts everything back." });
  ok("§6 ...on its own line too, and the sentence at the top doesn't say it's all accounted for", r.line("pledges") === "shown 1 · written 0" && !/accounted for/.test(r.lead), [r.line("pledges"), r.lead]);
  const unread6 = W.workbookEnd(r.sub, { ...r.c, written: { error: "no answer" } }, { error: "no answer" });
  ok("§6 a count that could not be read back is never a check mark, or \"accounted for\"", unread6.checks.every(x => { const said = W.receiptLineWords(x, fig); return !said.mark && /not read back$/.test(said.text); }) && unread6.totals.balanced === false, unread6.totals);

  console.log("\n§7 a Spouse column fills a blank for somebody already here, and never greets \"None\" (FIX-316)");
  const spouseOf = async id => (await person(id)).spouse_name, G7 = await import("../shared/greeting.js");
  const bySheet = async (o, rows, fileName = "people.csv") => { const importId = newRun(), c = await api("POST", "/sheet-import/commit", o.tok, { fileName, sheets: [{ name: "Sheet1", grid: rows }], answers: {}, importId }); return { ...c, id: (c.body && c.body.importId) || importId }; };
  const byBook = async (o, rows) => { const r = await imp(o, { People: rows }), said = r.c.spouses || null; return { status: 200, id: r.runId, body: { sentence: said ? said.sentence : "" } }; };
  for (const [door, bring] of [["a spreadsheet", bySheet], ["a workbook", byBook]]) {
    o = await org(); const mk = (name, e, set) => add(o, name, e, set), H = ["Name", "Email", "Spouse"];
    const des = await mk("Desmond Vale", "des@example.com"), ode = await mk("Ode Finch", "ode@example.com", { spouse_name: "Marguerite Finch" }), off = await mk("Cleo Hart", "cleo@example.com", { spouse_name: "" }), same = await mk("Ivo Lark", "ivo@example.com", { spouse_name: "Jo Lark" });
    const pia = await mk("Pia Moss", "pia@example.com"), sam = await mk("Sam Moss", "sam@example.com"), fund = await mk("Oak Fund", "oak@example.com", { kind: "organisation" }), one7 = await mk("Uma Reed", "uma@example.com"), two7 = await mk("Vic Reed", "vic@example.com"), late = await mk("Lou Dell", "lou@example.com"), non = await mk("Noni Cole", "noni@example.com"), self = await mk("Selma Pike", "selma@example.com");
    await q("INSERT INTO donor_relationships (id,org_id,donor_id_a,donor_id_b,relationship_type,created_by,created_by_name) VALUES ($1,$2,$3,$4,'spouse','u_test','Test Admin')", ["dr_" + o.id, o.id, pia, sam]);
    const r7 = await bring(o, [H, ["Desmond Vale", "des@example.com", "Ruth Vale"], ["Ode Finch", "ode@example.com", "Someone Else"], ["Cleo Hart", "cleo@example.com", "Old Name"], ["Ivo Lark", "ivo@example.com", "jo  lark"], ["Pia Moss", "pia@example.com", "Another Name"], ["Oak Fund", "oak@example.com", "Jo Oak"],
      ["Uma Reed", "uma@example.com", "Vic Reed"], ["Vic Reed", "vic@example.com", "Uma Reed"], ["Lou Dell", "lou@example.com", "Bea Dell (deceased)"], ["Noni Cole", "noni@example.com", "N/A"], ["Selma Pike", "selma@example.com", "Selma Pike"],
      ["New None", "nn@example.com", "None"], ["New Late", "nl@example.com", "late husband Tom"], ["New Wed", "nw@example.com", "Pat Wed"]]);
    const now = { des: await spouseOf(des), ode: await spouseOf(ode), off: await spouseOf(off), same: await spouseOf(same), pia: await spouseOf(pia), fund: await spouseOf(fund), one7: await spouseOf(one7), two7: await spouseOf(two7), late: await spouseOf(late), non: await spouseOf(non), self: await spouseOf(self) };
    ok(`§7 ${door}: only a blank is filled; a name, a cleared name, a linked partner, a partner with a row and an organization stay`, JSON.stringify(now) === JSON.stringify({ des: "Ruth Vale", ode: "Marguerite Finch", off: "", same: "Jo Lark", pia: null, fund: null, one7: null, two7: null, late: null, non: null, self: null }), now);
    const fresh = Object.fromEntries((await q("SELECT name, spouse_name, kind FROM donors WHERE org_id=$1 AND name LIKE 'New %'", [o.id])).map(d => [d.name, G7.greetingName({ name: d.name, spouseName: d.spouse_name })])), d7 = await person(des);
    ok(`§7 ${door}: nobody is greeted "and None" or with somebody who has died`, fresh["New None"] === "New" && fresh["New Late"] === "New" && fresh["New Wed"] === "New and Pat" && G7.greetingName({ name: d7.name, spouseName: d7.spouse_name }) === "Desmond and Ruth", fresh);
    const notes = (await q("SELECT d.name, i.note, i.created_by FROM interactions i JOIN donors d ON d.id=i.donor_id WHERE d.org_id=$1 AND i.note LIKE '%Spouse or partner: %' ORDER BY d.name", [o.id]));
    ok(`§7 ${door}: the words about somebody who has died are kept on the timeline`, notes.length === 2 && /Bea Dell \(deceased\)$/.test(notes[0].note) && /late husband Tom$/.test(notes[1].note) && notes.every(x => x.created_by), notes);
    const WORDS = "Added a spouse or partner's name for 1 person already here. 1 name in the file differs from the spouse or partner already on the record, which was kept.";
    if (door === "a workbook") await api("POST", "/imports", o.tok, { id: r7.id, name: "people", sourceFilename: "people.xlsx", shape: "workbook", summary: {} });
    const seen = (await api("GET", `/imports/${r7.id}`, o.tok)).body.import, facts = require("../server/imports/receiptPdf").receiptFacts(seen, null, "America/New_York");
    ok(`§7 ${door}: the result, the saved receipt and its PDF say the same words`, String(r7.body.sentence).endsWith(WORDS) && seen.spousesSentence === WORDS && facts.footing.includes(WORDS), [r7.body.sentence, seen.spousesSentence, facts.footing]);
    await assertSurfacesAgree(o.id, { token: o.tok, step: `§7 ${door}` }).then(() => ok(`§7 ${door}: the truth check agrees`, true), e => ok(`§7 ${door}: the truth check agrees`, false, e.message));
    await undoAndWait(BASE, o.tok, r7.id);
    ok(`§7 ${door}: Undo takes the filled name off and leaves the others`, (await spouseOf(des)) === null && (await spouseOf(ode)) === "Marguerite Finch" && (await spouseOf(off)) === "", [await spouseOf(des), await spouseOf(ode), await spouseOf(off)]);
    const again = await bring(o, [H, ["Desmond Vale", "des@example.com", "Ruth Vale"]], "two.csv"); await api("PATCH", `/donors/${des}/spouse`, o.tok, { spouseName: "Ruthie Vale" }); await undoAndWait(BASE, o.tok, again.id);
    ok(`§7 ${door}: a name corrected here after the import stays through Undo`, (await spouseOf(des)) === "Ruthie Vale", await spouseOf(des));
  }
  // what a run with no gift and nobody new says
  o = await org(); await add(o, "Desmond Vale", "des@example.com"); const F7 = [["Name", "Email", "Spouse"], ["Desmond Vale", "des@example.com", "Ruth Vale"]];
  const s1 = await bySheet(o, F7), s2 = await bySheet(o, [F7[0].map(h => (h === "Name" ? "Full Name" : h)), F7[1]], "b.csv"), s3 = await bySheet(o, [["Name", "Email", "Notes"], ["Desmond Vale", "des@example.com", ""], ["", "x1@example.com", "likes tea"], ["", "x2@example.com", ""]], "c.csv");
  ok("§7 \"every row was already here\" is said only when it is so", s1.body.sentence === "No new people or gifts. Added a spouse or partner's name for 1 person already here." && s2.body.sentence === "Nothing new: every row in this file was already here." && s3.body.sentence === "No new gifts or people were added: 1 row was already here and 2 rows were set aside.", [s1.body, s2.body.sentence, s3.body.sentence].map(x => x.sentence || x));
  // a cleared name through a merge, and through the Undo of a couple's split
  const DH = require("../server/dataHealth/dataHealth"), pickOf = (k, x) => [DH.defaultChoices, DH.keptFirstChoices].map(f => { const c = f({ id: "k", ...k }, { id: "o", ...x }); return ({ kept: k, other: x }[c.spouse_name] || {}).spouse_name; });
  ok("§7 in a merge a cleared name never beats a real one, and outlasts a blank", JSON.stringify([pickOf({ spouse_name: "" }, { spouse_name: "Ruth" }), pickOf({ spouse_name: null }, { spouse_name: "" }), pickOf({ spouse_name: "" }, { spouse_name: null })]) === JSON.stringify([["Ruth", "Ruth"], ["", ""], ["", ""]]), "");

  // §8 FIX-260: a gift that waits for an answer says so, and "Nothing new" only when it's true (tests/lib/importedGiftChecks.js).
  await require("./lib/importedGiftChecks").waiting();

  // §9 FIX-194: who a workbook brings in, and who it leaves out.
  await require("./lib/fix194Checks").checks({ org, add, build, imp, undo, GR, W });

  await wipe();
  await closeDb();
  summary();
})().catch(async e => { console.error(e); await closeDb().catch(() => {}); process.exit(1); });
