// tests/lib/fix181Checks.js · FIX-181. A YES TO AN EMAIL FOR A GROUP COVERS THE PEOPLE THE GROUP HAD THEN.
// Run by tests/fix135-admin-yes.test.js (§18 to §24, the server) and tests/fix154-stays-with-group.test.js (§9, the screens).
//
// HOW IT GOES RED: on main §18, §20, §22, §23 and §24 fail. §25, and part of §20 and §24, are the review's: 14 red before them. Planted, each seen red: says() not following the group inside a group
// (§18), the scheduled send reading its list a second time (§21), and an admin's change keeping an answer that already didn't
// match (§20).
"use strict";

async function server({ ok, api, q, wait, MAIL, mk, post, put, act, row, approved, due, waits, goes, jobs, ORG, D, T, tokens, run }) {
  const { admin, staff, staffHere, adminHere, homeAdmin } = tokens;
  const name = n => `${n} ${run}`;
  const seg = id => ({ mode: "audience", audienceId: id });
  const group = async (n, x) => (await api("POST", "/groups", admin, { name: name(n), ...x })).body;
  const byHand = async (n, who) => { const g = await group(n, { kind: "static" }); await api("POST", `/groups/${g.id}/members`, admin, { donorIds: who.map(D) }); return g; };
  const byRule = (n, rules) => group(n, { kind: "dynamic", rules });
  const email = (n, id, x = {}) => approved(n, { segment: seg(id), scheduledAt: T, ...x });
  const add = (tok, g, ...who) => api("POST", `/groups/${g.id}/members`, tok, { donorIds: who.map(D) });
  const out = (tok, g, ...who) => api("POST", `/groups/${g.id}/members/remove`, tok, { donorIds: who.map(D) });
  const AGAIN = n => `${n} needs an admin's approval again, because you changed who gets it.`;
  const clear = () => q(`UPDATE campaigns SET status='draft', approved_at=NULL WHERE org_id=$1 AND status IN ('scheduled','awaiting_approval','draft')`, [ORG]);
  const kept = async id => (await q(`SELECT said FROM campaign_yes_people WHERE campaign_id=$1`, [id]))[0];
  const report = city => ({ entity: "people", columns: ["name"], filter: { op: "and", rules: [{ field: "city", cmp: "contains", value: city }] } });
  await q(`UPDATE donors SET city = CASE WHEN id=$1 THEN 'Bath' WHEN id=$2 THEN 'Dover' END WHERE org_id=$3`, [D("ada"), D("bo"), ORG]);
  await clear();

  console.log("\n§18 a change to the group by anybody else waits for an admin, and they are told");
  const savedAudience = async n => (await api("POST", "/audiences", admin, { name: name(n), mode: "byStage", stages: ["lapsed"] })).body;
  await q(`UPDATE donors SET stage='lapsed' WHERE id=$1`, [D("ada")]);
  const inStep = async n => { const r = (await api("POST", "/saved-reports", staff, { name: name(n), definition: report("Bath"), shared: true })).body;
    const g = (await api("POST", "/report-people/group", staff, { spec: { kind: "saved", id: r.id, label: n }, keep: "in_step" })).body; return { id: g.groupId, report: r.id }; };
  const CHANGES = [
    ["people added by hand", () => byHand("h1", ["ada"]), g => add(staff, g, "bo", "cy")],
    ["…by somebody who is an admin elsewhere", () => byHand("h2", ["ada"]), g => add(staffHere, g, "bo")],
    ["one person for another", () => byHand("h3", ["ada", "bo"]), async g => { const r = await out(staff, g, "bo"); ok("§18 (the first half says nothing about an email)", !r.body.waits && !/approval/.test(r.body.sentence), r.body); return add(staff, g, "cy"); }],
    ["the last person out", () => byHand("h4", ["ada"]), g => out(staff, g, "ada")],
    ["the rule", () => byRule("r1", { city: "Bath" }), g => api("PATCH", `/groups/${g.id}`, staff, { rules: { role: "donor" } }), "waits"],
    ["a saved audience", () => savedAudience("a1"), a => api("PATCH", `/audiences/${a.id}`, staff, { mode: "everyone" }), "waits"],
    ["a refresh from its report", async () => { const g = await group("ref", { kind: "static", fromReport: "lybunt" }); await add(admin, g, "ada"); return g; }, g => api("POST", `/groups/${g.id}/refresh-from-report`, staff, {})],
    ["the saved report it keeps up with", () => inStep("rep1"), g => api("PUT", `/saved-reports/${g.report}`, staff, { definition: report("Dover") }), "waits"],
    ["that report deleted", () => inStep("rep2"), g => api("DELETE", `/saved-reports/${g.report}`, staff)],
    ["the report no longer shared", async () => { const g = await inStep("rep3"); await q(`UPDATE audiences SET rules = jsonb_set(rules, '{report}', to_jsonb(regexp_replace(rules->>'report', '"by":"[^"]*"', '"by":"wren${run}"'))) WHERE id=$1`, [g.id]); return g; },
      g => api("PUT", `/saved-reports/${g.report}`, staff, { shared: false }), "waits"],
  ];
  let nth = 0;
  for (const [, make, change, where = "sentence"] of CHANGES) {
    const what = `change ${++nth}`, n = "s18 " + what, g = await make(), c = await email(n, g.id), r = await change(g);
    ok(`§18 ${what}: they are told which email waits`, r.status === 200 && String(r.body[where] || "").endsWith(AGAIN(n)), [r.status, r.body]);
    await waits(`§18 ${what}`, c.id);
  }
  // A group inside the group: named by its rule, and by a line of its filter. Two levels down, too.
  const line = id => ({ where: JSON.stringify({ join: "and", conditions: [{ field: "group", op: "is", value: id }] }) });
  for (const [what, wrap] of [["its rule", id => ({ groupId: id })], ["its filter", line]]) {
    const inner = await byRule("in " + what, { city: "Bath" }), hand = await byHand("in hand " + what, ["ada"]);
    const outer = await byRule("out " + what, wrap(inner.id)), top = await byRule("top " + what, wrap((await byRule("mid " + what, { groupId: hand.id })).id));
    const a = await email(`s18 in ${what}`, outer.id), b = await email(`s18 two down ${what}`, top.id);
    ok(`§18 (${what}: the groups are read through)`, (await api("GET", `/campaigns/${a.id}/who`, admin)).body.count === 1 && (await api("GET", `/campaigns/${b.id}/who`, admin)).body.count === 1);
    const r = await api("PATCH", `/groups/${inner.id}`, staff, { rules: { role: "donor" } }), r2 = await add(staff, hand, "bo");
    ok(`§18 a group inside, by ${what}: told`, r.body.waits === AGAIN(`s18 in ${what}`) && r2.body.waits === AGAIN(`s18 two down ${what}`), [r.body.waits, r2.body.waits]);
    await waits(`§18 a group inside, by ${what}`, a.id); await waits(`§18 two groups down, by ${what}`, b.id);
  }
  // Three emails for one group, one of them approved with no time.
  { const g = await byHand("three", ["ada"]), a = await email("s18 one", g.id), b = await email("s18 two", g.id), c = await approved("s18 no time", { segment: seg(g.id) }), other = await email("s18 another group", (await byHand("other", ["bo"])).id);
    const was = await row(c.id), r = await add(staff, g, "cy"), now = await row(c.id);
    ok("§18 three emails: the number, not the names", r.body.sentence === `1 person added to ${g.name}. 3 emails need an admin's approval again, because you changed who gets them.`, r.body);
    ok("§18 one approved with no time waits too", was.status === "draft" && !!was.approved_at && now.status === "awaiting_approval" && !now.approved_at && now.subject === was.subject && now.segment === was.segment, now);
    ok("§18 and an email for another group is as it was", (await row(other.id)).status === "scheduled" && [a, b].length === 2 && (await row(a.id)).status === "awaiting_approval" && (await row(b.id)).status === "awaiting_approval");
    const back = await out(staff, g, "cy"); ok("§18 putting the group back leaves them waiting, and doesn't say otherwise", !back.body.waits && !/schedul/i.test(back.body.sentence) && (await row(a.id)).status === "awaiting_approval", back.body);
    await clear(); }

  console.log("\n§19 what keeps the yes");
  await q(`UPDATE donors SET city='Bath' WHERE id=$1`, [D("ada")]);
  { const g = await byHand("keeps", ["ada", "bo"]), c = await email("s19 name", g.id);
    const r = [await api("PATCH", `/groups/${g.id}`, staff, { name: name("keeps on"), description: "new words" }), await api("POST", `/groups/${g.id}/pin`, staff, { pinned: true }), await add(staff, g, "ada")];
    ok("§19 a new name, a description, a pin, somebody already in it: nothing is said", r.every(x => x.status === 200 && !x.body.waits), r.map(x => x.body)); await goes("§19 a new name", c.id, "ada,bo"); }
  { const g = await byHand("fewer", ["ada", "bo"]), c = await email("s19 fewer", g.id); await out(staff, g, "bo"); await goes("§19 one of two taken out", c.id, "ada"); }
  { const g = await byHand("out and in", ["ada", "bo"]), c = await email("s19 out and in", g.id); await out(staff, g, "bo"); await add(staff, g, "bo"); await goes("§19 taken out and put back", c.id, "ada,bo"); }
  for (const [who, tok] of [["an admin", admin], ["an admin here", adminHere]]) { const g = await byHand("adm " + who, ["ada"]), c = await email("s19 " + who, g.id), r = await add(tok, g, "bo");
    ok(`§19 ${who}'s own change says nothing more`, r.body.sentence === `1 person added to ${g.name}.` && !r.body.waits, r.body); await goes(`§19 ${who}'s own change`, c.id, "ada,bo"); }
  { const g = await byRule("own record", { city: "Bath" }), c = await email("s19 own record", g.id); await q(`UPDATE donors SET city='Bath' WHERE id=$1`, [D("bo")]); await goes("§19 a person who comes to fit the same rule", c.id, "ada,bo"); await q(`UPDATE donors SET city='Dover' WHERE id=$1`, [D("bo")]); }
  { const g = await byHand("before", ["ada"]), c = await email("s19 before", g.id); await q(`DELETE FROM campaign_yes_people WHERE campaign_id=$1`, [c.id]); await add(staff, g, "bo"); await goes("§19 one scheduled before Steward kept this goes as it did", c.id, "ada,bo"); }
  { const g = await byHand("saved again", ["ada"]), c = await email("s19 saved again", g.id); await q(`DELETE FROM campaign_yes_people WHERE campaign_id=$1`, [c.id]);
    await put(admin, c.id, mk("s19 saved again", { segment: seg(g.id), scheduledAt: T, status: "scheduled" })); await add(staff, g, "bo"); await waits("§19 …and an admin's next save fills it in", c.id); }
  // Two records of one person become one. A merge keeps the newer record's address, so the twin is an hour newer:
  // saved one after the other, both can land in one millisecond, and then the kept record's own address wins.
  for (const undo of [false, true]) {
    const twin = `twin${undo ? 2 : 1}`, kin = "kin" + twin; for (const who of [kin, twin]) await q(`INSERT INTO donors (id,org_id,name,email,stage,person_types,total_giving,gift_count,created_by,created_by_name,updated_at) VALUES ($1,$2,'Eve Marlow',$3,'active','["donor"]'::jsonb,0,0,'system:test','test',NOW() - $4 * INTERVAL '1 hour')`, [D(who), ORG, `${who}-${run}@fix135.invalid`, who === kin ? 1 : 0]);
    const g = await byHand(twin, [twin]), c = await email("s19 " + twin, g.id), m = await api("POST", "/data-health/merge", admin, { keptId: D(kin), mergedId: D(twin) });
    const people = async () => Object.values((await kept(c.id)).said.people)[0].slice().sort();
    ok(`§19 (${twin}: merged, and the yes knows both)`, m.status === 201 && JSON.stringify(await people()) === JSON.stringify([D(kin), D(twin)].sort()), [m.status, m.body, await people()]);
    if (undo) { const u = await api("POST", `/data-health/merges/${m.body.mergeId}/undo`, admin, {}); ok("§19 (undone: only the one approved)", u.status === 200 && JSON.stringify(await people()) === JSON.stringify([D(twin)]), [u.status, u.body, await people()]); }
    await goes(`§19 two records of one person merged${undo ? ", and split again" : ""}`, c.id, twin); }
  await clear();

  console.log("\n§20 the send asks once more, whichever way the group changed");
  const held = async (label, c) => {
    const before = await row(c.id), r = await due(c.id), now = await row(c.id);
    const said = await q(`SELECT summary, user_id, user_name FROM fin_audit_log WHERE org_id=$1 AND entity_id=$2 AND summary LIKE '%go, because%'`, [ORG, c.id]);
    ok(`${label}: nobody is mailed, and it waits with its time`, before.status === "scheduled" && r.n === 0 && now.status === "awaiting_approval" && !now.approved_at && !!now.scheduled_at, { before: before.status, r, now: now.status });
    ok(`${label}: one line says so, in Steward's own name, naming no donor`, said.length === 1 && said[0].summary === `${c.name} didn't go, because who gets it changed after it was approved.` && /^system:/.test(said[0].user_id) && !/Ada|Bo |Cy /.test(JSON.stringify(said)), said);
  };
  const write = async (g, who, before) => { const id = `aw_${run}_${Math.random().toString(16).slice(2)}`; await q(`INSERT INTO agent_writes (id,org_id,tool,entity_table,entity_id,before_row) VALUES ($1,$2,$3,'group_members',$4,$5::jsonb)`, [id, ORG, before ? "remove_from_group" : "add_to_group", `${g.id}:${D(who)}`, before ? JSON.stringify(before) : null]); return api("POST", `/agent/writes/${id}/undo`, staff, {}); };
  { const g = await byHand("card", ["ada"]), c = await email("s20 card", g.id); const u = await write(g, "bo", { added_by: "u", added_by_name: "n" }); ok("§20 change A: told which email waits", u.status === 200 && u.body.sentence === "Undone. " + AGAIN("s20 card"), u.body); await waits("§20 change A", c.id); }
  { const g = await byHand("card2", ["ada"]), c = await email("s20 card2", g.id); const u = await write(g, "ada", null); ok("§20 change B", u.status === 200 && u.body.sentence === "Undone. " + AGAIN("s20 card2"), u.body); await waits("§20 change B", c.id); }
  { const m = (await api("POST", "/report-people/mailing", staff, { spec: { kind: "builder", label: "s20", def: report("Bath") } })).body, c = await email("s20 report", m.groupId), b = (await q(`SELECT id FROM report_action_batches WHERE org_id=$1 AND made->>'groupId'=$2`, [ORG, m.groupId]))[0];
    const u = await api("POST", `/report-people/batches/${b && b.id}/undo`, staff, {}); ok("§20 (the Undo ran)", u.status === 200, u.body); await held("§20 way 3", c); }
  { const g = await byHand("setup", ["ada"]), c = await email("s20 setup", g.id), ar = `ar_${run}`, sr = `sr_${run}`;
    await q(`INSERT INTO agent_runs (id,org_id,status) VALUES ($1,$2,'done')`, [ar, ORG]); await q(`INSERT INTO agent_writes (id,org_id,run_id,tool,entity_table,entity_id) VALUES ($1,$2,$3,'make_group','audiences',$4)`, ["aws" + run, ORG, ar, g.id]);
    await q(`INSERT INTO setup_runs (id,org_id,agent_run_id,status,created_by,created_by_name) VALUES ($1,$2,$3,'done','system:test','test')`, [sr, ORG, ar]);
    const u = await api("POST", `/setup/runs/${sr}/undo`, admin, {}); ok("§20 (the Undo ran)", u.status === 200 && !(await q(`SELECT 1 FROM audiences WHERE id=$1`, [g.id])).length, u.body); await held("§20 way 4", c); }
  // Somebody else's earlier change is never covered by an admin's later one, to the same group or to another part of it.
  const direct = (g, who) => q(`INSERT INTO group_members (org_id,group_id,donor_id,added_by,added_by_name) VALUES ($1,$2,$3,'system:test','test')`, [ORG, g.id, D(who)]);
  { const g = await byHand("a row", ["ada"]), c = await email("s20 a row", g.id); await direct(g, "bo"); await held("§20 way 1", c); }
  { const g = await byHand("a row out", ["ada"]), c = await email("s20 a row out", g.id); await q(`DELETE FROM group_members WHERE group_id=$1`, [g.id]); await held("§20 way 2", c); }
  { const g = await byHand("earlier", ["ada"]), c = await email("s20 earlier", g.id); await direct(g, "bo"); const r = await add(admin, g, "cy"); ok("§20 (the admin is told nothing)", !r.body.waits, r.body); await waits("§20 an admin's change after somebody else's", c.id); }
  { const g = await byHand("mended", ["ada"]), c = await email("s20 mended", g.id); await direct(g, "bo"); await out(admin, g, "bo"); await goes("§20 an admin takes that person out again", c.id, "ada"); }

  console.log("\n§21 at the same instant");
  const compose = require("../../server/mail/emailCompose"), real = compose.campaignPreflight;
  { const g = await byHand("mid", ["ada"]), c = await email("s21 mid", g.id);
    compose.campaignPreflight = async (...a) => { await direct(g, "bo").catch(() => {}); return real(...a); };
    try { await goes("§21 somebody added while it goes: the list is the one that was checked", c.id, "ada"); } finally { compose.campaignPreflight = real; } }
  { const g = await byHand("unread", ["ada"]), c = await email("s21 unread", g.id); await q(`UPDATE campaigns SET scheduled_at=NOW() - INTERVAL '1 minute' WHERE id=$1`, [c.id]);
    const from = MAIL.length; await q(`ALTER TABLE campaign_yes_people RENAME COLUMN said TO said_away`);
    try { await jobs.processScheduledCampaigns(); } finally { await q(`ALTER TABLE campaign_yes_people RENAME COLUMN said_away TO said`); }
    ok("§21 it can't be read: nobody is mailed, and it stays scheduled", MAIL.length === from && (await row(c.id)).status === "scheduled", (await row(c.id)).status); await goes("§21 …and the next run sends it", c.id, "ada"); }
  let bad = [];
  for (let i = 0; i < 8; i++) {
    const g = await byHand("approve" + i, ["ada"]), c = await post(staff, mk("s21 approve" + i, { segment: seg(g.id), scheduledAt: T })); await act(staff, c.id, "request-approval");
    const { mark } = (await api("GET", `/campaigns/${c.id}/who`, admin)).body;
    const [a, r] = await Promise.all([act(admin, c.id, "approve", { mark }), i % 2 ? add(staff, g, "bo") : wait(i).then(() => add(staff, g, "bo"))]), d = await due(c.id);
    if (r.status !== 200 || ![200, 409].includes(a.status) || d.n || d.status !== "awaiting_approval") bad.push([i, a.status, a.body, r.body, d]);
  }
  ok("§21 added while an admin approves, eight times: nobody the admin didn't see is mailed", !bad.length, bad);
  bad = [];
  for (let i = 0; i < 8; i++) {
    const g = await byHand("send" + i, ["ada"]), c = await post(admin, mk("s21 send" + i, { segment: seg(g.id) })), w = (await api("GET", `/campaigns/${c.id}/who`, admin)).body, from = MAIL.length;
    const [s] = await Promise.all([act(admin, c.id, "send", { expect: { who: w.who, count: w.count, mark: w.mark } }), wait(i * 2).then(() => add(staff, g, "bo"))]);
    for (let k = 0; k < 80 && (await row(c.id)).status === "sending"; k++) await wait(50);
    const to = MAIL.slice(from).map(m => m.to.split("-")[0]).join(), st = (await row(c.id)).status;
    if (!(s.status === 200 ? to === "ada" && st === "sent" : s.status === 409 && !to && st === "draft")) bad.push([i, s.status, to, st]);
  }
  ok("§21 added while a send starts, eight times: only who was on screen, and nothing is left sending", !bad.length, bad);
  bad = [];
  for (let i = 0; i < 6; i++) {
    const g = await byHand("tick" + i, ["ada"]), c = await email("s21 tick" + i, g.id), from = MAIL.length; await q(`UPDATE campaigns SET scheduled_at=NOW() - INTERVAL '1 minute' WHERE id=$1`, [c.id]);
    await Promise.all([jobs.processScheduledCampaigns(), wait(i * 3).then(() => add(staff, g, "bo"))]); for (let k = 0; k < 40 && (await row(c.id)).status === "sending"; k++) await wait(50);
    const to = MAIL.slice(from).map(m => m.to.split("-")[0]).join(), st = (await row(c.id)).status; if (!((to === "ada" && st === "sent") || (!to && st === "awaiting_approval"))) bad.push([i, to, st]);
  }
  ok("§21 added as its time comes, six times: the one approved, or nobody", !bad.length, bad);
  await clear();

  console.log("\n§22 Approve and Send cover who was on screen");
  { const g = await byHand("seen", ["ada", "bo"]), c = await post(staff, mk("s22 seen", { segment: seg(g.id), scheduledAt: T })); await act(staff, c.id, "request-approval");
    const seen = async () => (await api("GET", "/communications/sending", admin)).body.results[c.id].mark, who = async () => (await api("GET", `/campaigns/${c.id}/who`, admin)).body;
    const mark = await seen(), w = await who(); ok("§22 the list and the box carry the same mark, a short one", mark === w.mark && mark.length === 24, [mark, w]);
    await api("PATCH", `/groups/${g.id}`, staff, { name: name("seen, renamed") }); ok("§22 a new name isn't another answer", (await who()).mark === mark);
    await out(staff, g, "bo"); await add(staff, g, "cy"); const now = await who();
    ok("§22 one person for another: the same number, another mark", now.count === w.count && now.who === w.who && now.mark !== mark, now);
    const no = await act(admin, c.id, "approve", { mark });
    ok("§22 Approve: not approved, in words", no.status === 409 && no.body.message === "Who gets this changed while you had it open, so it isn't approved yet. Open it again to see who gets it." && (await row(c.id)).status === "awaiting_approval" && !(await row(c.id)).approved_at, no.body);
    ok("§22 …and with today's mark it is", (await act(admin, c.id, "approve", { mark: await seen() })).status === 200); await goes("§22 approved", c.id, "ada,cy");
    const s = await post(admin, mk("s22 send", { segment: seg(g.id) })), first = (await api("GET", `/campaigns/${s.id}/who`, admin)).body; await out(staff, g, "cy"); await add(staff, g, "bo"); const from = MAIL.length;
    const stop = await act(admin, s.id, "send", { expect: { who: first.who, count: first.count, mark: first.mark } }); await wait(100);
    ok("§22 Send: nothing goes, and the answer has what to ask again with", stop.status === 409 && stop.body.error === "audience_changed" && stop.body.count === 2 && stop.body.mark !== first.mark && MAIL.length === from && (await row(s.id)).status === "draft", stop.body);
    const old = await post(staff, mk("s22 older", { segment: seg(g.id), scheduledAt: T })); await act(staff, old.id, "request-approval"); ok("§22 an older page, with no mark, still approves", (await act(admin, old.id, "approve")).status === 200); await goes("§22 …and it goes", old.id, "ada,bo"); }

  console.log("\n§23 deleting a group");
  { const g = await byHand("gone", ["ada", "bo", "cy"]), top = await byRule("over gone", { groupId: g.id }), c = await email("Spring news", top.id);
    await q(`UPDATE group_members SET added_by='u_first', added_by_name='First Person', added_at='2026-01-02T03:04:05Z' WHERE group_id=$1 AND donor_id=$2`, [g.id, D("ada")]);
    const rowsOf = async () => q(`SELECT donor_id, added_by, added_by_name, added_at FROM group_members WHERE group_id=$1 ORDER BY donor_id`, [g.id]), was = await rowsOf();
    const ONLY = "Only an admin can remove this group while Spring news is set to go to it.";
    const doors = [["GET", `/removals/group/${g.id}`], ["POST", `/removals/group/${g.id}`], ["POST", "/removals/group", { ids: [g.id] }], ["POST", "/removals/group/plan", { ids: [g.id] }], ["DELETE", `/groups/${g.id}`], ["DELETE", `/audiences/${g.id}`]];
    for (const [who, tok] of [["staff", staff], ["an admin elsewhere", staffHere]]) { const said = []; for (const [m, p, b] of doors) said.push(await api(m, p, tok, b)); ok(`§23 ${who}: refused every way, naming the email`, said.every(r => r.status === 403 && r.body.message === ONLY) && (await rowsOf()).length === 3 && (await row(c.id)).status === "scheduled", said.map(r => [r.status, r.body.message])); }
    const two = await email("s23 two", g.id), three = await email("s23 three", g.id), many = await api("DELETE", `/groups/${g.id}`, staff);
    ok("§23 three emails: the number", many.body.message === "Only an admin can remove this group while 3 emails are set to go to it.", many.body);
    const plan3 = (await api("GET", `/removals/group/${g.id}`, admin)).body; ok("§23 an admin is told first: three", plan3.body === "3 emails are set to go to it. They become drafts, and nobody gets them until you choose who they go to. The people in the group are not touched.", plan3.body);
    await q(`UPDATE campaigns SET status='draft', approved_at=NULL WHERE id = ANY($1)`, [[two.id, three.id]]);
    const plan = (await api("GET", `/removals/group/${g.id}`, admin)).body; ok("§23 …one, by name", plan.body === "Spring news is set to go to it. That email becomes a draft, and nobody gets it until you choose who it goes to. The people in the group are not touched.", plan.body);
    await q(`UPDATE campaigns SET status='sending', updated_at=NOW() WHERE id=$1`, [c.id]);
    const going = await api("DELETE", `/groups/${g.id}`, admin); ok("§23 while it goes out, nobody can", going.status === 409 && going.body.message === "Spring news is going out to this group now. Try again when it has finished." && (await rowsOf()).length === 3, going.body);
    ok("§23 …staff neither", (await api("DELETE", `/groups/${g.id}`, staff)).status === 403); await q(`UPDATE campaigns SET status='scheduled' WHERE id=$1`, [c.id]);
    const theirs = await api("DELETE", `/groups/${g.id}`, homeAdmin); ok("§23 another organization: not found, and no name", theirs.status === 404 && !/Spring/.test(JSON.stringify(theirs.body)) && (await api("GET", `/removals/group/${g.id}`, homeAdmin)).status === 404 && (await api("GET", `/campaigns/${c.id}/who`, homeAdmin)).status === 404, theirs.body);
    const before = await row(c.id), del = await api("DELETE", `/groups/${g.id}`, admin), then = await row(c.id);
    ok("§23 an admin's delete: the email is a draft with its words, people and time", del.status === 200 && then.status === "draft" && !then.approved_at && then.segment === before.segment && then.subject === before.subject && String(then.scheduled_at) === String(before.scheduled_at), [del.body, then.status]);
    await q(`UPDATE donors SET erased_at=NOW() WHERE id=$1`, [D("cy")]);
    const undo = await api("POST", "/removals/undo", admin, { undoIds: del.body.undoIds }), now = await rowsOf(); await q(`UPDATE donors SET erased_at=NULL WHERE id=$1`, [D("cy")]);
    ok("§23 Undo: the same people, with who added them and when, and nobody erased since", undo.status === 200 && JSON.stringify(now) === JSON.stringify(was.filter(m => m.donor_id !== D("cy"))), [undo.body, now]);
    ok("§23 …and the email stays a draft", (await row(c.id)).status === "draft" && !/schedul/i.test(undo.body.sentence), undo.body); }
  { const g = await byHand("free", ["ada", "bo"]), plan = (await api("GET", `/removals/group/${g.id}`, staff)).body, del = await api("DELETE", `/groups/${g.id}`, staff), u = await api("POST", "/removals/undo", staff, { undoIds: del.body.undoIds });
    ok("§23 a group no email uses: anybody's to delete, in today's words, and Undo brings back both", plan.body === "The people in it are not touched. A draft that named it reaches nobody until you choose another group." && u.status === 200 && (await api("GET", `/groups/${g.id}`, staff)).body.members.length === 2, [plan.body, u.body]); }
  { const g = await byHand("lists", ["ada"]); await byRule("uses lists", { groupId: g.id }); const lone = await byHand("lists alone", ["ada"]);
    await q(`UPDATE audiences SET made_by='atlas', created_at=NOW() - INTERVAL '60 days', pinned_at=NULL, renamed_at=NULL WHERE id = ANY($1)`, [[g.id, lone.id]]);
    const r = await require("../../server/groups/atlasExpiry").expireAtlasGroups((s, a) => q(s, a), { orgId: ORG }); ok("§23 a list of Steward's that another group uses isn't cleared away", r.removed.join() === lone.id, r.removed); }

  console.log("\n§24 a retired or merged email doesn't go out");
  const gift = c => q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,campaign_id,created_by,created_by_name) VALUES ($1,$2,$3,10,CURRENT_DATE,$4,'system:test','test')`, ["g181" + c.id, ORG, D("ada"), c.id]);
  { const c = await approved("s24 retired", { scheduledAt: T }), w = await post(staff, mk("s24 waiting", { scheduledAt: T })); await act(staff, w.id, "request-approval"); await gift(c); await gift(w);
    const r = await api("POST", `/removals/campaign/${c.id}`, admin, {}), r2 = await api("POST", `/removals/campaign/${w.id}`, admin, {}), now = await row(c.id);
    ok("§24 retired: a draft, with its time, and it says so", r.body.sentence === "Retired the s24 retired campaign. It was scheduled, so it won't go out." && now.status === "draft" && !!now.scheduled_at && !now.approved_at, r.body);
    ok("§24 one that only waited: a draft, and nothing about a schedule", (await row(w.id)).status === "draft" && !/scheduled/.test(r2.body.sentence), r2.body);
    const u = await api("POST", "/removals/undo", admin, { undoIds: r.body.undoIds }), back = await row(c.id); ok("§24 Undo brings it back a draft", u.status === 200 && !back.retired_at && back.status === "draft", [u.body, back.status]);
    ok("§24 …and nobody is mailed", (await due(c.id)).n === 0); }
  { const keep = await post(admin, mk("s24 keep")), c = await approved("s24 merged", { scheduledAt: T }), m = await api("POST", "/campaign-tidy/merge", admin, { keepId: keep.id, mergeIds: [c.id] });
    ok("§24 merged: a draft, and it says so", m.status === 200 && m.body.sentence.endsWith(" s24 merged was scheduled, so it won't go out.") && (await row(c.id)).status === "draft", m.body);
    const u = await api("POST", m.body.undo.path, admin, {}); ok("§24 Undo brings it back a draft", u.status === 200 && (await row(c.id)).status === "draft" && !(await row(c.id)).retired_at, u.body); }
  { const c = await approved("s24 row", { scheduledAt: T }); await q(`UPDATE campaigns SET retired_at=NOW() WHERE id=$1`, [c.id]); await q(`UPDATE campaigns SET scheduled_at=NOW() - INTERVAL '1 minute' WHERE id=$1`, [c.id]); const from = MAIL.length; await jobs.processScheduledCampaigns(); await wait(100);
    ok("§24 the scheduled send passes over any retired one", MAIL.length === from && (await row(c.id)).status === "scheduled"); }
  // Trash and back, by an admin, is a yes to who it goes to then.
  { const g = await byHand("back", ["ada"]), c = await email("s24 back", g.id), d = await api("DELETE", `/campaigns/${c.id}`, admin), u = await api("POST", `/deleted-records/${d.body.undoId}/restore`, admin, {}); ok("§24 (back from the trash, and the yes is kept)", u.status === 200 && !!(await kept(c.id)), u.body); await add(staff, g, "bo"); await waits("§24 back from the trash, then changed", c.id); }
  { const g = await byHand("withdrawn", ["ada"]), c = await post(staff, mk("s24 withdrawn", { segment: seg(g.id), scheduledAt: T })); await act(staff, c.id, "request-approval"); await act(admin, c.id, "withdraw-approval", { status: "scheduled" }); await add(staff, g, "bo"); await waits("§24 an admin's withdraw back to scheduled is a yes too", c.id); }
  // Retired, nobody can be told it is approved or scheduled. Its words can still be saved.
  { const g = await byHand("retired", ["ada"]), GONE = "This campaign was retired, so its email doesn't go out. Make a copy of it to send.", no = r => r.status === 409 && r.body.message === GONE;
    const c = await post(staff, mk("s24 asked", { segment: seg(g.id), scheduledAt: T })), d = await post(admin, mk("s24 kept", { segment: seg(g.id) })), from = MAIL.length; await act(staff, c.id, "request-approval");
    await q(`UPDATE campaigns SET retired_at=NOW() WHERE id = ANY($1::text[])`, [[c.id, d.id]]);
    const at = mk("s24 kept", { segment: seg(g.id), scheduledAt: T, status: "scheduled" }), r = [await act(admin, c.id, "approve"), await api("PUT", `/campaigns/${d.id}`, admin, at), await api("PUT", `/campaigns/${d.id}`, staff, at), await act(staff, d.id, "request-approval"), await act(admin, d.id, "send")];
    ok("§24 a retired one: Approve, Schedule, Ask and Send are each refused in a sentence", r.every(no) && (await row(c.id)).status === "awaiting_approval" && (await row(d.id)).status === "draft" && MAIL.length === from, r.map(x => [x.status, x.body]));
    const s = await put(admin, d.id, mk("s24 kept", { segment: seg(g.id), body: "Other words", status: "draft" })); ok("§24 …its words can be saved", s.id === d.id && (await row(d.id)).body === "Other words", s);
    const w = await act(admin, c.id, "withdraw-approval", { status: "scheduled" }); ok("§24 …and taken back it is a draft", w.status === 200 && (await row(c.id)).status === "draft", w.body); }
  await q(`DELETE FROM campaigns WHERE org_id=$1 AND id IN (SELECT campaign_id FROM campaign_yes_people WHERE org_id=$1 LIMIT 1)`, [ORG]);
  ok("§24 what is kept goes with its email", !(await q(`SELECT 1 FROM campaign_yes_people y WHERE NOT EXISTS (SELECT 1 FROM campaigns c WHERE c.id=y.campaign_id)`)).length);
  await q(`UPDATE campaigns SET status='draft', retired_at=NULL WHERE org_id=$1`, [ORG]);

  console.log("\n§25 the yes covers who was counted, once, and nobody waits on anybody");
  for (const [col, nth] of [["deleted_at", "one"], ["archived_at", "two"]]) {
    const g = await byHand("counted " + col, ["ada", "bo"]); await q(`UPDATE donors SET ${col}=NOW() WHERE id=$1`, [D("bo")]);
    const c = await email("s25 " + col, g.id), n = (await api("GET", `/campaigns/${c.id}/who`, admin)).body.count; await q(`UPDATE donors SET ${col}=NULL WHERE id=$1`, [D("bo")]);
    ok(`§25 (${nth}: one was counted)`, n === 1, n); await held(`§25 ${nth}: only who was counted`, c);
    const d = await email("s25 both " + col, g.id); await q(`UPDATE donors SET ${col}=NOW() WHERE id=$1`, [D("bo")]); await q(`UPDATE donors SET ${col}=NULL WHERE id=$1`, [D("bo")]); await goes(`§25 ${nth}: everybody who was counted`, d.id, "ada,bo"); }
  // The same for people picked one by one in the email.
  const pick = (n, ...who) => approved(n, { segment: { mode: "manual", donorIds: who.map(D) }, scheduledAt: T }), set = (col, v, ...who) => q(`UPDATE donors SET ${col}=${v} WHERE id = ANY($1::text[])`, [who.map(D)]);
  for (const [col, nth] of [["deleted_at", "one"], ["archived_at", "two"]]) {
    await set(col, "NOW()", "bo"); const c = await pick("s25 pick " + col, "ada", "bo"), n = (await api("GET", `/campaigns/${c.id}/who`, admin)).body.count; await set(col, "NULL", "bo");
    ok(`§25 (picked, ${nth}: one was counted)`, n === 1, n); await held(`§25 picked, ${nth}: only who was counted`, c);
    const d = await pick("s25 pick both " + col, "ada", "bo"); await set(col, "NOW()", "bo"); await set(col, "NULL", "bo"); await goes(`§25 picked, ${nth}: everybody who was counted`, d.id, "ada,bo");
    const e = await pick("s25 pick fewer " + col, "ada", "bo"); await set(col, "NOW()", "bo"); await goes(`§25 picked, ${nth}: fewer still goes`, e.id, "ada"); await set(col, "NULL", "bo");
    const f = await pick("s25 pick none " + col, "bo"); await set(col, "NOW()", "bo"); await held(`§25 picked, ${nth}: nobody left`, f); await set(col, "NULL", "bo"); }
  { await set("deleted_at", "NOW()", "bo"); const c = await pick("s25 pick again", "ada", "bo"); await set("deleted_at", "NULL", "bo");
    await put(admin, c.id, mk("s25 pick again", { segment: { mode: "manual", donorIds: [D("ada"), D("bo")] }, scheduledAt: T, status: "scheduled" })); await goes("§25 picked: an admin saves again, and that is a yes to both", c.id, "ada,bo"); }
  { await set("deleted_at", "NOW()", "bo"); const c = await post(staff, mk("s25 pick mark", { segment: { mode: "manual", donorIds: [D("ada"), D("bo")] }, scheduledAt: T })); await act(staff, c.id, "request-approval");
    const { mark } = (await api("GET", `/campaigns/${c.id}/who`, admin)).body; await set("deleted_at", "NULL", "bo"); const no = await act(admin, c.id, "approve", { mark });
    ok("§25 picked: Approve covers who was on screen", no.status === 409 && no.body.error === "audience_changed" && (await row(c.id)).status === "awaiting_approval", no.body); }
  for (const undo of [false, true]) {   // one of the two picked is merged into the other
    const twin = `pk${undo ? 2 : 1}`, kin = "kin" + twin; for (const who of [kin, twin]) await q(`INSERT INTO donors (id,org_id,name,email,stage,person_types,total_giving,gift_count,created_by,created_by_name,updated_at) VALUES ($1,$2,'Pim Lark',$3,'active','["donor"]'::jsonb,0,0,'system:test','test',NOW() - $4 * INTERVAL '1 hour')`, [D(who), ORG, `${who}-${run}@fix135.invalid`, who === kin ? 1 : 0]);
    const c = await pick("s25 pick " + twin, kin, twin), m = await api("POST", "/data-health/merge", admin, { keptId: D(kin), mergedId: D(twin) }); ok("§25 (picked: merged)", m.status === 201, m.body);
    if (undo) { const u = await api("POST", `/data-health/merges/${m.body.mergeId}/undo`, admin, {}); ok("§25 (picked: split again)", u.status === 200, u.body); }
    await goes(`§25 picked: two records of one person merged${undo ? ", and split again" : ""}`, c.id, undo ? `${kin},${twin}` : twin); }   // merged, the person kept has the other's address
  const READS = require("../../server/groups/groupReads"), hand = READS.byHand;
  { const g = await byHand("one read", ["ada"]), c = await post(staff, mk("s25 one read", { segment: seg(g.id), scheduledAt: T })); await act(staff, c.id, "request-approval"); const mark = (await api("GET", `/campaigns/${c.id}/who`, admin)).body.mark;
    let done = false; READS.byHand = async (...a) => { const r = await hand(...a); if (!done && a[2] === g.id) { done = true; await direct(g, "bo"); } return r; };
    let a; try { a = await act(admin, c.id, "approve", { mark }); } finally { READS.byHand = hand; }
    ok("§25 (approved with the mark on screen)", a.status === 200 && done, a.body); await held("§25 what was checked is what is kept", c); }
  { const g = await byHand("beside", ["ada"]), c = await email("s25 beside", g.id); let theirs = null;
    READS.byHand = async (...a) => { const r = await hand(...a); if (!theirs && a[2] === g.id) { theirs = write(g, "bo", { added_by: "u", added_by_name: "n" }); await wait(150); } return r; };
    let r; try { r = await add(admin, g, "cy"); await theirs; } finally { READS.byHand = hand; }
    ok("§25 (both changes were made)", r.status === 200 && !r.body.waits && (await theirs).status === 200, [r.body, (await theirs).body]); await waits("§25 an admin's change covers their own, never one made beside it", c.id); }
  bad = [];
  for (let i = 0; i < 40; i++) {
    const g = await byHand("turn a" + i, ["ada"]), h = await byHand("turn b" + i, ["ada"]), cs = [];
    for (const x of [g, h]) { const c = await post(staff, mk(`s25 turn ${i} ${x.id}`, { segment: seg(x.id), scheduledAt: T })); await act(staff, c.id, "request-approval"); cs.push(c); }
    const r = await Promise.all([add(staff, g, "bo"), act(admin, cs[i % 2].id, "approve"), add(staffHere, h, "bo"), act(admin, cs[1 - i % 2].id, "approve")]);
    // Whoever came first: an email approved before the change waits, one approved after it covers both people.
    const now = await Promise.all(cs.map(async (c, k) => [(await row(c.id)).status, Object.values((JSON.parse(JSON.stringify((await kept(c.id) || { said: {} }).said)).people) || {}).flat().length, k]));
    if (r.some(x => x.status !== 200) || now.some(([s, n]) => !(s === "awaiting_approval" || (s === "scheduled" && n === 2)))) bad.push([i, r.map(x => x.status), now]);
    if (i % 10 === 9) await clear();
  }
  ok("§25 two people change two groups while an admin approves two emails, forty times: everybody gets an answer, and it is right", !bad.length, bad.slice(0, 3));
  await clear();
}

// §9 of fix154: the words on the screens, each against what was saved.
async function screens({ h, b, ORG, NEWS, tok, admin, D, run }) {
  const { ok, api, q, login, waitFor } = h;
  console.log("\n§9 FIX-181: the screens say which email waits, and who may remove its group");
  await q(`UPDATE campaigns SET status='failed' WHERE org_id=$1`, [ORG]);
  const pw = (await q(`SELECT password_hash FROM users WHERE org_id=$1 LIMIT 1`, [ORG]))[0].password_hash, sam = `samgarden-${run}@fix154.invalid`;
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Sam Ortiz','staff')`, ["u_sam" + run, ORG, sam, pw]);
  const samTok = await login(sam, "loadtest1234");
  const hand = (await api("POST", "/groups", tok, { name: "Garden crew", kind: "static" })).body.id, rule = (await api("POST", "/groups", tok, { name: "Bath neighbors", kind: "dynamic", rules: { city: "Bath" } })).body.id;
  await q(`UPDATE donors SET city='Bath' WHERE id = ANY($1)`, [[D("ada"), D("bo")]]); await api("POST", `/groups/${hand}/members`, tok, { donorIds: [D("ada"), D("bo")] });
  const mail = async (name, g) => (await api("POST", "/campaigns", tok, { name, subject: name, body: "", segment: { mode: "audience", audienceId: g }, status: "scheduled", emailBlocks: NEWS, scheduledAt: "2031-01-05T09:00" })).body.id;
  const status = async id => (await q(`SELECT status FROM campaigns WHERE id=$1`, [id]))[0].status;
  const people = async g => (await q(`SELECT COUNT(*)::int AS n FROM group_members WHERE group_id=$1`, [g]))[0].n;
  const news = await mail("Garden news", hand), day = await mail("Garden day", rule);
  ok("§9 (two emails are scheduled)", await status(news) === "scheduled" && await status(day) === "scheduled");
  const staff = await b.signedIn(sam), boss = await b.signedIn(admin);
  const go = async (p, path) => { await p.goto(b.APP + path, { waitUntil: "domcontentloaded", timeout: 45000 }); return p; };
  const said = (p, words) => p.getByText(words, { exact: false }).first().waitFor({ timeout: 15000 }).then(() => true, async () => (await p.locator("body").innerText()).slice(-600));
  const box = async (p, name) => { await go(p, "/app/groups"); await p.getByText(name, { exact: true }).first().waitFor({ timeout: 20000 });
    await p.locator(`div:has(> *:has-text("${name}")):has(button:has-text("More"))`).last().locator('button:has-text("More")').last().click(); await p.getByRole("menuitem", { name: "Remove" }).click();
    const m = p.locator(".modal-sheet-inner").last(); await m.waitFor({ timeout: 15000 }); await p.waitForTimeout(800); return (await m.innerText()).replace(/\s+/g, " "); };
  try {
    let p = staff.page, got = await box(p, "Garden crew");
    ok("§9 staff: only an admin can remove it, and why", got.includes("Only an admin can remove this group while Garden news is set to go to it."), got); ok("§9 …and it is still there", await people(hand) === 2 && await status(news) === "scheduled");
    await go(p, "/app/donors"); await p.getByText("Cy Dunn").first().click({ timeout: 20000 }); const pick = p.locator('[data-testid="profile-groups"] select').first(); await pick.waitFor({ timeout: 20000 });
    await pick.selectOption({ label: "Garden crew" }); await p.locator('[data-testid="profile-groups"] button:has-text("Add")').first().click();
    got = await said(p, "1 person added to Garden crew. Garden news needs an admin's approval again, because you changed who gets it."); ok("§9 added from a profile: she is told, and it waits", got === true && await status(news) === "awaiting_approval" && await people(hand) === 3, got);
    await go(p, `/app/groups?group=${rule}`); await p.locator('[data-testid="group-edit-rule-open"]').click({ timeout: 20000 }); const e = p.locator('[data-testid="group-edit-rule"]'); await e.waitFor(); await p.waitForTimeout(600);
    await e.locator("select").first().selectOption({ label: "Donors" }); await e.getByRole("button", { name: /save/i }).first().click();
    got = await said(p, "The rule for Bath neighbors changed. Garden day needs an admin's approval again, because you changed who gets it."); ok("§9 another rule: the message with Undo says it, and it waits", got === true && await status(day) === "awaiting_approval", got);
    // An admin has the list open while one person is swapped for another.
    p = boss.page; await go(p, "/app/communications?subtab=sending"); const rowOf = p.locator('[data-testid="camp-row"]', { hasText: "Garden news" }).first(); await rowOf.waitFor({ timeout: 20000 }); await p.waitForTimeout(1200);
    await rowOf.locator(".fx39-pic").first().click(); const yes = p.locator('[data-testid="campaign-approve"]').first(); await yes.waitFor({ timeout: 15000 });
    // FIX-134: Approve asks first, with who it goes to now. They are swapped while the box is open.
    const askBox = async () => { await yes.click(); await p.locator(".modal-sheet-inner", { hasText: "Approve this for 3 people?" }).last().waitFor({ timeout: 15000 }); }, sayYes = () => p.locator('[data-testid="confirm-yes"]').last().click();
    await askBox(); await api("POST", `/groups/${hand}/members/remove`, samTok, { donorIds: [D("cy")] }); await api("POST", `/groups/${hand}/members`, samTok, { donorIds: [D("di")] });
    await require("./saidNo").hear(p); p.alerts.length = 0; await sayYes(); await waitFor(async () => p.alerts.length, { timeout: 15000 }).catch(() => {}); const told = p.alerts.join();
    ok("§9 Approve after somebody changed who gets it: not approved, and it says to look again", told === "Who gets this changed while you had it open, so it isn't approved yet. Open it again to see who gets it." && await status(news) === "awaiting_approval", told);
    await p.waitForTimeout(1500); await rowOf.locator(".fx39-pic").first().click(); await yes.waitFor({ timeout: 15000 }); await askBox(); await sayYes(); await waitFor(async () => (await status(news)) === "scheduled", { timeout: 15000 }).catch(() => {}); ok("§9 …opened again, yes approves it", await status(news) === "scheduled", await status(news));
    got = await box(p, "Garden crew"); ok("§9 an admin is told first", got.includes("Garden news is set to go to it. That email becomes a draft, and nobody gets it until you choose who it goes to. The people in the group are not touched."), got);
    await p.locator(".modal-sheet-inner").last().getByRole("button", { name: /remove|delete/i }).last().click(); await waitFor(async () => (await status(news)) === "draft", { timeout: 15000 }).catch(() => {}); ok("§9 …yes: it is a draft", await status(news) === "draft" && await people(hand) === 0);
    await p.getByRole("button", { name: "Undo", exact: true }).first().click({ timeout: 15000 }); await waitFor(async () => (await people(hand)) === 3, { timeout: 15000 }).catch(() => {}); ok("§9 Undo brings back the group with everybody in it, and the email stays a draft", await people(hand) === 3 && await status(news) === "draft", await people(hand));
  } finally { await staff.ctx.close(); await boss.ctx.close(); }
}

module.exports = { server, screens };
