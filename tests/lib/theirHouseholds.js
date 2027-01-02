// tests/lib/theirHouseholds.js · FIX-232, run by tests/access2-portfolio.test.js as §9.
//
// One rule, read on every surface: a household is theirs only when everybody in it is. Otherwise their person reads
// exactly as somebody in no household. Four fixtures, people and amounts found nowhere else in the suite:
//   colleague  their person, in a household with a colleague's
//   nobody's   their person, in a household with somebody nobody owns, marked do-not-ask
//   spouse     their person, linked as a spouse to a colleague's, no household
//   whole      two of theirs in one household: it still shows everything
//
// Watched go red: ownHouseholds answering for every household → 9a, 9b, 9c, 9d; taskSql without its household line → 9d;
// keptFor answering with everybody named → 9e; a stored answer read without asking who it counted → 9b; the rhythm, a kept question, a link, a save or a person's tasks read without
// who is asking → 9a, 9e, 9f.
"use strict";
const PAIRS = {
  col:   { mine: ["d_acc2h_bo", "Bo Zzfernley"], other: ["d_acc2h_harriet", "Harriet Zzcolwood"], hh: ["h_acc2h_col", "The Zzcolwood household"], amt: 4111.17,
    marks: ["zzcolwood", "harriet", "h_acc2h_col", "4111.17", "4,111", "411117", "4186.17", "4,186", "418617", "4286.17", "4,286", "428617"] },
  loose: { mine: ["d_acc2h_cam", "Cam Zzbrackley"], other: ["d_acc2h_ursula", "Ursula Zzloosley"], hh: ["h_acc2h_loose", "The Zzloosley household"], amt: 5222.27, hold: true,
    marks: ["zzloosley", "ursula", "h_acc2h_loose", "5222.27", "5,222", "522227", "5297.27", "5,297", "529727", "5397.27", "5,397", "539727"] },
  link:  { mine: ["d_acc2h_dee", "Dee Zzmossley"], other: ["d_acc2h_edgar", "Edgar Zzlinkwood"], hh: null, amt: 6333.37,
    marks: ["zzlinkwood", "edgar", "d_acc2h_edgar", "6333.37", "6,333", "633337", "6408.37", "6,408", "640837", "6508.37", "6,508", "650837"] },
};
const WHOLE = { mine: ["d_acc2h_gus", "Gus Zzwholly"], other: ["d_acc2h_nell", "Nell Zzwholly"], hh: ["h_acc2h_whole", "The Zzwholly household"], amt: 7444.47 };

async function wipe(q, ORG) {
  for (const t of ["gift_soft_credits", "portfolio_members", "portfolio_lists", "opportunities"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
}

async function run({ ok, q, api, ORG, U, tok, reads, civilDay }) {
  const day = civilDay(), ago = n => new Date(Date.parse(day + "T12:00:00Z") - n * 864e5).toISOString().slice(0, 10);
  const port = U.port[0], admin = U.admin[0];
  await wipe(q, ORG);
  await q(`UPDATE orgs SET created_at = NOW() - interval '3 years' WHERE id=$1`, [ORG]);   // so a gift of twelve days ago still waits for its thank-you
  const person = (p, owner) => q(`INSERT INTO donors (id,org_id,name,email,status,stage,total_giving,gift_count,assigned_to,assigned_to_name,address,city,state,zip,created_by,created_by_name,created_at)
    VALUES ($1,$2,$3,$4,'active','cultivate',0,0,$5,$6,'12 Fern Lane','Troy','NY','12180','system:test','test',NOW() - interval '3 years')`, [p[0], ORG, p[1], p[0] + "@example.org", owner, owner && "Acc2 owner"]);
  const gift = (id, who, amt, d) => q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type) VALUES ($1,$2,$3,$4,$5,'cash')`, [id, ORG, who, amt, d]);
  const task = (id, title, { donor = null, hh = null, to = admin, by = "system:test" }) => q(`INSERT INTO tasks (id,org_id,title,due,donor_id,household_id,assigned_to,done,assigned_to_name,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,0,'Acc2 owner',$8)`, [id, ORG, title, day, donor, hh, to, by]);
  for (const [k, s] of [...Object.entries(PAIRS), ["whole", WHOLE]]) {
    await person(s.mine, port);
    await person(s.other, k === "whole" ? port : k === "loose" ? null : admin);
    if (s.hh) {
      await q(`INSERT INTO households (id,org_id,name,primary_donor_id,joint_acknowledgment) VALUES ($1,$2,$3,$4,true)`, [s.hh[0], ORG, s.hh[1], s.other[0]]);
      await q(`UPDATE donors SET household_id=$1 WHERE id = ANY($2)`, [s.hh[0], [s.mine[0], s.other[0]]]);
    } else await q(`INSERT INTO donor_relationships (id,org_id,donor_id_a,donor_id_b,relationship_type) VALUES ($1,$2,$3,$4,'spouse')`, [`r_acc2h_${k}`, ORG, s.mine[0], s.other[0]]);
    await gift(`g_acc2h_${k}_m`, s.mine[0], 100, ago(900));
    for (const [i, n] of [940, 850, 760, 670, 580, 490, 400].entries()) await gift(`g_acc2h_${k}_r${i}_m`, s.mine[0], 25, ago(n));   // so they have a rhythm of their own, and it is late
    await gift(`g_acc2h_${k}_o`, s.other[0], s.amt, ago(12));
    await gift(`g_acc2h_${k}_o2`, s.other[0], 75, ago(420));
    if (s.hold) await q(`UPDATE donors SET do_not_solicit=true WHERE id=$1`, [s.other[0]]);
    await q(`INSERT INTO opportunities (id,org_id,donor_id,name,target_amount,proposal_stage,status) VALUES ($1,$2,$3,'Roof',$4,'asked','open')`, [`o_acc2h_${k}`, ORG, s.other[0], s.amt]);
  }
  // Credit both ways, and a gift in memory of their person.
  await q(`INSERT INTO gift_soft_credits (id,org_id,gift_id,donor_id,amount,role) VALUES ('sc_acc2h_1',$1,'g_acc2h_col_o',$2,50,'other'), ('sc_acc2h_2',$1,'g_acc2h_col_m',$3,50,'other')`, [ORG, PAIRS.col.mine[0], PAIRS.col.other[0]]);
  await q(`UPDATE gifts SET tribute_type='honor', tribute_donor_id=$1, tribute_name=$2 WHERE id='g_acc2h_loose_o2'`, [PAIRS.loose.mine[0], PAIRS.loose.mine[1]]);
  await q(`UPDATE donors d SET total_giving=(SELECT COALESCE(SUM(amount),0) FROM gifts g WHERE g.donor_id=d.id), gift_count=(SELECT COUNT(*) FROM gifts g WHERE g.donor_id=d.id), last_gift_date=(SELECT MAX(date) FROM gifts g WHERE g.donor_id=d.id),
    first_gift_date=(SELECT MIN(date) FROM gifts g WHERE g.donor_id=d.id) WHERE org_id=$1 AND id LIKE 'd_acc2h_%'`, [ORG]);
  await q(`UPDATE gifts SET acknowledgement_sent=1, acknowledgement_sent_at=NOW() WHERE org_id=$1 AND id LIKE 'g_acc2h_%_m'`, [ORG]).catch(() => q(`UPDATE gifts SET acknowledgement_sent=true, acknowledgement_sent_at=NOW() WHERE org_id=$1 AND id LIKE 'g_acc2h_%_m'`, [ORG]));
  await q(`INSERT INTO portfolio_lists (id,org_id,name,created_by,created_by_name) VALUES ('pfl_acc2h',$1,'Top 100','system:test','test')`, [ORG]);
  await q(`INSERT INTO portfolio_members (id,org_id,list_id,household_id,donor_id,rank,created_by,created_by_name) VALUES ('pfm_acc2h_1',$1,'pfl_acc2h',$2,NULL,1,'system:test','test'), ('pfm_acc2h_2',$1,'pfl_acc2h',$3,NULL,2,'system:test','test'), ('pfm_acc2h_3',$1,'pfl_acc2h',NULL,$4,3,'system:test','test')`,
    [ORG, PAIRS.col.hh[0], WHOLE.hh[0], PAIRS.link.mine[0]]);

  const says = (text, s) => { const t = String(text || "").toLowerCase(); return s.marks.filter(m => t.includes(m)); };
  const all = Object.values(PAIRS);
  const fill = (path, s) => path.replace(/^\/gifts\/:id/, "/gifts/" + s.gift).replace(/^\/tasks\/:id/, "/tasks/x").replace(/^\/households\/:id/, "/households/" + (s.hh ? s.hh[0] : "x"))
    .replace(/:(id|donorId|personId)\b/, s.mine[0]).replace(/:\w+(\([^)]*\))?\??/g, "x");
  for (const [k, s] of Object.entries(PAIRS)) s.gift = `g_acc2h_${k}_m`;
  const about = reads.filter(r => /:/.test(r.path)), lists = reads.filter(r => !/:/.test(r.path));

  // ── 9a · EVERY READ ───────────────────────────────────────────────────────
  const said = [];
  const look = async (label, url, whose) => {
    const r = await api("GET", url, tok.port);
    if (r.status >= 500) said.push(`${label} → ${r.status}`);
    const l = whose.flatMap(s => says(r.text, s));
    if (l.length) said.push(`${label} → ${l.join(",")}`);
    return r;
  };
  await q(`UPDATE users SET can_major_gifts=true WHERE id=$1`, [port]);
  for (const s of all) for (const r of about) await look(`GET ${r.path} (${s.mine[1]})`, fill(r.path, s), all);
  for (const r of lists) await look(`GET ${r.path}`, r.path, all);
  for (const u of ["/donors?households=1&limit=200", "/donors/export/csv?households=1", "/donors/export/csv?households=1&purpose=mail&collapse=household", "/tasks?scope=all", "/home/bundle?p=%2Fthreads&p=%2Ftasks&p=%2Fdonors%2Fcounts"]) await look("GET " + u, u, all);
  ok(`§9a none of ${reads.length} open reads says anything of a household that isn't theirs`, !said.length, said.slice(0, 40));
  const words = [];
  for (const base of ["/search?q=", "/donors?search=", "/donors/pick?q="]) for (const s of all) for (const w of [s.other[1].split(" ")[1], s.other[1].split(" ")[0]]) {
    const r = await api("GET", base + encodeURIComponent(w), tok.port);
    if (all.some(x => (r.text || "").includes(x.mine[0]) || (r.text || "").includes(x.other[0]))) words.push(base + w);
  }
  ok("§9a a name that isn't theirs to see finds nobody, through a household either", !words.length, words);

  // ── 9b · EXACTLY AS SOMEBODY IN NO HOUSEHOLD ──────────────────────────────
  const steady = t => String(t || "").replace(/"[a-zA-Z_]*(at|At|now|ms|took|token|nonce|url|Url|URL|version|etag|updated_at)":("[^"]*"|\d+)/g, "").replace(/(exp|sig|token|e|s)=[A-Za-z0-9._%-]+|\(D:\d+Z\)|\/ID \[[^\]]*\]/g, "");
  // The status line says when their scores are still being worked out, so both readings wait for the queue: never a fixed time.
  const drained = [];
  const seenAs = async s => { drained.push((await require("./drainQueue").drainQueue(q, { orgId: ORG, scores: true, timeout: 120000 })).drained); const out = {}; for (const r of about) out[r.path] = steady((await api("GET", fill(r.path, s), tok.port)).text); return out; };
  const differs = [];
  // Nothing held at home, so there is nothing to protect: a thank-you or a do-not-ask there keeps an ask quiet (9e).
  const calm = on => q(`UPDATE donors SET do_not_solicit=$2 WHERE id=$1`, [PAIRS.loose.other[0], !on]).then(() => q(`UPDATE gifts SET acknowledgement_sent=$2 WHERE org_id=$1 AND id ~ '^g_acc2h_.*_o2?$'`, [ORG, on])).then(() => q(`UPDATE opportunities SET status=$2, proposal_stage=$3 WHERE org_id=$1`, [ORG, on ? "declined" : "open", on ? "declined" : "asked"]));
  await calm(true);
  for (const s of [PAIRS.col, PAIRS.loose]) {
    const inOne = await seenAs(s);
    await q(`UPDATE donors SET household_id=NULL WHERE id=$1`, [s.mine[0]]);
    const inNone = await seenAs(s);
    await q(`UPDATE donors SET household_id=$1 WHERE id=$2`, [s.hh[0], s.mine[0]]);
    for (const p of Object.keys(inOne)) if (inOne[p] !== inNone[p]) { let i = 0; while (inOne[p][i] === inNone[p][i]) i++; differs.push(`GET ${p} (${s.mine[1]}): ${inOne[p].slice(Math.max(0, i - 60), i + 90)} ≠ ${inNone[p].slice(Math.max(0, i - 60), i + 90)}`); }
  }
  ok(`§9b on ${about.length} reads their person reads exactly as somebody in no household`, !differs.length && drained.every(Boolean), [drained, ...differs.slice(0, 20)]);

  // ── 9b · THE DONORS LIST, AND WHAT WAS WORKED OUT BEFORE A HOUSEHOLD CHANGED ──
  const DL = require("../../server/donors/donorList");
  const cells = DL.FIELDS.filter(f => f.cell).map(f => f.key);
  const picks = DL.FIELDS.filter(f => f.filter && Array.isArray(f.options)).flatMap(f => f.options.map(o => ({ field: f.key, op: f.filter[0].op, value: o.value })))
    .concat(DL.FIELDS.filter(f => f.filter && f.filter.some(o => o.op === "yes")).map(f => ({ field: f.key, op: "yes" })));
  const onList = async s => {
    const page = [];
    for (let i = 0; i < cells.length; i += 30) page.push(steady(JSON.stringify(((await api("GET", `/donors?limit=500&cols=${cells.slice(i, i + 30)}`, tok.port)).body.donors || []).find(d => d.id === s.mine[0]) || null)));
    const hits = [];
    for (const c of picks) { const r = await api("GET", `/donors?limit=500&where=${encodeURIComponent(JSON.stringify({ join: "and", conditions: [c] }))}`, tok.port); if (r.status !== 200) hits.push(`${c.field} ${r.status}`); else if (r.body.donors.some(d => d.id === s.mine[0])) hits.push(`${c.field}=${c.value || "yes"}`); }
    return { page, hits };
  };
  const D9 = require("../../server/insights/insightsData"), stored = async (s, want) => {   // today's stored answer, once it is the one worked out from `want` people
    for (let i = 0, n = 0; ; i++) { const r = (await D9.insightsForPeople(ORG, civilDay(), [s.mine[0]])).result; n = ((r && r.unitOf(s.mine[0])) || { ids: [] }).ids.length; if (n === want || i > 60) return n; await new Promise(f => setTimeout(f, 250)); }
  };
  const apartAt = (a, b) => { const x = JSON.stringify(a), y = JSON.stringify(b); let i = 0; while (x[i] === y[i]) i++; return `${x.slice(Math.max(0, i - 90), i + 90)} ≠ ${y.slice(Math.max(0, i - 90), i + 90)}`; };
  const lists9 = [], old = [], built = [];
  for (const s of [PAIRS.col, PAIRS.loose]) {
    await q(`UPDATE donors SET updated_at=NOW() WHERE id=$1`, [s.mine[0]]);   // so today's answer is worked out again, with the household in it
    built.push(await stored(s, 2));
    const inOne = await onList(s);
    await q(`UPDATE donors SET household_id=NULL WHERE id=$1`, [s.mine[0]]);
    built.push(await stored(s, 2));
    const inOld = await onList(s);   // out of the household, and today's answer still the one worked out before
    for (const r of about) { const t = (await api("GET", fill(r.path, s), tok.port)).text; if (says(t, s).length) old.push(`GET ${r.path}: ${says(t, s)}`); }
    await q(`UPDATE donors SET updated_at=NOW() WHERE id=$1`, [s.mine[0]]);
    built.push(await stored(s, 1));
    const inNone = await onList(s);
    await q(`UPDATE donors SET household_id=$1 WHERE id=$2`, [s.hh[0], s.mine[0]]);
    for (const [k, x] of Object.entries({ inOne, inOld })) if (JSON.stringify(x) !== JSON.stringify(inNone)) lists9.push(`${s.mine[1]} ${k}: ${apartAt(x, inNone)}`);
  }
  await calm(false);
  await q(`UPDATE donors SET updated_at=NOW() WHERE id = ANY($1)`, [[PAIRS.col.mine[0], PAIRS.loose.mine[0]]]);
  ok(`§9b the Donors list, in ${cells.length} columns and ${picks.length} filters, has their person as somebody in no household`, !lists9.length && built.join() === "2,2,1,2,2,1", { built, lists9 });
  ok("§9b an answer worked out before a household changed isn't read either", !old.length, old);

  const rhythm = async () => (((await api("GET", `/donors/${PAIRS.link.mine[0]}/rail`, tok.port)).body || {}).rhythm);
  const linked = await rhythm();
  await q(`UPDATE donor_relationships SET relationship_type='family' WHERE id='r_acc2h_link'`);
  const unlinked = await rhythm();
  await q(`UPDATE donor_relationships SET relationship_type='spouse' WHERE id='r_acc2h_link'`);
  ok("§9b their giving rhythm is their own, late, as somebody with no link", !!linked && linked.late === true && !linked.through && JSON.stringify(linked) === JSON.stringify(unlinked), [linked, unlinked]);

  // ── 9c · LISTS, THE FILE, THE TOP 100; AND A WHOLE HOUSEHOLD ──────────────
  const door = [];
  for (const s of [PAIRS.col, PAIRS.loose]) for (const [m, p, b] of [["GET", ""], ["PUT", "", { name: "Renamed" }], ["DELETE", ""]]) { const r = await api(m, `/households/${s.hh[0]}${p}`, tok.port, b); if (r.status !== 404) door.push([m, s.hh[0], r.status]); }
  ok("§9c a household is theirs only when everybody in it is", !door.length, door);
  const whole = await api("GET", `/households/${WHOLE.hh[0]}`, tok.port), wp = await api("GET", `/donors/${WHOLE.mine[0]}`, tok.port);
  ok("§9c one that is all theirs opens, with everybody in it", whole.status === 200 && whole.text.includes(WHOLE.other[1]) && wp.text.includes(WHOLE.hh[0]), whole.status);
  const together = await api("GET", "/donors?households=1&limit=200", tok.port);
  ok("§9c the list with households together shows the whole one, and their other people as themselves", together.text.includes(WHOLE.hh[1]) && all.every(s => together.text.includes(s.mine[1])), together.status);
  const file = await api("GET", "/donors/export/csv?households=1", tok.port);
  ok("§9c so does the file", file.status === 200 && file.text.includes(WHOLE.hh[1]) && all.every(s => file.text.includes(s.mine[1])), file.status);
  const top = await api("GET", "/top100", tok.port), topA = await api("GET", "/top100", tok.admin);
  ok("§9c the Top 100 holds a household's place for whoever the household is for", top.status === 200 && top.body.rows.map(r => r.key).join() === [WHOLE.hh[0], PAIRS.link.mine[0]].join() && topA.body.rows.length === 3,
    [top.status, top.body && (top.body.rows || []).map(r => r.key), topA.body && (topA.body.rows || []).length]);
  await q(`UPDATE users SET can_major_gifts=false WHERE id=$1`, [port]);
  const adm = await api("GET", `/donors/${PAIRS.col.mine[0]}/soft-credit`, tok.admin), admT = await api("GET", "/donors?households=1&limit=200", tok.admin);
  ok("§9c an admin still sees every household", says(adm.text, PAIRS.col).length > 0 && all.filter(s => s.hh).every(s => admT.text.includes(s.hh[1])), [adm.text.slice(0, 300), all.filter(s => s.hh).map(s => admT.text.includes(s.hh[1]))]);

  // ── 9d · TASKS: A PERSON'S, A HOUSEHOLD'S, BOTH, NEITHER ──────────────────
  const C = PAIRS.col, W = WHOLE;
  const T = [   // [id, theirs, what it hangs on]
    ["t_acc2h_hh", false, { hh: C.hh[0], to: port }], ["t_acc2h_hhby", false, { hh: C.hh[0], by: port }], ["t_acc2h_both", false, { donor: C.mine[0], hh: C.hh[0], to: port }],
    ["t_acc2h_person", false, { donor: C.other[0], to: port }], ["t_acc2h_none", false, {}],
    ["t_acc2h_whh", true, { hh: W.hh[0] }], ["t_acc2h_wboth", true, { donor: W.mine[0], hh: W.hh[0] }], ["t_acc2h_mine", true, { donor: C.mine[0] }],
    ["t_acc2h_to", true, { to: port }], ["t_acc2h_by", true, { by: port }]];
  for (const [id, , on] of T) await task(id, "zztask " + id, on);
  const no = T.filter(t => !t[1]).map(t => t[0]), yes = T.filter(t => t[1]).map(t => t[0]);
  const rows = async () => JSON.stringify(await q(`SELECT id, title, due, done, voided_at, assigned_to, household_id, donor_id, notes FROM tasks WHERE id = ANY($1) ORDER BY id`, [no]));
  const had = await rows(), openTo = [];
  for (const u of ["/tasks", "/tasks?scope=all", "/threads", `/search?q=zztask`]) { const t = (await api("GET", u, tok.port)).text; for (const id of no) if (new RegExp(`${id}"`).test(t)) openTo.push(`${u} ${id}`); }
  const every = (await api("GET", "/tasks?scope=all", tok.port)).text, short = yes.filter(id => !every.includes(`${id}"`));
  for (const id of no) for (const [m, p, b] of [["GET", ""], ["PUT", "", { title: "changed" }], ["PATCH", "", { title: "changed" }], ["POST", "/snooze", { until: ago(-9) }], ["POST", "/complete", {}], ["GET", "/thank"], ["POST", "/email", {}],
    ["PATCH", "/due", { due: ago(-9) }], ["DELETE", ""]]) { const r = await api(m, `/tasks/${id}${p}`, tok.port, b); if (r.status !== 404) openTo.push(`${m} /tasks/${id}${p} → ${r.status}`); }
  for (const action of ["complete", "delete", "due", "assign"]) { const r = await api("POST", "/tasks/bulk", tok.port, { ids: [no[0], yes[0]], action, due: ago(-9), assignedTo: port }); if (r.status !== 404) openTo.push(`bulk ${action} → ${r.status}`); }
  for (const b of [{ title: "zztask new", household_id: C.hh[0] }, { title: "zztask new", donor_id: C.other[0] }]) { const r = await api("POST", "/tasks", tok.port, b); if (r.status !== 404) openTo.push(`POST /tasks → ${r.status}`); }
  const move = await api("PUT", `/tasks/t_acc2h_by`, tok.port, { household_id: C.hh[0] }); if (move.status !== 404) openTo.push(`moved to a household → ${move.status}`);
  ok("§9d a task is theirs when its person and its household are, and one about neither when it is assigned to them or they made it", !openTo.length && !short.length, { openTo: openTo.slice(0, 30), short });
  ok("§9d the others are as they were", had === await rows());
  const own = await api("GET", `/donors/${C.mine[0]}/tasks`, tok.port), ownA = await api("GET", `/donors/${C.mine[0]}/tasks`, tok.admin);
  const { query } = require("../../db"), [u] = await query("SELECT * FROM users WHERE id=?", [port]);
  await q(`UPDATE tasks SET due=$2 WHERE id=$1`, ["t_acc2h_both", ago(30)]);
  const script = JSON.stringify(await require("../../routes/atlasMore").facts(ORG, C.mine[0], { userId: port, orgId: ORG, role: u.role, portfolio: { sees: u.sees } }));
  await q(`UPDATE tasks SET due=$2 WHERE id=$1`, ["t_acc2h_both", day]);
  ok("§9d a person's own tasks, and a call script's facts, are the same tasks", own.text.includes('t_acc2h_mine"') && !own.text.includes("t_acc2h_both") && ownA.text.includes("t_acc2h_both") && script.includes("zztask") && !script.includes("t_acc2h_both"), [own.status, script.slice(0, 600)]);
  const doors = []; for (const id of yes) { const g = await api("GET", `/tasks/${id}`, tok.port), p = await api("PUT", `/tasks/${id}`, tok.port, { title: "zztask " + id + " again", due: day }); if (g.status !== 200 || p.status !== 200) doors.push([id, g.status, p.status]); }
  ok("§9d and theirs open and change", !doors.length, doors);
  const counts = (await api("GET", "/tasks/counts?scope=all", tok.port)).body || {}, listed = (await api("GET", "/tasks?scope=all", tok.port)).body;
  const n = (Array.isArray(listed) ? listed : listed.tasks || listed.list || []).filter(t => !t.done && !t.voided_at).length;
  ok("§9d the counts count what the list lists", [counts.all, counts.everyone, counts.open, counts.total].filter(x => x !== undefined).some(x => Number(x && x.open !== undefined ? x.open : x) === n), { counts, n });
  // A repeating task they made comes back to them. A gift and a note with no person on them are nobody's.
  const rep = await api("POST", "/tasks", tok.port, { title: "zztask weekly", due: day, recur: { every: "week" } });
  const repDone = await api("POST", `/tasks/${(rep.body || {}).id}/complete`, tok.port, {}), next = (await q(`SELECT id FROM tasks WHERE recur_parent_id=$1`, [(rep.body || {}).id]))[0] || {};
  ok("§9d a repeating task of theirs comes back to their list", repDone.status === 200 && next.id && (await api("GET", "/tasks?scope=all", tok.port)).text.includes(`${next.id}"`), [rep.status, rep.body, repDone.status, next]);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ('g_acc2h_none',$1,NULL,41,$2,'one_time','system:test','test')`, [ORG, day]);
  await q(`INSERT INTO interactions (id,org_id,donor_id,type,date,note) VALUES ('i_acc2h_none',$1,NULL,'note',$2,'zznone')`, [ORG, day]);
  const loose = []; for (const u of ["/gifts/g_acc2h_none", "/interactions/i_acc2h_none"]) for (const m of ["GET", "PUT", "DELETE"]) { const r = await api(m, u, tok.port, m === "PUT" ? { note: "x" } : undefined); if (r.status !== 404) loose.push(`${m} ${u} → ${r.status}`); }
  ok("§9d a gift or a note with no person on it is nobody's", !loose.length, loose);
  const MB = require("../../server/mail/morningBrief");
  const [org] = await query("SELECT * FROM orgs WHERE id=?", [ORG]);
  const mail = JSON.stringify(await MB.composeFor(org, u, day, null));
  ok("§9d the morning email lists the same tasks", yes.some(id => mail.includes(id)) && !no.some(id => new RegExp(`${id}"`).test(mail)) && !all.some(s => says(mail, s).length), { listed: [...new Set(mail.match(/t_acc2h_[a-z]+/g))], says: all.flatMap(s => says(mail, s)) });

  // ── 9e · AN ANSWER, THEN AND LATER ────────────────────────────────────────
  const ask = async (t, text, more = {}) => { const r = await api("POST", "/atlas", t, { text, ...more }), rq = (r.body && r.body.request) || {}; return { id: rq.id, text: (rq.lines || []).map(l => l.line + " " + JSON.stringify(l.answer || {})).join(" | "), lines: rq.lines || [], status: r.status }; };
  const toldNow = [];
  for (const s of all) for (const text of ["Brief me on " + s.mine[1], "Tell me about " + s.mine[1], `What's ${s.mine[1]}'s household giving?`, `Who is in ${s.mine[1]}'s household?`, `Draft a thank you to ${s.mine[1]}`]) {
    const a = await ask(tok.port, text), l = says(a.text, s); if (l.length || a.status >= 500) toldNow.push([text, l, a.status]);
  }
  ok("§9e Steward's answers about their person keep to what they may see", !toldNow.length, toldNow);
  const b = await ask(tok.port, "Brief me on " + PAIRS.col.mine[1]);
  ok("§9e and still brief them on their own person", b.lines.some(l => l.kind === "answer") && b.text.includes("Nothing is due now. When you are next in touch, share some news or thank them."), b.text.slice(0, 500));
  const D = PAIRS.link, first = await ask(tok.port, "Tell me about " + D.mine[1]);
  const conv = async t => (await api("GET", "/atlas/conversation", t)).body.requests || [];
  const before = await conv(tok.port);
  await q(`UPDATE donors SET assigned_to=$1 WHERE id=$2`, [admin, D.mine[0]]);
  const after = await conv(tok.port), follow = [];
  for (const text of ["how much did they give in total?", "tell me more", "draft them a thank you"]) { const f = await ask(tok.port, text, { followsId: first.id }); if (f.text.includes(D.mine[1]) || f.text.includes("$275") || f.status >= 500) follow.push([text, f.text.slice(0, 200)]); }
  const doorNow = await api("GET", `/atlas/${first.id}`, tok.port), bell = await api("GET", "/atlas/activity", tok.port);
  ok("§9e a conversation about somebody given to a colleague starts empty, and its request is not found", JSON.stringify(before).includes(D.mine[1]) && !after.length && doorNow.status === 404 && !bell.text.includes(first.id), [before.length, after.length, doorNow.status]);
  ok("§9e a follow-up question reads only people who are theirs now", !follow.length, follow);
  await q(`UPDATE donors SET assigned_to=$1 WHERE id=$2`, [port, D.mine[0]]);
  ok("§9e given back, it is there again", JSON.stringify(await conv(tok.port)).includes(D.mine[1]) || (await api("GET", `/atlas/${first.id}`, tok.port)).status === 200);
  await q(`UPDATE voice_memos SET read = read - 'took' WHERE id=$1`, [first.id]);
  ok("§9e a request kept before lines carried what they took isn't shown to them", (await api("GET", `/atlas/${first.id}`, tok.port)).status === 404 && (await api("GET", `/atlas/${first.id}`, tok.admin)).status === 200);
  const af = await ask(tok.admin, "Tell me about " + PAIRS.col.mine[1]), af2 = await ask(tok.admin, "how much did they give in total?", { followsId: af.id });
  ok("§9e an admin's conversation and follow-up are as they were", (await conv(tok.admin)).length > 0 && af2.text.includes("$275"), af2.text.slice(0, 200));
  // A question asked back, "Which Cam?": its choices are people who are theirs now.
  const L = PAIRS.loose, two = ["d_acc2h_cam2", "Cam Zzbirchall"], give = (id, to) => q(`UPDATE donors SET assigned_to=$1 WHERE id=$2`, [to, id]);
  await person(two, port); await gift("g_acc2h_cam2_m", two[0], 30, ago(500)); await q(`UPDATE donors SET total_giving=30, gift_count=1 WHERE id=$1`, [two[0]]);
  const which = await ask(tok.port, "Brief me on Cam"), places = [`/atlas/${which.id}`, "/atlas/conversation"];
  const seen = async t => { const out = []; for (const p of places) { const r = await api("GET", p, t); out.push(r.status >= 500 ? "500" : [L.mine, two].map(x => (r.text.includes(x[1]) || r.text.includes(`"${x[0]}"`) ? 1 : 0)).join("")); } return out.join(); };
  const both = await seen(tok.port); await give(L.mine[0], admin);
  const asked = async () => ((await api("GET", "/atlas/activity", tok.port)).text.match(new RegExp(`"q_${which.id}".*?"line":"([^"]*)`)) || [])[1] || "";
  const one = await seen(tok.port), oneB = await asked(), oneQ = ((await api("GET", `/atlas/${which.id}`, tok.port)).body.request || {}).questions; await give(two[0], admin);
  const none = await seen(tok.port), waits = await asked(); await give(L.mine[0], port); await give(two[0], port);
  ok("§9e a question asked back offers only people who are theirs now, and waits for nobody when none is left", both === "11,11" && one === "01,01" && oneQ.length === 1 && oneQ[0].sentence === `Did you mean ${two[1]}?` && oneB.startsWith(`Did you mean ${two[1]}?`) && none === "00,00" && !waits && await seen(tok.port) === both, { both, one, oneB, oneQ, none, waits });

  // ── 9f · PUT TOGETHER, AND SAVED ──────────────────────────────────────────
  const eve = ["d_acc2h_eve", "Eve Zzalder"], fay = ["d_acc2h_fay", "Fay Zzaspen"], K = PAIRS.col, no1 = `${K.mine[1]} can't be grouped from your account. An admin can do it.`;
  await person(eve, port); await person(fay, port);
  const link = (a, c, relationshipType, t = tok.port) => api("POST", `/donors/${a}/relationships`, t, { relatedDonorId: c, relationshipType });
  const homes = async () => Object.fromEntries((await q(`SELECT id, household_id FROM donors WHERE org_id=$1 AND id LIKE 'd_acc2h_%' ORDER BY id`, [ORG])).map(d => [d.id, d.household_id]));
  const links = async () => (await q(`SELECT COUNT(*)::int AS n FROM donor_relationships WHERE org_id=$1`, [ORG]))[0].n;
  const h0 = await homes(), l0 = await links(), refused = [await api("POST", "/households", tok.port, { memberIds: [K.mine[0], eve[0]] })];
  for (const type of ["spouse", "partner", "household"]) refused.push(await link(eve[0], K.mine[0], type), await link(K.mine[0], eve[0], type));
  const kept = l0 === await links(), fam = await link(eve[0], K.mine[0], "family");
  for (const type of ["spouse", "partner", "household"]) refused.push(await api("PUT", `/donor-relationships/${fam.body.id}`, tok.port, { relationshipType: type }));
  ok("§9f a link that groups two people is refused as the household is, in the same words", refused.every(r => r.status === 400 && r.body.error === no1) && kept && fam.status === 201 && JSON.stringify(h0) === JSON.stringify(await homes())
    && (await q(`SELECT relationship_type AS t FROM donor_relationships WHERE id=$1`, [fam.body.id]))[0].t === "family", refused.map(r => [r.status, r.body && r.body.error]));
  const pair = await link(eve[0], fay[0], "spouse"), h1 = await homes(), theirsNow = h1[eve[0]];
  ok("§9f theirs groups the two they linked and nobody else", pair.status === 201 && !!theirsNow && h1[fay[0]] === theirsNow && Object.keys(h1).every(id => [eve[0], fay[0]].includes(id) || h1[id] === h0[id]) && (await api("GET", `/donors/${PAIRS.link.other[0]}`, tok.port)).status === 404, h1);
  const saved = [];
  for (const s of [PAIRS.col, PAIRS.loose, WHOLE]) {
    const p = await api("PUT", `/donors/${s.mine[0]}`, tok.port, { name: s.mine[1], email: s.mine[0] + "@example.org" }), gb = { amount: 46, date: day, type: "check", idempotencyKey: "k_" + s.mine[0] };
    const g = await api("POST", `/donors/${s.mine[0]}/gifts`, tok.port, gb), again = await api("POST", `/donors/${s.mine[0]}/gifts`, tok.port, gb);
    for (const [r, d] of [[p, p.body], [g, g.body.donor], [again, again.body.donor]]) if (r.status >= 300 || !d || (d.household_id || null) !== (s === WHOLE ? s.hh[0] : null)) saved.push([s.mine[1], r.status, d && d.household_id]);
  }
  ok("§9f what a save answers with is what the page reads", !saved.length, saved);
  await wipe(q, ORG);
}
module.exports = { run, wipe, PAIRS, WHOLE };
