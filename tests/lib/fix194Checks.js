// tests/lib/fix194Checks.js · FIX-194. WHO A WORKBOOK BRINGS IN, AND WHO IT LEAVES OUT. Run by tests/fix138-import-receipt.test.js (§9).
//
// Each file goes through the workbook screen's builder and its two routes, and three things are read beside each other: what the
// screen shows, what the end of the import says, and what the database has.
//
// What would make it fail: counting the added people as rows of the People sheet; leaving the skipped people out of the linker, so
// their own gift brings them back; ignoring "Skip these rows" on Gifts; dropping the marks of a row with only an email; letting
// Continue through with a second People sheet.
"use strict";
const { ok, q, api } = require("../helpers");
const { assertSurfacesAgree } = require("./surfacesAgree");

const P = (...r) => [["Name", "Email", "Status"], ...r], G = (...r) => [["Donor Name", "Email", "Gift Date", "Amount"], ...r], PL = (...r) => [["Donor Name", "Email", "Pledge Date", "Pledge Amount", "Status"], ...r];
const ADA = ["Ada Seven", "ada7@example.com", ""], BEN = ["Ben Eight", "ben8@example.com", ""], CY = ["Cy Nine", "cy9@example.com", ""];
const g = (who, amount, day = "2024-03-01") => [who[0], who[1], day, amount], DEE = ["Dee Ten", "dee10@example.com"], DNC = "Do Not Contact";
const MARKS = ["deceased", "do_not_contact", "do_not_solicit", "do_not_mail", "do_not_email"];

async function checks({ org, add, build, imp, undo, GR, W }) {
  const WP = await import("../../shared/workbookPeopleWords.js");
  const db = async o => (await q(`SELECT d.name, d.email, d.external_donor_id AS xid, d.tags, ${MARKS.map(m => "d." + m).join(", ")}, (SELECT COALESCE(SUM(amount), 0)::float FROM gifts x WHERE x.donor_id = d.id) AS gave,
      (SELECT COUNT(*)::int FROM pledges p WHERE p.donor_id = d.id) AS pledges FROM donors d WHERE d.org_id = $1 AND d.deleted_at IS NULL ORDER BY d.name, d.external_donor_id`, [o.id]))
    .map(d => [d.name, d.gave, d.pledges || "", MARKS.filter(m => d[m]).join("+"), d.xid || "", /needs-name/.test(d.tags || "") ? "needs-name" : ""].join("|").replace(/\|+$/, ""));
  const refused = sub => sub.refusals.map(x => `${x.sheet} ${x.line} ${x.reason}${x.dollars ? " " + x.dollars : ""}`).sort().join("; ");
  const preview = async (o, sub) => (await api("POST", "/donors/import-combined", o.tok, { dryRun: true, matchPeople: true, identityResolved: true, gifts: [], donors: sub.donors.map(d => ({ name: d.name, email: d.email || "", externalDonorId: d.externalDonorId || "" })),
    added: sub.people.added.map(a => a.index), emailMarks: sub.emailMarks })).body;
  // One file: nothing stops it, it finishes, and the people, their dollars and their marks are these. `here` is what stands first.
  const file = async (name, sheets, want, { opts, o: on, refusals = "", added = [], toCheck = 0 } = {}) => {
    const o = on || await org(), r = await imp(o, sheets, { opts }), have = await db(o);
    ok(`§9 ${name}`, GR.workbookUnbalanced(r.sub).length === 0 && r.headline === null && r.wrong.length === (toCheck ? 1 : 0) && r.at("excluded").toCheck === toCheck && have.join("; ") === want.join("; ") && refused(r.sub) === refusals && r.sub.people.added.map(a => a.name).join() === added.join(),
      { have, refused: refused(r.sub), added: r.sub.people.added, headline: r.headline, wrong: r.wrong, stop: GR.workbookUnbalanced(r.sub) });
    return { o, r };
  };
  const skip = (sheet, ...lines) => ({ hide: { [sheet]: lines }, answers: { hidden_rows: "skip" } });

  console.log("\n§9 people only another sheet names, rows she skipped, and rows with no name (FIX-194)");
  let { o, r } = await file("somebody only the gifts name comes in, with the gift", { People: P(ADA, BEN), Gifts: G(g(ADA, 10), g(DEE, 20), g(["Dee Ten", ""], 5)) }, ["Ada Seven|10", "Ben Eight|0", "Dee Ten|25"], { added: ["Dee Ten"] });
  const w = WP.addedWords(r.sub, 0);
  ok("§9 ...and the screen names them, with their gifts and the first row", w.head === "1 person is on your Gifts sheet but not on your People sheet. They come in too, with 2 gifts, $25.00." && w.rows.join() === "Dee Ten, dee10@example.com: 2 gifts, $25.00 (Gifts, row 3)", w);
  await assertSurfacesAgree(o.id, { token: o.tok, label: "after somebody only the gifts name came in" });
  await undo(o, r);
  ok("§9 ...and Undo takes them out with the rest", (await db(o)).length === 0, await db(o));
  o = await org(); await add(o, "Dee Ten", "dee10@example.com");
  const two = build({ People: P(ADA), Gifts: G(g(DEE, 20), g(["Flo Vale", "flo@example.com"], 5)) });
  ok("§9 one of two added people who is already in Steward is said to be", / 1 of them is already in Steward\.$/.test(WP.addedWords(two, (await preview(o, two)).addedHere).head), WP.addedWords(two, (await preview(o, two)).addedHere));
  ({ r } = await file("the same with somebody already here: there is still one of them", { People: P(ADA), Gifts: G(g(DEE, 20)) }, ["Ada Seven|0", "Dee Ten|20"], { o, added: ["Dee Ten"] }));
  await undo(o, r);
  ok("§9 ...and Undo leaves the one who was here", (await db(o)).join() === "Dee Ten|0", await db(o));
  const ID = (...rows) => [["Donor ID", "Name", "Email", "Status"], ...rows], GI = (...rows) => [["Donor ID", "Donor Name", "Email", "Gift Date", "Amount"], ...rows];
  await file("two people with one name and two IDs are two, and each keeps the ID", { People: ID(["D1", ...ADA]), Gifts: GI(["D9", ...g(["John Smith", ""], 20)], ["D10", ...g(["John Smith", ""], 30)], ["D9", ...g(["", ""], 1)]) },
    ["Ada Seven|0|||D1", "John Smith|30|||D10", "John Smith|21|||D9"], { added: ["John Smith", "John Smith"] });
  o = await org(); await add(o, "Dee Ten", "old@example.com", { external_donor_id: "D9" });
  await file("somebody here under that ID with another email is found by it", { People: ID(["D1", ...ADA]), Gifts: GI(["D9", ...g(DEE, 20)]) }, ["Ada Seven|0|||D1", "Dee Ten|20|||D9"], { o, added: ["Dee Ten"] });
  await file("a giver with only an email is named by it, as typed, and tagged", { People: P(ADA), Gifts: G(g(ADA, 10), g(["", "solo@example.com"], 20)) }, ["Ada Seven|10", "solo@example.com|20||||needs-name"], { added: ["solo@example.com"] });
  o = await org(); await add(o, "Cora Lane", "lane@example.com"); await add(o, "Dmitri Vance", "lane@example.com");
  await file("...and never lands on the first of two people here who share it", { People: P(ADA), Gifts: G(g(["", "lane@example.com"], 20)) }, ["Ada Seven|0", "Cora Lane|0", "Dmitri Vance|0", "lane@example.com|20||||needs-name"], { o, added: ["lane@example.com"] });
  await file("...nor on somebody in the file who shares it: the row is listed", { People: P(["Cora Lane", "lane@example.com", ""], ["Dmitri Vance", "lane@example.com", ""]), Gifts: G(g(["", "lane@example.com"], 20)) }, ["Cora Lane|0", "Dmitri Vance|0"], { refusals: "Gifts 2 no_donor_match 20" });

  ({ o, r } = await file("a hidden row she skips stays out, and so do its gift, pledge and monthly gift", { People: P(ADA, ["Ben Eight", "ben8@example.com", "Deceased"], CY), Gifts: G(g(ADA, 10), g(BEN, 100)), Pledges: PL(["Ben Eight", "ben8@example.com", "2025-09-01", 900, "Open"], ["Ada Seven", "ada7@example.com", "2025-09-01", 50, "Open"]),
    Recurring: [["Donor Name", "Email", "Amount", "Frequency", "Last Charge", "Status"], ["Ben Eight", "ben8@example.com", 25, "Monthly", "2026-12-15", "Active"]] }, ["Ada Seven|10|1", "Cy Nine|0"],
    { opts: skip("People", 3), refusals: "Gifts 3 giver_skipped_by_choice 100; People 3 hidden_row_skipped_by_choice; Pledges 2 pledger_skipped_by_choice" }));
  ok("§9 ...the monthly row says why, and the sheet's dollars still add up", r.sub.recurring.listed.map(x => x.sentence).join() === "Row 2: Ben Eight, $25, you chose to skip this person." && r.sub.totals.refusedDollars === 100 && r.sub.reconciliation.perSheet[0].refused === 1, [r.sub.recurring.listed, r.sub.totals]);
  await file("a skipped second row of somebody she kept changes nothing: they come in, with their gifts", { People: P(ADA, BEN, BEN), Gifts: G(g(BEN, 20)) }, ["Ada Seven|0", "Ben Eight|20"], { opts: skip("People", 4), refusals: "People 4 hidden_row_skipped_by_choice" });
  await file("a skipped name doesn't catch somebody else with that name and another email or ID", { People: ID(["D1", ...ADA], ["D2", "John Smith", "js@example.com", ""]), Gifts: GI(["D1", ...g(ADA, 1)], ["D9", ...g(["John Smith", "other@example.com"], 20)]) }, ["Ada Seven|1|||D1", "John Smith|20|||D9"],
    { opts: skip("People", 3), refusals: "People 3 hidden_row_skipped_by_choice", added: ["John Smith"] });
  await file("a skipped row and a missing person don't cancel each other", { People: P(ADA, BEN, CY), Gifts: G(g(ADA, 10), g(DEE, 20)) }, ["Ada Seven|10", "Cy Nine|0", "Dee Ten|20"], { opts: skip("People", 3), refusals: "People 3 hidden_row_skipped_by_choice", added: ["Dee Ten"] });
  await file("a hidden gift row she skips isn't saved", { People: P(ADA, BEN), Gifts: G(g(ADA, 10), g(BEN, 20)) }, ["Ada Seven|10", "Ben Eight|0"], { opts: skip("Gifts", 3), refusals: "Gifts 3 hidden_row_skipped_by_choice 20" });
  await file("...nor a hidden pledge row", { People: P(ADA), Gifts: G(g(ADA, 10)), Pledges: PL(["Ada Seven", "ada7@example.com", "2025-09-01", 50, "Open"], ["Ada Seven", "ada7@example.com", "2025-10-01", 60, "Open"]) }, ["Ada Seven|10|1"], { opts: skip("Pledges", 3), refusals: "Pledges 3 hidden_row_skipped_by_choice" });

  await file("a People row with no name and no email is set aside, and nobody else is lost", { People: [["Name", "Email", "Phone"], ["Ada Seven", "ada7@example.com", ""], ["", "", "555-010-1009"], ["Ben Eight", "ben8@example.com", ""]], Gifts: G(g(ADA, 10)) }, ["Ada Seven|10", "Ben Eight|0"], { refusals: "People 3 person_no_name" });
  await file("one with only an email adds nobody", { People: P(ADA, ["", "solo@example.com", ""]), Gifts: G(g(ADA, 10)) }, ["Ada Seven|10"], { refusals: "People 3 email_only" });
  await file("...unless a gift is theirs: the money isn't lost", { People: P(ADA, ["", "solo@example.com", DNC]), Gifts: G(g(["", "solo@example.com"], 20)) }, ["Ada Seven|0", "solo@example.com|20||do_not_contact||needs-name"]);
  for (const [name, rows] of [["first", [["", "ada7@example.com", DNC], ADA]], ["last", [ADA, ["", "ada7@example.com", DNC]]]])
    await file(`...and the email of one person in the file is that person's row, when it comes ${name}`, { People: P(...rows), Gifts: G(g(ADA, 10)) }, ["Ada Seven|10||do_not_contact"]);

  ({ r } = await file("somebody only a pledge names comes in with the pledge", { People: P(ADA), Gifts: G(g(ADA, 10)), Pledges: PL(["Marta Quill", "marta@example.com", "2025-09-01", 900, "Open"], ["Ada Seven", "", "2025-09-01", "abc", "Open"]) }, ["Ada Seven|10", "Marta Quill|0|1"], { added: ["Marta Quill"], refusals: "Pledges 3 unreadable_amount" }));
  ok("§9 ...and is listed beside the pledge", WP.addedWords(r.sub).rows.join() === "Marta Quill, marta@example.com: a pledge (Pledges)", WP.addedWords(r.sub));

  await file("a pledge that spells a name another way, or that says only a name somebody here has too, is saved on the person the screen found", { People: P(["Robert Lane", "lane@example.com", ""], ["Dmitri Vance", "lane@example.com", ""]), Gifts: G(g(["Bob Lane", "lane@example.com"], 5)), Pledges: PL(["Bob Lane", "lane@example.com", "2025-09-01", 900, "Open"]) }, ["Dmitri Vance|0", "Robert Lane|5|1"]);
  o = await org(); await add(o, "Marta Quill", "m@example.com");
  await file("...the second of those", { People: P(["Marta Quill", "marta2@example.com", ""]), Gifts: G(g(["Marta Quill", ""], 5)), Pledges: PL(["Marta Quill", "", "2025-09-01", 900, "Open"]) }, ["Marta Quill|0", "Marta Quill|5|1"], { o });
  // The key that says a pledge is already here stays the one older versions saved: from the row's own words. Somebody else's pledge holding it doesn't hide this one.
  const PID = (...rows) => [["Donor ID", "Donor Name", "Email", "Pledge Date", "Pledge Amount", "Status"], ...rows.map(x => [...x.slice(0, 2), "", "2025-09-01", x[2], "Open"])];
  const known = { People: ID(["D1", ...ADA], ["D2", "Robert Lane", "lane@example.com", ""]), Gifts: GI(["D1", ...g(ADA, 1)]), Pledges: PID(["D2", "Bob Lane", 900], ["D1", "", 70], ["D2", "", 70]) }, once = ["Ada Seven|1|1||D1", "Robert Lane|0|2||D2"];
  o = await org(); await file("two people's pledges given by ID alone, the same amount and day, are both saved", known, once, { o });
  const keys = async () => (await q("SELECT p.idempotency_key AS k, d.name FROM pledges p JOIN donors d ON d.id = p.donor_id WHERE p.org_id=$1 ORDER BY p.amount DESC, d.name", [o.id])).map(x => `${x.name} ${x.k}`), saved = await keys();
  ok("§9 ...each under the key older versions used, where it's free", saved[0] === "Robert Lane import:pledge:Bob Lane:900:2025-09-01" && saved[1] === "Ada Seven import:pledge::70:2025-09-01" && saved.length === 3, saved);
  ({ r } = await file("...so the same file again adds no pledge", known, once, { o }));
  await q("DELETE FROM pledges WHERE org_id=$1 AND idempotency_key='import:pledge::70:2025-09-01'", [o.id]);
  await file("...and once Ada's is gone, hers comes back and nobody else's doubles", known, once, { o });
  await file("a gift with only a name two people on People share is listed, never given to the first", { People: P(["John Smith", "j1@example.com", ""], ["John Smith", "j2@example.com", ""]), Gifts: G(g(["John Smith", ""], 20), g(["John Smith", "j2@example.com"], 5)) }, ["John Smith|0", "John Smith|5"], { refusals: "Gifts 2 no_donor_match 20" });

  const second = build({ Individuals: P(ADA, BEN), Organizations: P(["Harbor Bank", "giving@example.com", ""], ["Tide Foundation", "t@example.com", ""]), Gifts: G(g(ADA, 10)) }), ask = WP.secondSheets(second.roled);
  ok("§9 a second sheet of people stops Continue and says what to do", ask.length === 1 && WP.secondWhy(ask) === "Choose what to do with Organizations first."
    && ask[0].text === "Steward reads one Donors sheet from a workbook, and it will read Individuals. To bring these 2 rows in, copy them onto Individuals and choose the file again. To go on without them, set this sheet to “Not data”.", ask);
  ok("§9 ...until she leaves it out", WP.secondSheets(second.roled.map(s => (s.name === "Organizations" ? { ...s, role: "chrome" } : s))).length === 0, "");
  const SCREEN = require("fs").readFileSync(require("path").join(__dirname, "..", "..", "client/src/components/WorkbookImport.jsx"), "utf8");
  ok("§9 ...and the screen's button waits on that list", /disabled: !importables\.length \|\| second\.length > 0, testid: "wb-continue"/.test(SCREEN), "");
  const setup = (await import("../../shared/setupFiles.js")).readSetupFiles([{ name: "people.csv", text: "Name,Email,Phone\nAda Seven,ada7@example.com,1\nBen Eight,ben8@example.com,2" }, { name: "more.csv", text: "Name,Email,Phone\nCy Nine,cy9@example.com,3" }]);
  ok("§9 ...and setup names the sheet it didn't read", setup.setAside.map(x => `${x.file} ${x.rows} ${x.reason}`).join() === "more.csv 1 second_sheet", setup.setAside);

  console.log("\n§9 a \"do not\" beside only an email is kept");
  const only = email => ({ People: P(ADA, ["", email, DNC]), Gifts: G(g(ADA, 10)) }), marked = "People 3 email_only_marked";
  o = await org(); await add(o, "Cora Lane", "lane@example.com"); await add(o, "Dmitri Vance", "lane@example.com", { do_not_contact: true }); const sub = build(only("lane@example.com")), said = WP.emailMarkWords(sub, (await preview(o, sub)).emails);
  ok("§9 the screen says whose it is before anything is saved", said.head === "1 row on your People sheet has only an email and says do not contact. Nobody is added for it. Everybody with that email is marked." && /^row 3: lane@example\.com \((Cora Lane and Dmitri Vance|Dmitri Vance and Cora Lane)\), do not contact$/.test(said.rows.join()), said);
  ({ r } = await file("everybody here with the email is marked, and nobody is added", only("lane@example.com"), ["Ada Seven|10", "Cora Lane|0||do_not_contact", "Dmitri Vance|0||do_not_contact"], { o, refusals: marked }));
  ok("§9 ...and the end of the import counts it from what was saved", r.at("emailMarks").shown === 1 && r.at("emailMarks").written === 1 && r.line("emailMarks") === "1 ✓", r.at("emailMarks"));
  await assertSurfacesAgree(o.id, { token: o.tok, label: "after a do not beside only an email" });
  await undo(o, r);
  ok("§9 ...and Undo takes off what the file put on, and only that", (await db(o)).join() === "Cora Lane|0,Dmitri Vance|0||do_not_contact", await db(o));
  ({ r } = await file("two people in the file who share it are both marked", { People: P(["Cora Lane", "lane@example.com", ""], ["Dmitri Vance", "lane@example.com", ""], ["", "lane@example.com", DNC]), Gifts: G(g(["Cora Lane", "lane@example.com"], 10)) }, ["Cora Lane|10||do_not_contact", "Dmitri Vance|0||do_not_contact"], { refusals: "People 4 email_only_marked" }));
  // Whatever became of the row, everybody with the email is marked: the ones here as well as the ones in the file.
  const LANE = ["Cora Lane", "lane@example.com"], row = ["", "lane@example.com", DNC], both = ["Cora Lane|20||do_not_contact", "Dmitri Vance|0||do_not_contact"];
  for (const [name, sheets, want, added = []] of [["the row joins somebody on People", { People: P([...LANE, ""], row), Gifts: G(g(LANE, 20)) }, both], ["somebody only Gifts names has the email", { People: P(ADA, row), Gifts: G(g(LANE, 20)) }, ["Ada Seven|0", ...both], []],
    ["a gift says only the email", { People: P(ADA, row), Gifts: G(g(["", "lane@example.com"], 20)) }, ["Ada Seven|0", "Dmitri Vance|20||do_not_contact"]]]) {
    o = await org(); await add(o, "Dmitri Vance", "lane@example.com");
    ({ r } = await file(`when ${name}, somebody here who shares it is marked too`, sheets, want, { o, added }));
    ok("§9 ...and it's counted", r.line("emailMarks") === "1 ✓", r.at("emailMarks"));
    await undo(o, r); ok("§9 ...and Undo takes it off", (await db(o)).join() === "Dmitri Vance|0", await db(o));
  }
  o = await org(); await add(o, "Cora Lane", "lane@example.com");
  await file("a People sheet with nothing but such rows is saved", { People: P(row, ["", "x@example.com", DNC]), Gifts: [["Donor ID", "Donor Name", "Email", "Gift Date", "Amount"], ["D9", "", "", "2024-03-01", 20]] }, ["Cora Lane|0||do_not_contact"], { o, refusals: "Gifts 2 no_donor_match 20; People 2 email_only_marked; People 3 email_only_marked" });
  // A death beside only an email is nobody's in particular
  for (const [who, rows, want, added] of [["Cora Lane", [LANE], ["Cora Lane|20"], []], ["Cora Lane and Dmitri Vance", [LANE, ["Dmitri Vance", "lane@example.com"]], ["Cora Lane|20", "Dmitri Vance|20"], ["Dmitri Vance"]]]) {
    ({ r } = await file(`"Deceased" beside only an email is never put on ${who}, whom a gift names`, { People: P(ADA, ["", "lane@example.com", "Deceased"]), Gifts: G(...rows.map(x => g(x, 20))) }, ["Ada Seven|0", ...want], { added, toCheck: 1 }));
    ok("§9 ...and the end of the import asks her to check", r.end.toCheck.join() === `A row in your file says somebody is deceased, and gives no name. That row matched ${who}, so nobody was marked deceased. Check ${who}'s record.`, r.end.toCheck);
  }
  o = await org(); const nobody = build(only("later@example.com"));
  ok("§9 nobody has it yet: the screen says Steward remembers it", WP.emailMarkWords(nobody, (await preview(o, nobody)).emails).rows.join() === "row 3: later@example.com isn't anybody in Steward yet. Steward remembers it. If somebody with that email is added later, they start with the same mark.", "");
  ({ r } = await file("...and nobody is made", only("later@example.com"), ["Ada Seven|10"], { o, refusals: marked }));
  const late = async name => { const a = await api("POST", "/donors", o.tok, { name, email: "later@example.com" }); return (await q("SELECT do_not_contact AS dnc FROM donors WHERE org_id=$1 AND name=$2", [o.id, name]))[0] || a; };
  ok("§9 ...and whoever is added with it later starts with the mark", (await late("Lena Later")).dnc === true, await db(o));
  await q("UPDATE donors SET email='moved@example.com' WHERE org_id=$1 AND name='Lena Later'", [o.id]);
  await undo(o, r);
  ok("§9 ...and not after Undo: the email is forgotten", (await late("Lou After")).dnc !== true && (await q("SELECT 1 FROM kept_address_marks WHERE org_id=$1", [o.id])).length === 0, await db(o));
  o = await org(); await q("UPDATE orgs SET client_privacy=true WHERE id=$1", [o.id]); await add(o, "Cass Client", "cass@example.com", { is_client: true }); const cl = build(only("cass@example.com"));
  ok("§9 a client is left alone and not named", WP.emailMarkWords(cl, (await preview(o, cl)).emails).rows.join() === "row 3: cass@example.com is marked as a client, so Steward keeps nothing about them.", (await preview(o, cl)).emails);
  ({ r } = await file("...and nothing is kept about them", only("cass@example.com"), ["Ada Seven|10", "Cass Client|0"], { o, refusals: marked }));
  ok("§9 ...and the end of the import says so", r.line("emailMarks") === "1 marked as a client, left alone ✓" && (await q("SELECT 1 FROM kept_address_marks WHERE org_id=$1", [o.id])).length === 0, r.line("emailMarks"));
  const lost = W.workbookChecks(r.sub, { ...r.c, written: { ...r.c.written, emailMarks: 0, emailMarksClients: 0 } }, r.sem).find(x => x.key === "emailMarks");
  ok("§9 ...and a mark that was not saved says Not finished", lost.differs === true && lost.ok === false, lost);
}
module.exports = { checks };
