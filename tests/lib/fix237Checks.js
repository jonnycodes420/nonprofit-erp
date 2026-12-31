// tests/lib/fix237Checks.js · FIX-237 items 1 and 2. A SPREADSHEET THAT WAS SAVED IS NEVER CALLED "NOT IMPORTED", AND STEWARD
// FINISHES IT. Run by tests/fix163-import-stop.test.js (§14 to §19). FIX237=1 runs only this part.
//
// One file of gifts and one list of people, each brought in by a server nobody stops and by one that dies at a commit
// (killAtCommit.js). A worker with its clock on then finds what was left, as it does on a real morning.
//
// Proven able to fail (2026-12-29): on main 28 of the first 46 are red, in every section. With the
// file looked for just once after a lost COMMIT, and her answers saved by the last steps (as first built): 7 of §18 and the last of §16. With
// the reminders started and let go, as first built: "stopped as a reminder started". Planted: a step taken without being claimed, §16;
// Undo not looked at before the last steps, §17, three ways.
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");

async function fix237Checks({ ok, same, q, one, org, boot, kill, freePort, until, settle, api, login, back, undoAndWait, assertSurfacesAgree, said: heard }) {
  const SAID = "Steward restarted just after your file was saved. Everything in it is in, so don't import it again.";
  const ROLLED = "The server restarted while this file was being written, so it was rolled back. Import the file again.";
  const FIN_THERE = !!(await one("SELECT to_regclass('import_finish') AS t")).t;   // main has no such table: its reds are the sentences, not a missing table
  const waiting = async id => (FIN_THERE ? (await one("SELECT COUNT(*)::int AS n FROM import_finish WHERE import_id=$1", [id])).n : -1);

  // An organization with two people already here, one with a gift, and a journey that starts on a date it keeps about people.
  let n = 0;
  async function set() {
    const o = await org(), k = ++n;
    await q(`INSERT INTO donors (id,org_id,name,email,stage,status,created_by,created_by_name) VALUES ($1,$2,'Ana Birch',$3,'steward','active','system:test','t'),($4,$2,'Ben Cole',$5,'prospect','active','system:test','t')`,
      [`d_f237a${k}`, o.id, o.mail("ana"), `d_f237b${k}`, o.mail("ben")]);
    const g = await api("POST", `/donors/d_f237a${k}/gifts`, o.tok, { amount: 40, date: "2023-05-01", type: "cash" });
    const field = (await api("POST", "/custom-fields", o.tok, { entity: "donor", label: "Site tour", type: "date" })).body;
    const j = await api("POST", "/journeys", o.tok, { name: "Before the tour", trigger: "field_date", triggerFilters: { fieldId: field.id, daysBefore: 7 }, steps: [{ type: "follow_up", label: "Call", offsetDays: 0 }], priority: 50, enabled: true });
    if (g.status >= 300 || j.status >= 300 || !field.id) throw new Error("setup: " + [g.status, j.status, g.text, j.text].join(" ").slice(0, 300));
    return o;
  }
  const people = o => [["Ana Birch", "ana"], ["Ben Cole", "ben"], ...Array.from({ length: 6 }, (_, i) => [`Filo Lee${i}`, `f${i}`])].map(([name, k]) => [name, o.mail(k)]);
  const FILES = {
    // the last column's heading says nothing, so its amount is her answer, and the answer is kept for the next file
    gifts: o => ({ fileName: "gifts.csv", sheets: [{ name: "Sheet1", grid: [["Name", "Email", "Date", "Soft Credit", "Site tour", "Figure"],
      ...people(o).map(([name, mail], i) => [name, mail, i % 2 ? back(5 + i) : "2024-03-05", i === 2 || i === 3 ? "Ana Birch" : "", i === 4 ? back(-3) : "", (50.25 + i).toFixed(2)])] }] }),
    people: o => ({ fileName: "people.csv", sheets: [{ name: "Sheet1", grid: [["Name", "Email", "Phone", "City", "Site tour"], ...people(o).map(([name, mail], i) => [name, mail, `555-010-${1000 + i}`, "Troy", i === 4 ? back(-3) : ""])] }] }),
  };
  // Two columns could be the amount, and she says which: `pick` is 3 or 4.
  const two = async (o, name, month, pick) => {
    const f = { fileName: name, sheets: [{ name: "Sheet1", grid: [["Name", "Email", "Date", "Figure", "Sum B"], ...people(o).map(([who, mail], i) => [who, mail, `2024-0${month}-05`, String(50 + i), String(150 + i)])] }], answers: { savedMapping: "off" } };
    const t = (await api("POST", "/sheet-import/understand", o.tok, f)).body.tables[0].key;
    return { ...f, overrides: { [`${t}|3`]: pick === 3 ? "amount" : "ignore", [`${t}|4`]: pick === 4 ? "amount" : "ignore" } };
  };
  const kept = async o => (await q("SELECT mapping, times_used FROM import_shape_mappings WHERE org_id=$1 ORDER BY id", [o.id]));
  async function file(o, kind) {
    if (kind === "january") return two(o, "january.csv", 1, 3);
    const f = FILES[kind](o), u = (await api("POST", "/sheet-import/understand", o.tok, f)).body, t = u.tables && u.tables[0];
    const overrides = kind === "gifts" ? { [`${t.key}|5`]: "amount" } : {};   // she says what Figure is
    return { ...f, ...(Object.keys(overrides).length ? { overrides } : {}) };
  }
  const send = (base, o, f, importId) => fetch(`${base}/sheet-import/commit`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + o.tok }, body: JSON.stringify({ ...f, importId }) })
    .then(async r => ({ status: r.status, body: await r.json() }), () => ({ status: "no answer" }));

  // What the file leaves behind, and what its last steps do.
  const left = (o, id) => one(`SELECT (SELECT COUNT(*) FROM gifts WHERE org_id=$1)::int AS gifts, (SELECT ROUND(SUM(amount)*100) FROM gifts WHERE org_id=$1)::int AS cents,
      (SELECT COUNT(*) FROM donors WHERE org_id=$1 AND deleted_at IS NULL)::int AS people, (SELECT COUNT(*) FROM gift_soft_credits WHERE org_id=$1)::int AS soft,
      (SELECT string_agg(name || ' ' || COALESCE(total_giving,0)::float || ' ' || COALESCE(gift_count,0) || ' ' || COALESCE(phone,''), ', ' ORDER BY name) FROM donors WHERE org_id=$1 AND deleted_at IS NULL) AS totals,
      (SELECT COUNT(*) FROM donor_rhythm WHERE org_id=$1)::int AS rhythm, (SELECT COUNT(*) FROM donor_scores WHERE org_id=$1)::int AS scores,
      (SELECT COUNT(*) FROM donors WHERE org_id=$1 AND suggested_stage IS NOT NULL)::int AS suggested,
      (SELECT COUNT(*) FROM fin_audit_log WHERE org_id=$1 AND action='imported' AND entity_id=$2)::int AS audit, (SELECT COUNT(*) FROM person_signals WHERE org_id=$1 AND kind='import.landed')::int AS landed,
      (SELECT COALESCE(string_agg(times_used::text, ','), 'none') FROM import_shape_mappings WHERE org_id=$1) AS answers, (SELECT COUNT(*) FROM tasks WHERE org_id=$1)::int AS tasks,
      (SELECT COUNT(*) FROM interactions WHERE org_id=$1)::int AS lines, (SELECT COUNT(*) FROM imports WHERE org_id=$1)::int AS imports, (SELECT COUNT(*) FROM imports WHERE org_id=$1 AND reversed_at IS NOT NULL)::int AS undone,
      (SELECT COUNT(*) FROM cultivation_plans WHERE org_id=$1)::int AS journeys, (SELECT COUNT(*) FROM job_queue WHERE org_id=$1 AND status='dead')::int AS dead`, [o.id, id]);
  // The timeline itself, for a count that is off: which line is missing, and what the servers said about it. Never part of the comparison.
  const timeline = async o => (await q("SELECT i.type, d.name, i.note FROM interactions i LEFT JOIN donors d ON d.id=i.donor_id AND d.org_id=i.org_id WHERE i.org_id=$1 ORDER BY 1, 2, 3", [o.id])).map(r => `${r.type} · ${r.name} · ${String(r.note || "").slice(0, 90)}`);
  const linesOff = async (o, other) => ({ here: await timeline(o), there: await timeline(other), servers: heard(/timeline|interaction|journey/i) });
  const checked = async o => (await one("SELECT COUNT(*)::int AS n FROM data_health_runs WHERE org_id=$1 AND trigger='import'", [o.id])).n;
  const age = id => q("UPDATE sheet_import_jobs SET updated_at = NOW() - INTERVAL '4 minutes' WHERE id=$1", [id]);
  const alike = (what, got, want, but = []) => { const off = Object.keys(want).filter(k => !but.includes(k) && JSON.stringify(got[k]) !== JSON.stringify(want[k])).map(k => [k, got[k], want[k]]); ok(what, !off.length, off); };
  const job = async (o, id) => (await api("GET", `/sheet-import/jobs/${id}`, o.tok)).body;

  // Brought in by a server that dies where `arm` says. A server checks an organization's journeys 1.2 seconds after any save, so on a
  // slow machine this one was starting the reminder just as it was stopped: the step was open, its timeline line not written yet, and
  // nothing writes it later (10 lines, not 11; that fault is FIX-258's). Only "begun" is about a stop there, so for the others the test
  // keeps the organization's journey check (outreach/journeyTurn.js) until the server is gone.
  async function stop(kind, tag, arm, go = (base, o, f, id) => send(base, o, { ...f, background: true }, id)) {
    const o = await set(), id = `imp_f237${tag}abcdef`, f = await file(o, kind), at = path.join(os.tmpdir(), `f237-${process.pid}-${tag}`);
    fs.writeFileSync(at, JSON.stringify(arm));
    const w = await boot("web", await freePort(), { KILL_AT_COMMIT: at, NODE_OPTIONS: `-r ${path.join(__dirname, "killAtCommit.js")}` });
    const c = new (require("pg").Client)({ connectionString: process.env.DATABASE_URL, ssl: false }); await c.connect();
    let gone;
    try {
      if (tag !== "begun") await c.query("SELECT pg_advisory_lock(hashtext($1))", [`journey-sweep:${o.id}`]);
      await go(w.base, o, f, id);
      gone = await until(() => w.child.signalCode === "SIGKILL", 60000);
      await kill(w);
    } finally { await c.end(); }
    fs.rmSync(at, { force: true });
    if (!gone) throw new Error(`${tag}: the server was never stopped: ${w.log().slice(-600)}`);
    return { o, id, f, kind, just: await left(o, id) };
  }
  const SAVED = { after: "INSERT INTO imports " };
  // "Send it to us": Load, pressed by somebody at Steward.
  const press = (base, tok, jid) => fetch(`${base}/ops/onboarding/concierge/${jid}/load`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + tok }, body: "{}" }).then(async r => ({ status: r.status, body: await r.json() }), () => ({ status: "no answer" }));
  const sentIn = async (base, o, f, id, tell) => {
    await q("INSERT INTO onboard_concierge_jobs (id,org_id,file_name,file_size,sheets,mapping,mapped_at,created_by,created_by_name) VALUES ('ocj_f237',$1,'people.csv',10,$2,'{}',NOW(),'system:test','fixture')", [o.id, JSON.stringify(f.sheets)]);
    await q("UPDATE users SET is_super_admin=true WHERE org_id=$1", [o.id]);
    o.tok = await login(o.mail("admin"));
    const r = await press(base, o.tok, "ocj_f237"); if (tell) tell(r); else if (r.status !== "no answer") throw new Error("Load: " + JSON.stringify(r).slice(0, 300));
  };
  const [gifts, list, never, half, late, undone, load, cutgifts, cutlist] = await Promise.all([
    stop("gifts", "gifts", SAVED), stop("people", "list", SAVED), stop("gifts", "never", { before: "INSERT INTO imports " }), stop("gifts", "half", { after: "SET totals_due_at = NOW" }),
    stop("gifts", "late", { after: "fin_audit_log[\\s\\S]*Imported gifts\\.csv" }), stop("gifts", "undone", SAVED), stop("people", "load", SAVED, sentIn),
    ...["gifts", "people"].map(async kind => { const o = await set(), id = `imp_f237whole${kind}abc`, f = await file(o, kind), r = await send(process.env.BASE, o, f, id); if (r.status !== 201) throw new Error("whole: " + JSON.stringify(r).slice(0, 400)); return { o, id, f, kind, receipt: r.body.result || r.body }; }),
  ]);
  const older = await stop("january", "older", SAVED);
  const begun = await stop("gifts", "begun", { after: "INSERT INTO cultivation_plans " });
  const whole = { gifts: cutgifts, people: cutlist };

  // ── §14 · stopped just after the file was saved ───
  for (const [what, x] of [["a file of gifts", gifts], ["a list of people", list]]) {
    ok(`§14 ${what}: the server stopped with the file in and its last steps not done`, x.just.imports === 1 && x.just.people === 8 && x.just.audit === 0 && x.just.gifts === (x.kind === "gifts" ? 9 : 1), x.just);
    ok(`§14 ${what}: for three minutes it says it is still being written`, (await job(x.o, x.id)).status === "running");
    await age(x.id);
    const before = await one("SELECT status, updated_at::text AS at, result FROM sheet_import_jobs WHERE id=$1", [x.id]);
    const j = await job(x.o, x.id), text = JSON.stringify(j);
    ok(`§14 ${what}: then the window says it is in`, j.status === "done" && j.result && j.result.note === SAID && !/Nothing was written|rolled back|Not imported/.test(text), text.slice(0, 500));
    const want = whole[x.kind].receipt;
    same(`§14 ${what}: with the receipt an import nobody stopped shows`, [j.result?.giftsCreated, j.result?.giftCents, j.result?.donorsCreated, j.result?.sentence, j.result?.headline?.sentence], [want.giftsCreated, want.giftCents, want.donorsCreated, want.sentence, want.headline?.sentence]);
    await q("UPDATE sheet_import_jobs SET rows=20000 WHERE id=$1", [x.id]);
    const card = (await api("GET", "/import-jobs/big", x.o.tok)).body.jobs || [];
    await q("UPDATE sheet_import_jobs SET rows=8 WHERE id=$1", [x.id]);
    ok(`§14 ${what}: Home's card says finished`, card.length === 1 && card[0].status === "done" && !/Nothing was written|stopped/.test(JSON.stringify(card)), card);
    same(`§14 ${what}: looking changed nothing`, await one("SELECT status, updated_at::text AS at, result FROM sheet_import_jobs WHERE id=$1", [x.id]), before);
    const again = await send(process.env.BASE, x.o, x.f, x.id), other = await send(process.env.BASE, x.o, x.f, x.id + "2");
    ok(`§14 ${what}: the file sent again gets the same receipt, and nothing more is written`, [again, other].every(r => r.status === 201 && JSON.stringify(r.body).includes(SAID)) && JSON.stringify(await left(x.o, x.id)) === JSON.stringify(x.just), { again: JSON.stringify(again).slice(0, 300), other: JSON.stringify(other).slice(0, 300), now: await left(x.o, x.id) });
  }

  // Load has an id of its own, so its run is found by its organization.
  load.id = (await one("SELECT id FROM sheet_import_jobs WHERE org_id=$1", [load.o.id])).id;
  await age(load.id);
  const was = await left(load.o, load.id), pressed = await press(process.env.BASE, load.o.tok, "ocj_f237");
  ok("§14 a file sent to Steward: Load pressed again after the stop says it is loaded, and loads nothing twice", pressed.status === 200 && pressed.body.importId === load.id && was.imports === 1 && was.people === 8 && JSON.stringify(await left(load.o, load.id)) === JSON.stringify(was), [pressed, was]);

  // ── §15 · stopped before it was saved ───
  await age(never.id);
  {
    const j = await job(never.o, never.id), l = (await api("GET", "/imports", never.o.tok)).body.imports || [];
    same("§15 a file whose server stopped before it was saved left nothing", [never.just.imports, never.just.gifts, never.just.people], [0, 1, 2]);
    ok("§15 … and Steward says so, in the window and on the Imports list", j.status === "failed" && j.sentence === `Not imported. ${ROLLED} Nothing was written.` && JSON.stringify(l).includes("rolled back"), { j, l });
  }

  // ── §17 · undone before its last steps were done ───
  await age(undone.id);
  const u = await undoAndWait(process.env.BASE, undone.o.tok, undone.id), takenBack = await left(undone.o, undone.id);
  ok("§17 an import whose server stopped can be undone", u.status === 200 && takenBack.gifts === 1 && takenBack.people === 2 && takenBack.undone === 1, { u, takenBack });
  // ── §16 · the next file, before the last steps of the one before it ───
  const february = await send(process.env.BASE, older.o, await two(older.o, "february.csv", 2, 4), "imp_f237febabcdef"), hers = await kept(older.o);
  ok("§16 the next file with the same headings corrects which column is the amount", february.status === 201 && hers.length === 1 && hers[0].mapping["sum b"] === "amount", [february.status, hers]);
  for (const x of [half, late, older, begun]) await age(x.id);
  if (FIN_THERE) await q("UPDATE import_finish SET created_at = NOW() - INTERVAL '4 minutes'");

  // ── §18 · an error thrown after the file was saved ───
  const trip = await set(), tripId = "imp_f237tripabcdef";
  await q(`CREATE FUNCTION f237_trip() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN IF NEW.org_id='${trip.id}' AND NEW.status='done' THEN RAISE EXCEPTION 'f237 trip'; END IF; RETURN NEW; END $f$`);
  await q("CREATE TRIGGER f237_trip BEFORE UPDATE ON sheet_import_jobs FOR EACH ROW EXECUTE FUNCTION f237_trip()");
  const hurt = await send(process.env.BASE, trip, await file(trip, "gifts"), tripId);
  await q("DROP TRIGGER f237_trip ON sheet_import_jobs");
  ok("§18 an error after the file was saved never says it was rolled back", hurt.status === 201 && !/rolled back|Nothing was written|Not imported/.test(JSON.stringify(hurt)) && (await left(trip, tripId)).gifts === 9, JSON.stringify(hurt).slice(0, 500));
  await age(tripId);
  // …and one of its last steps that fails: she still gets "done", and the step is kept.
  const sore = await set(), soreId = "imp_f237soreabcdef";
  await q(`CREATE FUNCTION f237_sore() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN IF NEW.org_id='${sore.id}' AND NEW.trigger='import' THEN RAISE EXCEPTION 'f237 sore'; END IF; RETURN NEW; END $f$`);
  await q("CREATE TRIGGER f237_sore BEFORE INSERT ON data_health_runs FOR EACH ROW EXECUTE FUNCTION f237_sore()");
  const soreAnswer = await send(process.env.BASE, sore, await file(sore, "gifts"), soreId);
  ok("§18 a last step that fails doesn't keep “done” from her, and is kept to be done again", soreAnswer.status === 201 && !JSON.stringify(soreAnswer).includes(SAID) && await waiting(soreId) === 1, [JSON.stringify(soreAnswer).slice(0, 300), await waiting(soreId)]);
  if (FIN_THERE) await q("UPDATE import_finish SET created_at = NOW() - INTERVAL '4 minutes'");
  await q("UPDATE sheet_import_jobs SET updated_at = NOW() - INTERVAL '4 minutes' WHERE id=$1", [soreId]);

  // …and a COMMIT whose answer is lost while Postgres is still finishing it: it lands four seconds later.
  await q("CREATE FUNCTION f237_slow() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN PERFORM pg_sleep(4); RETURN NULL; END $f$");
  const lose = async (o, env, go) => {
    const at = path.join(os.tmpdir(), `f237-${process.pid}-${o.id}`);
    await q(`CREATE CONSTRAINT TRIGGER f237_slow_${o.id} AFTER INSERT ON imports DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.org_id='${o.id}') EXECUTE FUNCTION f237_slow()`);
    fs.writeFileSync(at, JSON.stringify({ cut: "INSERT INTO imports " }));
    const w = await boot("web", await freePort(), { KILL_AT_COMMIT: at, NODE_OPTIONS: `-r ${path.join(__dirname, "killAtCommit.js")}`, ...env });
    const r = await go(w.base); if (fs.existsSync(at)) throw new Error("the commit was never cut");
    return { r, w };
  };
  const NO = /rolled back|Nothing was (written|loaded)|Not imported/;
  const lost = { o: await set(), id: "imp_f237lostabcdef" }, lostLoad = { o: await set(), kind: "people" }, lf = await file(lost.o, "gifts"), pf = await file(lostLoad.o, "people");
  await q("UPDATE onboard_concierge_jobs SET id='ocj_f237_was' WHERE id='ocj_f237'");
  // …and a different file with the same new people waits in line meanwhile: they are the same people when its turn comes.
  const line = await set(), l1 = await file(line, "people"), l2 = { fileName: "more.csv", sheets: [{ name: "Sheet1", grid: [["Name", "Email", "City"], ...people(line).map(([name, mail]) => [name, mail, "Troy"])] }] };
  const inLine = (await lose(line, {}, async base => {
    const p = send(base, line, l1, "imp_f237line1abcd"); await until(() => !fs.existsSync(path.join(os.tmpdir(), `f237-${process.pid}-${line.id}`)), 60000, 50);
    const next = await send(process.env.BASE, line, l2, "imp_f237line2abcd"); return [await p, next];
  })).r, once2 = await one("SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1 AND deleted_at IS NULL", [line.id]);
  ok("§18 …and a file waiting in line for it adds nobody twice", inLine.every(r => r.status === 201) && once2.n === 8, [inLine.map(r => JSON.stringify(r).slice(0, 250)), once2]);
  const [a, b] = [await lose(lost.o, {}, base => send(base, lost.o, lf, lost.id)), await lose(lostLoad.o, { IMPORT_COMMIT_WAIT_MS: "500" }, async base => {
    let r; await sentIn(base, lostLoad.o, pf, null, x => { r = x; }); return r; })];
  const inNow = await left(lost.o, lost.id);
  ok("§18 a save whose answer was lost says what happened to it, once Postgres knows", a.r.status === 201 && !NO.test(JSON.stringify(a.r)) && !JSON.stringify(a.r).includes(SAID) && inNow.gifts === 9 && inNow.imports === 1 && inNow.audit === 1, [JSON.stringify(a.r).slice(0, 400), inNow]);
  lostLoad.id = (await one("SELECT id FROM sheet_import_jobs WHERE org_id=$1", [lostLoad.o.id])).id;
  ok("§18 Load, when nobody knows yet, says so, and never that nothing was loaded", b.r.status === 409 && !NO.test(JSON.stringify(b.r)) && (await job(lostLoad.o, lostLoad.id)).status === "running", b.r);
  const soon = await press(b.w.base, lostLoad.o.tok, "ocj_f237");
  ok("§18 …pressed again at once, the same answer", soon.status === 409 && !NO.test(JSON.stringify(soon)), soon);
  await until(async () => (await left(lostLoad.o, lostLoad.id)).imports === 1, 15000, 100);
  await age(lostLoad.id);
  const known = await press(b.w.base, lostLoad.o.tok, "ocj_f237"), once = await left(lostLoad.o, lostLoad.id);
  ok("§18 …and a few minutes later it is loaded, once", known.status === 200 && known.body.importId === lostLoad.id && once.imports === 1 && once.people === 8, [known, once]);
  await kill(a.w); await kill(b.w);

  // ── a worker with its clock on finds them all ───
  const plain = { o: await set(), id: "none" };   // the same organization with no file at all
  const w = await boot("worker", await freePort(), { DISABLE_BACKGROUND_TICKS: "0" });
  const all = [gifts, list, load, never, half, late, older, begun, undone, { o: trip, id: tripId }, lostLoad];
  if (FIN_THERE) await until(async () => !(await one("SELECT 1 FROM sheet_import_jobs WHERE id = ANY($1) AND status='running'", [all.map(x => x.id)])) && !(await one("SELECT 1 FROM import_finish WHERE import_id = ANY($1)", [all.map(x => x.id)])), 110000, 250);
  if (FIN_THERE) await until(async () => (await one("SELECT status FROM job_queue WHERE key=$1 AND status='dead'", [`importFinish:${soreId}`])), 30000, 250);
  for (const x of [...all, lost, whole.gifts, whole.people, { o: sore }, plain]) await settle(x.o);
  const want = { gifts: await left(whole.gifts.o, whole.gifts.id), people: await left(whole.people.o, whole.people.id) };
  ok("§14 the import nobody stopped is whole, so the others are measured against something", want.gifts.audit === 1 && want.gifts.rhythm > 0 && want.gifts.scores > 0 && want.gifts.journeys === 1 && want.gifts.answers === "1" && want.people.journeys === 1, want);
  for (const [what, x] of [["§14 a file of gifts", gifts], ["§14 a list of people", list], ["§14 a file sent to Steward", load], ["§16 stopped partway through its last steps", half], ["§16 stopped with all of them done and nothing cleared", late], ["§16 stopped as a reminder started, before its first step", begun], ["§18 the import that threw", { o: trip, id: tripId, kind: "gifts" }], ["§18 the one whose answer was lost", { ...lost, kind: "gifts" }], ["§18 the Load whose answer was lost", lostLoad]]) {
    const got = await left(x.o, x.id);
    if (got.lines !== want[x.kind].lines) console.log(`  timeline of "${what}": ${JSON.stringify(await linesOff(x.o, whole[x.kind].o))}`);
    alike(`${what}: finished, it matches an import nobody stopped, each thing once`, got, want[x.kind]);
    ok(`${what}: Data health looked at it, and nothing is left to do`, await checked(x.o) >= 1 && await waiting(x.id) === 0 && (await job(x.o, x.id)).status === "done", [await checked(x.o), await waiting(x.id)]);
    await assertSurfacesAgree(x.o.id, { token: x.o.tok, q, label: what }).then(() => ok(`${what}: every screen agrees`, true), e => ok(`${what}: every screen agrees`, false, e.message.slice(0, 900)));
  }
  same("§16 the older file's answers never go over the ones she gave since", await kept(older.o), hers);
  ok("§14 the note stays on the receipt after it is finished", (await job(gifts.o, gifts.id)).result?.note === SAID);
  const nothing = await left(plain.o, plain.id);
  alike("§15 the one that was never saved left what no file leaves", await left(never.o, never.id), nothing);
  ok("§15 … and is still “Not imported”", (await job(never.o, never.id)).status === "failed");
  alike("§17 undone first: nothing comes back", await left(undone.o, undone.id), nothing, ["imports", "undone", "rhythm", "scores", "answers"]);   // Undo itself works out the two who were here, and never forgets an answer
  ok("§17 … nor anything about the people it took back", (await one(`SELECT ((SELECT COUNT(*) FROM donor_rhythm r JOIN donors d ON d.id=r.donor_id WHERE d.org_id=$1 AND d.deleted_at IS NOT NULL)
      + (SELECT COUNT(*) FROM donor_scores s JOIN donors d ON d.id=s.donor_id WHERE d.org_id=$1 AND d.deleted_at IS NOT NULL))::int AS n`, [undone.o.id])).n === 0);
  ok("§17 … and nothing of it is left to do", await waiting(undone.id) === 0 && !JSON.stringify(await job(undone.o, undone.id)).includes(SAID), await job(undone.o, undone.id));
  const dead = await one("SELECT status, attempts, last_error FROM job_queue WHERE key=$1 ORDER BY created_at DESC LIMIT 1", [`importFinish:${soreId}`]).catch(e => ({ e: e.message }));
  ok("§19 a last step that keeps failing is tried five times, then listed with the stopped jobs, and the import is still done", dead && dead.status === "dead" && dead.attempts === 5 && /still to do: health/.test(dead.last_error) && (await job(sore, soreId)).status === "done", dead);
  await q("DROP TRIGGER f237_sore ON data_health_runs");
  await kill(w);
}

module.exports = { fix237Checks };
