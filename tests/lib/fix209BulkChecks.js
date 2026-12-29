// tests/lib/fix209BulkChecks.js · FIX-209, its second part. A BULK PRESS THAT STEWARD STOPS PARTWAY KEEPS ITS UNDO.
//
//   thanks()   run by tests/comms1.test.js: Mark all as sent, its Undo, two presses at once, Mark not thanked
//   tasks()    run by tests/tasks2-thread.test.js: planning calls, and moving, reassigning and finishing tasks
//   marks()    run by tests/clientsafe1.test.js: marking many people as clients
//
// "Stopped" is a refusal from the database at the 60th write of a kind (a sequence counts them, so a rollback does not
// uncount), which leaves what a crash there leaves: whatever was committed before it.
//
// HOW IT GOES RED: on main, all of it. Planted here, one at a time:
//   · thankYouSent.js marks the draft last                                  (the stop, and two presses at once)
//   · thankYouUnsend.js out of its transaction                              (the Undo stopped at the 60th)
//   · bulk.js saves the old values only once the tasks have changed         (the move stopped at the 60th)
//   · planMany.js one transaction per person                                (the stop leaves 59 calls)
//   · putBack without asking whether the task still says what the press set (the task moved by hand)
"use strict";
const N = 200, AT = 60, LEFT = AT - 1;

async function org({ q, login, bcrypt }, tag) {
  const run = require("crypto").randomBytes(4).toString("hex"), ORG = `org_f209${tag}_${run}`, STOP = `f209${tag}_${run}`, U = `u_${ORG}`, email = `${ORG}@bulk.test`;
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,emails_enabled,timezone,timezone_confirmed_at,onboarded_at,created_at)
           VALUES ($1,'Bulk Presses (test)',$1,1,'active','team',true,'America/New_York',NOW(),NOW()-interval '200 days',NOW()-interval '200 days')`, [ORG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Ida Marsh','admin'), ($1||'2',$2,'2'||$3,$4,'Otto Venn','staff')`, [U, ORG, email, bcrypt.hashSync("loadtest1234", 4)]);
  await q(`INSERT INTO donors (id,org_id,name,email,person_types,created_by,created_by_name)
           SELECT 'd'||lpad(g::text,4,'0')||'_'||$1, $1, 'Person '||chr(65+g%26)||g, 'p'||g||'@'||$1||'.test', '["donor"]'::jsonb, 'system:test', 'Fixture' FROM generate_series(1,$2::int) g`, [ORG, N]);
  await q(`CREATE SEQUENCE ${STOP}_n`); await q(`CREATE TABLE ${STOP} (point text)`);
  await q(`CREATE FUNCTION ${STOP}() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN
             IF EXISTS (SELECT 1 FROM ${STOP} WHERE point = TG_ARGV[0]) AND nextval('${STOP}_n') = ${AT} THEN RAISE EXCEPTION 'stopped at %', TG_ARGV[0]; END IF;
             RETURN NEW; END $f$`);
  const on = [];
  return { ORG, U, token: await login(email, "loadtest1234"),
    point: async (p, table, event, when) => { on.push([p, table]); await q(`CREATE TRIGGER ${STOP}_${p} BEFORE ${event} ON ${table} FOR EACH ROW WHEN (NEW.org_id = '${ORG}' AND ${when}) EXECUTE FUNCTION ${STOP}('${p}')`); },
    stopAt: async p => { await q(`DELETE FROM ${STOP}`); await q(`ALTER SEQUENCE ${STOP}_n RESTART`); if (p) await q(`INSERT INTO ${STOP} VALUES ($1)`, [p]); },
    gone: async () => {
      for (const [p, t] of on) await q(`DROP TRIGGER IF EXISTS ${STOP}_${p} ON ${t}`);
      await q(`DROP FUNCTION IF EXISTS ${STOP}()`); await q(`DROP TABLE IF EXISTS ${STOP}`); await q(`DROP SEQUENCE IF EXISTS ${STOP}_n`);
    } };
}
const kit = ({ api, q }, o) => ({
  one: async (sql, ...a) => (await q(sql, [o.ORG, ...a]))[0].n,
  recent: async kind => (((await api("GET", "/recent-changes", o.token)).body || {}).rows || []).filter(r => r.kind === kind),
  press: (row) => (row ? api(row.undo.method || "POST", row.undo.path, o.token, row.undo.body || {}) : Promise.resolve({ status: 0, body: { sentence: "no Undo" } })),
});

async function thanks(t) {
  const { ok, api, q } = t, o = await org(t, "t"), { one, recent, press } = kit(t, o), tok = o.token;
  const day = t.civilToday();
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) SELECT 'g_'||id, org_id, id, 100, $2, 'cash', 'system:test', 'Fixture' FROM donors WHERE org_id=$1`, [o.ORG, day]);
  await q(`INSERT INTO thank_you_drafts (id,org_id,donor_id,gift_id,body,opened_at) SELECT 'ty_'||id, org_id, donor_id, id, 'Dear friend, thank you.', NOW() FROM gifts WHERE org_id=$1`, [o.ORG]);
  await q(`INSERT INTO tasks (id,org_id,title,due,priority,type,done,donor_id,source_gift_id,created_by,created_by_name,kind)
           SELECT 'tk_'||id, org_id, 'Send a thank-you', $2, 'medium', 'donor', 0, donor_id, id, 'system:workflow:instant_gift_thanks', 'Steward', 'thank' FROM gifts WHERE org_id=$1`, [o.ORG, day]);
  await o.point("line", "interactions", "INSERT", `NEW.metadata->>'via' = 'thank_you_queue_all'`);
  await o.point("back", "gifts", "UPDATE", `OLD.thanked_at IS NOT NULL AND NEW.thanked_at IS NULL`);
  await o.point("task", "tasks", "UPDATE", `OLD.done = 1 AND NEW.done = 0`);
  const all = () => api("POST", "/thank-yous/mark-all-sent", tok, {});
  // [gifts thanked, drafts marked sent, lines, most lines on one person, tasks closed]
  const look = async () => [await one(`SELECT COUNT(*)::int n FROM gifts WHERE org_id=$1 AND thanked_at IS NOT NULL`), await one(`SELECT COUNT(*)::int n FROM thank_you_drafts WHERE org_id=$1 AND sent_at IS NOT NULL`),
    await one(`SELECT COUNT(*)::int n FROM interactions WHERE org_id=$1 AND type='stewardship'`), await one(`SELECT COALESCE(MAX(c),0)::int n FROM (SELECT COUNT(*) c FROM interactions WHERE org_id=$1 AND type='stewardship' GROUP BY donor_id) x`),
    await one(`SELECT COUNT(*)::int n FROM tasks WHERE org_id=$1 AND source_gift_id IS NOT NULL AND done=1`)].join();
  const whole = n => [n, n, n, n ? 1 : 0, n].join();
  try {
    await o.stopAt("line");
    const cut = await all(), after = await look(), rows = await recent("thank_you_sent"), left = ((await api("GET", "/thank-yous", tok)).body.drafts || []).length;
    ok(`§16 Mark all as sent stopped at the ${AT}th: ${LEFT} are marked whole, the rest wait`, cut.status === 500 && after === whole(LEFT) && left === N - LEFT, { s: cut.status, after, left });
    ok("§16 …the answer says so, and Recent changes has their Undo", cut.body.sentence === `Marked ${LEFT} thank-yous sent. Then something went wrong. The list shows what's left, and Recent changes has Undo.` && rows.length === 1 && rows[0].sentence === `Marked ${LEFT} thank-yous sent.`, { b: cut.body, rows });
    await o.stopAt(null);
    const again = await all(), both = await look();
    ok("§16 …pressing again marks only what was left, one line each", again.body.sentence === `Marked ${N - LEFT} thank-yous sent.` && both === whole(N), { b: again.body, both });
    for (const r of await recent("thank_you_sent")) await press(r);
    ok("§16 …and the two Undos put every one back, its task with it", (await look()) === whole(0) && !(await recent("thank_you_sent")).length, await look());

    const two = await Promise.all([all(), all()]), dbl = await look();
    ok("§16 pressed twice at once: each thank-you is marked once and counted once", two.every(r => r.status === 200) && two[0].body.marked + two[1].body.marked === N && dbl === whole(N), { m: two.map(r => r.body.marked), dbl });

    // the Undo, stopped at the 60th gift, then at the 60th task: whoever went back went back whole, and pressing again carries on
    for (const [i, p] of ["back", "task"].entries()) {
      if (i) await all();
      const undoAll = async () => { const out = []; for (const r of await recent("thank_you_sent")) out.push(await press(r)); return out; };
      await o.stopAt(p);
      const stopped = await undoAll(), mid = await look();
      await o.stopAt(null);
      await undoAll();
      const end = await look();
      ok(`§16 an Undo stopped at the ${AT}th ${p === "back" ? "gift" : "task"} leaves whole ones, and pressing it again puts back the rest`, stopped.some(r => r.status === 500) && /^(\d+),\1,\1,1,\1$/.test(mid) && end === whole(0), { s: stopped.map(r => r.status), mid, end });
    }

    // one person's "I sent it" stopped at what it closes, then Mark not thanked stopped the same way: nothing, then all of it
    const [d] = await q(`SELECT id, gift_id FROM thank_you_drafts WHERE org_id=$1 ORDER BY id LIMIT 1`, [o.ORG]);
    const single = `f209s_${o.ORG.slice(-8)}`;
    await q(`CREATE FUNCTION ${single}() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'stopped'; END $f$`);
    const stopTask = on => q(on ? `CREATE TRIGGER ${single} BEFORE UPDATE ON tasks FOR EACH ROW WHEN (NEW.id = 'tk_${d.gift_id}') EXECUTE FUNCTION ${single}()` : `DROP TRIGGER IF EXISTS ${single} ON tasks`);
    try {
      await stopTask(true);
      const s1 = await api("POST", `/thank-yous/${d.id}/sent`, tok, {}), l1 = await look();
      await stopTask(false);
      const s2 = await api("POST", `/thank-yous/${d.id}/sent`, tok, {}), l2 = await look(), s3 = await api("POST", `/thank-yous/${d.id}/sent`, tok, {});
      ok("§16 \"I sent it\" on one is whole too: stopped, nothing; pressed again, all of it, once", s1.status === 500 && l1 === whole(0) && s2.status === 200 && l2 === whole(1) && s3.body.alreadySent === true && (await look()) === whole(1), { l1, l2 });
      await stopTask(true);
      const n1 = await api("POST", `/gifts/${d.gift_id}/not-thanked`, tok, {}), m1 = await look();
      await stopTask(false);
      const n2 = await api("POST", `/gifts/${d.gift_id}/not-thanked`, tok, {});
      ok("§16 Mark not thanked the same: stopped, it is still thanked; pressed again, it isn't", n1.status === 500 && m1 === whole(1) && n2.status === 200 && (await look()) === whole(0), { m1, end: await look() });

      // Steward's own approval of a thank-you writes the same three things: two at once mark it once
      const ap = await Promise.all([1, 2].map(() => api("POST", `/agent/waiting/thank_you/${d.id}/approve`, tok, {})));
      ok("§16 approving one twice at once marks it once", ap.every(r => r.status === 200) && ap.filter(r => r.body.alreadyDone).length === 1 && (await look()) === whole(1), { ap: ap.map(r => [r.status, r.body]), l: await look() });
      // …and what Steward's approval wrote is taken back whole by either way back
      const nt = await api("POST", `/gifts/${d.gift_id}/not-thanked`, tok, {}), b1 = await look();
      await api("POST", `/agent/waiting/thank_you/${d.id}/approve`, tok, {});
      const us = await api("POST", `/thank-yous/${d.id}/unsent`, tok, {}), b2 = await look();
      ok("§16 a thank-you approved through Steward comes back whole, by Mark not thanked and by Undo", nt.status === 200 && b1 === whole(0) && us.status === 200 && b2 === whole(0), { b1, us: us.status, b2 });
    } finally { await stopTask(false); await q(`DROP FUNCTION IF EXISTS ${single}()`); }

    // a batch marked over a long time: its hour counts from its last one, as Recent changes says
    const slow = await all();
    await q(`UPDATE thank_you_drafts SET sent_at = sent_at - interval '70 minutes' WHERE org_id=$1 AND sent_batch_id IS NOT NULL AND id IN (SELECT id FROM thank_you_drafts WHERE org_id=$1 AND sent_batch_id=$2 ORDER BY id LIMIT 5)`, [o.ORG, slow.body.batchId]);
    const [row] = await recent("thank_you_sent"), ub = await press(row);
    ok("§16 an Undo Recent changes still offers puts back the whole batch, its first ones too", ub.status === 200 && ub.body.back === slow.body.marked && slow.body.marked === N, { ub: ub.body, m: slow.body.marked });
  } finally { await o.gone(); }
}

async function tasks(t) {
  const { ok, api, q } = t, o = await org(t, "k"), { one, recent, press } = kit(t, o), tok = o.token, D = "2027-03-01";
  const ids = (await q(`SELECT id FROM donors WHERE org_id=$1 ORDER BY id`, [o.ORG])).map(r => r.id), calls = () => one(`SELECT COUNT(*)::int n FROM threads WHERE org_id=$1 AND closed_at IS NULL`);
  const plan = (donorIds, label = "Call") => api("POST", "/threads/plan", tok, { donorIds, label, due: D });
  await o.point("step", "threads", "INSERT", "TRUE");
  await o.point("due", "tasks", "UPDATE", `NEW.due IS DISTINCT FROM OLD.due AND NEW.thread_id IS NULL`);
  await o.point("done", "tasks", "UPDATE", `NEW.done = 1 AND OLD.done = 0`);
  try {
    // ── Planning calls ──
    await o.stopAt("step");
    const cut = await plan(ids), n0 = await calls(), r0 = await recent("effect_calls");
    ok(`§8 planning ${N} calls stopped at the ${AT}th plans none, and says nothing about steps already open`, cut.status === 500 && n0 === 0 && !r0.length && !cut.body.details, { s: cut.status, n0, r0, b: cut.body.skipped });
    await o.stopAt(null);
    const all = await plan(ids), [rc] = await recent("effect_calls");
    ok("§8 …pressed again plans them all, and Recent changes has the Undo", all.status === 201 && (await calls()) === N && all.body.sentence === `Planned ${N} calls.` && rc && rc.sentence === `Planned ${N} calls.` && rc.undo.path === all.body.undo.path, { b: all.body.sentence, rc });
    await q(`UPDATE threads SET created_at = NOW() - interval '9 days' WHERE org_id=$1`, [o.ORG]);
    const [kept] = await q(`SELECT id FROM threads WHERE org_id=$1 ORDER BY donor_id LIMIT 1`, [o.ORG]);
    await api("PUT", `/threads/${kept.id}`, tok, { label: "Call about the gala", due: "2027-03-09" });
    const un = await press(rc), un2 = await press(rc);
    ok("§8 …nine days later it takes back every step still as planned, and leaves the one she changed", un.status === 200 && un.body.sentence === `Took back ${N - 1} planned calls; 1 already done or changed stays.` && (await calls()) === 1 && !(await recent("effect_calls")).length, un.body);
    ok("§8 …and pressing it again changes nothing and says so", un2.status === 409 && un2.body.sentence === "Those were already taken back." && (await calls()) === 1, un2.body);
    const mix = await plan([...ids.slice(0, 5), ids[0], "d_nobody"], "Send an update"), have = (await q(`SELECT donor_id FROM threads WHERE id=$1`, [kept.id]))[0].donor_id;
    const open5 = ids.slice(0, 5).includes(have) ? 1 : 0;
    ok("§8 only somebody who has an open step is counted as having one", mix.body.planned === 5 - open5 && mix.body.alreadyOpen === open5 && mix.body.sentence === `Planned ${5 - open5} follow-ups${open5 ? "; 1 already had an open step and kept it" : ""}; 1 is no longer on file.`, mix.body);
    const race = await Promise.all([plan(ids.slice(20, 60)), plan([...ids.slice(20, 60)].reverse())]), rows2 = await recent("effect_calls");
    ok("§8 two presses at once plan each person once, and each counts only its own", race.every(r => r.status === 201) && race[0].body.planned + race[1].body.planned === 40 && race.every(r => (r.body.details.planned || []).every(p => p.threadId)), race.map(r => [r.status, r.body.sentence]));
    const old = await api("POST", "/report-people/calls/undo", tok, { threadIds: race.flatMap(r => (r.body.details.planned || []).map(p => p.threadId)) });
    ok("§8 a tab opened before this build still takes back what it planned", old.status === 200 && old.body.removed === 40, { old: old.body, rows2: rows2.length });
    await q(`DELETE FROM threads WHERE org_id=$1`, [o.ORG]); await q(`DELETE FROM tasks WHERE org_id=$1`, [o.ORG]);

    // somebody who sees only their own people gets the same Undo, for their own people only
    await q(`UPDATE users SET sees='assigned' WHERE id=$1`, [o.U + "2"]);
    await q(`UPDATE donors SET assigned_to=$2, assigned_to_name='Otto Venn' WHERE id = ANY($1)`, [ids.slice(0, 3), o.U + "2"]);
    const otto = await t.login("2" + `${o.ORG}@bulk.test`, "loadtest1234");
    const mine = await api("POST", "/threads/plan", otto, { donorIds: ids.slice(0, 3), label: "Call", due: D }), theirs = await plan(ids.slice(5, 7));
    const wrong = await api("POST", "/report-people/calls/undo", otto, { threadIds: theirs.body.details.planned.map(p => p.threadId) }), right = await api("POST", mine.body.undo.path, otto, mine.body.undo.body);
    ok("§8 somebody who sees only their own people can undo their plan, and nobody else's", mine.status === 201 && right.status === 200 && right.body.removed === 3 && !(wrong.body.removed > 0) && (await calls()) === 2, { mine: mine.status, wrong: wrong.body, right: right.body });
    // …nor by naming an admin's saved press: calls and tasks, with an id of their own beside it
    const aids = ids.slice(5, 7).map(x => `tk_a_${x}`);
    await q(`INSERT INTO tasks (id,org_id,title,due,priority,type,done,donor_id,created_by,created_by_name) SELECT 'tk_a_'||id, org_id, 'Check in', '2027-01-15', 'medium', 'donor', 0, id, 'system:test', 'Fixture' FROM donors WHERE id = ANY($1)`, [ids.slice(0, 7)]);
    const am = await api("POST", "/tasks/bulk", tok, { ids: aids, action: "move", due: D });
    const sc = await api("POST", theirs.body.undo.path, otto, theirs.body.undo.body), st0 = await api("POST", "/tasks/bulk", otto, { ids: [`tk_a_${ids[0]}`], action: "restore", batchId: am.body.undo.body.batchId });
    const still = await one(`SELECT COUNT(*)::int n FROM tasks WHERE org_id=$1 AND due=$2 AND id = ANY($3)`, D, aids), c2 = await calls();
    const ac = await api("POST", theirs.body.undo.path, tok, theirs.body.undo.body), at0 = await api("POST", am.body.undo.path, tok, am.body.undo.body);
    ok("§8 …and an admin's saved press is the admin's to undo: somebody else changes nothing, and the admin's own Undo still works", sc.status === 404 && st0.status === 404 && still === 2 && c2 === 2 && ac.body.removed === 2 && at0.status === 200 && at0.body.changed.length === 2, { sc: [sc.status, sc.body], st0: [st0.status, st0.body], still, c2, ac: ac.body, at0: at0.body });
    await q(`DELETE FROM tasks WHERE id LIKE 'tk_a_%' AND org_id=$1`, [o.ORG]);
    await q(`UPDATE users SET sees='everyone' WHERE id=$1`, [o.U + "2"]);

    // a next step's own task moves and comes back through the step; one already done keeps its day and is never said to have moved
    const st = await plan(ids.slice(8, 12)), sT = (await q(`SELECT t.id, t.thread_id FROM tasks t JOIN threads h ON h.id=t.thread_id WHERE t.org_id=$1 AND h.id = ANY($2) ORDER BY t.id`, [o.ORG, st.body.details.planned.map(p => p.threadId)]));
    const list4 = sT.map(x => x.id), dues = () => q(`SELECT h.due_date, t.due FROM tasks t JOIN threads h ON h.id=t.thread_id WHERE t.id = ANY($1) ORDER BY t.id`, [list4]).then(r => r.map(x => `${x.due_date}|${x.due}`).join(" "));
    await api("POST", "/tasks/bulk", tok, { ids: [list4[3]], action: "done" });
    const was4 = await dues(), mv = await api("POST", "/tasks/bulk", tok, { ids: list4, action: "move", due: "2027-05-05" }), mid4 = await dues();
    await api("POST", "/tasks/bulk", tok, { ids: [list4[0]], action: "done" });
    const [bl] = (await recent("effect_tasks_bulk")).filter(r => /^Moved 3 tasks/.test(r.sentence)), bk = await press(bl);
    ok("§8 next steps move and come back through the step; a finished one keeps its day, and is counted as staying", list4.length === 4 && mv.body.sentence === "Moved 3 tasks to May 5, 2027." && mv.body.skipped.length === 1 && (mid4.match(/2027-05-05\|2027-05-05/g) || []).length === 3
      && bk.body.sentence === "Put back 2 tasks. 1 was changed since and stays as it is." && (await dues()).split(" ").filter((x, i) => x === was4.split(" ")[i]).length === 3, { mv: mv.body, mid4, bk: bk.body, end: await dues() });
    for (const r of await recent("effect_tasks_bulk")) await press(r);
    await q(`DELETE FROM threads WHERE org_id=$1`, [o.ORG]); await q(`DELETE FROM tasks WHERE org_id=$1`, [o.ORG]);

    // ── Many tasks ──
    const T = ids.map(d => `tk_${d}`), day = "2027-01-15";
    await q(`INSERT INTO tasks (id,org_id,title,due,priority,type,done,donor_id,created_by,created_by_name) SELECT 'tk_'||id, org_id, 'Check in', $2, 'medium', 'donor', 0, id, 'system:test', 'Fixture' FROM donors WHERE org_id=$1`, [o.ORG, day]);
    const bulk = (action, extra = {}, list = T) => api("POST", "/tasks/bulk", tok, { ids: list, action, ...extra });
    const at = d => one(`SELECT COUNT(*)::int n FROM tasks WHERE org_id=$1 AND due=$2`, d), doneN = () => one(`SELECT COUNT(*)::int n FROM tasks WHERE org_id=$1 AND done=1`);
    await o.stopAt("due");
    const mc = await bulk("move", { due: D }), moved = await at(D), [ml] = await recent("effect_tasks_bulk");
    await o.stopAt(null);
    ok(`§8 moving ${N} tasks stopped at the ${AT}th keeps its Undo, and its line says it started`, mc.status === 500 && moved === LEFT && ml && ml.sentence === `Started moving ${N} tasks to Mar 1, 2027.`, { s: mc.status, moved, ml });
    const m2 = await bulk("move", { due: D }), lines = await recent("effect_tasks_bulk");
    ok("§8 …pressed again it moves only the rest", m2.body.sentence === `Moved ${N - LEFT} tasks to Mar 1, 2027.` && lines.length === 2 && (await at(D)) === N, { b: m2.body.sentence, l: lines.map(x => x.sentence) });
    for (const l of lines) await press(l);
    ok("§8 …and the two Undos put every date back", (await at(day)) === N && !(await recent("effect_tasks_bulk")).length, await at(day));

    const m3 = await bulk("move", { due: D }, T.slice(0, 60)), [l3] = await recent("effect_tasks_bulk");
    await api("PATCH", `/tasks/${T[3]}`, tok, { due: "2027-04-04" }); await q(`DELETE FROM tasks WHERE id=$1`, [T[4]]);
    const u3 = await press(l3), u4 = await press(l3);
    ok("§8 Undo leaves a task somebody changed since, and says how many", m3.status === 200 && u3.body.sentence === "Put back 58 tasks. 2 were changed since and stay as they are." && u3.body.stayed === 2 && (await at("2027-04-04")) === 1 && (await at(D)) === 0, u3.body);
    ok("§8 …and pressed again it changes nothing", u4.status === 409 && u4.body.sentence === "Those tasks were already put back.", u4.body);
    const same = await bulk("move", { due: day }, T.slice(10, 13));
    ok("§8 a move to the day they already have changes nothing and leaves no line", same.status === 200 && !same.body.changed.length && !same.body.undo && !(await recent("effect_tasks_bulk")).length, same.body);

    await q(`UPDATE tasks SET assigned_to=$2, assigned_to_name='Ida Marsh', reassign_note='Knows the family' WHERE id=$1`, [T[10], o.U]);
    const ra = await bulk("reassign", { assignedTo: o.U + "2" }, T.slice(10, 13)), [rl] = await recent("effect_tasks_bulk"), ru = await press(rl);
    const own = await q(`SELECT assigned_to, reassign_note FROM tasks WHERE id = ANY($1) ORDER BY id`, [T.slice(10, 13)]);
    ok("§8 reassigning says who, and its Undo puts back each owner and note", ra.body.sentence === "Reassigned 3 tasks to Otto Venn." && rl && rl.sentence === ra.body.sentence && ru.status === 200 && own[0].assigned_to === o.U && own[0].reassign_note === "Knows the family" && !own[1].assigned_to, { ra: ra.body.sentence, ru: ru.body, own });

    await q(`UPDATE tasks SET done=1, completed_at=NOW() WHERE id=$1`, [T[20]]);   // done before the press: never opened by its Undo
    await o.stopAt("done");
    const dc = await bulk("done"), dn = await doneN(), [dl] = await recent("effect_tasks_bulk");
    await o.stopAt(null);
    const du = await press(dl);
    ok(`§8 finishing them stopped at the ${AT}th: Undo opens the ${LEFT} it finished, and no other`, dc.status === 500 && dn === LEFT + 1 && dl && /^Started marking \d+ tasks done\.$/.test(dl.sentence) && du.body.sentence === `Put back ${LEFT} tasks.` && (await doneN()) === 1, { dn, dl, du: du.body, end: await doneN() });
    const df = await bulk("done", {}, T.slice(30, 33)), [dr] = await recent("effect_tasks_bulk"), dv = await Promise.all([press(dr), press(dr)]);
    ok("§8 …and finished whole, two Undos at once open each again once", df.body.sentence === "Marked 3 tasks done." && dr.sentence === df.body.sentence && dv.every(r => [200, 409].includes(r.status)) && (await doneN()) === 1, { df: df.body.sentence, dv: dv.map(r => r.body.sentence) });
  } finally { await o.gone(); }
}

// Marking many people as clients: the marks and the list its Undo reads are saved together (run by tests/clientsafe1.test.js).
async function marks(t) {
  const { ok, api, q } = t, o = await org(t, "c"), { one } = kit(t, o), tok = o.token;
  const ids = (await q(`SELECT id FROM donors WHERE org_id=$1 ORDER BY id`, [o.ORG])).map(r => r.id), clients = () => one(`SELECT COUNT(*)::int n FROM donors WHERE org_id=$1 AND is_client IS TRUE`);
  const mark = () => api("POST", "/privacy/clients/mark", tok, { donorIds: ids, apply: true }), stop = `f209m_${o.ORG.slice(-8)}`;
  await q(`CREATE FUNCTION ${stop}() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'stopped'; END $f$`);
  await q(`CREATE TRIGGER ${stop} BEFORE INSERT ON client_marks FOR EACH ROW WHEN (NEW.org_id = '${o.ORG}') EXECUTE FUNCTION ${stop}()`);
  try {
    const cut = await mark(), n0 = await clients();
    await q(`DROP TRIGGER ${stop} ON client_marks`);
    const two = await Promise.all([mark(), mark()]), n1 = await clients();
    ok("FIX-209 marking many people as clients is saved with its Undo or not at all, and two presses count each person once", cut.status === 500 && n0 === 0 && n1 === N && two[0].body.marked + two[1].body.marked === N, { s: cut.status, n0, n1, two: two.map(r => r.body.marked) });
    for (const r of two) await api("POST", `/privacy/marks/${r.body.markId}/undo`, tok, {});
    ok("FIX-209 …and the Undo unmarks them all", (await clients()) === 0, await clients());
  } finally { await q(`DROP FUNCTION IF EXISTS ${stop}() CASCADE`); await o.gone(); }
}

module.exports = { thanks, tasks, marks };
