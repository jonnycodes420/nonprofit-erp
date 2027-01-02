// tests/lib/fix237bChecks.js · FIX-237 items 3, 4 and 5. A WORKBOOK, A NOTES FILE OR AN OLDER GIFT FILE THAT WAS SAVED IS ON THE
// IMPORTS LIST, CAN BE UNDONE, IS FINISHED BY STEWARD, AND NEVER COMES IN TWICE. Run by tests/fix163-import-stop.test.js (§20 to §29).
// FIX237=2 runs only this part.
//
// Each file is brought in by a server nobody stops and by one that dies at a commit (killAtCommit.js); a worker with its clock on
// then finds what was left. The workbook's gifts and its pledge have no ID of their own, so nothing but the import's id tells a second copy apart.
//
// Proven able to fail: 48 of 67 are red on main, in every section. Planted, and red: no imports row in the file's transaction (§20 to §25);
// the pledges not kept (§25); the import's id not looked at (§20, §22, §25); an import the finisher does though it was undone (§21); a
// commit that lost its answer not asked about (§23); a completed row completed again (§22). The money review's, red before their fix:
// a mark let go of too soon (§23), people looked up again by name when it is finished (§27), a refused letter called missing (§26).
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");

async function fix237bChecks({ ok, same, q, one, org, boot, kill, freePort, until, settle, api, back, undoAndWait, assertSurfacesAgree }) {
  let n = 0;
  const set = async () => {
    const o = await org(), k = ++n;
    o.ana = `d_f237ba${k}`; o.ben = `d_f237bb${k}`;
    await q(`INSERT INTO donors (id,org_id,name,email,stage,status,created_by,created_by_name) VALUES ($1,$2,'Ana Birch',$3,'steward','active','system:test','t'),($4,$2,'Ben Cole',$5,'prospect','active','system:test','t')`, [o.ana, o.id, o.mail("ana"), o.ben, o.mail("ben")]);
    const g = await api("POST", `/donors/${o.ana}/gifts`, o.tok, { amount: 40, date: "2023-05-01", type: "cash" });
    if (g.status >= 300) throw new Error("setup: " + g.text.slice(0, 200));
    return o;
  };
  const post = (base, o, p, body) => fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + o.tok }, body: JSON.stringify(body) })
    .then(async r => ({ status: r.status, body: await r.json().catch(() => null) }), () => ({ status: "no answer", body: null }));
  const said = r => JSON.stringify([r && r.status, r && r.body]).slice(0, 400);
  const who = o => [["Ana Birch", "ana"], ["Ben Cole", "ben"], ...Array.from({ length: 6 }, (_, i) => [`Filo Lee${i}`, `f${i}`])].map(([name, k]) => ({ name, email: o.mail(k) }));

  // ── the three doors, as their screens use them. Each gives back the answer to its first request.
  const book = o => ({ donors: who(o), gifts: who(o).map((p, i) => ({ donorIndex: i, amount: 50.25 + i, date: i % 2 ? back(5 + i) : "2024-03-05", ...(i === 2 || i === 3 ? { softCredit: { name: "Ana Birch" } } : {}) })), identityResolved: true });
  const pledges = o => ({ pledges: [{ donorName: "Filo Lee3", donorEmail: o.mail("f3"), amount: 500, date: "2024-04-01", dueDate: "2027-04-01" }],
    merges: [{ surviving: "Filo Lee1", survivingEmail: o.mail("f1"), folded: [{ label: "F. Lee1", externalDonorId: "9", giftIds: [], via: "same email" }] }], fileStats: { rows: 8, refused: 0, refusedDollars: 0, largestGifts: [] } });
  const about = { name: "Shelter export", sourceFilename: "shelter.xlsx", shape: "workbook", fileKey: "ab".repeat(32) };
  const first = (base, o, id) => post(base, o, "/donors/import-combined", { ...book(o), importId: id, run: about, semantics: pledges(o) });
  const second = (base, o, id) => post(base, o, "/donors/import-semantics", { importId: id, ...pledges(o) });
  const third = (base, o, id, r) => post(base, o, "/imports", { id, name: about.name, sourceFilename: about.sourceFilename, shape: "workbook", rowsIn: 8, giftsCreated: r.body.giftsInserted, donorsCreated: r.body.created, dollarsIn: 430, dollarsCreated: 430,
    summary: { reconciliation: r.body.reconciliation, donorsMatched: r.body.donorsMatched, duplicates: r.body.duplicates } });
  const lines = o => [["Ana Birch", "ana", "Call", "2024-02-01", "Talked about the garden", "", ""], ["Ben Cole", "ben", "Meeting", "2024-02-03", "Coffee", "", "plan.pdf"],
    ["Ben Cole", "ben", "Task", "2024-02-03", "Send photos", "2027-02-01", ""], ["Zoe Nim", "zoe", "Letter", "2024-01-01", "Met at the fair", "", "letter.pdf"]]
    .map(([Name, k, Type, Date, Note, Due, Attachment]) => ({ Name, Email: o.mail(k), Type, Date, Note, Due, Attachment }));
  const headers = ["Name", "Email", "Type", "Date", "Note", "Due", "Attachment"];
  const older = o => [[o.ana, 60, "2024-03-05"], [o.ben, 70, "2024-03-06"], [o.ben, 80, back(5)]].map(([donorId, amount, date]) => ({ donorId, amount, date }));
  const DOORS = {
    workbook: { first, all: async (base, o, id) => { const r = await first(base, o, id); if (r.status !== 200) return r; await second(base, o, id); await third(base, o, id, r); return r; } },
    notes: { first: (base, o, id) => post(base, o, "/history-import/commit", { importId: id, fileName: "notes.csv", headers, rows: lines(o), create: [3], confirmFlags: [], letters: ["plan.pdf", "letter.pdf"] }) },
    older: { first: (base, o, id) => post(base, o, "/gifts/import-history", { importId: id, gifts: older(o) }),
      all: async (base, o, id) => { const r = await DOORS.older.first(base, o, id); if (r.status === 200) await post(base, o, "/imports", { id, name: "Old gifts", sourceFilename: "old.csv", shape: "gifts", rowsIn: 3, giftsCreated: 3, dollarsIn: 210, dollarsCreated: 210, summary: {} }); return r; } },
  };
  const bring = (kind, base, o, id) => (DOORS[kind].all || DOORS[kind].first)(base, o, id);
  const NAMES = { workbook: "a workbook", notes: "a notes file", older: "an older gift file" };

  const left = o => one(`SELECT (SELECT COUNT(*) FROM gifts WHERE org_id=$1)::int AS gifts, (SELECT ROUND(SUM(amount)*100) FROM gifts WHERE org_id=$1)::int AS cents, (SELECT COUNT(*) FROM donors WHERE org_id=$1 AND deleted_at IS NULL)::int AS people,
      (SELECT string_agg(name || ' ' || COALESCE(total_giving,0)::float || ' ' || COALESCE(gift_count,0), ', ' ORDER BY name) FROM donors WHERE org_id=$1 AND deleted_at IS NULL) AS totals,
      (SELECT COUNT(*) FROM gift_soft_credits WHERE org_id=$1)::int AS soft, (SELECT COUNT(*) FROM pledges WHERE org_id=$1)::int AS pledges, (SELECT COUNT(*) FROM pledge_installments WHERE org_id=$1)::int AS installments, (SELECT COUNT(*) FROM import_merges WHERE org_id=$1)::int AS merges,
      (SELECT COUNT(*) FROM interactions WHERE org_id=$1 AND import_id IS NOT NULL)::int AS lines, (SELECT COUNT(*) FROM tasks WHERE org_id=$1 AND title='Send photos')::int AS tasks,
      (SELECT COUNT(*) FROM donor_rhythm WHERE org_id=$1)::int AS rhythm, (SELECT COUNT(*) FROM donor_scores WHERE org_id=$1)::int AS scores, (SELECT COUNT(*) FROM donors WHERE org_id=$1 AND suggested_stage IS NOT NULL)::int AS suggested,
      (SELECT COUNT(*) FROM person_signals WHERE org_id=$1 AND kind='import.landed')::int AS landed, (SELECT COUNT(*) FROM readouts WHERE org_id=$1)::int AS readouts, (SELECT last_import_stats IS NOT NULL FROM orgs WHERE id=$1) AS stats,
      (SELECT COUNT(*) FROM fin_audit_log WHERE org_id=$1 AND action='imported' AND entity_id IS NOT NULL)::int AS audit, (SELECT COUNT(*) FROM imports WHERE org_id=$1)::int AS imports, (SELECT COUNT(*) FROM imports WHERE org_id=$1 AND reversed_at IS NOT NULL)::int AS undone,
      (SELECT COUNT(*) FROM job_queue WHERE org_id=$1 AND status='dead')::int AS dead`, [o.id]);
  const figures = async o => { const r = (((await api("GET", "/imports", o.tok)).body || {}).imports || []); return r.length === 1 ? [r[0].giftsCreated, r[0].donorsCreated, Math.round(Number(r[0].dollarsCreated || 0) * 100)] : r.map(x => x.id); };
  const listed = async o => (((await api("GET", "/imports", o.tok)).body || {}).imports || []);
  const standing = async (o, id) => (await api("GET", `/imports/${id}/standing`, o.tok)).body || {};
  const waiting = async id => (await one("SELECT COUNT(*)::int AS n FROM import_finish WHERE import_id=$1", [id])).n;
  // Minutes later: the server that died is known to be dead, and what it left has gone quiet.
  const later = async () => {
    await q("UPDATE import_finish SET created_at = created_at - INTERVAL '4 minutes'"); await q("UPDATE import_in_flight SET started_at = NOW() - INTERVAL '11 minutes'");
    for (const sql of ["UPDATE import_finish SET touched_at = NOW() - INTERVAL '4 minutes'", "UPDATE import_in_flight SET beat_at = NOW() - INTERVAL '4 minutes'"]) await q(sql).catch(() => {});   // main has neither
  };
  const alike = (what, got, want, but = []) => { const off = Object.keys(want).filter(k => !but.includes(k) && JSON.stringify(got[k]) !== JSON.stringify(want[k])).map(k => [k, got[k], want[k]]); ok(what, !off.length, off); };

  async function dying(role, tag, arm, go, extra = {}) {
    const at = path.join(os.tmpdir(), `f237b-${process.pid}-${tag}`);
    fs.writeFileSync(at, JSON.stringify(arm));
    const w = await boot(role, await freePort(), { KILL_AT_COMMIT: at, NODE_OPTIONS: `-r ${path.join(__dirname, "killAtCommit.js")}`, ...extra });
    const r = await go(w);
    if (arm.cut) { if (fs.existsSync(at)) throw new Error(`${tag}: the commit was never cut`); return { r, w }; }
    const gone = await until(() => w.child.signalCode === "SIGKILL", 60000);
    await kill(w); fs.rmSync(at, { force: true });
    return { r, gone };
  }
  // This organization's own row: a server that has just started may still be writing the demo's people.
  const only = (arm, o) => Object.fromEntries(Object.entries(arm).map(([k, v]) => [k, `${v}[^]*${o.id}`]));
  let tags = 0;
  async function stop(kind, arm, go = bring) {
    const o = await set(), tag = `${kind}${++tags}`, id = `imp_f237b${tag}abcdef`, d = await dying("web", tag, only(arm, o), w => go(kind, w.base, o, id));
    if (!d.gone) throw new Error(`${tag}: the server was never stopped, and it answered ${said(d.r)}`);
    return { o, id, kind, just: await left(o) };
  }
  const SAVED = { workbook: "INSERT INTO donors", notes: "INSERT INTO interactions", older: "INSERT INTO gifts" }, KINDS = Object.keys(SAVED);
  const B = process.env.BASE;
  // A workbook with an in-kind gift and a link beside its pledge, all of them Filo Lee3's: what happens to them before Steward finishes it.
  const more = (_, base, o, id) => post(base, o, "/donors/import-combined", { ...book(o), importId: id, run: about, semantics: { ...pledges(o), inKind: [{ donorName: "Filo Lee3", donorEmail: o.mail("f3"), description: "A piano", date: "2024-02-02" }], links: [{ type: "matching_gift", corpName: "Filo Lee3", personName: "Filo Lee4", dollars: 5, date: "2024-03-05" }] } });
  const [stopped, undone, whole, part, never, moved] = await Promise.all([
    Promise.all(KINDS.map(k => stop(k, { after: SAVED[k] }))), Promise.all(KINDS.map(k => stop(k, { after: SAVED[k] }))),
    Promise.all(KINDS.map(async kind => { const o = await set(), id = `imp_f237bwhole${kind}ab`, r = await bring(kind, B, o, id); if (r.status !== 200) throw new Error("whole: " + said(r)); return { o, id, kind, r }; })),
    Promise.all([stop("workbook", { after: "INSERT INTO pledges" }), stop("workbook", { after: SAVED.workbook })]), stop("workbook", { before: SAVED.workbook }),
    Promise.all(["merged", "renamed", "trashed", "gone"].map(async how => ({ ...(await stop("workbook", { after: SAVED.workbook }, more)), how }))),
  ]);

  // ── §20 · stopped just after it was saved: it is on the list, once ───
  for (const x of stopped) {
    const what = NAMES[x.kind], l = await listed(x.o);
    ok(`§20 ${what}: on the Imports list the moment it is saved, once, and it can be undone`, l.length === 1 && l[0].id === x.id && l[0].canUndo !== false && x.just.imports === 1, [l, x.just]);
    const s = await standing(x.o, x.id);
    ok(`§20 ${what}: asked about, Steward says it is in`, s.in === true && s.undone === false, s);
    const again = await DOORS[x.kind].first(B, x.o, x.id), now = await left(x.o);
    ok(`§20 ${what}: the same import sent again is answered from what is saved, and writes nothing`, again.status === 200 && again.body.alreadyIn === true && JSON.stringify(now) === JSON.stringify(x.just), [said(again), now, x.just]);
  }
  ok("§20 one whose server stopped before it was saved is on no list, and left nothing", never.just.imports === 0 && never.just.gifts === 1 && never.just.people === 2 && (await standing(never.o, never.id)).in === false, never.just);

  // ── §21 · undone before Steward finished it ───
  for (const x of undone) {
    const u = await undoAndWait(B, x.o.tok, x.id);
    x.after = await left(x.o);
    ok(`§21 ${NAMES[x.kind]}: undone cleanly`, u.status === 200 && x.after.gifts === 1 && x.after.people === 2 && x.after.lines === 0 && x.after.tasks === 0 && x.after.undone === 1, [said(u), x.after]);
    const s = await standing(x.o, x.id), back2 = await DOORS[x.kind].first(B, x.o, x.id);
    ok(`§21 ${NAMES[x.kind]}: asked again it says undone, and a press that lands late brings nothing back`, s.undone === true && back2.status === 409 && (await left(x.o)).gifts === 1 && (await left(x.o)).lines === 0, [s, said(back2)]);
  }
  const lateOne = await second(B, undone[0].o, undone[0].id);
  ok("§21 a workbook's pledges that arrive after Undo are refused", lateOne.status === 409 && (await left(undone[0].o)).pledges === 0, said(lateOne));

  // ── §22 · the same workbook sent by two presses at once, in two parts, and by a screen from before this build ───
  const twice = { o: await set(), id: "imp_f237btwiceabcdef" }, pair = await Promise.all([first(B, twice.o, twice.id), first(B, twice.o, twice.id)]);
  await Promise.all([second(B, twice.o, twice.id), second(B, twice.o, twice.id)]);
  const t = await left(twice.o);
  ok("§22 two presses at once write it once, and its pledge once", pair[0].status === 200 && pair[1].status === 200 && t.imports === 1 && t.people === 8 && t.pledges === 1 && t.merges === 1 && (await one("SELECT COUNT(*)::int AS n FROM import_recent_work WHERE org_id=$1", [twice.o.id])).n <= 4, [pair.map(said), t]);
  await third(B, twice.o, twice.id, pair.find(r => r.body && !r.body.alreadyIn) || pair[0]);
  const parts = { o: await set(), id: "imp_f237bpartsabcdef" }, cut = k => { const b = book(parts.o), from = k * 4; return { donors: b.donors.slice(from, from + 4), gifts: b.gifts.slice(from, from + 4).map(g => ({ ...g, donorIndex: g.donorIndex - from, softCredit: undefined })), identityResolved: true, importId: parts.id }; };
  const sent = []; for (const k of [0, 1, 1]) sent.push(await post(B, parts.o, "/donors/import-combined", cut(k)));
  const p = await listed(parts.o);
  ok("§22 a file sent in two parts is one line on the list, with what both brought in; a part that comes twice adds nothing", sent.every(r => r.status === 200) && p.length === 1 && Number(p[0].giftsCreated) === 8 && Number(p[0].donorsCreated) === 6 && (await left(parts.o)).people === 8, [p.map(i => [i.giftsCreated, i.donorsCreated]), await left(parts.o), sent.map(said)]);
  const old = { o: await set(), id: "imp_f237boldtababcd" }, o1 = await post(B, old.o, "/donors/import-combined", { ...book(old.o), importId: old.id }), o2 = await second(B, old.o, old.id), o3 = await third(B, old.o, old.id, o1), o4 = await third(B, old.o, old.id, o1);
  ok("§22 a screen opened before this build still imports, and its record is completed once", o1.status === 200 && o2.status === 200 && o3.status === 200 && o4.status === 409 && o4.body.error === "run_already_recorded" && (await listed(old.o))[0]?.name === about.name && (await left(old.o)).pledges === 1, [o1, o2, o3, o4].map(said));

  // ── §23 · an answer that was lost, and an error after it was saved ───
  const NO = /rolled back|[Nn]othing was (written|brought)|Not imported|did not save/;
  await q("CREATE FUNCTION f237b_slow() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN PERFORM pg_sleep(4); RETURN NULL; END $f$");
  const cutOne = async kind => {
    const o = await set(), id = `imp_f237bcut${kind}abc`;
    await q(`CREATE CONSTRAINT TRIGGER f237b_slow_${o.id} AFTER INSERT ON donors DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.org_id='${o.id}' AND NEW.name IN ('Filo Lee0','Zoe Nim')) EXECUTE FUNCTION f237b_slow()`);
    const { r, w } = await dying("web", `cut${kind}`, only({ cut: SAVED[kind] }, o), x => DOORS[kind].first(x.base, o, id));
    const now = await left(o), l = await listed(o); await kill(w);
    return { o, id, kind, r, now, l };
  };
  const cutOff = await Promise.all(["workbook", "notes"].map(cutOne));
  for (const x of cutOff) ok(`§23 ${NAMES[x.kind]} whose save lost its answer: Steward waits to know, then says it is in`, x.r.status === 200 && x.now.imports === 1 && x.l.length === 1, [said(x.r), x.now]);
  const hurt = { workbook: ["donors", "BEFORE UPDATE OF geocode_status ON donors"], notes: ["donor_scores", "BEFORE INSERT ON donor_scores"] }, tripped = [];
  for (const kind of Object.keys(hurt)) {
    const o = await set(), id = `imp_f237btrip${kind}ab`;
    await q(`CREATE FUNCTION f237b_${kind}() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN IF NEW.org_id='${o.id}' THEN RAISE EXCEPTION 'f237b trip'; END IF; RETURN NEW; END $f$`);
    await q(`CREATE TRIGGER f237b_${kind} ${hurt[kind][1]} FOR EACH ROW EXECUTE FUNCTION f237b_${kind}()`);
    const r = await DOORS[kind].first(B, o, id);
    await q(`DROP TRIGGER f237b_${kind} ON ${hurt[kind][0]}`);
    ok(`§23 ${NAMES[kind]}: an error after it was saved never says it wasn't`, !NO.test(JSON.stringify(r)) && (r.status === 200 || (r.body && r.body.error === "import_saved")) && (await listed(o)).length === 1, said(r));
    tripped.push({ o, id, kind });
  }

  // A save nobody hears the end of: Steward says it doesn't know, and while Postgres is still at it, nobody is told it isn't in.
  {
    const o = await set(), id = "imp_f237bunknownabc";
    await q(`CREATE CONSTRAINT TRIGGER f237b_slow_${o.id} AFTER INSERT ON donors DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.org_id='${o.id}' AND NEW.name='Filo Lee0') EXECUTE FUNCTION f237b_slow()`);
    const { r, w } = await dying("web", "unknown", only({ cut: SAVED.workbook }, o), x => DOORS.workbook.first(x.base, o, id), { IMPORT_COMMIT_WAIT_MS: "300" });
    await new Promise(go => setTimeout(go, 500));   // the request has let go of everything it held
    await q("UPDATE import_in_flight SET beat_at = NOW() - INTERVAL '4 minutes' WHERE org_id=$1", [o.id]);
    const mid = await standing(o, id), end = await until(async () => { const s = await standing(o, id); return s.in ? s : null; }, 15000, 200);
    ok("§23 a save nobody has heard the end of: still running while it is, then in", r.status === 503 && r.body.error === "import_unknown" && mid.in === false && mid.running === true && !!end && (await left(o)).people === 8, [said(r), mid, end]);
    await kill(w); tripped.push({ o, id, kind: "workbook" });
  }

  // ── §24 · the same file opened again ───
  const wb = whole[0], nt = whole[1];
  const ask = async (o, file) => (await post(B, o, "/donors/import-combined", { donors: who(o).map((x, i) => ({ ...x, _line: i })), gifts: [], dryRun: true, matchPeople: true, identityResolved: true, file })).body?.importedBefore || null;
  await q("UPDATE imports SET summary_json = summary_json || jsonb_build_object('fileKey', $2::text) WHERE id=$1 AND summary_json->>'fileKey' IS NULL", [wb.id, about.fileKey]).catch(() => {});
  const hit = await ask(wb.o, { key: about.fileKey, name: "renamed.xlsx" }), miss = await ask(wb.o, { key: "cd".repeat(32), name: "shelter.xlsx" });
  ok("§24 the same workbook opened again, whatever it is called: she is asked first", !!hit && hit.importId === wb.id && /^You imported this file on .+ \(8 gifts\)\. Import again anyway\?$/.test(hit.text) && /^Gifts already here are skipped\./.test(hit.hint), hit);   // true of both doors since IMPORT-15
  ok("§24 a different workbook with the same name is not asked about", miss === null, miss);
  const look = (o, rows) => post(B, o, "/history-import/preview", { fileName: "other.csv", headers, rows }).then(r => r.body?.importedBefore || null);
  const nHit = await look(nt.o, lines(nt.o)), nMiss = await look(nt.o, lines(nt.o).slice(1));
  ok("§24 and the same with a notes file", !!nHit && nHit.importId === nt.id && /\(3 lines and 1 open task\)\. Import again anyway\?$/.test(nHit.text) && nMiss === null, [nHit, nMiss]);

  // ── a server that finds what was left, and dies as it writes the pledge; then one nobody stops ───
  // ── §27 · whose it was, before Steward gets to it: merged, corrected with somebody new on the old email, in the Trash, deleted for good ───
  for (const x of moved) {
    const o = x.o, f3 = x.f3 = (await one("SELECT id FROM donors WHERE org_id=$1 AND name='Filo Lee3'", [o.id])).id, did = [];
    if (x.how === "merged") did.push(await api("POST", "/donors/merge", o.tok, { primaryId: o.ben, secondaryId: f3 }));
    if (x.how === "renamed") did.push(await api("PUT", `/donors/${f3}`, o.tok, { name: "Filo Lee3", email: o.mail("f3new") }), await api("POST", "/donors", o.tok, { name: "Filo Lee3", email: o.mail("f3") }));
    if (x.how === "trashed" || x.how === "gone") did.push(await api("DELETE", `/donors/${f3}`, o.tok));
    if (x.how === "gone") did.push(await api("POST", "/donors/purge-trash", o.tok, { confirm: "empty", olderThanDays: null }));
    if (did.some(r => r.status >= 300)) throw new Error(`§27 ${x.how}: ${JSON.stringify(did.map(r => [r.status, (r.text || "").slice(0, 200)]))}`);
  }
  await later();
  const died = await dying("worker", "worker", { after: "INSERT INTO pledges" }, () => null, { DISABLE_BACKGROUND_TICKS: "0" }).catch(e => ({ gone: false, e: e.message }));
  ok("§25 the server finishing a workbook was stopped as it wrote a pledge", !!died.gone, died);
  await later();
  const w = await boot("worker", await freePort(), { DISABLE_BACKGROUND_TICKS: "0" });
  const all = [...moved, ...stopped, ...part, parts, twice, old, ...tripped, ...cutOff, ...undone, ...whole];
  for (let i = 0; i < 12; i++) {
    if (await until(async () => !(await one("SELECT 1 FROM import_finish WHERE import_id = ANY($1)", [all.map(x => x.id)])), 8000, 200)) break;
    await later(); await q("UPDATE job_schedule SET next_run_at = NOW() WHERE name='finishImports'").catch(() => {});
  }
  await Promise.all(all.map(x => settle(x.o)));

  // ── §25 · finished by Steward, each thing once, as if nobody had stopped it ───
  const want = Object.fromEntries(await Promise.all(whole.map(async x => [x.kind, { is: await left(x.o), figures: await figures(x.o) }])));
  ok("§25 the ones nobody stopped are whole, so the others are measured against something", want.workbook.is.pledges === 1 && want.workbook.is.gifts === 9 && want.workbook.is.merges === 1 && want.workbook.is.readouts === 1 && want.notes.is.lines === 3 && want.notes.is.tasks === 1 && want.older.is.gifts === 4, want);
  for (const [what, x] of [...stopped.map(x => [NAMES[x.kind], x]), ["a workbook stopped once its pledge was in", part[0]], ["a workbook whose finishing was stopped too", part[1]], ...tripped.map(x => [`${NAMES[x.kind]} ${/unknown/.test(x.id) ? "nobody heard the end of" : "that threw"}`, x]), ...cutOff.map(x => [`${NAMES[x.kind]} whose answer was lost`, x]), ["one pressed twice", { ...twice, kind: "workbook" }]]) {
    alike(`§25 ${what}: finished, it matches one nobody stopped, each thing once`, await left(x.o), want[x.kind].is);
    ok(`§25 ${what}: the list shows the same counts, and nothing is left to do`, JSON.stringify(await figures(x.o)) === JSON.stringify(want[x.kind].figures) && await waiting(x.id) === 0, [await figures(x.o), want[x.kind].figures, await waiting(x.id)]);
    await assertSurfacesAgree(x.o.id, { token: x.o.tok, q, label: what }).then(() => ok(`§25 ${what}: every screen agrees`, true), e => ok(`§25 ${what}: every screen agrees`, false, e.message.slice(0, 900)));
  }
  for (const x of undone) alike(`§21 ${NAMES[x.kind]}, undone first: nothing comes back`, await left(x.o), x.after, ["rhythm", "scores", "suggested"]);   // Undo itself works these out for the two who were here
  for (const x of [stopped[0], stopped[1], stopped[2]]) {
    const u = await undoAndWait(B, x.o.tok, x.id), now = await left(x.o);
    ok(`§25 ${NAMES[x.kind]}: finished by Steward, it still comes out whole`, u.status === 200 && now.gifts === 1 && now.people === 2 && now.pledges === 0 && now.lines === 0 && now.tasks === 0, [said(u), now]);
  }

  // ── §27 · each on the person it was theirs when the file was saved, or named ───
  for (const x of moved) {
    const o = x.o, on = x.how === "merged" ? o.ben : x.how === "gone" ? null : x.f3, link = x.how === "merged" || x.how === "renamed";
    const at = await one(`SELECT (SELECT string_agg(donor_id || ' ' || amount::float, ',') FROM pledges WHERE org_id=$1) AS pledge, (SELECT string_agg(donor_id, ',') FROM interactions WHERE org_id=$1 AND type='in_kind') AS kind,
      (SELECT string_agg(donor_id_b, ',') FROM donor_relationships WHERE org_id=$1 AND relationship_type='matching_gift') AS link`, [o.id]);
    ok(`§27 the pledger ${x.how} before Steward finished: the pledge, the in-kind gift and the link are that person's`, at.pledge === (on && `${on} 500`) && at.kind === on && at.link === (link ? on : null), [at, on]);
    const l = (await listed(o))[0], says = JSON.stringify(l && l.notices), want27 = { trashed: ["1 link between two people in this file wasn't added, because somebody on it is in the Trash."],
      gone: ["1 pledge in this file wasn't added, because its person was deleted for good.", "1 in-kind gift in this file wasn't added, because its person was deleted for good.", "1 link between two people in this file wasn't added, because its person was deleted for good."] }[x.how] || [];
    ok(`§27 … ${x.how}: the Imports list says what wasn't added, and nothing else`, says === JSON.stringify(want27), says);
    if (x.how === "gone") continue;   // the purge took their gift with them
    if (x.how === "trashed") { const b = await api("POST", "/trash/people/restore", o.tok, { ids: [x.f3] }); ok("§27 … brought back from the Trash, the pledge comes back with them", b.status < 300 && JSON.stringify(((await api("GET", `/donors/${x.f3}/pledges`, o.tok)).body) || "").includes("500"), said(b)); }
    const u = await undoAndWait(B, o.tok, x.id), now = await left(o);
    ok(`§27 … ${x.how}: Undo takes them back`, u.status === 200 && now.pledges === 0 && now.lines === 0, [said(u), now]);
  }

  // ── §26 · letters the browser never got to send ───
  const letters = async x => { await q("UPDATE imports SET committed_at = NOW() - INTERVAL '4 minutes' WHERE id=$1", [x.id]); return JSON.stringify((await listed(x.o))[0]?.notices || []); };
  const none = await letters(cutOff[1]);
  ok("§26 a notes file whose two letters never came says so on the list", none.includes("2 attached letters didn't come in. Undo this import and bring the file in again."), none);
  const plain = { o: await set(), id: "imp_f237bnoletterabc" };
  await post(B, plain.o, "/history-import/commit", { importId: plain.id, fileName: "n.csv", headers, rows: lines(plain.o), create: [3], confirmFlags: [] });
  ok("§26 … and one that had none to send says nothing", !/letter/.test(await letters(plain)), await letters(plain));
  const no = { o: await set(), id: "imp_f237brefusedabc" }, sentNotes = await DOORS.notes.first(B, no.o, no.id), at = (sentNotes.body.attachments || []);
  const up = [await api("POST", `/interactions/${at[0].interactionId}/attachments`, no.o.tok, { file: "data:application/x-msdownload;base64,TVqQAAMAAAAE", fileName: "plan.exe" }), await api("POST", `/interactions/${at[1].interactionId}/attachments`, no.o.tok, { bytes: 12 * 1024 * 1024, fileName: "letter.pdf" })];
  const why = await letters(no);
  ok("§26 letters Steward can't take: the list says which and why, and never to undo the notes for them", up.every(r => r.status === 400) && /Steward couldn't attach plan\.exe\. Steward stores .+/.test(why) && why.includes("Steward couldn't attach letter.pdf. That file is 12.0 MB, over the 10 MB limit.") && !/Undo this import/.test(why), [up.map(r => r.status), why]);
  await kill(w);
}

module.exports = { fix237bChecks };
