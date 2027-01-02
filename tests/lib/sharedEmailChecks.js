// tests/lib/sharedEmailChecks.js · FIX-152. TWO PEOPLE WHO SHARE AN EMAIL, THROUGH THE IMPORT SCREEN'S OWN CALLS.
// Run by tests/honor1-import-person.test.js as §7 (what it guards and how it goes red are in that file's header). Made-up people only.
"use strict";
const SAME = [["Robert Poe", "Bob Poe"], ["Cora Lane", "C. Lane"], ["Cora Quill", "Cora M. Quill"], ["Cora Finch", "Finch, Cora"], ["Xi Chen", "Chen Xi"], ["Cora Marl", "Cora"], ["Cora Teal", "Cora Teal-Reed"],
  ["Cora Wade", "Cora Wdae"], ["Pat Shore", "Pat and Sam Shore"], ["Pat Dunn", "The Dunn Family"], ["Peg Orr", "Margaret Orr"], ["José Núñez-Fox", "Jose Nunez Fox"], ["Mary-Ann O'Neil", "Mary Ann ONeil"], ["Dr. Ann Lark", "Ann Lark"], ["Mr. Hal Voss", "Hal Voss"], ["Ann-Marie Fox", "Annmarie Fox"], ["John Shore and family", "John Shore"]];
const ASK = [["Cora Lane", "Cora Reed"], ["Dana Crane", "Dina Crane"], ["Mary Beth Hale", "Beth Hale"], ["Mrs. John Vale", "John Vale"], ["John Hart Jr.", "John Hart"], ["John A. Reed", "John B. Reed"], ["Ann Lorne", "Anne Lorne"]];
const TWO = [["Cora Lane", "Dmitri Moss"], ["Hugh Pell", "Edith Pell"], ["John Shore Jr.", "John Shore Sr."], ["Mr. John Birch", "Mrs. John Birch"], ["Cora Oakes", "Oakes Bakery LLC"], ["Mrs. Pemberwick", "Mr. Pemberwick"], ["Pat and Sam Frost", "Dmitri Vance"],
  ["Paul Ashby", "Paula Ashby"], ["Eric Finn", "Erica Finn"], ["Frances Dell", "Francis Dell"], ["Lou Hale Junior", "Lou Hale Senior"]];   // FIX-307
const ALL = [...SAME.map(p => ["same", ...p]), ...ASK.map(p => ["ask", ...p]), ...TWO.map(p => ["two", ...p])];
const D = "2026-03-01", S = "pair@honor1.test";

module.exports = async function sharedEmails({ ok, q, api, freshOrg, commit, undo, agree, one }) {
  const file = (rows, fileName = "spring-gifts.csv", answers = {}) => ({ fileName, sheets: [{ name: "Sheet1", grid: rows.map(r => r.map(String)) }], answers });
  const read = async (tok, body) => (await api("POST", "/sheet-import/understand", tok, body)).body;
  // each part has organizations of its own, so two run at a time (four imports at once can be told to wait)
  const parts = [], part = fn => { const n = parts.length + 1; parts.push(() => fn().catch(e => ok(`§7 part ${n} ran to the end`, false, String(e.stack || e).slice(0, 500)))); };
  const ask = (u, id) => (u.questions || []).find(x => x.id === id);
  const add = async (org, id, name, email, more = {}) => { const c = { id, org_id: org, name, email, created_by: "u_" + org, created_by_name: "Hollis Tester", ...more }, k = Object.keys(c);
    await q(`INSERT INTO donors (${k.join(",")}) VALUES (${k.map((_, i) => "$" + (i + 1)).join(",")})`, Object.values(c)); return id; };
  // everybody at an email: their gifts in dollars, their marks and their phone
  const at = async (org, email) => (await q(`SELECT d.id, d.name, d.phone, d.do_not_contact AS no, d.deceased AS died, COALESCE((SELECT string_agg(g.amount::numeric::int::text, '+' ORDER BY g.amount) FROM gifts g WHERE g.donor_id=d.id), '') AS gifts
      FROM donors d WHERE d.org_id=$1 AND LOWER(d.email)=$2 AND d.deleted_at IS NULL ORDER BY d.created_at, d.id`, [org, email])).map(r => ({ ...r, marks: [r.no && "no", r.died && "died"].filter(Boolean).join() }));
  const say = l => l.map(p => [p.name, p.gifts, p.marks, p.phone || ""].join("|")).sort().join(" ; ");
  const mail = i => `p${i}@honor1.test`, HEAD = ["Name", "Email", "Amount", "Date", "Do Not Contact", "Phone"];
  const adds = u => u.peopleLine.new + u.peopleLine.matched;

  // ── the names decide: every pair, in both row orders
  for (const flip of [false, true]) { part(async () => {
    const ORG = `org_honor1_pair_${flip ? "b" : "a"}`, tok = await freshOrg(ORG, "Honor One Pairs"), label = flip ? "the marked person first" : "the marked person second";
    const rows = [HEAD];
    ALL.forEach(([, a, b], i) => { const l = [[a, mail(i), 100 + i, D, "", ""], [b, mail(i), 200 + i, D, "Yes", `207-555-01${String(i).padStart(2, "0")}`]]; rows.push(...(flip ? l.reverse() : l)); });
    const u = await read(tok, file(rows)), c = await commit(tok, file(rows), `imp_honor1_pair_${flip}`), wrong = [];
    for (const [i, [kind, a, b]] of ALL.entries()) {
      const p = await at(ORG, mail(i)), his = p.find(x => x.gifts === String(200 + i)), hers = p.find(x => x.gifts === String(100 + i));
      const good = kind !== "two" ? p.length === 1 && p[0].gifts === `${100 + i}+${200 + i}` && p[0].marks === "no"
        : p.length === 2 && his && hers && his.marks === "no" && hers.marks === "" && /555/.test(his.phone || "") && !hers.phone;
      if (!good) wrong.push(`${a} / ${b}: ${say(p)}`);
    }
    ok(`§7 ${label}: one person's names are one person, and two people are two, each with their own gift, mark and phone`, wrong.length === 0, wrong);
    const s = ask(u, "sameEmail"), n = Number((await one(`SELECT COUNT(*) AS n FROM donors WHERE org_id=$1`, [ORG])).n), sum = await one(`SELECT COUNT(*)::int AS n, SUM(amount)::int AS s FROM gifts WHERE org_id=$1`, [ORG]);
    ok(`§7 ${label}: only the close names are asked about, with Same person suggested, and it never holds the import`,
      s && s.default === "same" && s.optional === true && s.text === `${ASK.length} pairs of names share an email. Same people?` && JSON.stringify(s.pairs.map(x => x.email).sort()) === JSON.stringify(ALL.map((x, i) => (x[0] === "ask" ? mail(i) : null)).filter(Boolean).sort()), s && [s.text, s.pairs.map(x => x.text)]);
    ok(`§7 ${label}: the line under People counts the emails shared by different names, and names each`, u.sharedEmails && u.sharedEmails.count === TWO.length
      && u.sharedEmails.sentence === `${TWO.length} emails are shared by people with different names. Each person keeps their own record and gifts.`
      && u.sharedEmails.rows.some(r => (flip ? /^Mrs\. John Birch and Mr\. John Birch share an email\. They stay two people\.$/ : /^Mr\. John Birch and Mrs\. John Birch share an email\. They stay two people\.$/).test(r.sentence)), u.sharedEmails);
    ok(`§7 ${label}: the screen, the button and the database count the same people and gifts`, adds(u) === n && u.peopleLine.balanced && new RegExp(`^Import ${n} people`).test(u.button.text) && u.counts.gifts === ALL.length * 2 && sum.n === ALL.length * 2 && u.counts.giftCents === sum.s * 100, [u.peopleLine, n, u.button, u.counts.gifts, sum]);
    await agree(ORG, tok, `§7 ${label}`);
    const state = async () => (await q(`SELECT d.id, COALESCE(string_agg(g.amount::numeric::int::text, '+' ORDER BY g.amount), '') AS g FROM donors d LEFT JOIN gifts g ON g.donor_id=d.id WHERE d.org_id=$1 AND d.email IS NOT NULL AND d.deleted_at IS NULL GROUP BY 1 ORDER BY 1`, [ORG])).map(r => `${r.id} ${r.g}`).join("\n");
    const was = await state();
    await undo(tok, c.importId || `imp_honor1_pair_${flip}`);
    await commit(tok, file(rows), `imp_honor1_pair_again_${flip}`);
    ok(`§7 ${label}: after Undo the same file brings the same people back, each with their own gifts`, (await state()) === was, [was, await state()]);
    const again = await api("POST", "/sheet-import/commit", tok, { ...file(rows, undefined, { importAgain: `imp_honor1_pair_again_${flip}` }), importId: `imp_honor1_pair_third_${flip}` });
    ok(`§7 ${label}: the same file once more writes nothing and makes nobody`, (await state()) === was, [again.status, again.body && again.body.error, await state()]);
  }); }

  // ── somebody already in Steward
  part(async () => {
    const ORG = "org_honor1_pair_here", tok = await freshOrg(ORG, "Honor One Pairs Here"), rows = [HEAD];
    for (const [i, [, a, b]] of ALL.entries()) { await add(ORG, `d_h1p_${i}`, a, mail(i)); rows.push([b, mail(i), 200 + i, D, "Yes", ""]); }
    const u = await read(tok, file(rows));
    const asked = u.questions.filter(x => x.group === "sameEmail"), g = (u.questionGroups || []).find(x => x.group === "sameEmail"), reed = asked.find(x => /Cora Reed/.test(x.text)), row = 2 + ALL.findIndex(x => x[2] === "Cora Reed");
    ok("§7 in Steward: a close name joins the questions the screen already has, the same person suggested, never holding the import",
      asked.length === ASK.length && asked.every(x => x.optional && x.default === x.options[0].key) && g && g.text === "Same email as someone in Steward, but a different name" && reed && reed.text === `Is Cora Reed on row ${row} the same person as Cora Lane, already in Steward? They have the same email.` && reed.options.length === 2, [asked.map(x => x.text), g]);
    const pell = u.sharedEmails && u.sharedEmails.rows.find(r => /Pell/.test(r.sentence));
    ok("§7 in Steward: a different name is said, and comes in as someone new", u.sharedEmails && u.sharedEmails.count === TWO.length && pell.sentence === "Edith Pell has the same email as Hugh Pell, already in Steward. Edith Pell comes in as someone new.", u.sharedEmails);
    await commit(tok, file(rows), "imp_honor1_pair_here");
    const wrong = [];
    for (const [i, [kind, a, b]] of ALL.entries()) {
      const p = await at(ORG, mail(i)), old = p.find(x => x.id === `d_h1p_${i}`), fresh = p.filter(x => x !== old);
      if (!(kind === "two" ? old && old.gifts === "" && old.marks === "" && fresh.length === 1 && fresh[0].gifts === String(200 + i) && fresh[0].marks === "no" : p.length === 1 && old.gifts === String(200 + i) && old.marks === "no")) wrong.push(`${a} / ${b}: ${say(p)}`);
    }
    ok("§7 in Steward: the gift and the mark go to the person the row names, and the other one's record isn't touched", wrong.length === 0, wrong);
    const n = Number((await one(`SELECT COUNT(*) AS n FROM donors WHERE org_id=$1 AND created_import_id IS NOT NULL`, [ORG])).n);
    ok("§7 in Steward: the number of new people on the screen is the number made", u.peopleLine.new === n && u.peopleLine.balanced, [u.peopleLine, n]);
    // both of them here: a new gift goes on his own record, not on the oldest one at the address
    await commit(tok, file([HEAD, ["Dmitri Moss", mail(ALL.findIndex(x => x[2] === "Dmitri Moss")), 77, "2026-04-01", "", ""]]), "imp_honor1_pair_both");
    const both = await at(ORG, mail(ALL.findIndex(x => x[2] === "Dmitri Moss")));
    ok("§7 in Steward: with both already here, a new gift goes on the record with the row's name", both.length === 2 && both.find(x => x.name === "Dmitri Moss").gifts.split("+").includes("77") && both.find(x => x.name === "Cora Lane").gifts === "", say(both));
    await agree(ORG, tok, "§7 in Steward");
  });

  // ── what she can answer, and the rows nobody can place
  part(async () => {
    const ORG = "org_honor1_pair_ask", tok = await freshOrg(ORG, "Honor One Pairs Asked"), H = HEAD.slice(0, 4), bo = ["Bo Reed", "bo@honor1.test", 9, D];
    const F = [H, ["Ivy Sandoval", S, 21, D], ["Ivy Prentiss", S, 22, D], bo], u = await read(tok, file(F)), s = ask(u, "sameEmail");
    ok("§7 one close pair in the file: the card's words, with the rows counted as the file shows them", s && s.text === "Are Ivy Sandoval and Ivy Prentiss the same person?" && s.hint === "They share an email and their names are close. Steward reads them as one person unless you say Two people."
      && s.pairs[0].text === "Ivy Sandoval (row 2) and Ivy Prentiss (row 3)" && s.pairs[0].sentence === S && s.options.map(o => o.label).join() === "Same person,Two people" && u.peopleLine.new === 2 && !u.sharedEmails, s);
    const two = { sameEmail: { [s.pairs[0].key]: "different" } }, u2 = await read(tok, file(F, undefined, two));
    ok("§7 ...Two people: the count and the button go up by one, the card stays with her answer, and the line says they stay two", u2.peopleLine.new === 3 && /^Import 3 people/.test(u2.button.text) && ask(u2, "sameEmail").pairs[0].answer === "different"
      && u2.sharedEmails && u2.sharedEmails.sentence === "Ivy Sandoval and Ivy Prentiss share an email. They stay two people.", [u2.peopleLine, u2.button, u2.sharedEmails]);
    const c = await commit(tok, file(F, undefined, two), "imp_honor1_pair_two");
    ok("§7 ...and two people are made, each with their own gift", say(await at(ORG, S)) === "Ivy Prentiss|22|| ; Ivy Sandoval|21||", say(await at(ORG, S)));
    await undo(tok, c.importId || "imp_honor1_pair_two");
    await add(ORG, "d_h1p_nora", "Nora Finch", "nora@honor1.test");
    const N = [H, ["Nora Calloway", "nora@honor1.test", 30, D], bo], nu = await read(tok, file(N)), nq = nu.questions.find(x => x.group === "sameEmail");
    const nn = await read(tok, file(N, undefined, { people: { [nq.key]: "new" } }));
    ok("§7 a close name in Steward, Someone new: one more new person, one fewer matched, and the line says so", nn.peopleLine.matched === nu.peopleLine.matched - 1 && nn.peopleLine.new === nu.peopleLine.new + 1
      && nn.sharedEmails && nn.sharedEmails.sentence === "Nora Calloway has the same email as Nora Finch, already in Steward. Nora Calloway comes in as someone new.", [nu.peopleLine, nn.peopleLine, nn.sharedEmails]);
    // both close names in the file, said to be two people, and one of them already here: never both on one record
    const T = [H, ["Nora Finch", "nora@honor1.test", 31, D], ["Nora Calloway", "nora@honor1.test", 32, D], bo], tk = ask(await read(tok, file(T)), "sameEmail").pairs[0].key;
    await commit(tok, file(T, undefined, { sameEmail: { [tk]: "different" } }), "imp_honor1_pair_nora");
    ok("§7 two people in the file, one already here: the other is new, and never read into that record", say(await at(ORG, "nora@honor1.test")) === "Nora Calloway|32|| ; Nora Finch|31||", say(await at(ORG, "nora@honor1.test")));
    // a row with only the email, wherever it is in the file
    const flo = ["Flo Webb", "flo@honor1.test", 9, D];
    for (const [where, rows] of [["last", [["Cora Lane", "lane@honor1.test", 21, D], ["Dmitri Moss", "lane@honor1.test", 22, D], ["", "lane@honor1.test", 23, D]]], ["between them", [["Cora Lane", "lane@honor1.test", 21, D], ["", "lane@honor1.test", 23, D], ["Dmitri Moss", "lane@honor1.test", 22, D]]]]) {
      const e = await read(tok, file([H, ...rows, flo]));
      ok(`§7 a row with only the shared email, ${where}: it can't be anybody's, so it is set aside with both names`, (e.aside || []).some(a => a.cents === 2300 && a.reason === "only an email, and 2 people in this file share it: Cora Lane and Dmitri Moss") && e.counts.gifts === 3, e.aside);
    }
    const only = await read(tok, file([H, ["Cora Lane", "lane@honor1.test", 21, D], ["", "lane@honor1.test", 23, D], flo]));
    ok("§7 ...with one person at the email it is theirs, as before", only.counts.gifts === 3 && (only.aside || []).length === 0, only.aside);
    const three = await read(tok, file([H, ["Cora Lane", "office@honor1.test", 21, D], ["Dmitri Moss", "office@honor1.test", 22, D], ["Ivy Fox", "office@honor1.test", 23, D], flo]));
    ok("§7 three last names at one email is still a shared inbox: three people, the email kept on nobody", three.peopleLine.new === 4 && (three.placeholders || []).length === 1 && !three.sharedEmails, [three.peopleLine, three.placeholders]);
    const many = await read(tok, file([H, ...[...Array(21)].map((_, i) => [`${"ABCDEFGHIJKLMNOPQRSTU"[i]}${"aeiou"[i % 5]}ron Lane`, "clan@honor1.test", 21, D]), flo]));
    ok("§7 ...and so are 21 people of one last name", many.peopleLine.new === 22 && (many.placeholders || []).some(p => p.value === "clan@honor1.test"), [many.peopleLine, many.placeholders]);
    // Dmitri was on an earlier row with no email of his own
    const early = await read(tok, file([H, ["Dmitri Moss", "", 20, D], ["Cora Lane", "lane@honor1.test", 21, D], ["Dmitri Moss", "lane@honor1.test", 22, D], flo]));
    ok("§7 ruled out at the email, he is still himself on the row that has no email", early.peopleLine.new === 3, early.peopleLine);
    // the same gift ID on both rows was one gift when they were one person, and it still is
    const shared = await read(tok, file([[...H, "Gift ID"], ["Cora Lane", "lane@honor1.test", 21, D, "SG-1"], ["Dmitri Moss", "lane@honor1.test", 21, D, "SG-1"], [...flo, "SG-2"]]));
    ok("§7 one gift ID on both their rows is one gift, never the money twice", shared.counts.gifts === 2 && shared.counts.giftCents === 3000 && (shared.aside || []).some(a => /^gift ID SG-1 is already on row 2/.test(a.reason)), [shared.counts.gifts, shared.aside]);
    // the same amount on the same day from each of them: two gifts, and a later file with his row alone finds his and not hers
    const E = [H, ["Cora Lane", "even@honor1.test", 50, D], ["Mr. John Birch", "even@honor1.test", 50, D], flo];
    await commit(tok, file(E, "even.csv"), "imp_honor1_even");
    const alone = await read(tok, file([H, E[2], flo], "his.csv")), key = (await q(`SELECT d.name, g.idempotency_key AS k FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.org_id=$1 AND d.email='even@honor1.test' ORDER BY d.name`, [ORG])).map(r => `${r.name} ${r.k}`);
    ok("§7 the same amount on the same day from each: two gifts, each on its own person, and his row alone is his gift already here", say(await at(ORG, "even@honor1.test")) === "Cora Lane|50|| ; John Birch|50||" && alone.peopleLine.new === 0 && alone.peopleLine.matched === 2 && alone.counts.gifts === 0 && !(alone.aside || []).some(a => /Cora/.test(a.reason)), [alone.counts.gifts, say(await at(ORG, "even@honor1.test")), alone.peopleLine, alone.aside]);
    // these two keys were read off origin/main before this build. A gift's key that changes brings every old file in twice
    ok("§7 a gift's key is the one every import before this made", JSON.stringify(key) === JSON.stringify(["Cora Lane sheet:53809ef5f83cfb17", "John Birch sheet:c15e03082ca5a599"]), key);
    // the old system's ID comes before the email and the name
    await add(ORG, "d_h1p_id", "Hugh Pell", "pell@honor1.test", { external_donor_id: "W-77" });
    const byId = await read(tok, file([["Donor ID", ...H], ["W-77", "Edith Pell", "pell@honor1.test", 40, D], ["W-78", "Bo Reed", "bo@honor1.test", 9, D]]));
    ok("§7 the old system's ID still comes first", (byId.matchedList.rows || []).some(r => r.toId === "d_h1p_id" && r.why === "the ID in your file"), byId.matchedList);
  });

  // ── a file main already joined, imported again: both gifts are on Cora, and Dmitri was never made
  for (const ids of [false, true]) { part(async () => {
    const ORG = `org_honor1_joined_${ids}`, tok = await freshOrg(ORG, "Honor One Joined"), H = [...HEAD.slice(0, 4), ...(ids ? ["Gift ID"] : [])], x = id => (ids ? [id] : []);
    const F = [H, ["Cora Lane", S, 21, D, ...x("GX-1")], ["Dmitri Moss", S, 22, D, ...x("GX-2")]], label = ids ? "gifts with an ID" : "gifts with no ID";
    await commit(tok, file(F), `imp_honor1_joined_${ids}`);
    const [cora, dmitri] = ["Cora Lane", "Dmitri Moss"].map(n => q(`SELECT id FROM donors WHERE org_id=$1 AND name=$2`, [ORG, n]));
    const his = (await dmitri)[0].id;
    await q(`UPDATE gifts SET donor_id=$1 WHERE donor_id=$2`, [(await cora)[0].id, his]);
    for (const t of ["interactions", "donor_drift", "donor_gift_stats"]) await q(`DELETE FROM ${t} WHERE donor_id=$1`, [his]).catch(() => {});
    await q(`DELETE FROM donors WHERE id=$1`, [his]);
    const u = await read(tok, file(F)), rows = async () => JSON.stringify([await q(`SELECT id, donor_id, amount::text FROM gifts WHERE org_id=$1 ORDER BY id`, [ORG]), await q(`SELECT id, name FROM donors WHERE org_id=$1 ORDER BY id`, [ORG])]), was = await rows();
    ok(`§7 joined by an earlier import, ${label}: his row is set aside and says whose record the gift is on, and nobody is promised`, (u.aside || []).some(a => a.line === 3 && a.reason === "already in Steward from an earlier import, on Cora Lane's record") && u.peopleLine.new === 0 && u.peopleLine.balanced && !u.counts.gifts, [u.aside, u.peopleLine, u.counts.gifts]);
    await api("POST", "/sheet-import/commit", tok, { ...file(F, undefined, { importAgain: `imp_honor1_joined_${ids}` }), importId: `imp_honor1_joined_again_${ids}` });
    ok(`§7 ...and importing it again writes nothing, makes nobody and moves no gift`, (await rows()) === was, [was, await rows()]);
    // his row carries a no: the gift stays where it is, and the mark is his, never hers
    const M = [[...H, "Do Not Contact"], [...F[1], ""], [...F[2], "Yes"]];
    if (!ids) {
      await commit(tok, file(M), "imp_honor1_joined_mark");
      ok("§7 ...with a no on his row, the mark is on him and not on her", (await at(ORG, S)).map(p => `${p.name}|${p.marks}`).sort().join() === "Cora Lane|,Dmitri Moss|no", say(await at(ORG, S)));
    }
  }); }

  // ── the workbook screen
  part(async () => {
    const ORG = "org_honor1_pair_book", tok = await freshOrg(ORG, "Honor One Pairs Workbook"), I = await import("../../shared/importShape.js");
    const donors = [{ name: "Cora Lane", email: S }, { name: "Dmitri Moss", email: S }, { name: "Robert Poe", email: "poe@honor1.test" }], g = (name, email, amount) => ({ sheet: "Gifts", line: amount, name, email, gift: { amount, date: D } });
    const L = I.linkWorkbookGifts(donors, [g("Dmitri Moss", S, 22), g("Cora Lane", S, 21), g("Bob Poe", "poe@honor1.test", 5), g("Hugh Pell", "pell@honor1.test", 6), g("Edith Pell", "pell@honor1.test", 7), g("", S, 8)]);
    ok("§7 the workbook screen: each row on the Gifts sheet goes to the person it names, a nickname joins, and one with no name at a shared email is refused",
      L.gifts.map(x => `${x.amount} ${L.donors[x.donorIndex].name}`).join() === "22 Dmitri Moss,21 Cora Lane,5 Robert Poe,6 Hugh Pell,7 Edith Pell" && L.refusedOrphans.length === 1 && /2 people/.test(L.refusedOrphans[0].reason), [L.gifts.map(x => `${x.amount} ${L.donors[x.donorIndex].name}`), L.refusedOrphans]);
    await add(ORG, "d_h1p_book", "Cora Lane", S);
    const go = body => api("POST", "/donors/import-combined", tok, { importId: `imp_honor1book${body.n}`, identityResolved: true, ...body });
    await go({ n: "aaaa01", donors: [{ name: "Dmitri Moss", email: S, doNotContact: true }], gifts: [{ donorIndex: 0, amount: 22, date: D, type: "cash" }] });
    ok("§7 ...with Cora in Steward, Dmitri is his own person with his gift and his mark", say(await at(ORG, S)) === "Cora Lane||| ; Dmitri Moss|22|no|", say(await at(ORG, S)));
    await go({ n: "aaaa02", donors: [], linkToExisting: true, gifts: [{ name: "Dmitri Moss", email: S, amount: 23, date: "2026-04-01", type: "cash" }, { name: "Cora Lane", email: S, amount: 24, date: "2026-04-01", type: "cash" }] });
    ok("§7 ...and a gifts sheet alone finds each of them", say(await at(ORG, S)) === "Cora Lane|24|| ; Dmitri Moss|22+23|no|", say(await at(ORG, S)));
    const J = I.resolveDonorSheetDuplicates([{ name: "Mr. John Birch", email: S, phone: "207-555-0144" }, { name: "Mrs. John Birch", email: S, phone: "207-555-0144" }, { name: "Al Hart Jr.", email: "h@honor1.test" }, { name: "Al Hart Sr.", email: "h@honor1.test" }, { name: "Robert Poe", email: "r@honor1.test" }, { name: "Bob Poe", email: "r@honor1.test" }]);
    ok("§7 ...and a People sheet keeps Mr. and Mrs., and Jr. and Sr., as two", J.donors.map(d => d.name).join() === "Mr. John Birch,Mrs. John Birch,Al Hart Jr.,Al Hart Sr.,Robert Poe,Bob Poe", J.donors.map(d => d.name));
  });

  // ── item 7: "Mrs." is remembered from one import to the next
  part(async () => {
    const ORG = "org_honor1_mrs", tok = await freshOrg(ORG, "Honor One Mrs"), H = ["Name", "Email", "Amount", "Date"];
    // [first file, second file (his row says Deceased), who is there after, and who is marked: "second", "nobody"]
    const T = [["Mrs. John Ash", "Mr. John Ash", 2, "second"], ["Mr. John Bay", "Mrs. John Bay", 2, "second"], ["Mrs. John Cox", "John Cox", 1, "nobody"], ["John Dow", "Mrs. John Dow", 1, "nobody"], ["Dr. John Ely", "Mrs. John Ely", 1, "nobody"], ["Rev. John Fay", "Mrs. John Fay", 1, "nobody"],
      ["John Gow Jr.", "John Gow Sr.", 2, "second"], ["John A. Hay", "John B. Hay", 1, "nobody"], ["Mrs. Ann Ivy", "Mr. John Ivy", 2, "second"], ["Mrs. Joy", "Mr. Joy", 2, "second"], ["Mr. John Kay", "Mr. John Kay", 1, "second"], ["John Low", "Mr. John Low", 1, "second"], ["Mrs. John May", "Mrs. John May", 1, "second"], ["Dr. John Nye", "Mr. John Nye", 1, "second"]];
    const F1 = [H, ...T.map(([a], i) => [a, mail(i), 100 + i, D])], F2 = [[...H, "Deceased"], ...T.map(([, b], i) => [b, mail(i), 200 + i, "2026-04-01", "Yes"])];
    await commit(tok, file(F1, "first.csv"), "imp_honor1_mrs_1");
    const kept = await one(`SELECT name, salutation, file_name_as_written AS w FROM donors WHERE org_id=$1 AND email=$2`, [ORG, mail(0)]).catch(() => null);
    ok("§7 titles: the saved name and the greeting are as they were, and the name on the row is kept beside them", kept && kept.name === "John Ash" && !kept.salutation && kept.w && kept.w.saved === "John Ash" && kept.w.name === "Mrs. John Ash", kept);
    const u = await read(tok, file(F2, "second.csv"));
    ok("§7 titles: the line under People and the questions use the names as written", u.sharedEmails && u.sharedEmails.rows.some(r => r.sentence === "Mr. John Ash has the same email as Mrs. John Ash, already in Steward. Mr. John Ash comes in as someone new.")
      && u.questions.some(x => x.text === "Is John Cox on row 4 the same person as Mrs. John Cox, already in Steward? They have the same email."), [u.sharedEmails, u.questions.filter(x => x.group === "sameEmail").map(x => x.text)]);
    const c2 = await commit(tok, file(F2, "second.csv"), "imp_honor1_mrs_2"), check = async when => {
      const wrong = [];
      for (const [i, [a, b, n, who]] of T.entries()) {
        const p = await at(ORG, mail(i)), second = p.find(x => x.gifts.split("+").includes(String(200 + i))), first = p.find(x => x.gifts.split("+").includes(String(100 + i))), died = p.filter(x => x.marks === "died");
        if (p.length !== n || !second || !first || (n === 2) !== (first !== second) || (who === "nobody" ? died.length : died.length !== 1 || died[0] !== second)) wrong.push(`${a} / ${b}: ${say(p)}`);
      }
      ok(`§7 titles${when}: two files, and each gift and each death is on the person its row names, or on nobody`, wrong.length === 0, wrong);
    };
    await check("");
    const lines = (await q(`SELECT note FROM interactions WHERE org_id=$1 AND note LIKE 'Check this record%'`, [ORG])).length;
    ok("§7 titles: each death that marked nobody is a line on the timeline", lines === T.filter(x => x[3] === "nobody").length, lines);
    await agree(ORG, tok, "§7 titles, after two files");
    // a third file: a gift from each, on their own records
    const third = [H]; T.forEach(([a, b, n], i) => { if (n === 2) third.push([b, mail(i), 400 + i, "2026-05-01"], [a, mail(i), 300 + i, "2026-05-01"]); });
    const c3 = await commit(tok, file(third, "third.csv"), "imp_honor1_mrs_3"), off = [];
    for (const [i, [a, b, n]] of T.entries()) if (n === 2) { const p = (await at(ORG, mail(i))).map(x => x.gifts).sort().join(" "); if (p !== `${100 + i}+${300 + i} ${200 + i}+${400 + i}`) off.push(`${a} / ${b}: ${p}`); }
    ok("§7 titles: a later gift from each goes on their own record", off.length === 0, off);
    await undo(tok, c3.importId || "imp_honor1_mrs_3"); await undo(tok, c2.importId || "imp_honor1_mrs_2");
    await commit(tok, file(F2, "second.csv"), "imp_honor1_mrs_4");
    await check(", after Undo and the same file again");
  });
  part(async () => {
    const ORG = "org_honor1_mrs_col", tok = await freshOrg(ORG, "Honor One Title Column"), H = ["Title", "First Name", "Last Name", "Email", "Amount", "Date"];
    await commit(tok, file([H, ["Mrs.", "John", "Ash", mail(1), 21, D], ["Mrs.", "Ann", "Bay", mail(2), 22, D], ["", "Mrs. John", "Cox", mail(3), 23, D]], "a.csv"), "imp_honor1_col_1");
    await commit(tok, file([[...H, "Deceased"], ["Mr.", "John", "Ash", mail(1), 31, "2026-04-01", "Yes"], ["", "Ann", "Bay", mail(2), 32, "2026-04-01", "Yes"], ["", "Mr. John", "Cox", mail(3), 33, "2026-04-01", "Yes"]], "b.csv"), "imp_honor1_col_2");
    ok("§7 titles in a Title column, or in First Name: he is his own person and she isn't marked", say(await at(ORG, mail(1))) === "John Ash|21|| ; John Ash|31|died|" && say(await at(ORG, mail(3))) === "John Cox|23|| ; John Cox|33|died|", [say(await at(ORG, mail(1))), say(await at(ORG, mail(3)))]);
    ok("§7 ...and a Title column on one side only contradicts nothing", say(await at(ORG, mail(2))) === "Ann Bay|22+32|died|", say(await at(ORG, mail(2))));
    // her name changed by hand: the written one no longer counts, and nothing had to clear it
    await q(`UPDATE donors SET name='Vera Cox' WHERE org_id=$1 AND email=$2 AND NOT deceased`, [ORG, mail(3)]);
    const u = await read(tok, file([H, ["", "Mrs. John", "Cox", mail(3), 43, "2026-05-01"], ["", "Zed", "Zim", mail(9), 1, D]], "c.csv"));
    ok("§7 a name changed by hand drops the written one", u.sharedEmails && u.sharedEmails.sentence === "Mrs. John Cox has the same email as Vera Cox and Mr. John Cox, already in Steward. Mrs. John Cox comes in as someone new.", u.sharedEmails);
  });
  // ── people an import made before this build: nothing says how their file wrote them
  part(async () => {
    const ORG = "org_honor1_before", tok = await freshOrg(ORG, "Honor One Before"), H = ["Donor ID", "Name", "Email", "Amount", "Date", "Deceased"];
    await q(`INSERT INTO imports (id, org_id, name, shape, summary_json, actor_user_id, started_at, committed_at) VALUES ('imp_honor1_before', $1, 'old.csv', 'sheet', '{}', 'system:steward', NOW(), NOW())`, [ORG]);
    for (const [i, x] of [{}, {}, { external_donor_id: "W-3" }, { created_import_id: null }].entries()) await add(ORG, `d_h1p_before${i}`, "John Quince", mail(i), { created_import_id: "imp_honor1_before", ...x });
    await commit(tok, file([H, ["", "Mr. John Quince", mail(0), 21, D, "Yes"], ["", "John Quince", mail(1), 22, D, "Yes"], ["W-3", "Mr. John Quince", mail(2), 23, D, "Yes"], ["", "Mr. John Quince", mail(3), 24, D, "Yes"]]), "imp_honor1_before_2");
    const p = []; for (const i of [0, 1, 2, 3]) p.push(say(await at(ORG, mail(i))));
    ok("§7 somebody imported before: a Mr. row marks nobody, a row with no title or the old system's ID still marks them, and so does a record typed by hand", JSON.stringify(p) === JSON.stringify(["John Quince|21||", "John Quince|22|died|", "John Quince|23|died|", "John Quince|24|died|"]), p);
    const l = (await q(`SELECT note FROM interactions WHERE org_id=$1 AND donor_id='d_h1p_before0' AND note LIKE 'Check this record%'`, [ORG])).map(r => r.note);
    ok("§7 ...and the timeline says why", l.length === 1 && l[0].endsWith("That row matched John Quince, so nobody was marked deceased."), l);
    await agree(ORG, tok, "§7 people imported before");
  });
  // ── the read-only list of people an older import joined (scripts/ops/fix152-joined-readonly.js, a person runs it)
  part(async () => {
    const ORG = "org_honor1_joined", tok = await freshOrg(ORG, "Honor One Joined"), fs = require("fs"), path = require("path");
    const rows = [["Name", "Email", "Amount", "Date", "Deceased"], ["Cora Lane", mail(1), 120, D, ""], ["Dmitri Moss", mail(1), 45, D, ""], ["Mrs. John Birch", mail(2), 60, D, ""], ["Mr. John Birch", mail(2), 70, D, "Yes"], ["Dana Crane", mail(3), 80, D, ""], ["Dina Crane", mail(3), 90, D, ""], ["Zed Zim", mail(4), 5, D, ""]];
    await commit(tok, file(rows), "imp_honor1_joined");
    // as an import before this build left it: one record at the email, holding both people's gifts and marks, and no name as written
    const [cora, dmitri] = (await at(ORG, mail(1))).sort((a, b) => (a.name < b.name ? -1 : 1)), [her, him] = (await at(ORG, mail(2))).sort((a, b) => a.gifts - b.gifts), [dana] = await at(ORG, mail(3));
    for (const [from, to] of [[dmitri, cora], [him, her]]) { await q(`UPDATE gifts SET donor_id=$1 WHERE donor_id=$2`, [to.id, from.id]); await q(`UPDATE donors SET deleted_at=NOW() WHERE id=$1`, [from.id]); }
    await q(`UPDATE donors SET deceased=true WHERE id=$1`, [her.id]); await q(`UPDATE donors SET file_name_as_written=NULL WHERE org_id=$1`, [ORG]);
    await q(`UPDATE imports SET summary_json=(jsonb_set(jsonb_set(summary_json::jsonb,'{sheetRows,mergedLines}',$2::jsonb),'{verifyFile,spot}',$3::jsonb)) WHERE org_id=$1`, [ORG, JSON.stringify([{ by: "email", count: 3 }]), JSON.stringify([{ byId: true, key: cora.id, name: "Dmitri Moss" }, { byId: true, key: dana.id, name: "Dana Crane" }])]);
    const [gift] = await q(`SELECT id FROM gifts WHERE donor_id=$1 AND amount=45`, [cora.id]), csv = path.join(require("os").tmpdir(), `fix152-${process.pid}.csv`);
    fs.writeFileSync(csv, rows.map(r => r.join(",")).join("\n"));
    const run = (...a) => require("util").promisify(require("child_process").execFile)("node", [path.join(__dirname, "../../scripts/ops/fix152-joined-readonly.js"), ...a], { env: process.env }).then(r => r.stdout);
    const [exact, floor] = await Promise.all([run("--org", ORG, "--file", csv), run()]); fs.unlinkSync(csv);
    ok("§7 the read-only list, from the file: each gift on somebody else's record, who has no record of their own, and a death whose rows say Mrs. and Mr.",
      exact.includes(`file 1, row 3: gift ${gift.id}, $45.00, is on record ${cora.id}, whose name is a different person's`) && exact.includes("7 gifts in the file, 7 gifts found in Steward. 1 gift on a different person's record ($45.00), 1 gift on a close name, 1 person with no record of their own.")
        && exact.includes(`record ${her.id}: file 1, row 4; file 1, row 5. Two people may be on it. IT IS MARKED DECEASED: check who died`), exact);
    const mine = floor.split("\n").find(l => l.includes(ORG + ":")) || "";
    ok("§7 ...with no file it says what past imports kept, and that it is a floor", /3 rows read into somebody already on the list by email, 1 sampled record under a different name/.test(mine) && mine.includes(cora.id) && !mine.includes(dana.id) && /This is a floor, not a count/.test(floor), mine);
    // put back as it was, so every stored total in the organization still adds up
    for (const [p, had] of [[dmitri, 45], [him, 70]]) { await q(`UPDATE donors SET deleted_at=NULL WHERE id=$1`, [p.id]); await q(`UPDATE gifts SET donor_id=$1 WHERE org_id=$2 AND amount=$3`, [p.id, ORG, had]); }
    ok("§7 ...and neither prints a name or an email", ![exact, floor].some(t => /Cora|Dmitri|Birch|Crane|@honor1|@/.test(t)), exact);
  });

  // ── the next file: who is already here decides before the file's own rows are joined to each other
  part(async () => {
    const ORG = "org_honor1_next", tok = await freshOrg(ORG, "Honor One Next File"), wrong = [];
    const TWOS = [["Ivy Sandoval", "Ivy Prentiss"], ["Eric Vale", "Erica Vale"], ["Pat Shore", "Patrick Shore"], ["Moss, Ivy", "Reed, Ivy", "Ivy Moss", "Ivy Reed"]], rows = [HEAD];
    for (const [i, [a, b, x = a, y = b]] of TWOS.entries()) { await add(ORG, `d_h1n_a${i}`, x, mail(i)); await add(ORG, `d_h1n_b${i}`, y, mail(i));
      const l = [[a, mail(i), 100 + i, D, "", ""], [b, mail(i), 200 + i, D, "Yes", ""]]; rows.push(...(i % 2 ? l.reverse() : l)); }
    const u = await read(tok, file(rows));
    ok("§7 two people already here as two records are never asked about or joined, however close their names", !ask(u, "sameEmail") && !u.questions.some(x => x.group === "sameEmail") && u.peopleLine.new === 0 && u.peopleLine.matched === TWOS.length * 2, [u.peopleLine, u.questions.map(x => x.text)]);
    await commit(tok, file(rows), "imp_honor1_next");
    for (const [i] of TWOS.entries()) { const [p, o] = [`a${i}`, `b${i}`].map(k => `d_h1n_${k}`), l = await at(ORG, mail(i)), f = id => { const z = l.find(x => x.id === id); return z && `${z.gifts}|${z.marks}`; };
      if (l.length !== 2 || f(p) !== `${100 + i}|` || f(o) !== `${200 + i}|no`) wrong.push(say(l)); }
    ok("§7 ...and each gift and each mark is on the record its row names", wrong.length === 0, wrong);
    await agree(ORG, tok, "§7 the next file");
  });
  // ── she merged them in Data health: every name of a merged record is that one person
  part(async () => {
    const ORG = "org_honor1_merged", tok = await freshOrg(ORG, "Honor One Merged"), H = HEAD.slice(0, 4), pairs = [["Cora Lane", "Dmitri Moss"], ["Ann Lorne", "Anne Lorne"]];
    for (const [i, [a, b]] of pairs.entries()) {
      const [x, y] = [`d_h1m_a${i}`, `d_h1m_b${i}`]; await add(ORG, x, a, mail(i)); await add(ORG, y, b, mail(i));
      const m = await api("POST", "/donors/merge", tok, { primaryId: x, secondaryId: y }); if (m.status > 201) throw new Error("merge " + m.status + JSON.stringify(m.body));
    }
    for (const [n, flip] of [[1, false], [2, true]]) {
      const F = [H, ...pairs.flatMap(([a, b], i) => { const l = [[a, mail(i), n * 100 + i, `2026-0${n + 2}-01`], [b, mail(i), n * 100 + 50 + i, `2026-0${n + 2}-01`]]; return flip ? l.reverse() : l; })];
      const u = await read(tok, file(F, `m${n}.csv`)); await commit(tok, file(F, `m${n}.csv`), `imp_honor1_merged_${n}`);
      ok(`§7 merged by hand, file ${n}: both names are that one record, nobody is asked about or made again`, u.peopleLine.new === 0 && !ask(u, "sameEmail"), [u.peopleLine, u.questions.map(x => x.text)]);
    }
    const l = [say(await at(ORG, mail(0))), say(await at(ORG, mail(1)))];
    ok("§7 ...and all their gifts are on it", JSON.stringify(l) === JSON.stringify(["Cora Lane|100+150+200+250||", "Ann Lorne|101+151+201+251||"]), l);
    const ID = [["Donor ID", ...H], ["8", "Dmitri Moss", mail(0), 32, "2026-06-01"], ["7", "Cora Lane", mail(0), 33, "2026-06-01"]], w = await read(tok, file(ID, "ids.csv"));
    ok("§7 ...with an ID each that Steward has never seen, too", w.peopleLine.new === 0, w.peopleLine);
    // the same names on the workbook screen: a People sheet with both, and a gift on a Gifts sheet
    const go = (n, body) => api("POST", "/donors/import-combined", tok, { importId: `imp_honor1mrgd${n}`, identityResolved: true, ...body }), count = async () => (await at(ORG, mail(0))).length;
    await go("aaaa01", { donors: [{ name: "Cora Lane", email: mail(0) }, { name: "Dmitri Moss", email: mail(0) }], gifts: [{ donorIndex: 0, amount: 61, date: "2026-07-01", type: "cash" }, { donorIndex: 1, amount: 62, date: "2026-07-01", type: "cash" }] });
    await go("aaaa02", { donors: [], linkToExisting: true, gifts: [{ name: "Dmitri Moss", email: mail(0), amount: 63, date: "2026-08-01", type: "cash" }] });
    ok("§7 ...and the workbook screen makes nobody again either", (await count()) === 1 && /61\+62\+63/.test(say(await at(ORG, mail(0)))), say(await at(ORG, mail(0))));
    // merged by mistake, and Dmitri is typed in again: a record's own name comes before a merged one
    await add(ORG, "d_h1m_new", "Dmitri Moss", mail(0));
    const N = [HEAD, ["Cora Lane", mail(0), 71, "2026-09-01", "", ""], ["Dmitri Moss", mail(0), 72, "2026-09-01", "Yes", ""]], got = async () => { const z = (await at(ORG, mail(0))).find(x => x.id === "d_h1m_new"); return z && `${z.gifts}|${z.marks}`; };
    await commit(tok, file(N, "typed.csv"), "imp_honor1_merged_typed");
    await commit(tok, file([H, ["Moss, Dmitri", mail(0), 73, "2026-10-01"]], "alone.csv"), "imp_honor1_merged_alone");
    await go("aaaa03", { donors: [], linkToExisting: true, gifts: [{ name: "Dmitri Moss", email: mail(0), amount: 74, date: "2026-11-01", type: "cash" }] });
    ok("§7 a record with the row's very name comes before one that name was merged into", (await got()) === "72+73+74|no" && (await count()) === 2, [await got(), say(await at(ORG, mail(0)))]);
    await agree(ORG, tok, "§7 merged by hand");
  });
  // ── a couple on one line, then a line for each of them
  part(async () => {
    const ORG = "org_honor1_couple", tok = await freshOrg(ORG, "Honor One Couple"), H = HEAD.slice(0, 5), wrong = [];
    const L = (i, w) => ({ both: [`Pat and Sam Shore${i}`, mail(i), 21, D, ""], pat: [`Pat Shore${i}`, mail(i), 23, D, ""], sam: [`Sam Shore${i}`, mail(i), 22, D, "Yes"] })[w].map(x => (typeof x === "string" ? x.replace(/Shore\d/, `Shore${"abcd"[i]}`) : x));
    const orders = [["both", "pat", "sam"], ["both", "sam", "pat"], ["pat", "sam", "both"], ["sam", "pat", "both"]], F = [H, ...orders.flatMap((o, i) => o.map(w => L(i, w)))];
    const u = await read(tok, file(F)); await commit(tok, file(F), "imp_honor1_couple");
    for (const [i, o] of orders.entries()) {
      const l = await q(`SELECT d.name, d.do_not_contact AS no FROM donors d WHERE d.org_id=$1 AND d.deleted_at IS NULL AND d.name LIKE $2`, [ORG, `%Shore${"abcd"[i]}`]), sam = l.filter(x => /^Sam/.test(x.name)), pat = l.filter(x => /^Pat/.test(x.name));
      if (sam.length !== 1 || pat.length !== 1 || !sam[0].no) wrong.push(`${o}: ${JSON.stringify(l)}`);
    }
    ok("§7 a couple's row and a row for each of them: each is made once, in any order, and the one who said no has it", wrong.length === 0, wrong);
    ok("§7 ...and nothing says they are three", !(u.sharedEmails && u.sharedEmails.rows.some(r => /three/.test(r.sentence))), u.sharedEmails);
    await agree(ORG, tok, "§7 couple");
  });
  part(async () => {
    const ORG = "org_honor1_couple_here", tok = await freshOrg(ORG, "Honor One Couple Here"), H = HEAD.slice(0, 5), wrong = [], F = [H];
    const orders = [["both", "sam", "pat"], ["both", "pat", "sam"], ["sam", "both", "pat"], ["pat", "sam", "both"], ["both", "sam"]], L = "abcde";
    for (const [i, o] of orders.entries()) { const n = `Shore${L[i]}`; await add(ORG, `d_h1c_p${i}`, `Pat ${n}`, mail(i)); await add(ORG, `d_h1c_s${i}`, `Sam ${n}`, mail(i));
      F.push(...o.map(w => ({ both: [`Pat and Sam ${n}`, mail(i), 21, D, ""], pat: [`Pat ${n}`, mail(i), 23, D, ""], sam: [`Sam ${n}`, mail(i), 22, D, "Yes"] })[w])); }
    const u = await read(tok, file(F)); await commit(tok, file(F), "imp_honor1_couple_here");
    for (const [i, o] of orders.entries()) { const l = say(await at(ORG, mail(i))), n = `Shore${L[i]}`; if (l !== `Pat ${n}|21${o.includes("pat") ? "+23" : ""}|| ; Sam ${n}|22|no|`) wrong.push(`${o}: ${l}`); }
    ok("§7 a couple's row when each has a record: each one's own row is on their own record, in any order", wrong.length === 0, wrong);
    ok("§7 ...and they are two people, not three", u.sharedEmails && u.sharedEmails.rows.every(r => /two people/.test(r.sentence)) && u.peopleLine.new === 0, [u.sharedEmails, u.peopleLine]);
    // only Pat has a record: Sam's no is Sam's
    await add(ORG, "d_h1c_only", "Pat Vane", mail(9));
    const v = file([H, ["Pat and Sam Vane", mail(9), 21, D, ""], ["Sam Vane", mail(9), 22, D, "Yes"]], "vane.csv"), l = await read(tok, v); await commit(tok, v, "imp_honor1_couple_one");
    ok("§7 a couple's row when one of them has a record: the other one's row makes their own", say(await at(ORG, mail(9))) === "Pat Vane|21|| ; Sam Vane|22|no|" && /Pat Vane and Sam Vane share an email. They stay two people/.test(JSON.stringify(l.sharedEmails)), [say(await at(ORG, mail(9))), l.sharedEmails]);
    await agree(ORG, tok, "§7 couple, both here");
  });
  // ── one email on thousands of rows with no name
  part(async () => {
    const { understand } = await import("../../shared/sheetRead.js"), rows = [HEAD.slice(0, 4), ["Cora Lane", "office@honor1.test", "21", D]];
    for (let i = 0; i < 4000; i++) rows.push(["", "office@honor1.test", String((i % 90) + 1), D]);
    const t = performance.now(), u = understand({ sheets: [{ name: "Sheet1", grid: rows }], fileName: "office.csv", today: D, answers: {} }), ms = Math.round(performance.now() - t);
    ok("§7 4,000 rows with only one email between them are read in a few seconds, not a minute", ms < 6000 && u.gifts.length === 4001, [ms, u.gifts.length]);
  });
  // ── his gift is on her record, and her email has changed since; and a refund of it in the same file
  for (const ids of [false, true]) part(async () => {
    const ORG = `org_honor1_moved_${ids}`, tok = await freshOrg(ORG, "Honor One Moved"), H = [...HEAD.slice(0, 4), ...(ids ? ["Gift ID"] : [])], x = id => (ids ? [id] : []);
    const F = [H, ["Cora Lane", S, 21, D, ...x("GM-1")], ["Dmitri Moss", S, 22, D, ...x("GM-2")], ...(ids ? [["Dmitri Moss", S, -22, "2026-03-05", "GM-3"]] : [])];
    await commit(tok, file(F), `imp_honor1_moved_${ids}`);
    const id = async n => (await one(`SELECT id FROM donors WHERE org_id=$1 AND name=$2`, [ORG, n])).id, [cora, his] = [await id("Cora Lane"), await id("Dmitri Moss")];
    await q(`UPDATE gifts SET donor_id=$1 WHERE org_id=$2 AND ABS(amount)=22`, [cora, ORG]);
    for (const t of ["interactions", "donor_drift", "donor_gift_stats"]) await q(`DELETE FROM ${t} WHERE donor_id=$1`, [his]).catch(() => {});
    await q(`DELETE FROM donors WHERE id=$1`, [his]);
    if (!ids) await q(`UPDATE donors SET email='new@honor1.test' WHERE id=$1`, [cora]);
    const u = await read(tok, file(F)), people = async () => (await one(`SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1 AND deleted_at IS NULL`, [ORG])).n, was = await people();
    ok(ids ? "§7 his gift and its refund are both on her record: neither row makes him an empty record" : "§7 his gift is on her record and her email has changed since: the row is set aside, and the button promises nothing",
      u.peopleLine.new === 0 && !u.counts.gifts && (u.aside || []).some(a => a.line === 3 && a.reason === "already in Steward from an earlier import, on Cora Lane's record"), [u.peopleLine, u.button, u.counts.gifts, u.aside]);
    await api("POST", "/sheet-import/commit", tok, { ...file(F, undefined, { importAgain: `imp_honor1_moved_${ids}` }), importId: `imp_honor1_moved_again_${ids}` });
    ok("§7 ...and nobody is made", (await people()) === was, [was, await people()]);
  });
  // ── FIX-307: a greeting column tells two people at one email apart, in one file and across two, and is used for nothing else
  part(async () => {
    const ORG = "org_honor1_greet", tok = await freshOrg(ORG, "Honor One Greetings"), wrong = [], E = i => `greet${i}@honor1.test`;
    const SAID = [["Salutation", "Mr.", "Mrs.", 2], ["Salutation", "Mr. Kerr", "Mrs. Kerr", 2], ["Greeting", "Dear Mr. Kerr", "Dear Mrs. Kerr", 2], ["Dear", "Mr.", "Ms.", 2],
      ["Salutation", "Mrs.", "", 1], ["Salutation", "Mr.", "Mr.", 1], ["Salutation", "Lou", "Lou", 1], ["Salutation", "Mr. and Mrs. Kerr", "Mr. and Mrs. Kerr", 1], ["Salutation", "Ms.", "Mrs.", 1]];
    let old = null;
    for (const [i, [head, a, b, want]] of SAID.entries()) {
      const H = [head, "First Name", "Last Name", "Email", "Date", "Amount"], x = [a, "Lou", "Kerr", E(i), D, 50 + i], y = [b, "Lou", "Kerr", E(i), D, 150 + i], halves = want === 2 ? [`${50 + i}`, `${150 + i}`] : [`${50 + i}+${150 + i}`]; halves.sort();
      const u = await read(tok, file([H, x, y])); if (i === 0) old = file([H, x, y]);
      await commit(tok, file([H, x, y]), `imp_honor1_greet_${i}`);
      const got = (await at(ORG, E(i))).map(p => p.gifts).sort(), asked = ask(u, "sameEmail");
      if (JSON.stringify(got) !== JSON.stringify(halves) || asked) wrong.push(`${head} ${a} / ${b}: ${got}${asked ? ", asked" : ""}`);
      if (i > 1 && i !== 5) continue;   // the same two rows, in two files
      const two = `two${E(i)}`; for (const [k, r] of [x, y].entries()) await commit(tok, file([H, r.map((c, j) => (j === 3 ? two : c))], `greet-${i}-${k}.csv`), `imp_honor1_greet_${i}_${k}`);
      const apart = (await at(ORG, two)).map(p => p.gifts).sort(); if (JSON.stringify(apart) !== JSON.stringify(halves)) wrong.push(`two files, ${head} ${a} / ${b}: ${apart}`);
    }
    ok("§7 Mr. and Mrs. in a Salutation, Greeting or Dear column are two people, each with their own gift, and anything less is still one", wrong.length === 0, wrong);
    const count = async () => one(`SELECT (SELECT COUNT(*) FROM donors WHERE org_id=$1)::int AS people, (SELECT COUNT(*) FROM gifts WHERE org_id=$1)::int AS gifts, (SELECT COUNT(*) FROM donors WHERE org_id=$1 AND salutation ~* '^(mr|mrs|ms)\\.?$')::int AS bare`, [ORG]), was = await count();
    const again = await api("POST", "/sheet-import/commit", tok, { ...old, answers: { importAgain: "imp_honor1_greet_0" }, importId: "imp_honor1_greet_again" }), now = await count();
    ok("§7 the same file once more brings nobody and no gift in twice, and a bare title is never saved as a greeting", again.status === 201 && JSON.stringify(was) === JSON.stringify(now) && now.bare === 0, [again.status, was, now]);
    // never for who died: a greeting beside a death doesn't say which of them it is (FIX-144)
    const H = ["Salutation", "First Name", "Last Name", "Email", "Amount", "Date", "Deceased"], dead = file([H, ["Mrs.", "Lou", "Vale", "vale@honor1.test", 5, D, ""], ["Mr. and Mrs. Vale", "Lou", "Vale", "vale2@honor1.test", 6, D, "Yes"]]);
    await commit(tok, dead, "imp_honor1_greet_died");
    const died = await at(ORG, "vale2@honor1.test"); ok("§7 a greeting for two beside a Deceased column changes nothing about who died", died.length === 1 && died[0].marks === "died", died);
    await agree(ORG, tok, "§7 greetings");
  });
  // ── a soft credit names him, at her email
  part(async () => {
    const ORG = "org_honor1_credit", tok = await freshOrg(ORG, "Honor One Credit");
    const F = [["Donor Name", "Donor Email", "Amount", "Date", "Soft Credit Name", "Soft Credit Email"], ["Cora Lane", S, 100, D, "", ""], ["Bo Reed", "bo@honor1.test", 9, D, "Dmitri Moss", S]];
    await commit(tok, file(F), "imp_honor1_credit");
    const l = await q(`SELECT d.name FROM gift_soft_credits c JOIN donors d ON d.id=c.donor_id WHERE c.org_id=$1`, [ORG]);
    ok("§7 a soft credit at a shared email goes to the person it names", l.length === 1 && l[0].name === "Dmitri Moss", l);
  });
  await Promise.all([0, 1].map(async () => { while (parts.length) await parts.shift()(); }));
};
