// tests/lib/fix291Checks.js · FIX-291. A DATA HEALTH FIX STAYS IN RECENT CHANGES, AND UNDO KEEPS A DATE CHANGED SINCE (fix59-data-health §11).
//
// Every fix is made over the API and undone from the row GET /recent-changes gives, never from the number the panel kept.
//
// What would make it fail: main, where the list has no such row and the pledge Undo writes the old date whatever the date is now;
// `= f.after_due` taken out of server/dataHealth/pledgeDateUndo.js (planted); the erased left in the list (planted).
"use strict";
const { ok, q, api } = require("../helpers");

const j = v => JSON.stringify(v);
const settled = async f => { let v; for (let i = 0; i < 60 && !(v = await f()); i++) await new Promise(r => setTimeout(r, 100)); return v; };

// tok made the fixes; tokB is somebody else on the same staff; tokX is another organization.
async function run({ ORG, tok, tokB, tokX }) {
  console.log("\n§11 FIX-291: Data health's fixes in Recent changes");
  let n = 0;
  const person = async (name, extra = {}) => {
    const c = { id: `${ORG}_${++n}`, org_id: ORG, name, created_by: "system:test/fix291", created_by_name: "FIX-291 test", ...extra }, k = Object.keys(c);
    await q(`INSERT INTO donors (${k}) VALUES (${k.map((_, i) => "$" + (i + 1))})`, Object.values(c));
    return c.id;
  };
  const list = async t => ((await api("GET", "/recent-changes", t)).body || {}).rows || [];
  const mine = async (t = tok) => (await list(t)).filter(r => r.kind === "data_health_fix");
  const press = (r, t = tok) => api(r.undo.method, r.undo.path, t, r.undo.body);
  const nameOf = async id => ((await q("SELECT name FROM donors WHERE id=$1", [id]))[0] || {}).name;
  const names = ids => Promise.all(ids.map(nameOf));

  // ── the three name fixes, one and several ────────────────────────────────
  const post = (path, body) => api("POST", `/data-health/${path}`, tok, body);
  const KINDS = [
    { what: "a couple", was: ["Ann, Bob Marsh", "James, Karen Fenwick"], fix: ids => post("couples/apply", { donorIds: ids }), one: "Made Ann, Bob Marsh into two people.", many: "Made 2 names into two people each." },
    { what: "a note in a name", was: ["Cal (moved 2024) Reed", "Dot (Tess's aunt) Hale"], fix: ids => post("names/apply", { donorIds: ids }), one: "Cleaned the name Cal Reed.", many: "Cleaned 2 names." },
    { what: "a name in capitals", was: ["CAL WINTERS", "DOT SOMMERS"], one: "Changed the name to Cal Winters.", many: "Changed 2 names.",
      fix: async ids => { const rows = (await api("GET", "/data-health/suggestions?kind=name_case", tok)).body.rows.filter(r => ids.includes(r.donorId)); return post("suggestions/accept", { items: rows.map(r => ({ kind: r.kind, key: r.key })) }); } },
  ];
  for (const K of KINDS) {
    const ids = [await person(K.was[0]), await person(K.was[1])];
    const f = await K.fix([ids[0]]);
    const rows = await mine(), r = rows[0];
    ok(`§11 ${K.what}: "${K.one}" is in Recent changes for 30 days, with Undo`, f.status === 201 && rows.length === 1 && r.sentence === K.one && !!r.undo && Math.round((new Date(r.until) - new Date(r.at)) / 864e5) === 30, [f.status, f.body, rows]);
    if (!r) continue;
    const u = await press(r), again = await press(r);
    ok("§11 its Undo puts the name back, says one name right, and the row goes", u.status === 200 && u.body.sentence === "Undone. 1 name is back as it was." && (await nameOf(ids[0])) === K.was[0] && !(await mine()).length, [u.body, await nameOf(ids[0])]);
    ok("§11 pressed twice, there is nothing to undo", again.status === 404 && again.body.error === "Nothing to undo.", again.body);
    await K.fix(ids);
    const two = await mine(), u2 = two[0] ? await press(two[0]) : {};
    ok(`§11 several: "${K.many}", one row for the one press`, two.length === 1 && two[0].sentence === K.many && u2.body.sentence === "Undone. 2 names are back as they were." && j(await names(ids)) === j(K.was), [two, u2.body]);
  }

  // ── somebody made by the split isn't "Added" too; somebody typed in still is ──
  const hand = await api("POST", "/donors", tok, { name: "Wren Typed" });
  const pair = await person("Paul, Susan Larkin");
  await post("couples/apply", { donorIds: [pair] });
  const [{ created_donor_id: susan }] = await q("SELECT created_donor_id FROM name_fixes WHERE org_id=$1 AND donor_id=$2", [ORG, pair]);
  await settled(async () => (await q("SELECT 1 FROM fin_audit_log WHERE org_id=$1 AND entity_id=$2 AND action='created'", [ORG, susan])).length);
  const added = await settled(async () => { const a = (await list(tok)).filter(r => r.kind === "person_added"); return a.some(r => r.id === "add:" + hand.body.id) && a; }) || [];
  ok("§11 the second of a couple has no \"Added\" row of their own; somebody typed in has", susan && j(added.map(r => r.sentence)) === j(["Added Wren Typed."]), added);
  const hers = await mine();
  ok("§11 the row and its Undo are hers: not in another person's list, not in another organization's", hers.length === 1 && !(await mine(tokB)).length && !(await mine(tokX)).length
    && (await press(hers[0], tokX)).status === 404 && (await nameOf(pair)) === "Paul Larkin", hers);
  await q("UPDATE name_fixes SET created_at = NOW() - INTERVAL '31 days' WHERE org_id=$1 AND undone_at IS NULL", [ORG]);
  ok("§11 a fix 31 days old is not listed", !(await mine()).length, await mine());

  // ── somebody erased since is named nowhere ───────────────────────────────
  const gone = [await person("Mark, Helen Orchard"), await person("Peter, Laura Birch")];
  await post("couples/apply", { donorIds: gone });
  const [{ created_donor_id: helen }] = await q("SELECT created_donor_id FROM name_fixes WHERE org_id=$1 AND donor_id=$2", [ORG, gone[0]]);
  await q("UPDATE donors SET erased_at=NOW(), deleted_at=NOW(), name='Erased' WHERE id=$1", [helen]);
  const left = await mine();
  ok("§11 a couple with somebody erased since isn't named, or counted", left.length === 1 && left[0].sentence === "Made Peter, Laura Birch into two people.", left);
  if (left[0]) await press(left[0]);

  // ── pledge dates ─────────────────────────────────────────────────────────
  const giver = await person("Dot Pledgely");
  await q("INSERT INTO events (id,org_id,name,event_type,date) VALUES ($1,$2,'Harbor Gala','gala','2027-01-18')", [ORG + "_ev", ORG]);
  const pledge = async key => {
    const id = `${ORG}_p_${key}`;
    await q("INSERT INTO pledges (id,org_id,donor_id,amount,due_date,event_id,installment_count) VALUES ($1,$2,$3,600,'2028-01-18',$4,2)", [id, ORG, giver, ORG + "_ev"]);
    for (const [seq, due] of [[1, "2027-01-18"], [2, "2028-01-18"]]) await q("INSERT INTO pledge_installments (id,org_id,pledge_id,seq,due_date,amount) VALUES ($1,$2,$3,$4,$5,300)", [`${id}_${seq}`, ORG, id, seq, due]);
    return id;
  };
  const dates = async id => (await q("SELECT p.due_date || ' | ' || string_agg(i.due_date, ' ' ORDER BY i.seq) AS d FROM pledges p JOIN pledge_installments i ON i.pledge_id=p.id WHERE p.id=$1 GROUP BY p.id", [id]))[0].d;
  const move = ids => post("pledge-dates/apply", { pledgeIds: ids });
  const OLD = "2028-01-18 | 2027-01-18 2028-01-18", DEC = "2028-12-31 | 2027-12-31 2028-12-31";
  const a = await pledge("a"), b = await pledge("b"), c = await pledge("c"), d = await pledge("d");
  await move([a]);
  const one = await mine();
  ok("§11 one pledge: \"Moved a pledge's due date to Dec 31.\"", one.length === 1 && one[0].sentence === "Moved a pledge's due date to Dec 31." && (await dates(a)) === DEC, one);
  if (one[0]) { const u = await Promise.all([press(one[0]), press(one[0])]);
    ok("§11 two presses at the same moment: every date is back, once, and the other finds nothing to undo", j(u.map(x => x.status).sort()) === "[200,404]" && u.find(x => x.status === 200).body.sentence === "Undone. 1 pledge is back as it was." && (await dates(a)) === OLD, u.map(x => x.body)); }

  const f4 = await move([a, b, c, d]);
  const four = await mine();
  ok("§11 several: \"Moved 4 pledges' due dates to Dec 31.\"", four.length === 1 && four[0].sentence === "Moved 4 pledges' due dates to Dec 31.", four);
  await api("PUT", `/pledges/${b}`, tok, { dueDate: "2027-02-27" });                                   // the pledge's own date
  await q("UPDATE pledge_installments SET due_date='2027-03-15' WHERE id=$1", [c + "_1"]);              // one installment
  await api("PUT", `/pledges/${d}/installments`, tok, { frequency: "monthly", installmentCount: 3, firstDue: "2027-04-01" });   // a new schedule
  const kept = await Promise.all([b, c, d].map(dates));
  const undoPledges = t => api("POST", "/data-health/pledge-dates/undo", t, { batchId: f4.body.batchId });
  const other = await undoPledges(tokX);
  const u4 = await undoPledges(tok);
  ok("§11 Undo puts back the pledge nobody touched", other.status === 404 && u4.status === 200 && (await dates(a)) === OLD, [other.body, u4.body, await dates(a)]);
  ok("§11 a pledge changed since is left whole: its own date, one installment, or a new schedule", j(await Promise.all([b, c, d].map(dates))) === j(kept) && /^2027-02-27 \| 2027-12-31/.test(kept[0]), [kept, await Promise.all([b, c, d].map(dates))]);
  ok("§11 and it says so", u4.body.sentence === "Undone. 1 pledge is back as it was. 3 were changed since, so they stay as they are." && u4.body.undone === 1 && u4.body.left === 3, u4.body);
  await q("UPDATE pledges SET due_date='2028-12-31' WHERE id=$1", [b]);
  ok("§11 one left alone isn't offered again, even when somebody sets Dec 31 themselves", !(await mine()).length && (await undoPledges(tok)).status === 404 && (await dates(b)) === DEC, [await mine(), await dates(b)]);

  // the same pledge moved twice: the first press's Undo would write over what somebody set in between
  await q("UPDATE pledges SET due_date='2028-01-18' WHERE id=$1", [b]); await q("UPDATE pledge_installments SET due_date=CASE seq WHEN 1 THEN '2027-01-18' ELSE '2028-01-18' END WHERE pledge_id=$1", [b]);
  const m1 = await move([a, b]);
  await q("UPDATE pledges SET due_date='2029-01-18' WHERE id=$1", [b]); await q("UPDATE pledge_installments SET due_date='2027-01-18' WHERE id=$1", [b + "_1"]);
  const m2 = await move([b]);
  await q("UPDATE pledges SET due_date='2028-12-31' WHERE id=$1", [b]);
  const u5 = await api("POST", "/data-health/pledge-dates/undo", tok, { batchId: m1.body.batchId });
  ok("§11 a pledge moved again since is the newer press's to undo", m2.body.applied === 1 && u5.body.sentence === "Undone. 1 pledge is back as it was. 1 was changed since, so it stays as it is." && (await dates(b)) === DEC, [m2.body, u5.body, await dates(b)]);
  const u6 = await api("POST", "/data-health/pledge-dates/undo", tok, { batchId: m2.body.batchId });
  ok("§11 none could go back: \"Nothing was undone. These dates were changed since.\"", u6.status === 200 && u6.body.undone === 0 && u6.body.sentence === "Nothing was undone. These dates were changed since." && (await dates(b)) === DEC, [u6.body, await dates(b)]);
}

module.exports = { run };
