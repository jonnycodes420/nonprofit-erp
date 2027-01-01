// tests/lib/fix291Checks.js · FIX-291. A DATA HEALTH FIX STAYS IN RECENT CHANGES, AND UNDO KEEPS A DATE CHANGED SINCE (fix59-data-health §11).
//
// Every fix is made over the API and undone from the row GET /recent-changes gives, never from the number the panel kept.
//
// What would make it fail: main, where the list has no such row and the pledge Undo writes the old date whatever the date is now;
// `= f.after_due` taken out of server/pledges/healthDates.js (planted); the erased left in the list (planted); the Undo that doesn't
// ask before a reminder, or counts somebody the reminder pass passes over (planted): the count is held to the pass's own emails.
"use strict";
const http = require("http");
const { ok, q, api, SINK_PORT, mailTypesOn, civilToday } = require("../helpers");
const { testNow, RealDate } = require("../clock");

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

  // ── only the pledge's own date was set since ──────────────────────────────
  const w = `${ORG}_p_own`;
  await q("INSERT INTO pledges (id,org_id,donor_id,amount,due_date,event_id,installment_count) VALUES ($1,$2,$3,600,'2027-06-01',$4,2)", [w, ORG, giver, ORG + "_ev"]);
  for (const [seq, due] of [[1, "2027-01-18"], [2, "2027-06-01"]]) await q("INSERT INTO pledge_installments (id,org_id,pledge_id,seq,due_date,amount) VALUES ($1,$2,$3,$4,$5,300)", [`${w}_${seq}`, ORG, w, seq, due]);
  const mw = await move([w]), was = await dates(w), back = await api("POST", "/data-health/pledge-dates/undo", tok, { batchId: mw.body.batchId });
  ok("§11 a pledge whose own date the move leaves alone goes back like any other", was === "2027-06-01 | 2027-12-31 2027-06-01" && back.body.undone === 1 && (await dates(w)) === "2027-06-01 | 2027-01-18 2027-06-01", [was, back.body, await dates(w)]);
  const mw2 = await move([w]);
  await api("PUT", `/pledges/${w}`, tok, { dueDate: "2027-09-01" });
  const uw = await api("POST", "/data-health/pledge-dates/undo", tok, { batchId: mw2.body.batchId });
  ok("§11 and with that date set since, all of it is left alone", uw.body.sentence === "Nothing was undone. These dates were changed since." && (await dates(w)) === "2027-09-01 | 2027-12-31 2027-06-01", [uw.body, await dates(w)]);

  await reminders({ ORG, tok, person, mine, press, dates });
}

// ── an Undo that brings on a reminder email asks first ───────────────────────
// The rows are written as the move writes them, so the dates are past and ahead whatever day this runs. The number she is told is held
// to the emails the reminder pass then sends, read at a stand-in mail service.
async function reminders({ ORG, tok, person, mine, press, dates }) {
  const day = k => new Date(Date.parse(civilToday() + "T12:00:00Z") + k * 864e5).toISOString().slice(0, 10), PAST = day(-20), AHEAD = day(200);
  const [{ created_by: me }] = await q("SELECT created_by FROM pledge_date_fixes WHERE org_id=$1 LIMIT 1", [ORG]);
  let n = 0;
  const pledge = async (who, set = {}, before = PAST, after = AHEAD) => {
    const c = { id: `${ORG}_r${++n}`, org_id: ORG, donor_id: who, amount: 300, due_date: after, installment_count: 1, created_at: new RealDate(testNow() - 40 * 864e5), ...set }, k = Object.keys(c);
    await q(`INSERT INTO pledges (${k}) VALUES (${k.map((_, i) => "$" + (i + 1))})`, Object.values(c));
    await q("INSERT INTO pledge_installments (id,org_id,pledge_id,seq,due_date,amount) VALUES ($1,$2,$3,1,$4,300)", [c.id + "_1", ORG, c.id, after]);
    return { id: c.id, before, after };
  };
  const moved = async list => {
    const batch = `${ORG}_b${++n}`;
    for (const p of list) for (const inst of [null, p.id + "_1"]) await q(`INSERT INTO pledge_date_fixes (id,org_id,batch_id,pledge_id,installment_id,before_due,after_due,created_by,created_by_name)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'FIX-291 test')`, [`${batch}_${p.id}_${inst ? 1 : 0}`, ORG, batch, p.id, inst, p.before, p.after, me]);
    return { undo: { method: "POST", path: "/data-health/pledge-dates/undo", body: { batchId: batch } }, batch };
  };
  const mail = async (name, x = {}) => person(name, { email: `${name.toLowerCase().replace(/ /g, ".")}.${ORG}@fleet.invalid`, ...x });
  const told = (step, first, next) => ({ reminder_step: step, first_overdue_at: new RealDate(testNow() + first * 864e5), next_reminder_at: next == null ? null : new RealDate(testNow() + next * 864e5) });
  const yes = r => ({ undo: { ...r.undo, body: { ...r.undo.body, confirm: true } } });
  const stand = list => Promise.all(list.map(p => dates(p.id))), all = (list, k) => list.map(p => `${p[k]} | ${p[k]}`);

  await q("UPDATE orgs SET emails_enabled=true, onboarded_at=NOW(), onboarded_via='test', pledge_reminder_enabled=true WHERE id=$1", [ORG]);
  await mailTypesOn(ORG, "everyone", ["pledge_reminder"]);
  await new Promise(r => setTimeout(r, 5200));   // the organization's email setting is kept five seconds
  const never = await mail("Nell Never"), once = await mail("Otis Once"), quiet = await mail("Una Quiet", { do_not_email: true }), hush = await mail("Hal Hush", { auto_email_never: true });
  const DUE = [await pledge(never), await pledge(once, told(1, -19, -10)), await pledge(await mail("Lee Later"), told(1, -2, 1))];
  const PASSED = [await pledge(await mail("Fay File"), { import_id: "imp_test" }), await pledge(await mail("Stan Stopped"), told(4, -19, null)),
    await pledge(quiet), await pledge(hush), await pledge(await person("Noah Noemail")), await pledge(never, {}, day(30)), await pledge(once, { status: "written_off" })];
  const list = [...DUE, ...PASSED], changed = await pledge(await mail("Cy Changed"));
  const r = await moved([...list, changed]);
  await q("UPDATE pledges SET due_date=$2 WHERE id=$1", [changed.id, day(90)]);

  const asked = await press(r);
  ok("§11 an Undo that would send reminders asks first, with how many donors", asked.status === 409 && asked.body.code === "confirm_reminders" && asked.body.sentence === "3 donors will get a pledge reminder in the next few days, because these dates have passed. Undo anyway?", [asked.status, asked.body]);
  ok("§11 and changes nothing before the yes: every date, and the row with its Undo", j(await stand(list)) === j(all(list, "after")) && (await mine()).some(x => x.id === "dhfix:" + r.batch), await stand(list));
  const got = [], sink = http.createServer((rq, rs) => { let b = ""; rq.on("data", x => b += x); rq.on("end", () => { try { for (const m of [].concat(JSON.parse(b))) got.push(...[].concat(m.to)); } catch { /* not a mail */ } rs.setHeader("content-type", "application/json"); rs.end(`{"id":"m${got.length}"}`); }); });
  await new Promise((done, no) => { sink.once("error", no); sink.listen(SINK_PORT, done); });
  try {
    const pass = async () => { await api("POST", "/pledges/process-reminders", tok, {}); return got.splice(0).map(e => e.split(".").slice(0, 2).join(" ")).sort(); };
    const before = await pass(), sure = await press(yes(r)), after = await pass();
    ok("§11 after the yes the dates are back, all but the one changed since", sure.status === 200 && sure.body.undone === list.length && sure.body.left === 1 && j(await stand(list)) === j(all(list, "before")), [sure.body, await stand(list)]);
    await q("UPDATE pledges SET next_reminder_at=NOW() WHERE id=$1", [DUE[2].id]);   // the day of the third one's next step
    const later = await pass();
    ok("§11 the number she was told is who the reminder pass then emails, now and on the day of the next step", !before.length && j(after) === j(["nell never", "otis once"]) && j(later) === j(["lee later"]), [before, after, later]);

    const two = await moved([await pledge(await mail("Tess Two")), await pledge((await q("SELECT id FROM donors WHERE org_id=$1 AND name='Tess Two'", [ORG]))[0].id)]);
    const t2 = await press(two);
    ok("§11 one donor with two pledges is told as two reminders", t2.body.sentence === "1 donor will get 2 pledge reminders in the next few days, because these dates have passed. Undo anyway?", t2.body);
    // FIX-246: recorded five days ago, the first reminder can't go for nine more, so it isn't "the next few days"
    const young = await press(await moved([await pledge(await mail("Yan Young"), { created_at: new RealDate(testNow() - 5 * 864e5) })]));
    ok("§11 a pledge recorded in the last 14 days is still asked about, and told as the next two weeks", young.status === 409 && young.body.sentence === "1 donor will get a pledge reminder in the next two weeks, because these dates have passed. Undo anyway?", young.body);
    const late = [await pledge(await mail("Olive Overdue"), {}, day(-400), day(-30))];
    const lateUndo = await press(await moved(late));
    ok("§11 a pledge that is overdue either way isn't asked about: the Undo changes nothing for that donor", lateUndo.status === 200 && lateUndo.body.undone === 1, lateUndo.body);
    await q("UPDATE org_mail_types SET is_on=false WHERE org_id=$1 AND type_key='pledge_reminder'", [ORG]);
    const typeOff = await press(await moved([await pledge(await mail("Ty Off"))]));
    await mailTypesOn(ORG, "everyone", ["pledge_reminder"]);
    await q("UPDATE orgs SET pledge_reminder_enabled=false WHERE id=$1", [ORG]);
    const off = await press(await moved([await pledge(await mail("Ozzie Off"))]));
    ok("§11 with reminders off there is no question", typeOff.status === 200 && off.status === 200 && off.body.undone === 1, [typeOff.body, off.body]);
  } finally { await new Promise(done => { sink.closeAllConnections && sink.closeAllConnections(); sink.close(done); }); }
}

module.exports = { run };
