// tests/lib/fix265Checks.js · FIX-265. A "JOINS A GROUP" JOURNEY STARTS WHEN SOMEBODY JOINS, WHATEVER PUT THEM THERE.
// Run by tests/journeys4-triggers.test.js (§7). FIX265=1 runs only this part. Its own org (org_f265).
//
// What somebody does today starts it, once. What was already so (a file, Bring back, the Trash, any Undo, a merge) starts nothing,
// then or at the next hourly look, even when the look comes while that work is still waiting its turn.
//
// HOW IT WOULD GO RED: empty the starting doors in server/effects/afterChange.js (hours, spouses, tag, pledge); drop `history` from
// either volunteers file; drop `starts: false` from an Undo; drop GR.settle from a merge or its undo; let the look start somebody whose
// change is still waiting; write "seen" before the start; pass a new door that the list doesn't name.
"use strict";
const fs = require("fs"), path = require("path");
const ORG = "org_f265", ROOT = path.join(__dirname, "..", "..");
const D = id => `d_f265_${id}`, nap = ms => new Promise(r => setTimeout(r, ms));

// Every door handed to the after-change step, read from the code that hands it over.
function doorsInCode() {
  const files = [], walk = d => { for (const f of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) f.isDirectory() ? walk(`${d}/${f.name}`) : f.name.endsWith(".js") && files.push(`${d}/${f.name}`); };
  ["server", "routes", "scripts/ops"].forEach(walk);
  const out = new Map(), odd = [], undos = [];
  const names = s => [...s.matchAll(/"([a-z][a-z0-9_]*)"/g)].map(m => m[1]);
  // The four that take the door from their caller; the caller's own words are read instead.
  const PASSED_ON = { "server/effects/afterChange.js": 1, "server/donors/handlers/afterChange.js": 1, "server/donors/personTrash.js": 1, "server/pledges/pledgeWrite.js": 1 };
  for (const f of files) {
    const src = fs.readFileSync(path.join(ROOT, f), "utf8");
    const add = n => out.set(n, [...(out.get(n) || []), f]);
    // afterChange(org, ids, { door: … }), in any of its forms, and the two that take the door for it
    for (const m of src.matchAll(/\b(?:afterChange(?:Soon|Now)?|afterTrashMove)\(/g)) {
      let k = m.index + m[0].length, deep = 1; const from = k;
      while (deep && k < src.length) { if (src[k] === "(") deep++; else if (src[k] === ")") deep--; k++; }
      const call = src.slice(from, k - 1), at = call.search(/\bdoor\b/);
      if (at < 0) continue;
      if (/undo/i.test(path.basename(f)) && !/starts: false|history: true/.test(call)) undos.push(f);   // an Undo says it is one
      const said = call.slice(at).match(/^door\s*:\s*((?:[^,{}]|\{[^}]*\})*)/);
      const got = said ? names(said[1].replace(/===\s*"[a-z_]+"/g, "")) : [];
      got.forEach(add);
      if (!got.length && !PASSED_ON[f] && !/^\s*orgId, out\.donorIds, \{ door \}/.test(call)) odd.push(`${f}: ${call.slice(at, at + 60)}`);
    }
    for (const m of src.matchAll(/const TRASH_DOOR = \{([^}]*)\}/g)) names(m[1]).forEach(add);
    for (const m of src.matchAll(/undoNameFixes\([^;]*\], "([a-z_]+)"\)/g)) add(m[1]);
    if (/addPledges?\(|pledgeWrite/.test(src)) for (const m of src.matchAll(/\}\)?, \{ door: "([a-z_]+)" \}\)/g)) add(m[1]);
  }
  return { out, odd, undos };
}

async function fix265Checks({ ok, q, api, login, civilPlusDays, drainQueue, waitFor, bcrypt }) {
  // ── every door is named, and marked either way ────────────────────────────
  const AC = require("../../server/effects/afterChange");
  const { out: used, odd, undos } = doorsInCode(), marks = AC.STARTS_JOURNEYS || {};
  ok("§7 every door the code hands to the after-change step is on the list, marked to start journeys or not",
     used.size > 20 && !odd.length && [...used.keys()].every(d => AC.DOORS.includes(d) && typeof marks[d] === "boolean") && AC.DOORS.every(d => typeof marks[d] === "boolean") && Object.keys(marks).length === AC.DOORS.length,
     { notNamed: [...used].filter(([d]) => !AC.DOORS.includes(d) || typeof marks[d] !== "boolean"), odd, unmarked: AC.DOORS.filter(d => typeof marks[d] !== "boolean") });
  ok("§7 every file that undoes something tells the step to start nobody", undos.length === 0, undos);
  ok("§7 a door nobody named starts nothing, and neither does history, whatever is asked", !!AC.startsJourneys && AC.startsJourneys({ door: "made_up" }) === false && AC.startsJourneys({ door: "toString" }) === false
     && AC.startsJourneys({ door: "volunteer_hours", history: true, starts: true }) === false && AC.startsJourneys({ door: "gift_form", starts: false }) === false && AC.startsJourneys({ door: "volunteer_hours" }) === true);

  // ── the organization ──────────────────────────────────────────────────────
  const tables = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  for (let i = 0; i < 6; i++) { for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [ORG]).catch(() => {}); if (await q("DELETE FROM orgs WHERE id=$1", [ORG]).then(() => true, () => false)) break; }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,'Joiners Fixture','f265',1,'active','team','America/New_York')`, [ORG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_f265',$1,'dana@f265.local',$2,'Dana','admin')`, [ORG, bcrypt.hashSync("loadtest1234", 10)]);
  const person = (id, more = {}) => q(`INSERT INTO donors (id,org_id,name,email,tags,person_types,deceased,do_not_contact,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,'system:test','test')`,
    [D(id), ORG, `${id[0].toUpperCase() + id.slice(1)} Joiner${id}`, `${id}@f265.local`, JSON.stringify(more.tags || []), JSON.stringify(more.types || ["donor"]), !!more.deceased, !!more.dnc]);
  for (const id of ["hours", "spousea", "spouseb", "tagged", "pledger", "caller", "infile", "nohours", "batch", "untagged", "kept", "stuck", "waiting", "stopped"]) await person(id);
  await person("dead", { deceased: true }); await person("dnc", { dnc: true });
  await person("trashed", { types: ["donor", "volunteer"] }); await person("merged", { types: ["donor", "volunteer"] }); await person("tagundo", { tags: ["Board"] });
  for (const id of ["giver", "refunded", "half", "otherhalf"]) { await person(id); await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,created_by,created_by_name) VALUES ($1,$2,$3,50,$4,'cash','Check','system:test','test')`, [`g_f265_${id}`, ORG, D(id), civilPlusDays(-40)]); }
  for (const id of ["trashed", "merged"]) await q(`INSERT INTO volunteer_shifts (id,org_id,person_id,date,hours,role,via,created_by,created_by_name) VALUES ($1,$2,$3,$4,2,'Kitchen','staff','system:test','test')`, [`vs_f265_${id}`, ORG, D(id), civilPlusDays(-30)]);
  const tok = await login("dana@f265.local");
  const RULES = { volunteers: { volunteer: "1" }, households: { household: "any" }, board: { where: JSON.stringify({ join: "and", conditions: [{ field: "tags", op: "is", value: "Board" }] }) }, pledged: { hasPledge: "1" }, gave: { given: "ever" }, helpers: { role: "volunteer" },
    hundred: { where: JSON.stringify({ join: "and", conditions: [{ field: "lifetime", op: "gte", value: 100 }] }) } };
  const G = {}, J = {};
  for (const [k, rules] of Object.entries(RULES)) {
    const g = await api("POST", "/groups", tok, { name: `F265 ${k}`, kind: "dynamic", rules });
    G[k] = g.body.id || (g.body.group || {}).id;
    const j = await api("POST", "/journeys", tok, { name: `Welcome ${k}`, trigger: "joined_group", triggerFilters: { groupId: G[k] }, enabled: true, steps: [{ label: "Call them", type: "follow_up", offsetDays: 2 }] });
    J[k] = (j.body.journey || j.body).id;
  }
  ok("§7 set up: seven groups made by a rule, a journey on each", Object.values(G).every(Boolean) && Object.values(J).every(Boolean), { G, J });
  const look = async () => { await api("POST", "/journeys/run-sweep", tok, {}); await drainQueue({ orgId: ORG }); };
  const settle = async () => { await nap(600); await drainQueue({ orgId: ORG }); };   // the step waits 0.4 s to gather people
  const starts = async (k, ...ids) => { const r = await q(`SELECT donor_id, COUNT(*)::int n FROM cultivation_plans WHERE org_id=$1 AND template_id=$2 AND donor_id = ANY($3) GROUP BY 1`, [ORG, J[k], ids.map(D)]); return ids.map(i => (r.find(x => x.donor_id === D(i)) || { n: 0 }).n).join(); };
  const seen = async (k, id) => (await q(`SELECT 1 FROM group_sweep_seen WHERE group_id=$1 AND donor_id=$2`, [G[k], D(id)])).length;
  const crossed = async (k, id) => (await q(`SELECT 1 FROM group_crossings WHERE group_id=$1 AND donor_id=$2`, [G[k], D(id)])).length;
  const all = async () => (await q(`SELECT COUNT(*)::int n FROM cultivation_plans WHERE org_id=$1`, [ORG]))[0].n;
  await look();
  ok("§7 whoever is in a group when its journey is turned on is not started", await all() === 0 && await seen("volunteers", "trashed") === 1 && await seen("board", "tagundo") === 1 && await seen("gave", "giver") === 1);

  // ── what somebody does today ──────────────────────────────────────────────
  const day = civilPlusDays(-1), hours = (id, n = 2) => api("POST", `/donors/${D(id)}/volunteer-hours`, tok, { date: day, hours: n, role: "Kitchen" });
  const said = [await hours("hours"), await hours("dead"), await hours("dnc"),
    await api("POST", `/donors/${D("spousea")}/relationships`, tok, { relatedDonorId: D("spouseb"), relationshipType: "spouse" }),
    await api("POST", "/donors/bulk-tag", tok, { ids: [D("tagged")], tag: "Board" }),
    await api("POST", `/donors/${D("pledger")}/pledges`, tok, { amount: 500, dueDate: civilPlusDays(60) })];
  await settle();
  ok("§7 hours logged start it, once", await starts("volunteers", "hours") === "1", { said: said[0].status, n: await starts("volunteers", "hours") });
  ok("§7 two people linked as spouses both start, once each", await starts("households", "spousea", "spouseb") === "1,1", { said: said[3].status, n: await starts("households", "spousea", "spouseb") });
  ok("§7 a tag put on from the Donors list, and a pledge, each start it once", await starts("board", "tagged") === "1" && await starts("pledged", "pledger") === "1", { board: await starts("board", "tagged"), pledged: await starts("pledged", "pledger"), said: said.map(r => r.status) });
  ok("§7 somebody who has died, or asked not to be contacted, is not started by their hours", await starts("volunteers", "dead", "dnc") === "0,0");
  ok("§7 each join is one line for the readout", await crossed("volunteers", "hours") === 1 && await crossed("households", "spousea") === 1 && await crossed("households", "spouseb") === 1);
  const was = await all();
  await look(); await look();
  ok("§7 the hourly look afterwards starts nobody a second time", await all() === was && await crossed("volunteers", "hours") === 1, { was, now: await all() });
  await api("POST", "/donors/bulk-tag", tok, { ids: [D("tagged")], tag: "Board", remove: true }); await settle();
  const left = await seen("board", "tagged");
  await api("POST", "/donors/bulk-tag", tok, { ids: [D("tagged")], tag: "Board" }); await settle();
  ok("§7 leaving and coming back is a new join, and the same day starts no second journey", left === 0 && await crossed("board", "tagged") === 2 && await starts("board", "tagged") === "1", { left, crossed: await crossed("board", "tagged"), starts: await starts("board", "tagged") });

  // ── what was already so ───────────────────────────────────────────────────
  const quiet = async (what, k, ids, go) => {
    const before = await all(), r = await go(); await look(); await settle(); const now = await all(); await look();
    const n = Array.isArray(ids) ? ids : ids(), marked = await Promise.all(n.map(i => seen(k, i)));
    ok(`§7 ${what} starts nobody, then or at the next look`, r !== false && now === before && await all() === before && marked.every(x => x === 1), { before, now, then: await all(), marked, r: r && r.body ? { status: r.status, body: JSON.stringify(r.body).slice(0, 200) } : r });
  };
  const seenId = async (k, id) => (await q(`SELECT 1 FROM group_sweep_seen WHERE group_id=$1 AND donor_id=$2`, [G[k], id])).length;
  await quiet("a file of volunteer hours", "volunteers", ["infile"], async () => { const r = await api("POST", "/volunteer-hours/import", tok, { shifts: [{ email: "infile@f265.local", name: "Infile Joinerinfile", date: day, hours: 3 }, { email: "new1@f265.local", name: "Newone Filer", date: day, hours: 2 }] }); return r.body.imported === 2 && r; });
  ok("§7 … nor the person it added", await seenId("volunteers", await q(`SELECT id FROM donors WHERE org_id=$1 AND email='new1@f265.local'`, [ORG]).then(r => r[0].id)) === 1);
  await quiet("a file of volunteers, with hours or without", "helpers", ["nohours"], async () => { const r = await api("POST", "/volunteer-hub/import", tok, { filename: "v.csv", headers: ["Name", "Email", "Phone"], rows: [{ Name: "Nohours Joinernohours", Email: "nohours@f265.local", Phone: "" }, { Name: "Newtwo Filer", Email: "new2@f265.local", Phone: "" }] }); return r.status === 201 && r; });
  ok("§7 … nor the person it added", await seenId("helpers", await q(`SELECT id FROM donors WHERE org_id=$1 AND email='new2@f265.local'`, [ORG]).then(r => r[0].id)) === 1);
  await quiet("somebody brought back from the Trash", "volunteers", ["trashed"], async () => {
    await api("DELETE", `/donors/${D("trashed")}`, tok); await look(); if (await seen("volunteers", "trashed")) return false;
    const r = await api("POST", "/trash/people/restore", tok, { ids: [D("trashed")] }); return r.body.restored === 1 && r; });
  await quiet("a deleted gift put back", "gave", ["giver"], async () => {
    await api("DELETE", "/gifts/g_f265_giver", tok); await look(); if (await seen("gave", "giver")) return false;
    return api("POST", "/gifts/g_f265_giver/restore", tok, {}).then(r => r.status === 200 && r); });
  await quiet("a refund undone", "gave", ["refunded"], async () => {
    const f = await api("POST", "/gifts/g_f265_refunded/refund", tok, { amount: 50, reason: "Asked for it back", date: civilPlusDays(0) });
    await look(); if (f.status !== 201 || await seen("gave", "refunded")) return { left: await seen("gave", "refunded"), refund: f.body };
    return api("POST", `/refunds/${f.body.refundId}/undo`, tok, { reason: "Typed by mistake" }).then(r => r.status === 200 && r); });
  await quiet("a tag taken off and put back with Undo", "board", ["tagundo"], async () => {
    await api("POST", "/donors/bulk-tag", tok, { ids: [D("tagundo")], tag: "Board", remove: true }); await look(); if (await seen("board", "tagundo")) return false;
    return api("POST", "/donors/bulk-tag", tok, { ids: [D("tagundo")], tag: "Board", undo: true }); });
  let mergeId = null;
  await quiet("two records merged into one", "volunteers", ["kept"], async () => { const r = await api("POST", "/data-health/merge", tok, { keptId: D("kept"), mergedId: D("merged"), choices: {} }); mergeId = r.body.mergeId; return !!mergeId && r; });
  await quiet("that merge undone", "volunteers", ["merged"], async () => { const r = await api("POST", `/data-health/merges/${mergeId}/undo`, tok, {}); return r.status === 200 && r; });

  await quiet("two records of $50 merged into one of $100, in a group neither was in", "hundred", ["half"], async () => { if (await seen("hundred", "half")) return false; const r = await api("POST", "/data-health/merge", tok, { keptId: D("half"), mergedId: D("otherhalf"), choices: {} }); return !!r.body.mergeId && r; });

  // ── the hourly look never gets ahead of work that is still waiting ────────
  const held = async (id, starts, status) => {
    const ev = `ev_f265_${id}`;
    await q(`INSERT INTO events_outbox (id,org_id,type,payload,donor_ids,ready,relayed_at,created_by,created_by_name) VALUES ($1,$2,'donor.changed',$3::jsonb,$4,true,NOW(),'system:test','test')`,
      [ev, ORG, JSON.stringify({ door: "volunteer_hours", history: !starts, startsJourneys: starts }), [D(id)]]);
    await q(`INSERT INTO job_queue (id,name,org_id,key,payload,status,priority,run_after,round,max_attempts,created_by,created_by_name) VALUES ($1,'handler:afterChange',$2,$3,$4::jsonb,$5,9,NOW() + interval '1 hour',$6,5,'system:test','test')`,
      [`job_f265_${id}`, ORG, `ev:${ev}:afterChange`, JSON.stringify({ eventId: ev }), status, ev]);
    await q(`UPDATE donors SET person_types='["donor","volunteer"]'::jsonb WHERE id=$1`, [D(id)]);
  };
  await held("waiting", false, "waiting"); await held("stopped", false, "dead");
  const b4 = await all(); await look();
  const between = { n: await all(), waiting: await seen("helpers", "waiting"), stopped: await seen("helpers", "stopped") };
  await q(`UPDATE job_queue SET run_after=NOW() WHERE id='job_f265_waiting'`); await waitFor(async () => await seen("helpers", "waiting"), { timeout: 15000 }).catch(() => {}); await look();
  ok("§7 a file still waiting its turn: the look leaves its people alone, and they are not started after", between.n === b4 && between.waiting === 0 && await all() === b4 && await seen("helpers", "waiting") === 1, { b4, between, now: await all() });
  ok("§7 … and people from a file whose step gave up are marked, not started", between.stopped === 1);

  // ── a start that fails ────────────────────────────────────────────────────
  await q(`CREATE OR REPLACE FUNCTION f265_no() RETURNS trigger AS $f$ BEGIN IF NEW.donor_id='${D("stuck")}' THEN RAISE EXCEPTION 'f265 planted'; END IF; RETURN NEW; END $f$ LANGUAGE plpgsql`);
  await q(`CREATE TRIGGER f265_no BEFORE INSERT ON cultivation_plans FOR EACH ROW EXECUTE FUNCTION f265_no()`);
  try {
    await hours("stuck"); await settle(); await look();
    const during = { starts: await starts("volunteers", "stuck"), seen: await seen("volunteers", "stuck"), crossed: await crossed("volunteers", "stuck") };
    ok("§7 a start that fails leaves them not yet seen, so it is tried again", during.starts === "0" && during.seen === 0 && during.crossed === 0, during);
  } finally { await q(`DROP TRIGGER f265_no ON cultivation_plans`); await q(`DROP FUNCTION f265_no()`); }
  const job = `(SELECT j.id FROM job_queue j JOIN events_outbox e ON e.id=j.round WHERE e.org_id='${ORG}' AND j.name='handler:afterChange' AND e.donor_ids @> ARRAY['${D("stuck")}'])`;
  await q(`UPDATE job_queue SET run_after=NOW() WHERE status='waiting' AND id IN ${job}`);
  await waitFor(async () => await starts("volunteers", "stuck") === "1", { timeout: 15000 }).catch(() => {}); await settle();
  ok("§7 … and the next try starts them, once", await starts("volunteers", "stuck") === "1" && await seen("volunteers", "stuck") === 1 && await crossed("volunteers", "stuck") === 1, { starts: await starts("volunteers", "stuck"), seen: await seen("volunteers", "stuck") });
  await q(`DELETE FROM group_sweep_seen WHERE group_id=$1 AND donor_id=$2`, [G.volunteers, D("stuck")]);   // stopped between the start and the mark
  await q(`UPDATE job_queue SET status='waiting', attempts=0, run_after=NOW() WHERE id IN ${job}`); await settle(); await look();
  ok("§7 the same step run again by the queue starts nothing twice", await starts("volunteers", "stuck") === "1" && await seen("volunteers", "stuck") === 1);

  // ── a call logged starts; taking it off, or putting it back, doesn't ──────
  const marks2 = async () => (await q(`SELECT payload->>'startsJourneys' AS s FROM events_outbox WHERE org_id=$1 AND donor_ids @> ARRAY[$2] ORDER BY created_at`, [ORG, D("caller")])).map(r => r.s).join();
  const call = await api("POST", `/donors/${D("caller")}/interactions`, tok, { type: "call", note: "Said hello" });
  const gone = await api("DELETE", `/interactions/${call.body.id}`, tok), back = await api("POST", `/deleted-records/${gone.body.undoId}/restore`, tok, {});
  const many = await api("POST", "/touch-batches", tok, { ids: [D("caller")], title: "Holiday card", touchKind: "email" }), un = await api("POST", `/touch-batches/${many.body.batchId}/undo`, tok, {});
  ok("§7 a call logged may start a journey; deleting it, putting it back and undoing a batch may not", await marks2() === "true,false,false,true,false", { marks: await marks2(), call: call.status, gone: gone.body, back: back.status, many: many.body, un: un.status });

  // ── a meeting: booked by staff, put back by Undo, or read from a calendar ─
  const ME = require("../../server/donors/meetingEffects"), wasOn = ME.onChange, told = [];
  ME.onChange = (o, ids, opts) => told.push(!!(opts && opts.starts));
  try {
    const book = async (id, opts) => { await q(`INSERT INTO calendar_events (id,org_id,owner_user_id,provider,provider_event_id,title,starts_at,ends_at,person_ids,created_by,created_by_name) VALUES ($1,$2,'u_f265','steward',$1,'Coffee',NOW()+interval '3 days',NOW()+interval '73 hours',$3,'system:test','test')`, [`cal_f265_${id}`, ORG, [D("batch")]]); await ME.applyMeeting(`cal_f265_${id}`, opts); };
    await book("a", {}); await ME.revertMeeting("cal_f265_a"); await book("b", { starts: false });
  } finally { ME.onChange = wasOn; }
  ok("§7 a meeting staff book may start a journey; taking it off, or a calendar's first read, may not", told.join() === "true,false,false", told);
  // ── "Apply to people who already qualify" on a journey that starts on a group ──
  const qual = async (id, extra = "") => (await api("GET", `/journeys/${id}/qualifying?days=90${extra}`, tok)).body;
  const press = id => api("POST", `/journeys/${id}/apply`, tok, { allQualifying: true, days: 90 });
  const inIt = async id => (await q(`SELECT donor_id FROM cultivation_plans WHERE org_id=$1 AND template_id=$2 AND status='active' ORDER BY 1`, [ORG, id])).map(r => r.donor_id);
  const applyTo = async (label, groupId) => { const r = await api("POST", "/journeys", tok, { name: label, trigger: "joined_group", triggerFilters: { groupId }, enabled: true, steps: [{ label: "Call them", type: "follow_up", offsetDays: 2 }] }); return (r.body.journey || r.body).id; };
  const people = (await api("POST", "/groups", tok, { name: "F265 people", kind: "static" })).body, PG = people.id || (people.group || {}).id;
  for (const id of ["amy", "ben", "cal", "deb", "eve"]) await person(id, { deceased: id === "deb", dnc: id === "eve" });
  await person("fay"); await person("outside");
  for (const id of ["amy", "ben", "cal", "deb", "eve", "fay"]) await q(`INSERT INTO group_members (group_id,donor_id,org_id,added_by,added_by_name) VALUES ($1,$2,$3,'system:test','test')`, [PG, D(id), ORG]);
  await q(`UPDATE donors SET deleted_at=NOW() WHERE id=$1`, [D("fay")]);
  const AJ = await applyTo("Apply to a group", PG);
  await api("POST", `/journeys/${AJ}/apply`, tok, { donorIds: [D("cal")] });
  const count = await qual(AJ), none = await inIt(AJ);
  ok("§8 a group's journey counts the people in the group now, and counting puts nobody in", count.willJoin === 2 && (count.donorIds || []).sort().join() === [D("amy"), D("ben")].join() && none.join() === D("cal")
     && /They are in the group today/.test(count.window) && (count.alreadyIn || []).map(r => r.id).join() === D("cal"), { count, none });
  const [one, two] = await Promise.all([press(AJ), press(AJ)]); await settle();
  const rows = await q(`SELECT donor_id FROM cultivation_plans WHERE org_id=$1 AND template_id=$2`, [ORG, AJ]);
  ok("§8 pressed twice at once: exactly the people counted join, once each, and nobody deceased, not to be contacted or in the Trash",
     (await inIt(AJ)).join() === ["amy", "ben", "cal"].map(D).join() && rows.length === 3, { one: one.body, two: two.body, rows });
  const third = await press(AJ), after = await qual(AJ);
  ok("§8 a later press adds nobody", third.status === 400 && after.willJoin === 0 && (after.alreadyIn || []).length === 3 && (await q(`SELECT 1 FROM cultivation_plans WHERE org_id=$1 AND template_id=$2`, [ORG, AJ])).length === 3, { third: third.body, after: after.sentence });
  await q(`UPDATE cultivation_plans SET status='done' WHERE org_id=$1 AND template_id=$2 AND donor_id=$3`, [ORG, AJ, D("amy")]);
  const done = await qual(AJ);
  ok("§8 somebody who finished it isn't put through it again, and it says so", done.willJoin === 0 && /1 person has been in it before, and will not join again/.test(done.sentence), done.sentence);
  const RJ = await applyTo("Apply to a rule", G.board), before = await qual(RJ), put = await press(RJ); await settle();
  ok("§8 a group made by a rule: the count matches who joins", before.willJoin > 0 && put.body.started === before.willJoin && (await inIt(RJ)).join() === [...before.donorIds].sort().join(), { before: before.sentence, put: put.body.sentence });
  const SJ = await api("POST", "/journeys", tok, { name: "On a stage", trigger: "stage_change", enabled: true, steps: [{ label: "Call them", type: "follow_up", offsetDays: 2 }] }), sid = (SJ.body.journey || SJ.body).id;
  const cant = await qual(sid), tried = await press(sid);
  ok("§8 a start with no look-back says so in words, never a bare 0", cant.noLookBack === true && /can't look back for the start "Their stage changes"/.test(cant.sentence) && !/0 qualify|—/.test(cant.sentence) && tried.status === 400 && tried.body.message === cant.sentence, { cant, tried: tried.body });
  const J3 = await import("../../shared/mailboxLog.js").catch(() => ({}));
  ok("§7 mail: only somebody whose every new message is from the last two days may start", typeof J3.startsFromMail === "function"
     && J3.startsFromMail([civilPlusDays(0), civilPlusDays(-1)], civilPlusDays(0)) === true && J3.startsFromMail([civilPlusDays(0), civilPlusDays(-30)], civilPlusDays(0)) === false && J3.startsFromMail([civilPlusDays(-3)], civilPlusDays(0)) === false && J3.startsFromMail([], civilPlusDays(0)) === false);
}
module.exports = { fix265Checks };
