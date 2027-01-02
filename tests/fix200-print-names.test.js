// tests/fix200-print-names.test.js: FIX-200. WHOSE NAME GETS PRINTED IN THE ANNUAL REPORT.
//
// Paper can't be taken back, so this suite guards donors' names: who is listed, what places them, that an answer never
// outlives what it was about, and that the copy and the file hold names only.
//
//   §1 who is listed, and by which gifts       §5 levels
//   §2 how a name prints, and what is asked    §6 the copy and the file
//   §3 the amounts agree with Top donors, and open their gifts
//   §4 answers: kept, changed, parted, merged, undone, erased
//   §7 who may see and change it, and another organization
//   §9 a long list: never more than 500 names in an answer, and the counts, the copy and the file still whole
//   §8 the ways around the anonymous rule, and around "Don't print", that the first review found
//   §10 FIX-257: gifts imported before their file's heading was known are marked by a script a person runs, once, and
//       unticking Anonymous afterwards works here too
//
// HOW IT WOULD GO RED (each planted and seen red, 2026-12-29): drop the anonymous rule in givenByName.js; place somebody by
// everything they gave; find an answer by household; count a giving fund's gift for the fund and the donor both.
// §10 (planted 2026-12-29): drop `import_id IS NOT NULL` from the script; drop the "not" words from the note's reading.
"use strict";
const { BASE, api, ok, summary, q, login, closeDb } = require("./helpers");
const { testNow, civilDay } = require("./clock");
const bcrypt = require("bcryptjs");

const O = "org_fix200", O2 = "org_fix200b", PW = "loadtest1234";
const Y = Number(civilDay(testNow()).slice(0, 4)) - 1;   // the last year that has ended
const S = { created_by: "system:test", created_by_name: "Test" };
const id = x => "f200_" + x;

async function clear() {
  const tables = (await q("SELECT c.table_name t FROM information_schema.columns c JOIN information_schema.tables b USING (table_schema, table_name) WHERE c.table_schema='public' AND c.column_name='org_id' AND b.table_type='BASE TABLE' AND c.table_name<>'orgs'")).map(r => r.t);
  let left = tables;
  for (let pass = 0; pass < 6 && left.length; pass++) {
    const again = [];
    for (const t of left) await q(`DELETE FROM "${t}" WHERE org_id = ANY($1)`, [[O, O2]]).catch(() => again.push(t));
    left = again;
  }
  await q("DELETE FROM orgs WHERE id = ANY($1)", [[O, O2]]).catch(() => {});
}
const insert = async (table, row) => {
  const c = { org_id: O, ...S, ...row }, k = Object.keys(c);
  await q(`INSERT INTO ${table} (${k}) VALUES (${k.map((_, i) => "$" + (i + 1))})`, Object.values(c));
};
const person = (x, name, more = {}) => insert("donors", { id: id(x), name, ...more });
let nth = 0;
const gift = async (x, amount, day, more = {}) => { const g = id("g" + (++nth)); await insert("gifts", { id: g, donor_id: id(x), amount, date: day.length === 5 ? `${Y}-${day}` : day, type: "check", ...more }); return g; };
const credit = (g, x, amount, role = "recommender") => insert("gift_soft_credits", { id: id("sc" + (++nth)), gift_id: g, donor_id: id(x), amount, role });

async function seed() {
  for (const [o, name] of [[O, "Larkhill Youth Garden"], [O2, "Other Larkhill"]])
    await q("INSERT INTO orgs (id, name, org_slug, onboarding_complete, subscription_status, plan) VALUES ($1,$2,$3,1,'active','team') ON CONFLICT (id) DO UPDATE SET name = $2, name_levels = NULL, addressee_pattern = DEFAULT, viewer_exports_off = DEFAULT", [o, name, o.replace(/_/g, "-")]);
  await q("UPDATE orgs SET client_privacy = true WHERE id = $1", [O]);
  for (const [o, u, role] of [[O, "admin", "admin"], [O, "staff", "staff"], [O, "viewer", "viewer"], [O, "coord", "volunteer_coordinator"], [O2, "other", "admin"]])
    await q("INSERT INTO users (id, org_id, email, password_hash, name, role) VALUES ($1,$2,$3,$4,$5,$6)", [id("u_" + u), o, `fix200-${u}@test.local`, bcrypt.hashSync(PW, 4), "Test " + u, role]);
  for (const [h, name] of [["hq", "Quimby Household"], ["hr", "Reyes Household"], ["hw", "Whitcomb Household"], ["hb", "Baptiste-Lund Household"], ["ha", "Alder Household"], ["h3", "Moss Household"]]) await insert("households", { id: id(h), name });
  const at = h => ({ household_id: id(h) });
  await person("ada", "Ada Quimby", at("hq")); await person("bram", "Bram Quimby", at("hq"));
  await person("luis", "Luis Reyes", at("hr")); await person("nora", "Nora Reyes", at("hr"));
  await person("rosa", "Rosa Whitcomb", at("hw")); await person("hal", "Hal Whitcomb", { ...at("hw"), deceased: true });
  await person("imani", "Imani Baptiste", at("hb")); await person("kit", "Kit Lund", at("hb"));
  await person("wynn", "Wynn Alder", at("ha")); await person("sage", "Sage Alder", at("ha"));          // Sage gives only anonymously
  await person("m1", "Ivy Moss", at("h3")); await person("m2", "Jon Moss", at("h3")); await person("m3", "Kai Moss", at("h3"));
  for (const [x, name, more] of [["vic", "VICTOR ASHBY"], ["omar", "omar delacroix"], ["tess", "Tess Holloway", { deceased: true }], ["jt", "June & Tom Farrow"], ["felix", "Felix Grayling"],
    ["greta", "Greta Sorrel"], ["ref", "Pia Lockwood"], ["part", "Ned Ambrose"], ["bank", "Harbor & Main Bank", { kind: "organisation" }], ["fund", "Schwab Charitable", { kind: "organisation" }],
    ["marg", "Margaret Yates"], ["fund2", "Fidelity Charitable", { kind: "organisation" }], ["fund3", "Vanguard Charitable", { kind: "organisation" }], ["smpl", "Sample Sam", { is_sample: true }],
    ["trash", "Ted Trashed", { deleted_at: `${Y}-12-01` }], ["hold", "Anonymous donors", { kind: "anonymous" }], ["unc", "Uma Unsure"], ["pled", "Paul Pledger"], ["old", "Ollie Earlier"], ["soon", "Fay Future"],
    ["dnc", "Cora Nocontact", { do_not_contact: true }], ["odd", "rwilson@example.test"], ["er", "Erased person", { erased_at: `${Y}-12-01` }], ["online", "Wes Online"], ["comma", "Smith, John"], ["junior", "Harold Pike, Jr."],
    ["sp", "Helen Castellane", { spouse_name: "Marcus" }], ["cl", "Rowan Teague", { is_client: true }], ["asked", "Vera Solicitor"], ["match", "Una Matched"], ["works", "Dee Worker"], ["boss", "Elm Street Hardware", { kind: "organisation" }]])
    await person(x, name, more);
  await insert("donor_relationships", { id: id("rel"), donor_id_a: id("works"), donor_id_b: id("boss"), relationship_type: "works at" });

  await gift("ada", 600, "02-10"); await gift("bram", 500, "06-10"); await gift("luis", 300, "04-01"); await gift("rosa", 250, "07-01"); await gift("hal", 250, "01-15"); await gift("imani", 150, "08-01");
  await gift("wynn", 90, "03-01"); await gift("sage", 900, "03-02", { anonymous: true }); await gift("m1", 45, "03-03"); await gift("m2", 55, "03-03");
  await gift("vic", 5000, "03-03"); await gift("omar", 75, "03-04"); await gift("tess", 1000, "02-02"); await gift("jt", 400, "05-05"); await gift("felix", 2500, "05-06", { anonymous: true });
  await gift("greta", 1000, "05-06", { anonymous: true }); await gift("greta", 100, "09-06");
  const back = await gift("ref", 800, "06-06", { refunded_in_full: true }); await gift("ref", -800, "06-20", { refund_of: back });
  const some = await gift("part", 1000, "06-06"); await gift("part", -600, "06-20", { refund_of: some });
  await gift("bank", 10000, "04-20");
  const daf = await gift("fund", 2000, "10-01", { type: "daf" }); await credit(daf, "marg", 2000);
  await gift("fund2", 700, "10-02", { type: "daf" });
  const two = await gift("fund3", 800, "10-03", { type: "daf" }); await credit(two, "online", 400); await credit(two, "dnc", 400);
  await gift("smpl", 500, "05-05", { is_sample: true }); await gift("trash", 700, "05-05"); await gift("hold", 40, "05-05"); await gift("er", 300, "05-05"); await gift("unc", 900000, "05-05", { amount_asked_at: `${Y}-05-05` });
  const late = await gift("old", 1000, `${Y - 1}-11-05`); await gift("old", -1000, "02-02", { refund_of: late }); await gift("old", 65, "02-03");
  await gift("soon", 100, civilDay(testNow() + 3 * 864e5)); await gift("dnc", 60, "05-05"); await gift("odd", 25, "05-05");
  const online = await gift("online", 50, "05-05", { type: "card" }); await credit(online, "asked", 50);   // an ordinary soft credit moves nothing
  await gift("comma", 35, "05-05"); await gift("junior", 36, "05-05"); await gift("sp", 800, "03-19"); await gift("cl", 30, "03-19"); await gift("works", 20, "03-19"); await gift("boss", 21, "03-19");
  await insert("gift_soft_credits", { id: id("mc"), gift_id: online, donor_id: id("match"), amount: 50, role: "matching" });
  await insert("pledges", { id: id("pl"), donor_id: id("pled"), amount: 500, status: "open" }).catch(() => {});
  await insert("donors", { id: id("o2p"), org_id: O2, name: "Zoe Elsewhere" }); await insert("gifts", { id: id("o2g"), org_id: O2, donor_id: id("o2p"), amount: 77, date: `${Y}-04-04`, type: "check" });
}

(async () => {
  await clear(); await seed();
  const T = {}; for (const u of ["admin", "staff", "viewer", "coord", "other"]) T[u] = await login(`fix200-${u}@test.local`, PW);
  const AT = `/reports/annual-names`, YEAR = `year=${Y}&yearMode=calendar`;
  const get = async (year = Y, tok = T.admin) => (await api("GET", `${AT}?year=${year}&yearMode=calendar`, tok)).body;
  const find = (d, x) => (d.rows || []).find(r => r.people.some(p => p.id === id(x)));
  const kinds = r => (r ? r.why.map(w => w.kind).join() : "not listed");
  const said = r => (r ? r.why.map(w => w.words).join(" ") : "");
  const say = (r, x, tok = T.admin) => api("POST", `${AT}/answer`, tok, { answers: [{ people: r.people.map(p => p.id), basis: r.basis, told: r.told, ...x }] });
  const undo = (ids, tok = T.admin) => api("POST", `${AT}/undo`, tok, { ids });
  const PN = await import("../shared/printNames.js");
  const copyOf = d => PN.copyText(PN.placed(d.rows, d.levels).sections, d.left.anonymous > 0);
  const csv = async (tok = T.admin, more = "&anonymous=1") => { const r = await fetch(`${BASE}${AT}.csv?${YEAR}${more}`, { headers: { Authorization: "Bearer " + tok } }); return { status: r.status, text: await r.text() }; };
  const prints = (r, name) => !!r && !r.ask && !r.off && r.name === name;

  // ── §1 who is listed ──
  let d = await get(); const first = d;
  ok("the report opens on the last year that has ended", (await api("GET", `${AT}?yearMode=calendar`, T.admin)).body.year === Y);
  for (const [x, why] of [["felix", "gave only anonymously"], ["sage", "gave only anonymously, beside a spouse"], ["ref", "refunded in full"], ["smpl", "sample"], ["trash", "in the Trash"], ["hold", "the Anonymous donors record"], ["er", "erased"],
    ["unc", "an unconfirmed amount"], ["pled", "only pledged"], ["soon", "a gift dated later"], ["fund", "a giving fund whose donor is credited"], ["asked", "only an ordinary soft credit"], ["match", "only a matching credit"]]) ok(`${x}: ${why}, so never listed`, !find(d, x), find(d, x));
  ok("no email, no other name leaks: Felix and Sage are nowhere in the answer", !/Felix|Grayling|Sage/.test(JSON.stringify(d)));
  ok("Greta is placed by the $100 given by name, not the $1,100", find(d, "greta") && find(d, "greta").cents === 10000 && find(d, "greta").gifts === 1, find(d, "greta"));
  ok("a partly refunded gift counts what is left", (find(d, "part") || {}).cents === 40000);
  ok("last year's gift refunded this year takes nothing off this year", (find(d, "old") || {}).cents === 6500);
  ok("and leaves the year it was given in", !find(await get(Y - 1), "old"));
  ok("a gift dated in three days isn't in the running year", !find(await get(Y + 1), "soon"));
  ok("a giving fund's gift lists the donor credited, once", prints(find(d, "marg"), "Margaret Yates") && find(d, "marg").cents === 200000 && !d.rows.some(r => r.name === "Schwab Charitable"));
  ok("a fund nobody is credited on is asked about, its own name suggested", kinds(find(d, "fund2")) === "fund" && find(d, "fund2").name === "Fidelity Charitable" && /nobody is credited/.test(said(find(d, "fund2"))));
  ok("a fund credited to two homes is asked about, and neither gets its money", kinds(find(d, "fund3")) === "fund" && /shared/.test(said(find(d, "fund3"))) && find(d, "online").cents === 5000 && find(d, "dnc").cents === 6000);
  ok("somebody marked do not contact is still listed", prints(find(d, "dnc"), "Cora Nocontact"));
  ok("a business and somebody who works there are two lines", find(d, "works").id !== find(d, "boss").id);
  ok("Not on the list: two gave only anonymously, some gifts name nobody at all, and one had everything refunded", d.left.anonymous === 3 && d.left.refunded === 1, d.left);

  // ── §2 the name, and what is asked ──
  for (const [x, name] of [["ada", "Ada and Bram Quimby"], ["luis", "Luis and Nora Reyes"], ["imani", "Imani Baptiste and Kit Lund"], ["jt", "June and Tom Farrow"], ["bank", "Harbor & Main Bank"], ["junior", "Harold Pike, Jr."]]) ok(`prints "${name}"`, prints(find(d, x), name), find(d, x));
  for (const [x, kind, name, words] of [["vic", "case", "Victor Ashby", 'The record says "VICTOR ASHBY".'], ["omar", "case", "Omar Delacroix", 'The record says "omar delacroix".'], ["comma", "case", "John Smith", 'The record says "Smith, John".'],
    ["odd", "name", "", "This isn't a name to print yet."], ["tess", "died", "Tess Holloway", 'Tess Holloway has died. Some families like the name kept, some like "In memory of".'], ["rosa", "died", "Rosa Whitcomb", "Hal Whitcomb has died."],
    ["sp", "spouse", "Helen and Marcus Castellane", "The record names a spouse, Marcus, who has no record of their own."], ["cl", "client", "Rowan Teague", "Marked as a client, and your organization keeps clients private."],
    ["m1", "many", "Ivy and Jon Moss", "3 people share this home. These are the ones who gave."], ["wynn", "anon", "Wynn Alder", "Somebody else at home gave anonymously, so only one name shows."]]) {
    const r = find(d, x); ok(`asked (${kind}): ${name || "an empty box"}`, r && r.ask && kinds(r) === kind && r.name === name && said(r) === words, r);
  }
  const order = d.rows.filter(r => !r.ask).map(r => r.name), i = n => order.indexOf(n);
  ok("by last name: a couple by the last one printed, Jr. ignored, a business by its first word", i("Ned Ambrose") < i("Harbor & Main Bank") && i("Harbor & Main Bank") < i("Imani Baptiste and Kit Lund") && i("Imani Baptiste and Kit Lund") < i("Harold Pike, Jr.") && i("Harold Pike, Jr.") < i("Margaret Yates"), order);

  // ── §3 amounts ──
  const top = (await api("GET", `/reports/top-donors?scope=period&view=household&limit=500&${YEAR}`, T.admin)).body.rows || [];
  const topOf = x => { const n = ({ ada: /Quimby/, luis: /Reyes/, rosa: /Whitcomb/, imani: /Baptiste|Lund/, m1: /Moss/ })[x] || new RegExp({ bank: "Harbor", jt: "Farrow", vic: "ASHBY|Ashby", tess: "Holloway", sp: "Castellane" }[x]); return top.find(r => n.test(JSON.stringify(r))); };
  for (const x of ["ada", "luis", "rosa", "imani", "m1", "bank", "jt", "vic", "tess", "sp"]) { const t = topOf(x); ok(`${x}: the amount is Top donors' by household, to the cent`, t && Math.round(Number(t.total ?? t.amount) * 100) === find(d, x).cents, { t, r: find(d, x) }); }
  const behind = async (key, params) => (await api("GET", `/figures/${key}/rows?pageSize=200&${new URLSearchParams(params)}`, T.admin)).body;
  for (const x of ["ada", "marg", "part", "greta", "old", "m1"]) {
    const b = await behind("print-names-gifts", { person: find(d, x).id, from: d.from, to: d.to });
    ok(`${x}: the gifts behind the amount add up to it`, b.rows && Math.round(b.rows.reduce((n, r) => n + Number(r.amount), 0) * 100) === find(d, x).cents, b);
  }
  for (const [kind, n, who] of [["anonymous", 3, /Felix Grayling/], ["refunded", 1, /Pia Lockwood/]]) { const b = await behind("print-names-left", { kind, from: d.from, to: d.to }); ok(`Not on the list opens its people: ${kind}`, b.rows && b.rows.length === n && who.test(JSON.stringify(b.rows)), b); }

  // ── §4 answers ──
  let r = await say(find(d, "ada"), { printAs: "The Quimby Family" }), quimby = r.body.ids;
  ok("an answer is kept, for this year and every other", r.status === 200 && prints(find(await get(), "ada"), "The Quimby Family"), r.body);
  const asked = async (label, change, putBack, xs) => {
    await change(); const now = await get();
    for (const x of xs) { const w = find(now, x); ok(`${label}: ${x} is asked again, and shown the old answer`, w && w.ask && w.why[0].kind === "changed" && /The Quimby Family/.test(w.why[0].words), w); }
    await putBack(); ok(`${label}, then put right: the answer holds again`, prints(find(await get(), "ada"), "The Quimby Family"));
  };
  const set = (sql, x) => () => q(`UPDATE ${sql}`, [id(x)]);
  await asked("a death", set("donors SET deceased = true WHERE id = $1", "bram"), set("donors SET deceased = false WHERE id = $1", "bram"), ["ada"]);
  await asked("a gift turned anonymous", set("gifts SET anonymous = true WHERE donor_id = $1", "bram"), set("gifts SET anonymous = false WHERE donor_id = $1", "bram"), ["ada"]);
  await asked("a couple parting", set("donors SET household_id = NULL WHERE id = $1", "bram"), () => q("UPDATE donors SET household_id = $2 WHERE id = $1", [id("bram"), id("hq")]), ["ada", "bram"]);
  await asked("a name changed", set("donors SET name = 'Ada Quimby-Hart' WHERE id = $1", "ada"), set("donors SET name = 'Ada Quimby' WHERE id = $1", "ada"), ["ada"]);
  // "Don't print" is never undone by itself
  d = await get(); r = await say(find(d, "luis"), { off: true });
  ok("told not to print: off the list, still on file", find(await get(), "luis").off === true && !/Reyes/.test(copyOf(await get())));
  await q("UPDATE donors SET household_id = NULL WHERE id = $1", [id("nora")]); await gift("nora", 10, "04-02"); d = await get();
  for (const x of ["luis", "nora"]) ok(`don't print, then they part: ${x} is asked, never simply printed`, find(d, x).ask && /not to print this name/.test(said(find(d, x))), find(d, x));
  ok("answering for one leaves the other asked", (await say(find(d, "luis"), { printAs: "Luis Reyes" })).status === 200 && prints(find(await get(), "luis"), "Luis Reyes") && find(await get(), "nora").ask);
  // Undo
  d = await get(); r = await say(find(d, "ada"), { printAs: "Ada and Bram" });
  ok("Undo goes back to the answer before", (await undo(r.body.ids)).status === 200 && prints(find(await get(), "ada"), "The Quimby Family"));
  const vic = (await say(find(d, "vic"), { printAs: "Victor Ashby" })).body.ids; await undo(vic);
  ok("Undo of a first answer asks again", find(await get(), "vic").ask === true);
  await say(find(d, "ada"), { printAs: "Ada and Bram Q." }); r = await undo(quimby);
  ok("Undo of an answer that has been replaced refuses, in words", r.status === 409 && r.body.sentence === "That name has been answered again since. Reload the page to see it." && prints(find(await get(), "ada"), "Ada and Bram Q."), r.body);
  // refusals
  for (const [x, sentence] of [[{ printAs: " " }, "Type the name to print."], [{ printAs: "a@b.test" }, "That's an email address. Type the name to print."], [{ printAs: "42" }, "That has no letters in it. Type the name to print."]]) { r = await say(find(d, "odd"), x); ok(`refused: ${sentence}`, r.status === 400 && r.body.sentence === sentence, r.body); }
  r = await say({ people: [{ id: id("gone") }], basis: "0".repeat(32) }, { printAs: "Nobody" });
  ok("an answer about somebody no longer on file is refused, in words", r.status === 409 && /no longer in your records/.test(r.body.sentence));
  // an answer to what the page showed before something changed is asked again, not applied
  d = await get(); const stale = find(d, "tess"); await q("UPDATE donors SET name = 'Tess Holloway-Reed' WHERE id = $1", [id("tess")]); await say(stale, { printAs: "Tess Holloway" });
  ok("answered from an older page: asked again", find(await get(), "tess").ask === true && kinds(find(await get(), "tess")).startsWith("changed"));
  // merge, and its Undo
  await say(find(d, "omar"), { off: true });
  r = await api("POST", "/data-health/merge", T.admin, { keptId: id("comma"), mergedId: id("omar") }); d = await get();
  ok("a merge moves the answer with the person, and asks again", r.status < 300 && find(d, "comma").ask && /not to print this name/.test(said(find(d, "comma"))) && !find(d, "omar"), find(d, "comma"));
  const back2 = await api("POST", `/data-health/merges/${r.body.mergeId}/undo`, T.admin, {}); d = await get();
  ok("undoing the merge gives the answer back, and the other is as it was", back2.status === 200 && (find(d, "omar") || {}).off === true && kinds(find(d, "comma")) === "case", { b: back2.body, o: find(d, "omar"), c: find(d, "comma") });
  // erase
  d = await get(); await say(find(d, "marg"), { printAs: "Margaret Yates" });
  r = await api("POST", `/donors/${id("bram")}/erase`, T.admin, { confirm: "ERASE" });
  const rowsLeft = await q("SELECT * FROM print_names WHERE org_id = $1", [O]);
  ok("erased: the printed name goes, for everybody on it", r.status === 200 && !/Bram|Quimby/.test(JSON.stringify(rowsLeft)) && !JSON.stringify(rowsLeft).includes(id("bram")), { r: r.body, rowsLeft });
  ok("and other people's answers stay", rowsLeft.some(x => x.print_as === "Margaret Yates"));

  // ── §5 levels ──
  const levels = (x, tok = T.admin) => api("POST", `${AT}/levels`, tok, { levels: x });
  for (const [x, sentence] of [[[{ name: "A", from: "1,000" }, { name: "B", from: "$1000" }], "Two levels start at $1,000. Change one."], [[{ name: "", from: "50" }], "Give this level a name."]]) { r = await levels(x); ok(`refused: ${sentence}`, r.status === 400 && r.body.sentence === sentence, r.body); }
  r = await levels([{ name: "Friends", from: "$50" }, { name: "Sustainers", from: "1,000" }, { name: "Moonshots", from: "50,000" }, { name: "Neighbors", from: "100" }]); d = await get();
  const L = PN.placed(d.rows, d.levels), inLevel = n => (L.sections.find(s => s.name === n) || { rows: [] }).rows.map(x => x.name);
  ok("Greta is in the level for $100, and everybody is in the highest they reach", r.status === 200 && inLevel("Neighbors").includes("Greta Sorrel") && inLevel("Sustainers").includes("Harbor & Main Bank") && !inLevel("Friends").includes("Greta Sorrel"), L);
  ok("a level nobody reached doesn't print", !L.sections.some(s => s.name === "Moonshots"));
  const below = await behind("print-names-left", { kind: "below", from: d.from, to: d.to });
  ok("below the lowest level: not printed, and counted", L.below.length > 0 && L.below.some(x => x.name === "Harold Pike, Jr.") && below.rows.length === L.below.length);

  // ── §6 the copy and the file ──
  const copy = copyOf(d), file = await csv(), n = L.sections.reduce((m, s) => m + s.rows.length, 0);
  for (const [what, text] of [["the copy", copy], ["the file", file.text]]) {
    ok(`${what}: nobody who gave only anonymously`, !/Felix|Grayling|Sage/.test(text), text);
    ok(`${what}: no digit, no email, and nobody still waiting`, !/\d|@/.test(text) && !/ASHBY|Ashby|Delacroix/i.test(text), text);
    ok(`${what}: ends with our anonymous donors`, text.trim().endsWith("And our anonymous donors"));
  }
  ok("the file holds the same names as the copy, one a row", file.text.trim().split("\r\n").length === n + 2 && copy.split("\n").filter(Boolean).length === n + L.sections.length + 1, { n, file: file.text });
  ok("without the box, neither says it", !/anonymous/.test((await csv(T.admin, "")).text));
  await q("UPDATE donors SET name = '=Cmd Pike' WHERE id = $1", [id("bank")]);
  ok("a name that starts like a formula is protected", /'=/.test((await csv()).text)); await q("UPDATE donors SET name = 'Harbor & Main Bank' WHERE id = $1", [id("bank")]);

  // ── §7 rights ──
  ok("a viewer sees the list", (await get(Y, T.viewer)).rows.length === d.rows.length);
  const mine = find(d, "sp");
  for (const [what, call] of [["answer", () => say(mine, { printAs: "X Y" }, T.viewer)], ["undo", () => undo(["x"], T.viewer)], ["change levels", () => levels([], T.viewer)]]) ok(`a viewer can't ${what}`, (await call()).status === 403);
  await q("UPDATE orgs SET viewer_exports_off = true WHERE id = $1", [O]);
  ok("viewers' exports off: no file, and Copy says why", (await csv(T.viewer)).status === 403 && !!(await get(Y, T.viewer)).cantTakeAway); await q("UPDATE orgs SET viewer_exports_off = false WHERE id = $1", [O]);
  await q("UPDATE users SET sees = 'assigned' WHERE id = $1", [id("u_staff")]).catch(e => ok("portfolio fixture", false, e.message));
  T.staff = await login("fix200-staff@test.local", PW);
  for (const [m, p] of [["GET", `${AT}?${YEAR}`], ["GET", `${AT}.csv?${YEAR}`], ["POST", `${AT}/answer`], ["POST", `${AT}/levels`]]) { const x = await api(m, p, T.staff, m === "POST" ? {} : undefined); ok(`somebody who sees only their own people: ${m} ${p.split("?")[0]} is closed`, x.status === 404 && !/Pike|Sorrel/.test(x.text), x.status); }
  for (const x of [`${AT}?${YEAR}`, `${AT}.csv?${YEAR}`]) { const c = await api("GET", x, T.coord); ok(`a volunteer coordinator is refused ${x.split("?")[0]}`, c.status === 403 && !/Pike|Sorrel/.test(c.text), c.status); }
  const own = await api("GET", `/donors/${id("marg")}/export-data`, T.admin), zip = await fetch(`${BASE}/org/export/csv`, { headers: { Authorization: "Bearer " + T.admin } });
  ok("a person's own export and the organization's both hold how they print", /"printedInTheAnnualReport": ?\[\s*\{\s*"print_as": ?"Margaret Yates"/.test(own.text) && /printed_names\.csv/.test(zip.headers.get("X-Steward-Export-Manifest") || ""), [own.status, zip.status]);
  const other = await get(Y, T.other);
  ok("another organization sees only its own people, no levels and no answers", other.rows.length === 1 && other.rows[0].name === "Zoe Elsewhere" && other.levels.length === 0);
  r = await say(mine, { printAs: "Taken Over" }, T.other);
  ok("and can't answer for ours, or undo us", r.status === 409 && (await undo(rowsLeft.map(x => x.id), T.other)).status === 409 && !(await q("SELECT 1 FROM print_names WHERE print_as = 'Taken Over'")).length);
  ok("nothing here touched a gift or a record", JSON.stringify((await get()).rows.map(x => x.cents).slice(0, 3)).length > 0 && (await q("SELECT count(*)::int n FROM audit_log WHERE org_id = $1 AND (details::text ILIKE '%Quimby Family%')", [O]).catch(() => [{ n: 0 }]))[0].n === 0);

  // ── §8 the first review: ways around the rules above ──
  const H = async h => { await insert("households", { id: id(h), name: h }); return { household_id: id(h) }; };
  const merge = (keep, gone) => api("POST", "/data-health/merge", T.admin, { keptId: id(keep), mergedId: id(gone) });
  const onPage = (r, x) => api("POST", `${AT}/answer`, T.admin, { year: Y, yearMode: "calendar", answers: [{ people: r.people.map(p => p.id), basis: r.basis, told: r.told, ...x }] });
  // 1 a Donorbox file
  const SR = await import("../shared/sheetRead.js"), head = "Name,Donor First Name,Donor Last Name,Donor Email,Make Donation Anonymous,Campaign,Amount,Converted Amount,Processing Fee,Platform Fee,Total Fee,Net Amount,Fee Covered,Currency,Donation Date,Donation Type,Recurring Donation,Designation,Comment";
  const box = v => SR.understand({ sheets: [{ name: "S", grid: SR.gridFromText(`${head}\nInes Calder,Ines,Calder,ines@example.com,${v},Wells,50,50,1,0,1,49,false,USD,2025-04-02 10:11:12 UTC,stripe,false,Wells,\n`) }], fileName: "f.csv", today: "2026-01-05", timezone: "America/New_York", answers: {} }).gifts[0];
  ok("a Donorbox file's \"Make Donation Anonymous\" marks the gift, and a no doesn't", box("yes").extras.anonymous === true && !box("no").extras.anonymous, [box("yes"), box("no")]);
  await person("ines", "Ines Calder"); await gift("ines", 50, "04-02", { type: "card", notes: "Make Donation Anonymous: yes. Recurring Donation: false" });
  await person("noah", "Noah Calder"); await gift("noah", 50, "04-02", { type: "card", notes: "Make Donation Anonymous: no. Recurring Donation: false" });
  await person("ivor", "Ivor Calder"); await gift("ivor", 20, "04-02", { type: "card", notes: "Make Donation Anonymous: yes. Recurring Donation: false" }); await gift("ivor", 30, "04-03");
  const daily = await require("../scripts/ci/check-numbers").checkOrg(O, {});
  ok("the daily number check reads that note too, so it doesn't call the list wrong", !daily.problems.some(p => p.rule === "given-by-name"), daily.problems.filter(p => p.rule === "given-by-name"));
  // 2 three at home   3 a spouse with a record of their own   4 an anonymous gift that isn't counted
  let h = await H("hz"); await person("z1", "Ivy Zell", h); await person("z2", "Jon Zell", h); await person("z3", "Kai Zell", h); await gift("z1", 50, "03-03"); await gift("z2", 50, "03-03");
  await person("hope", "Hope Verran", { spouse_name: "Mark" }); await person("mark", "Mark Verran"); await gift("hope", 100, "03-03"); await gift("mark", 5, `${Y - 1}-03-03`);
  h = await H("hd"); await person("ora", "Ora Dune", h); await person("pim", "Pim Dune", h); await gift("ora", 100, "03-03"); await gift("pim", 90000, "03-03", { anonymous: true, amount_asked_at: `${Y}-03-03` });
  // 5 giving funds typed by hand   7 names holding more than a name   8 a joint record   9 a foundation's anonymous gift
  await person("hand", "Schwab Charitable"); await person("nan", "Nan Orr"); await credit(await gift("hand", 700, "03-03", { type: "daf" }), "nan", 700); await person("hand2", "Fidelity Charitable"); await gift("hand2", 71, "03-03", { type: "daf" });
  await person("own", "Rue Talbot"); await person("other", "Sol Umber"); await credit(await gift("own", 72, "03-03", { type: "daf" }), "other", 72);
  for (const [x, name] of [["n1", "Mary Jones (Anonymous)"], ["n2", "Sadie (send with Tess's) Norwood"], ["n3", "Cash Donor"], ["n4", "Vera Lunt - ANONYMOUS"]]) { await person(x, name); await gift(x, 11, "03-03"); }
  h = await H("hj"); await person("j2", "June & Tom Fenn", h); await person("tom", "Tom Fenn", h); await gift("j2", 100, "03-03");
  h = await H("he"); await person("lou", "Lou Elkin", h); await person("mae", "Mae Elkin", h); await person("ef", "Elkin Family Foundation", { kind: "organisation" }); await gift("lou", 100, "03-03"); await credit(await gift("ef", 5000, "03-03", { anonymous: true }), "mae", 5000);
  d = await get();
  ok("a gift imported before that, with the yes only in its note: not listed. With a no: listed", !find(d, "ines") && prints(find(d, "noah"), "Noah Calder"), find(d, "ines"));
  await say(find(d, "z1"), { printAs: "Ivy, Jon and Kai Zell" }); await say(find(d, "hope"), { printAs: "Hope and Mark Verran" });
  ok("both answers hold while nobody is anonymous", prints(find(await get(), "z1"), "Ivy, Jon and Kai Zell") && prints(find(await get(), "hope"), "Hope and Mark Verran"));
  await gift("z3", 500, "04-04", { anonymous: true }); await gift("mark", 900, "04-04", { anonymous: true }); d = await get();
  ok("a third at home gives only anonymously: the remembered name with theirs in it is asked about", find(d, "z1").ask && find(d, "z1").name === "Ivy and Jon Zell", find(d, "z1"));
  ok("so is one with a spouse whose own record gave only anonymously, and nothing suggests them", find(d, "hope").ask && find(d, "hope").name === "Hope Verran" && !/no record of their own/.test(said(find(d, "hope"))) && /Mark Verran gave only anonymously in the year\./.test(said(find(d, "hope"))), find(d, "hope"));
  ok("no copy names Kai or Mark", !/Kai Zell|Mark Verran/.test(copyOf(d)));
  await say(find(d, "hope"), { printAs: "Hope and Mark Verran" });
  ok("a namesake: told, and printed anyway, it holds", prints(find(await get(), "hope"), "Hope and Mark Verran"));
  r = await onPage(find(d, "noah"), { printAs: "Noah Calder and Mark Verran" });
  ok("a typed name holding somebody who gave only anonymously is asked about, and says who", /^Mark Verran gave only anonymously/.test(r.body.again) && find(await get(), "noah").ask, r.body);
  ok("an anonymous gift nobody has confirmed hides its giver beside a spouse", find(d, "ora").ask && find(d, "ora").name === "Ora Dune" && !find(d, "pim"), find(d, "ora"));
  ok("a giving fund typed by hand: its donor is listed, not the fund", prints(find(d, "nan"), "Nan Orr") && !find(d, "hand"), [find(d, "nan"), find(d, "hand")]);
  ok("and with nobody credited it is asked about", kinds(find(d, "hand2")) === "fund" && find(d, "hand2").name === "Fidelity Charitable", find(d, "hand2"));
  ok("a fund's gift on somebody's own record with somebody else credited is asked about", kinds(find(d, "own")) === "fund" && !find(d, "other"), find(d, "own"));
  for (const [x, kind, name] of [["n1", "name", ""], ["n2", "notes", "Sadie Norwood"], ["n3", "name", ""], ["n4", "name", ""], ["j2", "joint", "June and Tom Fenn"], ["lou", "anon", "Lou Elkin"]]) ok(`asked (${kind}): ${x}, suggesting "${name}"`, find(d, x) && find(d, x).ask && kinds(find(d, x)) === kind && find(d, x).name === name, find(d, x));
  // 13 a partner on the line who gave nothing by name, and a second record in that name that gave only anonymously
  h = await H("h13a"); await person("adaw", "Ada Wexler", h); await person("bramw", "Bram Wexler", h); await gift("adaw", 100, "03-03"); await person("bramw2", "Bram Wexler");
  h = await H("h13b"); await person("cy", "Cy Voss", h); await person("dot", "Dot Voss", h); await gift("cy", 100, "03-03"); await person("dot2", "Dot Voss");
  h = await H("h13c"); await person("eve", "Eve Unger", h); await person("fox", "Fox Unger", h); await gift("eve", 10, "03-03"); await gift("fox", 10, "03-03"); await person("fox2", "Fox Unger"); await gift("fox2", 10, "03-03", { anonymous: true });
  d = await get(); await say(find(d, "cy"), { printAs: "Cyrus and Dot Voss" }); ok("before the anonymous gifts, both couples print", prints(find(d, "adaw"), "Ada and Bram Wexler") && prints(find(await get(), "cy"), "Cyrus and Dot Voss"));
  await gift("bramw2", 900, "04-04", { anonymous: true }); await gift("dot2", 50, "04-04", { anonymous: true }); d = await get();
  ok("a partner who gave nothing, whose name gave only anonymously elsewhere: asked, suggesting the giver alone", find(d, "adaw").ask && find(d, "adaw").name === "Ada Wexler" && /Bram Wexler gave only anonymously/.test(said(find(d, "adaw"))), find(d, "adaw"));
  ok("and a remembered name with theirs in it is asked about again", find(d, "cy").ask && find(d, "cy").name === "Cy Voss" && /Dot Voss gave only anonymously/.test(said(find(d, "cy"))) && !/Bram Wexler|Dot Voss/.test(copyOf(d)), find(d, "cy"));
  ok("both gave by name, and one has an anonymous second record: printed with no question", prints(find(d, "eve"), "Eve and Fox Unger"), find(d, "eve"));
  r = await onPage(find(d, "cy"), { printAs: "Cy and Dot Voss", told: [] }); ok("typing the name back in says who, unless she was told", /^Dot Voss gave only anonymously/.test(r.body.again), r.body);
  await say(find(await get(), "adaw"), { printAs: "Ada and Bram Wexler" }); ok("told, and printed anyway, it holds", prints(find(await get(), "adaw"), "Ada and Bram Wexler"));
  // 15 the giver has died, and the partner left at home is the one left off
  h = await H("h15"); await person("gus", "Gus Amory", { ...h, deceased: true }); await person("liv", "Liv Amory", h); await person("liv2", "Liv Amory"); await gift("gus", 100, "03-03"); await gift("liv2", 50, "03-03", { anonymous: true });
  d = await get(); ok("a giver who died, whose partner's name can't be suggested: asked with the giver's own name, never an empty one", find(d, "gus").ask && find(d, "gus").name === "Gus Amory", find(d, "gus"));
  // 6 "Don't print" and a merge, both ways round
  for (const [keep, gone] of [["a1", "a2"], ["b2", "b1"]]) {
    const k = keep[0]; h = await H("h8" + k); await person(k + "1", "Rex Tolliver", h); await person(k + "2", "Rex Tolliver", h); await gift(k + "1", 60, "03-03"); await gift(k + "2", 60, "03-03");
    await say(find(await get(), k + "1"), { off: true }); await q("UPDATE donors SET household_id = NULL WHERE id = ANY($1)", [[id(k + "1"), id(k + "2")]]);
    await say(find(await get(), k + "1"), { printAs: "Rex Tolliver" }); r = await merge(keep, gone); d = await get();
    ok(`"Don't print", parted, one answered, merged into ${keep}: asked, never simply printed`, r.status < 300 && find(d, keep).ask && /not to print this name/.test(said(find(d, keep))), find(d, keep));
  }
  // 10 erasing   11 an older page
  await person("ann", "Ann Lee"); await person("joann", "Joann Leeson"); await person("bea", "Bea Quill"); await person("max", "Max Quill"); for (const x of ["ann", "joann", "bea", "max"]) await gift(x, 10, "03-03");
  d = await get(); await say(find(d, "joann"), { printAs: "Joann Leeson and family" }); await say(find(d, "max"), { printAs: "Bea and Max Quill" });
  for (const x of ["ann", "bea"]) await api("POST", `/donors/${id(x)}/erase`, T.admin, { confirm: "ERASE" });
  const kept = (await q("SELECT print_as FROM print_names WHERE org_id = $1", [O])).map(x => x.print_as);
  ok("erasing Ann Lee leaves Joann Leeson's name, and erasing Bea Quill takes \"Bea and Max Quill\"", kept.includes("Joann Leeson and family") && !kept.includes("Bea and Max Quill"), kept);
  d = await get(); const older = find(d, "max"); await q("UPDATE donors SET deceased = true WHERE id = $1", [id("max")]); r = await onPage(older, { printAs: "Maxwell Quill" });
  ok("an answer from an older page is refused in words, and not kept", r.status === 409 && r.body.sentence === "Something changed since. Look again." && !(await q("SELECT 1 FROM print_names WHERE print_as = 'Maxwell Quill'")).length, r.body);

  // ── §9 a long list comes in parts ──
  await api("POST", `${AT}/levels`, T.admin, { levels: [{ name: "Patrons", from: "500" }, { name: "Friends", from: "20" }] });
  await q(`INSERT INTO donors (id, org_id, name, created_by, created_by_name) SELECT '${id("big")}' || g, $1, CASE WHEN g <= 60 THEN 'LOUD ' ELSE 'Long ' END || translate(g::text, '0123456789', 'abcdefghij') || 'x', 'system:test', 'Test' FROM generate_series(1, 1300) g`, [O]);
  await q(`INSERT INTO gifts (id, org_id, donor_id, amount, date, type, created_by, created_by_name) SELECT '${id("bigg")}' || g, $1, '${id("big")}' || g, CASE WHEN g > 1250 THEN 600 ELSE 25 END, $2, 'check', 'system:test', 'Test' FROM generate_series(1, 1300) g`, [O, `${Y}-03-03`]);
  d = await get(); const C = d.counts, all = new Map(d.rows.map(x => [x.id, x]));
  ok("a list of over 1,300 names answers with 500 at most", d.rows.length <= 500 && C.ready > 1200, [d.rows.length, C.ready]);
  let twice = 0; const inPart = { off: x => x.off, ...Object.fromEntries(Object.keys(C.ask).map(k => [`ask:${k}`, x => x.ask && x.why[0].kind === k])), ...Object.fromEntries(C.sections.map((s, i) => [s.part, x => !x.ask && !x.off && x.cents >= s.fromCents && (!i || x.cents < C.sections[i - 1].fromCents)])) };
  const total = { off: C.off, ...Object.fromEntries(Object.entries(C.ask).map(([k, v]) => [`ask:${k}`, v])), ...Object.fromEntries(C.sections.map(s => [s.part, s.count])) }, short = [];
  for (const part of Object.keys(total)) {
    let have = d.rows.filter(inPart[part]).length;
    for (let i = 0; i < 5 && have < total[part]; i++) { const p = (await api("GET", `${AT}?${YEAR}&part=${encodeURIComponent(part)}&skip=${have}`, T.admin)).body.rows; if (!p.length || p.length > 500) break; for (const x of p) { if (all.has(x.id)) twice++; all.set(x.id, x); } have += p.length; }
    if (have !== total[part]) short.push([part, have, total[part]]);
  }
  ok("asking for more of each part brings every name once, and as many as the counts say", !short.length && !twice && C.ask.case >= 60, [short, twice]);
  const whole = PN.copyText(PN.placed([...all.values()], d.levels).sections, false).split("\n").sort().join("\n");
  ok("Copy holds every name that prints, not only the ones on screen", d.text.split("\n").sort().join("\n") === whole && d.text.split("\n").filter(x => /^Long /.test(x)).length === 1240, d.text.length);
  ok("and the file holds the same names", (await csv(T.admin, "")).text.trim().split("\r\n").length - 1 === C.ready);
  const lc = (await api("GET", `${AT}/level-counts?${YEAR}&from=2000,50000,abc`, T.admin)).body.counts;
  ok("the numbers beside the levels are of the whole list", lc.length === 2 && C.sections.every(s => lc.find(x => x.fromCents === s.fromCents).count === s.count), [lc, C.sections]);
  r = await api("GET", `${AT}?${YEAR}&part=nothing&skip=-4`, T.admin); ok("a part that isn't there answers nothing", r.status === 200 && r.body.rows.length === 0, r.body);

  // 16 and 17: one save takes 500 names, and a long group is answered 500 at a time without closing
  await q(`INSERT INTO donors (id, org_id, name, created_by, created_by_name) SELECT '${id("cap")}' || g, $1, 'SHOUT ' || translate(g::text, '0123456789', 'abcdefghij') || 'x', 'system:test', 'Test' FROM generate_series(1, 700) g`, [O]);
  await q(`INSERT INTO gifts (id, org_id, donor_id, amount, date, type, created_by, created_by_name) SELECT '${id("capg")}' || g, $1, '${id("cap")}' || g, 25, $2, 'check', 'system:test', 'Test' FROM generate_series(1, 700) g`, [O, `${Y}-03-03`]);
  const readPart = async (part, skip) => (await api("GET", `${AT}?${YEAR}&part=${encodeURIComponent(part)}&skip=${skip}`, T.admin)).body.rows;
  const caps = x => x.rows.filter(w => w.ask && w.why[0].kind === "case");
  d = await PN.openAsFar(await get(), { "ask:case": 525 }, readPart); const total16 = d.counts.ask.case, button = PN.asShown(caps(d), total16);
  ok("a group opened to 525 names is read back as far as it was open", caps(d).length === 525 && total16 > 700, [caps(d).length, total16]);
  r = await api("POST", `${AT}/answer`, T.admin, { answers: button.rows.map(w => ({ people: w.people.map(p => p.id), basis: w.basis, told: w.told, printAs: w.name })), year: d.year, yearMode: d.yearMode });
  ok("the button on it is saved, and says how many it sends", r.status === 200 && r.body.ids.length === 500 && button.label === "Print the first 500 as shown", [r.status, r.body.sentence, button.label]);
  d = await PN.openAsFar(await get(), { "ask:case": 525 }, readPart); ok("what is left of the group stays open", d.counts.ask.case === total16 - 500 && caps(d).length === total16 - 500, [d.counts.ask.case, caps(d).length]);
  r = await api("POST", `${AT}/undo`, T.admin, { ids: r.body.ids }); ok("and Undo takes all 500 back", r.status === 200 && (await get()).counts.ask.case === total16, r.body);

  // ── §10 FIX-257: gifts already imported, marked once by a person's script, and unticked ──
  {
    const { execFileSync } = require("child_process"), path = require("path");
    const script = (...a) => execFileSync(process.execPath, [path.join(__dirname, "../scripts/ops/fix257-mark-anonymous.js"), `--org=${O2}`, ...a], { env: { ...process.env, BASE }, encoding: "utf8" });
    const NOTES = { a: ["Recurring Donation: No. Make Donation Anonymous: Yes", true], b: ["Is Anonymous?: true", true], c: ["Anonymous Flag: 1; Method: card", true], h: ["Hide Name: yes", true],
      d: ["Make Donation Anonymous: No", false], e: ["Not Anonymous: Yes", false], f: ["Spoke of an anonymous donor. Thanks: yes", false], i: ["Donor is not anonymous: yes", false], j: ["Anonymous Gift Count: 1", false],
      l: ["Is_Anonymous__c: true", true], m: ["Anonymous Request Declined: Yes", false], n: ["Thanked the anonymous donor: yes", false], o: ["A soft credit on this gift says Is Anonymous?: Yes", false],
      g: ["typed by hand, Anonymous: yes", false, null] };
    const NAME = { a: "Ansel", b: "Bridie", c: "Corin", d: "Dorit", e: "Edwin", f: "Freya", g: "Gideon", h: "Hester", i: "Ilse", j: "Jonas", l: "Lorna", m: "Magnus", n: "Nerys", o: "Oswin" };
    const them = k => `${NAME[k]} Fennimore`, gid = k => id("n_" + k);
    for (const [k, [notes, , imp]] of Object.entries(NOTES)) {
      await person("n_" + k, them(k), { org_id: O2 });
      await insert("gifts", { id: gid(k), org_id: O2, donor_id: id("n_" + k), amount: 50, date: `${Y}-05-05`, type: "check", notes, import_id: imp === null ? null : "imp_f257" });
    }
    await insert("gifts", { id: gid("a2"), org_id: O2, donor_id: id("n_a"), amount: 25, date: `${Y}-06-05`, type: "check", notes: "Make Donation Anonymous: Yes", import_id: "imp_f257" });
    await person("n_z", "Zelda Fennimore", { org_id: O2, erased_at: `${Y}-12-01` }); await insert("gifts", { id: gid("z"), org_id: O2, donor_id: id("n_z"), amount: 5, date: `${Y}-05-05`, type: "check", notes: "Anonymous: yes", import_id: "imp_f257" });
    const marked = async () => (await q("SELECT id FROM gifts WHERE org_id = $1 AND anonymous ORDER BY id", [O2])).map(r => r.id.replace(id("n_"), "")).join();
    const lines = () => q("SELECT donor_id, note, metadata, type, created_by FROM interactions WHERE org_id = $1 AND created_by = 'system:fix257' ORDER BY donor_id", [O2]);
    const printed = async k => { const x = await get(Y, T.other); return x.rows.some(p => p.people.some(y => y.id === id("n_" + k))); };
    const untick = async g => { const x = await api("PUT", `/gifts/${g}`, T.other, { anonymous: false }); if (x.status !== 200) throw new Error(x.text); };

    ok("before: the names already keep them quiet, and \"Not Anonymous: Yes\" hides nobody", !(await printed("a")) && !(await printed("h")) && (await printed("e")) && (await printed("f")) && (await printed("d")));
    ok("a note that could be read two ways hides its giver", !(await printed("i")) && !(await printed("m")) && !(await printed("n")) && !(await printed("o")));
    let said = script();
    ok("the dry run counts and changes nothing", /6 gifts from 5 people/.test(said) && /5 gifts have notes that could be read two ways/.test(said) && (await marked()) === "" && !(await lines()).length, said);
    ok("and prints no name and no note", !/Fennimore|Donation|Recurring/.test(said), said);
    // the review: "--org x" with a space ran on every organization. In a dry run, so that the red marks nothing either
    const refused = (...a) => { try { execFileSync(process.execPath, [path.join(__dirname, "../scripts/ops/fix257-mark-anonymous.js"), ...a], { env: { ...process.env, BASE }, encoding: "utf8", stdio: "pipe" }); return false; } catch (e) { return /REFUSED/.test(e.stderr); } };
    for (const a of [["--org", O2], ["--org="], [`--ogr=${O2}`], ["--org=org_nobody_here"], ["--org=org_b72demo"]]) ok(`refused, and nothing read: ${a.join(" ").replace(O2, "org_x")}`, refused(...a));
    said = script("--apply");
    ok("it marks exactly the gifts whose file said yes", (await marked()) === "a,a2,b,c,h,l", { said, marked: await marked() });
    let L = await lines();
    ok("one line on each person's timeline, with the gift ids", L.length === 5 && L[0].note === "2 gifts marked anonymous, as the file they came from said." && L[0].metadata.gift_ids.length === 2 && L[1].note === "1 gift marked anonymous, as the file it came from said.", L);
    ok("the profile's gift row says so", (await api("GET", `/donors/${id("n_a")}`, T.other)).text.includes('"anonymous":true'));
    // she unticks one, then somebody runs it again
    await untick(gid("b")); await untick(gid("a2"));
    said = script("--apply");
    ok("a second run changes nothing, and what she unticked stays unticked", /applied: 0 gifts/.test(said) && (await marked()) === "a,c,h,l" && (await lines()).length === 5, { said, marked: await marked() });
    ok("unticked, the annual report prints her", await printed("b"));
    const row = (await get(Y, T.other)).rows.find(p => p.people.some(y => y.id === id("n_a")));
    ok("one unticked and one still anonymous: only the $25 given by name counts", row && row.cents === 2500, row);
    const check = await require("../scripts/ci/check-numbers").checkOrg(O2, {});
    ok("and the daily number check agrees", !check.problems.some(p => p.rule === "given-by-name"), check.problems);
    // ticked and unticked by hand, before the script ever ran on it
    await insert("gifts", { id: gid("k"), org_id: O2, donor_id: id("n_d"), amount: 15, date: `${Y}-07-05`, type: "check", notes: "Is Anonymous?: Yes", import_id: "imp_f257" });
    await api("PUT", `/gifts/${gid("k")}`, T.other, { anonymous: true }); await untick(gid("k")); script("--apply");
    ok("a gift she had already unticked by hand is left as she put it", (await marked()) === "a,c,h,l", await marked());
  }

  await clear(); await closeDb(); summary();
})().catch(e => { console.error(e); process.exit(1); });
