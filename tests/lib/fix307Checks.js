// tests/lib/fix307Checks.js · FIX-307, run by clean1-duplicates. ONE PRESS ONLY JOINS ONE PERSON'S RECORDS.
//
// Pairs of nearly alike names at one email and at one phone, through both presses (POST /data-health/bulk-merge and POST
// /data-health/suggestions/accept { all: true }), then the people and their totals in the database. Then "Not a duplicate" through a
// merge and its Undo, in Data health, the thank-you list, the Trash question and the assistant's lists.
//
// HOW IT WOULD GO RED. Take "chris" out of EITHER (shared/nearNames.js): Chris and Christine are sure again. Drop the middle names
// from mayBeTwo.js: Sam A. and Sam B. are. Drop `between` (dataHealth.js findPairs): Edward, Ted and Theodore are. Read the answers
// without the merges (server/dataHealth/answered.js, sameThanks.js ANSWERED): the "goes with her" checks do. All planted.
"use strict";
const bcrypt = require("bcryptjs");
const { q, ok } = require("../helpers");
const DH = require("../../server/dataHealth/dataHealth");
const MID = "the middle names are different", COUPLE = "one record names two people", two = (a, b) => `${a} and ${b} may be two people`;
// [one, the other, what the pair says when it isn't sure (null: it is sure, as before)]
const KINDS = [
  ["Daniel Reed", "Danielle Reed", two("Daniel", "Danielle")], ["Paul Ash", "Paula Ash", two("Paul", "Paula")], ["Eric Orr", "Erica Orr", two("Eric", "Erica")],
  ["Robert Fox", "Roberta Fox", two("Robert", "Roberta")], ["Patrick Dow", "Patricia Dow", two("Patrick", "Patricia")], ["Sam Pike", "Samantha Pike", two("Sam", "Samantha")],
  ["Chris Roe", "Christine Roe", two("Chris", "Christine")], ["Dan Birch", "Dana Birch", two("Dan", "Dana")], ["Theresa Okafor", "Teresa Okafor", two("Theresa", "Teresa")],
  ["Hale, Paul", "Hale, Paula", two("Paul", "Paula")],
  ["Sam A. Hill", "Sam B. Hill", MID], ["Mary Ann Bell", "Mary Beth Bell", MID], ["Lund, Sam A.", "Lund, Sam B.", MID], [{ name: "Sam Vale", middle_name: "Ann" }, { name: "Sam Vale", middle_name: "Beth" }, MID],
  ["Pastor Paul Gray", "Pastor Paula Gray", MID], ["J. Paul Stone", "J. Paula Stone", MID], ["Fr. Dan Webb", "Fr. Dana Webb", MID],
  ["Paul and Mary Holt", "Paul Holt", COUPLE], ["Bob & Mary Lane", "Robert Lane", COUPLE], ["Paul and Mary Ford", "Paul & Mary Ford", null], ["Pastor Dan Snow", "Pastor Daniel Snow", null],
  ["Ivy Cole", "Ivy Cole", null], ["Bob Kerr", "Robert Kerr", null], ["Dan Marsh", "Daniel Marsh", null], ["Steven Finch", "Stephen Finch", null],
  ["Sam Knox", "Sam A. Knox", null], ["Sam A. Lark", "Sam Alan Lark", null], ["Ona Hollanby", "Ona Holanby", null],
];
const nameOf = x => x.name || x, words = p => ((p && p.reasons) || []).join("; ");

module.exports = async function fix307({ call, token }) {
  const org = async id => {
    for (const t of ["thank_you_drafts", "data_health_dismissals", "data_health_runs", "donor_merges", "interactions", "gifts", "imports"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [id]).catch(() => {});
    await q("DELETE FROM donors WHERE org_id=$1", [id]).catch(e => ok(`clean ${id}`, false, e.message));
    await q("INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ($1,'Larkfield Community Kitchen',$2,1,'active','growth') ON CONFLICT (id) DO NOTHING", [id, id.replace(/_/g, "-")]);
    await q("INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Rosa Test','admin') ON CONFLICT (id) DO UPDATE SET password_hash=EXCLUDED.password_hash", [`u_${id}`, id, `${id}@test.local`, bcrypt.hashSync("loadtest1234", 10)]);
    return token(id);
  };
  const add = async (o, id, who, at, dollars) => {
    await q("INSERT INTO donors (id,org_id,name,middle_name,email,phone,total_giving,gift_count) VALUES ($1,$2,$3,$4,$5,$6,$7,1)", [`${o}_${id}`, o, nameOf(who), who.middle_name || null, at.email || null, at.phone || null, dollars]);
    await q("INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,$4,'2026-03-02','cash','system:test','test')", [`g_${o}_${id}`, o, `${o}_${id}`, dollars]);
  };
  const totals = async (o, like) => (await q("SELECT total_giving::float8 AS t FROM donors WHERE org_id=$1 AND id LIKE $2 AND deleted_at IS NULL ORDER BY total_giving", [o, `${o}_${like}%`])).map(x => x.t).join();
  const listed = async tok => (await call(tok, "GET", "/data-health/duplicates?limit=500")).body.pairs;
  const pairOf = async (tok, a, b) => (await listed(tok)).find(p => p.key === DH.pairKey(a, b));

  // ── both presses, by email in one organization and by phone in the other ──
  for (const [o, press, at] of [["org_clean1p", "Merge all high-confidence pairs", i => ({ email: `pair${i}@example.org` })], ["org_clean1q", "Accept all", i => ({ phone: `859-234-${7000 + i}` })]]) {
    const tok = await org(o), key = i => DH.pairKey(`${o}_k${i}k_a`, `${o}_k${i}k_b`);
    for (const [i, [a, b]] of KINDS.entries()) { await add(o, `k${i}k_a`, a, at(i), 50); await add(o, `k${i}k_b`, b, at(i), 75 + i); }
    const threes = [["ted", ["Edward Moss", "Ted Moss", "Theodore Moss"]], ["sam", ["Sam A. Wren", "Sam Wren", "Sam B. Wren"]]];
    for (const [t, l] of threes) for (const [i, w] of l.entries()) await add(o, `${t}_${i}`, w, at(90 + threes.findIndex(x => x[0] === t)), 20 + i);
    const before = await listed(tok);
    for (const [i, [a, b, why]] of KINDS.entries()) {
      const p = before.find(x => x.key === key(i));
      ok(`${press} · ${nameOf(a)} and ${nameOf(b)}: ${why ? "a pair to look at, and it says why" : "as sure as before"}`, !!p && p.confidence === (why ? "medium" : "high") && (why ? words(p).endsWith(why) : !/may be two|middle names are|names two people/.test(words(p))), JSON.stringify(p && [p.confidence, p.reasons]));
    }
    ok(`${press} · Ted beside Edward and Theodore, and a plain Sam beside Sam A. and Sam B., are pairs to look at`, [["ted_0", "ted_1"], ["ted_1", "ted_2"], ["sam_0", "sam_1"], ["sam_1", "sam_2"]].every(([a, b]) => before.find(p => p.key === DH.pairKey(`${o}_${a}`, `${o}_${b}`))?.confidence === "medium"));
    const sure = KINDS.filter(k => !k[2]).length;
    if (press === "Accept all") {
      const r = await call(tok, "POST", "/data-health/suggestions/accept", { all: true, kind: "duplicate" });
      ok(`${press} · takes the ${sure} sure ones`, r.status === 201 && r.body.accepted.length === sure, `${r.status} ${(r.body.accepted || []).length}`);
    } else {
      const r = await call(tok, "POST", "/data-health/bulk-merge", { keys: before.map(p => p.key) });   // an older screen may send them all
      ok(`${press} · merges the ${sure} sure ones however many it is sent`, r.body.merged.length === sure, `${(r.body.merged || []).length}`);
    }
    for (const [i, [a, b, why]] of KINDS.entries()) { const t = await totals(o, `k${i}k`); ok(`${press} · after it, ${nameOf(a)} and ${nameOf(b)}: ${why ? "two people, each with their own gift" : "one person with both gifts"}`, t === (why ? `50,${75 + i}` : `${125 + i}`), t); }
    ok(`${press} · after it, the threes are three each`, await totals(o, "ted") === "20,21,22" && await totals(o, "sam") === "20,21,22");
  }

  // ── what people do in between ────────────────────────────────────────────
  const o = "org_clean1r", tok = await org(o), id = x => `${o}_${x}`;
  const merge = async (kept, gone) => (await call(tok, "POST", "/data-health/merge", { keptId: id(kept), mergedId: id(gone), choices: { name: "kept", middle_name: "kept" } })).body.mergeId;
  const undo = async m => (await call(tok, "POST", `/data-health/merges/${m}/undo`, {})).status;
  const sam = { email: "sam@example.org" }, ted = { email: "ted@example.org" }, vic = { email: "vic@example.org" };
  await add(o, "sa_p", "Sam Reed", sam, 10); await add(o, "sa_a", "Sam A. Reed", sam, 11); await merge("sa_p", "sa_a"); await add(o, "sa_b", "Sam B. Reed", sam, 12);
  ok("Sam A. merged into a plain Sam: Sam B. is a pair to look at", words(await pairOf(tok, id("sa_p"), id("sa_b"))).includes(MID));
  await add(o, "te_t", "Ted Reed", ted, 10); await add(o, "te_e", "Edward Reed", ted, 11); await merge("te_t", "te_e"); await add(o, "te_o", "Theodore Reed", ted, 12);
  const teds = await pairOf(tok, id("te_t"), id("te_o"));
  ok("Edward merged into Ted: Theodore is a pair to look at", teds?.confidence === "medium", JSON.stringify(teds && [teds.confidence, teds.reasons]));

  // "Not a duplicate" goes with her
  await add(o, "vi_a", "Vic Moss", vic, 20); await add(o, "vi_b", "Vic Moss", vic, 20);
  await call(tok, "POST", "/data-health/pairs/dismiss", { a: id("vi_a"), b: id("vi_b") });
  await add(o, "vi_c", "Vic Moss", vic, 30); await add(o, "vi_d", "Vic Moss", vic, 40);
  const m1 = await merge("vi_c", "vi_b"), m2 = await merge("vi_d", "vi_c");
  const offered = async (a, b) => !!(await pairOf(tok, id(a), id(b)));
  ok("\"Not a duplicate\", then one merged into a third and that into a fourth: the first and the fourth aren't offered", !!m1 && !!m2 && !(await offered("vi_a", "vi_d")));
  const ST = require("../../shared/numbers/sameThanks"), pg = (s, a) => { let n = 0; return q(s.replace(/\?/g, () => `$${++n}`), a); };
  const like = async x => ((await ST.lookalikes(pg, o, [id(x)])).get(id(x)) || { ids: [] }).ids.join();
  ok("and neither one's thank-you asks whether they are the same person", await like("vi_a") === "" && await like("vi_d") === "", `${await like("vi_a")} / ${await like("vi_d")}`);
  ok("nobody is joined by a press after it", !(await call(tok, "GET", "/data-health/bulk-preview")).body.pairs.some(p => p.key.includes(id("vi_"))));
  await undo(m2); await undo(m1);
  ok("both merges undone: the first two still aren't offered, and the others are", !(await offered("vi_a", "vi_b")) && await offered("vi_a", "vi_c") && await offered("vi_b", "vi_c"));
  const m3 = await merge("vi_c", "vi_b"), back = await call(tok, "POST", "/data-health/pairs/undismiss", { a: id("vi_a"), b: id("vi_c") });
  ok("taking back a \"no\" that came with a merge finds the answer it came from", !!m3 && back.status === 200 && await offered("vi_a", "vi_c"), `${back.status}`);
  ok("and there is nothing to take back twice", (await call(tok, "POST", "/data-health/pairs/undismiss", { a: id("vi_a"), b: id("vi_c") })).status === 404);

  // "Leave them in Trash", then the live one is merged into another that Stripe's door made
  const T = require("../../server/donors/trashTwin");
  await q("INSERT INTO donors (id,org_id,name,email,deleted_at) VALUES ($1,$2,'Gus Hale','gus@example.org',NOW() - INTERVAL '2 days')", [id("gu_t"), o]);
  for (const x of ["gu_a", "gu_b"]) await q("INSERT INTO donors (id,org_id,name,email,created_by) VALUES ($1,$2,'Gus Hale','gus@example.org','system:stripe-webhook')", [id(x), o]);
  await call(tok, "POST", "/data-health/pairs/dismiss", { a: id("gu_t"), b: id("gu_a") });
  const asks = async () => (await T.trashTwins(pg, o)).map(x => x.donorId).join();
  const asked = await asks(), m4 = await merge("gu_b", "gu_a");
  ok("\"Leave them in Trash\" goes with a merge too", asked === id("gu_b") && !!m4 && await asks() === "", `${asked} / ${await asks()}`);

  // the assistant's lists: one name at one email, told apart by the middle name's own column
  await add(o, "mi_a", { name: "Ada Finch", middle_name: "Rose" }, { email: "ada@example.org" }, 5); await add(o, "mi_b", { name: "Ada Finch", middle_name: "June" }, { email: "ada@example.org" }, 6);
  await add(o, "iv_a", "Ivy Cole", { email: "ivy@example.org" }, 5); await add(o, "iv_b", "Ivy Cole", { email: "ivy@example.org" }, 6);
  const twice = await require("../../server/atlas/sameName").identical(["mi_a", "mi_b", "iv_a", "iv_b"].map(id), { query: pg, orgId: o });
  ok("the assistant counts two middle names as two people, and one name twice as one", JSON.stringify(twice) === JSON.stringify([[id("iv_a"), id("iv_b")]]), JSON.stringify(twice));

  // the list Jonathan runs
  await add(o, "pa_a", "Paul Ash", { email: "ash@example.org" }, 5); await add(o, "pa_b", "Paula Ash", { email: "ash@example.org" }, 6);
  await add(o, "ro_a", "Bob Kerr", { email: "kerr@example.org" }, 5); await add(o, "ro_b", "Robert Kerr", { email: "kerr@example.org" }, 6);
  const wrong = await merge("pa_a", "pa_b"), right = await merge("ro_a", "ro_b");
  const list = require("child_process").execFileSync(process.execPath, [require("path").join(__dirname, "../../scripts/ops/fix307-joined-readonly.js")], { env: process.env, encoding: "utf8" });
  ok("the read-only list names a merge of Paul and Paula by its id, not one of Bob and Robert, and nobody by name", list.includes(wrong) && !list.includes(right) && !/Paul|Kerr|Reed/.test(list), list.slice(0, 200));

  // the reading itself, and the quick read beside the full one
  const { nearDuplicate, surelyOneFirst } = await import("../../shared/nearNames.js");
  const judge = (a, b, more = {}) => DH.judgePair({ id: "a", name: a, email: "reed@example.org", ...more }, { id: "b", name: b, email: "reed@example.org", ...more }, { near: nearDuplicate, oneFirst: surelyOneFirst });
  for (const [a, b] of [["Alexander Sanders-Johnson", "Alexander J. Sanders"], ["Pat Orr, MD", "Pat Orr, MBA"], ["Mary Smith", "Mary Smyth"]]) ok(`"${a}" and "${b}" are as sure as before`, judge(a, b)?.confidence === "high", JSON.stringify(judge(a, b)));
  ok("two organizations a letter apart are never told they may be two people", judge("Harbor Bakery Inc", "Harbour Bakery Inc", { kind: "organization" })?.confidence === "high");
  // fifty copies of one name, each with its file's own row, and one the file calls Sam B.: compared by what they say, not one by one
  const many = Array.from({ length: 50 }, (_, i) => ({ id: `m${i}`, org_id: "o", name: "Sam Reed", email: i > 47 ? null : "sam@example.org", phone: i > 46 ? "859-234-7788" : null, file_name_as_written: { saved: "Sam Reed", name: i === 0 ? "Sam A. Reed" : i === 49 ? "Sam B. Reed" : "Sam Reed" } }));
  let compared = 0;
  const sureOfMany = DH.findDuplicatePairs(many, { orgId: "o", near: nearDuplicate, oneFirst: (x, y) => { compared++; return surelyOneFirst(x, y); } }).filter(p => p.confidence === "high" && /\bm47\b/.test(p.key));
  ok("a plain Sam between a Sam A. and a Sam B. only their files name is sure of neither, and fifty copies aren't compared one by one", sureOfMany.length === 0 && compared < 20000, `${sureOfMany.length} sure, compared ${compared} times`);
  const rows = [["a", "Sam A. Reed", "sam@example.org", null], ["b", "Sam Reed", "sam@example.org", "859-234-7788"], ["c", "Sam B. Reed", null, "859-234-7788"], ["d", "Ivy Cole", "ivy@example.org", null], ["e", "Ivy Cole", "ivy@example.org", null], ["f", "Ivy B. Cole", "other@example.org", null], ["g", "Ivy C. Cole", null, null]]
    .map(([k, name, email, phone]) => ({ id: k, org_id: "o", name, email, phone }));
  const highs = sure => DH.findDuplicatePairs(rows, { orgId: "o", near: nearDuplicate, oneFirst: surelyOneFirst, sure }).filter(p => p.confidence === "high").map(p => p.key).join();
  ok("the quick read and the full read agree on which pairs are sure", highs(true) === "d|e" && highs(false) === "d|e", `${highs(true)} / ${highs(false)}`);
};
