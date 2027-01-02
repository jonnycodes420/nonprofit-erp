// tests/lib/theirMail.js · FIX-232 part 2, run by tests/access2-portfolio.test.js as §11, over theirHouseholds.js' people.
//
//   11a  every staff email is written for the one person it goes to: her own people only, and nothing says more was left out
//   11b  Undo brings back what she deleted while it is still hers, and answers the ordinary not found for everything else
//   11c  Yes, No, dismiss and Do all answer what she asked Steward to record
//
// Watched go red on main: 11a (each email), 11b (every Undo), 11c (every answer). An admin's emails and answers are the control.
"use strict";
const http = require("http");
const { PAIRS, WHOLE } = require("./theirHouseholds");

async function run({ ok, q, api, ORG, U, tok, civilDay }) {
  const day = civilDay(), add = (d, n) => new Date(Date.parse(d + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
  const port = U.port[0], admin = U.admin[0], staff = U.staff[0];
  const monday = add(day, -((new Date(day + "T12:00:00Z").getUTCDay() + 6) % 7)), lastTue = add(monday, -6);
  const mine = PAIRS.col.mine, hid = PAIRS.col.other, loose = PAIRS.loose.other;
  const MARKS = /zzcolwood|harriet|zzloosley|ursula|zzlinkwood|edgar|h_acc2h_(col|loose)|d_acc2h_(harriet|ursula|edgar)|zzlapsehid|8,?123|8,?184|9,?321|9,?396|zzhidstep|zzhidtask|zzhidask/ig;
  const marks = v => [...new Set((typeof v === "string" ? v : JSON.stringify(v || "")).match(MARKS) || [])];
  const text = h => String(h || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const give = (id, to) => q(`UPDATE donors SET assigned_to=$1 WHERE id=$2`, [to, id]);

  // ── fixtures ──────────────────────────────────────────────────────────────
  const was = (await q(`SELECT org_kind, plan, timezone, staff_mail_enabled, onboarded_at, emails_enabled, receipts_enabled FROM orgs WHERE id=$1`, [ORG]))[0];
  await q(`UPDATE orgs SET org_kind=NULL, timezone='America/New_York', staff_mail_enabled=true, emails_enabled=true, receipts_enabled=false, onboarded_at=COALESCE(onboarded_at, NOW()) WHERE id=$1`, [ORG]);
  await q(`UPDATE users SET notify_weekly=true, notify_week_in_review=true, notify_step_reminder=true, notify_meeting_brief=true, notify_thread_nudge=true, notify_task_assignments=true, sees=CASE WHEN id=$3 THEN 'everyone' ELSE sees END, brief_days='every_day', can_major_gifts=(id=$2) WHERE org_id=$1`, [ORG, admin, staff]);
  await q(`DELETE FROM digest_sends WHERE org_id=$1`, [ORG]); await q(`DELETE FROM saved_reports WHERE org_id=$1`, [ORG]);
  await q(`DELETE FROM tasks WHERE org_id=$1`, [ORG]); await q(`DELETE FROM threads WHERE org_id=$1`, [ORG]);
  const gift = (id, who, amt, d) => q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type) VALUES ($1,$2,$3,$4,$5,'cash')`, [id, ORG, who, amt, d]);
  const person = (id, name, to) => q(`INSERT INTO donors (id,org_id,name,email,status,stage,total_giving,gift_count,assigned_to,created_by,created_by_name,created_at) VALUES ($1,$2,$3,$4,'active','cultivate',50,1,$5,'system:test','test',NOW()-interval '3 years')`, [id, ORG, name, id + "@example.org", to]);
  await q(`DELETE FROM gifts WHERE org_id=$1 AND date >= $2 AND date < $3`, [ORG, add(monday, -7), monday]);   // the earlier sections' gifts: last week holds only these two
  await gift("g_acc2m_hid", hid[0], 8123.45, lastTue); await gift("g_acc2m_mine", mine[0], 61, lastTue);
  const lapse = 365;
  for (const [id, name, to] of [["d_acc2m_lh", "Ada Zzlapsehid", admin], ["d_acc2m_lm", "Ida Zzlapsemine", port]]) { await person(id, name, to); await gift("g_" + id, id, 50, add(lastTue, -lapse)); await q(`UPDATE donors SET first_gift_date=$2, last_gift_date=$2 WHERE id=$1`, [id, add(lastTue, -lapse)]); }
  for (const [id, who, amt] of [["p_acc2m_hid", hid[0], 9321.11], ["p_acc2m_mine", mine[0], 75]]) {
    await q(`INSERT INTO pledges (id,org_id,donor_id,amount,due_date,status) VALUES ($1,$2,$3,$4,$5,'open')`, [id, ORG, who, amt, day]);
    await q(`INSERT INTO pledge_installments (id,org_id,pledge_id,due_date,amount,seq) VALUES ($1,$2,$3,$4,$5,1)`, ["pi_" + id, ORG, id, day, amt]);
  }
  await q(`INSERT INTO events (id,org_id,name,event_type,date,status) VALUES ('ev_acc2m',$1,'Zzspring supper','gala',$2,'upcoming')`, [ORG, day]);
  const step = (id, who, label, owner = port) => q(`INSERT INTO threads (id,org_id,donor_id,next_step_type,next_step_label,due_date,due_time,opened_on,owner_id,owner_name,created_by) VALUES ($1,$2,$3,'call',$4,$5,'09:00',$5,$6,'Acc2 port',$6)`, [id, ORG, who, label, day, owner]);
  await step("th_acc2m_hid", hid[0], "zzhidstep call"); await step("th_acc2m_mine", mine[0], "Zzminestep call");
  const task = (id, title, { donor = null, hh = null, due = day, to = port } = {}) => q(`INSERT INTO tasks (id,org_id,title,due,donor_id,household_id,assigned_to,done,assigned_to_name,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,0,'Acc2 port','system:test')`, [id, ORG, title, due, donor, hh, to]);
  await task("t_acc2m_hid", "zzhidtask person", { donor: loose[0] }); await task("t_acc2m_hh", "zzhidtask household", { hh: PAIRS.col.hh[0] });
  await task("t_acc2m_mine", "Zzminetask", { donor: mine[0] }); await task("t_acc2m_none", "Zzplaintask");
  await task("t_acc2m_lhid", "zzhidtask late", { donor: hid[0], due: add(day, -1) }); await task("t_acc2m_lmine", "Zzminelate", { donor: mine[0], due: add(day, -1) });
  const meet = (id, title, ids, h) => q(`INSERT INTO calendar_events (id,org_id,owner_user_id,provider,provider_event_id,title,starts_at,ends_at,person_ids,created_by) VALUES ($1,$2,$3,'steward',$1,$4,(($5::date + $6::time) AT TIME ZONE 'America/New_York'),(($5::date + $6::time) AT TIME ZONE 'America/New_York')+interval '30 minutes',$7,'system:test')`, [id, ORG, port, title, day, h, ids]);
  await meet("ce_acc2m_h", "Zzcoffee", [hid[0]], "10:00"); await meet("ce_acc2m_b", "Zzlunch", [hid[0], mine[0]], "12:00"); await meet("ce_acc2m_m", "Zztea", [mine[0]], "15:00");
  await q(`INSERT INTO opportunities (id,org_id,donor_id,name,target_amount,proposal_stage,status,created_at) VALUES ('o_acc2m',$1,$2,'zzhidask',9396.5,'asked','open',NOW())`, [ORG, hid[0]]);

  // The mail provider's stand-in: what really went out, and to whom.
  const mails = [], PORT = Number(process.env.SINK_PORT || 5617);
  const sink = http.createServer((rq, rs) => { let b = ""; rq.on("data", c => { b += c; }); rq.on("end", () => { try { mails.push(JSON.parse(b)); } catch { /* not one */ } rs.writeHead(200, { "content-type": "application/json" }); rs.end(`{"id":"m_${mails.length}"}`); }); });
  const up = await new Promise(r => { sink.once("error", () => r(false)); sink.listen(PORT, () => r(true)); });
  const sentTo = u => mails.filter(m => [].concat(m.to).includes(u[1]));
  try {
    ok("§11 fixture: the mail sink is listening", up, PORT);

    // ── 11a · THE EMAILS ────────────────────────────────────────────────────
    const of = (r, u, k) => (((k ? (r.body || {})[k] : r.body) || {}).sent || []).find(x => x.recipientUserId === u) || null;
    const wk = await api("POST", "/nudges/run", tok.admin, { kind: "weekly", dryRun: true, force: true, today: day });
    const w = of(wk, port), wa = of(wk, admin), wt = text(w && w.html);
    ok("§11a Your week names only her people", w && !marks(w).length, [marks(w), wt.slice(0, 900)]);
    ok("§11a and still says everything of hers, and the events", ["Zzminestep", "Zzminelate, and 2 more like it", "Zzspring supper", "$75", "Ida Zzlapsemine", "1 gift came in, $61"].every(x => wt.includes(x)), wt.slice(0, 1200));
    const mineThanks = (await q(`SELECT COUNT(*)::int n FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.org_id=$1 AND d.assigned_to=$2`, [ORG, port]))[0].n;
    ok("§11a Your week counts her people's gifts waiting for thanks", w && w.unthanked > 0 && w.unthanked <= mineThanks && wa.unthanked > w.unthanked, [w && w.unthanked, mineThanks, wa && wa.unthanked]);
    ok("§11a nothing says something was left out", w && !/hidden|not shown|more in Steward|can't see|other people/i.test(wt), wt.slice(0, 400));
    ok("§11a an admin's week is the whole organization's", wa && ["$8,184", "9,321", "Zzlapsehid", "2 gifts came in"].every(x => text(wa.html).includes(x)), text(wa && wa.html).slice(0, 900));

    const st = await api("POST", "/step-reminders/run", tok.admin, { force: true, today: day });
    ok("§11a a step about somebody who isn't hers sends nothing, and hers still comes", of(st, port) && (st.body.sent || []).every(x => x.threadId === "th_acc2m_mine") && !marks(sentTo(U.port)).length, [st.body, marks(sentTo(U.port))]);
    ok("§11a and it is not marked as sent", !(await q(`SELECT 1 FROM digest_sends WHERE org_id=$1 AND period_key LIKE '%th_acc2m_hid%'`, [ORG])).length);

    const pv = (await api("GET", "/me/morning-email", tok.port)).body || {}, pt = text(pv.html), pA = text(((await api("GET", "/me/morning-email", tok.admin)).body || {}).html);
    ok("§11a the morning email: a meeting with nobody of hers is its title and time", pt.includes("Zzcoffee") && /10:00 am/i.test(pt) && !marks(pv).length, [marks(pv), pt.slice(0, 700)]);
    ok("§11a and a meeting with one of hers names only that one", new RegExp(`Zzlunch\\s+with ${mine[1]}`).test(pt) && !/Zzlunch[^.]*other/.test(pt) && pt.includes("Zztea"), pt.slice(0, 900));
    ok("§11a last week in it counts her people", /1 gift, \$61\b/.test(pt) && /2 gifts, \$8,184/.test(pA), [pt.slice(-500), pA.slice(-400)]);
    const mb = (await api("POST", "/nudges/run", tok.admin, { dryRun: true, force: true, today: day })).body || {}, brief = ((mb.meetingBriefs || {}).sent || []).find(x => x.recipientUserId === port) || (mb.sent || []).find(x => x.recipientUserId === port);
    ok("§11a one of the two meeting emails reaches her", !!brief, mb);
    await q(`UPDATE users SET notify_thread_nudge=false WHERE id=$1`, [port]);
    await api("POST", "/nudges/run", tok.admin, { force: true, today: day });
    await q(`UPDATE users SET notify_thread_nudge=true WHERE id=$1`, [port]);
    const mm = sentTo(U.port).filter(m => /meeting/i.test(m.subject)), mt = text(mm.map(m => m.html).join(" "));
    ok("§11a Your meetings today, as it went out, names only her people", mm.length === 1 && ["Zzcoffee", "Zzlunch", "Zztea", mine[1]].every(x => mt.includes(x)) && !marks(mm).length, [mm.length, marks(mm), mt.slice(0, 700)]);

    const dg = async (plan, weekStart) => { await q(`UPDATE orgs SET plan=$2 WHERE id=$1`, [ORG, plan]); const r = await api("POST", "/digests/run", tok.admin, { dryRun: true, type: "weekly", weekStart }); await q(`UPDATE orgs SET plan='team' WHERE id=$1`, [ORG]); return r; };
    {
      const plan = "team", r = await dg(plan, add(monday, -7)), x = of(r, port, "weekly");
      ok(`§11a Week in Review (${plan} plan) is her own section, with no line about the team`, x && !x.teamRollup && x.scope === "officer" && !marks(x).length && x.sections.totals.giftCount === 1 && JSON.stringify(x.sections.pastDueTasks).includes("Zzminelate"), [marks(x), x && x.teamRollup, x && x.scope, x && x.sections.totals, r.status, r.body && (r.body.error || r.body.weekly)]);
    }
    // An organization with no team plan never runs this from a screen, only on the clock: asked of the function both doors use.
    const WF = require("../../server/reports/weekFor"), sec = id => ({ who: id, asks: [], totals: { giftCount: 0, askCount: 0, askTotal: 0 } });
    const solo = async (userId, admin) => WF.weekFor({ compose: async (o, w, id) => sec(id), orgWide: async () => sec("everybody"), orgId: ORG, win: {}, userId, admin, team: false });
    const so = [await solo(port, false), await solo(staff, false), await solo(admin, true)];
    ok("§11a Week in Review on a plan with no team is her own section too, and everybody else's is as it was", so[0].sections.who === port && so[0].scope === "officer" && !so[0].teamRollup && so[1].sections.who === "everybody" && so[2].sections.who === "everybody" && !so[1].sections.asks && so[2].sections.asks, so);
    const now = await dg("team", monday), s1 = of(now, staff, "weekly"), a1 = of(now, admin, "weekly");
    ok("§11a open asks are for who has the Major gifts permission", a1 && a1.sections.asks.length === 1 && s1 && !s1.sections.asks && !/ask(Count|Total)/.test(JSON.stringify(s1)), [a1 && a1.sections.asks, s1 && s1.sections.asks, s1 && s1.teamRollup, s1 && s1.sections.totals]);
    const pr = (await api("GET", "/digests/preview?type=weekly", tok.staff)).body || {}, prA = (await api("GET", "/digests/preview?type=weekly", tok.admin)).body || {};
    ok("§11a and Reports' Week in review says the same", pr.sections && !pr.sections.asks && !/ask(Count|Total)/.test(JSON.stringify(pr)) && Array.isArray(prA.sections.asks) && "askTotal" in prA.sections.totals, [pr, prA]);

    const def = { entity: "people", columns: ["name"], filters: [] };
    for (const [id, who] of [["rb_acc2m_port", port], ["rb_acc2m_admin", admin]]) await q(`INSERT INTO saved_reports (id,org_id,owner_id,name,definition,schedule) VALUES ($1,$2,$3,$4,$5,'weekly')`, [id, ORG, who, "Zzreport " + id, JSON.stringify(def)]);
    const rs = await api("POST", "/saved-reports/run-schedule", tok.admin, { weekKey: "wk:" + monday }), took = (await q(`SELECT report_id FROM saved_report_sends WHERE org_id=$1`, [ORG])).map(r => r.report_id);
    ok("§11a a saved report whose owner sees only her people isn't sent, and its week isn't used up", rs.status === 200 && took.includes("rb_acc2m_admin") && !took.includes("rb_acc2m_port") && !sentTo(U.port).some(m => /Zzreport/.test(m.subject)), [rs.body, took]);

    mails.length = 0;
    for (const [title, body] of [["zzhidtask new", { donorId: hid[0] }], ["zzhidtask newhh", { householdId: PAIRS.col.hh[0] }], ["Zzminetask new", { donorId: mine[0] }], ["Zzplaintask new", {}]]) await api("POST", "/tasks", tok.admin, { title, due: day, assignedTo: port, ...body });
    for (let i = 0; i < 40 && sentTo(U.port).length < 2; i++) await new Promise(r => setTimeout(r, 100));
    await new Promise(r => setTimeout(r, 300));
    const ts = sentTo(U.port).map(m => m.subject).sort();
    ok("§11a a task she can't open sends her nothing, and the others do", !marks(sentTo(U.port)).length && ts.length === 2 && ts.some(s => s.includes("Zzminetask new")) && ts.some(s => s.includes("Zzplaintask new")), ts);
    // A notice that waits to be tried again was written for who she was then.
    await q(`DELETE FROM notification_failures WHERE org_id=$1`, [ORG]);
    for (const [id, key] of [["nf_acc2m_1", "taskassign:t_acc2m_hid:" + port], ["nf_acc2m_2", "gift:g_acc2m_hid"], ["nf_acc2m_3", "taskassign:t_acc2m_mine:" + port]]) await q(`INSERT INTO notification_failures (id,org_id,event_key,recipient_user_id,recipient_email,channel,subject,body_html,attempts,last_error,next_retry_at) VALUES ($1,$2,$3,$4,$5,$6,$7,'x',1,'send_rejected',NOW() + interval '1 day')`,
      [id, ORG, key, port, U.port[1], key.startsWith("gift") ? "gift" : "task_assignment", /_hid/.test(key) ? "zzhidtask waiting" : "Zzminetask waiting"]);
    const M = require("../../server/auth/portfolioMail");
    const still = M.noticeIsTheirs ? await Promise.all(["taskassign:t_acc2m_hid:" + port, "gift:g_acc2m_hid", "taskassign:t_acc2m_mine:" + port, "somethingelse:1", "portal:recurring_stop:rs_nobody:x"].map(k => M.noticeIsTheirs(ORG, port, k))) : [];
    ok("§11a a notice waiting to be tried again is asked about again", still.join() === "false,false,true,false,false", still);
    await q(`DELETE FROM notification_failures WHERE org_id=$1`, [ORG]);
    // What she may see can't be read: nothing is written for her, so nothing goes and it is tried again.
    const PF = require("../../server/auth/portfolio"), real = PF.accessFor;
    PF.accessFor = async (u, o, opt) => { if (opt && opt.strict) throw new Error("down"); return { sees: "everyone", canExport: true }; };
    const threw = M.mailFor ? await M.mailFor(ORG, port).then(() => false, () => true) : false; PF.accessFor = real;
    ok("§11a when what she may see can't be read, no email is written for her", threw);

    // ── 11b · UNDO ──────────────────────────────────────────────────────────
    const back = id => api("POST", `/deleted-records/${id}/restore`, tok.port), there = async (t, id) => (await q(`SELECT 1 FROM ${t} WHERE id=$1`, [id])).length === 1;
    const nobody = await back("del_nobody_at_all"), SAYS = "It could not be put back. An admin can do it.";
    const make = {
      note: async (who = mine[0]) => { const r = await api("POST", `/donors/${who}/interactions`, tok.port, { type: "note", date: day, note: "Zzundo note" }); return ["interactions", (r.body && (r.body.id || (r.body.interaction || {}).id))]; },
      task: async (who = mine[0]) => { const r = await api("POST", "/tasks", tok.port, { title: "Zzundo task", due: day, donorId: who }); return ["tasks", r.body && r.body.id]; },
      pledge: async (who = mine[0]) => { const r = await api("POST", `/donors/${who}/pledges`, tok.port, { amount: 20, dueDate: add(day, 20) }); return ["pledges", r.body && (r.body.id || (r.body.pledge || {}).id)]; },
      "next step": async (who = mine[0]) => { const id = "th_acc2m_u" + Math.random().toString(36).slice(2, 8); await q(`DELETE FROM threads WHERE org_id=$1 AND donor_id=$2`, [ORG, who]); await step(id, who, "Zzundo step"); return ["threads", id]; },
      link: async (who = mine[0]) => { const r = await api("POST", `/donors/${who}/relationships`, tok.port, { relatedDonorId: PAIRS.loose.mine[0], relationshipType: "family" }); return ["donor_relationships", r.body && r.body.id]; },
    };
    const url = { interactions: "/interactions/", tasks: "/tasks/", pledges: "/pledges/", threads: "/threads/", donor_relationships: "/donor-relationships/", households: "/households/" };
    for (const [what, mk] of Object.entries(make)) {
      const [t, id] = await mk(), d = await api("DELETE", url[t] + id, tok.port), undo = d.body && d.body.undoId, gone = !(await there(t, id));
      await give(mine[0], admin); const away = await back(undo); await give(mine[0], port);
      const r = await back(undo);
      ok(`§11b Undo brings back the ${what} she deleted`, !!undo && gone && r.status === 200 && (await there(t, id)), [id, d.status, d.body, r.status, r.body]);
      ok(`§11b but not once its person is somebody else's (${what}), in the words for nothing at all`, away.status === 404 && nobody.status === 404 && away.text === nobody.text && away.body.sentence === SAYS, [away.status, away.body, nobody.body]);
      const two = await back(undo); ok(`§11b and only once (${what})`, two.status === 409, two.body);
    }
    const some = []; for (let i = 0; i < 3; i++) some.push((await make.task())[1]);
    const bulk = await api("POST", "/tasks/bulk", tok.port, { ids: some, action: "delete" }), bb = []; for (const u of (bulk.body || {}).undoIds || []) bb.push((await back(u)).status);
    ok("§11b several tasks deleted together come back", bb.join() === "200,200,200", [bulk.status, bulk.body, bb]);
    const plain = (await api("POST", "/tasks", tok.port, { title: "Zzundo plain", due: day })).body.id, pd = await api("DELETE", "/tasks/" + plain, tok.port);
    ok("§11b a task of hers about nobody comes back", (await back(pd.body.undoId)).status === 200, pd.body);
    await q(`UPDATE households SET created_by=$2 WHERE id=$1`, [WHOLE.hh[0], port]);
    const hd = await api("DELETE", "/households/" + WHOLE.hh[0], tok.port), hu = hd.body && hd.body.undoId;
    await give(WHOLE.other[0], admin); const h404 = await back(hu); await give(WHOLE.other[0], port); const h200 = await back(hu);
    ok("§11b a household comes back while everybody in it is hers, and only then", hd.status === 200 && h404.status === 404 && h404.text === nobody.text && h200.status === 200 && (await q(`SELECT COUNT(*)::int n FROM donors WHERE household_id=$1`, [WHOLE.hh[0]]))[0].n === 2, [hd.body, h404.status, h200.body]);
    // Deleting a household gives her its people nobody owned. Undo gives them back as they were, whoever presses it, unless somebody has moved them since.
    const nell = WHOLE.other[0], owned = async () => JSON.stringify((await q(`SELECT assigned_to, assigned_to_name, assigned_by, assigned_by_name, assigned_at, pending_assignee_invite_id, pending_assignee_name, household_id FROM donors WHERE id=$1`, [nell]))[0]);
    const movedLines = async () => (await q(`SELECT COUNT(*)::int n FROM interactions WHERE donor_id=$1 AND note LIKE 'Reassigned from nobody%'`, [nell]))[0].n;
    await q(`UPDATE households SET created_by=$2, primary_donor_id=$3 WHERE id=$1`, [WHOLE.hh[0], port, WHOLE.mine[0]]);
    await q(`INSERT INTO invites (id,org_id,email,role,token,expires_at) VALUES ('inv_acc2m',$1,'zz.invited@example.org','staff','zz_acc2m_token',NOW()+interval '3 days')`, [ORG]);
    for (const [who, t] of [["she", tok.port], ["an admin", tok.admin]]) {
      await q(`UPDATE donors SET assigned_to=NULL, assigned_to_name=NULL, assigned_by=NULL, assigned_by_name=NULL, assigned_at=NULL, pending_assignee_invite_id='inv_acc2m', pending_assignee_name='Zz Invited' WHERE id=$1`, [nell]);
      const was0 = await owned(), lines0 = await movedLines(), x = await api("DELETE", "/households/" + WHOLE.hh[0], tok.port), mid = JSON.parse(await owned()), lines1 = await movedLines(), u = await api("POST", `/deleted-records/${x.body.undoId}/restore`, t);
      ok(`§11b Undo of a household by ${who} puts back who its people belonged to, and takes the line about it away`, mid.assigned_to === port && lines1 === lines0 + 1 && u.status === 200 && (await owned()) === was0 && (await movedLines()) === lines0, [x.body, mid, u.status, was0, await owned(), lines0, lines1, await movedLines()]);
    }
    const x3 = await api("DELETE", "/households/" + WHOLE.hh[0], tok.port), as3 = await api("PATCH", `/donors/${nell}/assign`, tok.admin, { assignedTo: port }), now3 = JSON.parse(await owned()), u3 = await api("POST", `/deleted-records/${x3.body.undoId}/restore`, tok.admin), end3 = JSON.parse(await owned());
    ok("§11b and somebody assigned since, by anybody, stays where they were put", as3.status === 200 && u3.status === 200 && end3.assigned_to === port && end3.assigned_at === now3.assigned_at && end3.household_id === WHOLE.hh[0], [as3.status, as3.body, now3, u3.status, end3]);
    await q(`DELETE FROM invites WHERE id='inv_acc2m'`);
    // A task about a household that stopped being hers, and one somebody else deleted, on her own person.
    await q(`INSERT INTO tasks (id,org_id,title,due,donor_id,assigned_to,done,created_by) VALUES ('t_acc2m_adm',$1,'zzadm',$2,$3,$4,0,$4)`, [ORG, day, mine[0], admin]);
    const ad = await api("DELETE", "/tasks/t_acc2m_adm", tok.admin), adP = await back(ad.body.undoId), adA = await api("POST", `/deleted-records/${ad.body.undoId}/restore`, tok.admin);
    ok("§11b what somebody else deleted is not found, and an admin puts it back", adP.status === 404 && adP.text === nobody.text && adA.status === 200, [adP.status, adP.body, adA.status]);
    await q(`INSERT INTO deleted_records (id,org_id,table_name,record_id,row_data,created_by,created_by_name) VALUES ('del_acc2m_p',$1,'donors',$2,'{}',$3,'x'), ('del_acc2m_c',$1,'campaigns','c_x','{"id":"c_x"}',$3,'x'), ('del_acc2m_n',$1,'interactions','i_x','{"id":"i_x","donor_id":null}',$3,'x')`, [ORG, mine[0], port]);
    const shut = []; for (const [m, u, b] of [["POST", "/deleted-records/del_acc2m_p/restore"], ["POST", "/deleted-records/del_acc2m_c/restore"], ["POST", "/deleted-records/del_acc2m_n/restore"], ["POST", "/deleted-records/restore-people", { ids: ["del_acc2m_p"] }], ["GET", "/deleted-records"], ["GET", "/trash"], ["GET", "/recent-changes"]]) { const r = await api(m, u, tok.port, b); if (r.status !== 404) shut.push([u, r.status]); }
    ok("§11b people, Trash and Recent changes stay closed to her", !shut.length, shut);

    // ── 11c · ANSWERING WHAT SHE ASKED FOR ──────────────────────────────────
    const ask = async (t, words) => ((await api("POST", "/atlas", t, { text: words })).body || {}).request || {};
    const gifts = async amt => (await q(`SELECT COUNT(*)::int n FROM gifts WHERE org_id=$1 AND donor_id=$2 AND amount=$3`, [ORG, mine[0], amt]))[0].n;
    const waits = rq => (rq.lines || []).find(l => l.waits) || {};
    const yes = (t, l, amt, more = {}) => api("POST", `/atlas/actions/${l.id}/yes`, t, { cardToken: l.token, confirm: { amount: String(amt), date: day }, confirmOnFile: true, confirmFarOutside: true, ...more });
    const bell = async t => (await api("GET", "/atlas/activity", t)).body.items || [];
    for (const [who, t, n0] of [["she", tok.port, 50], ["an admin", tok.admin, 90]]) {
      const r1 = await ask(t, `${mine[1]} gave $${n0} today`), l1 = waits(r1), y = await yes(t, l1, n0);
      ok(`§11c ${who} says Yes: the gift is on that person once`, y.status === 200 && (await gifts(n0)) === 1, [y.status, y.body && y.body.sentence, l1]);
      const again = await yes(t, l1, n0); ok(`§11c a second Yes adds nothing (${who})`, again.status === 409 && (await gifts(n0)) === 1, again.body);
      const shown = (((y.body || {}).request || {}).lines || []).find(l => l.id === l1.id) || {}, inBell = (await bell(t)).find(x => x.id === l1.id) || {}, u = await api("POST", `/atlas/actions/${l1.id}/undo`, t, {}), ua = t === tok.port && (await api("POST", `/atlas/${r1.id}/undo`, t, {}));
      if (t === tok.admin) ok("§11c an admin's gift is offered Undo, and it works", shown.undoable === true && inBell.undoable === true && u.status === 200 && (await gifts(n0)) === 0, [shown, u.body]);
      else ok("§11c she isn't offered an Undo an admin has to do, and asking for it anyway says who can", shown.state === "done" && !shown.undoable && !inBell.undoable && !inBell.undoAll && u.status === 409 && u.body.sentence === "The gift is still on file. An admin can remove it." && (await gifts(n0)) === 1
        && /An admin can remove it\./.test(JSON.stringify(ua.body)) && !/person's profile/.test(JSON.stringify(ua.body)), [shown, inBell, u.status, u.body, ua && ua.body && ua.body.sentence]);
      for (const [verb, amt] of [["no", n0 + 1], ["dismiss", n0 + 2]]) {
        const l = waits(await ask(t, `${mine[1]} gave $${amt} today`)), x = await api("POST", `/atlas/actions/${l.id}/${verb}`, t, {});
        ok(`§11c ${who}: ${verb} lets it go`, x.status === 200 && (await gifts(amt)) === 0 && !(await bell(t)).some(i => i.id === l.id && i.waits), [x.status, x.body && (x.body.error || x.body.sentence)]);
      }
    }
    // Every other kind of card, as it is kept when Steward reads one (reading it needs AI; answering it doesn't).
    const CT = require("../../server/atlas/cardToken"); let n = 0;
    const seed = async (card, by = port, who = mine[0]) => {
      const id = `vm_acc2m_${++n}`, a = `aa_acc2m_${n}`, c = { id: `vc_acc2m_${n}`, state: "waiting", donorId: who, quote: "zz", title: "Zzcard", ...card }, kind = card.kind === "money" ? card.moneyKind : card.kind;
      await q(`INSERT INTO voice_memos (id,org_id,text,source,status,donor_ids,cards,read,created_by,created_by_name) VALUES ($1,$2,'zz','atlas','done',$3,$4,'{"atlas":{},"took":{}}',$5,'test')`, [id, ORG, JSON.stringify([who]), JSON.stringify([c]), by]);
      await q(`INSERT INTO atlas_actions (id,org_id,request_id,card_id,kind,state,line,donor_id,place,waits,undoable,actor_id,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'waiting','Zzcard',$6,'person',true,false,'system:atlas',$7,'test')`, [a, ORG, id, c.id, kind, who, by]);
      return { id, a, c, token: CT.tokenFor(ORG, id, c.id) };
    };
    const thankable = (await q(`SELECT id FROM gifts WHERE org_id=$1 AND donor_id=$2 AND amount=61`, [ORG, mine[0]]))[0].id;
    await q(`DELETE FROM pledge_installments WHERE org_id=$1`, [ORG]); await q(`DELETE FROM pledges WHERE org_id=$1`, [ORG]);
    const kinds = { pledge: { kind: "money", moneyKind: "pledge", cents: 6000 }, interest: { kind: "money", moneyKind: "interest", cents: 50000, fundName: "Food program" }, contact: { kind: "contact", field: "phone", value: "555-0142" },
      "a note": { kind: "sensitive", neutral: "Prefers a call." }, "please don't": { kind: "flag", value: true }, ask: { kind: "ask", cents: 70000 }, thanks: { kind: "thanks", giftId: thankable, cents: 6100 } };
    await q(`INSERT INTO opportunities (id,org_id,donor_id,name,target_amount,proposal_stage,status,created_at) VALUES ('o_acc2m_mine',$1,$2,'Zzask',500,'asked','open',NOW())`, [ORG, mine[0]]);
    const answered = {}, whole = async t => (await q(`SELECT state, waits FROM atlas_actions WHERE id=$1`, [t]))[0];
    for (const [k, card] of Object.entries(kinds)) for (const [who, t, by] of [["port", tok.port, port], ["admin", tok.admin, admin]]) {
      await q(`DELETE FROM pledge_installments WHERE org_id=$1`, [ORG]); await q(`DELETE FROM pledges WHERE org_id=$1`, [ORG]); await q(`UPDATE donors SET phone=NULL WHERE id=$1`, [mine[0]]);
      const s = await seed(card, by), r = await yes(t, { id: s.a, token: s.token }, k === "pledge" ? 60 : 1, { confirm: { amount: "60", date: add(day, 9) }, secondPledge: true, confirmDate: true }), st2 = await whole(s.a), b = r.body || {};
      const no = r.status >= 300 ? await api("POST", `/atlas/actions/${s.a}/no`, t, {}) : null;
      (answered[k] = answered[k] || {})[who] = { status: r.status, says: b.sentence || b.error || null, line: st2, no: no && no.status };
    }
    const wrong = Object.entries(answered).filter(([, a]) => !(a.port.status === 200 ? a.port.line.state === "done" && !a.port.line.waits : a.port.says && !/part of what you see|^[a-z_]+$|not found/i.test(a.port.says) && a.port.no === 200));
    ok("§11c every kind of card works for her, or says in words why not and can be let go", !wrong.length, answered);
    ok("§11c and an admin's answers are as they were", Object.entries(answered).every(([k, a]) => (k === "thanks" ? a.admin.status === a.port.status && a.admin.says === a.port.says : a.admin.status === 200)), Object.entries(answered).map(([k, a]) => [k, a.port.status, a.port.says, a.admin.status, a.admin.says]));
    const all = await seed({ kind: "flag", value: true }), allR = await api("POST", `/atlas/${all.id}/all`, tok.port, { tokens: { [all.a]: all.token } });
    ok("§11c Do all does it", allR.status === 200 && !allR.body.failed.length && (await whole(all.a)).state === "done", allR.body);
    // Somebody else's card, one about a person since given away, and the rest of these routes.
    const theirs = await seed({ kind: "flag", value: true }, admin), away = waits(await ask(tok.port, `${mine[1]} gave $77 today`)), awayRq = (await q(`SELECT request_id, card_id FROM atlas_actions WHERE id=$1`, [away.id]))[0];
    await give(mine[0], admin);
    const late = [(await yes(tok.port, away, 77)).status, ...(await Promise.all([["yes", { cardToken: away.token, confirm: { amount: "77", date: day } }], ["no", {}]].map(([v, b]) => api("POST", `/voice/memos/${awayRq.request_id}/cards/${awayRq.card_id}/${v}`, tok.port, b)))).map(r => r.status), (await api("POST", `/voice/memos/${awayRq.request_id}/all`, tok.port, {})).status];
    const bellAway = (await bell(tok.port)).some(i => i.id === away.id); await give(mine[0], port);
    ok("§11c a person given away before she says Yes: not found, nothing written, and the line is gone", late.every(x => x === 404) && (await gifts(77)) === 0 && !bellAway, [late, bellAway]);
    const other = []; for (const u of [`/atlas/actions/${theirs.a}/yes`, `/voice/memos/${theirs.id}/cards/${theirs.c.id}/yes`, `/voice/memos/${theirs.id}/cards/${theirs.c.id}/no`, `/voice/memos/${theirs.id}/all`]) other.push((await api("POST", u, tok.port, { cardToken: theirs.token })).status);
    const mineRq = await seed({ kind: "flag", value: true }), rest = [(await api("GET", `/voice/memos/${mineRq.id}`, tok.port)).status, (await api("GET", "/voice/memos", tok.port)).status, (await api("POST", `/voice/memos/${mineRq.id}/undo`, tok.port, {})).status, (await api("POST", `/voice/memos/${mineRq.id}/runs`, tok.port, {})).status];
    ok("§11c somebody else's card stays not found to her, and so does the rest of the recordings", other.every(x => x === 404) && rest.every(x => x === 404) && (await whole(theirs.a)).state === "waiting", [other, rest]);
    // A card's own person is asked too.
    const writ = async () => JSON.stringify([await q(`SELECT phone, do_not_email FROM donors WHERE id=$1`, [hid[0]]), await q(`SELECT id FROM interactions WHERE donor_id=$1 ORDER BY id`, [hid[0]]), await q(`SELECT id FROM gifts WHERE donor_id=$1 ORDER BY id`, [hid[0]])]);
    const w0 = await writ(), cardsOwn = [];
    for (const card of [{ kind: "flag", value: true }, { kind: "contact", field: "phone", value: "555-0177" }, { kind: "sensitive", neutral: "Prefers a call." }, { kind: "money", moneyKind: "gift", cents: 7900 }]) {
      const s = await seed({ ...card, donorId: hid[0] });
      cardsOwn.push((await yes(tok.port, { id: s.a, token: s.token }, 79)).status, (await api("POST", `/voice/memos/${s.id}/cards/${s.c.id}/yes`, tok.port, { cardToken: s.token, confirm: { amount: "79", date: day } })).status, (await api("POST", `/voice/memos/${s.id}/all`, tok.port, { cardTokens: { [s.c.id]: s.token } })).body);
    }
    const admOwn = await seed({ kind: "flag", value: true, donorId: hid[0] }, admin), w1 = await writ(), admYes = await yes(tok.admin, { id: admOwn.a, token: admOwn.token }, 1);
    ok("§11c a card about somebody who isn't hers is not found, and nothing is written", cardsOwn.every(x => x === 404 || (x && x.memo && x.memo.waiting.length === 1 && x.memo.waiting.every(c => c.state === "waiting"))) && w0 === w1 && admYes.status === 200, [cardsOwn, w0 === w1, admYes.status, admYes.body && admYes.body.sentence]);

    // Typed or pressed, Undo is one door.
    const onHer = async () => JSON.stringify([await q(`SELECT id, note FROM interactions WHERE donor_id=$1 ORDER BY id`, [mine[0]]), await q(`SELECT id, title, done, voided_at FROM tasks WHERE donor_id=$1 ORDER BY id`, [mine[0]])]);
    for (const words of [`Log a call with ${mine[1]} today: zzroses are nice`, `Remind me to call ${mine[1]} tomorrow`]) {
      const before = await onHer(), r = await ask(tok.port, words), sv = await api("POST", `/atlas/${r.id}/save`, tok.port, { proposalId: r.proposal && r.proposal.id }), did = await onHer();
      await give(mine[0], admin); const u = await ask(tok.port, "undo that"), kept = await onHer(); await give(mine[0], port);
      const u2 = await ask(tok.port, "undo that"), after = await onHer();
      ok(`§11c a typed Undo answers as the button does (${words.split(" ")[0]})`, sv.status < 300 && did !== before && kept === did && (u.lines || []).some(l => l.line === "There's nothing of mine to undo.") && !JSON.stringify(u.lines).includes(mine[1].split(" ")[1]), [sv.status, sv.body && sv.body.sentence, did !== before, kept === did, u.lines]);
      ok(`§11c and works as it should (${words.split(" ")[0]})`, after !== did, u2.lines);
    }

    // Yes on a thank-you sends that gift's own letter, or nothing.
    await q(`UPDATE donors SET do_not_email=false, do_not_contact=false WHERE id=$1`, [mine[0]]);
    const letter = async (g, words, also = []) => { await q(`DELETE FROM thank_you_drafts WHERE org_id=$1 AND gift_id=$2`, [ORG, g]); await q(`INSERT INTO thank_you_drafts (id,org_id,donor_id,gift_id,body,voice,also_gift_ids) VALUES ($1,$2,$3,$4,$5,'default',$6)`, ["ty_" + g, ORG, mine[0], g, words, also]); };
    const sentAt = async g => (await q(`SELECT sent_at FROM thank_you_drafts WHERE id=$1`, ["ty_" + g]))[0].sent_at, thanked = async g => !!(await q(`SELECT thanked_at FROM gifts WHERE id=$1`, [g]))[0].thanked_at;
    const toDonor = () => mails.filter(m => JSON.stringify(m.to).includes(mine[0] + "@example.org") || /zzlanterns/.test(JSON.stringify(m)));
    for (const [who, t, by, n1] of [["she", tok.port, port, 1], ["an admin", tok.admin, admin, 2]]) {
      const g = `g_acc2m_ty${n1}`, g2 = `g_acc2m_ty${n1}b`; await gift(g, mine[0], 31 + n1, day); await gift(g2, mine[0], 41 + n1, day);
      await letter(g, `Dear friend,\n\nThe zzlanterns you paid for are up, number ${n1}.`, [g2]); mails.length = 0;
      const s = await seed({ kind: "thanks", giftId: g, cents: 3200 }, by), r = await yes(t, { id: s.a, token: s.token }, 1), out = toDonor();
      ok(`§11c ${who} says Yes to a thank-you: the gift's own letter goes, once, and every gift it names is thanked`, r.status === 200 && out.length === 1 && text(out[0].html || out[0].text).includes(`zzlanterns you paid for are up, number ${n1}`) && !!(await sentAt(g)) && (await thanked(g)) && (await thanked(g2)), [r.status, r.body && (r.body.sentence || r.body.error), out, await sentAt(g), await thanked(g), await thanked(g2)]);
    }
    await gift("g_acc2m_ty3", mine[0], 51, day); await letter("g_acc2m_ty3", "Dear friend,\n\nzzlanterns three."); await q(`UPDATE gifts SET thanked_at=NOW(), acknowledgement_sent=true WHERE id='g_acc2m_ty3'`); mails.length = 0;
    for (const [who, t, by] of [["she", tok.port, port], ["an admin", tok.admin, admin]]) {
      const s = await seed({ kind: "thanks", giftId: "g_acc2m_ty3", cents: 5100 }, by), r = await yes(t, { id: s.a, token: s.token }, 1);
      ok(`§11c a letter that can't be read sends nothing in its place, and stays (${who})`, r.status === 409 && /nothing was sent/.test(r.body.sentence) && !mails.length && !(await sentAt("g_acc2m_ty3")), [r.status, r.body, mails.length]);
    }
  } finally {
    await new Promise(r => sink.close(r));
    await q(`UPDATE orgs SET org_kind=$2, plan=$3, timezone=$4, staff_mail_enabled=$5, onboarded_at=$6, emails_enabled=$7, receipts_enabled=$8 WHERE id=$1`, [ORG, was.org_kind, was.plan, was.timezone, was.staff_mail_enabled, was.onboarded_at, was.emails_enabled, was.receipts_enabled]);
    for (const t of ["calendar_events", "events", "saved_report_sends", "saved_reports", "digest_sends", "deleted_records", "notification_sends", "notification_failures", "atlas_card_decisions", "opportunities"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
  }
}
module.exports = { run };
