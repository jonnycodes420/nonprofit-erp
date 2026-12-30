// tests/lib/fix294Checks.js · FIX-294, run by clean1-duplicates. ONE PRESS NEVER JOINS MR. AND MRS., OR SR. AND JR.
//
// Twelve kinds of pair at one email each, and three records of one name, through both presses (POST /data-health/bulk-merge with the
// keys its preview listed, and POST /data-health/suggestions/accept { all: true }); then the people and their totals in the database.
//
// HOW IT WOULD GO RED. Take the suffix line out of saysTwo (shared/importShape/twoPeople.js): Sr. and Jr. are a pair again. Leave
// file_name_as_written out of PERSON_COLS (routes/dataHealth.js): titles are not heard. Work `apart` out after the dismissal check
// (dataHealth.js findPairs): the dismissal check goes red. Leave mergedNames out (writtenApart.js): "after a
// merge" does. All four planted.
"use strict";
const bcrypt = require("bcryptjs");
const { q, ok } = require("../helpers");
const DH = require("../../server/dataHealth/dataHealth");

const ONE = "one was written with a title or suffix and the other without", SAKE = "somebody else here has the same name";
// [what, one, the other, the pair's confidence (null: not a pair)]
const KINDS = [
  ["Mr. and Mrs.", "Mr. Sam Reed", "Mrs. Sam Reed", null], ["Mr. and Ms.", "Mr. Lee Ash", "Ms. Lee Ash", null],
  ["Sr. and Jr.", "Pat Orr Sr.", "Pat Orr Jr.", null], ["II and III", "Ned Fox II", "Ned Fox III", null],
  ["Mrs. and none", "Mrs. Kit Dow", "Kit Dow", "medium"], ["Jr. and none", "Tom Pike Jr.", "Tom Pike", "medium"],
  ["Mr. and none", "Mr. Gil Roe", "Gil Roe", "high"], ["Dr. and none", "Dr. Ola Birch", "Ola Birch", "high"],
  ["Dr. and Mr.", "Dr. Max Hill", "Mr. Max Hill", "high"], ["Ms. and Mrs.", "Ms. Una Bell", "Mrs. Una Bell", "high"],
  ["no titles at all", "Ivy Cole", "Ivy Cole", "high"], ["Mr. and Mr.", "Mr. Abe Lund", "Mr. Abe Lund", "high"],
];
const bare = n => n.replace(/^(Mr|Mrs|Ms|Dr)\. /, "");
const words = r => (r || []).join("; ");

module.exports = async function fix294({ call, token }) {
  const org = async id => {
    for (const t of ["data_health_dismissals", "data_health_runs", "donor_merges", "interactions", "gifts", "imports"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [id]).catch(() => {});
    await q("DELETE FROM donors WHERE org_id=$1", [id]).catch(e => ok(`clean ${id}`, false, e.message));
    await q("INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ($1,'Larkfield Community Kitchen',$2,1,'active','growth') ON CONFLICT (id) DO NOTHING", [id, id.replace(/_/g, "-")]);
    await q("INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Rosa Test','admin') ON CONFLICT (id) DO UPDATE SET password_hash=EXCLUDED.password_hash", [`u_${id}`, id, `${id}@test.local`, bcrypt.hashSync("loadtest1234", 10)]);
    return token(id);
  };
  // a person as the everyday import saves them: the title off the name, and the name as the file wrote it beside it
  const add = async (o, id, written, email, dollars) => {
    const name = bare(written);
    await q(`INSERT INTO donors (id,org_id,name,email,created_import_id,file_name_as_written,total_giving,gift_count) VALUES ($1,$2,$3,$4,'imp_x',$5,$6,$7)`,
      [`${o}_${id}`, o, name, email, JSON.stringify({ saved: name, name: written }), dollars, 1]);
    await q("INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,$4,'2026-03-02','cash','system:test','test')", [`g_${o}_${id}`, o, `${o}_${id}`, dollars]);
  };
  const here = async (o, like) => (await q("SELECT id, total_giving::float8 AS t FROM donors WHERE org_id=$1 AND id LIKE $2 AND deleted_at IS NULL ORDER BY id", [o, `${o}_${like}%`]));
  const pairOf = async (tok, a, b) => (await call(tok, "GET", "/data-health/duplicates?limit=500")).body.pairs.find(p => p.key === DH.pairKey(a, b));

  // ── the two presses ──────────────────────────────────────────────────────
  for (const [o, press] of [["org_clean1m", "Merge all high-confidence pairs"], ["org_clean1n", "Accept all"]]) {
    const tok = await org(o);
    for (const [i, [, a, b]] of KINDS.entries()) { await add(o, `k${i}k_a`, a, `kind${i}@example.org`, 50); await add(o, `k${i}k_b`, b, `kind${i}@example.org`, 75 + i); }
    await add(o, "rex_a", "Mr. Rex Vane", "rex@example.org", 50); await add(o, "rex_b", "Mrs. Rex Vane", "rex@example.org", 75); await add(o, "rex_c", "Rex Vane", "rex@example.org", 20);
    for (const [i, [what, , , want]] of KINDS.entries()) {
      const p = await pairOf(tok, `${o}_k${i}k_a`, `${o}_k${i}k_b`);
      ok(`${press} · ${what}: ${want ? `a ${want} pair${want === "medium" ? ", and it says why" : ""}` : "not a pair"}`, (p ? p.confidence : null) === want && (want !== "medium" || words(p.reasons).includes(ONE)), JSON.stringify(p && [p.confidence, p.reasons]));
    }
    const rex = [await pairOf(tok, `${o}_rex_a`, `${o}_rex_b`), await pairOf(tok, `${o}_rex_a`, `${o}_rex_c`), await pairOf(tok, `${o}_rex_b`, `${o}_rex_c`)];
    ok(`${press} · Mr., Mrs. and a plain one of the same name: two pairs, medium, that say so`, !rex[0] && rex[1]?.confidence === "medium" && rex[2]?.confidence === "medium" && words(rex[1].reasons).includes(SAKE), JSON.stringify(rex.map(p => p && [p.confidence, p.reasons])));

    const sure = KINDS.filter(k => k[3] === "high").length;
    if (press === "Accept all") {
      const said = (await call(tok, "GET", "/data-health/suggestions?kind=duplicate&limit=500")).body.acceptAll.duplicate, r = await call(tok, "POST", "/data-health/suggestions/accept", { all: true, kind: "duplicate" });
      ok(`${press} · it takes the ${sure} it said, and no more`, r.status === 201 && said === sure && r.body.accepted.length === sure, `${r.status} said ${said}, took ${(r.body.accepted || []).length}`);
    } else {
      const pre = (await call(tok, "GET", "/data-health/bulk-preview")).body;
      // an older screen may still hold keys from before: every pair here is sent, sure or not
      const keys = [...KINDS.map((_, i) => DH.pairKey(`${o}_k${i}k_a`, `${o}_k${i}k_b`)), DH.pairKey(`${o}_rex_a`, `${o}_rex_b`), DH.pairKey(`${o}_rex_a`, `${o}_rex_c`)];
      const r = await call(tok, "POST", "/data-health/bulk-merge", { keys });
      ok(`${press} · it lists ${sure}, and merges those however many it is sent`, pre.pairs.length === sure && r.body.merged.length === sure && r.body.skipped.length === keys.length - sure, `${pre.pairs.length} listed, ${(r.body.merged || []).length} merged`);
    }
    for (const [i, [what, , , want]] of KINDS.entries()) {
      const now = await here(o, `k${i}k`), t = now.map(x => x.t).sort((x, y) => x - y);
      ok(`${press} · after it, ${what}: ${want === "high" ? "one person with both gifts" : "two people, each with their own gift"}`, JSON.stringify(t) === JSON.stringify(want === "high" ? [125 + i] : [50, 75 + i]), JSON.stringify(now));
    }
    ok(`${press} · after it, the three of one name are three, with their own giving`, JSON.stringify((await here(o, "rex")).map(x => x.t)) === "[50,75,20]");
  }

  // ── harder: a dismissal, a merge by hand, two plain ones, one gift on both ─
  const o = "org_clean1o", tok = await org(o);
  await add(o, "vi_a", "Mr. Vic Moss", "vic@example.org", 50); await add(o, "vi_b", "Mrs. Vic Moss", "vic@example.org", 75); await add(o, "vi_c", "Vic Moss", "vic@example.org", 20); await add(o, "vi_d", "Vic Moss", "vic@example.org", 30);
  await call(tok, "POST", "/data-health/pairs/dismiss", { a: `${o}_vi_a`, b: `${o}_vi_b` });
  const vic = await pairOf(tok, `${o}_vi_a`, `${o}_vi_c`), both = await pairOf(tok, `${o}_vi_c`, `${o}_vi_d`);
  ok("\"Not a duplicate\" on Mr. and Mrs.: the plain one beside them still isn't sure", vic?.confidence === "medium" && words(vic.reasons).includes(SAKE), JSON.stringify(vic));
  ok("two plain ones beside Mr. and Mrs. are offered, not sure: one may be his and one hers", both?.confidence === "medium" && words(both.reasons).includes(SAKE), JSON.stringify(both));

  await add(o, "le_a", "Mr. Lee Orr", "lee@example.org", 50); await add(o, "le_c", "Lee Orr", "lee@example.org", 90);
  const m = await call(tok, "POST", "/data-health/merge", { keptId: `${o}_le_c`, mergedId: `${o}_le_a` });
  await add(o, "le_b", "Ms. Lee Orr", "lee@example.org", 75);
  ok("after a merge, the title of the record merged in still counts: Ms. isn't paired with the one Mr. went into", m.status === 201 && !(await pairOf(tok, `${o}_le_b`, `${o}_le_c`)), `${m.status}`);
  await call(tok, "POST", `/data-health/merges/${m.body.mergeId}/undo`, {});
  const back = await pairOf(tok, `${o}_le_a`, `${o}_le_c`);
  ok("and once that merge is undone, all three are there to look at", back?.confidence === "medium" && !!(await pairOf(tok, `${o}_le_b`, `${o}_le_c`)), JSON.stringify(back));

  await add(o, "gi_a", "Mr. Gus Hale", "gus@example.org", 60); await add(o, "gi_b", "Mrs. Gus Hale", "gus@example.org", 60);
  const gift = await pairOf(tok, `${o}_gi_a`, `${o}_gi_b`), pre = (await call(tok, "GET", "/data-health/bulk-preview")).body.pairs;
  ok("Mr. and Mrs. who hold the same gift are still a pair to look at, and never one press", gift?.confidence === "medium" && /both hold the same/.test(words(gift.reasons)) && !pre.some(p => p.key === gift.key), JSON.stringify(gift));
  ok("nobody here is one press", pre.length === 0, JSON.stringify(pre.map(p => p.key)));

  // the assistant's lists: the same reading, by email and by Data health's sure pairs
  const SAME = require("../../server/atlas/sameName"), db = { query: (s, a) => { let n = 0; return q(s.replace(/\?/g, () => `$${++n}`), a); }, orgId: o };
  await add(o, "iv_a", "Ivy Cole", "ivy@example.org", 5); await add(o, "iv_b", "Ivy Cole", "ivy@example.org", 6);
  const ids = ["vi_a", "vi_b", "vi_c", "vi_d", "iv_a", "iv_b"].map(x => `${o}_${x}`), twice = await SAME.identical(ids, db);
  ok("the assistant counts Mr., Mrs. and two plain ones apart, and one name twice as one person", JSON.stringify(twice) === JSON.stringify([[ids[4], ids[5]]]), JSON.stringify(twice));
  const chained = await SAME.groupsAmong(ids.slice(0, 4), async () => ({ status: 200, body: { pairs: [{ a: ids[0], b: ids[2] }, { a: ids[2], b: ids[1] }] } }), db);
  ok("and a plain one listed with both never makes the three one person", [...chained.values()].every(g => !(g.includes(ids[0]) && g.includes(ids[1]))), JSON.stringify([...chained]));

  // ── a real import, both rows at one email ────────────────────────────────
  const R = await import("../../shared/sheetRead.js"), text = "Name,Email,Date,Amount\nMr. Jo Lark,lark@example.org,2026-03-02,50\nMrs. Jo Lark,lark@example.org,2026-03-02,75";
  const imp = await call(tok, "POST", "/sheet-import/commit", { fileName: "gifts.csv", sheets: [{ name: "Sheet1", grid: R.gridFromText(text) }], answers: {} });
  const larks = await q("SELECT id FROM donors WHERE org_id=$1 AND name='Jo Lark' AND deleted_at IS NULL", [o]);
  ok("a file with Mr. and Mrs. of one name makes two people, and Data health doesn't pair them", larks.length === 2 && !(await pairOf(tok, larks[0].id, larks[1].id)), `${imp.status} ${larks.length}`);

  // ── what a file and a person do to a name, through a real import and both reads ─
  const L = "org_clean1l", tl = await org(L);
  const bring = async (rows, head = "Name,Email,Date,Amount") => call(tl, "POST", "/sheet-import/commit", { fileName: `g${rows.length}.csv`, sheets: [{ name: "Sheet1", grid: R.gridFromText([head, ...rows].join("\n")) }], answers: {} });
  const at = email => q("SELECT id, name, total_giving::float8 AS t, file_name_as_written->>'name' AS w FROM donors WHERE org_id=$1 AND email=$2 || '@example.org' AND deleted_at IS NULL ORDER BY total_giving, id", [L, email]);
  const rename = async (id, name, email) => (await call(tl, "PUT", `/donors/${id}`, { name, email })).status;
  const press = async () => { const keys = (await call(tl, "GET", "/data-health/bulk-preview")).body.pairs.map(p => p.key); return keys.length ? (await call(tl, "POST", "/data-health/bulk-merge", { keys })).body.merged.length : 0; };
  const FILES = [["Kerr, Lou Jr.", "Kerr, Lou Sr."], ["Marsh, Ada, Jr.", "Marsh, Ada, Sr."], ["Finch, Cy II", "Finch, Cy III"]], FIXED = [["Mr. Sam Reed", "Mrs. Sam Reed", "Samantha Reed"], ["Mr. Kim Vale", "Mrs. Kim Vale", "Kim K. Vale"]];
  const row = (n, e, d) => `"${n}",${e}@example.org,2026-03-0${d},${d}0`;
  await bring([...FILES.flatMap(([a, b], i) => [row(a, `file${i}`, 2), row(b, `file${i}`, 3)]), ...FIXED.flatMap(([a, b], i) => [row(a, `fixed${i}`, 2), row(b, `fixed${i}`, 3)])]);
  const paired = async e => { const l = await at(e); return l.length !== 2 ? `${l.length} people` : (await pairOf(tl, l[0].id, l[1].id))?.confidence || null; };
  for (const [i, [a, b]] of FILES.entries()) ok(`"${a}" and "${b}" in a file: two people, not a pair`, await paired(`file${i}`) === null, String(await paired(`file${i}`)));
  for (const [i, [, w, to]] of FIXED.entries()) {
    const her = (await at(`fixed${i}`)).find(d => d.w === w), st = her && await rename(her.id, to, `fixed${i}@example.org`);
    ok(`"${w}" corrected to "${to}": still not a pair with him`, st === 200 && await paired(`fixed${i}`) === null, `${st} ${await paired(`fixed${i}`)}`);
  }
  // two plain ones she said are two people, and a third of the name that holds the gift
  await add(L, "no_a", "Vic Moss", "vic@example.org", 0); await add(L, "no_b", "Vic Moss", "vic@example.org", 0);
  await call(tl, "POST", "/data-health/pairs/dismiss", { a: `${L}_no_a`, b: `${L}_no_b` });
  await add(L, "no_c", "Vic Moss", "vic@example.org", 50);
  const third = await pairOf(tl, `${L}_no_a`, `${L}_no_c`);
  ok("\"Not a duplicate\" on two plain ones: the third of the name is offered with each, never sure", third?.confidence === "medium" && words(third.reasons).includes(SAKE), JSON.stringify(third));
  const pressed = [await press(), await press()];
  const left = [...await Promise.all([...FILES.map((_, i) => at(`file${i}`)), ...FIXED.map((_, i) => at(`fixed${i}`))]), await at("vic")].map(l => l.length);
  ok("pressed twice, nobody in any of these is joined, and each keeps their own gift", pressed.join() === "0,0" && left.join() === "2,2,2,2,2,3", `${pressed} · ${left}`);
  // the quick read finds the "no" too, when the two she answered about share nothing but the third
  const three = [["a", "v@example.org", null], ["b", null, "859-234-7788"], ["c", "v@example.org", "859-234-7788"]].map(([id, email, phone]) => ({ id, org_id: "o", name: "Vic Moss", email, phone }));
  for (const sure of [true, false]) ok(`a "no" on two who share only a name is heard by the ${sure ? "quick" : "full"} read`, !DH.findDuplicatePairs(three, { orgId: "o", sure, dismissed: new Set(["a|b"]) }).some(p => p.confidence === "high"));
  // the list Jonathan runs reads a merge the same way
  const [k1, k2] = await at("file0"), hand = await call(tl, "POST", "/data-health/merge", { keptId: k1.id, mergedId: k2.id });
  const list = require("child_process").execFileSync(process.execPath, [require("path").join(__dirname, "../../scripts/ops/fix294-joined-readonly.js")], { env: process.env, encoding: "utf8" });
  ok("the read-only list of joined people names that merge by its id, and nobody by name", hand.status === 201 && list.includes(hand.body.mergeId) && !/Kerr|Reed|Moss/.test(list), list.slice(0, 200));

  // ── part 2: each is shown as the file wrote them ─────────────────────────
  // It would go red: leave the columns out of routes/search.js, or show the written name when the record's own has the title.
  const S = "org_clean1s", ts = await org(S);
  const file = (rows, head = "Name,Email,Date,Amount") => call(ts, "POST", "/sheet-import/commit", { fileName: `s${head.length}.csv`, sheets: [{ name: "Sheet1", grid: R.gridFromText([head, ...rows].join("\n")) }], answers: {} });
  await file([row("Mr. Sam Reed", "reed", 2), row("Mrs. Sam Reed", "reed", 3), row("Mrs. Ned Ash", "ash", 4), row("Kerr, Lou Jr.", "kerr", 2), row("Fox, Dr. Ola", "ola", 2), row("Bo Moss", "moss", 2)]);
  await file(['Mrs.,Kit,Dow,kit@example.org,2026-03-02,40', 'Board chair,Una,Bell,una@example.org,2026-03-02,40'], "Title,First Name,Last Name,Email,Date,Amount");
  await q("INSERT INTO donors (id,org_id,name,email) VALUES ($1,$2,'Ned Ash','ash@example.org'), ($3,$2,'Mrs. Vi Lund','vi@example.org')", [`${S}_ned`, S, `${S}_vi`]);
  await q(`UPDATE donors SET file_name_as_written='{"saved":"Mrs. Vi Lund","name":"Mrs. Vi Lund"}' WHERE id=$1`, [`${S}_vi`]);
  const people = await q("SELECT id, name, salutation, email, file_name_as_written->>'name' AS w FROM donors WHERE org_id=$1", [S]);
  const who = (name, w) => (people.find(d => d.name === name && (w === undefined || d.w === w)) || {}).id;
  const found = async typed => (await call(ts, "GET", `/search?q=${encodeURIComponent(typed)}&kinds=people&close=1`)).body.results || [];
  const both2 = (await found("Sam Reed")).map(r => `${r.title} | ${r.inFile}`).sort().join("; ");
  ok("search: two of one name, each with how the file wrote them, and the name as it was", both2 === "Sam Reed | In your file: Mr. Sam Reed; Sam Reed | In your file: Mrs. Sam Reed", both2);
  const near = await found("Sam Reeed");
  ok("and when the name was typed a letter wrong", near.length === 2 && near.every(r => /^In your file: Mrs?\. Sam Reed$/.test(r.inFile || "")), JSON.stringify(near.map(r => [r.title, r.inFile])));
  const profile = async id => { const d = (await call(ts, "GET", `/donors/${id}`)).body; return d.in_file === undefined ? "nothing sent" : d.in_file; };
  const SHOWN = [["Sam Reed", "Mrs. Sam Reed", "In your file: Mrs. Sam Reed"], ["Kit Dow", undefined, "In your file: Mrs. Kit Dow"], ["Ola Fox", undefined, "In your file: Fox, Dr. Ola"],
    ["Lou Kerr", undefined, null], ["Bo Moss", undefined, null], ["Una Bell", undefined, null], ["Mrs. Vi Lund", undefined, null], ["Ned Ash", null, null]];
  for (const [name, w, want] of SHOWN) { const got = await profile(who(name, w)); ok(`the profile of ${w || name}: ${want || "nothing more"}`, got === want, JSON.stringify(got)); }
  const ash = await pairOf(ts, who("Ned Ash", "Mrs. Ned Ash"), `${S}_ned`), names = p => [p?.left?.shown, p?.right?.shown].sort().join(" and ");
  ok("the pair's row names them apart", names(ash) === "Mrs. Ned Ash and Ned Ash" && ash.left.name === "Ned Ash", names(ash));
  const cmp = (await call(ts, "GET", `/data-health/pair?a=${ash.a}&b=${ash.b}`)).body.records, two = Object.values(cmp);
  ok("Compare too, and the name each would keep is as it was", two.map(d => d.shown).sort().join() === "Mrs. Ned Ash,Ned Ash" && two.every(d => d.name === "Ned Ash"), JSON.stringify(two.map(d => [d.shown, d.name])));
  const sug = (await call(ts, "GET", "/data-health/suggestions?limit=500")).body.rows, dup = sug.find(r => r.kind === "duplicate");
  ok("the suggestion names both", dup && dup.name === "Ned Ash" && [dup.shown, (dup.found.match(/same person as (.+?): /) || [])[1]].sort().join() === "Mrs. Ned Ash,Ned Ash", JSON.stringify(dup && [dup.name, dup.shown, dup.found]));
  ok("and the two Sam Reeds with no address are told apart in the same list", sug.filter(r => r.kind === "gifts_no_address" && r.name === "Sam Reed").map(r => r.shown).sort().join() === "Mr. Sam Reed,Mrs. Sam Reed", JSON.stringify(sug.map(r => [r.kind, r.shown])));
  await q("INSERT INTO households (id,org_id,name) VALUES ($1,$2,'The Reeds') ON CONFLICT (id) DO NOTHING", [`${S}_h`, S]);
  await q("UPDATE donors SET household_id=$1 WHERE org_id=$2 AND name='Sam Reed'", [`${S}_h`, S]); await q("UPDATE gifts SET amount=20, date='2026-03-02' WHERE org_id=$1 AND donor_id IN (SELECT id FROM donors WHERE org_id=$1 AND name='Sam Reed')", [S]);
  const oneEmail = (await call(ts, "GET", "/data-health/shared-emails")).body.rows.find(r => r.email === "reed@example.org"), alike = (await call(ts, "GET", "/data-health/identical-gifts")).body.rows[0] || {};
  ok("one email on two people, and two with the same gifts, name them apart too", oneEmail.people.map(d => d.shown).sort().join() === "Mr. Sam Reed,Mrs. Sam Reed" && [alike.a_shown, alike.b_shown].sort().join() === "Mr. Sam Reed,Mrs. Sam Reed", JSON.stringify([oneEmail, alike]));
  // a corrected name is the record's name; the file's is said beside it. One that is nobody's any more is not said
  const mrs = who("Sam Reed", "Mrs. Sam Reed"), kit = who("Kit Dow");
  await call(ts, "PUT", `/donors/${mrs}`, { name: "Samantha Reed", email: "reed@example.org" }); await call(ts, "PUT", `/donors/${kit}`, { name: "Rae Stone", email: "kit@example.org" });
  const W2 = require("../../server/dataHealth/inYourFile"), now = Object.fromEntries((await q("SELECT id, name, file_name_as_written FROM donors WHERE id = ANY($1)", [[mrs, kit]])).map(d => [d.id, d]));
  ok("a corrected name keeps the line, and Data health leads with the name it has now", await profile(mrs) === "In your file: Mrs. Sam Reed" && W2.shownName(now[mrs]) === "Samantha Reed (in your file: Mrs. Sam Reed)", W2.shownName(now[mrs]));
  ok("a record given to somebody else's name says nothing of the old one", await profile(kit) === null && W2.shownName(now[kit]) === "Rae Stone", W2.shownName(now[kit]));
  const same = await q("SELECT id, name, salutation FROM donors WHERE org_id=$1 AND id <> ALL($2)", [S, [mrs, kit]]);
  ok("reading all of this changed no name and no salutation", same.every(d => { const b = people.find(x => x.id === d.id); return b && b.name === d.name && b.salutation === d.salutation; }));
  // limited staff: only where they may see the person
  await q("INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Lee Limited','staff') ON CONFLICT (id) DO NOTHING", [`u_${S}_l`, S, `${S}_l@test.local`, bcrypt.hashSync("loadtest1234", 10)]);
  await q("UPDATE users SET sees='assigned' WHERE id=$1", [`u_${S}_l`]);
  const mr = who("Sam Reed", "Mr. Sam Reed"); await q("UPDATE donors SET assigned_to=$1 WHERE id=$2", [`u_${S}_l`, mr]);
  const tk = await token(`${S}_l`), hers = (await call(tk, "GET", "/search?q=Reed&kinds=people")).body.results || [], hid = await call(tk, "GET", `/donors/${mrs}`);
  ok("limited staff see it for their own person, and nothing of the other", hers.length === 1 && hers[0].inFile === "In your file: Mr. Sam Reed" && hid.status === 404 && !JSON.stringify(hid.body).includes("Mrs."), `${JSON.stringify(hers.map(r => r.inFile))} ${hid.status}`);

  // ── the reading itself ───────────────────────────────────────────────────
  const { namesSayTwo } = await import("../../shared/importShape/twoPeople.js"), says = (a, b) => namesSayTwo(typeof a === "string" ? { name: a } : a, typeof b === "string" ? { name: b } : b);
  for (const [a, b, want] of [
    ["Pat Orr Jr., MD", "Pat Orr Sr., MD", "two"], ["Pat Orr Junior", "Pat Orr Senior", "two"], ["Pat Orr Junior", "Pat Orr Jr.", null], ["Pat Orr IV", "Pat Orr V", "two"],
    [{ name: "Pat Orr", suffix: "Jr." }, { name: "Pat Orr", suffix: "Sr." }, "two"], [{ name: "Sam Reed", salutation: "Mr." }, { name: "Sam Reed", salutation: "Mrs." }, "two"],
    ["Sam Reed (Mrs.)", "Mr. Sam Reed", "two"], ["Reed, Mrs. Sam", "Sam Reed", "ask"], ["Miss Sam Reed", "Sam Reed", null], ["Mrs. Sam Reed", "Dr. Sam Reed", "ask"],
    ["Sr. Mary Agnes", "Mary Agnes", null], ["Mary Senior", "Mary Senior", null], ["Mary V. Reed", "Mary Reed", null], ["Mr. and Mrs. Sam Reed", "Mr. Sam Reed", null], ["Sam Reed", "Sam Reed", null],
  ]) ok(`"${a.name ? `${a.salutation || ""} ${a.name} ${a.suffix || ""}`.trim() : a}" and "${b.name ? `${b.salutation || ""} ${b.name} ${b.suffix || ""}`.trim() : b}": ${want || "nothing says two"}`, says(a, b) === want && says(b, a) === want, String(says(a, b)));

  // the quick read the assistant uses and the full one call the same pairs sure, a Mrs. known only by household included
  const rows = [["a", "Mr. Rex Vane", "rex@example.org", "h1"], ["b", "Mrs. Rex Vane", null, "h1"], ["c", "Rex Vane", "rex@example.org", null], ["d", "Ivy Cole", "ivy@example.org", null], ["e", "Ivy Cole", "ivy@example.org", null]]
    .map(([id, name, email, household_id]) => ({ id, org_id: "o", name, email, household_id }));
  const highs = sure => DH.findDuplicatePairs(rows, { orgId: "o", says, sure }).filter(p => p.confidence === "high").map(p => p.key).join();
  ok("the quick read and the full read agree on which pairs are sure", highs(true) === "d|e" && highs(false) === "d|e", `${highs(true)} / ${highs(false)}`);
  // two people linked as spouses are the family they were
  const wed = DH.findPairs(rows, { orgId: "o", says, linked: new Set(["a|b"]) });
  ok("Mr. and Mrs. linked as spouses are a family, not a pair", wed.families.some(f => f.key === "a|b") && !wed.pairs.some(p => p.key === "a|b"));
};
